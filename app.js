import { showCatalog } from './catalog.js';
import { setupDataControls } from './data-controls.js';
import { button, el } from './dom.js';
import { LocalGuideProvider, requireWebCrypto } from './guide-provider.js';
import { LibraryStore } from './library-store.js';
import { setupPWA } from './pwa.js';
import { showViewer } from './viewer.js';

const root = document.getElementById('app');
const status = el('p', '', 'status');
status.setAttribute('role', 'status');
const body = el('div');
root.replaceChildren(status, body);
history.scrollRestoration = 'manual';

function say(message, error = false) {
  status.textContent = message;
  status.classList.toggle('error', error);
}

const store = new LibraryStore();
const provider = new LocalGuideProvider();
let view;
let reading = false;
let starting;

async function library({ beforeShow, preserveStatus = false } = {}) {
  view = await showCatalog(body, store, provider, { open, say, beforeShow });
  reading = false;
  dataControls.setReading(false);
  window.scrollTo(0, 0);
  if (!preserveStatus) say('');
}

function reader(opened) {
  view = showViewer(body, store, opened, { leave: library, say, openData: dataControls.show });
  reading = true;
  dataControls.setReading(true);
  say('');
}

async function open(id, expectedEpoch) {
  reader(await store.open(id, { reader: true, expectedEpoch }));
}

async function start(message = '') {
  body.replaceChildren(el('p', 'Открытие локального хранилища…'));
  try {
    requireWebCrypto();
    const opened = await store.resume();
    if (opened) reader(opened);
    else await library();
    if (message) say(message);
  } catch (error) {
    say('Локальное хранилище недоступно. ' + error.message, true);
    body.replaceChildren(button('Повторить', () => { starting = start(); }));
  }
}

async function drainViews() {
  await starting;
  let current;
  do {
    current = view;
    if (current && !await current.flush()) return false;
  } while (current !== view);
  return true;
}

async function withLockedView(action) {
  body.inert = true;
  try {
    return await action();
  } finally {
    body.inert = false;
  }
}

starting = start();
const controls = document.getElementById('pwa');
setupPWA(controls, async () => {
  await dataControls.flush();
  return withLockedView(drainViews);
});
const dataControls = setupDataControls(controls, store, {
  settled: action => withLockedView(async () => {
    if (!await drainViews()) throw new Error('В текущем гайде есть несохранённые изменения. Повторите запись.');
    return action();
  }),
  async restored() {
    view?.dispose?.();
    view = undefined;
    starting = start('Библиотека восстановлена');
    await starting;
  },
  async progressImported() {
    if (reading) await view.refresh();
    else await library();
  },
});
