export async function readJSONFile(file, maxBytes, label) {
  if (file.size > maxBytes) throw new Error(label + ' превышает лимит размера');
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    return JSON.parse(text);
  } catch {
    throw new Error(label + ' должен содержать корректный JSON в UTF-8');
  }
}

export function jsonObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function requireFields(value, fields, label) {
  if (!jsonObject(value) || Object.keys(value).length !== fields.length ||
      fields.some(key => !Object.hasOwn(value, key))) {
    throw new Error('Некорректная структура: ' + label);
  }
  return value;
}
