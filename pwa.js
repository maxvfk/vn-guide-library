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
  const appScope = new URL('./', import.meta.url).href;
  const workerUrl = new URL('./sw.js', import.meta.url).href;
  const observed = new WeakSet();
  let registration;
  let installAttempt;
  let preparedUpdate;
  let installingFailed = false;
  let scopeOccupied = false;
  let checkedController;
  let shellReady;
  let checkNumber = 0;

  const ownWorker = worker => worker?.scriptURL === workerUrl;
  function controller() {
    const worker = workers.controller;
    return registration?.scope === appScope && ownWorker(worker) && worker === registration.active ? worker : null;
  }

  function refresh() {
    const controlled = controller();
    const ready = controlled && controlled === checkedController && shellReady === true;
    if (ownWorker(registration?.waiting)) {
      installingFailed = false;
      if (registration.waiting === preparedUpdate) {
        show('Сохранение завершено. Закройте все окна VN Guide Library и откройте приложение снова.');
        return;
      }
      const message = ready ? 'Офлайн-режим готов. Доступно обновление.'
        : 'Доступно обновление. Офлайн-режим этой вкладки не подтверждён.';
      show(message, 'Сохранить перед закрытием', async () => {
        if (await flush()) {
          preparedUpdate = registration.waiting;
          refresh();
        }
      });
    } else if (ready) {
      if (installingFailed) {
        show('Обновление не загрузилось. Текущая версия доступна офлайн.', 'Повторить обновление', retry);
      } else {
        show('Офлайн-режим готов.');
      }
    } else if (controlled && checkedController === controlled && shellReady === false) {
      show('Офлайн-кеш неполон. Подключитесь к сети для восстановления.', 'Восстановить оболочку', reload);
    } else if (controlled) {
      show('Проверка офлайн-кеша…');
    } else if (ownWorker(registration?.active) && registration.active.state === 'activated') {
      show('Оболочка сохранена. Откройте её из офлайн-кеша.', 'Включить офлайн-режим', reload);
    } else if (scopeOccupied) {
      show('В этой области уже зарегистрирован другой Service Worker. Автономный режим VN Guide Library недоступен.');
    } else if (installingFailed) {
      show('Не удалось подготовить офлайн-режим.', 'Повторить настройку офлайн', retry);
    } else {
      show('Подготовка офлайн-режима…');
    }
  }

  async function reload() {
    if (await flush()) location.reload();
  }

  function probe(worker) {
    return new Promise(resolve => {
      const { port1, port2 } = new MessageChannel();
      function finish(ready) {
        clearTimeout(timer);
        port1.close();
        resolve(ready);
      }
      const timer = setTimeout(() => finish(false), 2500);
      port1.onmessage = event => finish(event.data?.ready === true);
      try {
        worker.postMessage('vn-guide-library:offline-status', [port2]);
      } catch {
        finish(false);
      }
    });
  }

  async function verify() {
    const requested = ++checkNumber;
    const worker = controller();
    refresh();
    if (!worker) return;
    const ready = await probe(worker);
    if (requested !== checkNumber || worker !== controller()) return;
    checkedController = worker;
    shellReady = ready;
    refresh();
  }

  function observe(worker) {
    if (!ownWorker(worker) || observed.has(worker)) return;
    observed.add(worker);
    worker.addEventListener('statechange', () => {
      if (installAttempt === worker) {
        // An installed worker can later become redundant because a newer release superseded it.
        if (worker.state === 'installed' || worker.state === 'activating' || worker.state === 'activated') {
          installAttempt = undefined;
          installingFailed = false;
        } else if (worker.state === 'redundant') {
          installAttempt = undefined;
          installingFailed = !registration.waiting && (!registration.installing || registration.installing === worker);
        }
      }
      void verify();
    });
  }

  function watchInstall() {
    const worker = registration.installing;
    if (ownWorker(worker)) {
      installAttempt = worker;
      installingFailed = false;
      observe(worker);
    }
    void verify();
  }

  async function register({ reinstall = false } = {}) {
    try {
      let next = await workers.getRegistration(appScope);
      if (next?.scope !== appScope) next = undefined;
      // Preserve a registration even if another script owns our exact scope.
      scopeOccupied = [next?.active, next?.waiting, next?.installing].some(worker => worker && !ownWorker(worker));
      if (scopeOccupied) {
        registration = undefined;
        refresh();
        return;
      }
      if (!next || reinstall) next = await workers.register(workerUrl, { scope: appScope, updateViaCache: 'none' });
      if (registration !== next) {
        registration = next;
        registration.addEventListener('updatefound', watchInstall);
      }
      observe(registration.active?.state === 'activating' ? registration.active : null);
      watchInstall();
    } catch {
      installingFailed = true;
      void verify();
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
    void verify();
  }

  workers.addEventListener('controllerchange', verify);
  for (const event of ['focus', 'online', 'offline']) window.addEventListener(event, verify);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void verify();
  });
  refresh();
  void register();
}
