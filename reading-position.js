const SAVE_INTERVAL = 400;

function contentTop(content) {
  return content.getBoundingClientRect().top + window.scrollY;
}

export function trackPosition(content, snapshot, save) {
  let timer;
  let previous;
  let active = false;
  const events = new AbortController();
  const options = { signal: events.signal };

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!active || !content.isConnected) return;
    const position = {
      ...snapshot(),
      offset: window.scrollY === 0 ? null : Math.round(window.scrollY - contentTop(content)),
      details: [...content.querySelectorAll('details[data-reader-detail][open]')]
        .map(node => node.dataset.readerDetail),
    };
    const signature = JSON.stringify(position);
    if (signature === previous) return;
    previous = signature;
    save(position, () => {
      if (previous === signature) previous = undefined;
    });
  }

  function schedule() {
    if (active && timer === undefined) timer = setTimeout(flush, SAVE_INTERVAL);
  }

  function restore(position) {
    const current = snapshot();
    const matches = position && position.section === current.section &&
      position.hash === current.hash && position.show === current.show;
    if (matches && Array.isArray(position.details) && position.details.length <= 10_000) {
      const open = new Set(position.details);
      for (const node of content.querySelectorAll('details[data-reader-detail]')) {
        node.open = open.has(node.dataset.readerDetail);
      }
    }
    requestAnimationFrame(() => {
      if (!content.isConnected || events.signal.aborted) return;
      active = true;
      const latest = snapshot();
      if (latest.section !== current.section || latest.hash !== current.hash || latest.show !== current.show) return;
      const offset = matches && Number.isFinite(position.offset) ? position.offset : null;
      const limit = document.documentElement.scrollHeight - window.innerHeight;
      const y = offset === null ? 0 : Math.min(Math.max(0, contentTop(content) + offset), Math.max(0, limit));
      window.scrollTo(0, y);
    });
  }

  window.addEventListener('scroll', schedule, { ...options, passive: true });
  content.addEventListener('toggle', schedule, { ...options, capture: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  }, options);
  window.addEventListener('pagehide', flush, options);
  return {
    flush, schedule, restore,
    stop() {
      active = false;
      clearTimeout(timer);
      events.abort();
    },
  };
}
