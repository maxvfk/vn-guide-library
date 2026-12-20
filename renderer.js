import { append, button, card, el, paragraph } from './dom.js';
import { marked } from './guide.js';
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
  append(details, el('summary', 'Показать спойлер'), ...nodes);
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

export function updateOverviewProgress(root, guide, record) {
  const summary = root.querySelector('[data-overview-progress]');
  if (!summary) return;
  const endings = guide.routes.flatMap(route => route.endings);
  const done = endings.filter(ending => marked(record, 'end:' + ending.id)).length;
  const collected = guide.collections.filter(entry => marked(record, 'extra:' + entry.id)).length;
  summary.textContent = `Концовки: ${done} / ${endings.length} · Коллекции: ${collected} / ${guide.collections.length}`;
}

function renderOverview(root, guide, record, navigate) {
  const game = guide.game;
  const hero = attachTarget(card('', 'hero'), targetId.overview);
  append(hero, el('h2', game.title), paragraph(game.originalTitle, 'muted'), paragraph(game.subtitle),
    paragraph(listText([game.edition, game.isDemo ? 'Демо-версия' : '']), 'muted'),
    paragraph(listText([...game.platforms, ...game.genres, game.rating, game.hours]), 'muted'),
    paragraph(game.intro), paragraph(game.notice, 'muted'), paragraph(game.orderNote),
    paragraph(listText([game.release, game.lastVerified]), 'muted'));
  const summary = el('p');
  summary.dataset.overviewProgress = '';
  hero.append(summary);
  root.append(hero);
  updateOverviewProgress(root, guide, record);
  for (const route of guide.routes) {
    root.append(append(card(route.name), paragraph(route.tag, 'muted'), paragraph(route.unlock),
      button('Открыть маршрут', () => navigate('route:' + route.id), 'primary')));
  }
}

function verificationLabel(value) {
  switch (value) {
    case 'verified': return 'Проверен';
    case 'unverified': return 'Не проверен';
    case 'partial': return 'Частично проверен';
    default: return value;
  }
}

function renderStep(step, routeId, id, index, { check, navigate, references, collections, show }) {
  const style = ['save', 'warning', 'clue'].includes(step.type) ? ' ' + step.type : '';
  const node = attachTarget(el('div', undefined, 'chapter-step'), id);
  const number = el('span', String(index + 1).padStart(2, '0'), 'step-number');
  const body = el('div', undefined, 'step-body' + style);
  append(node, number, body);
  const status = verificationLabel(step.verification);
  const option = step.option ? 'Вариант ' + step.option : '';
  if (step.type === 'choice') {
    const meta = el('div', undefined, 'row muted');
    if (step.answer) meta.append(el('span', 'Рекомендуемый ответ'));
    if (option) meta.append(el('span', option));
    if (status) meta.append(el('span', status, step.verification === 'verified' ? 'badge verified' : 'badge'));
    append(body, el('strong', step.prompt || 'Выбор'), meta);
  }
  const heading = step.type === 'checkpoint'
    ? check('step:' + routeId + ':' + step.id, step.label || 'Контрольная точка')
    : step.label ? el('strong', step.label) : null;
  const collection = collections.get(step.collectionId);
  const collectionLink = collection
    ? button('К коллекции: ' + collection.name, () => navigate('collections', targetId.collection(collection.id)))
    : paragraph(step.collectionId, 'muted');
  // Keep the target ID on the outer step for navigation and saved spoiler state.
  body.dataset.stepTarget = node.id;
  conceal(body, step.spoiler, show, heading, paragraph(step.text),
    paragraph(step.type === 'choice' ? '' : step.prompt),
    paragraph(step.type === 'choice' ? '' : option, 'muted'),
    paragraph(step.answer, 'choice'), paragraph(step.original && 'Оригинал: ' + step.original, 'muted'),
    paragraph(step.effect, 'effect'),
    paragraph(step.type === 'choice' ? '' : status, 'muted'), collectionLink, references(step.sourceIds, true));
  return node;
}

function renderRoute(root, route, context) {
  const { check, references, show } = context;
  append(root, attachTarget(el('h2', route.name), targetId.route(route.id)),
    paragraph(route.originalName, 'muted'), paragraph(route.tag, 'muted'),
    paragraph(route.unlock), paragraph(route.intro));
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
  for (const ending of route.endings) {
    const section = attachTarget(card(''), targetId.ending(ending.id));
    append(section, check('end:' + ending.id, ending.name), paragraph(ending.kind, 'muted'));
    conceal(section, ending.spoiler, show, paragraph(ending.requirements), paragraph(ending.summary),
      references(ending.sourceIds));
    root.append(section);
  }
  append(root, references(route.sourceIds));
}

function renderCollections(root, guide, { check, navigate, references, routes, show }) {
  root.append(el('h2', 'Коллекции / 100%'));
  for (const entry of guide.collections) {
    const section = attachTarget(card(''), targetId.collection(entry.id));
    append(section, paragraph(entry.kind, 'muted'), check('extra:' + entry.id, entry.name));
    conceal(section, entry.spoiler, show, paragraph(entry.requirement), paragraph(entry.description),
      routeLink(routes, entry.routeId, navigate), references(entry.sourceIds));
    root.append(section);
  }
}

function renderCalendar(root, guide, { navigate, routes, show }) {
  root.append(el('h2', 'SAVE / LOAD'));
  for (const entry of guide.calendar) {
    const section = attachTarget(card(entry.when), targetId.calendar(entry.id));
    conceal(section, entry.spoiler, show, paragraph(entry.action), paragraph(entry.requirement));
    append(section, routeLink(routes, entry.routeId, navigate));
    root.append(section);
  }
}

function renderCast(root, guide, { navigate, references, routes }) {
  root.append(el('h2', 'Сэйю и роли'));
  for (const entry of guide.cast) {
    const section = attachTarget(card(entry.actor || 'Сэйю'), targetId.cast(entry.id));
    append(section, paragraph(entry.character), paragraph(listText([entry.native, entry.scope]), 'muted'));
    for (const role of entry.roles) append(section, paragraph(listText([role.character, role.anime])));
    append(section, paragraph(entry.notes), references(entry.sourceIds), routeLink(routes, entry.routeId, navigate));
    root.append(section);
  }
}

function renderSources(root, guide) {
  if (guide.sources.length) root.append(el('h2', 'Источники'));
  for (const entry of guide.sources) {
    root.append(append(attachTarget(card(''), targetId.source(entry.id)), sourceLink(entry), paragraph(entry.use),
      paragraph(listText([entry.language, entry.date, entry.status]), 'muted')));
  }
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
    references(ids, compact = false) {
      const nodes = ids.map(id => sources.get(id)).filter(Boolean);
      return nodes.length ? append(el('div'), ...nodes.map(source => sourceLink(source, compact))) : null;
    },
  };
  const page = document.createDocumentFragment();
  const route = section.startsWith('route:') ? routes.get(section.slice(6)) : undefined;
  if (route) {
    renderRoute(page, route, context);
  } else {
    const render = { collections: renderCollections, calendar: renderCalendar, cast: renderCast, sources: renderSources };
    if (Object.hasOwn(render, section)) render[section](page, guide, context);
    else renderOverview(page, guide, record, handlers.navigate);
  }
  root.replaceChildren(page);
  return inputs;
}
