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
  term: index => 'guide-term:' + index,
};

export function attachTarget(node, id) {
  node.id = id;
  node.tabIndex = -1;
  return node;
}
