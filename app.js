import { showCatalog } from './catalog.js';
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
let starting;

async function library({ beforeShow, preserveStatus = false } = {}) {
  view = await showCatalog(body, store, provider, { open, say, beforeShow });
  window.scrollTo(0, 0);
  if (!preserveStatus) say('');
}

function reader(opened) {
  view = showViewer(body, store, opened, { leave: library, say });
  say('');
}

async function open(id) {
  reader(await store.open(id, { reader: true }));
}

async function start() {
  body.replaceChildren(el('p', 'Открытие локального хранилища…'));
  try {
    requireWebCrypto();
    const opened = await store.resume();
    if (opened) reader(opened);
    else await library();
  } catch (error) {
    say('Локальное хранилище недоступно. ' + error.message, true);
    body.replaceChildren(button('Повторить', () => { starting = start(); }));
  }
}

async function flush() {
  body.inert = true;
  try {
    await starting;
    let current;
    do {
      current = view;
      if (current && !await current.flush()) return false;
    } while (current !== view);
    return true;
  } finally {
    body.inert = false;
  }
}

starting = start();
setupPWA(document.getElementById('pwa'), flush);
