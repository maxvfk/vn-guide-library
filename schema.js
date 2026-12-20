export const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ITEMS = 10_000;
const STEP_TYPES = new Set(['note', 'save', 'warning', 'clue', 'checkpoint', 'choice']);

function object(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(name + ' must be an object');
  }
  return value;
}

export function string(value, name, { required = false, max = 20_000 } = {}) {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new Error('Invalid ' + name);
  }
  return value;
}

function id(value, name) {
  const result = string(value, name, { required: true, max: 160 });
  if (!/^[A-Za-z0-9_.-]+$/.test(result)) throw new Error('Invalid ID: ' + name);
  return result;
}

function fields(value, names) {
  object(value, 'record');
  return Object.fromEntries(names.map(name => [name, string(value[name], name)]));
}

function boolean(value, name) {
  if (value === undefined) return false;
  if (typeof value !== 'boolean') throw new Error('Invalid ' + name);
  return value;
}

function unique(seen, value, name) {
  if (seen.has(value)) throw new Error('Duplicate ' + name + ': ' + value);
  seen.add(value);
  return value;
}

export function projectGuide(input) {
  const data = object(input, 'guide');
  if (data.schemaVersion !== 1) throw new Error('Unsupported schemaVersion (expected 1)');

  // Reserve each supplied array and all its slots before projecting its elements.
  // Records in arrays consume a slot, and their nested arrays share the same budget.
  let remaining = MAX_ITEMS - 2; // The guide and game objects.
  function array(value, name, { required = false, max = 2000 } = {}) {
    if (value === undefined && !required) return [];
    if (!Array.isArray(value) || value.length > max) throw new Error('Invalid array: ' + name);
    remaining -= 1 + value.length;
    if (remaining < 0) throw new Error('Guide too large (10,000 item budget)');
    return value;
  }

  const sourceIds = value => array(value.sourceIds, 'sourceIds', { max: 100 })
    .map(entry => id(entry, 'sourceIds'));
  function records(value, name, options, project) {
    const seen = new Set();
    return array(value, name, options).map(entry => {
      object(entry, name);
      const recordId = unique(seen, id(entry.id, name + '.id'), name + ' ID');
      return { id: recordId, ...project(entry) };
    });
  }

  const g = object(data.game, 'game');
  const game = {
    ...fields(g, ['originalTitle', 'subtitle', 'rating', 'hours', 'intro', 'notice',
      'orderNote', 'release', 'lastVerified']),
    id: id(g.id, 'game.id'),
    title: string(g.title, 'game.title', { required: true, max: 500 }),
    edition: string(string(g.edition, 'game.edition').trim(), 'game.edition', { max: 200 }),
    platforms: array(g.platforms, 'platforms', { max: 100 }).map(value => string(value, 'platform')),
    genres: array(g.genres, 'genres', { max: 100 }).map(value => string(value, 'genre')),
    isDemo: boolean(g.isDemo, 'isDemo'),
  };
  const endingIds = new Set();
  const routes = records(data.routes, 'route', { required: true, max: 200 }, route => {
    const stepIds = new Set();
    const chapters = records(route.chapters, 'chapter', { required: true, max: 500 }, chapter => ({
      ...fields(chapter, ['summary']),
      title: string(chapter.title, 'chapter.title', { required: true, max: 500 }),
      steps: array(chapter.steps, 'steps', { required: true }).map(step => {
        object(step, 'step');
        const type = step.type === undefined ? 'note' : step.type;
        if (!STEP_TYPES.has(type)) throw new Error('Unsupported step type');
        const stepId = type === 'checkpoint' || step.id !== undefined
          ? unique(stepIds, id(step.id, 'step.id'), 'step ID within route')
          : '';
        return {
          ...fields(step, ['label', 'text', 'prompt', 'answer', 'original', 'effect', 'verification',
            'collectionId']),
          type,
          id: stepId,
          option: Number.isFinite(step.option) ? String(step.option) : string(step.option, 'option'),
          spoiler: boolean(step.spoiler, 'spoiler'),
          sourceIds: sourceIds(step),
        };
      }),
    }));
    const endings = array(route.endings, 'endings', { required: true }).map(ending => ({
      ...fields(ending, ['kind', 'requirements', 'summary']),
      id: unique(endingIds, id(ending.id, 'ending.id'), 'ending ID'),
      name: string(ending.name, 'ending.name', { required: true, max: 500 }),
      spoiler: boolean(ending.spoiler, 'spoiler'),
      sourceIds: sourceIds(ending),
    }));
    return {
      ...fields(route, ['originalName', 'tag', 'unlock', 'intro']),
      name: string(route.name, 'route.name', { required: true, max: 500 }),
      color: typeof route.color === 'string' && /^#[0-9a-f]{6}$/i.test(route.color) ? route.color : '',
      order: Number.isFinite(route.order) ? route.order : 0,
      sourceIds: sourceIds(route),
      chapters,
      endings,
    };
  }).sort((a, b) => a.order - b.order);
  const collections = records(data.collections, 'collection', {}, entry => ({
    ...fields(entry, ['kind', 'routeId', 'requirement', 'description']),
    name: string(entry.name, 'collection.name', { required: true, max: 500 }),
    spoiler: boolean(entry.spoiler, 'spoiler'),
    sourceIds: sourceIds(entry),
  }));
  const calendar = records(data.calendar, 'calendar', {}, entry => ({
    ...fields(entry, ['when', 'routeId', 'action', 'requirement']),
    spoiler: boolean(entry.spoiler, 'spoiler'),
  }));
  const cast = records(data.cast, 'cast', {}, entry => ({
    ...fields(entry, ['character', 'actor', 'native', 'scope', 'routeId', 'notes']),
    roles: array(entry.roles, 'roles').map(role => fields(role, ['character', 'anime'])),
    sourceIds: sourceIds(entry),
  }));
  const sources = records(data.sources, 'source', {}, entry =>
    fields(entry, ['title', 'url', 'language', 'date', 'use', 'status']));
  const glossary = array(data.glossary, 'glossary').map(entry => fields(entry, ['term', 'definition']));
  // Earlier readers ignored these optional arrays. Keep the core usable if an
  // unrelated extension has the same name. Never project a partially valid list.
  const skipped = [];
  function extension(name, names) {
    const before = remaining;
    try {
      return records(data[name], name, {}, entry => ({
        ...fields(entry, names),
        spoiler: boolean(entry.spoiler, 'spoiler'),
        sourceIds: sourceIds(entry),
      }));
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      remaining = before;
      skipped.push(name);
      return [];
    }
  }
  const savePlan = extension('savePlan', ['name', 'position', 'priority', 'purpose']);
  const runPlan = extension('runPlan', ['name', 'load', 'path', 'endId', 'extraId']);
  const caseFiles = extension('caseFiles', ['title', 'moment', 'original', 'impact', 'status', 'detail']);
  return { schemaVersion: 1, game, routes, collections, calendar, cast, sources, glossary,
    savePlan, runPlan, caseFiles, skipped };
}

export function parseGuide(raw) {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > MAX_BYTES) {
    throw new Error('HTML too large (max 2 MB)');
  }
  // Inert extraction. The template and its children never enter the live DOM.
  const template = document.createElement('template');
  template.innerHTML = raw;
  const candidates = template.content.querySelectorAll('script[id="initial-guide"]');
  if (candidates.length !== 1 || candidates[0].getAttribute('type') !== 'application/json') {
    throw new Error('Expected one initial-guide JSON payload');
  }
  return projectGuide(JSON.parse(candidates[0].textContent));
}
