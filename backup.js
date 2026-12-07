import { inspectGuideBytes } from './guide-provider.js';
import { sections, validSession } from './guide.js';
import { spoilerTargets } from './guide-targets.js';
import { jsonObject, readJSONFile, requireFields } from './json-file.js';
import { MAX_BYTES, string } from './schema.js';

export const BACKUP_SCHEMA = 'vn-guide-library-backup/v1';
export const BACKUP_LIMITS = Object.freeze({ file: 32 * 1024 ** 2, raw: 20 * 1024 ** 2, guides: 128 });
const MAX_BASE64 = 4 * Math.ceil(MAX_BYTES / 3);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const ENTRY_FIELDS = ['libraryId', 'identity', 'title', 'createdAt', 'lastOpened', 'sha256', 'html',
  'progress', 'session', 'position'];

function toBase64(bytes) {
  const view = new Uint8Array(bytes);
  const chunks = [];
  for (let start = 0; start < view.length; start += 8192) {
    chunks.push(String.fromCharCode(...view.subarray(start, start + 8192)));
  }
  return btoa(chunks.join(''));
}

function fromBase64(encoded) {
  if (typeof encoded !== 'string' || encoded.length > MAX_BASE64) {
    throw new Error('Превышен лимит размера оригинала HTML');
  }
  let binary;
  try {
    binary = atob(encoded);
    if (btoa(binary) !== encoded) throw new Error();
  } catch {
    throw new Error('Оригинал HTML должен быть каноническим base64');
  }
  if (binary.length > MAX_BYTES) throw new Error('Превышен лимит размера оригинала HTML');
  return Uint8Array.from(binary, byte => byte.charCodeAt(0)).buffer;
}

function checkProgress(progress, keys) {
  if (!jsonObject(progress)) throw new Error('Некорректный прогресс');
  const allowed = new Set(keys);
  const entries = Object.entries(progress);
  if (entries.length > allowed.size || entries.some(([key, value]) => !allowed.has(key) || typeof value !== 'boolean')) {
    throw new Error('Недопустимые ключи или значения прогресса');
  }
  return Object.fromEntries(entries);
}

function checkSession(session, guide) {
  requireFields(session, ['section', 'show'], 'сессия');
  if (typeof session.show !== 'boolean' || !sections(guide).some(([section]) => section === session.section)) {
    throw new Error('Некорректный раздел сессии или настройка спойлеров');
  }
  return { section: session.section, show: session.show };
}

function checkPosition(position, session, hash, guide) {
  if (position === null) return null;
  requireFields(position, ['section', 'show', 'hash', 'offset', 'details'], 'позиция чтения');
  const { offset, details } = position;
  if (position.section !== session.section || position.show !== session.show || position.hash !== hash ||
      (offset !== null && (!Number.isSafeInteger(offset) || Math.abs(offset) > 100_000_000)) ||
      !Array.isArray(details) || details.length > 10_000) {
    throw new Error('Некорректная позиция чтения');
  }
  const allowed = new Set(session.show ? [] : spoilerTargets(guide, session.section));
  if (new Set(details).size !== details.length || details.some(key => !allowed.has(key))) {
    throw new Error('Недопустимые раскрытые спойлеры в позиции чтения');
  }
  return { section: session.section, show: session.show, hash, offset, details: [...details] };
}

function entryMetadata(entry, data) {
  const { libraryId, identity, title, createdAt, lastOpened, sha256, progress, session, position } = entry;
  if (typeof libraryId !== 'string' || !UUID.test(libraryId)) throw new Error('Некорректный UUID гайда');
  if (!Array.isArray(identity) || identity.length !== 2 || identity.some(value => typeof value !== 'string') ||
      JSON.stringify(identity) !== data.identity) {
    throw new Error('Идентичность гайда не совпадает с исходным HTML');
  }
  if (typeof sha256 !== 'string' || !SHA256.test(sha256) || sha256 !== data.hash) {
    throw new Error('SHA-256 исходного HTML не совпадает');
  }
  string(title, 'название в библиотеке', { required: true, max: 500 });
  if (![createdAt, lastOpened].every(value => Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15)) {
    throw new Error('Некорректные даты гайда');
  }
  const selected = checkSession(session, data.guide);
  return {
    record: {
      ...data.description, libraryId, identity: data.identity, canonicalIdentity: data.identity,
      hash: data.hash, sourceRef: data.sourceRef, title, createdAt, lastOpened,
      progress: checkProgress(progress, data.description.progressKeys), session: selected,
    },
    payload: { libraryId, guide: data.guide, rawBytes: data.rawBytes },
    position: checkPosition(position, selected, data.hash, data.guide),
  };
}

function trackEntry(entry, seen) {
  if (seen.ids.has(entry.record.libraryId)) throw new Error('Повторяющийся UUID гайда');
  if (seen.identities.has(entry.record.identity)) throw new Error('Повторяющаяся идентичность гайда');
  seen.ids.add(entry.record.libraryId);
  seen.identities.add(entry.record.identity);
}

export async function readBackup(file) {
  const input = await readJSONFile(file, BACKUP_LIMITS.file, 'Резервная копия');
  if (!jsonObject(input) || input.schema !== BACKUP_SCHEMA) throw new Error('Неподдерживаемая версия резервной копии');
  requireFields(input, ['schema', 'activeLibraryId', 'guides'], 'резервная копия');
  if (!Array.isArray(input.guides) || input.guides.length > BACKUP_LIMITS.guides) {
    throw new Error('Превышен лимит числа гайдов в резервной копии');
  }

  const entries = [];
  const seen = { ids: new Set(), identities: new Set() };
  let total = 0;
  let marks = 0;
  for (const raw of input.guides) {
    requireFields(raw, ENTRY_FIELDS, 'запись гайда');
    const decoded = fromBase64(raw.html);
    total += decoded.byteLength;
    if (total > BACKUP_LIMITS.raw) throw new Error('Превышен общий лимит размера оригиналов HTML');
    const entry = entryMetadata(raw, await inspectGuideBytes(decoded));
    trackEntry(entry, seen);
    marks += Object.values(entry.record.progress).filter(Boolean).length;
    entries.push(entry);
  }
  if (input.activeLibraryId !== null && !seen.ids.has(input.activeLibraryId)) {
    throw new Error('Активный гайд отсутствует в резервной копии');
  }
  return { entries, marks, activeLibraryId: input.activeLibraryId };
}

export async function buildBackup(snapshot) {
  const meta = new Map(snapshot.meta.map(entry => [entry.key, entry]));
  const guides = [];
  const seen = { ids: new Set(), identities: new Set() };
  if (snapshot.guides.length !== snapshot.payloads.size) throw new Error('Библиотека содержит неполные записи');
  for (const record of snapshot.guides) {
    const { libraryId, title, createdAt, lastOpened, progress } = record;
    const raw = snapshot.payloads.get(libraryId);
    if (!raw) throw new Error('Оригинал гайда отсутствует');
    const data = await inspectGuideBytes(raw);
    const session = validSession(record.session, data.guide);
    const saved = meta.get('position:' + libraryId);
    const position = saved && saved.hash === data.hash && saved.section === session.section && saved.show === session.show
      ? { section: saved.section, show: saved.show, hash: saved.hash, offset: saved.offset, details: saved.details }
      : null;
    const metadata = { libraryId, identity: JSON.parse(data.identity), title, createdAt, lastOpened,
      sha256: record.hash, progress, session: { section: session.section, show: session.show }, position };
    if (record.canonicalIdentity !== data.identity) throw new Error('Идентичность сохранённого гайда не совпадает с HTML');
    trackEntry(entryMetadata(metadata, data), seen);
    guides.push({ ...metadata, html: toBase64(raw) });
  }
  const active = meta.get('active')?.libraryId;
  const bytes = new Blob([JSON.stringify({ schema: BACKUP_SCHEMA, activeLibraryId: seen.ids.has(active) ? active : null, guides })],
    { type: 'application/json' });
  if (bytes.size > BACKUP_LIMITS.file) throw new Error('Резервная копия превышает 32 МиБ');
  return bytes;
}
