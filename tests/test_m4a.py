"""M4a browser acceptance using a real HTTP origin and synthetic files only."""
import base64
import copy
import functools
import hashlib
import http.server
import json
import os
from pathlib import Path
import tempfile
import uuid

from playwright.sync_api import expect, sync_playwright

from test_data_only import back, catalog, fixture, html, open_guide, select_section, serve, status, upload
from test_m3_pwa import (
    BASE, DB_NAME, MOBILE, OFFLINE_READY, active_state, control_first_visit, expect_reader,
    long_guide, state, visit, watch, worker_update, write_reading_position,
)
from test_m3_remediation import SharedOriginHandler, VersionedRelease, library_snapshot, wait_worker

SCHEMA = 'vn-guide-library-backup/v1'
LEGACY = 'vn-guide-progress/v1'


class Sink(http.server.BaseHTTPRequestHandler):
    hits = []

    def do_GET(self):
        self.hits.append(self.path)
        self.send_response(204)
        self.end_headers()

    do_POST = do_GET

    def log_message(self, *_):
        pass


def data_panel(page):
    page.get_by_role('button', name='Данные библиотеки', exact=True).click()
    panel = page.get_by_role('dialog', name='Данные библиотеки')
    expect(panel).to_be_visible()
    expect(panel.get_by_role('button', name='Закрыть')).to_be_enabled()
    return panel


def download(page, link):
    with page.expect_download() as downloaded:
        link.click()
    result = downloaded.value
    assert result.failure() is None
    return Path(result.path()).read_bytes()


def export_library(page, panel):
    panel.get_by_role('button', name='Подготовить резервную копию').click()
    return download(page, panel.get_by_role('link', name='Скачать резервную копию', exact=True))


def select_json(control, archive):
    payload = archive if isinstance(archive, bytes) else json.dumps(archive, ensure_ascii=False).encode()
    control.set_input_files({'name': 'synthetic.json', 'mimeType': 'application/json', 'buffer': payload})


def restore_preview(page, panel, archive):
    select_json(panel.get_by_label('Файл резервной копии'), archive)
    control = panel.get_by_role('button', name='Заменить библиотеку')
    expect(control).to_be_disabled()
    prev = download(page, panel.get_by_role('link', name='Скачать копию текущей библиотеки'))
    panel.get_by_label('Копия текущей библиотеки сохранена').check()
    expect(control).to_be_enabled()
    return control, json.loads(prev)


def confirm_replace(page, control, *, accept=True):
    page.once('dialog', lambda dialog: dialog.accept() if accept else dialog.dismiss())
    control.click()


def sample_archive(data=None, *, source=None, title='Synthetic restored', library_id=None):
    data = fixture() if data is None else data
    raw = html(data).encode() if source is None else source
    entry = {
        'libraryId': library_id or str(uuid.uuid4()),
        'identity': [data['game']['id'], data['game']['edition'].strip()],
        'title': title,
        'createdAt': 123,
        'lastOpened': 456,
        'html': base64.b64encode(raw).decode(),
        'sha256': hashlib.sha256(raw).hexdigest(),
        'progress': {},
        'session': {'section': 'overview', 'show': False},
        'position': None,
    }
    return {'schema': SCHEMA, 'activeLibraryId': None, 'guides': [entry]}


def stored_records(snapshot):
    return {entry['libraryId']: {key: value for key, value in entry.items() if key not in ('revision', 'generation')}
            for entry in snapshot['guides']}


def neighbor_data(page):
    return page.evaluate('''async () => {
      const cache = await caches.open('neighbor-release-cache');
      await cache.put('/neighbor/sentinel', new Response('untouched'));
      const request = indexedDB.open('neighbor-release-db', 1);
      const db = await new Promise((resolve, reject) => {
        request.onupgradeneeded = () => request.result.createObjectStore('unrelated').add('untouched', 'key');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
    }''')


def expect_neighbor_data(page):
    assert page.evaluate('''async () => {
      const cache = await caches.open('neighbor-release-cache');
      const request = indexedDB.open('neighbor-release-db');
      const db = await new Promise(resolve => { request.onsuccess = () => resolve(request.result); });
      const value = await new Promise(resolve => {
        const get = db.transaction('unrelated').objectStore('unrelated').get('key');
        get.onsuccess = () => resolve(get.result);
      });
      db.close();
      return [await (await cache.match('/neighbor/sentinel')).text(), value];
    }''') == ['untouched', 'untouched']


def test_round_trip(playwright, scope, release, launch, errors):
    release.publish('m4-round-trip')
    with tempfile.TemporaryDirectory() as profile:
        src = playwright.chromium.launch_persistent_context(profile, viewport=MOBILE, **launch)
        second = playwright.chromium.launch(**launch)
        dst = second.new_context(viewport=MOBILE)
        for context in (src, dst):
            watch(context, errors)
        try:
            page = visit(src, scope)
            control_first_visit(page, scope)
            destination = visit(dst, scope)
            control_first_visit(destination, scope)
            upload(destination, fixture('replace-me', 'Synthetic previous'))
            status(destination, 'добавлен')
            neighbor_data(destination)

            a = long_guide()
            a['game']['subtitle'] = 'Синтетический текст'
            raw_a = b'\xef\xbb\xbf' + html(a, '<!-- byte-exact -->\r\n').encode() + b'\r\n'
            raw_b = html(fixture('sample-b', 'Synthetic B', edition='Switch')).encode() + b'\n'
            upload(page, raw_a, raw_b)
            status(page, 'Synthetic B: добавлен')
            row = page.locator('.catalog .card').filter(has_text='Synthetic A')
            page.once('dialog', lambda dialog: dialog.accept('Synthetic renamed'))
            row.get_by_role('button', name='Переименовать').click()
            status(page, 'Название сохранено')
            open_guide(page, 'Synthetic B')
            select_section(page, 'collections')
            page.get_by_label('Extra one').check()
            status(page, 'Прогресс сохранён')
            page.get_by_role('button', name='Показать спойлеры').click()
            status(page, 'Раздел сохранён')
            back(page)
            open_guide(page, 'Synthetic renamed')
            select_section(page, 'route:r1')
            offset = write_reading_position(page)
            saved = library_snapshot(page)
            owner = active_state(page)
            release.offline = True
            src.set_offline(True)
            dst.set_offline(True)

            export_panel = data_panel(page)
            page.evaluate('''() => {
              const transaction = IDBDatabase.prototype.transaction;
              window.backupTransactions = [];
              IDBDatabase.prototype.transaction = function (names, mode) {
                window.backupTransactions.push({names: [].concat(names).sort(), mode});
                return transaction.call(this, names, mode);
              };
            }''')
            exported = export_library(page, export_panel)
            assert [tx for tx in page.evaluate('window.backupTransactions') if 'guide_payloads' in tx['names']] == [
                {'names': ['app_meta', 'guide_payloads', 'guides'], 'mode': 'readonly'},
            ]
            document = json.loads(exported)
            by_id = {entry['identity'][0]: entry for entry in document['guides']}
            assert document['schema'] == SCHEMA and document['activeLibraryId'] == owner['libraryId']
            assert {key: base64.b64decode(value['html']) for key, value in by_id.items()} == {
                'sample-a': raw_a, 'sample-b': raw_b,
            }
            assert by_id['sample-a']['position']['offset'] == offset
            assert by_id['sample-a']['position']['details'] == ['guide-step:r1:c1:5']
            assert by_id['sample-b']['session'] == {'section': 'collections', 'show': True}
            assert all(key not in exported for key in (b'"owner"', b'"revision"', b'"guide"', b'"generation"'))

            panel = data_panel(destination)
            control, before = restore_preview(destination, panel, exported)
            assert before['guides'][0]['title'] == 'Synthetic previous'
            confirm_replace(destination, control)
            status(destination, 'Библиотека восстановлена')
            expect_reader(destination, offset)
            expect(destination.get_by_role('heading', name='Synthetic renamed')).to_be_visible()
            actual = library_snapshot(destination)
            assert stored_records(actual) == stored_records(saved)
            assert actual['payloads'] == saved['payloads']
            assert active_state(destination)['owner'] != owner['owner']
            expect_neighbor_data(destination)
            destination.reload()
            expect_reader(destination, offset)
            expect(destination.locator('#offline-status')).to_have_text(OFFLINE_READY)
            assert library_snapshot(page) == saved
        finally:
            dst.close()
            second.close()
            src.close()
            release.offline = False
    print('PASS M4a-A/B: offline export/restore, byte-exact BOM/CRLF, two UUIDs/sessions, scroll/details and active guide, unrelated data intact')


def test_validation_and_privacy(browser, scope, sink, release, errors):
    release.publish('m4-validation')
    context = browser.new_context(viewport=MOBILE)
    watch(context, errors)
    try:
        page = visit(context, scope)
        control_first_visit(page, scope)
        upload(page, fixture('keep', 'Synthetic keep'))
        status(page, 'добавлен')
        before = library_snapshot(page)
        panel = data_panel(page)
        control = panel.get_by_label('Файл резервной копии')
        notice = panel.locator('.status')
        good = sample_archive()
        cases = [
            (b'\xff\xfe', 'корректный JSON'),
            (b'{', 'корректный JSON'),
            ({**good, 'schema': 'vn-guide-library-backup/v99'}, 'Неподдерживаемая версия'),
            ({**good, 'activeLibraryId': 'missing'}, 'Активный гайд отсутствует'),
            ({**good, '__proto__': {'polluted': True}}, 'Некорректная структура'),
            ({**good, 'guides': good['guides'] * 129}, 'лимит числа гайдов'),
        ]

        def variant(change, message):
            archive = copy.deepcopy(good)
            archive['guides'][0].update(change)
            cases.append((archive, message))

        variant({'sha256': '0' * 64}, 'SHA-256')
        variant({'html': 'Y Q=='}, 'каноническим base64')
        variant({'libraryId': 'not-a-uuid'}, 'UUID')
        variant({'identity': ['sample-a', 'PC ']}, 'Идентичность')
        variant({'progress': {'end:end1': 'true'}}, 'прогресса')
        variant({'progress': {'__proto__': True}}, 'прогресса')
        variant({'session': {'section': 'route:missing', 'show': False}}, 'раздел сессии')
        variant({'position': {'section': 'overview', 'show': False, 'hash': good['guides'][0]['sha256'],
                              'offset': 1, 'details': ['guide-step:r1:c1:5']}}, 'раскрытые спойлеры')
        variant({'guide': {}}, 'Некорректная структура')
        for same_id in (True, False):
            dupe = copy.deepcopy(good)
            dupe['guides'].append({**dupe['guides'][0],
                                  'libraryId': dupe['guides'][0]['libraryId'] if same_id else str(uuid.uuid4())})
            cases.append((dupe, 'UUID' if same_id else 'идентичность'))
        for archive, message in cases:
            select_json(control, archive)
            expect(notice).to_contain_text(message)
            expect(notice).to_have_class('status error')
            expect(panel.get_by_role('button', name='Заменить библиотеку')).to_have_count(0)
        with tempfile.TemporaryDirectory() as work:
            big = Path(work) / 'synthetic-limit.json'
            with big.open('wb') as file:
                file.truncate(32 * 1024 ** 2 + 1)
            control.set_input_files(big)
            expect(notice).to_contain_text('лимит размера')
        assert library_snapshot(page) == before

        assert 'limit' in page.evaluate('''async archive => {
          const { readBackup } = await import('./backup.js');
          archive.guides[0].html = btoa('x'.repeat(2 * 1024 * 1024 + 1));
          try { await readBackup(new File([JSON.stringify(archive)], 'synthetic.json')); return ''; }
          catch (error) { return error.message.includes('лимит') ? 'limit' : error.message; }
        }''', good)
        data = fixture()
        data['__proto__'] = {'polluted': True}
        data['constructor'] = {'prototype': {'polluted': True}}
        data['game']['subtitle'] = '<img src=x onerror=window.ran=true> Synthetic'
        hostile = (f'<script src="{sink}/synthetic-script"></script><script>window.ran=true</script>'
                   f'<meta http-equiv="refresh" content="0;url={sink}/synthetic-refresh">'
                   f'<img src="{sink}/synthetic-image"><img src="{scope}fixture-private-canary">')
        original = html(data, hostile).encode()
        archive = sample_archive(data, source=original, title='<b>Synthetic archive</b>')
        report = []
        context.on('request', lambda request: report.append((request.method, request.url, request.post_data))
                   if request.url.startswith(('http://', 'https://')) else None)
        release.requests.clear()
        replace, _ = restore_preview(page, panel, archive)
        confirm_replace(page, replace)
        status(page, 'Библиотека восстановлена')
        open_guide(page, '<b>Synthetic archive</b>')
        expect(page.get_by_text(data['game']['subtitle'], exact=True)).to_be_visible()
        assert page.evaluate('Boolean(window.ran || ({}).polluted)') is False
        assert page.locator('#app img, #app iframe, #app h1 b').count() == 0
        panel = data_panel(page)
        assert base64.b64decode(json.loads(export_library(page, panel))['guides'][0]['html']) == original
        assert not Sink.hits
        assert BASE + 'fixture-private-canary' not in release.requests
        assert not report, report
    finally:
        context.close()
    print('PASS M4a-B/E: malformed/version/limits/hash/duplicate/state validation and online hostile round trip with zero network requests')


def test_cancel_abort_quota(browser, scope, release, errors):
    release.publish('m4-rollback')
    context = browser.new_context(viewport=MOBILE)
    watch(context, errors)
    try:
        page = visit(context, scope)
        control_first_visit(page, scope)
        upload(page, fixture('unchanged', 'Synthetic original'))
        status(page, 'добавлен')
        before = library_snapshot(page)
        metadata = state(page, 'app_meta')
        panel = data_panel(page)
        archive = sample_archive()
        control, _ = restore_preview(page, panel, archive)
        confirm_replace(page, control, accept=False)
        assert library_snapshot(page) == before
        panel.get_by_role('button', name='Отменить восстановление').click()
        expect(panel.locator('.status')).to_contain_text('Восстановление отменено')
        assert library_snapshot(page) == before

        control, _ = restore_preview(page, panel, archive)
        page.evaluate('''() => {
          const add = IDBObjectStore.prototype.add;
          IDBObjectStore.prototype.add = function (...args) {
            if (this.name === 'guide_payloads' && window.restoreFault === 'quota') {
              throw new DOMException('Synthetic quota fault', 'QuotaExceededError');
            }
            const result = add.apply(this, args);
            if (this.name === 'guide_payloads' && window.restoreFault === 'abort') this.transaction.abort();
            return result;
          };
        }''')
        for fault, message in [('abort', 'Запись в хранилище отменена'), ('quota', 'Недостаточно места')]:
            page.evaluate('(fault) => { window.restoreFault = fault; }', fault)
            confirm_replace(page, control)
            expect(panel.locator('.status')).to_contain_text(message)
            assert library_snapshot(page) == before
            assert state(page, 'app_meta') == metadata
        page.evaluate("window.restoreFault = ''")
        confirm_replace(page, control)
        status(page, 'Библиотека восстановлена')
        expect(page.get_by_role('heading', name='Synthetic restored')).to_be_visible()
    finally:
        context.close()
    print('PASS M4a-B: declined confirmation, abort and QuotaExceededError rollback all three stores; retry commits')


def test_restore_conflicts(browser, scope, release, errors):
    release.publish('m4-conflicts')
    context = browser.new_context(viewport=MOBILE)
    watch(context, errors)
    try:
        page = visit(context, scope)
        control_first_visit(page, scope)
        upload(page, fixture())
        status(page, 'добавлен')
        other = visit(context, scope)
        stale_catalog = visit(context, scope)
        catalog(other)
        catalog(stale_catalog)
        panel = data_panel(page)
        archive = sample_archive(library_id=state(page, 'guides')[0]['libraryId'])
        control, _ = restore_preview(page, panel, archive)
        other.once('dialog', lambda dialog: dialog.accept('Synthetic concurrent rename'))
        other.get_by_role('button', name='Переименовать').click()
        status(other, 'Название сохранено')
        confirm_replace(page, control)
        expect(panel.locator('.status')).to_contain_text('Библиотека изменилась в другой вкладке')
        assert state(page, 'guides')[0]['title'] == 'Synthetic concurrent rename'
        expect(panel.get_by_role('button', name='Заменить библиотеку')).to_have_count(0)

        open_guide(other, 'Synthetic concurrent rename')
        select_section(other, 'route:r1')
        old = active_state(other)
        old_revision = state(other, 'guides')[0]['revision']
        archive['activeLibraryId'] = archive['guides'][0]['libraryId']
        archive['guides'][0]['session'] = {'section': 'route:r1', 'show': False}
        archive['guides'][0]['progress'] = {'end:end1': True}
        control, _ = restore_preview(page, panel, archive)
        confirm_replace(page, control)
        status(page, 'Библиотека восстановлена')
        expect(page.get_by_label('End one')).to_be_checked()
        await_owner = active_state(page)
        assert await_owner['owner'] != old['owner'] and await_owner['libraryId'] == old['libraryId']
        saved = library_snapshot(page)
        assert other.evaluate('''async ([old, revision]) => {
          const { LibraryStore, StaleRevisionError } = await import('./library-store.js');
          const store = new LibraryStore();
          try {
            const position = await store.savePosition(old.libraryId, old.owner, {offset: 555});
            const close = await store.closeReader(old.libraryId, old.owner);
            try { await store.saveProgress(old.libraryId, revision, 'end:end1', false); }
            catch (error) { return !position && !close && error instanceof StaleRevisionError; }
            return false;
          } finally { store.close(); }
        }''', [old, old_revision])
        other.get_by_label('Checkpoint one').click()
        status(other, 'Библиотека восстановлена в другой вкладке', error=True)
        expect(other.get_by_label('Раздел гайда')).to_be_disabled()
        upload(stale_catalog, fixture('new-stale', 'Synthetic stale add'))
        status(stale_catalog, 'Библиотека изменилась в другой вкладке', error=True)
        assert library_snapshot(page) == saved
        assert active_state(page) == await_owner
    finally:
        context.close()
    print('PASS M4a-B: stale preview, old reader position/exit, revision and catalog epoch reject writes across tabs')


def test_legacy_and_updates(browser, origin, scope, release, errors):
    release.publish('m4-legacy')
    context = browser.new_context(viewport=MOBILE)
    watch(context, errors)
    try:
        page = visit(context, scope)
        control_first_visit(page, scope)
        neighbor = visit(context, origin + '/neighbor/')
        upload(page, fixture(), fixture(title='Synthetic Switch', edition='Switch'))
        status(page, 'Synthetic Switch: добавлен')
        open_guide(page)
        select_section(page, 'route:r1')
        page.get_by_label('End one').check()
        status(page, 'Прогресс сохранён')
        back(page)
        other = visit(context, scope)
        catalog(other)
        panel = data_panel(page)
        target = panel.get_by_label('Целевой гайд')
        old_file = panel.get_by_label('Файл старых отметок')
        notice = panel.locator('.status')
        legacy = {'schema': LEGACY, 'guideId': 'sample-a', 'edition': 'PC',
                  'checked': {'end:end1': False, 'step:r1:cp1': True, 'extra:unknown': True}}
        target.select_option(label='Synthetic Switch · Switch')
        select_json(old_file, legacy)
        expect(notice).to_contain_text('другой игре или изданию')
        target.select_option(label='Synthetic A · PC')
        for bad in ([['end:end1', True]], {'end:end1': 1}, {'__proto__': True}):
            select_json(old_file, {**legacy, 'checked': bad})
            expect(notice).to_have_class('status error')
            expect(panel.get_by_role('button', name='Добавить отметки')).to_have_count(0)
        select_json(old_file, legacy)
        expect(panel).to_contain_text('Найдено ключей: 2. Неизвестных: 1. Будет добавлено: 1.')

        row = other.locator('.catalog .card').filter(has_text='Synthetic A')
        other.once('dialog', lambda dialog: dialog.accept('Synthetic A'))
        row.get_by_role('button', name='Переименовать').click()
        status(other, 'Название сохранено')
        panel.get_by_role('button', name='Добавить отметки').click()
        expect(notice).to_contain_text('Запись изменена в другой вкладке')
        current = next(record for record in state(page, 'guides') if record['edition'] == 'PC')
        assert current['progress'] == {'end:end1': True}
        select_json(old_file, legacy)
        panel.get_by_role('button', name='Добавить отметки').click()
        expect(notice).to_contain_text('Добавлено отметок: 1')
        select_json(old_file, legacy)
        expect(panel).to_contain_text('Будет добавлено: 0.')
        expect(panel.get_by_role('button', name='Добавить отметки')).to_be_disabled()
        before_export = json.loads(export_library(page, panel))
        panel.get_by_role('button', name='Закрыть').click()
        current = next(record for record in state(page, 'guides') if record['edition'] == 'PC')
        assert current['progress'] == {'end:end1': True, 'step:r1:cp1': True}
        assert next(record for record in state(page, 'guides') if record['edition'] == 'Switch')['progress'] == {}

        incompatible = fixture()
        incompatible['routes'][1]['endings'] = []
        upload(page, incompatible)
        status(page, 'Исчезли ключи: 1, отмечено: 1', error=True)
        assert next(record for record in state(page, 'guides') if record['edition'] == 'PC') == current

        stored = library_snapshot(page)
        release.publish('m4-updated-shell')
        assert worker_update(page) == 'installed'
        page.get_by_role('button', name='Сохранить перед закрытием').click()
        expect(page.locator('#offline-status')).to_contain_text('Сохранение завершено')
        other.close()
        page.close()
        wait_worker(neighbor, scope, False)
        page = visit(context, scope)
        expect(page).to_have_title('VN Guide Library (m4-updated-shell)')
        expect(page.locator('#offline-status')).to_have_text(OFFLINE_READY)
        assert library_snapshot(page) == stored
        assert json.loads(export_library(page, data_panel(page))) == before_export
    finally:
        context.close()
    print('PASS M4a-C/D/E: legacy validation and merge, stale revision, protective update refusal and identical backup across SW update')


def main():
    release = VersionedRelease()
    handler = functools.partial(SharedOriginHandler, release=release)
    path = os.environ.get('CHROMIUM_PATH')
    launch = {'executable_path': path} if path else {}
    errors = []
    with serve(handler) as origin, serve(Sink) as sink, sync_playwright() as playwright:
        scope = origin + BASE
        test_round_trip(playwright, scope, release, launch, errors)
        browser = playwright.chromium.launch(**launch)
        try:
            test_validation_and_privacy(browser, scope, sink, release, errors)
            test_cancel_abort_quota(browser, scope, release, errors)
            test_restore_conflicts(browser, scope, release, errors)
            test_legacy_and_updates(browser, origin, scope, release, errors)
        finally:
            browser.close()
    assert errors == [], errors


if __name__ == '__main__':
    main()
