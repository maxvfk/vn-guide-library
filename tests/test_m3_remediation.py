"""Browser regressions for the independent M3 review, on a real HTTP origin."""
import functools
import os
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from test_data_only import back, catalog, fixture, open_guide, select_section, serve, status, upload
from test_m3_pwa import (
    AppHandler, BASE, DB_NAME, MOBILE, OFFLINE_READY, Release, active_state,
    control_first_visit, long_guide, state, visit, watch, worker_source, worker_update,
)

RECOVERY_TITLE = 'Восстановление VN Guide Library'
ROOT_SW = '''
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  if (new URL(event.request.url).pathname === '/neighbor/probe') {
    event.respondWith(new Response('neighbor worker'));
  }
});
'''


class VersionedRelease(Release):
    def publish(self, version):
        super().publish(version)
        self.files.pop('sw.js')
        self.files['renderer.js'] += f'\nwindow.syntheticShellRelease = {version!r};\n'.encode()
        self.files['sw.js'] = worker_source(self.worker, self.files).encode()


class SharedOriginHandler(AppHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        if not self.release.offline and path == '/':
            self.reply(b'<!doctype html><title>Neighbor fixture</title><p>Neighbor app</p>', 'text/html')
        elif not self.release.offline and path == '/sw.js':
            self.reply(ROOT_SW.encode(), 'text/javascript')
        elif not self.release.offline and path == BASE + 'probe.html':
            self.reply(b'<!doctype html><title>Fetch fixture</title>', 'text/html')
        else:
            super().do_GET()


def register_neighbor(page):
    page.evaluate('''() => navigator.serviceWorker.register('/sw.js', {scope: '/'})''')
    page.wait_for_function('() => navigator.serviceWorker.controller?.scriptURL.endsWith("/sw.js")')


def test_shared_origin(browser, origin, scope, errors):
    context = browser.new_context(viewport=MOBILE)
    watch(context, errors)
    try:
        neighbor = visit(context, origin + '/')
        register_neighbor(neighbor)
        page = visit(context, scope)
        switch = page.get_by_role('button', name='Включить офлайн-режим')
        expect(switch).to_be_visible(timeout=12_000)
        assert page.evaluate('navigator.serviceWorker.controller.scriptURL') == origin + '/sw.js'
        expect(page.locator('#offline-status')).not_to_contain_text(OFFLINE_READY)
        assert page.evaluate('''async () => (await navigator.serviceWorker.getRegistrations()).map(
          registration => [registration.scope, registration.active.scriptURL]).sort()''') == [
            [origin + '/', origin + '/sw.js'],
            [scope, scope + 'sw.js'],
        ]
        with page.expect_navigation():
            switch.click()
        expect(page.locator('#offline-status')).to_have_text(OFFLINE_READY)
        assert page.evaluate('navigator.serviceWorker.controller.scriptURL') == scope + 'sw.js'
        catalog(page)
        context.set_offline(True)
        page.reload()
        catalog(page)
        expect(page.locator('#offline-status')).to_have_text(OFFLINE_READY)
        assert neighbor.evaluate("async () => (await fetch('/neighbor/probe')).text()") == 'neighbor worker'
    finally:
        context.close()
    print('PASS P1-1/P3-2: root worker stays registered and in control of neighbor; only the app worker qualifies')


def test_unregister_lifetime(browser, origin, errors):
    context = browser.new_context()
    watch(context, errors)
    try:
        page = visit(context, origin + '/')
        register_neighbor(page)
        assert page.evaluate('''async () => {
          const controller = navigator.serviceWorker.controller;
          const registration = await navigator.serviceWorker.getRegistration();
          const removed = await registration.unregister();
          return [removed, navigator.serviceWorker.controller === controller,
            await (await fetch('/neighbor/probe')).text()];
        }''') == [True, True, 'neighbor worker']
    finally:
        context.close()
    print('PASS P1-2: real Chromium keeps the existing client controlled after fixture unregister()')


def library_snapshot(page):
    return page.evaluate('''async name => {
      const request = indexedDB.open(name);
      const db = await new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const transaction = db.transaction(['guides', 'guide_payloads']);
      const guides = transaction.objectStore('guides').getAll();
      const payloads = transaction.objectStore('guide_payloads').getAll();
      await new Promise((resolve, reject) => {
        transaction.oncomplete = resolve;
        transaction.onabort = reject;
      });
      const version = db.version;
      db.close();
      const copies = await Promise.all(payloads.result.map(async ({libraryId, guide, rawBytes}) => [
        libraryId, guide, [...new Uint8Array(await crypto.subtle.digest('SHA-256', rawBytes))],
      ]));
      return {version, guides: guides.result, payloads: copies};
    }''', DB_NAME)


def seed_reader(context, scope, data=None):
    page = visit(context, scope + 'index.html')
    control_first_visit(page, scope)
    return page, import_and_mark(page, data)


def import_and_mark(page, data=None):
    upload(page, data if data is not None else fixture())
    status(page, 'Synthetic A: добавлен')
    open_guide(page)
    select_section(page, 'route:r1')
    page.get_by_label('Checkpoint one').check()
    status(page, 'Прогресс сохранён')
    return library_snapshot(page)


def evict(page, scope, name=None):
    assert page.evaluate('''async ([scope, name]) => {
      const stem = 'vn-guide-library:app-shell:' + scope + ':';
      const [cacheName] = (await caches.keys()).filter(key => key.startsWith(stem));
      if (!cacheName) return false;
      if (!name) return caches.delete(cacheName);
      return (await caches.open(cacheName)).delete(scope + name);
    }''', [scope, name])


def expect_reader(page, expected_version, snapshot):
    expect(page).to_have_title(f'VN Guide Library ({expected_version})')
    expect(page.locator('#offline-status')).to_have_text(OFFLINE_READY)
    expect(page.get_by_label('Раздел гайда')).to_have_value('route:r1')
    expect(page.get_by_label('Checkpoint one')).to_be_checked()
    assert page.evaluate('window.syntheticShellRelease') == expected_version
    assert library_snapshot(page) == snapshot


def expect_recovery(page, expected_snapshot):
    expect(page.get_by_role('heading', name=RECOVERY_TITLE)).to_be_visible()
    expect(page.get_by_role('link', name='Повторить подключение')).to_be_visible()
    assert page.locator('script').count() == 0
    assert page.evaluate('typeof window.syntheticShellRelease') == 'undefined'
    assert library_snapshot(page) == expected_snapshot


def test_cache_repair(browser, scope, release, errors):
    release.publish('repair')
    context = browser.new_context(viewport=MOBILE)
    watch(context, errors)
    try:
        page, snapshot = seed_reader(context, scope)
        evict(page, scope, 'renderer.js')
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(page.locator('#offline-status')).to_contain_text('Офлайн-кеш неполон')
        release.requests.clear()
        page.reload()
        expect_reader(page, 'repair', snapshot)
        assert BASE + 'renderer.js' in release.requests

        evict(page, scope)
        release.requests.clear()
        page.reload()
        expect_reader(page, 'repair', snapshot)
        assert {BASE + path for path in release.base}.issubset(release.requests)

        evict(page, scope)
        release.offline = True
        context.set_offline(True)
        page.reload()
        expect_recovery(page, snapshot)
        release.offline = False
        context.set_offline(False)
        with page.expect_navigation():
            page.get_by_role('link', name='Повторить подключение').click()
        expect_reader(page, 'repair', snapshot)
        # Repaired assets are durable enough for the next offline navigation.
        context.set_offline(True)
        page.reload()
        expect_reader(page, 'repair', snapshot)
    finally:
        release.offline = False
        context.close()
    print('PASS P1-2/P3-2: single module and full cache repaired online; offline loss has a working retry and preserves IndexedDB')


def wait_worker(page, scope, waiting):
    assert page.evaluate('''async ([scope, waiting]) => {
      const deadline = performance.now() + 10_000;
      while (performance.now() < deadline) {
        const registration = await navigator.serviceWorker.getRegistration(scope);
        if (registration?.active?.state === 'activated' && Boolean(registration.waiting) === waiting) return true;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      return false;
    }''', [scope, waiting])


def watch_waiting_worker(page):
    assert page.evaluate('''async () => {
      window.v2 = (await navigator.serviceWorker.getRegistration()).waiting;
      window.updateMessages = [];
      const status = document.getElementById('offline-status');
      new MutationObserver(() => window.updateMessages.push(status.textContent))
        .observe(status, {childList: true, subtree: true});
      return window.v2?.state === 'installed';
    }''')


def expect_waiting_replaced(page):
    assert page.evaluate('''async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      await registration.update();
      const deadline = performance.now() + 10_000;
      while (performance.now() < deadline) {
        if (window.v2.state === 'redundant' && registration.waiting?.state === 'installed'
            && registration.waiting !== window.v2) return true;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      return false;
    }''')
    expect(page.locator('#offline-status')).to_contain_text('Доступно обновление')
    assert not any('не загрузилось' in value for value in page.evaluate('window.updateMessages'))


def test_recovery_with_updates(browser, origin, scope, release, errors):
    release.publish('v1')
    context = browser.new_context(viewport=MOBILE)
    watch(context, errors)
    try:
        # Keep the first page open without reloading it under control of our worker.
        first_visit = visit(context, scope)
        expect(first_visit.get_by_role('button', name='Включить офлайн-режим')).to_be_visible(timeout=12_000)
        assert first_visit.evaluate('navigator.serviceWorker.controller') is None
        page = visit(context, scope + 'index.html')
        expect(page.locator('#offline-status')).to_have_text(OFFLINE_READY)
        snapshot = import_and_mark(page)
        second = visit(context, scope)
        expect_reader(second, 'v1', snapshot)
        neighbor = visit(context, origin + '/neighbor/')
        probe = visit(context, scope + 'probe.html')

        evict(page, scope, 'renderer.js')
        release.publish('v2')
        page.reload()
        expect_recovery(page, snapshot)
        assert probe.evaluate('''async () => {
          try { await import('./renderer.js'); return false; }
          catch { return typeof window.syntheticShellRelease === 'undefined'; }
        }''')
        probe.close()
        wait_worker(neighbor, scope, True)
        with page.expect_navigation():
            page.get_by_role('link', name='Повторить подключение').click()
        expect_recovery(page, snapshot)
        expect(page.get_by_text('Обновление загружено.', exact=False)).to_be_visible()
        expect(first_visit.locator('#offline-status')).to_have_text(
            'Доступно обновление. Офлайн-режим этой вкладки не подтверждён.')
        expect(second.locator('#offline-status')).to_have_text(
            'Доступно обновление. Офлайн-режим этой вкладки не подтверждён.')
        assert second.evaluate('window.syntheticShellRelease') == 'v1'
        watch_waiting_worker(second)
        release.publish('v3')
        expect_waiting_replaced(second)
        first_visit.close()
        page.close()
        wait_worker(neighbor, scope, True)
        assert second.evaluate('window.syntheticShellRelease') == 'v1'
        second.close()
        wait_worker(neighbor, scope, False)

        page = visit(context, scope)
        expect_reader(page, 'v3', snapshot)
        context.set_offline(True)
        page.reload()
        expect_reader(page, 'v3', snapshot)
    finally:
        context.close()
    print('PASS P1-2/P3-1/P3-2: mismatched module refused, recovery survives v2 → v3 and multiple tabs without mixing releases')


def test_successive_updates(browser, scope, release, errors):
    release.publish('healthy-v1')
    context = browser.new_context(viewport=MOBILE)
    watch(context, errors)
    try:
        page, snapshot = seed_reader(context, scope)
        release.publish('healthy-v2')
        assert worker_update(page) == 'installed'
        expect(page.locator('#offline-status')).to_have_text('Офлайн-режим готов. Доступно обновление.')
        watch_waiting_worker(page)
        release.publish('healthy-v3')
        expect_waiting_replaced(page)
        expect(page.locator('#offline-status')).to_have_text('Офлайн-режим готов. Доступно обновление.')
        assert library_snapshot(page) == snapshot
    finally:
        context.close()
    print('PASS P3-1: superseding a waiting update on a complete shell never reports a failed install')


def install_write_faults(page):
    page.evaluate('''() => {
      window.failWrites = {position: false, progress: false, catalog: false};
      window.savedPosition = null;
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value) {
        const request = put.call(this, value);
        if (this.name === 'guides' && window.failWrites.progress) {
          this.transaction.abort();
        }
        if (this.name === 'app_meta' && value.key.startsWith('position:')) {
          if (window.failWrites.position) this.transaction.abort();
          else this.transaction.addEventListener('complete', () => { window.savedPosition = value; });
        }
        return request;
      };
      const getAll = IDBObjectStore.prototype.getAll;
      IDBObjectStore.prototype.getAll = function (...args) {
        const request = getAll.apply(this, args);
        if (this.name === 'guides' && window.failWrites.catalog) {
          window.failWrites.catalog = false;
          this.transaction.abort();
        }
        return request;
      };
    }''')


def flush_position(page, scroll_y, fail):
    page.evaluate('''([scrollY, fail]) => {
      window.failWrites.position = fail;
      window.savedPosition = null;
      window.scrollTo(0, scrollY);
      window.dispatchEvent(new PageTransitionEvent('pagehide'));
    }''', [scroll_y, fail])


def test_position_errors(browser, scope, release, errors):
    release.publish('before-position')
    context = browser.new_context(viewport=MOBILE)
    watch(context, errors)
    try:
        page, _ = seed_reader(context, scope, long_guide())
        release.publish('after-position')
        assert worker_update(page) == 'installed'
        button = page.get_by_role('button', name='Сохранить перед закрытием')
        expect(button).to_be_visible()
        install_write_faults(page)

        page.evaluate('window.failWrites.progress = true')
        page.get_by_label('End one').click()
        status(page, 'Не удалось сохранить:', error=True)
        expect(page.get_by_label('End one')).not_to_be_checked()
        flush_position(page, 1800, True)
        status(page, 'Не удалось сохранить позицию чтения', error=True)
        expect(page.locator('[role=status]')).to_contain_text('Не удалось сохранить:')
        flush_position(page, 1950, False)
        page.wait_for_function('() => window.savedPosition?.offset > 1000')
        status(page, 'Не удалось сохранить:', error=True)
        expect(page.locator('[role=status]')).not_to_contain_text('Не удалось сохранить позицию чтения')
        button.click()
        expect(button).to_be_enabled()
        expect(button).to_be_visible()
        expect(page.locator('#offline-status')).to_contain_text('Доступно обновление')

        page.evaluate('window.failWrites.progress = false')
        page.get_by_label('End one').check()
        status(page, 'Прогресс сохранён')
        flush_position(page, 2300, True)
        status(page, 'Не удалось сохранить позицию чтения', error=True)

        # The update action retries the same failed snapshot via flush(), without another scroll.
        page.evaluate('''() => {
          window.failWrites.position = false;
          [...document.querySelectorAll('#pwa button')].find(
            control => control.textContent === 'Сохранить перед закрытием').click();
        }''')
        expect(page.locator('#offline-status')).to_contain_text('Сохранение завершено')
        status(page, 'Позиция чтения сохранена')
        saved = page.evaluate('window.savedPosition')
        assert saved and saved['offset'] > 1600
        assert state(page, 'guides')[0]['progress'] == {'step:r1:cp1': True, 'end:end1': True}
        assert page.title() == 'VN Guide Library (before-position)'
    finally:
        context.close()
    print('PASS P2-1: real abort and position retry clear only position errors; flush retries and prepares the update')


def test_failed_catalog(browser, scope, release, errors):
    release.publish('catalog')
    context = browser.new_context(viewport=MOBILE)
    watch(context, errors)
    try:
        page, snapshot = seed_reader(context, scope, long_guide())
        active = active_state(page)
        install_write_faults(page)
        page.evaluate('window.failWrites.catalog = true')
        page.get_by_role('button', name='← Библиотека').click()
        status(page, 'Запись в хранилище отменена', error=True)
        expect(page.get_by_label('Раздел гайда')).to_have_value('route:r1')
        expect(page.get_by_role('button', name='← Библиотека')).to_be_enabled()
        assert active_state(page) == active
        flush_position(page, 2400, False)
        page.wait_for_function('() => window.savedPosition?.offset > 1600')
        assert active_state(page) == active
        assert library_snapshot(page) == snapshot
        back(page)
        assert active_state(page) is None
        page.reload()
        catalog(page)
        assert library_snapshot(page) == snapshot
    finally:
        context.close()
    print('PASS P3-4: aborted catalog read preserves the viewer token and position writes until successful exit')


def main():
    release = VersionedRelease()
    handler = functools.partial(SharedOriginHandler, release=release)
    path = os.environ.get('CHROMIUM_PATH')
    launch = {'executable_path': path} if path else {}
    errors = []
    with serve(handler) as origin, sync_playwright() as playwright:
        scope = origin + BASE
        browser = playwright.chromium.launch(**launch)
        try:
            test_shared_origin(browser, origin, scope, errors)
            test_unregister_lifetime(browser, origin, errors)
            test_cache_repair(browser, scope, release, errors)
            test_recovery_with_updates(browser, origin, scope, release, errors)
            test_successive_updates(browser, scope, release, errors)
            test_position_errors(browser, scope, release, errors)
            test_failed_catalog(browser, scope, release, errors)
        finally:
            browser.close()
    assert errors == [], errors


if __name__ == '__main__':
    main()
