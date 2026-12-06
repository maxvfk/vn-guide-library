import { describeGuide, guideIdentity, marked, planUpdate, validSession } from './guide.js';

export const DB_NAME = 'vn-guide-library-v1';
const DB_VERSION = 3;
const GUIDES = 'guides';
const PAYLOADS = 'guide_payloads';
const BOTH_STORES = [GUIDES, PAYLOADS];
const CANONICAL_IDENTITY = 'canonicalIdentity';
const APP_META = 'app_meta';
const ACTIVE = 'active';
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

  metadata(libraryId) {
    return this.#transaction(GUIDES, 'readonly', (tx, read, result) => {
      read(tx.objectStore(GUIDES).get(libraryId), result);
    });
  }

  find(identity) {
    return this.#transaction(GUIDES, 'readonly', (tx, read, result) => {
      read(tx.objectStore(GUIDES).index(CANONICAL_IDENTITY).getAll(identity, 2), matches => {
        if (matches.length > 1) {
          throw new Error('Несколько старых записей совпадают после нормализации издания. Автоматическое обновление отклонено.');
        }
        result(matches[0]);
      });
    });
  }

  open(libraryId, { touch = true, reader = false } = {}) {
    const names = reader ? [...BOTH_STORES, APP_META] : BOTH_STORES;
    return this.#transaction(names, touch || reader ? 'readwrite' : 'readonly', (tx, read, result) => {
      this.#openRecord(tx, read, result, libraryId, touch, reader);
    });
  }

  resume() {
    return this.#transaction([...BOTH_STORES, APP_META], 'readwrite', (tx, read, result) => {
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
        if (touch) {
          record.lastOpened = Date.now();
          guides.put(record);
        }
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
        const ownsReader = active?.libraryId === libraryId && active.owner === owner;
        if (ownsReader) apply(meta);
        result(ownsReader);
      });
    });
  }

  add(incoming) {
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
    return this.#transaction(BOTH_STORES, 'readwrite', (tx, read, result) => {
      const guides = tx.objectStore(GUIDES);
      read(guides.index(CANONICAL_IDENTITY).getKey(identity), existing => {
        if (existing !== undefined) throw new StaleRevisionError();
        guides.add(record);
        tx.objectStore(PAYLOADS).add({ libraryId, guide, rawBytes });
        result(record);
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
          const next = { ...changed, revision: record.revision + 1 };
          guides.put(next);
          result(next);
        }
      });
    });
  }
}
