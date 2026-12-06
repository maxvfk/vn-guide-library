(() => {
'use strict';
const MAX_BYTES = 2 * 1024 * 1024;
const own = (o,k) => Object.hasOwn(o,k);
const fail = message => { throw new Error(message); };
const obj = (v, name) => v && typeof v === 'object' && !Array.isArray(v) ? v : fail(name+' must be an object');
function str(v,name,required=false,max=20000) {
  if(v===undefined && !required) return '';
  if(typeof v!=='string' || v.length>max || (required&&!v.trim())) fail('Invalid '+name);
  return v;
}
function id(v,name) {const s=str(v,name,true,160);if(!/^[A-Za-z0-9_.-]+$/.test(s))fail('Invalid ID: '+name);return s;}
function array(v,name,required=false,limit=2000) {
  if(v===undefined&&!required)return [];
  if(!Array.isArray(v)||v.length>limit)fail('Invalid array: '+name);
  return v;
}
function fields(v,keys) {obj(v,'record');return Object.fromEntries(keys.map(k=>[k,str(v[k],k)]));}
function bool(v,name) {if(v===undefined)return false;if(typeof v!=='boolean')fail('Invalid '+name);return v;}
function ids(v,name){return array(v,name,false,100).map(s=>id(s,name));}
function unique(items,key,name){const seen=new Set();for(const x of items){const k=key(x);if(seen.has(k))fail('Duplicate '+name+': '+k);seen.add(k);}return items;}
function sourceIds(v){return ids(v.sourceIds,'sourceIds');}
function projectGuide(input) {
  const d=obj(input,'guide');if(d.schemaVersion!==1)fail('Unsupported schemaVersion (expected 1)');
  const g=obj(d.game,'game');
  const game={...fields(g,['originalTitle','subtitle','edition','rating','hours','intro','notice','orderNote','release','lastVerified']),id:id(g.id,'game.id'),title:str(g.title,'game.title',true,500),platforms:array(g.platforms,'platforms',false,100).map(s=>str(s,'platform')),genres:array(g.genres,'genres',false,100).map(s=>str(s,'genre')),isDemo:bool(g.isDemo,'isDemo')};
  const routes=unique(array(d.routes,'routes',true,200).map(r=>{
    obj(r,'route');const route={...fields(r,['originalName','tag','unlock','intro']),id:id(r.id,'route.id'),name:str(r.name,'route.name',true,500),order:Number.isFinite(r.order)?r.order:0,sourceIds:sourceIds(r)};
    route.chapters=unique(array(r.chapters,'chapters',true,500).map(ch=>{
      obj(ch,'chapter');return {...fields(ch,['summary']),id:id(ch.id,'chapter.id'),title:str(ch.title,'chapter.title',true,500),steps:array(ch.steps,'steps',true).map(s=>{
        obj(s,'step');const type=s.type||'note';if(!['note','save','warning','clue','checkpoint','choice'].includes(type))fail('Unsupported step type');
        return {...fields(s,['label','text','prompt','answer','original','effect','verification','collectionId']),type,id:type==='checkpoint'?id(s.id,'checkpoint.id'):(s.id===undefined?'':id(s.id,'step.id')),option:typeof s.option==='number'&&Number.isFinite(s.option)?String(s.option):str(s.option,'option'),spoiler:bool(s.spoiler,'spoiler'),sourceIds:sourceIds(s)};
      })};
    }),x=>x.id,'chapter ID');
    route.endings=array(r.endings,'endings',true).map(e=>({...fields(e,['kind','requirements','summary']),id:id(e.id,'ending.id'),name:str(e.name,'ending.name',true,500),spoiler:bool(e.spoiler,'spoiler'),sourceIds:sourceIds(e)}));return route;
  }),x=>x.id,'route ID').sort((a,b)=>a.order-b.order);
  unique(routes.flatMap(r=>r.endings),x=>x.id,'ending ID');
  for(const r of routes)unique(r.chapters.flatMap(ch=>ch.steps.filter(s=>s.type==='checkpoint')),s=>s.id,'checkpoint ID within route');
  const collections=unique(array(d.collections,'collections').map(x=>({...fields(x,['kind','routeId','requirement','description']),id:id(x.id,'collection.id'),name:str(x.name,'collection.name',true,500),spoiler:bool(x.spoiler,'spoiler'),sourceIds:sourceIds(x)})),x=>x.id,'collection ID');
  const calendar=array(d.calendar,'calendar').map(x=>({...fields(x,['when','routeId','action','requirement']),id:id(x.id,'calendar.id'),spoiler:bool(x.spoiler,'spoiler')}));
  const cast=array(d.cast,'cast').map(x=>({...fields(x,['character','actor','native','scope','routeId','notes']),id:id(x.id,'cast.id'),roles:array(x.roles,'roles').map(y=>fields(y,['character','anime'])),sourceIds:sourceIds(x)}));
  const sources=unique(array(d.sources,'sources').map(x=>({...fields(x,['title','url','language','date','use','status']),id:id(x.id,'source.id')})),x=>x.id,'source ID');
  const glossary=array(d.glossary,'glossary').map(x=>fields(x,['term','definition']));
  const count=routes.reduce((n,r)=>n+r.chapters.reduce((m,c)=>m+c.steps.length,0)+r.endings.length,0)+collections.length+calendar.length+cast.length+sources.length+glossary.length;
  if(count>10000)fail('Guide too large');
  return {schemaVersion:1,game,routes,collections,calendar,cast,sources,glossary};
}
function parseGuide(raw) {
  if(typeof raw!=='string'||new TextEncoder().encode(raw).length>MAX_BYTES)fail('HTML too large (max 2 MB)');
  // Inert template: never insert its content into the live DOM, including links, CSS or scripts.
  const template=document.createElement('template');template.innerHTML=raw;
  const candidates=template.content.querySelectorAll('script[id="initial-guide"]');
  if(candidates.length!==1 || candidates[0].getAttribute('type')!=='application/json')fail('Expected one initial-guide JSON payload');
  return projectGuide(JSON.parse(candidates[0].textContent));
}
const identity = g => JSON.stringify([g.game.id,g.game.edition]);
function keys(g) {
  return new Set([...g.routes.flatMap(r=>[...r.endings.map(e=>'end:'+e.id),...r.chapters.flatMap(ch=>ch.steps.filter(s=>s.type==='checkpoint').map(s=>'step:'+r.id+':'+s.id))]),...g.collections.map(x=>'extra:'+x.id)]);
}
const marked=(r,k)=>own(r.progress,k)&&r.progress[k]===true;
function el(tag,content,cls) {const n=document.createElement(tag);if(content!==undefined)n.textContent=content;if(cls)n.className=cls;return n;}
function append(parent,...children){for(const x of children)if(x)parent.append(x);return parent;}
function button(label,fn,cls){const b=el('button',label,cls);b.type='button';b.addEventListener('click',fn);return b;}
function paragraph(t,cls){return t?el('p',t,cls):null;}
function card(title,cls=''){const c=el('section',undefined,'card '+cls);if(title)c.append(el('h3',title));return c;}
function listText(xs){return xs.filter(Boolean).join(' · ');}
function conceal(parent,hide,show,nodes){if(!hide||show){append(parent,...nodes);return;}const d=el('details');d.append(el('summary','Показать спойлер'));append(d,...nodes);parent.append(d);}
function safeURL(raw){try{const u=new URL(raw);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:null;}catch{return null;}}
function sourceLink(s) {const u=safeURL(s.url);const n=el('div',undefined,'row');n.append(el('span',s.title||'Источник'));if(u)n.append(button('Открыть источник',()=>{if(confirm('Открыть внешний сайт?\n'+u))window.open(u,'_blank','noopener,noreferrer');}));return n;}
function references(g,sourceIds){const n=el('div');for(const i of sourceIds||[]){const s=g.sources.find(x=>x.id===i);if(s)n.append(sourceLink(s));}return n;}
function checkbox(record,key,label,callback){const l=el('label',undefined,'check'),i=el('input');i.type='checkbox';i.checked=marked(record,key);i.addEventListener('change',()=>callback(key,i.checked,i));return append(l,i,el('span',label));}
function sections(g){const s=[['overview','Обзор'],...g.routes.map(r=>['route:'+r.id,r.name]),['collections','Коллекции / 100%']];if(g.calendar.length)s.push(['calendar','SAVE / LOAD']);if(g.cast.length)s.push(['cast','Сэйю и роли']);if(g.sources.length||g.glossary.length)s.push(['sources','Источники и термины']);return s;}
function renderGuide(root,record,section,show,handlers){
  root.replaceChildren();const g=record.guide;
  if(section==='overview'){
    const c=card('','hero');append(c,el('h1',g.game.title),paragraph(g.game.originalTitle,'muted'),paragraph(g.game.subtitle),paragraph(g.game.edition,'muted'),paragraph(listText([...g.game.platforms,...g.game.genres,g.game.rating,g.game.hours]),'muted'),paragraph(g.game.intro),paragraph(g.game.notice,'muted'),paragraph(g.game.orderNote),paragraph(listText([g.game.release,g.game.lastVerified]),'muted'));
    const endings=g.routes.flatMap(r=>r.endings), done=endings.filter(e=>marked(record,'end:'+e.id)).length;append(c,el('p','Концовки: '+done+' / '+endings.length+' · Коллекции: '+g.collections.filter(x=>marked(record,'extra:'+x.id)).length+' / '+g.collections.length));root.append(c);
    for(const r of g.routes){const c=card(r.name);append(c,paragraph(r.tag,'muted'),paragraph(r.unlock),button('Открыть маршрут',()=>handlers.navigate('route:'+r.id),'primary'));root.append(c);}
  }else if(section.startsWith('route:')){
    const r=g.routes.find(x=>'route:'+x.id===section);if(!r)fail('Unknown route');append(root,el('h2',r.name),paragraph(r.originalName,'muted'),paragraph(r.tag,'muted'),paragraph(r.unlock),paragraph(r.intro));
    for(const ch of r.chapters){const c=card(ch.title);append(c,paragraph(ch.summary,'muted'));
      for(const s of ch.steps){const n=el('div',undefined,'card '+(s.type==='save'?'save':s.type==='warning'?'warning':''));if(s.type==='choice'){append(n,el('strong',s.prompt||'Выбор'),paragraph(listText([s.option?'Вариант '+s.option:'',s.verification]),'muted'));conceal(n,s.spoiler,show,[paragraph(s.answer,'choice'),paragraph(s.original,'muted'),paragraph(s.effect),references(g,s.sourceIds)]);}
        else if(s.type==='checkpoint'){conceal(n,s.spoiler,show,[checkbox(record,'step:'+r.id+':'+s.id,s.label||'Контрольная точка',handlers.check),paragraph(s.text)]);}
        else{conceal(n,s.spoiler,show,[s.label?el('strong',s.label):null,paragraph(s.text),references(g,s.sourceIds)]);}c.append(n);}root.append(c);}
    root.append(el('h2','Концовки'));for(const e of r.endings){const c=card('');append(c,checkbox(record,'end:'+e.id,e.name,handlers.check),paragraph(e.kind,'muted'));conceal(c,e.spoiler,show,[paragraph(e.requirements),paragraph(e.summary),references(g,e.sourceIds)]);root.append(c);}root.append(references(g,r.sourceIds));
  }else if(section==='collections'){
    root.append(el('h2','Коллекции / 100%'));for(const x of g.collections){const c=card('');append(c,paragraph(x.kind,'muted'),checkbox(record,'extra:'+x.id,x.name,handlers.check));conceal(c,x.spoiler,show,[paragraph(x.requirement),paragraph(x.description),references(g,x.sourceIds)]);root.append(c);}
  }else if(section==='calendar'){
    root.append(el('h2','SAVE / LOAD'));for(const x of g.calendar){const c=card(x.when);conceal(c,x.spoiler,show,[paragraph(x.action),paragraph(x.requirement)]);if(g.routes.some(r=>r.id===x.routeId))c.append(button('К маршруту',()=>handlers.navigate('route:'+x.routeId)));root.append(c);}
  }else if(section==='cast'){
    root.append(el('h2','Сэйю и роли'));for(const x of g.cast){const c=card(x.actor||'Сэйю');append(c,paragraph(x.character),paragraph(listText([x.native,x.scope]),'muted'),...x.roles.map(y=>paragraph(listText([y.character,y.anime]))),paragraph(x.notes),references(g,x.sourceIds));if(g.routes.some(r=>r.id===x.routeId))c.append(button('К маршруту',()=>handlers.navigate('route:'+x.routeId)));root.append(c);}
  }else if(section==='sources'){
    root.append(el('h2','Источники'));for(const x of g.sources){const c=card('');append(c,sourceLink(x),paragraph(x.use),paragraph(listText([x.language,x.date,x.status]),'muted'));root.append(c);}for(const x of g.glossary){const c=card(x.term);append(c,paragraph(x.definition));root.append(c);}
  }else fail('Unknown section');
}
function openDb(){return new Promise((resolve,reject)=>{const r=indexedDB.open('vn-guide-library-v1',1);r.onupgradeneeded=()=>{const store=r.result.createObjectStore('guides',{keyPath:'libraryId'});store.createIndex('identity','identity',{unique:true});};r.onerror=()=>reject(r.error);r.onblocked=()=>reject(new Error('Закройте другие вкладки библиотеки'));r.onsuccess=()=>{const db=r.result;db.onversionchange=()=>db.close();resolve(db);};});}
class LocalGuideProvider {
  constructor(db){this.db=db;}
  transaction(mode,work){return new Promise((resolve,reject)=>{const tx=this.db.transaction('guides',mode),s=tx.objectStore('guides');let result,problem;const abort=e=>{problem=e;tx.abort();};tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(problem||tx.error||new Error('Transaction aborted'));tx.onerror=()=>{};try{work(s,v=>{result=v;},abort);}catch(e){abort(e);}});}
  list(){return this.transaction('readonly',(s,set)=>{const q=s.getAll();q.onsuccess=()=>set(q.result);});}
  get(id){return this.transaction('readonly',(s,set)=>{const q=s.get(id);q.onsuccess=()=>set(q.result);});}
  find(identity){return this.transaction('readonly',(s,set)=>{const q=s.index('identity').get(identity);q.onsuccess=()=>set(q.result);});}
  add(record){return this.transaction('readwrite',(s,set)=>{s.add(record);set(record);});}
  mutate(id,revision,fn){return this.transaction('readwrite',(s,set,abort)=>{const q=s.get(id);q.onsuccess=()=>{try{const cur=q.result;if(!cur||cur.revision!==revision)fail('Запись изменена в другой вкладке. Откройте её заново.');const next=fn(cur);if(next===null){s.delete(id);set(null);}else{next.revision=cur.revision+1;s.put(next);set(next);}}catch(e){abort(e);}};});}
}
async function readFile(file){if(file.size>MAX_BYTES)fail('Файл больше 2 МБ');const bytes=await file.arrayBuffer();const raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);const guide=parseGuide(raw);const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');return {guide,rawBytes:bytes,hash,identity:identity(guide)};}
function makeRecord(data){return {...data,libraryId:crypto.randomUUID(),sourceRef:{providerId:'local',sourceId:data.identity},title:data.guide.game.title,revision:0,createdAt:Date.now(),lastOpened:0,progress:{},session:{section:'overview',show:false}};}
function planUpdate(old,data){if(old.identity!==data.identity)fail('Другая игра или редакция');if(old.hash===data.hash)return {kind:'duplicate'};const nextKeys=keys(data.guide),oldKeys=keys(old.guide),removed=[...oldKeys].filter(k=>!nextKeys.has(k));return {kind:removed.length?'incompatible':'update',removed,markedRemoved:removed.filter(k=>marked(old,k))};}
function applyUpdate(old,data){if(planUpdate(old,data).kind!=='update')fail('Несовместимое обновление');return {...old,...data,session:sections(data.guide).some(([s])=>s===old.session.section)?old.session:{section:'overview',show:old.session.show}};}
async function start(root,provider){
  let busy=false,active=null;
  const status=el('p','','status');status.setAttribute('role','status');const body=el('div');root.replaceChildren(status,body);
  const say=(t,error=false)=>{status.textContent=t;status.className='status'+(error?' error':'');};
  const task=async(fn)=>{if(busy)return;busy=true;try{await fn();}catch(e){say(e.message||String(e),true);}finally{busy=false;}};
  async function library(){active=null;const records=await provider.list();body.replaceChildren(el('h1','Библиотека'));const info=paragraph('Импортируйте HTML со встроенным initial-guide JSON v1. Скрипты и оформление исходника не исполняются.','muted');body.append(info);
    const file=el('input');file.type='file';file.accept='.html,.htm,text/html';file.multiple=true;file.setAttribute('aria-label','Импорт HTML');body.append(file);
    file.addEventListener('change',()=>task(async()=>{const messages=[];for(const f of Array.from(file.files||[])){try{const data=await readFile(f),old=await provider.find(data.identity);if(!old){await provider.add(makeRecord(data));messages.push(data.guide.game.title+': добавлен');continue;}const plan=planUpdate(old,data);if(plan.kind==='duplicate'){messages.push(old.title+': уже в библиотеке');continue;}if(plan.kind==='incompatible'){messages.push(old.title+': обновление отклонено — исчезли '+plan.removed.length+' ключей прогресса; исходная версия сохранена');continue;}if(confirm('Обновить «'+old.title+'»? Прежние отметки сохранятся; убедитесь, что смысл идентификаторов не изменился.')){await provider.mutate(old.libraryId,old.revision,r=>applyUpdate(r,data));messages.push(old.title+': обновлён');}else messages.push(old.title+': без изменений');}catch(e){messages.push(f.name+': '+e.message);}}await library();say(messages.join('\n'),false);}));
    const controls=el('div',undefined,'row'),search=el('input'),sort=el('select');search.type='search';search.placeholder='Поиск новеллы';search.setAttribute('aria-label','Поиск новеллы');for(const [v,t] of [['recent','Недавно открытые'],['title','По названию']]){const o=el('option',t);o.value=v;sort.append(o);}sort.setAttribute('aria-label','Сортировка');append(body,append(controls,search,sort));const list=el('div');body.append(list);
    function draw(){list.replaceChildren();const q=search.value.toLocaleLowerCase();const found=records.filter(r=>r.title.toLocaleLowerCase().includes(q)||r.guide.game.title.toLocaleLowerCase().includes(q)).sort((a,b)=>sort.value==='title'?a.title.localeCompare(b.title,'ru'):b.lastOpened-a.lastOpened||b.createdAt-a.createdAt);if(!found.length)list.append(el('p','Нет гайдов','empty'));for(const r of found){const c=card(r.title);append(c,paragraph(r.guide.game.edition,'muted'),paragraph('Отметок: '+[...keys(r.guide)].filter(k=>marked(r,k)).length));const row=el('div',undefined,'toolbar');append(row,button('Открыть',()=>task(()=>open(r.libraryId)),'primary'),button('Переименовать',()=>task(async()=>{const name=prompt('Название в библиотеке',r.title);if(name===null)return;const title=str(name.trim(),'title',true,500);await provider.mutate(r.libraryId,r.revision,x=>({...x,title}));await library();say('Название сохранено');})),button('Удалить',()=>task(async()=>{if(!confirm('Удалить гайд и его прогресс?'))return;await provider.mutate(r.libraryId,r.revision,()=>null);await library();say('Удалено');}),'danger'));c.append(row);list.append(c);}}
    search.addEventListener('input',draw);sort.addEventListener('change',draw);draw();
  }
  async function open(id){const r=await provider.get(id);if(!r)fail('Гайд не найден');active=await provider.mutate(id,r.revision,x=>({...x,lastOpened:Date.now()}));viewer();say('Состояние сохранено');}
  function viewer(){const r=active,g=r.guide;const all=sections(g);if(!all.some(([s])=>s===r.session.section))fail('Unknown saved section');body.replaceChildren(button('← Библиотека',()=>task(library)),el('h1',r.title));const bar=el('div',undefined,'section-controls'),select=el('select');select.setAttribute('aria-label','Раздел гайда');for(const [v,t] of all){const o=el('option',t);o.value=v;select.append(o);}select.value=r.session.section;select.addEventListener('change',()=>navigate(select.value));const spoiler=button(r.session.show?'Скрыть спойлеры':'Показать спойлеры',()=>changeSession({...r.session,show:!r.session.show}));append(body,append(bar,select,el('div',undefined,'toolbar')));bar.lastChild.append(spoiler);const view=el('div');body.append(view);
    function changeSession(session){return task(async()=>{active=await provider.mutate(r.libraryId,r.revision,x=>({...x,session}));viewer();say('Раздел сохранён');});}
    function navigate(section){return changeSession({...r.session,section});}
    function check(key,value,input){if(busy){input.checked=!value;return;}return task(async()=>{input.disabled=true;say('Сохранение…');try{if(!keys(r.guide).has(key))fail('Unknown progress key');active=await provider.mutate(r.libraryId,r.revision,x=>({...x,progress:{...x.progress,[key]:value}}));say('Прогресс сохранён');const y=window.scrollY;viewer();window.scrollTo(0,y);}catch(e){input.checked=!value;input.disabled=false;throw e;}});}
    renderGuide(view,r,r.session.section,r.session.show,{navigate,check});
  }
  await library();
}
// Deliberate test seam: no private data exported; application uses only the real provider.
globalThis.VNGuide=Object.freeze({parseGuide,projectGuide,identity,keys,planUpdate,applyUpdate,renderGuide,sections,LocalGuideProvider,openDb,start,readFile,makeRecord,safeURL});
const root=document.getElementById('app');if(root)openDb().then(db=>start(root,new LocalGuideProvider(db))).catch(e=>{root.textContent='Локальное хранилище недоступно. Откройте приложение через HTTPS. '+e.message;});
})();
