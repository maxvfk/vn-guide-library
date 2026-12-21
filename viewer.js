import { append, button, el, option } from './dom.js';
import { marked, sections, validSession } from './guide.js';
import { createGuideSearch } from './guide-search.js';
import { StaleRevisionError } from './library-store.js';
import { trackPosition } from './reading-position.js';
import { renderGuide, updateReaderProgress } from './renderer.js';

export function showViewer(root, store, opened, { leave, say, openData }) {
  // This queue and all of its callbacks belong to one opening of one guide.
  let { record, guide } = opened;
  const id = record.libraryId;
  const { owner } = opened;
  let queue = Promise.resolve();
  let generation = 0;
  let pending = 0;
  let closing = false;
  let departure;
  let unavailable = false;
  let failures = [];
  let positionError = '';
  const pendingMarks = new Map();

  function report(message = '', extraError = '') {
    const errors = [...failures, positionError, extraError].filter(Boolean);
    say(errors.length ? errors.join('\n') : message, errors.length > 0);
  }

  const back = button('← Библиотека', () => { departure = returnToCatalog(); });
  async function returnToCatalog() {
    closing = true;
    back.disabled = true;
    try {
      await queue;
      position.flush();
      await queue;
      await leave({
        beforeShow: () => store.closeReader(id, owner),
        preserveStatus: failures.length > 0 || Boolean(positionError),
      });
      position.stop();
    } catch (error) {
      report('', error.message);
      closing = false;
      back.disabled = false;
      syncControls();
    }
  }
  const title = el('h1', record.title);
  const select = el('select');
  select.setAttribute('aria-label', 'Раздел гайда');
  select.addEventListener('change', () => navigate(select.value));
  const spoiler = button('', () => saveSession(session => ({ ...session, show: !session.show })));
  const search = createGuideSearch(navigate);
  const controls = append(el('div', undefined, 'section-controls'), select,
    append(el('div', undefined, 'toolbar'), spoiler, button('Данные библиотеки', openData)));
  const content = el('div');
  root.replaceChildren(back, title, search.panel, controls, content);
  const position = trackPosition(content, () => {
    const { section, show } = validSession(record.session, guide);
    return { hash: record.hash, section, show };
  }, (snapshot, retry) => {
    queue = queue.then(async () => {
      try {
        const saved = await store.savePosition(id, owner, snapshot);
        if (positionError) {
          positionError = '';
          report(saved ? 'Позиция чтения сохранена' : '');
        }
      } catch (error) {
        retry();
        positionError = 'Не удалось сохранить позицию чтения: ' + error.message;
        report();
      }
    });
  });

  let inputs;
  let renderedSession;
  function setSections() {
    select.replaceChildren(...sections(guide).map(([value, name]) => option(value, name)));
  }

  function syncControls() {
    const session = validSession(record.session, guide);
    select.value = session.section;
    select.disabled = unavailable;
    spoiler.disabled = unavailable;
    const label = session.show ? 'Скрыть спойлеры' : 'Показать спойлеры';
    if (spoiler.textContent !== label) spoiler.textContent = label;
    if (title.textContent !== record.title) title.textContent = record.title;
    search.panel.inert = unavailable;
  }

  function syncMark(key) {
    const input = inputs.get(key);
    if (!input) return;
    input.checked = pendingMarks.get(key)?.value ?? marked(record, key);
    input.disabled = unavailable;
  }

  function syncView({ rebuild = false } = {}) {
    syncControls();
    const session = validSession(record.session, guide);
    const sectionChanged = renderedSession && renderedSession.section !== session.section;
    search.update(guide, session.show);
    if (rebuild || renderedSession?.section !== session.section || renderedSession.show !== session.show) {
      renderedSession = session;
      inputs = renderGuide(content, guide, record, session.section, session.show, { navigate, check });
    } else {
      updateReaderProgress(content, guide, record);
    }
    if (rebuild) window.scrollTo(0, 0);
    else if (sectionChanged) window.scrollTo(0, content.offsetTop - controls.offsetHeight);
    for (const key of inputs.keys()) syncMark(key);
  }

  async function recover(error) {
    const saved = await store.metadata(id);
    const changed = saved?.revision !== record.revision;
    if (error instanceof StaleRevisionError || changed) {
      generation++;
      pendingMarks.clear();
    }
    if (!saved) {
      unavailable = true;
      throw new Error('Гайд удалён в другой вкладке. Вернитесь в библиотеку.');
    }
    if (saved.generation !== record.generation) {
      unavailable = true;
      throw new Error('Библиотека восстановлена в другой вкладке. Откройте гайд из свежего каталога.');
    }
    const rebuild = saved.hash !== record.hash;
    if (rebuild) {
      const current = await store.open(id, { touch: false });
      record = current.record;
      guide = current.guide;
      setSections();
    } else {
      record = saved;
    }
    syncView({ rebuild });
  }

  function enqueue(action) {
    const scheduledGeneration = generation;
    if (pending === 0) failures = [];
    pending++;
    report('Сохранение…');
    queue = queue.then(async () => {
      if (scheduledGeneration !== generation) return;
      try {
        record = await action.save();
        action.finish?.();
        action.afterRender?.();
        report(action.message);
      } catch (error) {
        action.finish?.();
        const stale = error instanceof StaleRevisionError;
        if (stale) {
          generation++;
          pendingMarks.clear();
        }
        try {
          await recover(error);
          failures.push(stale ? 'Изменения из другой вкладки загружены. Повторите несохранённые действия.'
            : 'Не удалось сохранить: ' + error.message);
        } catch (recoveryError) {
          syncView();
          failures.push('Не удалось сохранить: ' + error.message + '\n' + recoveryError.message);
        }
        report();
      }
    }).finally(() => { pending--; });
  }

  function check(key, value) {
    if (closing || unavailable) {
      syncMark(key);
      return;
    }
    const action = {
      value,
      save: () => store.saveProgress(id, record.revision, key, value),
      finish: () => {
        if (pendingMarks.get(key) === action) pendingMarks.delete(key);
        syncMark(key);
        updateReaderProgress(content, guide, record);
      },
      message: 'Прогресс сохранён',
    };
    pendingMarks.set(key, action);
    enqueue(action);
  }

  function saveSession(change, target) {
    if (closing || unavailable) {
      syncControls();
      return;
    }
    enqueue({
      save: () => store.saveSession(id, record.revision, change(validSession(record.session, guide))),
      afterRender: () => {
        syncView();
        const destination = target && document.getElementById(target);
        if (destination && content.contains(destination)) {
          destination.focus({ preventScroll: true });
          destination.scrollIntoView({ block: 'center' });
        }
        position.schedule();
      },
      message: 'Раздел сохранён',
    });
  }

  function navigate(section, target) {
    saveSession(session => ({ ...session, section }), target);
  }

  setSections();
  syncView();
  position.restore(opened.position);
  return {
    dispose: position.stop,
    refresh: () => recover(),
    async flush() {
      await queue;
      position.flush();
      await queue;
      await departure;
      return failures.length === 0 && !positionError;
    },
  };
}
