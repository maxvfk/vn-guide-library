import { append, button, card, el, option, paragraph } from './dom.js';
import { marked, planUpdate } from './guide.js';
import { GuideNotFoundError, LibraryChangedError } from './library-store.js';
import { string } from './schema.js';

async function importFiles(files, store, provider, epoch) {
  const messages = [];
  let failed = false;
  for (const file of files) {
    try {
      const incoming = await provider.read(file);
      const old = await store.find(incoming.identity, epoch);
      if (!old) {
        await store.add(incoming, epoch);
        messages.push(incoming.description.gameTitle + ': добавлен');
        continue;
      }
      const plan = planUpdate(old, incoming);
      if (plan.kind === 'duplicate') {
        messages.push(old.title + ': уже в библиотеке');
      } else if (plan.kind === 'incompatible') {
        failed = true;
        messages.push(`${old.title}: обновление отклонено. Исчезли ключи: ${plan.removed.length}, отмечено: ${plan.markedRemoved.length}. Исходная версия сохранена.`);
      } else if (confirm('Обновить «' + old.title + '»? Прежние отметки сохранятся; убедитесь, что смысл идентификаторов не изменился.')) {
        await store.update(old.libraryId, old.revision, incoming);
        messages.push(old.title + ': обновлён');
      } else {
        messages.push(old.title + ': без изменений');
      }
    } catch (error) {
      failed = true;
      messages.push(file.name + ': ' + error.message);
    }
  }
  return { messages, failed };
}

export async function showCatalog(root, store, provider, { open, say, beforeShow }) {
  let { records, epoch } = await store.catalog();
  const panel = el('fieldset', undefined, 'catalog');
  const file = el('input');
  file.type = 'file';
  file.accept = '.html,.htm,text/html';
  file.multiple = true;
  file.setAttribute('aria-label', 'Импорт HTML');
  const search = el('input');
  search.type = 'search';
  search.placeholder = 'Поиск новеллы';
  search.setAttribute('aria-label', 'Поиск новеллы');
  const sort = el('select');
  sort.setAttribute('aria-label', 'Сортировка');
  sort.append(option('recent', 'Недавно открытые'), option('title', 'По названию'));
  const list = el('div');
  let operation;

  function run(action) {
    if (panel.disabled) return;
    panel.disabled = true;
    operation = (async () => {
      try {
        await action();
      } catch (error) {
        say(error.message, true);
      } finally {
        panel.disabled = false;
      }
    })();
  }

  async function refresh() {
    ({ records, epoch } = await store.catalog());
    draw();
  }

  file.addEventListener('change', () => {
    const files = Array.from(file.files);
    file.value = '';
    if (!files.length) return;
    void run(async () => {
      say('Импорт…');
      const { messages, failed } = await importFiles(files, store, provider, epoch);
      say(messages.join('\n'), failed);
      await refresh();
    });
  });

  function draw() {
    const query = search.value.toLocaleLowerCase();
    const found = records.filter(record => record.title.toLocaleLowerCase().includes(query)
      || record.gameTitle.toLocaleLowerCase().includes(query));
    found.sort((a, b) => sort.value === 'title' ? a.title.localeCompare(b.title, 'ru')
      : b.lastOpened - a.lastOpened || b.createdAt - a.createdAt);
    list.replaceChildren();
    if (!found.length) list.append(el('p', 'Нет гайдов', 'empty'));
    for (const record of found) {
      const section = card(record.title);
      const count = record.progressKeys.filter(key => marked(record, key)).length;
      append(section, paragraph(record.edition, 'muted'),
        paragraph(`Отметок: ${count} / ${record.progressKeys.length}`));
      const row = append(el('div', undefined, 'toolbar'),
        button('Открыть', () => run(async () => {
          try {
            await open(record.libraryId, epoch);
          } catch (error) {
            if (error instanceof GuideNotFoundError || error instanceof LibraryChangedError) await refresh();
            throw error;
          }
        }), 'primary'),
        button('Переименовать', () => run(async () => {
          const name = prompt('Название в библиотеке', record.title);
          if (name === null) return;
          const title = string(name.trim(), 'title', { required: true, max: 500 });
          try {
            await store.rename(record.libraryId, record.revision, title);
          } finally {
            await refresh();
          }
          say('Название сохранено');
        })),
        button('Удалить', () => run(async () => {
          if (!confirm('Удалить гайд и его прогресс?')) return;
          try {
            await store.delete(record.libraryId, record.revision);
          } finally {
            await refresh();
          }
          say('Удалено');
        }), 'danger'));
      section.append(row);
      list.append(section);
    }
  }

  search.addEventListener('input', draw);
  sort.addEventListener('change', draw);
  draw();
  append(panel, file, append(el('div', undefined, 'row'), search, sort), list);
  const contents = append(document.createDocumentFragment(), el('h1', 'Библиотека'),
    paragraph('Импортируйте HTML со встроенным initial-guide JSON v1. Разделы, доступные только в исходном HTML, не переносятся.', 'muted'),
    panel);
  if (beforeShow) await beforeShow();
  root.replaceChildren(contents);
  return { async flush() { await operation; return true; } };
}
