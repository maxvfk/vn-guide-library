import { BACKUP_LIMITS, buildBackup, readBackup } from './backup.js';
import { append, button, el, option } from './dom.js';
import { previewLegacyProgress } from './legacy-progress.js';
import { LibraryChangedError } from './library-store.js';

function fileInput(label) {
  const input = el('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.setAttribute('aria-label', label);
  return input;
}

function downloadLink(blob, label, prefix) {
  const link = el('a', label, 'backup-download');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = `${prefix}-${new Date().toISOString().slice(0, 10)}.backup.json`;
  return { link, dispose: () => URL.revokeObjectURL(url) };
}

function fileFrom(input) {
  const file = input.files[0];
  input.value = '';
  return file;
}

export function setupDataControls(root, store, { settled, restored, progressImported }) {
  const dialog = el('dialog', undefined, 'data-dialog');
  dialog.setAttribute('aria-labelledby', 'data-title');
  const heading = el('h2', 'Данные библиотеки');
  heading.id = 'data-title';
  const notice = el('p', '', 'status');
  notice.setAttribute('aria-live', 'polite');
  const fields = el('fieldset');
  const downloads = el('div');
  const restoreInput = fileInput('Файл резервной копии');
  const restorePreview = el('div');
  const legacyInput = fileInput('Файл старых отметок');
  const target = el('select');
  target.setAttribute('aria-label', 'Целевой гайд');
  const legacyPreview = el('div');
  let operation;
  let exportDownload;
  let replacement;
  let legacy;
  let targetGenerations;

  function report(message = '', error = false) {
    notice.textContent = message;
    notice.classList.toggle('error', error);
  }

  function show() {
    report('');
    dialog.showModal();
    run(loadTargets);
  }
  const open = button('Данные библиотеки', show);
  const close = button('Закрыть', () => dialog.close());

  function run(work) {
    if (fields.disabled) return;
    fields.disabled = true;
    operation = (async () => {
      try {
        await work();
      } catch (error) {
        report(error.name === 'QuotaExceededError' ? 'Недостаточно места в хранилище. Изменения отменены.' : error.message,
          true);
      } finally {
        fields.disabled = false;
      }
    })();
  }

  function cancelRestore() {
    replacement?.download.dispose();
    replacement = undefined;
    restorePreview.replaceChildren();
  }

  function resetLegacy() {
    legacy = undefined;
    legacyPreview.replaceChildren();
  }

  async function loadTargets() {
    const records = await store.list();
    targetGenerations = new Map(records.map(record => [record.libraryId, record.generation]));
    target.replaceChildren(option('', 'Выберите гайд'), ...records.map(record =>
      option(record.libraryId, record.edition ? record.title + ' · ' + record.edition : record.title)));
    legacyInput.disabled = true;
  }

  function snapshot() {
    return store.backupSnapshot(BACKUP_LIMITS.guides, BACKUP_LIMITS.raw);
  }

  function prepareExport() {
    run(async () => {
      report('Подготовка резервной копии…');
      const current = await settled(snapshot);
      const blob = await buildBackup(current);
      exportDownload?.dispose();
      exportDownload = downloadLink(blob, 'Скачать резервную копию', 'vn-guide-library');
      downloads.replaceChildren(exportDownload.link);
      report('Копия подготовлена. Скачайте файл и сохраните его в безопасном месте.');
    });
  }

  function showRestore(archive, guard, currentCount, blob) {
    const download = downloadLink(blob, 'Скачать копию текущей библиотеки', 'vn-guide-library-before-restore');
    replacement = { archive, guard, download };
    const acknowledgment = el('input');
    acknowledgment.type = 'checkbox';
    acknowledgment.disabled = true;
    download.link.addEventListener('click', () => { acknowledgment.disabled = false; });
    const label = append(el('label', undefined, 'check'), acknowledgment, el('span', 'Копия текущей библиотеки сохранена'));
    const replace = button('Заменить библиотеку', () => {
      if (!acknowledgment.checked || !replacement) return;
      if (!confirm('Заменить всю текущую библиотеку данными из этой копии?')) return;
      const selected = replacement;
      run(async () => {
        try {
          await settled(() => store.restoreLibrary(selected.archive, selected.guard));
        } catch (error) {
          if (error instanceof LibraryChangedError) cancelRestore();
          throw error;
        }
        dialog.close();
        await restored();
      });
    }, 'danger');
    replace.disabled = true;
    acknowledgment.addEventListener('change', () => { replace.disabled = !acknowledgment.checked; });
    const actions = append(el('div', undefined, 'toolbar'), replace,
      button('Отменить восстановление', () => { cancelRestore(); report('Восстановление отменено.'); }));
    restorePreview.replaceChildren(
      el('p', `В копии гайдов: ${archive.entries.length}, отмеченных пунктов: ${archive.marks}.`),
      el('p', `Текущая библиотека будет полностью заменена. Гайдов сейчас: ${currentCount}.`),
      download.link, label, actions);
  }

  restoreInput.addEventListener('change', () => {
    const file = fileFrom(restoreInput);
    if (!file) return;
    cancelRestore();
    run(async () => {
      report('Проверяем файл…');
      const archive = await readBackup(file);
      const current = await settled(snapshot);
      const blob = await buildBackup(current);
      showRestore(archive, current.guard, current.guides.length, blob);
      report('Проверка завершена. Скачайте копию текущей библиотеки перед заменой.');
    });
  });

  target.addEventListener('change', () => {
    resetLegacy();
    legacyInput.disabled = !target.value;
  });
  legacyInput.addEventListener('change', () => {
    const file = fileFrom(legacyInput);
    if (!file) return;
    const libraryId = target.value;
    resetLegacy();
    run(async () => {
      report('');
      const record = await store.legacyTarget(libraryId);
      if (!record) throw new Error('Целевой гайд уже удалён. Откройте свежий список.');
      if (!targetGenerations?.has(libraryId) || record.generation !== targetGenerations.get(libraryId)) {
        throw new LibraryChangedError();
      }
      const { found, unknown, additions } = await previewLegacyProgress(file, record);
      legacy = { record, additions };
      const apply = button('Добавить отметки', () => {
        if (!legacy) return;
        const selected = legacy;
        run(async () => {
          try {
            await settled(() => store.mergeProgress(selected.record.libraryId, selected.record.revision, selected.additions));
          } finally {
            resetLegacy();
          }
          await progressImported();
          report(`Добавлено отметок: ${selected.additions.length}.`);
        });
      });
      apply.disabled = additions.length === 0;
      legacyPreview.replaceChildren(
        el('p', `Найдено ключей: ${found}. Неизвестных: ${unknown}. Будет добавлено: ${additions.length}.`),
        apply);
    });
  });

  dialog.addEventListener('cancel', event => { if (fields.disabled) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    exportDownload?.dispose();
    exportDownload = undefined;
    downloads.replaceChildren();
    cancelRestore();
    resetLegacy();
    target.replaceChildren();
  });

  append(fields,
    el('p', 'Копия содержит частные гайды и отметки в незашифрованном виде. Храните её локально.'),
    button('Подготовить резервную копию', prepareExport), downloads,
    el('h3', 'Восстановление библиотеки'), restoreInput, restorePreview,
    el('h3', 'Старые отметки'), target, legacyInput, legacyPreview,
    close);
  append(dialog, heading, notice, fields);
  root.append(open, dialog);
  return {
    show,
    setReading(value) { open.hidden = value; },
    async flush() { await operation; },
  };
}
