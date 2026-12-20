"""Browser regressions on localhost using real IndexedDB, Web Crypto and the production CSP."""
import contextlib
import copy
import functools
import http.server
import json
import os
from pathlib import Path
import tempfile
import threading
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
STATUS = '[role="status"]'


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


@contextlib.contextmanager
def serve(handler):
    with http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}'
        finally:
            server.shutdown()
            thread.join()


def fixture(game_id='sample-a', title='Synthetic A', edition='PC', source_url='https://example.invalid/'):
    return {
        'schemaVersion': 1,
        'game': {'id': game_id, 'title': title, 'edition': edition, 'isDemo': True,
                 'platforms': ['Desktop'], 'genres': ['Mystery']},
        'routes': [
            {'id': 'r2', 'name': 'Second route', 'order': 20, 'chapters': [], 'endings': []},
            {'id': 'r1', 'name': 'First route', 'order': 10, 'sourceIds': ['src1'],
             'chapters': [{'id': 'c1', 'title': 'First chapter', 'steps': [
                 {'type': 'choice', 'prompt': 'Choice prompt', 'label': 'Choice label',
                  'text': 'Choice text', 'answer': '<img src=x onerror=window.injected=true>',
                  'option': 0, 'original': 'Choice original', 'effect': 'Choice effect',
                  'verification': 'Choice verification',
                  'spoiler': True, 'sourceIds': ['src1']},
                 {'type': 'save', 'label': 'SAVE 1', 'text': 'Save now'},
                 {'label': 'Default note', 'verification': 'Verified note', 'collectionId': 'extra1'},
                 {'type': 'clue', 'label': 'Clue'},
                 {'type': 'checkpoint', 'id': 'cp1', 'label': 'Checkpoint one'},
                 {'type': 'checkpoint', 'id': 'cp2', 'label': 'Spoiler checkpoint',
                  'spoiler': True, 'sourceIds': ['src1']},
             ]}],
             'endings': [{'id': 'end1', 'name': 'End one', 'sourceIds': ['src1']}]},
        ],
        'collections': [{'id': 'extra1', 'name': 'Extra one', 'kind': 'CG', 'routeId': 'r1',
                         'description': 'Collection description'}],
        'calendar': [{'id': 'day1', 'when': 'Day one', 'action': 'Save at branching point', 'routeId': 'r1'}],
        'cast': [{'id': 'cast1', 'actor': 'Synthetic actor', 'character': 'Synthetic character',
                  'routeId': 'r1', 'roles': [{'character': 'Synthetic role', 'anime': 'Synthetic show'}]}],
        'sources': [{'id': 'src1', 'title': 'Valid URL', 'url': source_url},
                    {'id': 'src2', 'title': 'Untrusted URL', 'url': 'javascript:window.injected=true'}],
        'glossary': [{'term': 'Synthetic term', 'definition': 'Synthetic definition'}],
    }


def html(data, extra=''):
    payload = json.dumps(data, ensure_ascii=False).replace('<', '\\u003c')
    return f'<!doctype html>{extra}<script type="application/json" id="initial-guide">{payload}</script>'


def upload(page, *files):
    buffers = [html(data).encode() if isinstance(data, dict) else data for data in files]
    page.get_by_label('Импорт HTML').set_input_files([
        {'name': f'synthetic-{index}.html', 'mimeType': 'text/html', 'buffer': buffer}
        for index, buffer in enumerate(buffers)
    ])
    expect(page.locator('.catalog')).not_to_have_attribute('disabled', '')


def status(page, message, *, error=False):
    expect(page.locator(STATUS)).to_contain_text(message)
    expect(page.locator(STATUS)).to_have_class('status error' if error else 'status')


def catalog(page):
    expect(page.get_by_role('heading', name='Библиотека', exact=True)).to_be_visible()


def open_guide(page, title='Synthetic A'):
    page.locator('.catalog .card').filter(has=page.get_by_role('heading', name=title, exact=True)) \
        .get_by_role('button', name='Открыть', exact=True).click()
    expect(page.get_by_label('Раздел гайда')).to_be_visible()


def back(page):
    page.get_by_role('button', name='← Библиотека').click()
    catalog(page)


def select_section(page, value):
    page.get_by_label('Раздел гайда').select_option(value)
    status(page, 'Раздел сохранён')
    expect(page.get_by_label('Раздел гайда')).to_have_value(value)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')


def app_page(context, url):
    page = context.new_page()
    page.goto(url)
    catalog(page)
    return page


def test_chapter_layout(context, url):
    page = app_page(context, url)
    page.evaluate("""async () => {
      const {renderGuide} = await import('/renderer.js');
      const {projectGuide} = await import('/schema.js');
      const guide = projectGuide({schemaVersion:1,game:{id:'demo',title:'Demo'},
        sources:[{id:'src',title:'Example '.repeat(9),url:'https://example.org'}],
        routes:[{id:'r',name:'Маршрут',endings:[{id:'e',name:'Финал'}],
          chapters:[{id:'c',title:'Тестовая глава с длинным заголовком',
            steps:[{type:'save',label:'LOAD 1',text:'Загрузите сохранение.'},
              {type:'choice',prompt:'Куда идти?',answer:'Идти прямо',original:'直進',
               verification:'verified',effect:'Открывает маршрут',sourceIds:['src']},
              {type:'note',text:'Скрытый текст',spoiler:true}]}]}]});
      renderGuide(document.getElementById('app'),guide,{progress:{}},'route:r',false,{});
    }""")
    for width in (320, 360, 390, 430):
        page.set_viewport_size(dict(width=width, height=800))
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert page.locator('.step-number').all_text_contents() == ['01','02','03']
    assert page.locator('.chapter-head small').inner_text() == '3 шага'
    assert page.locator('.verified').inner_text() == 'Проверен'
    assert page.locator('.step-source button').inner_text().startswith('Источник:')
    assert page.locator('.chapter details').get_attribute('data-reader-detail') == 'guide-step:r:c:2'
    assert not page.get_by_text('Скрытый текст').is_visible()
    page.locator('.chapter summary').click()
    assert page.get_by_text('Скрытый текст').is_visible()
    page.close()


def test_schema(page):
    base = fixture()
    cases = [
        ('no payload', '<html>unsupported</html>', 'Expected one'),
        ('duplicate payload', html(base) + html(base), 'Expected one'),
        ('malformed JSON', '<script id="initial-guide" type="application/json">{</script>', 'JSON'),
        ('version', html(dict(base, schemaVersion=2)), 'schemaVersion'),
    ]
    for kind in ('', None, False, 0, 'unknown', {}):
        data = copy.deepcopy(base)
        data['routes'][1]['chapters'][0]['steps'][0]['type'] = kind
        cases.append(('step.type', html(data), 'step type'))
    for edition in (False, None, 'x' * 201):
        cases.append(('edition', html(dict(base, game=dict(base['game'], edition=edition))), 'game.edition'))
    for identifier in ('invalid:id', '日本語', 'white space', 'x' * 161, '', None):
        invalid_game = dict(base['game'], id=identifier)
        cases.append(('invalid ID', html(dict(base, game=invalid_game)), 'game.id'))
    for key in ('calendar', 'cast', 'sources', 'collections', 'routes'):
        cases.append((key, html(dict(base, **{key: [base[key][0]] * 2})), 'Duplicate'))
    data = copy.deepcopy(base)
    data['routes'][1]['chapters'].append({
        'id': 'c2', 'title': 'Another chapter',
        'steps': [{'type': 'checkpoint', 'id': 'cp1'}],
    })
    cases.append(('checkpoint', html(data), 'Duplicate'))
    data = copy.deepcopy(base)
    steps = data['routes'][1]['chapters'][0]['steps']
    steps[0]['id'] = 'shared-choice'
    data['routes'][1]['chapters'].append({
        'id': 'c2', 'title': 'Another chapter',
        'steps': [{'type': 'note', 'id': 'shared-choice'}],
    })
    cases.append(('duplicate explicit non-checkpoint ID', html(data), 'Duplicate step ID within route'))
    # Both fixtures are small on disk, but exhaust the same budget through different nesting.
    roles = [{'id': f'cast-{i}', 'roles': [{}] * 1000} for i in range(50)]
    cases.append(('roles budget', html(dict(base, cast=roles)), '10,000 item budget'))
    references = [{'id': f'cast-{i}', 'sourceIds': ['src1'] * 100} for i in range(100)]
    cases.append(('sourceIds budget', html(dict(base, cast=references)), '10,000 item budget'))

    results = page.evaluate('''async values => {
      const { parseGuide } = await import('./schema.js');
      return values.map(value => {
        try { parseGuide(value); return ''; }
        catch (error) { return error.message; }
      });
    }''', [raw for _, raw, _ in cases])
    for (name, _, expected), result in zip(cases, results, strict=True):
        assert expected in result, (name, result)

    projected = page.evaluate('''async raw => {
      const { parseGuide } = await import('./schema.js');
      const guide = parseGuide(raw);
      return [guide.game.edition, guide.routes[0].chapters[0].steps[2].type, guide.game.isDemo];
    }''', html(fixture(edition='  PC\u00a0')))
    assert projected == ['PC', 'note', True]
    upload(page, b'<html>missing</html>', b'\xff\xfe\x00\x80', b' ' * (2 * 1024 * 1024 + 1), base)
    status(page, 'Synthetic A: добавлен', error=True)
    for message in ('Expected one', 'UTF-8', '2 МБ'):
        expect(page.locator(STATUS)).to_contain_text(message)
    print('PASS P1-2/P1-4/P2-4: nested budgets, malformed schema/files, edition, IDs and mixed import status')


def test_render_and_network(context, page, app_url, sink_url, sink_hits):
    data = fixture(source_url=sink_url + '/confirmed-source')
    data['__proto__'] = {'polluted': True}
    data['constructor'] = {'prototype': {'polluted': True}}
    data['game']['subtitle'] = '<b onclick="window.injected=true">literal subtitle</b>'
    hostile = f'''
      <base href="{sink_url}/base/">
      <script src="{sink_url}/script"></script><script>window.injected=true</script>
      <style>@import url("{sink_url}/import");</style>
      <link rel="stylesheet" href="{sink_url}/css"><link rel="preload" as="image" href="{sink_url}/preload">
      <meta http-equiv="refresh" content="0;url={sink_url}/refresh">
      <img src="{sink_url}/image" srcset="{sink_url}/srcset 2x" onerror="window.injected=true">
      <picture><source srcset="{sink_url}/picture"><img src="{sink_url}/fallback"></picture>
      <iframe src="{sink_url}/frame"></iframe><iframe srcdoc="<script>parent.injected=true</script>"></iframe>
      <object data="{sink_url}/object"></object><embed src="{sink_url}/embed">
      <audio src="{sink_url}/audio" preload="auto"></audio><video poster="{sink_url}/poster"></video>
      <svg onload="window.injected=true"></svg>
    '''
    allowed_paths = {'/index.html', '/styles.css', '/manifest.webmanifest', '/icons/icon-192.png'} | {
        f'/{path.name}' for path in ROOT.glob('*.js')
    }
    requests = []

    def observe(request):
        parts = urlsplit(request.url)
        if f'{parts.scheme}://{parts.netloc}' != app_url or parts.path not in allowed_paths:
            requests.append(request.url)

    probe = context.new_page()
    response = probe.goto(sink_url + '/probe')
    assert response.status == 200 and '/probe' in sink_hits
    probe.close()
    sink_hits.clear()
    context.on('request', observe)
    page.once('dialog', lambda dialog: dialog.accept())
    upload(page, html(data, hostile).encode())
    status(page, 'Synthetic A: обновлён')
    open_guide(page)
    expect(page.get_by_text('Демо-версия', exact=False)).to_be_visible()
    expect(page.get_by_text(data['game']['subtitle'], exact=True)).to_be_visible()
    assert page.get_by_label('Раздел гайда').locator('option').all_text_contents()[1:3] == [
        'First route', 'Second route',
    ]
    select_section(page, 'route:r1')
    page.get_by_role('button', name='Показать спойлеры').click()
    expect(page.get_by_role('button', name='Скрыть спойлеры')).to_be_visible()
    for text in ('Choice label', 'Choice text', 'Choice original', 'Choice effect', 'Verified note',
                 'Вариант 0', data['routes'][1]['chapters'][0]['steps'][0]['answer']):
        expect(page.get_by_text(text, exact=False)).to_be_visible()
    assert page.get_by_role('button', name='Открыть источник').count() == 4
    page.get_by_role('button', name='К коллекции: Extra one').click()
    expect(page.get_by_label('Раздел гайда')).to_have_value('collections')
    expect(page.locator('#collection-extra1')).to_be_focused()
    expect(page.get_by_text('Collection description')).to_be_visible()
    expect(page.locator('#collection-extra1').get_by_text('First route', exact=True)).to_be_visible()
    page.get_by_role('button', name='К маршруту').click()
    expect(page.get_by_role('heading', name='First route')).to_be_visible()
    select_section(page, 'calendar')
    expect(page.get_by_text('Save at branching point')).to_be_visible()
    select_section(page, 'cast')
    expect(page.get_by_text('Synthetic role · Synthetic show')).to_be_visible()
    select_section(page, 'sources')
    assert page.locator('#app h2').all_text_contents() == ['Источники', 'Термины / Глоссарий']
    expect(page.get_by_text('Synthetic definition')).to_be_visible()
    expect(page.get_by_role('button', name='Открыть источник')).to_have_count(1)
    browser_state = page.evaluate('''async () => {
      const { safeURL, renderGuide } = await import('./renderer.js');
      const { projectGuide } = await import('./schema.js');
      const root = document.createElement('div');
      const guide = projectGuide({schemaVersion: 1, game: {id: 'x', title: 'X'}, routes: [],
        glossary: [{term: 'Term', definition: 'Definition'}]});
      renderGuide(root, guide, {progress: {}}, 'sources', false, {});
      return {
        injected: Boolean(window.injected || ({}).polluted || window.VNGuide),
        unsafeDOM: document.querySelectorAll('#app img, #app iframe, #app script, #app style').length,
        urls: ['', '//example.invalid', '/relative', 'javascript:1', 'data:text/html,test',
          'blob:https://example.invalid/test', 'https://x:y@example.invalid', 'file:///tmp/test']
          .map(safeURL),
        headings: [...root.querySelectorAll('h2')].map(heading => heading.textContent),
        secure: isSecureContext && Boolean(crypto.subtle),
      };
    }''')
    assert browser_state == {
        'injected': False, 'unsafeDOM': 0, 'urls': [None] * 8,
        'headings': ['Термины / Глоссарий'], 'secure': True,
    }
    page.evaluate('''() => { window.openedSource = null; window.open = (...args) => { window.openedSource = args; }; }''')
    page.once('dialog', lambda dialog: dialog.dismiss())
    page.get_by_role('button', name='Открыть источник').click()
    assert page.evaluate('window.openedSource') is None
    page.once('dialog', lambda dialog: dialog.accept())
    page.get_by_role('button', name='Открыть источник').click()
    assert page.evaluate('window.openedSource') == [sink_url + '/confirmed-source', '_blank', 'noopener,noreferrer']
    # Let queued resource loads reach the real sink if the parser or renderer emitted any.
    page.wait_for_timeout(200)
    assert sink_hits == [] and requests == [], (sink_hits, requests)
    context.remove_listener('request', observe)
    print('PASS P2-1/P2-3/P2-5: ES module UI and v1 sections, safe links, zero passive HTTP sink/off-app requests')


def read_metadata(page):
    return page.evaluate('''async () => {
      const { LibraryStore } = await import('./library-store.js');
      const store = new LibraryStore();
      try { return await store.list(); }
      finally { store.close(); }
    }''')


def test_persistence(context, page, url):
    # Reopen the viewer on a different section than the renderer group left behind.
    back(page)
    a = fixture()
    b = fixture('sample-b', '<b>Synthetic B</b>')
    switch = fixture(title='Synthetic Switch', edition='Switch')
    upload(page, b, switch, switch)
    status(page, 'Synthetic Switch: уже в библиотеке')
    assert page.get_by_role('heading', name='<b>Synthetic B</b>').count() == 1
    assert page.locator('.catalog h3 b').count() == 0
    page.get_by_label('Сортировка').select_option('title')
    assert page.locator('.catalog h3').all_text_contents() == ['<b>Synthetic B</b>', 'Synthetic A', 'Synthetic Switch']
    page.get_by_label('Поиск новеллы').fill('synthetic a')
    assert page.locator('.catalog h3').all_text_contents() == ['Synthetic A']
    open_guide(page)
    select_section(page, 'route:r1')
    page.get_by_role('button', name='Скрыть спойлеры').click()
    expect(page.get_by_role('button', name='Показать спойлеры')).to_be_visible()

    # Two distinct clicks and two toggles on the same input are dispatched in one event turn.
    result = page.evaluate('''() => {
      const [ordinary, hidden, ending] = document.querySelectorAll('input[type="checkbox"]');
      const details = hidden.closest('details');
      details.open = true;
      ordinary.focus({preventScroll: true});
      window.scrollTo(0, document.documentElement.scrollHeight);
      const y = window.scrollY;
      window.observeMarks = () => ({
        open: details.open, focus: document.activeElement === ordinary,
        sameDOM: ordinary.isConnected && hidden.isConnected,
        y: window.scrollY, marks: [ordinary.checked, hidden.checked, ending.checked],
      });
      ordinary.click();
      hidden.click();
      ordinary.click();
      ordinary.click();
      ending.click();
      return y;
    }''')
    expect(page.get_by_label('End one')).to_be_checked()
    page.wait_for_function('''async () => {
      const { LibraryStore } = await import('./library-store.js');
      const store = new LibraryStore();
      try {
        const record = (await store.list()).find(r => r.title === 'Synthetic A');
        return ['step:r1:cp1', 'step:r1:cp2', 'end:end1'].every(key => record.progress[key]);
      } finally { store.close(); }
    }''')
    status(page, 'Прогресс сохранён')
    assert result > 0
    assert page.evaluate('window.observeMarks()') == {
        'open': True, 'focus': True, 'sameDOM': True, 'y': result, 'marks': [True, True, True],
    }

    # The back action drains already accepted writes while new input on the closing view is ignored.
    page.evaluate('''() => {
      const controls = [...document.querySelectorAll('main button')];
      const input = document.querySelector('input[type="checkbox"]');
      input.click();
      input.click();
      controls.find(button => button.textContent === '← Библиотека').click();
      input.click();
    }''')
    catalog(page)
    open_guide(page)
    expect(page.get_by_label('Checkpoint one')).to_be_checked()
    select_section(page, 'collections')
    page.get_by_label('Extra one').check()
    status(page, 'Прогресс сохранён')
    select_section(page, 'route:r1')
    page.get_by_role('button', name='Показать спойлеры').click()
    expect(page.get_by_role('button', name='Скрыть спойлеры')).to_be_visible()
    back(page)
    assert page.locator('.catalog h3').first.inner_text() == 'Synthetic A'
    page.reload()
    catalog(page)
    open_guide(page)
    expect(page.get_by_label('Раздел гайда')).to_have_value('route:r1')
    expect(page.get_by_role('button', name='Скрыть спойлеры')).to_be_visible()
    expect(page.get_by_label('Spoiler checkpoint')).to_be_checked()
    back(page)

    old = next(record for record in read_metadata(page) if record['title'] == 'Synthetic A')
    updated = copy.deepcopy(a)
    updated['game']['edition'] = ' PC '
    updated['routes'][1]['chapters'][0]['title'] = 'Updated chapter'
    page.once('dialog', lambda dialog: dialog.accept())
    upload(page, updated)
    status(page, 'Synthetic A: обновлён')
    new = next(record for record in read_metadata(page) if record['title'] == 'Synthetic A')
    assert new['libraryId'] == old['libraryId'] and new['hash'] != old['hash']
    assert new['progress'] == old['progress'] and new['session'] == old['session']
    assert new['edition'] == 'PC'
    incompatible = copy.deepcopy(updated)
    incompatible['routes'][1]['endings'] = []
    upload(page, incompatible)
    status(page, 'Исчезли ключи: 1, отмечено: 1', error=True)
    assert next(record for record in read_metadata(page) if record['title'] == 'Synthetic A') == new
    open_guide(page)
    expect(page.get_by_role('heading', name='Updated chapter')).to_be_visible()
    expect(page.get_by_label('End one')).to_be_checked()
    back(page)
    for title in ('Synthetic Switch', '<b>Synthetic B</b>'):
        open_guide(page, title)
        select_section(page, 'route:r1')
        expect(page.get_by_label('End one')).not_to_be_checked()
        back(page)

    # A different tab can advance the revision while this page is reading.
    open_guide(page)
    other = context.new_page()
    other.goto(url)
    expect(other.get_by_label('Раздел гайда')).to_have_value('route:r1')
    select_section(other, 'calendar')
    page.get_by_label('Раздел гайда').select_option('cast')
    status(page, 'Изменения из другой вкладки загружены', error=True)
    expect(page.get_by_label('Раздел гайда')).to_have_value('calendar')
    expect(page.get_by_role('heading', name='SAVE / LOAD')).to_be_visible()
    select_section(page, 'route:r1')
    other.get_by_label('Раздел гайда').select_option('route:r1')
    status(other, 'Изменения из другой вкладки загружены', error=True)
    expect(other.get_by_label('Раздел гайда')).to_have_value('route:r1')
    page.get_by_label('Checkpoint one').uncheck()
    status(page, 'Прогресс сохранён')
    other.evaluate('''() => {
      const [first, second, third] = document.querySelectorAll('input[type="checkbox"]');
      third.click();
      second.click();
    }''')
    status(other, 'Повторите несохранённые действия', error=True)
    expect(other.get_by_label('Checkpoint one')).not_to_be_checked()
    expect(other.get_by_label('Spoiler checkpoint')).to_be_checked()
    expect(other.get_by_label('End one')).to_be_checked()
    # The stale actions were rejected. A fresh action uses the recovered revision.
    other.get_by_label('Checkpoint one').check()
    status(other, 'Прогресс сохранён')
    other.close()
    back(page)

    # Surface a real aborted IDB transaction and reconcile the control with the stored section.
    open_guide(page)
    page.evaluate('''() => {
      const put = IDBObjectStore.prototype.put;
      window.restorePut = () => { IDBObjectStore.prototype.put = put; };
      IDBObjectStore.prototype.put = function (value) {
        const request = put.call(this, value);
        if (this.name === 'guides') this.transaction.abort();
        return request;
      };
    }''')
    page.get_by_label('Раздел гайда').select_option('cast')
    status(page, 'Не удалось сохранить', error=True)
    expect(page.get_by_label('Раздел гайда')).to_have_value('route:r1')
    expect(page.get_by_role('heading', name='First route')).to_be_visible()
    page.evaluate('window.restorePut()')
    status(page, 'Не удалось сохранить', error=True)
    print('PASS P1-3/P1-4/P2-5: rapid same/different toggles, focus/details/scroll, back, reload, update, conflict and rollback')


def test_cold_restart(context, url):
    page = context.new_page()
    page.goto(url)
    expect(page.get_by_label('Раздел гайда')).to_have_value('route:r1')
    expect(page.get_by_role('button', name='Скрыть спойлеры')).to_be_visible()
    for label in ('Checkpoint one', 'Spoiler checkpoint', 'End one'):
        expect(page.get_by_label(label)).to_be_checked()
    select_section(page, 'collections')
    expect(page.get_by_label('Extra one')).to_be_checked()
    back(page)
    row = page.locator('.catalog .card').filter(has_text='Synthetic A')
    page.once('dialog', lambda dialog: dialog.accept('Renamed A'))
    row.get_by_role('button', name='Переименовать').click()
    status(page, 'Название сохранено')
    page.get_by_label('Поиск новеллы').fill('Synthetic A')
    row = page.locator('.catalog .card').filter(has_text='Renamed A')
    expect(row.get_by_text('Отметок: 4 / 4')).to_be_visible()
    page.once('dialog', lambda dialog: dialog.dismiss())
    row.get_by_role('button', name='Удалить').click()
    expect(row).to_be_visible()
    page.once('dialog', lambda dialog: dialog.accept())
    row.get_by_role('button', name='Удалить').click()
    status(page, 'Удалено')
    expect(row).to_have_count(0)
    page.get_by_label('Поиск новеллы').clear()
    assert len(read_metadata(page)) == 2
    print('PASS P2-5: persistent browser cold restart restores progress/session; recent, rename and confirmed deletion')


def test_migration(context, url):
    seed = context.new_page()
    seed.goto(url + '/tests/')
    legacy_fixture = fixture(title='Synthetic migration')
    bytes_in = html(legacy_fixture).encode()
    records = seed.evaluate('''async raw => {
      const { parseGuide } = await import('../schema.js');
      const { DB_NAME } = await import('../library-store.js');
      const guide = parseGuide(raw);
      guide.game.edition = ' PC ';
      const rawBytes = new TextEncoder().encode(raw).buffer;
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', rawBytes)),
        n => n.toString(16).padStart(2, '0')).join('');
      const legacy = {
        guide, rawBytes, hash, libraryId: 'v1-uuid', identity: JSON.stringify(['sample-a', ' PC ']),
        createdAt: 123, lastOpened: 456, title: 'Renamed in v1', revision: 7,
        sourceRef: {providerId: 'local', sourceId: 'original-reference'},
        progress: {'end:end1': true, 'extra:extra1': false, 'step:r1:cp2': true},
        session: {section: 'route:r1', show: true},
      };
      const alias = structuredClone(legacy);
      alias.libraryId = 'v1-alias';
      alias.title = 'Legacy alias';
      alias.identity = JSON.stringify(['sample-a', 'PC']);
      alias.guide.game.edition = 'PC';
      alias.session.section = 'removed-section';

      const request = indexedDB.open(DB_NAME, 1);
      await new Promise((resolve, reject) => {
        request.onupgradeneeded = () => {
          const store = request.result.createObjectStore('guides', {keyPath: 'libraryId'});
          store.createIndex('identity', 'identity', {unique: true});
          store.add(legacy);
          store.add(alias);
        };
        request.onsuccess = resolve;
        request.onerror = () => reject(request.error);
      });
      window.legacyConnection = request.result;
      return [legacy, alias].map(({rawBytes, guide, ...state}) => ({...state, guide}));
    }''', bytes_in.decode())

    page = context.new_page()
    page.add_init_script('''(() => {
      window.closedConnections = 0;
      const close = IDBDatabase.prototype.close;
      IDBDatabase.prototype.close = function () {
        window.closedConnections++;
        return close.call(this);
      };
    })()''')
    page.goto(url + '/index.html')
    status(page, 'Обновление хранилища заблокировано', error=True)
    seed.evaluate('window.legacyConnection.close()')
    page.wait_for_function('() => window.closedConnections === 1')
    page.get_by_role('button', name='Повторить', exact=True).click()
    catalog(page)

    after = page.evaluate('''async () => {
      const { DB_NAME } = await import('./library-store.js');
      const request = indexedDB.open(DB_NAME);
      const db = await new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = db.transaction(['guides', 'guide_payloads']);
      const guides = tx.objectStore('guides').getAll();
      const payloads = tx.objectStore('guide_payloads').getAll();
      await new Promise(resolve => { tx.oncomplete = resolve; });
      db.close();
      return {version: db.version, guides: guides.result, payloads: payloads.result.map(
        ({rawBytes, ...value}) => ({...value, rawBytes: Array.from(new Uint8Array(rawBytes))}))};
    }''')
    assert after['version'] == 3
    for original in records:
        legacy_id = original['libraryId']
        payload = next(value for value in after['payloads'] if value['libraryId'] == legacy_id)
        stored = next(value for value in after['guides'] if value['libraryId'] == legacy_id)
        assert payload['guide'] == original['guide'] and bytes(payload['rawBytes']) == bytes_in
        assert 'rawBytes' not in stored and 'guide' not in stored
        assert {key: stored[key] for key in original if key != 'guide'} == {
            key: value for key, value in original.items() if key != 'guide'
        }
    upload(page, legacy_fixture)
    status(page, 'Несколько старых записей совпадают', error=True)
    open_guide(page, 'Renamed in v1')
    expect(page.get_by_label('Spoiler checkpoint')).to_be_checked()
    expect(page.get_by_label('End one')).to_be_checked()
    back(page)
    open_guide(page, 'Legacy alias')
    expect(page.get_by_label('Раздел гайда')).to_have_value('overview')
    print('PASS P1-5/P3-1: blocked v1 → v2 → v3 migration, connection cleanup, preserved payloads/state/aliases, section fallback')


def test_store(page):
    result = page.evaluate('''async ([raw, rawUpdate, rawOther]) => {
      const { DB_NAME, LibraryStore } = await import('./library-store.js');
      const { LocalGuideProvider } = await import('./guide-provider.js');
      const provider = new LocalGuideProvider();
      const [incoming, update, second] = await Promise.all([raw, rawUpdate, rawOther].map(
        text => provider.read(new File([text], 'synthetic.html'))));
      const store = new LibraryStore();
      const [old] = await store.list();
      const mutate = async (method, operation, repeat = false) => {
        const original = IDBObjectStore.prototype[method];
        IDBObjectStore.prototype[method] = function (...args) {
          const result = original.apply(this, args);
          if (this.name === 'guide_payloads') {
            if (repeat) original.apply(this, args);
            else this.transaction.abort();
          }
          return result;
        };
        try { await operation(); return false; }
        catch { return true; }
        finally { IDBObjectStore.prototype[method] = original; }
      };
      const added = await mutate('add', () => store.add(second), true);
      const changed = await mutate('put', () => store.update(old.libraryId, old.revision, update));
      const removed = await mutate('delete', () => store.delete(old.libraryId, old.revision));
      const [preserved] = await store.list();
      const fromPayload = await store.open(old.libraryId, {touch: false});
      const addRace = await Promise.allSettled([store.add(second), store.add(second)]);

      const transactions = [];
      const nativeTx = IDBDatabase.prototype.transaction;
      let connection;
      IDBDatabase.prototype.transaction = function (names, mode) {
        connection = this;
        transactions.push([].concat(names));
        return nativeTx.call(this, names, mode);
      };
      try {
        await store.list();
        await store.saveProgress(old.libraryId, old.revision, 'end:end1', true);
        await store.saveSession(old.libraryId, old.revision + 1, {section: 'cast', show: true});
        const fastPaths = transactions.slice();
        connection.close(); // Real synchronous IDB close without an onclose event.
        const reopened = (await store.list()).length === 2;
        store.close();
        const explicitClose = (await store.list()).length === 2;
        const upgraded = indexedDB.open(DB_NAME, 4);
        await new Promise((resolve, reject) => {
          upgraded.onblocked = () => reject(new Error('versionchange did not release open connections'));
          upgraded.onsuccess = resolve;
          upgraded.onerror = () => reject(upgraded.error);
        });
        upgraded.result.close();
        let newerVersion;
        try { await store.list(); }
        catch (error) { newerVersion = error.name; }
        return {
          added, changed, removed, fastPaths, reopened, explicitClose, newerVersion,
          firstHash: incoming.hash, storedHash: preserved.hash,
          payload: fromPayload.guide.routes[0].chapters[0].title,
          race: addRace.map(result => result.status).sort(),
        };
      } finally {
        IDBDatabase.prototype.transaction = nativeTx;
        store.close();
      }
    }''', [
        html(fixture()),
        html(fixture(title='Synthetic update')),
        html(fixture('sample-b', 'Synthetic B')),
    ])
    assert result['added'] and result['changed'] and result['removed'], result
    assert result['firstHash'] == result['storedHash']
    assert result['payload'] == 'First chapter'
    assert result['race'] == ['fulfilled', 'rejected']
    assert result['fastPaths'] == [['guides'], ['guides'], ['guides']]
    assert result['reopened'] and result['explicitClose']
    assert result['newerVersion'] == 'VersionError'
    print('PASS P1-5/P2-2: atomic rollback, import race, state-only transactions, re-open and real versionchange')


def main():
    sink_hits = []

    class Sink(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            sink_hits.append(self.path)
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain')
            self.end_headers()
            self.wfile.write(b'synthetic network sink')

        do_POST = do_GET

        def log_message(self, *_):
            pass

    # An empty variable leaves the Playwright-bundled browser as the default.
    path = os.environ.get('CHROMIUM_PATH')
    launch = {'executable_path': path} if path else {}
    viewport = {'width': 390, 'height': 844}
    errors = []

    def watch(context):
        context.set_default_timeout(5000)
        context.on('page', lambda page: page.on('pageerror', lambda error: errors.append(str(error))))

    handler = functools.partial(QuietHandler, directory=str(ROOT))
    with serve(handler) as app, serve(Sink) as sink, sync_playwright() as playwright, tempfile.TemporaryDirectory() as profile:
        url = app + '/index.html'
        context = playwright.chromium.launch_persistent_context(profile, viewport=viewport, service_workers='block', **launch)
        watch(context)
        try:
            page = app_page(context, url)
            print('Chromium', page.evaluate('navigator.userAgent'), 'on', app, flush=True)
            test_chapter_layout(context, url)
            test_schema(page)
            test_render_and_network(context, page, app, sink, sink_hits)
            test_persistence(context, page, url)
        finally:
            context.close()
        context = playwright.chromium.launch_persistent_context(profile, viewport=viewport, service_workers='block', **launch)
        watch(context)
        try:
            test_cold_restart(context, url)
        finally:
            context.close()

        browser = playwright.chromium.launch(**launch)
        try:
            migration_context = browser.new_context(viewport=viewport, service_workers='block')
            watch(migration_context)
            test_migration(migration_context, app)
            migration_context.close()
            store_context = browser.new_context(viewport=viewport, service_workers='block')
            watch(store_context)
            page = app_page(store_context, url)
            upload(page, fixture())
            status(page, 'Synthetic A: добавлен')
            test_store(page)
            store_context.close()
        finally:
            browser.close()
    assert errors == [], errors


if __name__ == '__main__':
    main()
