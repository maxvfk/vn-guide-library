"""Synthetic M1 probe. No external network or private guide data.
Run: python -m pip install playwright; python tests/m1_probe.py
CHROMIUM_PATH defaults to /usr/bin/chromium; override for another installation.
"""
import os
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'), args=['--no-sandbox'])
    page = browser.new_page()
    page.set_content('<html><title>Synthetic host</title><body></body></html>')
    page.evaluate('''() => {
      window.messages=[];
      window.addEventListener('message', e=>{if(e.source===document.querySelector('iframe')?.contentWindow) messages.push(e.data)});
      const f=document.createElement('iframe'); f.sandbox='allow-scripts';
      f.srcdoc=`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
      <script>
      let result={};for(const [k,fn] of Object.entries({nativeStorage:()=>localStorage.length,parentDOM:()=>parent.document.title})){try{fn();result[k]='accessible'}catch(e){result[k]=e.name}}
      try{const data=new Map([['progress','old']]);Object.defineProperty(window,'localStorage',{configurable:true,value:{getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)}});result.shimRead=localStorage.getItem('progress');localStorage.setItem('progress','new');result.shimWrite=localStorage.getItem('progress')}catch(e){result.shimError=String(e)}
      parent.postMessage(result,'*');
      </script><button id="nav" onclick="location.href='about:blank#synthetic-navigation'">Navigate</button>`;
      document.body.append(f);
    }''')
    page.wait_for_function('messages.length>0',timeout=3000)
    observed=page.evaluate('messages[0]')
    print('Chromium:',browser.version,'host origin:',page.evaluate('location.origin'))
    print(observed)
    assert observed == {'nativeStorage':'SecurityError','parentDOM':'SecurityError','shimRead':'old','shimWrite':'new'}
    page.frame_locator('iframe').locator('#nav').click()
    page.wait_for_timeout(300)
    urls=[f.url for f in page.frames]
    print('Frame URLs:',urls)
    assert 'about:blank#synthetic-navigation' in urls
    fn='''raw=>{const t=document.createElement('template');t.innerHTML=raw;const nodes=t.content.querySelectorAll('script#initial-guide[type="application/json"]');if(nodes.length!==1)throw Error('missing or duplicate payload');const g=JSON.parse(nodes[0].textContent);return {valid:typeof g.game?.id==='string'&&typeof g.game?.title==='string'&&Array.isArray(g.routes),schemaVersion:g.schemaVersion,executed:!!window.syntheticExecuted}}'''
    result=page.evaluate(fn,'<script>window.syntheticExecuted=true</script><script id="initial-guide" type="application/json">{"game":{"id":"a","title":"A"},"schemaVersion":1,"routes":[]}</script>')
    print('Synthetic extraction:',result)
    assert result=={'valid':True,'schemaVersion':1,'executed':False}
    browser.close()
