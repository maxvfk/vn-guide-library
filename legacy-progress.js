import { marked } from './guide.js';
import { jsonObject, readJSONFile, requireFields } from './json-file.js';

const LEGACY_SCHEMA = 'vn-guide-progress/v1';
const MAX_LEGACY_BYTES = 2 * 1024 ** 2;
const KEY = /^(?:(?:end|extra|run):[A-Za-z0-9_.-]{1,160}|step:[A-Za-z0-9_.-]{1,160}:[A-Za-z0-9_.-]{1,160})$/;

export async function previewLegacyProgress(file, record) {
  const data = await readJSONFile(file, MAX_LEGACY_BYTES, 'Файл старых отметок');
  if (!jsonObject(data) || data.schema !== LEGACY_SCHEMA) throw new Error('Неподдерживаемая версия файла отметок');
  const fields = ['schema', 'guideId', 'edition', 'checked'];
  if (Object.hasOwn(data, 'exportedAt')) {
    if (typeof data.exportedAt !== 'string' || data.exportedAt.length !== 24 ||
        !Number.isFinite(Date.parse(data.exportedAt)) || new Date(data.exportedAt).toISOString() !== data.exportedAt) {
      throw new Error('Некорректная дата экспорта');
    }
    fields.push('exportedAt');
  }
  requireFields(data, fields, 'файл старых отметок');
  if (typeof data.guideId !== 'string' || typeof data.edition !== 'string' || data.edition.trim().length > 200 ||
      JSON.stringify([data.guideId, data.edition.trim()]) !== record.canonicalIdentity) {
    throw new Error('Файл отметок относится к другой игре или изданию');
  }
  if (!jsonObject(data.checked)) throw new Error('Поле checked должно содержать объект логических отметок');
  const entries = Object.entries(data.checked);
  if (entries.length > 10_000 || entries.some(([key, value]) => !KEY.test(key) || typeof value !== 'boolean')) {
    throw new Error('Недопустимые ключи или значения в файле старых отметок');
  }
  const allowed = new Set(record.progressKeys);
  let found = 0;
  let unknown = 0;
  const additions = [];
  for (const [key, checked] of entries) {
    if (!allowed.has(key)) unknown++;
    else {
      found++;
      if (checked && !marked(record, key)) additions.push(key);
    }
  }
  return { found, unknown, additions };
}
