"""M1/M2 prototype regression. Run: python tests/test_data_only.py --dom-only
Normal origin test: python tests/test_data_only.py (starts loopback HTTP server).
Set CHROMIUM_PATH to the installed Chromium path, or use Playwright's browser.
DOM-only mode deliberately uses an in-memory provider and mock secure-context crypto.
It does NOT test actual IndexedDB persistence or the production CSP.
"""
import argparse
import copy
import functools
import hashlib
import http.server
import json
import os
from pathlib import Path
import threading
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = (ROOT / 'app.js').read_text(encoding='utf-8')
CSS = (ROOT / 'styles.css').read_text(encoding='utf-8')

def fixture(game_id='sample-a', title='Synthetic A'):
    return {'schemaVersion': 1, 'game': {'id': game_id, 'title': title, 'edition': 'PC'},
            'routes': [{'id': 'r1', 'name': 'First route', 'chapters': [{'id': 'c1', 'title': 'First chapter', 'steps': [
                {'type': 'choice', 'prompt': 'Choice', 'answer': '<img src=x onerror=alert(1)>', 'spoiler': True},
                {'type': 'save', 'label': 'SAVE 1', 'text': 'Save now'},
                {'type': 'checkpoint', 'id': 'cp1', 'label': 'Checkpoint'}]}],
                'endings': [{'id': 'end1', 'name': 'End one'}]}],
            'collections': [{'id': 'extra1', 'name': 'Extra one', 'kind': 'CG'}],
            'sources': [{'id': 'src1', 'title': 'Untrusted URL', 'url': 'javascript:alert(1)'}]}

def html(data):
    payload = json.dumps(data, ensure_ascii=False).replace('<', '\\u003c')
    return ('<!doctype html><html><head><script src="https://invalid.example/script.js"></script>'
            '<link rel="stylesheet" href="https://invalid.example/a.css"><meta http-equiv="refresh" content="0;url=https://invalid.example/">'
            '</head><body><img src="https://invalid.example/img"><iframe src="https://invalid.example/frame"></iframe>'
            '<script>window.injected=true</script><script type="application/json" id="initial-guide">'+payload+'</script></body></html>')

def core_tests(page):
    requests=[]
    page.on('request',lambda request: requests.append(request.url) if 'invalid.example' in request.url else None)
    raw=html(fixture())
    observed=page.evaluate('''raw=>{const g=VNGuide.parseGuide(raw), root=document.createElement('div');document.body.append(root);
        VNGuide.renderGuide(root,{guide:g,progress:{}},'route:r1',true,{navigate:()=>{},check:()=>{}});
        const result={title:g.game.title,keys:[...VNGuide.keys(g)],injected:!!window.injected,images:root.querySelectorAll('img,script,iframe,link').length,literal:root.textContent.includes('<img src=x onerror=alert(1)>'),badURL:VNGuide.safeURL('javascript:alert(1)')};root.remove();return result;}''',raw)
    assert observed == {'title':'Synthetic A','keys':['end:end1','step:r1:cp1','extra:extra1'],'injected':False,'images':0,'literal':True,'badURL':None}, observed
    bad=copy.deepcopy(fixture());bad['routes'][0]['chapters'][0]['steps'].append({'type':'checkpoint','id':'cp1','label':'duplicate'})
    for value in [html(bad), '<html>unsupported</html>', html(fixture())+ '<script id="initial-guide" type="application/json">{}</script>', html(dict(fixture(),schemaVersion=2))]:
        assert page.evaluate('raw=>{try{VNGuide.parseGuide(raw);return false}catch{return true}}',value)
    assert page.evaluate('''raw=>{let guide=VNGuide.parseGuide(raw);let old={guide,identity:VNGuide.identity(guide),hash:'a',progress:{'end:end1':true},session:{section:'route:r1',show:false}};
        let data={guide,identity:old.identity,hash:'b'};let updated=VNGuide.applyUpdate(old,data);let changed=structuredClone(guide);changed.routes[0].endings=[];
        return updated.progress['end:end1']===true&&VNGuide.planUpdate(old,{...data,guide:changed}).kind==='incompatible'&&VNGuide.planUpdate(old,{...data,hash:'a'}).kind==='duplicate';}''',raw)
    page.wait_for_timeout(150)
    assert not requests, requests
    print('PASS: inert extraction, strict schema/duplicate IDs, literal rendering, URL filtering, stable update keys, no observed external requests')

def install_memory(page):
    page.set_content('<html><body><main id="test"></main></body></html>')
    page.add_style_tag(content=CSS)
    page.evaluate(JS)
    page.expose_function('digestHex',lambda data:hashlib.sha256(bytes(data)).hexdigest())
    page.evaluate('''async()=>{let n=0;Object.defineProperty(crypto,'subtle',{value:{digest:async(_,buffer)=>Uint8Array.from((await digestHex(Array.from(new Uint8Array(buffer)))).match(/../g),s=>parseInt(s,16)).buffer}});Object.defineProperty(crypto,'randomUUID',{value:()=> 'synthetic-'+(++n)});
      const map=new Map();const provider={list:async()=>structuredClone([...map.values()]),get:async id=>structuredClone(map.get(id)),find:async identity=>structuredClone([...map.values()].find(x=>x.identity===identity)),add:async r=>{map.set(r.libraryId,structuredClone(r));return r},mutate:async(id,rev,fn)=>{let r=structuredClone(map.get(id));if(!r||r.revision!==rev)throw Error('revision');let next=fn(r);if(next===null){map.delete(id);return null}next.revision=r.revision+1;map.set(id,structuredClone(next));return next;}};
      window.testProvider=provider;await VNGuide.start(document.querySelector('#test'),provider); }''')

def upload(page, *data):
    files=[{'name':f'synthetic-{i}.html','mimeType':'text/html','buffer':html(d).encode()} for i,d in enumerate(data)]
    page.get_by_label('Импорт HTML').set_input_files(files)

def ui_tests(page, real=False):
    cancel_delete=[True]
    def respond(dialog):
        if dialog.type=='prompt': dialog.accept('Renamed A')
        elif 'Удалить гайд' in dialog.message and cancel_delete[0]: cancel_delete[0]=False;dialog.dismiss()
        else: dialog.accept()
    page.on('dialog',respond)
    page.get_by_role('heading',name='Библиотека').wait_for()
    a,b=fixture(),fixture('sample-b','Synthetic B');upload(page,a,b)
    page.get_by_text('Synthetic B: добавлен',exact=False).wait_for()
    upload(page,a);page.get_by_text('уже в библиотеке',exact=False).wait_for()
    assert page.get_by_role('heading',name='Synthetic A').count()==1
    page.get_by_label('Сортировка').select_option('title')
    assert page.locator('section.card h3').all_text_contents()==['Synthetic A','Synthetic B']
    page.get_by_label('Поиск новеллы').fill('Synthetic A')
    page.get_by_role('button',name='Открыть',exact=True).click()
    page.get_by_label('Раздел гайда').select_option('route:r1')
    page.get_by_label('End one').check()
    page.get_by_text('Прогресс сохранён',exact=True).wait_for()
    page.get_by_role('button',name='← Библиотека').click()
    if real: page.reload();page.get_by_role('heading',name='Библиотека').wait_for()
    page.get_by_label('Поиск новеллы').fill('Synthetic A');page.get_by_role('button',name='Открыть',exact=True).click()
    assert page.get_by_label('Раздел гайда').input_value()=='route:r1'
    assert page.get_by_label('End one').is_checked()
    page.get_by_role('button',name='← Библиотека').click()
    updated=copy.deepcopy(a);updated['routes'][0]['chapters'][0]['title']='Updated chapter';upload(page,updated)
    page.get_by_text('Synthetic A: обновлён',exact=False).wait_for()
    page.get_by_label('Поиск новеллы').fill('Synthetic A');page.get_by_role('button',name='Открыть',exact=True).click()
    assert page.get_by_label('End one').is_checked();page.get_by_role('heading',name='Updated chapter').wait_for()
    page.get_by_role('button',name='← Библиотека').click()
    bad=copy.deepcopy(updated);bad['routes'][0]['endings']=[];upload(page,bad)
    page.get_by_text('обновление отклонено',exact=False).wait_for()
    page.get_by_label('Поиск новеллы').fill('Synthetic B');page.get_by_role('button',name='Открыть',exact=True).click()
    page.get_by_label('Раздел гайда').select_option('route:r1');assert not page.get_by_label('End one').is_checked()
    page.get_by_role('button',name='← Библиотека').click()
    page.get_by_label('Поиск новеллы').fill('Synthetic A');page.get_by_role('button',name='Переименовать').click();page.get_by_role('heading',name='Renamed A').wait_for()
    page.get_by_label('Поиск новеллы').fill('Renamed A');page.get_by_role('button',name='Удалить').click()
    assert page.get_by_role('heading',name='Renamed A').count()==1
    page.get_by_role('button',name='Удалить').click();page.get_by_text('Удалено',exact=True).wait_for()
    assert page.get_by_role('heading',name='Renamed A').count()==0
    page.get_by_role('heading',name='Synthetic B').wait_for()
    print('PASS: import A/B, duplicate, sort/search, progress, section, reopen, update, incompatible update rejection, isolation, rename, delete confirmation'+(' and reload' if real else ' (memory provider only)'))

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--dom-only',action='store_true');args=parser.parse_args()
    server=None
    if not args.dom_only:
        handler=functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(ROOT));server=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler);threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        with sync_playwright() as p:
            path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium');kwargs={'executable_path':path} if Path(path).exists() else {}
            browser=p.chromium.launch(**kwargs);page=browser.new_page(viewport={'width':390,'height':844});page.set_default_timeout(5000)
            if args.dom_only: install_memory(page)
            else: page.goto(f'http://127.0.0.1:{server.server_port}/index.html')
            core_tests(page);ui_tests(page,not args.dom_only)
            if not args.dom_only:
                conflict=page.evaluate('''async()=>{const db=await VNGuide.openDb(),p=new VNGuide.LocalGuideProvider(db);const [r]=await p.list();await p.mutate(r.libraryId,r.revision,x=>({...x,title:x.title}));try{await p.mutate(r.libraryId,r.revision,x=>({...x,title:'stale'}));return false}catch{return true}finally{db.close()}}''')
                assert conflict
                print('PASS: real IndexedDB stale revision rejected')
            browser.close()
    finally:
        if server: server.shutdown()
