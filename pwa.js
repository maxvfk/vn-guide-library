import { append, button, el } from './dom.js';

function setupStorage(panel) {
  const state = el('p', '', 'muted');
  state.id = 'storage-status';
  state.setAttribute('aria-live', 'polite');
  const storage = navigator.storage;
  const request = button('Запросить защиту данных', async () => {
    request.disabled = true;
    try {
      show(await storage.persist(), true);
    } catch {
      show(false, true);
    }
    request.disabled = false;
  });
  function show(granted, requested = false) {
    state.textContent = granted
      ? 'Защита хранилища предоставлена. Данные могут быть удалены при очистке браузера.'
      : (requested ? 'Браузер отклонил запрос защиты хранилища.' : 'Защита хранилища ещё не запрошена.')
        + ' Браузер может удалить данные при нехватке места.';
    request.hidden = granted;
  }
  append(panel, state, request);
  if (!storage?.persist) {
    state.textContent = 'Браузер не поддерживает защиту хранилища. Данные могут быть удалены.';
    request.hidden = true;
    return;
  }
  request.disabled = true;
  Promise.resolve().then(() => storage.persisted?.()).then(show, () => show(false))
    .finally(() => { request.disabled = false; });
}

function setupInstall(panel) {
  let prompt;
  const install = button('Установить приложение', async () => {
    if (!prompt) return;
    const event = prompt;
    prompt = undefined;
    install.hidden = true;
    try {
      await event.prompt();
    } catch {
      install.hidden = false;
      prompt = event;
    }
  });
  install.hidden = true;
  panel.append(install);
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    prompt = event;
    install.hidden = false;
  });
  window.addEventListener('appinstalled', () => { install.hidden = true; });
}

export function setupPWA(root, flush) {
  const state = el('p', '', 'muted');
  state.id = 'offline-status';
  state.setAttribute('aria-live', 'polite');
  const action = button('', async () => {
    action.disabled = true;
    try {
      await controlAction?.();
    } finally {
      action.disabled = false;
    }
  });
  const settings = append(el('details'), el('summary', 'Хранилище приложения'));
  append(root, state, action, settings);
  setupStorage(settings);
  setupInstall(root);

  let controlAction;
  function show(text, label, handler) {
    state.textContent = text;
    action.hidden = !label;
    action.textContent = label ?? '';
    controlAction = handler;
  }

  if (!('serviceWorker' in navigator)) {
    show('Браузер не поддерживает офлайн-режим приложения.');
    return;
  }

  const workers = navigator.serviceWorker;
  let registration;
  let installingFailed = false;
  function refresh() {
    if (registration?.waiting) {
      show('Офлайн-режим готов. Доступно обновление.', 'Сохранить перед закрытием', async () => {
        if (await flush()) {
          show('Сохранение завершено. Закройте все окна VN Guide Library и откройте приложение снова.');
        }
      });
    } else if (workers.controller) {
      if (installingFailed) {
        show('Обновление не загрузилось. Текущая версия доступна офлайн.', 'Повторить обновление', retry);
      } else {
        show('Офлайн-режим готов.');
      }
    } else if (registration?.active?.state === 'activated') {
      show('Оболочка сохранена. Откройте её из офлайн-кеша.', 'Включить офлайн-режим', async () => {
        if (await flush()) location.reload();
      });
    } else if (installingFailed) {
      show('Не удалось подготовить офлайн-режим.', 'Повторить настройку офлайн', retry);
    } else {
      show('Подготовка офлайн-режима…');
    }
  }

  function observe(worker) {
    if (!worker) return;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'redundant') installingFailed = true;
      refresh();
    });
  }

  async function register({ reinstall = false } = {}) {
    try {
      registration = await workers.getRegistration();
      if (!registration || reinstall) {
        registration = await workers.register(new URL('./sw.js', import.meta.url), { updateViaCache: 'none' });
      }
      registration.addEventListener('updatefound', () => {
        installingFailed = false;
        observe(registration.installing);
        refresh();
      });
      observe(registration.installing);
      observe(registration.active?.state === 'activating' ? registration.active : null);
      refresh();
    } catch {
      installingFailed = true;
      refresh();
    }
  }

  async function retry() {
    installingFailed = false;
    if (!registration?.active && !registration?.waiting && !registration?.installing) {
      await register({ reinstall: true });
      return;
    }
    try {
      await registration.update();
    } catch {
      installingFailed = true;
    }
    refresh();
  }

  workers.addEventListener('controllerchange', refresh);
  refresh();
  void register();
}
