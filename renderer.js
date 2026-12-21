import { append, button, card, el, paragraph } from './dom.js';
import { categoryLabel, isEvidence, isVerified, marked, verificationLabel } from './guide.js';
import { attachTarget, targetId } from './guide-targets.js';

function listText(values) {
  return values.filter(Boolean).join(' · ');
}

function conceal(parent, spoiler, show, ...nodes) {
  if (!spoiler || show) {
    append(parent, ...nodes);
    return;
  }
  const details = el('details');
  details.dataset.readerDetail = parent.id || parent.dataset.stepTarget;
  const summary = append(el('summary'), el('span', 'Показать спойлер', 'reveal'),
    el('span', 'Скрыть спойлер', 'conceal'));
  append(details, summary, ...nodes);
  parent.append(details);
}

export function safeURL(raw) {
  try {
    const url = new URL(raw);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    // Invalid and relative URLs have no outgoing control.
  }
  return null;
}

function sourceLink(source, compact = false) {
  const url = safeURL(source.url);
  const title = source.title || 'Источник';
  const label = compact && source.title ? 'Источник: ' + title : title;
  const row = el('div', undefined, compact ? 'step-source' : 'row');
  if (!compact || !url) row.append(el('span', label));
  if (url) row.append(button(compact ? label : 'Открыть источник', () => {
    if (confirm('Открыть внешний сайт?\n' + url)) window.open(url, '_blank', 'noopener,noreferrer');
  }));
  if (compact && url) row.lastElementChild.setAttribute('aria-label', 'Открыть источник: ' + title);
  return row;
}

function routeLink(routes, id, navigate) {
  const route = routes.get(id);
  if (!route) return null;
  return append(el('div', undefined, 'row'), el('span', route.name, 'muted'),
    button('К маршруту', () => navigate('route:' + id)));
}

const meterKeys = new WeakMap();

function meter(label, items, prefix) {
  if (!items.length) return null;
  const bar = el('progress');
  bar.max = items.length;
  bar.setAttribute('aria-label', label);
  meterKeys.set(bar, items.map(item => prefix + item.id));
  return append(el('span', undefined, 'meter'),
    append(el('span'), el('span', label), el('b')), bar);
}

export function updateReaderProgress(root, guide, record) {
  for (const bar of root.querySelectorAll('.meter progress')) {
    const keys = meterKeys.get(bar);
    const done = keys.filter(key => marked(record, key)).length;
    bar.value = done;
    bar.previousElementSibling.lastChild.textContent =
      `${done} / ${keys.length} (${Math.round(done * 100 / keys.length)}%)`;
  }
  const summary = root.querySelector('[data-overview-progress]');
  if (!summary) return;
  const endings = guide.routes.flatMap(route => route.endings);
  const done = endings.filter(ending => marked(record, 'end:' + ending.id)).length;
  const collected = guide.collections.filter(entry => marked(record, 'extra:' + entry.id)).length;
  summary.textContent = `Концовки: ${done} / ${endings.length} · Коллекции: ${collected} / ${guide.collections.length}`;
}

function accent(node, route) {
  // Only a six-digit RGB literal can reach this property, including from old records.
  if (/^#[0-9a-f]{6}$/i.test(route.color)) node.style.setProperty('--accent', route.color);
  return node;
}

function field(title, text) {
  return text ? append(el('p'), el('b', title + ' '), text) : null;
}

function renderOverview(root, guide, navigate) {
  const game = guide.game;
  const hero = attachTarget(card('', 'hero'), targetId.overview);
  const summary = el('p', '', 'totals');
  summary.dataset.overviewProgress = '';
  append(hero, paragraph(game.originalTitle, 'kicker'), el('h2', game.title), paragraph(game.subtitle),
    paragraph('Маршрутов: ' + guide.routes.length, 'kicker'), summary);
  root.append(hero);
  if (game.notice || game.isDemo) {
    root.append(append(card('', 'notice'),
      el('strong', game.isDemo ? 'Демо-версия' : 'Примечание'), paragraph(game.notice)));
  }
  if (guide.skipped?.length) root.append(paragraph('Часть дополнительных данных не прошла проверку.', 'notice'));
  const facts = el('div', undefined, 'facts');
  for (const [label, value] of [
    ['Издание и платформа', listText([game.edition, ...game.platforms])],
    ['Жанры и рейтинг', listText([...game.genres, game.rating])],
    ['Время прохождения', game.hours], ['Выпуск', game.release], ['Проверка данных', game.lastVerified],
  ]) {
    if (value) facts.append(append(card(''), el('span', label, 'kicker'), paragraph(value)));
  }
  if (facts.childElementCount) root.append(facts);
  append(root, guide.routes.length && el('h2', 'Порядок прохождения'), paragraph(game.intro),
    paragraph(game.orderNote, 'notice'));
  for (const [index, route] of guide.routes.entries()) {
    const link = accent(button('', () => navigate('route:' + route.id), 'route-card'), route);
    append(link, el('span', listText(['№ ' + (route.order || index + 1), route.tag]), 'kicker'),
      el('strong', route.name), route.originalName && el('small', route.originalName),
      route.unlock && el('span', route.unlock, 'muted'), meter('Концовки', route.endings, 'end:'));
    root.append(link);
  }
  append(root, meter('Все концовки', guide.routes.flatMap(route => route.endings), 'end:'),
    meter('Коллекции', guide.collections, 'extra:'),
    meter('Прохождения', guide.runPlan ?? [], 'run:'));
}

const stepLabels = { warning: 'Важное предупреждение', save: 'Точка сохранения', clue: 'Осмотреть' };

function actions(...buttons) {
  return buttons.some(Boolean) ? append(el('div', undefined, 'row reader-actions'), ...buttons) : null;
}

function renderStep(step, routeId, id, index, { check, navigate, references, collections, show }) {
  const style = ['save', 'warning', 'clue', 'note'].includes(step.type) ? ' ' + step.type : '';
  const node = attachTarget(el('div', undefined, 'chapter-step'), id);
  const number = el('span', String(index + 1).padStart(2, '0'), 'step-number');
  const body = el('div', undefined, 'step-body' + style);
  append(node, number, body);
  const status = verificationLabel(step.verification || (step.type === 'choice' ? 'unverified' : ''));
  const option = step.option ? 'Вариант ' + step.option : '';
  if (step.type === 'choice') {
    const meta = el('div', undefined, 'row muted');
    const caption = listText([step.answer.trim() && 'Рекомендуемый ответ', option]);
    if (caption) meta.append(el('span', caption));
    if (status) meta.append(el('span', status, isVerified(step.verification) ? 'badge verified' : 'badge'));
    append(body, el('strong', step.prompt || 'Выбор'), meta);
  }
  const label = step.label || stepLabels[step.type];
  const heading = step.type === 'checkpoint'
    ? check('step:' + routeId + ':' + step.id, step.label || 'Контрольная точка')
    : label ? el('strong', label) : null;
  const collection = collections.get(step.collectionId);
  const collectionLink = collection
    ? actions(button('К коллекции: ' + collection.name, () => navigate('collections', targetId.collection(collection.id))))
    : step.collectionId && paragraph('Запись коллекции недоступна', 'muted');
  // Keep the target ID on the outer step for navigation and saved spoiler state.
  body.dataset.stepTarget = node.id;
  conceal(body, step.spoiler, show, heading, paragraph(step.text),
    paragraph(step.type === 'choice' ? '' : step.prompt),
    paragraph(step.type === 'choice' ? '' : option, 'muted'),
    step.answer.trim() ? paragraph(step.answer, 'choice')
      : step.type === 'choice' && paragraph('Ответ не указан', 'muted'),
    paragraph(step.original && 'Оригинал: ' + step.original, 'muted'),
    paragraph(step.effect, 'effect'),
    paragraph(step.type === 'choice' ? '' : status, 'muted'), collectionLink, references(step.sourceIds, true));
  return node;
}

function renderRoute(root, route, context) {
  const { check, references, show } = context;
  const info = accent(attachTarget(card('', 'route-info'), targetId.route(route.id)), route);
  const pills = el('div', undefined, 'row');
  for (const tag of [route.tag, '№ ' + (route.order || context.routeNumber)]) {
    if (tag) pills.append(el('span', tag, 'badge'));
  }
  append(info, pills, el('h2', route.name), paragraph(route.originalName, 'muted'),
    field('Доступ:', route.unlock), paragraph(route.intro), meter('Концовки', route.endings, 'end:'));
  root.append(info);
  for (const chapter of route.chapters) {
    const section = attachTarget(card('', 'chapter'), targetId.chapter(route.id, chapter.id));
    const count = chapter.steps.length;
    const unit = count % 100 >= 11 && count % 100 <= 14 ? 'шагов'
      : count % 10 === 1 ? 'шаг' : [2, 3, 4].includes(count % 10) ? 'шага' : 'шагов';
    const header = append(el('div', undefined, 'chapter-head'), el('h3', chapter.title),
      el('small', count + ' ' + unit));
    append(section, header, paragraph(chapter.summary, 'muted'));
    for (const [index, step] of chapter.steps.entries()) {
      section.append(renderStep(step, route.id, targetId.step(route.id, chapter.id, index), index, context));
    }
    root.append(section);
  }
  root.append(el('h2', 'Концовки'));
  if (!route.endings.length) root.append(paragraph('Концовки не указаны.', 'muted'));
  for (const ending of route.endings) {
    const section = attachTarget(card('', 'task'), targetId.ending(ending.id));
    append(section, paragraph(categoryLabel(ending.kind), 'kicker'), check('end:' + ending.id, ending.name));
    conceal(section, ending.spoiler, show, field('Условия:', ending.requirements), paragraph(ending.summary),
      references(ending.sourceIds));
    root.append(section);
  }
  append(root, references(route.sourceIds));
}

function renderCollections(root, guide, { check, navigate, references, routes, show }, evidence = false) {
  root.append(el('h2', evidence ? 'Расследование' : 'Коллекции / 100%'));
  const groups = new Map();
  for (const entry of guide.collections) {
    if (evidence && !isEvidence(entry)) continue;
    const kind = categoryLabel(entry.kind || 'Other');
    if (!groups.has(kind)) groups.set(kind, []);
    groups.get(kind).push(entry);
  }
  if (!groups.size) root.append(paragraph('В коллекции пока нет записей.', 'muted'));
  else if (evidence) root.append(paragraph('Отметки общие с разделом «Коллекции».', 'muted'));
  else root.append(paragraph('Отметки относятся к пунктам списка. Процент галереи в игре может отличаться.', 'muted'));
  for (const [kind, items] of groups) {
    root.append(append(el('h3', undefined, 'group'), meter(kind, items, 'extra:')));
    for (const entry of items) {
      const section = attachTarget(card('', 'task'), targetId.collection(entry.id));
      section.append(check('extra:' + entry.id, entry.name));
      conceal(section, entry.spoiler, show, field('Как открыть:', entry.requirement), paragraph(entry.description),
        routeLink(routes, entry.routeId, navigate), references(entry.sourceIds));
      root.append(section);
    }
  }
}

function renderCalendar(root, guide, { navigate, routes, show }) {
  root.append(el('h2', 'Календарь'));
  const timeline = card('', 'timeline');
  for (const entry of guide.calendar) {
    const section = attachTarget(el('section'), targetId.calendar(entry.id));
    section.append(el('h3', entry.when, 'kicker'));
    conceal(section, entry.spoiler, show, entry.action && el('strong', entry.action),
      paragraph(entry.requirement, 'muted'), routeLink(routes, entry.routeId, navigate));
    timeline.append(section);
  }
  root.append(timeline);
}

function renderCast(root, guide, { navigate, references, routes }) {
  root.append(el('h2', 'Сэйю и роли'));
  for (const entry of guide.cast) {
    const section = attachTarget(card(''), targetId.cast(entry.id));
    append(section, paragraph(entry.scope, 'kicker'), el('h3', entry.actor || 'Сэйю'),
      field('В игре:', entry.character), paragraph(entry.native, 'muted'));
    const roles = el('ul');
    for (const role of entry.roles) {
      roles.append(append(el('li'), el('b', role.character), role.character && role.anime && ' · ', role.anime));
    }
    append(section, roles.childElementCount ? roles : paragraph('Другие роли не указаны.', 'muted'),
      paragraph(entry.notes), routeLink(routes, entry.routeId, navigate), references(entry.sourceIds));
    root.append(section);
  }
}

function renderSaves(root, guide, { check, references, show, navigate, collections }) {
  if (guide.savePlan.length) root.append(el('h2', 'SAVE / LOAD'));
  for (const entry of guide.savePlan) {
    const section = attachTarget(card(''), targetId.savePlan(entry.id));
    append(section, paragraph(entry.priority, 'kicker'), el('h3', entry.name || 'Сохранение'));
    conceal(section, entry.spoiler, show, field('Когда:', entry.position), field('Зачем:', entry.purpose),
      references(entry.sourceIds));
    root.append(section);
  }
  if (!guide.runPlan.length) return;
  root.append(el('h2', 'Порядок прохождений'), meter('Пройдено', guide.runPlan, 'run:'));
  const endings = new Map();
  for (const route of guide.routes) {
    for (const ending of route.endings) endings.set(ending.id, route.id);
  }
  for (const [index, entry] of guide.runPlan.entries()) {
    const section = attachTarget(card('', 'task'), targetId.runPlan(entry.id));
    section.append(check('run:' + entry.id, (index + 1) + '. ' + (entry.name || 'Прохождение')));
    conceal(section, entry.spoiler, show, paragraph(entry.load, 'gold'), paragraph(entry.path),
      actions(
        endings.has(entry.endId) && button('К концовке', () =>
          navigate('route:' + endings.get(entry.endId), targetId.ending(entry.endId))),
        collections.has(entry.extraId) && button('К коллекции', () =>
          navigate('collections', targetId.collection(entry.extraId))),
      ), references(entry.sourceIds));
    root.append(section);
  }
}

function renderCases(root, guide, { references, show }) {
  root.append(el('h2', 'Сюжетные темы'));
  for (const entry of guide.caseFiles) {
    const section = attachTarget(card(''), targetId.caseFiles(entry.id));
    append(section, paragraph(entry.moment, 'kicker'), el('h3', entry.title || 'Тема'));
    conceal(section, entry.spoiler, show, paragraph(entry.original, 'muted'), field('Наблюдение:', entry.impact),
      field('Статус:', verificationLabel(entry.status)), paragraph(entry.detail), references(entry.sourceIds));
    root.append(section);
  }
}

function quality(guide) {
  const ids = new Set(guide.sources.map(source => source.id));
  const steps = guide.routes.flatMap(route => route.chapters.flatMap(chapter => chapter.steps));
  const choices = steps.filter(step => step.type === 'choice');
  const records = [...guide.routes, ...guide.routes.flatMap(route => route.endings), ...steps,
    ...guide.collections, ...guide.cast, ...(guide.savePlan ?? []), ...(guide.caseFiles ?? []), ...(guide.runPlan ?? [])];
  const missing = records.flatMap(entry => entry.sourceIds).filter(id => !ids.has(id)).length;
  const checks = card('Проверка данных');
  for (const [name, count] of [
    ['Выборы без подтверждения', choices.filter(step => !isVerified(step.verification)).length],
    ['Ссылки на отсутствующие источники', missing],
    ['Источники без допустимого адреса', guide.sources.filter(source => !safeURL(source.url)).length],
    ['Маршруты без концовок', guide.routes.filter(route => !route.endings.length).length],
  ]) checks.append(el('p', (count ? '! ' : '✓ ') + name + ': ' + count, count ? 'gold' : 'verified'));
  checks.append(paragraph('Проверка структуры не подтверждает прохождение в игре.', 'muted'));
  return checks;
}

function renderSources(root, guide) {
  if (guide.sources.length) root.append(el('h2', 'Источники'));
  for (const entry of guide.sources) {
    root.append(append(attachTarget(card('', 'source'), targetId.source(entry.id)), sourceLink(entry),
      paragraph(entry.use), paragraph(listText([entry.language, entry.date]), 'muted'),
      paragraph(verificationLabel(entry.status), 'gold')));
  }
  if (guide.sources.length || guide.routes.length) root.append(quality(guide));
  if (guide.glossary.length) root.append(el('h2', 'Термины / Глоссарий'));
  for (const [index, entry] of guide.glossary.entries()) {
    root.append(append(attachTarget(card(entry.term), targetId.term(index)), paragraph(entry.definition)));
  }
}

export function renderGuide(root, guide, record, section, show, handlers) {
  const inputs = new Map();
  const sources = new Map(guide.sources.map(source => [source.id, source]));
  const routes = new Map(guide.routes.map(route => [route.id, route]));
  const context = {
    navigate: handlers.navigate,
    routes,
    show,
    collections: new Map(guide.collections.map(entry => [entry.id, entry])),
    check(key, label) {
      const input = el('input');
      input.type = 'checkbox';
      input.checked = marked(record, key);
      input.addEventListener('change', () => handlers.check(key, input.checked));
      inputs.set(key, input);
      return append(el('label', undefined, 'check'), input, el('span', label));
    },
    references(ids, compact = true) {
      const nodes = ids.map(id => sources.get(id)).filter(Boolean);
      return nodes.length ? append(el('div'), ...nodes.map(source => sourceLink(source, compact))) : null;
    },
  };
  const page = document.createDocumentFragment();
  const route = section.startsWith('route:') ? routes.get(section.slice(6)) : undefined;
  if (route) {
    renderRoute(page, route, { ...context, routeNumber: guide.routes.indexOf(route) + 1 });
  } else {
    const render = {
      saves: renderSaves, cases: renderCases,
      evidence: () => renderCollections(page, guide, context, true),
      collections: renderCollections, calendar: renderCalendar, cast: renderCast, sources: renderSources };
    if (Object.hasOwn(render, section)) render[section](page, guide, context);
    else renderOverview(page, guide, handlers.navigate);
  }
  root.classList.add('reader');
  root.replaceChildren(page);
  updateReaderProgress(root, guide, record);
  return inputs;
}
