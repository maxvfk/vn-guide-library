"""M3 browser acceptance against a synthetic GitHub Pages-style subpath."""
import functools
import http.server
import json
import mimetypes
import os
from pathlib import Path
import re
import struct
import sys
import tempfile
from urllib.parse import urljoin, urlsplit

from playwright.sync_api import expect, sync_playwright

from test_data_only import back, catalog, fixture, html, open_guide, select_section, serve, status, upload

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from update_shell import shell_assets, worker_source

BASE = '/vn-guide-library/'
MOBILE = {'width': 390, 'height': 844}
OFFLINE_READY = 'Офлайн-режим готов.'
DB_NAME = 'vn-guide-library-v1'


class Release:
    def __init__(self):
        self.base = shell_assets(ROOT)
        self.worker = (ROOT / 'sw.js').read_text()
        self.requests = []
        self.offline = False
        self.publish('one')

    def publish(self, version, *, broken=False):
        self.files = dict(self.base)
        index = self.files['index.html']
        self.files['index.html'] = index.replace(
            b'<title>VN Guide Library</title>', f'<title>VN Guide Library ({version})</title>'.encode())
        self.files['sw.js'] = worker_source(self.worker, self.files).encode()
        # The HTTP response is successful but belongs to a different release.
        if broken:
            self.files['renderer.js'] += b'\n/* mismatched release */\n'


class AppHandler(http.server.BaseHTTPRequestHandler):
    def __init__(self, *args, release, **kwargs):
        self.release = release
        super().__init__(*args, **kwargs)

    def do_GET(self):
        path = urlsplit(self.path).path
        self.release.requests.append(path)
        if self.release.offline:
            self.send_error(503)
            return
        if path in ('/neighbor/', '/neighbor/media.txt'):
            return self.reply(b'Neighbor app', 'text/plain')
        if not path.startswith(BASE):
            self.send_error(404)
            return
        file = path.removeprefix(BASE) or 'index.html'
        data = self.release.files.get(file)
        if data is None:
            self.send_error(404)
            return
        mime = mimetypes.guess_type(file)[0] or 'application/octet-stream'
        self.reply(data, mime)

    def reply(self, body, mime):
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            # Chromium cancels the other precache requests after an integrity failure.
            pass

    def log_message(self, *_):
        pass


def visit(context, url):
    page = context.new_page()
    page.goto(url)
    return page


def control_first_visit(page, scope):
    expect(page.get_by_role('button', name='Включить офлайн-режим')).to_be_visible(timeout=12_000)
    assert page.evaluate('navigator.serviceWorker.controller') is None
    assert page.evaluate('''async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return [registration.scope, registration.active.state];
    }''') == [scope, 'activated']
    with page.expect_navigation():
        page.get_by_role('button', name='Включить офлайн-режим').click()
    expect(page.locator('#offline-status')).to_have_text(OFFLINE_READY)
    assert page.evaluate('navigator.serviceWorker.controller.scriptURL') == scope + 'sw.js'


def check_manifest(context, page, scope):
    cdp = context.new_cdp_session(page)
    actual = cdp.send('Page.getAppManifest')
    manifest = json.loads(actual['data'])
    assert not [error for error in actual['errors'] if error.get('critical')], actual['errors']
    assert actual['url'] == scope + 'manifest.webmanifest'
    assert manifest['display'] == 'standalone'
    assert urljoin(scope, manifest['scope']) == scope
    assert urljoin(scope, manifest['start_url']) == scope
    assert urljoin(urlsplit(scope).scheme + '://' + urlsplit(scope).netloc + '/', manifest['id']) == scope
    for icon in manifest['icons']:
        response = context.request.get(urljoin(scope, icon['src']))
        assert response.ok
        data = response.body()
        assert data[:8] == b'\x89PNG\r\n\x1a\n'
        dimensions = struct.unpack('>II', data[16:24])
        assert icon['sizes'] == f'{dimensions[0]}x{dimensions[1]}'
    assert {(icon['sizes'], icon['purpose']) for icon in manifest['icons']} == {
        ('192x192', 'any'), ('512x512', 'any'), ('512x512', 'maskable'),
    }
    assert cdp.send('Page.getInstallabilityErrors')['installabilityErrors'] == []
    assert page.locator('meta[http-equiv="Content-Security-Policy"]').get_attribute('content').count("'none'") >= 6


def state(page, store):
    return page.evaluate('''async ([name, store]) => {
      const request = indexedDB.open(name);
      const db = await new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const transaction = db.transaction(store);
      const query = transaction.objectStore(store).getAll();
      await new Promise((resolve, reject) => {
        transaction.oncomplete = resolve;
        transaction.onabort = reject;
      });
      db.close();
      return query.result;
    }''', [DB_NAME, store])


def active_state(page):
    return next((row for row in state(page, 'app_meta') if row['key'] == 'active'), None)


def long_guide():
    data = fixture()
    route = data['routes'][1]
    chapter = route['chapters'][0]
    chapter['steps'][0]['answer'] = 'ZETA SECRET ROLE'
    chapter['steps'][5]['text'] = 'Long hidden passage ' * 60
    chapter['steps'].extend({'label': f'Reading line {i}', 'text': 'Synthetic reading material ' * 4}
                            for i in range(35))
    route['endings'][0]['summary'] = 'Synthetic ending reference'
    data['collections'].append({'id': 'hidden', 'name': 'OMEGA SECRET COLLECTION', 'spoiler': True})
    return data


def search(page, query):
    details = page.locator('.guide-search')
    if details.get_attribute('open') is None:
        details.locator('summary').click()
    details.get_by_role('searchbox').fill(query)
    return details.locator('.search-results')


def assert_search(page):
    before = state(page, 'guides')[0]['progress']
    for secret in ('zeta secret', 'omega secret', 'choice label'):
        expect(search(page, secret).get_by_role('button')).to_have_count(0)
        expect(page.locator('.guide-search')).to_contain_text('Ничего не найдено')
    visible = [
        ('first chapter', 'First chapter', 'route:r1', 'guide-chapter:r1:c1'),
        ('verified note', 'Default note', 'route:r1', 'guide-step:r1:c1:2'),
        ('ending reference', 'End one', 'route:r1', 'guide-ending:end1'),
        ('collection description', 'Extra one', 'collections', 'collection-extra1'),
        ('branching point', 'Day one', 'calendar', 'guide-calendar:day1'),
        ('synthetic show', 'Synthetic actor', 'cast', 'guide-cast:cast1'),
        ('synthetic definition', 'Synthetic term', 'sources', 'guide-term:0'),
        ('valid url', 'Valid URL · Источники', 'sources', 'guide-source:src1'),
    ]
    for query, label, section, target in visible:
        search(page, query).get_by_role('button', name=label, exact=label.endswith('Источники')).click()
        expect(page.get_by_label('Раздел гайда')).to_have_value(section)
        expect(page.locator(f'[id="{target}"]')).to_be_focused()
    page.get_by_role('button', name='Показать спойлеры').click()
    expect(page.get_by_role('button', name='Скрыть спойлеры')).to_be_visible()
    search(page, 'ZETA SECRET').get_by_role('button', name='Choice label').click()
    expect(page.locator('[id="guide-step:r1:c1:0"]')).to_be_focused()
    expect(page.get_by_text('ZETA SECRET ROLE')).to_be_visible()
    page.get_by_role('button', name='Скрыть спойлеры').click()
    expect(page.get_by_role('button', name='Показать спойлеры')).to_be_visible()
    expect(search(page, 'ZETA SECRET').get_by_role('button')).to_have_count(0)
    page.locator('.guide-search summary').click()
    assert state(page, 'guides')[0]['progress'] == before


def write_reading_position(page):
    page.evaluate('''() => {
      const native = IDBDatabase.prototype.transaction;
      window.positionTransactions = [];
      IDBDatabase.prototype.transaction = function (names, mode) {
        window.positionTransactions.push([].concat(names));
        return native.call(this, names, mode);
      };
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value) {
        const request = put.call(this, value);
        if (this.name === 'app_meta' && value.key.startsWith('position:')) {
          this.transaction.addEventListener('complete', () => { window.savedPosition = value; });
        }
        return request;
      };
      const [ordinary, hidden] = document.querySelectorAll('input[type="checkbox"]');
      hidden.closest('details').open = true;
      ordinary.click();
      hidden.click();
      window.scrollTo(0, 1000);

    }''')
    page.wait_for_function('''() => window.savedPosition?.section === 'route:r1' &&
      window.savedPosition.offset > 200 && window.savedPosition.details.length === 1''')
    offset = page.evaluate('''() => {
      const previous = window.savedPosition.offset;
      window.savedPosition = null;
      window.scrollBy(0, 100);
      window.dispatchEvent(new PageTransitionEvent('pagehide'));
      return previous;
    }''')
    page.wait_for_function('''offset => window.savedPosition?.offset === offset + 100''', arg=offset)
    status(page, 'Прогресс сохранён')
    operations = page.evaluate('window.positionTransactions')
    assert operations and all(names in (['app_meta'], ['guides']) for names in operations), operations
    assert 0 < operations.count(['app_meta']) <= 5, operations
    return next(row['offset'] for row in state(page, 'app_meta') if row.get('section') == 'route:r1')


def expect_reader(page, expected_offset, *, marks=True):
    expect(page.get_by_label('Раздел гайда')).to_have_value('route:r1')
    expect(page.get_by_role('button', name='Показать спойлеры')).to_be_visible()
    expect(page.get_by_label('Spoiler checkpoint')).to_be_visible()
    page.wait_for_function('''offset => {
      const root = document.querySelector('.section-controls').nextElementSibling;
      return Math.abs(-root.getBoundingClientRect().top - offset) <= 2;
    }''', arg=expected_offset)
    if marks:
        expect(page.get_by_label('Checkpoint one')).to_be_checked()
        expect(page.get_by_label('Spoiler checkpoint')).to_be_checked()


def test_offline(playwright, scope, release, launch, errors):
    with tempfile.TemporaryDirectory() as profile:
        context = playwright.chromium.launch_persistent_context(profile, viewport=MOBILE, **launch)
        watch(context, errors)
        try:
            page = visit(context, scope + 'index.html')
            catalog(page)
            control_first_visit(page, scope)
            check_manifest(context, page, scope)
            # A same-origin image is inert even though local app icons are permitted by CSP.
            hostile = f'<img src="{scope}fixture-leak?image" onerror="window.importRan=true">'
            data = long_guide()
            upload(page, html(data, hostile).encode())
            status(page, 'добавлен')
            open_guide(page)
            assert_search(page)
            select_section(page, 'route:r1')
            offset = write_reading_position(page)
            assert page.evaluate('Boolean(window.importRan)') is False
            assert BASE + 'fixture-leak' not in release.requests
            assert page.evaluate('''async () => {
              const names = await caches.keys();
              const requests = await (await caches.open(names[0])).keys();
              return [names.length, requests.map(request => new URL(request.url).pathname).sort()];
            }''') == [1, sorted(BASE + path for path in release.base)]
            owner = active_state(page)
            assert owner and owner['libraryId']

            release.offline = True
            context.set_offline(True)
            page.reload()
            expect(page.get_by_label('Раздел гайда')).to_have_value('route:r1')
            expect_reader(page, offset)
            expect(page.locator('#offline-status')).to_have_text(OFFLINE_READY)
        finally:
            context.close()
        context = playwright.chromium.launch_persistent_context(profile, viewport=MOBILE, **launch)
        watch(context, errors)
        try:
            context.set_offline(True)
            page = visit(context, scope)
            expect_reader(page, offset)
            expect(page.locator('#offline-status')).to_have_text(OFFLINE_READY)
            assert active_state(page)['libraryId'] == owner['libraryId']

            page.evaluate('''() => {
              const first = document.querySelector('input[type="checkbox"]');
              first.click();
              first.click();
              window.scrollTo(0, 1200);
              [...document.querySelectorAll('#app button')].find(
                button => button.textContent === '← Библиотека').click();
              first.click();
            }''')
            catalog(page)
            assert active_state(page) is None
            expect(page.locator('.catalog')).to_contain_text('Отметок: 2 /')
            page.reload()
            catalog(page)
        finally:
            context.close()
            release.offline = False
    print('PASS M3-A/C/D/G: manifest, scope, controlled shell, offline reload/cold restart, resume, back, search and spoilers')


def worker_update(page):
    return page.evaluate('''async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration.waiting) return 'installed';
      const observe = worker => new Promise(resolve => {
        function check() {
          if (['installed', 'redundant'].includes(worker.state)) resolve(worker.state);
        }
        worker.addEventListener('statechange', check);
        check();
      });
      if (registration.installing) return observe(registration.installing);
      const outcome = new Promise((resolve, reject) => {
        registration.addEventListener('updatefound', () => resolve(observe(registration.installing)), {once: true});
        registration.update().catch(reject);
      });
      return Promise.race([outcome, new Promise((_, reject) => {
        setTimeout(() => reject(new Error('Timed out waiting for worker update')), 10_000);
      })]);
    }''')


def test_update(browser, origin, scope, release, errors):
    context = browser.new_context(viewport=MOBILE)
    watch(context, errors)
    try:
        release.publish('broken-first', broken=True)
        page = visit(context, scope)
        catalog(page)
        expect(page.locator('#offline-status')).to_have_text('Не удалось подготовить офлайн-режим.')
        assert page.evaluate('caches.keys()') == []
        release.publish('one')
        page.get_by_role('button', name='Повторить настройку офлайн').click()
        control_first_visit(page, scope)
        neighbor = visit(context, origin + '/neighbor/')
        names = ['neighbor-static', f'vn-guide-library:app-shell:{origin}/neighbor/:neighbor-version']
        await_cache = '''async names => {
          for (const name of names) {
            await (await caches.open(name)).put('/neighbor/media.txt', new Response('neighbor bytes'));
          }
          return (await caches.keys()).find(name => !names.includes(name));
        }'''
        old_cache = neighbor.evaluate(await_cache, names)
        assert old_cache
        upload(page, fixture())
        status(page, 'Synthetic A: добавлен')
        open_guide(page)
        select_section(page, 'route:r1')

        release.publish('broken', broken=True)
        assert worker_update(page) == 'redundant'
        assert sorted(neighbor.evaluate('caches.keys()')) == sorted([old_cache, *names])
        context.set_offline(True)
        page.reload()
        expect(page).to_have_title('VN Guide Library (one)')
        expect(page.get_by_label('Раздел гайда')).to_have_value('route:r1')
        context.set_offline(False)

        release.publish('two')
        assert worker_update(page) == 'installed'
        expect(page.locator('#offline-status')).to_contain_text('Доступно обновление')
        expect(page).to_have_title('VN Guide Library (one)')
        page.evaluate('''async () => {
          const { LibraryStore } = await import('./library-store.js');
          const original = LibraryStore.prototype.saveProgress;
          let release;
          const gate = new Promise(resolve => { release = resolve; });
          window.releaseSave = release;
          LibraryStore.prototype.saveProgress = async function (...args) {
            await gate;
            return original.apply(this, args);
          };
        }''')
        page.get_by_label('End one').check()
        page.get_by_role('button', name='Сохранить перед закрытием').click()
        expect(page.get_by_role('button', name='Сохранить перед закрытием')).to_be_disabled()
        expect(page).to_have_title('VN Guide Library (one)')
        assert not state(page, 'guides')[0]['progress'].get('end:end1')
        page.evaluate('window.releaseSave()')
        expect(page.locator('#offline-status')).to_contain_text('Сохранение завершено')
        assert state(page, 'guides')[0]['progress']['end:end1']
        # The installed worker waits until the previous app window is closed.
        assert page.evaluate('''async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting)''')
        page.close()
        assert neighbor.evaluate('''async scope => {
          const deadline = performance.now() + 7000;
          while (performance.now() < deadline) {
            const registration = await navigator.serviceWorker.getRegistration(scope);
            if (!registration.waiting && registration.active?.state === 'activated') return true;
            await new Promise(resolve => setTimeout(resolve, 50));
          }
          return false;
        }''', scope)
        page = visit(context, scope)
        expect(page).to_have_title('VN Guide Library (two)')
        expect(page.get_by_label('End one')).to_be_checked()
        expect(page.locator('#offline-status')).to_have_text(OFFLINE_READY)
        for name in names:
            assert neighbor.evaluate('''async name =>
              (await (await caches.open(name)).match('/neighbor/media.txt')).text()
            ''', name) == 'neighbor bytes'
        surviving = neighbor.evaluate('caches.keys()')
        assert len(surviving) == 3 and old_cache not in surviving
        assert set(names).issubset(surviving)
    finally:
        context.close()
    print('PASS M3-B/G: failed install/retry, integrity rollback, safe waiting update, IndexedDB and neighbor caches retained')


def test_migration_and_tabs(browser, origin, scope, errors):
    context = browser.new_context(viewport=MOBILE, service_workers='block')
    watch(context, errors)
    try:
        seed = visit(context, origin + '/neighbor/')
        legacy = seed.evaluate('''async ([url, raw]) => {
          const { LocalGuideProvider } = await import(url);
          const data = await new LocalGuideProvider().read(new File([raw], 'synthetic.html'));
          const record = {
            ...data.description, libraryId: 'v2-seed', identity: data.identity, canonicalIdentity: data.identity,
            title: 'Synthetic v2', sourceRef: data.sourceRef, hash: data.hash, createdAt: 123,
            lastOpened: 456, revision: 6, progress: {'extra:extra1': true},
            session: {section: 'overview', show: false},
          };
          const request = indexedDB.open('vn-guide-library-v1', 2);
          await new Promise((resolve, reject) => {
            request.onupgradeneeded = () => {
              const db = request.result;
              const guides = db.createObjectStore('guides', {keyPath: 'libraryId'});
              guides.createIndex('identity', 'identity', {unique: true});
              guides.createIndex('canonicalIdentity', 'canonicalIdentity');
              guides.add(record);
              db.createObjectStore('guide_payloads', {keyPath: 'libraryId'})
                .add({libraryId: record.libraryId, guide: data.guide, rawBytes: data.rawBytes});
            };
            request.onerror = () => reject(request.error);
            request.onsuccess = resolve;
          });
          request.result.close();
          return record;
        }''', [scope + 'guide-provider.js', html(fixture())])

        page = visit(context, scope)
        catalog(page)
        assert state(page, 'guides') == [legacy]
        assert state(page, 'app_meta') == []
        assert page.evaluate('''async () => {
          const db = await new Promise(resolve => {
            const request = indexedDB.open('vn-guide-library-v1');
            request.onsuccess = () => resolve(request.result);
          });
          const payload = await new Promise(resolve => {
            const request = db.transaction('guide_payloads').objectStore('guide_payloads').get('v2-seed');
            request.onsuccess = () => resolve(request.result);
          });
          db.close();
          return [db.version, payload.guide.game.title, new TextDecoder().decode(payload.rawBytes)];
        }''') == [3, 'Synthetic A', html(fixture())]

        # A corrupt or deleted active reference returns to the catalog.
        seed.evaluate('''async () => {
          const db = await new Promise(resolve => {
            const request = indexedDB.open('vn-guide-library-v1');
            request.onsuccess = () => resolve(request.result);
          });
          const tx = db.transaction('app_meta', 'readwrite');
          tx.objectStore('app_meta').put({key: 'active', libraryId: 'gone', owner: 'synthetic'});
          await new Promise(resolve => { tx.oncomplete = resolve; });
          db.close();
        }''')
        page.reload()
        catalog(page)
        assert active_state(page) is None

        open_guide(page, 'Synthetic v2')
        # Older sessions may reference a section that disappeared from the projection.
        seed.evaluate('''async ([record, name]) => {
          const db = await new Promise(resolve => {
            const request = indexedDB.open(name);
            request.onsuccess = () => resolve(request.result);
          });
          const tx = db.transaction(['guides', 'app_meta'], 'readwrite');
          tx.objectStore('guides').put({...record, session: {section: 'route:missing', show: false}});
          tx.objectStore('app_meta').put({key: 'position:' + record.libraryId, section: 'overview',
            show: false, hash: record.hash, offset: 'broken', details: ['unrecognized']});
          await new Promise(resolve => { tx.oncomplete = resolve; });
          db.close();
        }''', [legacy, DB_NAME])
        page.reload()
        expect(page.get_by_label('Раздел гайда')).to_have_value('overview')
        assert page.evaluate('window.scrollY') == 0
        first = active_state(page)
        expect(page.locator('[data-overview-progress]')).to_have_text('Концовки: 0 / 1 · Коллекции: 1 / 1')
        other = visit(context, scope)
        expect(other.get_by_label('Раздел гайда')).to_have_value('overview')
        second = active_state(other)
        assert first['owner'] != second['owner']
        assert other.evaluate('''async ([first, second]) => {
          const { LibraryStore } = await import('./library-store.js');
          const store = new LibraryStore();
          try {
            const position = {section: 'overview', show: false, hash: 'synthetic', offset: 910, details: []};
            return !await store.savePosition(first.libraryId, first.owner, position) &&
              !await store.closeReader(first.libraryId, first.owner) &&
              await store.savePosition(second.libraryId, second.owner, position);
          } finally { store.close(); }
        }''', [first, second])
        select_section(other, 'route:r1')
        other.get_by_label('End one').check()
        status(other, 'Прогресс сохранён')
        select_section(other, 'overview')
        page.get_by_role('button', name='Показать спойлеры').click()
        status(page, 'Изменения из другой вкладки загружены', error=True)
        expect(page.locator('[data-overview-progress]')).to_have_text('Концовки: 1 / 1 · Коллекции: 1 / 1')

        back(page)
        assert active_state(page) == second
        back(other)
        assert active_state(other) is None
        other.once('dialog', lambda dialog: dialog.accept())
        other.get_by_role('button', name='Удалить').click()
        status(other, 'Удалено')
        page.get_by_role('button', name='Открыть', exact=True).click()
        status(page, 'Гайд не найден', error=True)
        expect(page.get_by_role('heading', name='Synthetic v2')).to_have_count(0)
        expect(page.get_by_text('Нет гайдов')).to_be_visible()
        assert state(page, 'app_meta') == []
    finally:
        context.close()
    print('PASS M3-C/F/G: v2 data migration, missing pointer, reader token isolation, stale overview and stale deleted card')


def test_storage(browser, scope, errors):
    cases = [
        ('native', None),
        ('granted', 'Object.defineProperty(navigator.storage, "persist", {value: async () => true});'),
        ('denied', 'Object.defineProperty(navigator.storage, "persist", {value: async () => false});'),
        ('unsupported', 'Object.defineProperty(navigator.storage, "persist", {value: undefined});'),
    ]
    for mode, override in cases:
        context = browser.new_context(viewport=MOBILE, service_workers='block')
        watch(context, errors)
        try:
            if override:
                context.add_init_script('if (navigator.storage) { ' + override
                                        + 'Object.defineProperty(navigator.storage, "persisted", '
                                          '{value: async () => false}); }')
            page = visit(context, scope)
            catalog(page)
            page.get_by_text('Хранилище приложения', exact=True).click()
            protection = page.locator('#storage-status')
            request = page.get_by_role('button', name='Запросить защиту данных')
            if mode == 'unsupported':
                expect(protection).to_contain_text('Браузер не поддерживает')
                expect(request).to_be_hidden()
            else:
                expect(request).to_be_enabled()
                request.click()
                expect(protection).to_contain_text(re.compile('предоставлена|отклонил запрос'))
                granted = mode == 'granted' or mode == 'native' and page.evaluate('navigator.storage.persisted()')
                expect(protection).to_contain_text(
                    'Защита хранилища предоставлена' if granted else 'Браузер отклонил запрос')
            upload(page, fixture())
            status(page, 'добавлен')
            open_guide(page)
            expect(page.get_by_label('Раздел гайда')).to_have_value('overview')
        finally:
            context.close()
    print('PASS M3-E/G: native storage call and granted/denied/unsupported UI with reader still functional')


def watch(context, errors):
    context.set_default_timeout(7000)
    context.on('page', lambda page: page.on('pageerror', lambda error: errors.append(str(error))))


def main():
    release = Release()
    handler = functools.partial(AppHandler, release=release)
    path = os.environ.get('CHROMIUM_PATH')
    launch = {'executable_path': path} if path else {}
    errors = []
    with serve(handler) as origin, sync_playwright() as playwright:
        scope = origin + BASE
        test_offline(playwright, scope, release, launch, errors)
        browser = playwright.chromium.launch(**launch)
        try:
            test_update(browser, origin, scope, release, errors)
            test_migration_and_tabs(browser, origin, scope, errors)
            test_storage(browser, scope, errors)
        finally:
            browser.close()
    assert errors == [], errors


if __name__ == '__main__':
    main()
