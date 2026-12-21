import { isEvidence } from './guide.js';

// Validation forbids colons in guide IDs, so composite targets are unambiguous.
export const targetId = {
  overview: 'guide-overview',
  route: route => 'guide-route:' + route,
  chapter: (route, chapter) => `guide-chapter:${route}:${chapter}`,
  step: (route, chapter, index) => `guide-step:${route}:${chapter}:${index}`,
  ending: id => 'guide-ending:' + id,
  collection: id => 'collection-' + id,
  calendar: id => 'guide-calendar:' + id,
  cast: id => 'guide-cast:' + id,
  source: id => 'guide-source:' + id,
  savePlan: id => 'guide-save:' + id,
  runPlan: id => 'guide-run:' + id,
  caseFiles: id => 'guide-topic:' + id,
  term: index => 'guide-term:' + index,
};

export function attachTarget(node, id) {
  node.id = id;
  node.tabIndex = -1;
  return node;
}

export function spoilerTargets(guide, section) {
  const result = [];
  if (section === 'collections') {
    for (const entry of guide.collections) if (entry.spoiler) result.push(targetId.collection(entry.id));
  } else if (section === 'evidence') {
    for (const entry of guide.collections) {
      if (isEvidence(entry) && entry.spoiler) result.push(targetId.collection(entry.id));
    }
  } else if (section === 'saves' || section === 'cases') {
    for (const key of section === 'cases' ? ['caseFiles'] : ['savePlan', 'runPlan']) {
      for (const entry of guide[key] ?? []) if (entry.spoiler) result.push(targetId[key](entry.id));
    }
  } else if (section === 'calendar') {
    for (const entry of guide.calendar) if (entry.spoiler) result.push(targetId.calendar(entry.id));
  } else if (section.startsWith('route:')) {
    const route = guide.routes.find(entry => 'route:' + entry.id === section);
    if (!route) return result;
    for (const chapter of route.chapters) {
      for (const [index, step] of chapter.steps.entries()) {
        if (step.spoiler) result.push(targetId.step(route.id, chapter.id, index));
      }
    }
    for (const ending of route.endings) if (ending.spoiler) result.push(targetId.ending(ending.id));
  }
  return result;
}
