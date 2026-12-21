import { button, el } from './dom.js';
import { categoryLabel, verificationLabel } from './guide.js';
import { targetId } from './guide-targets.js';

const RESULT_LIMIT = 40;

function searchIndex(guide, showSpoilers) {
  const entries = [];
  function add(section, id, label, context, fields) {
    entries.push({ section, id, label, context, text: [label, ...fields].join(' ').toLocaleLowerCase() });
  }
  function visible(entry) {
    return showSpoilers || !entry.spoiler;
  }

  const game = guide.game;
  add('overview', targetId.overview, game.title, 'Обзор',
    [game.originalTitle, game.subtitle, game.edition, ...game.platforms, ...game.genres, game.rating,
      game.hours, game.intro, game.notice, game.orderNote, game.release, game.lastVerified,
      game.isDemo ? 'Демо-версия' : '']);
  for (const route of guide.routes) {
    const section = 'route:' + route.id;
    add(section, targetId.route(route.id), route.name, 'Маршрут',
      [route.originalName, route.tag, route.unlock, route.intro]);
    for (const chapter of route.chapters) {
      add(section, targetId.chapter(route.id, chapter.id), chapter.title, route.name, [chapter.summary]);
      for (const [index, step] of chapter.steps.entries()) {
        if (!visible(step)) continue;
        add(section, targetId.step(route.id, chapter.id, index),
          step.label || step.prompt || (step.type === 'choice' ? 'Выбор' : 'Шаг'),
          chapter.title, [step.prompt, step.text, step.option, step.answer, step.original, step.effect,
            step.verification, verificationLabel(step.verification)]);
      }
    }
    for (const ending of route.endings) {
      if (!visible(ending)) continue;
      add(section, targetId.ending(ending.id), ending.name, route.name,
        [ending.kind, categoryLabel(ending.kind), ending.requirements, ending.summary]);
    }
  }
  for (const entry of guide.collections) {
    if (!visible(entry)) continue;
    add('collections', targetId.collection(entry.id), entry.name, 'Коллекции',
      [entry.kind, categoryLabel(entry.kind), entry.requirement, entry.description]);
  }
  for (const entry of guide.savePlan ?? []) {
    if (visible(entry)) add('saves', targetId.savePlan(entry.id), entry.name || 'Сохранение',
      'SAVE / LOAD', [entry.position, entry.priority, entry.purpose]);
  }
  for (const entry of guide.runPlan ?? []) {
    if (visible(entry)) add('saves', targetId.runPlan(entry.id), entry.name || 'Прохождение',
      'Порядок прохождений', [entry.load, entry.path]);
  }
  for (const entry of guide.caseFiles ?? []) {
    if (visible(entry)) add('cases', targetId.caseFiles(entry.id), entry.title || 'Тема',
      'Сюжетные темы', [entry.moment, entry.original, entry.impact, entry.status, verificationLabel(entry.status), entry.detail]);
  }
  for (const entry of guide.calendar) {
    if (!visible(entry)) continue;
    add('calendar', targetId.calendar(entry.id), entry.when || 'Запись календаря', 'Календарь',
      [entry.action, entry.requirement]);
  }
  for (const entry of guide.cast) {
    add('cast', targetId.cast(entry.id), entry.actor || 'Сэйю', 'Сэйю и роли',
      [entry.character, entry.native, entry.scope, entry.notes,
        ...entry.roles.flatMap(role => [role.character, role.anime])]);
  }
  for (const entry of guide.sources) {
    add('sources', targetId.source(entry.id), entry.title || 'Источник', 'Источники',
      [entry.use, entry.language, entry.date, entry.status, verificationLabel(entry.status)]);
  }
  for (const [index, entry] of guide.glossary.entries()) {
    add('sources', targetId.term(index), entry.term || 'Термин', 'Термины / Глоссарий', [entry.definition]);
  }
  return entries;
}

export function createGuideSearch(navigate) {
  const panel = el('details', undefined, 'guide-search');
  const input = el('input');
  input.type = 'search';
  input.maxLength = 200;
  input.placeholder = 'Поиск по тексту гайда';
  input.setAttribute('aria-label', 'Поиск внутри гайда');
  const summary = el('p', '', 'muted');
  summary.setAttribute('aria-live', 'polite');
  const results = el('ul', undefined, 'search-results');
  let entries = [];
  let guide;
  let showSpoilers;
  panel.append(el('summary', 'Поиск внутри гайда'), input, summary, results);

  function draw() {
    const query = input.value.toLocaleLowerCase().trim();
    results.replaceChildren();
    summary.textContent = '';
    if (!query) return;
    const terms = query.split(/\s+/);
    const matches = entries.filter(entry => terms.every(term => entry.text.includes(term)));
    const visible = matches.slice(0, RESULT_LIMIT);
    summary.textContent = matches.length > RESULT_LIMIT
      ? `Первые ${RESULT_LIMIT} из ${matches.length} результатов`
      : matches.length ? `Результатов: ${matches.length}` : 'Ничего не найдено';
    for (const entry of visible) {
      const row = el('li');
      row.append(button(entry.label + ' · ' + entry.context, () => {
        panel.open = false;
        navigate(entry.section, entry.id);
      }));
      results.append(row);
    }
  }

  input.addEventListener('input', draw);
  return {
    panel,
    update(nextGuide, nextShow) {
      if (guide === nextGuide && showSpoilers === nextShow) return;
      guide = nextGuide;
      showSpoilers = nextShow;
      entries = searchIndex(guide, showSpoilers);
      draw();
    },
  };
}
