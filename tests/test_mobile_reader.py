"""Synthetic mobile reader, old projection and portable progress."""
import functools
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_m4a import Sink, data_panel, select_json
from test_data_only import (html, ROOT, QuietHandler, app_page, fixture, open_guide, read_metadata,
                            select_section, serve, status, upload)


def sample():
    data = fixture(title='Северный маяк')
    data['game'].update(originalTitle='北の灯台', subtitle='Путеводитель по острову',
                        genres=['Приключения', 'Детектив'], hours='8–12 часов', lastVerified='12.04.2026',
                        release='2024', notice='Сверьте версию игры перед началом.',
                        orderNote='Сначала исследуйте пристань, затем поднимитесь к маяку.')
    data['sources'][0].update(title='Атлас острова · маршрут у моря', status='official',
                              use='Выборы и условия открытия', language='RU')
    data['routes'][0].update(name='Длинный маршрут ' + 'СевероЗападный' * 8,
                             chapters=[dict(id='long', title='海岸' * 50,
                                            steps=[dict(text='путешествие' * 15)] * 112)])
    route = data['routes'][1]
    route.update(name='Смотритель маяка', originalName='灯台守', order=1, tag='Основной маршрут',
                 color='#b6a4f0', unlock='Доступен с начала игры', intro='Найдите ключ до заката.')
    route['endings'][0].update(name='Свет над бухтой', kind='True', requirements='Соберите все письма.',
                               spoiler=True, summary='Корабль возвращается в порт.')
    route['chapters'][0].update(title='Морская тропа · 海沿いの道', summary='Первая развилка у пристани.',
                                steps=[
        dict(type='save', label='SAVE 01', text='Сохранитесь перед выбором пути.'),
        dict(type='choice', prompt='Куда направиться?', answer='Подняться к маяку.', option=2,
             original='灯台へ向かう', verification=' Verified ', effect='Откроется тропа к башне.', sourceIds=['src1']),
        dict(type='warning', text='Возвращение в порт закроет эту ветку.'),
        dict(type='clue', label='Письмо', collectionId='letter'),
        dict(type='checkpoint', label='Ключ получен', id='cp1'),
        dict(type='save', label='LOAD 01', text='Вернитесь к развилке.'),
        dict(type='note', text='Вторая попытка открывает дополнительный диалог.'),
        dict(type='choice', prompt='Кому передать ключ?', answer='Смотрителю', spoiler=True, verification='demo'),
    ])
    data['collections'][0].update(name='Огни гавани', description='Иллюстрация на рассвете.')
    data['collections'].append(dict(id='letter', kind=' document ', name='Письмо капитана',
                                    requirement='Откройте ящик до заката.', spoiler=True))
    data.update(savePlan=[dict(id='slot', name='SAVE 01', priority='Основной слот', position='На пристани',
                               purpose='Доступ к обеим тропам', sourceIds=['src1'])],
                runPlan=[dict(id='run1', name='Первый рейс', path='Башня → гавань', load='LOAD 01', endId='end1', extraId='letter'),
                         dict(id='run2', name='Второй рейс', path='К причалу', extraId='letter')],
                caseFiles=[dict(id='public', title='Морской ветер', status='confirmed'),
                           dict(id='topic', title='Сигнал в тумане', moment='Вечер', detail='Шифровка',
                                impact='Диалог с капитаном', spoiler=True, original='霧' * 120)],
                calendar=[dict(id='day1', when='Вечер', action='Откройте ворота', routeId='r1')],
                cast=[dict(id='actor', character='Капитан', actor='Пример озвучивания', native='船長',
                           scope='Озвучивание игры', roles=[dict(character='Штурман', anime='Морские истории')])],
                glossary=[dict(term='Фарватер', definition='Безопасный путь между мелями.')])
    return data


def downgrade(page):
    # Simulate the cached projection and metadata from before optional arrays were supported.
    page.evaluate("""async () => {
      const { DB_NAME } = await import('./library-store.js');
      const db = await new Promise(resolve => {
        const request = indexedDB.open(DB_NAME);
        request.onsuccess = () => resolve(request.result);
      });
      const tx = db.transaction(['guides', 'guide_payloads'], 'readwrite');
      for (const name of ['guides', 'guide_payloads']) {
        const store = tx.objectStore(name);
        const request = store.getAll();
        request.onsuccess = () => {
          const row = request.result[0];
          if (row.guide) {
            for (const key of ['savePlan', 'caseFiles', 'runPlan']) delete row.guide[key];
          } else {
            row.progressKeys = row.progressKeys.filter(key => !key.startsWith('run:'));
            row.progress = {'step:r1:cp1': true, 'extra:extra1': false, 'end:end1': true};
          }
          store.put(row);
        };
      }
      await new Promise(resolve => tx.oncomplete = resolve);
      db.close();
    }""")


def check_layout(page):
    # Exercise the installed CSS cascade in headless Chromium without installing the app.
    page.set_viewport_size(dict(width=320, height=800))
    session = page.context.new_cdp_session(page)
    session.send('Emulation.setSafeAreaInsetsOverride', {'insets': {'top': 34}})
    page.evaluate("""() => {
      const rule = [...document.styleSheets[0].cssRules].find(r => r.conditionText === '(display-mode: standalone)');
      window.savedMedia = rule.media.mediaText;
      window.installedRule = rule;
      rule.media.mediaText = 'all';
    }""")
    expect(page.locator('header')).to_have_css('padding-top', '34px')
    expect(page.locator('.section-controls')).to_have_css('top', '34px')
    page.evaluate('() => { window.installedRule.media.mediaText = window.savedMedia; }')
    session.send('Emulation.setSafeAreaInsetsOverride', {'insets': {}})
    session.detach()
    page.set_viewport_size(dict(width=800, height=360))
    expect(page.locator('.section-controls')).to_have_css('position', 'static')


def legacy_from_catalog(browser, app):
    context = browser.new_context(service_workers='block')
    page = app_page(context, app)
    upload(page, sample())
    status(page, 'добавлен')
    downgrade(page)
    old = read_metadata(page)[0]
    panel = data_panel(page)
    panel.get_by_label('Целевой гайд').select_option(old['libraryId'])
    select_json(panel.get_by_label('Файл старых отметок'), {
        'schema': 'vn-guide-progress/v1', 'guideId': 'sample-a', 'edition': 'PC',
        'checked': {'run:run2': True, 'run:missing': True}})
    expect(panel).to_contain_text('Найдено ключей: 1. Неизвестных: 1. Будет добавлено: 1.')
    assert read_metadata(page)[0] == old
    panel.get_by_role('button', name='Добавить отметки').click()
    expect(panel).to_contain_text('Добавлено отметок: 1.')
    updated = read_metadata(page)[0]
    assert updated['progress'] == {**old['progress'], 'run:run2': True}
    assert updated['lastOpened'] == old['lastOpened'] and updated['session'] == old['session']
    assert updated['revision'] == old['revision'] + 1
    context.close()


def cold_and_restore(browser, app):
    context = browser.new_context(service_workers='block')
    page = app_page(context, app)
    other = app_page(context, app)
    data = sample()
    data['savePlan'][0]['spoiler'] = True
    data['runPlan'][0]['spoiler'] = True
    with serve(Sink) as sink:
        Sink.hits.clear()
        hostile = f'<script>window.injected=true</script><img src="{sink}/image"><iframe src="{sink}/frame"></iframe>'
        upload(page, html(data, hostile).encode())
        status(page, 'добавлен')
        downgrade(page)
        before = read_metadata(page)[0]
        other.evaluate("""async id => {
          const { LibraryStore } = await import('./library-store.js');
          const { buildBackup, readBackup } = await import('./backup.js');
          const store = window.store = new LibraryStore();
          const record = await store.metadata(id);
          const session = { section: 'route:r1', show: false };
          await store.saveSession(id, record.revision, session);
          const snap = await store.backupSnapshot(128, 20000000);
          snap.meta.push({ key: 'active', libraryId: id });
          snap.meta.push({ key: 'position:' + id, hash: record.hash, ...session,
            offset: 75, details: ['guide-ending:end1'] });
          const db = await new Promise(resolve => {
            const req = indexedDB.open('vn-guide-library-v1');
            req.onsuccess = () => resolve(req.result);
          });
          const tx = db.transaction('app_meta', 'readwrite');
          for (const row of snap.meta) tx.objectStore('app_meta').put(row);
          await new Promise(resolve => tx.oncomplete = resolve);
          db.close();
          const current = await store.backupSnapshot(128, 20000000);
          window.guard = current.guard;
          window.archive = await readBackup(await buildBackup(current));
        }""", before['libraryId'])
        old = read_metadata(other)[0]
        page.reload()
        expect(page.get_by_label('Раздел гайда')).to_have_value('route:r1')
        expect(page.locator('[id="guide-ending:end1"] details')).to_have_attribute('open', '')
        page.wait_for_function('Math.abs(document.querySelector(".reader").getBoundingClientRect().top + 75) < 3')
        current = read_metadata(other)[0]
        assert current['revision'] == old['revision'] + 1
        assert current['progress'] == old['progress'] and current['hash'] == old['hash']
        assert other.evaluate("""async old => {
          const { LibraryChangedError, StaleRevisionError } = await import('./library-store.js');
          const stale = await window.store.mergeProgress(old.libraryId, old.revision, ['run:run1'])
            .then(() => false, e => e instanceof StaleRevisionError);
          const conflict = await window.store.restoreLibrary(window.archive, window.guard)
            .then(() => false, e => e instanceof LibraryChangedError);
          return stale && conflict;
        }""", old)
        page.reload()
        expect(page.get_by_label('Раздел гайда')).to_have_value('route:r1')
        assert read_metadata(other)[0]['revision'] == current['revision']
        assert not page.evaluate('Boolean(window.injected)')
        assert not Sink.hits
        page.close()
        for section, details in [('saves', ['guide-save:slot', 'guide-run:run1']),
                                 ('cases', ['guide-topic:topic']), ('evidence', ['collection-letter'])]:
            result = other.evaluate("""async ([section, details]) => {
              const { buildBackup, readBackup } = await import('./backup.js');
              const store = window.store;
              const {record, owner} = await store.resume();
              const session = { section, show: false };
              await store.saveSession(record.libraryId, record.revision, session);
              await store.savePosition(record.libraryId, owner, { ...session, hash: record.hash, offset: 37, details });
              const snapshot = await store.backupSnapshot(128, 20000000);
              await store.restoreLibrary(await readBackup(await buildBackup(snapshot)), snapshot.guard);
              const restored = await store.resume();
              return [restored.record.session.section, restored.position.details,
                restored.position.offset, restored.record.progress];
            }""", [section, details])
            assert result == [section, details, 37, old['progress']]
        assert not Sink.hits
    context.close()
    print('PASS reader review: old catalog, cold resume, stale tab, hostile bytes and restored details')


def run(page):
    upload(page, sample())
    status(page, 'добавлен')
    downgrade(page)
    before = read_metadata(page)[0]
    open_guide(page, 'Северный маяк')
    after = read_metadata(page)[0]
    assert before['progress'] == after['progress']
    assert after['progressKeys'] == before['progressKeys'] + ['run:run1', 'run:run2']
    assert before['libraryId'] == after['libraryId']
    assert page.evaluate("""async record => {
      const { previewLegacyProgress } = await import('./legacy-progress.js');
      const { projectGuide } = await import('./schema.js');
      const preview = exportedAt => previewLegacyProgress(new Blob([JSON.stringify({
        schema: 'vn-guide-progress/v1', guideId: 'sample-a', edition: 'PC', exportedAt,
        checked: {'run:run2': true, 'run:missing': true}
      })]), record);
      const result = await preview('2026-03-04T10:00:00.000Z');
      const invalid = await preview('<img>').then(() => false, () => true);
      const guide = projectGuide({schemaVersion: 1, game: {id: 'demo', title: 'Demo'},
        routes: [{id: 'r', name: 'R', chapters: [], endings: [], color: 'url(https://example.invalid)'}],
        runPlan: [{id: 'same'}, {id: 'same'}], caseFiles: [{id: 'case', spoiler: 'false'}],
        savePlan: [{id: 's', sourceIds: ['bad:id']}]});
      return invalid && result.unknown === 1 && result.additions.join() === 'run:run2'
        && !guide.routes[0].color && guide.skipped.length === 3 && !guide.runPlan.length;
    }""", after)
    check_layout(page)
    output = os.getenv('READER_SCREENSHOTS')
    for width in (320, 360, 390, 430):
        page.set_viewport_size(dict(width=width, height=800))
        for section in ('route:r1', 'route:r2', 'collections', 'evidence', 'calendar', 'cast',
                        'sources', 'saves', 'cases', 'overview'):
            select_section(page, section)
            expect(page.locator('.reader')).not_to_contain_text('verified')
            if section == 'saves':
                buttons = page.locator('[id="guide-run:run1"] .reader-actions button')
                expect(buttons).to_have_count(2)
                first, second = [node.bounding_box() for node in buttons.all()]
                assert min(first['height'], second['height']) >= 44
                assert (second['x'] >= first['x'] + first['width'] + 7 or
                        second['y'] >= first['y'] + first['height'] + 7)
            if section == 'sources':
                expect(page.locator('.reader')).to_contain_text('Выборы без подтверждения: 1')
            if section == 'route:r2':
                assert page.locator('.step-number').last.inner_text() == '112'
            if section == 'route:r1':
                expect(page.locator('.badge.verified')).to_have_text('Проверен')
                expect(page.locator('.meter')).to_contain_text('Концовки')
                assert page.locator('.clue').evaluate("""node =>
                    node.querySelector('button').getBoundingClientRect().top >
                    node.querySelector('strong').getBoundingClientRect().bottom""")
                expect(page.get_by_label('Ключ получен')).to_be_checked()
                assert page.locator('.meter progress').evaluate('bar => bar.value') == 1
            if output:
                page.locator('.reader').evaluate('node => scrollTo(0, node.offsetTop - document.querySelector(".section-controls").offsetHeight)')
                page.screenshot(path=str(Path(output) / f"{width}-{section.replace(':', '-')}.png"))
                if section == 'route:r1':
                    page.locator('.chapter').evaluate('node => node.scrollIntoView()')
                    page.screenshot(path=str(Path(output) / f'{width}-chapter.png'))
            for summary in page.locator('.reader summary').all():
                assert summary.inner_text() == 'Показать спойлер'
                summary.click()
                assert summary.inner_text() == 'Скрыть спойлер'
            if output and section == 'route:r1':
                page.locator('.task').last.evaluate('node => node.scrollIntoView()')
                page.screenshot(path=str(Path(output) / f'{width}-endings.png'))
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (width, section)
    page.locator('.route-card').first.click()
    expect(page.locator('.chapter')).to_be_visible()
    page.get_by_role('button', name='К коллекции: Письмо капитана').click()
    expect(page.locator('#collection-letter')).to_be_focused()
    select_section(page, 'saves')
    page.get_by_label('Первый рейс').check()
    status(page, 'Прогресс сохранён')
    expect(page.locator('.meter')).to_contain_text('50%')
    page.get_by_role('button', name='К концовке').click()
    expect(page.locator('[id="guide-ending:end1"]')).to_be_focused()
    page.locator('.guide-search summary').click()
    search = page.get_by_label('Поиск внутри гайда')
    search.fill('подтверждено')
    page.locator('.search-results button').filter(has_text='Морской ветер').click()
    expect(page.locator('[id="guide-topic:public"]')).to_be_focused()
    page.locator('.guide-search summary').click()
    search.fill('шифровка')
    expect(page.locator('.search-results button')).to_have_count(0)
    search.fill('гавань')
    page.locator('.search-results button').filter(has_text='Первый рейс').click()
    expect(page.locator('[id="guide-run:run1"]')).to_be_focused()
    restored = page.evaluate("""async () => {
      const { LibraryStore } = await import('./library-store.js');
      const { buildBackup, readBackup, BACKUP_LIMITS } = await import('./backup.js');
      const store = new LibraryStore();
      const blob = await buildBackup(await store.backupSnapshot(BACKUP_LIMITS.guides, BACKUP_LIMITS.raw));
      store.close();
      return (await readBackup(blob)).entries[0].record.progress;
    }""")
    assert restored == {**before['progress'], 'run:run1': True}
    print('PASS mobile reader: four widths, ten views, navigation, old projection and backup')


if __name__ == '__main__':
    with serve(functools.partial(QuietHandler, directory=str(ROOT))) as app, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        legacy_from_catalog(browser, app)
        cold_and_restore(browser, app)
        context = browser.new_context(is_mobile=True, has_touch=True)
        page = app_page(context, app)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        run(page)
        assert not errors, errors
        browser.close()
