import { describeGuide, guideIdentity, marked, planUpdate, validSession } from './guide.js';
import { parseGuide } from './schema.js';

export const DB_NAME = 'vn-guide-library-v1';
const DB_VERSION = 3;
const GUIDES = 'guides';
const PAYLOADS = 'guide_payloads';
const BOTH_STORES = [GUIDES, PAYLOADS];
const CANONICAL_IDENTITY = 'canonicalIdentity';
const APP_META = 'app_meta';
const ACTIVE = 'active';
const EPOCH = 'library-epoch';
const ALL_STORES = [...BOTH_STORES, APP_META];
const positionKey = id => 'position:' + id;

export class StaleRevisionError extends Error {
  constructor() {
    super('Запись изменена в другой вкладке. Повторите действие после обновления состояния.');
  }
}

export class GuideNotFoundError extends Error {
  constructor() {
    super('Гайд не найден');
  }
}

export class LibraryChangedError extends Error {
  constructor() {
    super('Библиотека изменилась в другой вкладке. Откройте свежий список или повторите предпросмотр.');
  }
}

function snapshotGuard(guides, meta) {
  // Every app write to a payload accompanies a change to its metadata or the restore epoch.
  return JSON.stringify([guides, meta]);
}

function migrate(request, oldVersion) {
  const db = request.result;
  const tx = request.transaction;
  if (oldVersion < 3) db.createObjectStore(APP_META, { keyPath: 'key' });
  if (oldVersion >= 2) return;
  const guides = oldVersion === 0
    ? db.createObjectStore(GUIDES, { keyPath: 'libraryId' })
    : tx.objectStore(GUIDES);
  if (oldVersion === 0) guides.createIndex('identity', 'identity', { unique: true });

  // Old editions differing only in whitespace retain their separate records.
  guides.createIndex(CANONICAL_IDENTITY, CANONICAL_IDENTITY);
  const payloads = db.createObjectStore(PAYLOADS, { keyPath: 'libraryId' });
  if (oldVersion === 1) {
    const scan = guides.openCursor();
    scan.onsuccess = () => {
      const cursor = scan.result;
      if (!cursor) return;
      const { guide, rawBytes, ...metadata } = cursor.value;
      payloads.add({ libraryId: metadata.libraryId, guide, rawBytes });
      cursor.update({
        ...metadata,
        ...describeGuide(guide),
        canonicalIdentity: guideIdentity(guide),
      });
      cursor.continue();
    };
  }
}

function requireRecord(record) {
  if (!record) throw new GuideNotFoundError();
  return record;
}

function checkRevision(record, revision) {
  if (!record || record.revision !== revision) throw new StaleRevisionError();
}

// The previously accepted projection remains usable if the original bytes
// are unavailable, incompatible or would remove any known progress key.
function expandedProjection(record, payload) {
  const { guide, rawBytes } = payload;
  if (!rawBytes || (guide.runPlan && guide.savePlan && guide.caseFiles)) return null;
  let next;
  try {
    next = parseGuide(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes));
  } catch {
    return null;
  }
  if (guideIdentity(next) !== record.canonicalIdentity) return null;
  const keys = describeGuide(next).progressKeys;
  const allowed = new Set(keys);
  return record.progressKeys.every(key => allowed.has(key)) ? { guide: next, keys } : null;
}

export class LibraryStore {
  #db;
  #opening;

  close() {
    this.#db?.close();
    this.#db = undefined;
  }

  #connect() {
    if (this.#db) return Promise.resolve(this.#db);
    if (this.#opening) return this.#opening;
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    this.#opening = new Promise((resolve, reject) => {
      let blocked = false;
      request.onupgradeneeded = event => migrate(request, event.oldVersion);
      request.onblocked = () => {
        blocked = true;
        reject(new Error('Обновление хранилища заблокировано. Закройте другие вкладки библиотеки и повторите действие.'));
      };
      request.onerror = () => {
        this.#opening = undefined;
        reject(request.error?.name === 'VersionError'
          ? new DOMException('Хранилище обновлено. Перезагрузите страницу библиотеки.', 'VersionError')
          : request.error);
      };
      request.onsuccess = () => {
        this.#opening = undefined;
        const db = request.result;
        if (blocked) {
          // A rejected open can still finish when the old connection closes.
          db.close();
          return;
        }
        const forget = () => {
          if (this.#db === db) this.#db = undefined;
        };
        db.onclose = forget;
        db.onversionchange = () => {
          db.close();
          forget();
        };
        this.#db = db;
        resolve(db);
      };
    });
    return this.#opening;
  }

  async #transaction(names, mode, work) {
    let db = await this.#connect();
    let tx;
    try {
      tx = db.transaction(names, mode);
    } catch (error) {
      // Explicit or browser-initiated close can race with transaction creation.
      if (error.name !== 'InvalidStateError') throw error;
      if (this.#db === db) this.#db = undefined;
      db = await this.#connect();
      tx = db.transaction(names, mode);
    }

    return new Promise((resolve, reject) => {
      let result;
      let problem;
      const abort = error => {
        problem = error;
        try {
          tx.abort();
        } catch (abortError) {
          // A request may have already aborted the transaction.
          if (abortError.name !== 'InvalidStateError') throw abortError;
        }
      };
      const read = (request, apply) => {
        request.onsuccess = () => {
          try {
            apply(request.result);
          } catch (error) {
            abort(error);
          }
        };
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(problem ?? tx.error ?? new Error('Запись в хранилище отменена'));
      const saveResult = value => { result = value; };
      try {
        work(tx, read, saveResult);
      } catch (error) {
        abort(error);
      }
    });
  }

  list() {
    return this.#transaction(GUIDES, 'readonly', (tx, read, result) => {
      read(tx.objectStore(GUIDES).getAll(), result);
    });
  }

  catalog() {
    return this.#transaction([GUIDES, APP_META], 'readonly', (tx, read, result) => {
      read(tx.objectStore(GUIDES).getAll(), records => {
        read(tx.objectStore(APP_META).get(EPOCH), epoch => result({ records, epoch: epoch?.value ?? null }));
      });
    });
  }

  backupSnapshot(maxGuides, maxRawBytes) {
    return this.#transaction(ALL_STORES, 'readonly', (tx, read, result) => {
      read(tx.objectStore(GUIDES).getAll(undefined, maxGuides + 1), guides => {
        if (guides.length > maxGuides) throw new Error('В библиотеке больше ' + maxGuides + ' гайдов');
        read(tx.objectStore(APP_META).getAll(), meta => {
          const payloads = new Map();
          let bytes = 0;
          read(tx.objectStore(PAYLOADS).openCursor(), cursor => {
            if (!cursor) {
              result({ guides, payloads, meta, guard: snapshotGuard(guides, meta) });
              return;
            }
            const { rawBytes } = cursor.value;
            if (!(rawBytes instanceof ArrayBuffer)) throw new Error('Оригинал гайда отсутствует');
            bytes += rawBytes.byteLength;
            if (bytes > maxRawBytes || payloads.size >= maxGuides) {
              throw new Error('Библиотека превышает лимит размера резервной копии');
            }
            payloads.set(cursor.primaryKey, rawBytes);
            cursor.continue();
          });
        });
      });
    });
  }

  restoreLibrary(archive, expectedGuard) {
    return this.#transaction(ALL_STORES, 'readwrite', (tx, read) => {
      const guides = tx.objectStore(GUIDES);
      const payloads = tx.objectStore(PAYLOADS);
      const meta = tx.objectStore(APP_META);
      read(guides.getAll(), current => {
        read(meta.getAll(), state => {
          if (snapshotGuard(current, state) !== expectedGuard) throw new LibraryChangedError();
          const generation = crypto.randomUUID();
          guides.clear();
          payloads.clear();
          meta.clear();
          meta.add({ key: EPOCH, value: generation });
          for (const { record, payload, position } of archive.entries) {
            guides.add({ ...record, generation, revision: crypto.randomUUID() });
            payloads.add(payload);
            if (position) meta.add({ ...position, key: positionKey(record.libraryId) });
          }
          if (archive.activeLibraryId) meta.add({ key: ACTIVE, libraryId: archive.activeLibraryId });
        });
      });
    });
  }

  metadata(libraryId) {
    return this.#transaction(GUIDES, 'readonly', (tx, read, result) => {
      read(tx.objectStore(GUIDES).get(libraryId), result);
    });
  }

  find(identity, expectedEpoch) {
    const names = expectedEpoch === undefined ? GUIDES : [GUIDES, APP_META];
    return this.#transaction(names, 'readonly', (tx, read, result) => {
      this.#withEpoch(tx, read, expectedEpoch, () => {
        read(tx.objectStore(GUIDES).index(CANONICAL_IDENTITY).getAll(identity, 2), matches => {
          if (matches.length > 1) {
            throw new Error('Несколько старых записей совпадают после нормализации издания. Автоматическое обновление отклонено.');
          }
          result(matches[0]);
        });
      });
    });
  }

  open(libraryId, { touch = true, reader = false, expectedEpoch } = {}) {
    const names = reader || expectedEpoch !== undefined ? ALL_STORES : BOTH_STORES;
    return this.#transaction(names, touch || reader ? 'readwrite' : 'readonly', (tx, read, result) => {
      this.#withEpoch(tx, read, expectedEpoch, () => this.#openRecord(tx, read, result, libraryId, touch, reader));
    });
  }

  resume() {
    return this.#transaction(ALL_STORES, 'readwrite', (tx, read, result) => {
      const meta = tx.objectStore(APP_META);
      read(meta.get(ACTIVE), active => {
        if (!active) return;
        if (typeof active.libraryId !== 'string' || !active.libraryId) {
          meta.delete(ACTIVE);
          return;
        }
        this.#openRecord(tx, read, result, active.libraryId, false, true, true);
      });
    });
  }

  #openRecord(tx, read, result, libraryId, touch, reader, allowMissing = false) {
    const guides = tx.objectStore(GUIDES);
    read(guides.get(libraryId), value => {
      if (!value && allowMissing) {
        tx.objectStore(APP_META).delete(ACTIVE);
        return;
      }
      const record = requireRecord(value);
      read(tx.objectStore(PAYLOADS).get(libraryId), payload => {
        if (!payload) {
          if (!allowMissing) throw new Error('Данные гайда отсутствуют в хранилище');
          tx.objectStore(APP_META).delete(ACTIVE);
          return;
        }
        const next = expandedProjection(record, payload);
        const extend = next && next.keys.length > record.progressKeys.length;
        if (next && (reader || !extend)) payload.guide = next.guide;
        if (reader && extend) {
          record.progressKeys = next.keys;
          record.revision = typeof record.revision === 'number' ? record.revision + 1 : crypto.randomUUID();
        }
        if (touch) record.lastOpened = Date.now();
        if (touch || (reader && extend)) guides.put(record);
        const opened = { record, guide: payload.guide };
        if (!reader) {
          result(opened);
          return;
        }
        const owner = crypto.randomUUID();
        const meta = tx.objectStore(APP_META);
        meta.put({ key: ACTIVE, libraryId, owner });
        read(meta.get(positionKey(libraryId)), position => result({ ...opened, owner, position }));
      });
    });
  }

  savePosition(libraryId, owner, position) {
    return this.#withReader(libraryId, owner, meta => meta.put({ ...position, key: positionKey(libraryId) }));
  }

  closeReader(libraryId, owner) {
    return this.#withReader(libraryId, owner, meta => meta.delete(ACTIVE));
  }

  #withReader(libraryId, owner, apply) {
    return this.#transaction(APP_META, 'readwrite', (tx, read, result) => {
      const meta = tx.objectStore(APP_META);
      read(meta.get(ACTIVE), active => {
        const ownsReader = typeof owner === 'string' && active?.libraryId === libraryId && active.owner === owner;
        if (ownsReader) apply(meta);
        result(ownsReader);
      });
    });
  }

  #withEpoch(tx, read, expected, apply) {
    if (expected === undefined) {
      apply();
      return;
    }
    read(tx.objectStore(APP_META).get(EPOCH), epoch => {
      if ((epoch?.value ?? null) !== expected) throw new LibraryChangedError();
      apply();
    });
  }

  add(incoming, expectedEpoch) {
    const { guide, rawBytes, identity, hash, description, sourceRef } = incoming;
    const libraryId = crypto.randomUUID();
    const record = {
      ...description, libraryId, identity, canonicalIdentity: identity, hash, sourceRef,
      title: description.gameTitle,
      revision: 0,
      createdAt: Date.now(),
      lastOpened: 0,
      progress: {},
      session: { section: 'overview', show: false },
    };
    const names = expectedEpoch === undefined ? BOTH_STORES : ALL_STORES;
    return this.#transaction(names, 'readwrite', (tx, read, result) => {
      const guides = tx.objectStore(GUIDES);
      this.#withEpoch(tx, read, expectedEpoch, () => {
        read(guides.index(CANONICAL_IDENTITY).getKey(identity), existing => {
          if (existing !== undefined) throw new StaleRevisionError();
          guides.add(record);
          tx.objectStore(PAYLOADS).add({ libraryId, guide, rawBytes });
          result(record);
        });
      });
    });
  }

  update(libraryId, revision, incoming) {
    return this.#change(libraryId, revision, BOTH_STORES, (record, tx) => {
      if (planUpdate(record, incoming).kind !== 'update') throw new Error('Несовместимое обновление');
      tx.objectStore(PAYLOADS).put({ libraryId, guide: incoming.guide, rawBytes: incoming.rawBytes });
      return {
        ...record, ...incoming.description, hash: incoming.hash,
        session: validSession(record.session, incoming.guide),
      };
    });
  }

  delete(libraryId, revision) {
    return this.#change(libraryId, revision, [...BOTH_STORES, APP_META], (_record, tx, read) => {
      tx.objectStore(PAYLOADS).delete(libraryId);
      const meta = tx.objectStore(APP_META);
      meta.delete(positionKey(libraryId));
      read(meta.get(ACTIVE), active => {
        if (active?.libraryId === libraryId) meta.delete(ACTIVE);
      });
      return null;
    });
  }

  rename(libraryId, revision, title) {
    return this.#change(libraryId, revision, GUIDES, record => ({ ...record, title }));
  }

  saveProgress(libraryId, revision, key, value) {
    return this.#change(libraryId, revision, GUIDES, record => {
      if (!record.progressKeys.includes(key)) throw new Error('Неизвестный ключ прогресса');
      if (marked(record, key) === value) return record;
      return { ...record, progress: { ...record.progress, [key]: value } };
    });
  }

  saveSession(libraryId, revision, session) {
    return this.#change(libraryId, revision, GUIDES, record =>
      session.section === record.session.section && session.show === record.session.show
        ? record : { ...record, session });
  }

  // Derive the allowlist without opening a reader or mutating the catalog.
  async legacyTarget(libraryId) {
    const { record, payload } = await this.#transaction(BOTH_STORES, 'readonly', (tx, read, result) => {
      read(tx.objectStore(GUIDES).get(libraryId), record => {
        read(tx.objectStore(PAYLOADS).get(libraryId), payload => result({ record, payload }));
      });
    });
    if (!record) return undefined;
    if (!payload) throw new Error('Данные гайда отсутствуют в хранилище');
    const next = expandedProjection(record, payload);
    return next ? { ...record, progressKeys: next.keys } : record;
  }

  async mergeProgress(libraryId, revision, keys) {
    // Re-derive run keys from local data. The revision is checked again inside
    // the write transaction, so an intervening replacement invalidates the merge.
    const target = keys.some(key => key.startsWith('run:')) ? await this.legacyTarget(libraryId) : null;
    if (target) checkRevision(target, revision);
    return this.#change(libraryId, revision, GUIDES, record => {
      const progressKeys = target?.progressKeys ?? record.progressKeys;
      const allowed = new Set(progressKeys);
      const progress = { ...record.progress };
      let changed = false;
      for (const key of keys) {
        if (!allowed.has(key)) throw new Error('Неизвестный ключ прогресса');
        if (progress[key] === true) continue;
        progress[key] = true;
        changed = true;
      }
      return changed ? { ...record, progressKeys, progress } : record;
    });
  }

  #change(libraryId, revision, names, apply) {
    return this.#transaction(names, 'readwrite', (tx, read, result) => {
      const guides = tx.objectStore(GUIDES);
      read(guides.get(libraryId), record => {
        checkRevision(record, revision);
        const changed = apply(record, tx, read);
        if (changed === null) {
          guides.delete(libraryId);
          result(null);
        } else if (changed === record) {
          result(record);
        } else {
          const revision = typeof record.revision === 'number' ? record.revision + 1 : crypto.randomUUID();
          const next = { ...changed, revision };
          guides.put(next);
          result(next);
        }
      });
    });
  }
}
