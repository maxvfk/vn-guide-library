import { showCatalog } from './catalog.js';
import { button, el } from './dom.js';
import { LocalGuideProvider, requireWebCrypto } from './guide-provider.js';
import { LibraryStore } from './library-store.js';
import { showViewer } from './viewer.js';

const root = document.getElementById('app');
const status = el('p', '', 'status');
status.setAttribute('role', 'status');
const body = el('div');
root.replaceChildren(status, body);

function say(message, error = false) {
  status.textContent = message;
  status.classList.toggle('error', error);
}

const store = new LibraryStore();
const provider = new LocalGuideProvider();

async function library({ preserveStatus = false } = {}) {
  await showCatalog(body, store, provider, { open, say });
  if (!preserveStatus) say('');
}

async function open(id) {
  showViewer(body, store, await store.open(id), { leave: library, say });
  say('');
}

async function start() {
  body.replaceChildren(el('p', 'Открытие локального хранилища…'));
  try {
    requireWebCrypto();
    await library();
  } catch (error) {
    say('Локальное хранилище недоступно. ' + error.message, true);
    body.replaceChildren(button('Повторить', start));
  }
}

void start();
