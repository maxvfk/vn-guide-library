import { describeGuide, guideIdentity } from './guide.js';
import { MAX_BYTES, parseGuide } from './schema.js';

export function requireWebCrypto() {
  if (!globalThis.crypto?.subtle || !globalThis.crypto.randomUUID) {
    throw new Error('Для импорта нужен Web Crypto. Откройте приложение через HTTPS или localhost.');
  }
}

export async function inspectGuideBytes(rawBytes) {
  requireWebCrypto();
  if (rawBytes.byteLength > MAX_BYTES) throw new Error('Файл больше 2 МБ');
  let raw;
  try {
    raw = new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
  } catch {
    throw new Error('Файл содержит некорректный UTF-8');
  }
  const guide = parseGuide(raw);
  const identity = guideIdentity(guide);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', rawBytes));
  const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  return {
    guide, rawBytes, hash, identity,
    description: describeGuide(guide),
    sourceRef: { providerId: 'local', sourceId: identity },
  };
}

// A source adapter supplies bytes and their descriptor. User state belongs to LibraryStore.
export class LocalGuideProvider {
  async read(file) {
    if (file.size > MAX_BYTES) throw new Error('Файл больше 2 МБ');
    return inspectGuideBytes(await file.arrayBuffer());
  }
}
