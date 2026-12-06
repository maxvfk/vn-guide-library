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
  return [...keys];
}

export function marked(record, key) {
  return Object.hasOwn(record.progress, key) && record.progress[key] === true;
}

export function sections(guide) {
  const result = [
    ['overview', 'Обзор'],
    ...guide.routes.map(route => ['route:' + route.id, route.name]),
    ['collections', 'Коллекции / 100%'],
  ];
  if (guide.calendar.length) result.push(['calendar', 'SAVE / LOAD']);
  if (guide.cast.length) result.push(['cast', 'Сэйю и роли']);
  if (guide.sources.length || guide.glossary.length) result.push(['sources', 'Источники и термины']);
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
