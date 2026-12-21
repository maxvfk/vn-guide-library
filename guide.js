export function guideIdentity(guide) {
  return JSON.stringify([guide.game.id, guide.game.edition.trim()]);
}

export function progressKeys(guide) {
  const keys = new Set();
  for (const route of guide.routes) {
    for (const ending of route.endings) keys.add('end:' + ending.id);
    for (const chapter of route.chapters) {
      for (const step of chapter.steps) {
        if (step.type === 'checkpoint') keys.add('step:' + route.id + ':' + step.id);
      }
    }
  }
  for (const collection of guide.collections) keys.add('extra:' + collection.id);
  for (const run of guide.runPlan ?? []) keys.add('run:' + run.id);
  return [...keys];
}

export function marked(record, key) {
  return Object.hasOwn(record.progress, key) && record.progress[key] === true;
}

export function isEvidence(entry) {
  return ['clue', 'item', 'document', 'evidence'].includes(normalizeCode(entry.kind));
}

export function sections(guide) {
  const result = [
    ['overview', 'Обзор'],
    ...guide.routes.map(route => ['route:' + route.id, route.name]),
    ['collections', 'Коллекции / 100%'],
  ];
  if (guide.savePlan?.length || guide.runPlan?.length) result.push(['saves', 'SAVE / LOAD']);
  if (guide.caseFiles?.length) result.push(['cases', 'Сюжетные темы']);
  if (guide.collections.some(isEvidence)) result.push(['evidence', 'Расследование']);
  if (guide.calendar.length) result.push(['calendar', 'Календарь']);
  if (guide.cast.length) result.push(['cast', 'Сэйю и роли']);
  if (guide.sources.length || guide.glossary.length || guide.routes.length) result.push(['sources', 'Источники и термины']);
  return result;
}

export function validSession(session, guide) {
  return sections(guide).some(([value]) => value === session.section)
    ? session
    : { ...session, section: 'overview' };
}

export function describeGuide(guide) {
  return {
    gameTitle: guide.game.title,
    edition: guide.game.edition,
    progressKeys: progressKeys(guide),
  };
}

export function planUpdate(record, incoming) {
  if (record.canonicalIdentity !== incoming.identity) throw new Error('Другая игра или редакция');
  if (record.hash === incoming.hash) return { kind: 'duplicate' };
  const nextKeys = new Set(incoming.description.progressKeys);
  const removed = record.progressKeys.filter(key => !nextKeys.has(key));
  return {
    kind: removed.length ? 'incompatible' : 'update',
    removed,
    markedRemoved: removed.filter(key => marked(record, key)),
  };
}

function normalizeCode(value) {
  return value?.trim().toLowerCase();
}

const categories = new Map(Object.entries({
  CG: 'Галерея CG', Scene: 'Сцены', Achievement: 'Достижения', Clue: 'Улики',
  Item: 'Предметы', Evidence: 'Доказательства', Document: 'Документы', Quiz: 'Вопросы',
  Other: 'Дополнительно', True: 'Истинная', Bad: 'Плохая', Normal: 'Обычная',
  Good: 'Хорошая', Main: 'Основная', Side: 'Побочная', Variant: 'Вариант',
}).map(([code, label]) => [normalizeCode(code), label]));

export function categoryLabel(value) {
  return categories.get(normalizeCode(value)) ?? value;
}

const statuses = new Map(Object.entries({
  verified: 'Проверен', unverified: 'Не проверен', partial: 'Частично проверен',
  demo: 'Демо', official: 'Официальный источник', secondary: 'Вторичный источник',
  credits: 'Титры', walkthrough: 'Прохождение', confirmed: 'Подтверждено',
  unknown: 'Нет сведений', pending: 'Ожидает проверки', reference: 'Справочник',
}));

export function isVerified(value) {
  return normalizeCode(value) === 'verified';
}

export function verificationLabel(value) {
  return statuses.get(normalizeCode(value)) ?? value;
}
