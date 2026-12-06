import { append, button, el, option } from './dom.js';
import { marked, sections, validSession } from './guide.js';
import { StaleRevisionError } from './library-store.js';
import { renderGuide } from './renderer.js';

export function showViewer(root, store, opened, { leave, say }) {
  // This queue and all of its callbacks belong to one opening of one guide.
  let { record, guide } = opened;
  const id = record.libraryId;
  let queue = Promise.resolve();
  let generation = 0;
  let pending = 0;
  let closing = false;
  let unavailable = false;
  let failures = [];
  const pendingMarks = new Map();

  const back = button('← Библиотека', async () => {
    closing = true;
    back.disabled = true;
    try {
      await queue;
      await leave({ preserveStatus: failures.length > 0 });
    } catch (error) {
      say(error.message, true);
      closing = false;
      back.disabled = false;
      syncControls();
    }
  });
  const title = el('h1', record.title);
  const select = el('select');
  select.setAttribute('aria-label', 'Раздел гайда');
  select.addEventListener('change', () => navigate(select.value));
  const spoiler = button('', () => saveSession(session => ({ ...session, show: !session.show })));
  const controls = append(el('div', undefined, 'section-controls'), select,
    append(el('div', undefined, 'toolbar'), spoiler));
  const content = el('div');
  root.replaceChildren(back, title, controls, content);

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
    if (rebuild || renderedSession?.section !== session.section || renderedSession.show !== session.show) {
      renderedSession = session;
      inputs = renderGuide(content, guide, record, session.section, session.show, { navigate, check });
    }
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
    say(failures.length ? failures.join('\n') : 'Сохранение…', failures.length > 0);
    queue = queue.then(async () => {
      if (scheduledGeneration !== generation) return;
      try {
        record = await action.save();
        action.finish?.();
        action.afterRender?.();
        if (!failures.length) say(action.message);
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
        say(failures.join('\n'), true);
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
        if (!target) return;
        const collection = document.getElementById('collection-' + target);
        collection?.focus({ preventScroll: true });
        collection?.scrollIntoView({ block: 'center' });
      },
      message: 'Раздел сохранён',
    });
  }

  function navigate(section, target) {
    saveSession(session => ({ ...session, section }), target);
  }

  setSections();
  syncView();
}
