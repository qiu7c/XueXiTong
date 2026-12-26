// 本地页面和模拟网络请求，不连接学习通、题库或 AI 服务。
const fs = require('fs'),
  assert = require('node:assert/strict'),
  { JSDOM } = require('jsdom');
const script = fs.readFileSync(require('node:path').join(__dirname, '..', 'cc-xuexitong.user.js'), 'utf8');
function mount(html, path = '/mooc-ans/mycourse/studentstudy', store = {}, init = () => {}, source = script) {
  const w = new JSDOM('<body>' + html, { runScripts: 'outside-only', url: 'https://mooc1.chaoxing.com' + path })
    .window;
  const d = w.document,
    requests = [],
    attach = w.Element.prototype.attachShadow,
    timers = new Map();
  let ui,
    n = 0,
    now = 100000;
  w.Date.now = () => now;
  const nat = w.setTimeout.bind(w);
  w.setTimeout = (fn, ms, ...args) => {
    if (ms === 1300) {
      timers.set(--n, fn);
      return n;
    }
    return nat(fn, ms < 5000 ? 1 : ms, ...args);
  };
  const clear = w.clearTimeout.bind(w);
  w.clearTimeout = (id) => (id < 0 ? timers.delete(id) : clear(id));
  const advance = async (sec) => {
    now += sec * 1000;
    const jobs = [...timers.values()];
    timers.clear();
    for (let fn of jobs) await fn();
  };
  w.Element.prototype.attachShadow = function (o) {
    return (ui = attach.call(this, o));
  };
  w.Element.prototype.scrollIntoView = function () {};
  const $ = (s) => ui.querySelector(s);
  w.TextEncoder = TextEncoder;
  w.GM_setValue = (k, v) => {
    store[k] = structuredClone(v);
  };
  w.GM_deleteValue = (k) => delete store[k];
  w.GM_getValue = (k, v) =>
    k in store
      ? structuredClone(store[k])
      : k.includes('bank-v1')
        ? { enabled: true }
        : k.includes('ai-v1')
          ? { key: 'mock', gap: 0 }
          : v;
  w.GM_xmlhttpRequest = (r) => {
    const data = JSON.parse(r.data);
    requests.push(data);
    let res;
    if (data.op === 'lookup_batch')
      res = {
        protocol: 2,
        state: 'batch',
        results: data.items.map((q) =>
          q.question.includes('命中')
            ? { state: 'hit', source: 'rightAnswerContent', picks: ['A'] }
            : { state: 'miss' },
        ),
      };
    else if (data.op === 'publish')
      res = { state: 'published', protocol: 2, results: data.items.map(() => 'saved') };
    else
      res = {
        choices: [
          {
            message: {
              content: JSON.stringify(
                JSON.parse(data.messages[1].content).type === '填空题'
                  ? { answers: ['甲', '乙'] }
                  : { picks: ['B'] },
              ),
            },
          },
        ],
      };
    nat(() => r.onload({ status: 200, responseText: JSON.stringify(res) }), 2);
    return { abort() {} };
  };
  init(w);
  w.eval(source);
  return {
    w,
    d,
    requests,
    $,
    advance,
    start: () => $('#courseRun').onclick(),
    go: () => $('#go').onclick(),
    status: () => $('#state').textContent + ' ' + $('#courseStatus').textContent + ' ' + $('#log').textContent,
  };
}
function chapter(title, i) {
  return (
    '<div class="TiMu"><div class="Zy_TItle"><div class="clearfix">【单选题】' +
    title +
    '</div></div><input id="answertype' +
    i +
    '" value="0"><ul><li><label class="before"><input name="radio' +
    i +
    '" type="radio" value="A">A</label><div class="after">甲</div></li><li><label class="before"><input name="radio' +
    i +
    '" type="radio" value="B">B</label><div class="after">乙</div></li></ul></div>'
  );
}
function media(video) {
  const m = { paused: true, ended: false, currentTime: 2, duration: 30 };
  for (let key of Object.keys(m)) Object.defineProperty(video, key, { get: () => m[key] });
  video.play = () => {
    m.paused = false;
    return Promise.resolve();
  };
  video.pause = () => {
    m.paused = true;
  };
  return m;
}
async function verifyOptionVisibility() {
  const plain=chapter('命中可见性测试',1);
  const aria=plain.replace('<ul>','<ul aria-hidden="true">');
  const page=mount('<iframe></iframe>');
  const frame=page.d.querySelector('iframe').contentDocument;
  frame.body.innerHTML=aria;
  for(const el of frame.querySelectorAll('.after,input'))el.getClientRects=()=>[{width:150,height:22}];
  await page.go();
  assert.equal(frame.querySelector('input:checked')?.value,'A',page.status());
  assert.equal(frame.querySelector('ul').getAttribute('aria-hidden'),'true');
  page.w.close();

  const list=plain.match(/<ul>.*<\/ul>/)[0];
  const duplicate=mount(plain.replace(list,list.replace('<ul>','<ul style="display:none">')+list));
  await duplicate.go();
  assert.equal(duplicate.d.querySelector('ul:first-of-type input:checked'),null);
  assert.equal(duplicate.d.querySelector('ul:last-of-type input:checked')?.value,'A',duplicate.status());
  assert.equal(duplicate.requests[0].items.length,1);
  duplicate.w.close();

  const late=mount(plain.replace('<ul>','<ul hidden>'));
  const run=late.go();
  assert.equal(late.requests.length,0);
  late.d.querySelector('ul').hidden=false;
  await run;
  assert.equal(late.d.querySelector('input:checked')?.value,'A',late.status());
  assert.equal(late.requests.length,1);
  late.w.close();

  const stopped=mount(plain.replace('<ul>','<ul hidden>'));
  const running=stopped.go();
  await stopped.go();
  stopped.d.querySelector('ul').hidden=false;
  await running;
  assert.equal(stopped.requests.length,0);
  assert.equal(stopped.d.querySelector('input:checked'),null);
  stopped.w.close();

  for(const [html,reason] of [
    [aria,'无显示区域'],
    [plain.replace('<ul>','<ul style="display:none">'),'display:none'],
    [plain.replace('<li>','<li style="opacity:0">'),'opacity:0'],
    [plain.replace('class="after"','class="after" style="visibility:hidden"'),'visibility:hidden'],
    [plain.replace('</ul>','<li hidden><label class="before"><input type="radio" value="C">C</label><div class="after">丙</div></li></ul>'),'选项 C · 选项文字不可见（hidden）']
  ]){
    const locked=mount(html);
    await locked.go();
    assert.ok(locked.status().includes(reason),locked.status());
    assert.equal(locked.requests.length,0);
    assert.equal(locked.d.querySelector('input:checked'),null);
    locked.w.close();
  }
  console.log('PASS visible ARIA chapter choices, hidden copies, partial options, delayed rendering and stop');
}

async function verifyOptionTargets() {
  const plain=chapter('命中测试',1);
  const restored=mount(plain.replaceAll('<li>','<li style="visibility:hidden">')
    .replaceAll('class="after"','class="after" style="visibility:visible"'));
  const seen=[];
  restored.d.querySelector('ul').addEventListener('click',e=>{
    seen.push(e.target.className);
    if(e.target.matches('.after'))e.target.closest('li').setAttribute('aria-checked','true');
  });
  await restored.go();
  assert.deepEqual(seen,['after'],restored.status());
  restored.w.close();

  const meta=mount(plain.replaceAll('<li>','<li><input type="hidden" disabled>'));
  await meta.go();
  assert.equal(meta.d.querySelector('input:checked')?.value,'A',meta.status());
  meta.w.close();

  const custom=plain.replaceAll('type="radio"','type="radio" disabled')
    .replaceAll('<li>','<li role="radio" aria-checked="false">');
  const delegated=mount('<iframe></iframe>');
  const doc=delegated.d.querySelector('iframe').contentDocument;
  doc.body.innerHTML=custom;
  const clicks=[];
  doc.querySelector('ul').addEventListener('click',e=>{
    clicks.push(e.target.className);
    if(e.target.matches('.after'))e.target.closest('li').setAttribute('aria-checked','true');
  });
  await delegated.go();
  await delegated.go();
  assert.deepEqual(clicks,['after'],delegated.status());
  assert.equal(doc.querySelectorAll('input[type=radio]:disabled').length,2);
  assert.equal(delegated.$('#percent').textContent,'100%');
  delegated.w.close();

  const judge=mount(custom.replace('单选题','判断题').replace('value="0"','value="3"')
    .replaceAll(/<div class="after">([甲乙])<\/div>/g,(_,ch)=>'<label>'+(ch==='甲'?'对':'错')+'</label>'));
  judge.d.querySelector('ul').onclick=e=>e.target.closest('li').querySelector('.before').classList.add('check_answer');
  await judge.go();
  assert.equal(judge.d.querySelectorAll('.check_answer').length,1,judge.status());
  judge.w.close();

  const multi=mount(custom.replace('单选题','多选题').replace('value="0"','value="1"')
    .replaceAll('radio','checkbox'));
  multi.w.GM_xmlhttpRequest=r=>{
    r.onload({status:200,responseText:JSON.stringify({protocol:2,state:'batch',
      results:[{state:'hit',source:'rightAnswerContent',picks:['A','B']}]})});
    return {abort(){}};
  };
  let count=0;
  multi.d.querySelector('ul').onclick=e=>{
    count++;
    e.target.closest('li').setAttribute('aria-checked','true');
  };
  await multi.go();
  assert.equal(count,2,multi.status());
  assert.equal(multi.d.querySelectorAll('[aria-checked=true]').length,2);
  multi.w.close();

  for(const [html,reason] of [
    [custom.replace('<li ','<li aria-disabled="true" '),'选项行已禁用'],
    [custom.replace('<li ','<li hidden '),'选项文字不可见'],
    [plain.replace('type="radio"','type="radio" disabled'),'选择控件已禁用'],
    [custom.replace('class="after"','class="after" aria-disabled="true"'),'选项文字已禁用'],
    ['<fieldset disabled>'+custom+'</fieldset>','选项行已禁用']
  ]){
    const page=mount(html);
    await page.go();
    assert.ok(page.status().includes('选项 A · '+reason),page.status());
    assert.equal(page.requests.length,0);
    page.w.close();
  }
  const late=mount(custom);
  const send=late.w.GM_xmlhttpRequest;
  late.w.GM_xmlhttpRequest=r=>{
    late.d.querySelector('li').setAttribute('aria-disabled','true');
    return send(r);
  };
  let lateClicks=0;
  late.d.querySelector('ul').onclick=()=>lateClicks++;
  await late.go();
  assert.equal(lateClicks,0);
  assert.match(late.status(),/选项行已禁用/);
  late.w.close();
  const noAck=mount(custom);
  let attempts=0;
  noAck.d.querySelector('ul').onclick=()=>attempts++;
  await noAck.go();
  assert.equal(attempts,1);
  assert.match(noAck.status(),/选项 A · 页面未确认选择/);
  noAck.w.close();
  console.log('PASS custom chapter options, hidden metadata, selection confirmation, true locks and changes during lookup');
}

async function verifyCatalogProgress() {
  const done='<span class="icon_Completed prevTips"><span class="prevHoverTips">已完成<i></i></span></span>';
  const todo='<span class="catalog_points_yi prevTips"><span class="prevHoverTips">1个待完成任务点</span><span class="orangeNew">1</span></span>';
  const count='<input class="jobUnfinishCount" type="hidden" value="1">';
  const row=(id,status,active=false)=>'<div id="cur'+id+'" class="posCatalog_select'+(active?' posCatalog_active':'')+
    '"><span class="posCatalog_name" onclick="getTeacherAjax()">'+id+'. 章节</span>'+status+'</div>';
  const tree='<div id="coursetree">'+row(1,done,true)+row(2,done)+row(3,todo)+row(4,'')+
    row(5,'<span class="prevHoverTips">2个待完成任务点</span>')+'</div>';
  const p=mount(tree+'<video></video>');
  const player=media(p.d.querySelector('video'));
  const clicks=[];
  for(const el of p.d.querySelectorAll('.posCatalog_name'))el.onclick=()=>{
    clicks.push(el.parentNode.id);
    p.d.querySelector('.posCatalog_active').classList.remove('posCatalog_active');
    el.parentNode.classList.add('posCatalog_active');
  };
  p.$('#audit').click();
  assert.match(p.$('#auditNote').textContent,/目录共 5 节，已完成 2 节，2 节还剩 3 项，另有 1 节进度未知/);
  p.$('#nextMode').value='pending';
  await p.start();
  assert.equal(player.paused,true);
  await p.advance(6);
  assert.deepEqual(clicks,['cur3'],p.status());
  await p.advance(2);
  assert.equal(player.paused,false);
  player.ended=true;
  player.paused=true;
  await p.advance(2);
  await p.advance(6);
  assert.match(p.status(),/等待任务完成/);
  p.d.querySelector('#cur3 .catalog_points_yi').outerHTML=count+done;
  await p.advance(2);
  assert.deepEqual(clicks,['cur3','cur5'],p.status());
  p.w.close();

  const folded=mount('<input id="curChapterId" value="1">'+row(1,done)+
    '<div class="firstLayer"><span class="posCatalog_title">展开</span></div>'+
    '<div class="posCatalog_level" style="display:none">'+row(2,count+todo)+'</div>');
  let opened=0;
  folded.d.querySelector('.posCatalog_title').onclick=()=>folded.d.querySelector('.posCatalog_level').style.display='block';
  folded.d.querySelector('#cur2 span').onclick=()=>opened++;
  await folded.start();
  await folded.advance(6);
  assert.equal(opened,1,folded.status());
  folded.w.close();

  const first=mount('<div id="container"></div>');
  first.d.querySelector('#container').innerHTML=tree;
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(first.$('#queueCount').textContent,'已完成 2 / 5 节');
  assert.equal(first.$('#firstJob').hidden,false);
  first.$('#autoFirst').checked=true;
  let selected=0;
  first.d.querySelector('#cur3 span').onclick=()=>selected++;
  await first.start();
  assert.equal(selected,1);
  first.w.close();

  const quiz=mount(tree+chapter('命中题目',1));
  await quiz.start();
  await quiz.advance(8);
  assert.match(quiz.status(),/等待核对提交/);
  quiz.w.close();

  const locked=mount(row(1,done,true)+row(2,todo).replace('posCatalog_select','posCatalog_select locked'));
  locked.d.querySelector('#cur2 span').onclick=()=>assert.fail('不能点击锁定章节');
  await locked.start();
  await locked.advance(6);
  assert.match(locked.status(),/请手动切换/);
  locked.w.close();
  console.log('PASS catalog completion icons, counters, live refresh, pending jumps, folded chapters, locks and unsent quizzes');
}

async function verifyScreenshotOcr() {
  const crypto=require('node:crypto');
  const bytes=Uint8Array.of(9,8,7);
  const digest=crypto.createHash('sha256').update(bytes).digest('hex');
  const source=script.replace(/const ocrFiles=\[[\s\S]*?\];/,s=>s.replace(/[0-9a-f]{64}/g,digest));
  const special='<div class="font-cxsecret" style="font-family:font-cxsecret">'+chapter('原始字形？',1)+'</div>';
  function setup(mode='auto',action='ok',{key='mock',bank=true,only=false}={}){
    const stats={fonts:0,files:0,captures:[],closed:0};
    const scene=mount(special+(only?'':chapter('命中普通题',2)),undefined,{
      'cc-font-mode-v1':mode,'cc-public-ai-v1':{key,gap:0},'cc-public-bank-v1':{enabled:bank,parallel:1}
    },w=>{
      const send=w.GM_xmlhttpRequest;
      w.GM_xmlhttpRequest=req=>{
        if(req.method!=='GET')return send(req);
        assert.ok(req.anonymous&&!req.data);
        if(req.url.includes('ocsjs.com')){stats.fonts++;req.onerror();}
        else{
          assert.ok(req.url.startsWith('https://cdn.jsdelivr.net/npm/'));
          stats.files++;
          req.onload({status:200,response:action==='corrupt'?new ArrayBuffer(5):bytes.slice().buffer});
        }
        return {abort(){}};
      };
      const doc=w.document;
      doc.fonts={load:async()=>[{status:'loaded'}]};
      Object.defineProperty(w.crypto,'subtle',{value:crypto.webcrypto.subtle});
      w.DecompressionStream=class {};
      w.URL.createObjectURL=()=>'blob:test';
      w.URL.revokeObjectURL=()=>{};
      w.HTMLCanvasElement.prototype.getContext=function(){
        this.drawn='';
        return {measureText:()=>({width:40}),fillRect(){},fillText:ch=>this.drawn+=ch};
      };
      w.HTMLCanvasElement.prototype.toBlob=function(cb){
        stats.captures.push(this.drawn);
        cb({arrayBuffer:async()=>new ArrayBuffer(8)});
      };
      w.Worker=class {
        constructor(){this.answers=[action==='hit'?'命 中 截 图 题':'本 地 题 干 ?','选 项 一','选 项 二'];}
        postMessage(task){
          if(task.models)return this.onmessage({data:{ready:true}});
          if(action==='stop')return void scene.go();
          if(action==='change')doc.querySelector('.clearfix').textContent='变化后的题目';
          this.onmessage({data:{text:action==='empty'?'':this.answers.shift()}});
        }
        terminate(){stats.closed++;}
      };
    },source);
    return {...scene,stats};
  }
  const page=setup();
  await page.$('#fontPreview').onclick();
  assert.match(page.$('#fontText').textContent,/本地题干/);
  assert.equal(page.requests.length,0);
  assert.deepEqual(page.stats.captures,['原始字形？','甲','乙']);
  await page.go();
  assert.match(page.status(),/截图 OCR/);
  assert.deepEqual(page.requests.map(r=>r.op||'ai'),['lookup_batch','ai']);
  const [ocr,ordinary]=page.requests[0].items;
  assert.deepEqual(ocr,{type:'单选题',question:'本地题干？',choices:{A:'选项一',B:'选项二'}});
  assert.equal(ordinary.question,'命中普通题');
  const sent=page.requests.find(r=>r.messages).messages[1].content;
  assert.equal(typeof sent,'string');
  const q=JSON.parse(sent);
  assert.equal(q.question,'本地题干？');
  assert.deepEqual(q.choices,{A:'选项一',B:'选项二'});
  assert.doesNotMatch(sent,/原始字形|data:image|base64|font-cxsecret/);
  assert.equal(page.d.querySelector('input:checked').value,'B');
  assert.equal(page.stats.closed,2);
  assert.equal(page.stats.fonts,2);
  page.w.close();

  for(const [mode,key] of [['auto',''],['ocr','mock']]){
    const hit=setup(mode,'hit',{key,only:true});
    await hit.go();
    assert.deepEqual(hit.requests.map(r=>r.op),['lookup_batch']);
    assert.equal(hit.requests[0].items[0].question,'命中截图题');
    assert.equal(hit.d.querySelector('input:checked')?.value,'A',hit.status());
    assert.match(hit.status(),/题库命中 1 题 · AI 请求 0 次/);
    hit.w.close();
  }
  const miss=setup('ocr','ok',{key:'',only:true});
  await miss.go();
  assert.deepEqual(miss.requests.map(r=>r.op),['lookup_batch']);
  assert.equal(miss.d.querySelector('input:checked'),null);
  assert.match(miss.status(),/未配置 AI/);
  miss.w.close();

  const disabled=setup('ocr','hit',{bank:false,only:true});
  await disabled.go();
  assert.equal(disabled.requests.length,1);
  assert.ok(disabled.requests[0].messages);
  assert.equal(disabled.d.querySelector('input:checked')?.value,'B',disabled.status());
  disabled.w.close();

  for(const action of ['corrupt','empty','change','stop']){
    const p=setup('ocr',action);
    await p.go();
    assert.equal(p.stats.fonts,0);
    assert.equal(p.stats.closed,action==='corrupt'?0:1);
    assert.ok(p.requests.every(r=>r.op==='lookup_batch'&&r.items.every(q=>q.question==='命中普通题')),p.status());
    assert.equal(p.d.querySelector('.TiMu').querySelector('input:checked'),null);
    p.w.close();
  }
  const off=setup('glyph');
  await off.go();
  assert.equal(off.stats.files,0);
  off.w.close();
  console.log('PASS screenshot OCR bank-first lookup, keyless hits, text-only AI on miss, disabled bank, preview, integrity, cancellation and changes');
}

async function verifyChapterFonts() {
  const plain = mount('<div class="font-cxsecret">' +
    Array.from({ length: 15 }, (_, i) => chapter('命中题' + i, i)).join('') + '</div>');
  await plain.go();
  assert.equal(plain.d.querySelectorAll('input:checked').length, 15, plain.status());
  assert.ok(plain.requests.every(r => r.op === 'lookup_batch'));
  plain.w.close();

  const special = '<div class="font-cxsecret" style="font-family:font-cxsecret">' +
    chapter('特殊题干', 1) + '</div>';
  const only = mount(special);
  await only.go();
  assert.equal(only.requests.length, 0);
  assert.match(only.status(), /字形表下载失败/);
  only.w.close();

  const mixed = mount(special + chapter('命中正常题', 2));
  await mixed.go();
  assert.equal(mixed.d.querySelectorAll('input:checked').length, 1, mixed.status());
  assert.equal(mixed.requests.length, 1);
  assert.equal(mixed.requests[0].items.length, 1);
  assert.equal(mixed.requests[0].items[0].question, '命中正常题');
  mixed.w.close();

  // 构造两种印刷笔画测试本地像素识别和题库请求。测试不依赖外部字体或 CDN。
  const bin = new ArrayBuffer(758936);
  const data = new Uint32Array(bin);
  data.set([0x32425246, 7027, 30, 16, 24, '命'.codePointAt(0), '中'.codePointAt(0)]);
  for (const [n,offset] of [[16,5+7027],[24,5+7027*9]]) {
    const half=n*n/16;
    new Uint8Array(bin,offset*4,half).fill(255);
    new Uint8Array(bin,offset*4+3*half,half).fill(255);
  }
  const hash = require('node:crypto').createHash('sha256').update(new Uint8Array(bin)).digest('hex');
  const testScript = script.replace(/const tableHash='[0-9a-f]+'/, "const tableHash='" + hash + "'");
  const quiz = mount('<iframe></iframe>', undefined, {}, w => {
    Object.defineProperty(w.crypto, 'subtle', { value: require('node:crypto').webcrypto.subtle });
  }, testScript);
  const doc = quiz.d.querySelector('iframe').contentDocument;
  doc.body.innerHTML = special.replace('特殊题干', '样例');
  doc.fonts = { load: async () => [{ status: 'loaded' }] };
  let ch, ambiguous = false;
  doc.defaultView.HTMLCanvasElement.prototype.getContext = () => ({
    measureText: () => ({width: 32}), clearRect() {}, fillText(s) {ch=s;},
    getImageData(x,y,w,h) {
      const data = new Uint8ClampedArray(w*h*4);
      if (this.font.includes('font-cxsecret') && '样例'.includes(ch)) {
        const start=ch==='样'?0:data.length/2;
        data.fill(255,start,start+(ambiguous==='near'?data.length*3/8:ambiguous?data.length/4:data.length/2));
      }
      return { data };
    }
  });
  let downloads=0, bad=true;
  const mock = quiz.w.GM_xmlhttpRequest;
  quiz.w.GM_xmlhttpRequest = r => {
    if (r.method!=='GET') return mock(r);
    downloads++;
    assert.equal(r.url,'https://cdn.ocsjs.com/resources/font/font_ref_cx.bin');
    assert.ok(r.anonymous && !r.data);
    r.onload({status:200,response:bad?new ArrayBuffer(bin.byteLength):bin});
    return {abort() {}};
  };
  quiz.$('#scan').click();
  await quiz.go();
  assert.match(quiz.status(), /校验失败/);
  assert.equal(quiz.requests.length,0);
  bad=false;
  await quiz.$('#fontPreview').onclick();
  assert.match(quiz.$('#fontText').textContent,/命中/);
  assert.equal(quiz.requests.length,0);
  assert.equal(doc.querySelector('input:checked'),null);
  ambiguous=true;
  await quiz.go();
  // 两个最优候选并列且距离超过旧版上限，仍按字表顺序取首个并提醒。
  assert.equal(quiz.requests.length,1,quiz.status());
  assert.equal(quiz.requests[0].items[0].question,'命中');
  assert.match(quiz.status(),/请核对形近字 · 题干「命」/,quiz.status());
  assert.equal(doc.querySelector('input:checked')?.value,'A');
  doc.querySelector('input:checked').checked=false;
  quiz.requests.length=0;
  ambiguous='near';
  await quiz.go();
  assert.match(quiz.status(),/请核对形近字/,quiz.status());
  assert.equal(doc.querySelector('input:checked')?.value,'A',quiz.status());
  doc.querySelector('input:checked').checked=false;
  quiz.requests.length=0;
  ambiguous=false;
  await quiz.go();
  assert.equal(downloads,2);
  assert.equal(quiz.requests.length, 1, quiz.status());
  assert.equal(quiz.requests[0].items[0].question,'命中');
  assert.equal(doc.querySelector('input:checked')?.value,'A',quiz.status());
  assert.match(doc.querySelector('.clearfix').textContent,/样例/);
  doc.querySelector('input:checked').checked=false;
  doc.querySelector('.clearfix').append('新题');
  ambiguous=true;
  quiz.w.GM_xmlhttpRequest = r => {
    const body=JSON.parse(r.data);
    if(body.op==='lookup_batch'){
      assert.equal(body.items[0].question,'命中新题');
      assert.ok(!('ocrNote' in body.items[0]));
      r.onload({ status:200, responseText:JSON.stringify({protocol:2,state:'batch',results:[{state:'miss'}]}) });
      return {abort(){}};
    }
    return mock(r);
  };
  await quiz.go();
  assert.ok(quiz.requests.at(-1).messages,quiz.status());
  const sent=quiz.requests.at(-1).messages[1].content;
  assert.equal(typeof sent,'string');
  assert.equal(JSON.parse(sent).question,'命中新题');
  assert.match(JSON.parse(sent).ocrNote,/题干「命」/);
  assert.doesNotMatch(sent,/data:image|样例|font-cxsecret/);
  ambiguous=false;
  assert.equal(doc.querySelector('input:checked')?.value,'B',quiz.status());
  // 不启动课程循环，模拟用户手动提交后嵌套测验原地显示标准答案。
  quiz.w.GM_xmlhttpRequest = mock;
  const scored = (title, official) => chapter(title, 1)
    .replace('>甲</div>', '>例</div>').replace('>乙</div>', '>样</div>')
    .replace('</ul>', '</ul><div class="Py_answer"><span>我的答案：B</span>' + official + '</div>');
  const marked = html => '<div class="font-cxsecret" style="font-family:font-cxsecret">' + html + '</div>';
  const waitFor = async check => {
    for(let n=0;n<100;n++){
      if(check())return;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.fail('timed out: '+quiz.status());
  };
  const published = () => quiz.requests.filter(r=>r.op==='publish');
  doc.body.innerHTML=marked(scored('样例新题','<span>正确答案：A</span>')+
    scored('缺失','')+scored('隐藏','<span hidden>正确答案：A</span>')+
    scored('越界','<span>正确答案：Z</span>')+
    scored('冲突','<span>正确答案：A</span><span>正确答案：B</span>'));
  await waitFor(()=>published().length);
  assert.deepEqual(published()[0].items,[{
    q:{type:'单选题',question:'命中新题',choices:{A:'中',B:'命'}},rightAnswerContent:'A'
  }]);
  assert.doesNotMatch(JSON.stringify(published()),/样|例|我的答案|font-cxsecret|print/);
  await waitFor(()=>quiz.status().includes('同步完成'));
  doc.querySelector('.Py_answer span').textContent='我的答案：A';
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(published().length,1);
  ambiguous='near';
  await quiz.$('#courseSync').onclick();
  assert.equal(published().length,1);
  ambiguous=true;
  await quiz.$('#courseSync').onclick();
  assert.equal(published().length,1);
  ambiguous=false;

  // 已批改作业使用新的选项顺序，半对、答错都只取公布的答案。
  const detailRow=(kind,title,options,mine,correct,grade)=>marked(
    '<div class="questionLi"><h3 class="mark_name"><span class="colorShallow">('+kind+
    ')</span><span class="qtContent">'+title+'</span></h3><ul class="mark_letter qtDetail">'+
    options.map((v,i)=>'<li>'+String.fromCharCode(65+i)+'. '+v+'</li>').join('')+
    '</ul><div class="mark_answer"><div class="mark_key"><span class="stuAnswerContent">'+mine+
    '</span><span class="colorGreen"><i>正确答案:</i><span class="rightAnswerContent">'+correct+
    '</span></span></div><span class="'+grade+'"></span></div></div>');
  const detail=mount('<input id="workId" value="12"><input id="answerId" value="34">'+
    '<div id="fanyaMarking"><div class="mark_table">'+
    detailRow('多选题','样例',['例','其他','样'],'AB','AC','marking_bandui')+
    detailRow('判断题','例样',['对','错'],'对','错','marking_cuo')+
    detailRow('单选题','样例图片',['<img>','例'],'A','A','marking_dui')+
    detailRow('多选题','样例2',['例','其他','样'],'AB','A','marking_bandui')+
    '</div></div>', '/mooc-ans/mooc2/work/view', {}, w=>{
      w.sessionStorage.setItem('cx-sync-v2:12:34',JSON.stringify({until:150000,done:false}));
      Object.defineProperty(w.crypto,'subtle',{value:require('node:crypto').webcrypto.subtle});
      w.document.fonts=doc.fonts;
      w.HTMLCanvasElement.prototype.getContext=doc.defaultView.HTMLCanvasElement.prototype.getContext;
      const previous=w.GM_xmlhttpRequest;
      w.GM_xmlhttpRequest=r=>{
        if(r.method!=='GET')return previous(r);
        r.onload({status:200,response:bin});
        return {abort(){}};
      };
    },testScript);
  await waitFor(()=>detail.requests.length);
  assert.deepEqual(detail.requests[0].items,[
    {q:{type:'多选题',question:'命中',choices:{A:'中',B:'其他',C:'命'}},rightAnswerContent:'AC'},
    {q:{type:'判断题',question:'中命',choices:{A:'对',B:'错'}},rightAnswerContent:'错'}
  ]);
  assert.equal(detail.requests.length,1);
  detail.w.close();
  const disabled = mount(chapter('关闭自动同步',1),undefined,{'cc-public-bank-v1':{enabled:true,auto:false}});
  await disabled.go();
  disabled.d.querySelector('.TiMu').insertAdjacentHTML('beforeend',
    '<div class="Py_answer"><span>正确答案：A</span></div>');
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.ok(!disabled.requests.some(r=>r.op==='publish'));
  await disabled.$('#courseSync').onclick();
  assert.equal(disabled.requests.filter(r=>r.op==='publish').length,1);
  disabled.w.close();
  console.log('PASS local OCR chapter and work auto-sync, official answers only, no duplicate or uncertain writes');
  quiz.w.close();
  console.log('PASS printed text OCR, iframe preview, integrity, caching, low-confidence bank lookup and text AI fallback');
}

async function verifyLayout() {
  const p = mount(chapter('命中题目', 1));
  for (const [tab, pane, action] of [
    ['courseTab', 'coursePane', 'courseRun'],
    ['taskTab', 'task', 'go'],
    ['apiTab', 'settings', 'save'],
    ['bankTab', 'bankSettings', 'bankSave'],
  ]) {
    p.$('#' + tab).click();
    assert.equal(p.$('#' + tab).getAttribute('aria-pressed'), 'true');
    assert.equal(p.$('#' + pane).hidden, false);
    assert.ok(p.$('#' + pane + ' > .pane + .actions #' + action));
  }
  p.$('#taskTab').click();
  p.$('#sourceBox').open = true;
  p.$('#mini').click();
  p.$('#open').click();
  assert.equal(p.$('#sourceBox').open, true);
  assert.equal(p.$('#percent').textContent, '0%');
  await p.go();
  assert.equal(p.$('#percent').textContent, '100%');
  p.w.close();
}

async function verifyCourseAndSearch() {
  const popup = mount(
    '<video></video><div class="ans-videoquiz"><button id="videoquiz-submit" hidden>提交</button><button id="videoquiz-continue">继续学习</button></div>',
  );
  const player = media(popup.d.querySelector('video'));
  let submitted = 0,
    continued = 0;
  popup.d.querySelector('#videoquiz-submit').onclick = () => submitted++;
  popup.d.querySelector('#videoquiz-continue').onclick = () => continued++;
  await popup.start();
  await popup.advance(2);
  assert.equal(continued, 1);
  assert.equal(submitted, 0);
  const reused = popup.d.querySelector('.ans-videoquiz');
  reused.remove();
  await popup.advance(2);
  player.paused = true;
  popup.d.body.append(reused);
  await popup.advance(2);
  assert.equal(continued, 2);
  reused.remove();
  await popup.advance(2);
  assert.equal(player.paused, false);
  const notifications = [];
  popup.w.GM_notification = (o) => notifications.push(o.text);
  await popup.start();
  popup.$('#notifyCourse').checked = true;
  await popup.start();
  let challenge = popup.d.createElement('div');
  challenge.className = 'faceRecognition';
  popup.d.body.append(challenge);
  await popup.advance(2);
  await popup.advance(2);
  assert.equal(player.paused, true);
  assert.equal(notifications.length, 1);
  challenge.remove();
  await popup.advance(2);
  assert.equal(player.paused, true);
  await popup.advance(2);
  assert.equal(player.paused, false);
  popup.w.close();

  const guard = mount(
    '<div class="ans-videoquiz"><button id="videoquiz-submit">提交</button><button id="videoquiz-continue">继续学习</button></div>',
  );
  for (const b of guard.d.querySelectorAll('button')) b.onclick = () => submitted++;
  await guard.start();
  assert.equal(submitted, 0);
  guard.w.close();

  const catalog = mount(
    '<div class="posCatalog_select"><span class="posCatalog_name">遗漏章节</span><input class="jobUnfinishCount" value="2"></div><div class="posCatalog_select posCatalog_active"><span class="posCatalog_name">末章</span><span class="jobUnfinishCount">0</span></div><div class="posCatalog_select"><span class="posCatalog_name">进度未加载</span></div><div data-jobid="x"><video></video></div>',
  );
  catalog.w.attachments = [{ jobid: 'x', isPassed: true, property: { name: '已看视频' } }];
  const video = media(catalog.d.querySelector('video'));
  catalog.$('#audit').click();
  assert.match(catalog.$('#auditNote').textContent, /1 节还剩 2 项.*1 节进度未知/);
  assert.match(catalog.$('#queueList').textContent, /已看视频.*平台已完成/);
  catalog.$('#nextMode').value = 'pending';
  await catalog.start();
  await catalog.advance(7);
  assert.equal(video.paused, true);
  assert.match(catalog.status(), /仍有遗漏/);
  catalog.w.close();

  const draft = mount(chapter('命中草稿', 1) + chapter('命中草稿二', 2));
  let saves = 0;
  draft.w.noSubmit = () => {
    saves++;
  };
  draft.w.btnBlueSubmit = () => submitted++;
  draft.$('#autoDraft').checked = true;
  await draft.start();
  await draft.advance(4);
  assert.equal(saves, 1, draft.status());
  assert.match(draft.$('#draftNote').textContent, /请求暂存/);
  assert.equal(submitted, 0);
  draft.w.close();
  const manual = mount(chapter('命中临时', 1));
  manual.w.noSubmit = () => {
    saves++;
  };
  await manual.start();
  assert.equal(saves, 1);
  manual.$('#draft').click();
  assert.equal(saves, 2);
  manual.w.close();

  const noDraft = mount(chapter('命中非章节作业', 1), '/mooc-ans/mooc2/work/dowork');
  noDraft.w.noSubmit = () => saves++;
  noDraft.$('#autoDraft').checked = true;
  await noDraft.start();
  assert.equal(saves, 2);
  noDraft.w.close();
  const safety = mount('<video></video><div class="faceRecognition"></div>');
  const safePlayer = media(safety.d.querySelector('video'));
  safety.$('#resumeVerify').checked = false;
  await safety.start();
  safety.d.querySelector('.faceRecognition').remove();
  await safety.advance(5);
  assert.equal(safePlayer.paused, true);
  safety.w.close();
  const q = mount(chapter('命中搜题', 1));
  const range = q.d.createRange();
  range.selectNodeContents(q.d.querySelector('.clearfix'));
  q.w.getSelection().addRange(range);
  q.d.querySelector('.clearfix').dispatchEvent(new q.w.MouseEvent('mouseup', { bubbles: true }));
  assert.equal(q.$('#selectionSearch').hidden, false);
  q.$('#selectionSearch').click();
  assert.equal(q.$('#lookupText').value, '命中搜题');
  assert.equal(q.requests.length, 0);
  await q.$('#searchBank').onclick();
  assert.match(q.$('#lookupResult').textContent, /A. 甲/);
  q.$('#lookupClear').click();
  q.$('#lookupText').value = '普通题\nA. 甲\nB. 乙';
  await q.$('#searchBank').onclick();
  assert.match(q.$('#lookupResult').textContent, /未命中/);
  assert.deepEqual(
    q.requests.map((o) => o.op),
    ['lookup_batch', 'lookup_batch'],
  );
  await q.$('#searchAI').onclick();
  assert.match(q.$('#lookupResult').textContent, /B. 乙/);
  assert.equal(q.d.querySelector('input:checked'), null);
  let aborts = 0;
  q.w.GM_xmlhttpRequest = () => ({
    abort() {
      aborts++;
    },
  });
  const waiting = q.$('#searchBank').onclick();
  q.$('#closeSearch').click();
  await waiting;
  assert.equal(aborts, 1);
  q.w.close();
  console.log(
    'PASS graded popup, verification pause and resume, notification, catalog audit, chapter drafts, selection and standalone queries',
  );
}
async function verifyFunctionalChanges() {
  const aiCount = (m) => m.requests.filter((r) => r.messages).length;
  const lookups = (m) => m.requests.filter((r) => r.op === 'lookup_batch').flatMap((r) => r.items).length;
  const duo = mount(
    chapter('相同题', 1) + chapter('相同题', 2) + chapter('命中相同题', 3) + chapter('命中相同题', 4),
  );
  await duo.start();
  assert.equal(aiCount(duo), 1);
  assert.equal(lookups(duo), 2);
  assert.deepEqual(
    [...duo.d.querySelectorAll(':checked')].map((x) => x.value),
    ['B', 'B', 'A', 'A'],
  );
  duo.d.querySelector('.TiMu').outerHTML = chapter('相同题', 5);
  await duo.advance(2);
  assert.equal(duo.d.querySelector('.TiMu :checked').value, 'B');
  assert.equal(aiCount(duo), 1);
  assert.equal(lookups(duo), 2);
  duo.d.querySelector('.TiMu').outerHTML = chapter('相同题', 6).replace('甲', '新选项');
  await duo.advance(2);
  assert.equal(aiCount(duo), 2, '不同选项不能共用答案');
  const cur = duo.d.createElement('input');
  cur.id = 'curChapterId';
  cur.value = 'next';
  duo.d.body.append(cur);
  duo.d.querySelector('.TiMu').outerHTML = chapter('相同题', 7);
  await duo.advance(2);
  assert.equal(aiCount(duo), 3, '切到另一章节应清理此前的答案');
  duo.w.close();

  const partial = mount(
    '<div class="questionLi" typename="填空题"><h3>填空测试</h3><div class="stem_answer"><input type="text" value="甲"><input type="text"></div></div>' +
      '<div class="questionLi" typename="连线题"><h3>连线测试</h3><div class="thirdUlList"><select><option>A</option></select><select><option value="">请选择</option><option>B</option></select></div></div>',
  );
  await partial.start();
  assert.equal(partial.requests.length, 0);
  assert.match(partial.$('#courseNote').textContent, /部分填写 2 道/);
  assert.equal(partial.$('progress').value, 0);
  assert.equal(partial.$('#locate').hidden, false);
  assert.equal(partial.$('#go').disabled, true);
  const fields = partial.d.querySelectorAll('input');
  let located = false;
  fields[1].scrollIntoView = () => {
    located = true;
  };
  partial.$('#locate').click();
  assert.ok(located);
  fields[1].value = '乙';
  partial.$('#scan').click();
  assert.equal(partial.$('progress').value, 1);
  assert.equal(fields[0].value, '甲');
  partial.w.close();

  const failed = mount(chapter('错误一', 1) + chapter('错误二', 2) + chapter('错误三', 3) + chapter('命中四', 4));
  const mock = failed.w.GM_xmlhttpRequest;
  failed.w.GM_xmlhttpRequest = (req) => {
    if (!JSON.parse(req.data).messages) return mock(req);
    req.onload({ status: 200, responseText: '{}' });
    return { abort() {} };
  };
  await failed.go();
  assert.equal(failed.$('#retryPick').options.length, 3);
  failed.w.GM_xmlhttpRequest = mock;
  failed.$('#retryPick').selectedIndex = 1;
  await failed.$('#retryOne').onclick();
  assert.equal(aiCount(failed), 1);
  assert.equal(failed.d.querySelector('input[name="radio2"]:checked').value, 'B');
  failed.d.querySelector('input[name="radio1"]').click();
  await failed.$('#retryAll').onclick();
  assert.equal(aiCount(failed), 2, '已有作答不应再次请求');
  assert.equal(failed.$('#retryBox').hidden, true);
  assert.deepEqual(
    [...failed.d.querySelectorAll(':checked')].map((x) => x.value),
    ['A', 'B', 'B', 'A'],
  );
  failed.w.close();
  console.log(
    'PASS duplicate requests, rendering, chapter isolation, partial progress, individual and batch retry',
  );

  const stalled = mount('<video></video>');
  const el = stalled.d.querySelector('video'),
    play = media(el);
  let reloads = 0;
  el.load = () => reloads++;
  Object.defineProperty(el, 'readyState', { value: 4 });
  await stalled.start();
  play.paused = true;
  await stalled.advance(25);
  await stalled.advance(4);
  assert.equal(reloads, 0);
  play.paused = false;
  play.currentTime = 3;
  await stalled.advance(1);
  await stalled.advance(21);
  play.currentTime = 4;
  await stalled.advance(3);
  assert.equal(reloads, 0, '恢复播放后应取消重载');
  await stalled.advance(21);
  await stalled.advance(3);
  assert.equal(reloads, 1);
  stalled.w.close();

  const url = '/mycourse/studentstudy?courseId=101',
    store = {};
  const limited = mount('<video></video>', url, store);
  const video = media(limited.d.querySelector('video'));
  limited.$('#studyMinutes').value = '1';
  limited.$('#resumeLesson').checked = true;
  await limited.start();
  video.currentTime = 7;
  await limited.advance(50);
  assert.equal(video.paused, false);
  limited.w.dispatchEvent(new limited.w.Event('pagehide'));
  const ticket = limited.w.sessionStorage.getItem('cc-study-16:101');
  assert.equal(JSON.parse(ticket).stopAt, 160000);
  limited.w.close();
  let playback;
  const after = mount('<video></video>', url, store, (w) => {
    w.sessionStorage.setItem('cc-study-16:101', ticket);
    playback = media(w.document.querySelector('video'));
    const now = w.Date.now;
    w.Date.now = () => now() + 50000;
  });
  await Promise.resolve();
  assert.equal(playback.paused, false);
  await after.advance(11);
  assert.equal(playback.paused, true);
  assert.match(after.status(), /定时已到/);
  assert.equal(after.w.sessionStorage.getItem('cc-study-16:101'), null);
  after.w.close();
  console.log('PASS playback stall, manual pause, recovery and timed stop across reload');
}

(async () => {
  await verifyCatalogProgress();
  await verifyOptionVisibility();
  await verifyOptionTargets();
  await verifyScreenshotOcr();
  await verifyChapterFonts();
  await verifyLayout();
  await verifyCourseAndSearch();
  await verifyFunctionalChanges();
  const store = {},
    studyUrl = '/mycourse/studentstudy?courseId=123';
  const page = mount('<video></video>', studyUrl, store);
  media(page.d.querySelector('video'));
  page.$('#resumeLesson').checked = true;
  await page.start();
  assert.ok(page.$('#queueList').children.length);
  page.w.dispatchEvent(new page.w.Event('pagehide'));
  const ticket = page.w.sessionStorage.getItem('cc-study-16:123');
  assert.ok(ticket);
  page.w.close();
  let reloadState;
  const reload = mount('<video></video>', studyUrl, store, (w) => {
    w.sessionStorage.setItem('cc-study-16:123', ticket);
    reloadState = media(w.document.querySelector('video'));
  });
  await reload.advance(2);
  assert.equal(reloadState.paused, false, reload.status());
  await reload.start();
  assert.equal(reloadState.paused, true);
  assert.equal(reload.w.sessionStorage.getItem('cc-study-16:123'), null);
  assert.match(reload.$('#historyList').textContent, /已恢复/);
  reload.w.close();
  const retry = mount('<video></video>'),
    movie = retry.d.querySelector('video');
  media(movie);
  let loads = 0;
  Object.defineProperty(movie, 'error', { get: () => ({ code: 2 }) });
  movie.load = () => loads++;
  await retry.start();
  await retry.advance(3);
  await retry.advance(1);
  await retry.advance(5);
  await retry.advance(1);
  assert.equal(loads, 2, retry.status());
  assert.match(retry.status(), /加载失败/);
  retry.w.close();
  const points =
    '<ul id="knowledgeList"><li class="list" data-course-id="100"><div class="book-name">已学</div><b class="finished"></b></li><li class="list" data-course-id="123"><div class="book-name">数学</div></li><li class="list" data-course-id="456"><div class="book-name">体育</div></li></ul>';
  const groupStore = {};
  const queue = mount(points, '/plaza/knowledge-all', groupStore);
  const clicked = [];
  for (const link of queue.d.querySelectorAll('.book-name')) link.onclick = () => clicked.push(link.textContent);
  await queue.start();
  assert.deepEqual(clicked, ['数学'], queue.status());
  const child = mount(
    '<div class="posCatalog_active"><input class="jobUnfinishCount" value="0"><button onclick="getTeacherAjax()">首节</button></div>',
    studyUrl,
    groupStore,
  );
  await Promise.resolve();
  await child.advance(6);
  await queue.advance(7);
  assert.deepEqual(clicked, ['数学']);
  await queue.advance(4);
  assert.deepEqual(clicked, ['数学', '体育'], queue.status() + child.status());
  await queue.advance(30);
  assert.match(queue.status(), /未收到进度/);
  assert.equal(groupStore['cc-point-16:456'], undefined);
  child.w.close();
  queue.w.close();
  const limitStore = {};
  const limit = mount(points, '/plaza/knowledge-all', limitStore);
  await limit.start();
  const limitPage = mount('', '/nodedetailcontroller/visitnodedetail?courseId=123', limitStore);
  await limit.advance(1);
  assert.match(limit.status(), /当日积分已满/);
  limitPage.w.close();
  limit.w.close();
  console.log('PASS resume and pause, queue, bounded media retries, points handoff, blocked/timeout, daily limit');
  const fresh = (html, answer, options = {}) => {
    const m = mount(html, '/mooc2/exam/preview', {}, options.init);
    m.w.GM_xmlhttpRequest = (r) => {
      const data = JSON.parse(r.data);
      m.requests.push({ data, url: r.url, auth: r.headers.Authorization });
      assert.ok(data.messages, '私人题目不应访问题库');
      r.onload({
        status: 200,
        responseText: JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }),
      });
      return { abort() {} };
    };
    return m;
  };
  const box =
    '<select class="dept_select"><option value="">请选择</option><option>A</option><option>B</option></select>';
  const group = (code, html) =>
    '<div class="questionLi"><h3>测试选择题</h3><input type="hidden" name="type123" value="' +
    code +
    '">' +
    html +
    '</div>';
  const match = group(
    '11',
    '<ul class="firstUlList"><li>2</li><li>1</li></ul><ul class="secondUlList"><li>A 一</li><li>B 二</li></ul><div class="thirdUlList">' +
      box +
      box +
      '</div>',
  );
  for (const ans of [['B', 'A'], ['B'], ['A', 'D']]) {
    const m = fresh(match, { answers: ans });
    await m.go();
    assert.deepEqual(
      [...m.d.querySelectorAll('select')].map((e) => e.value),
      ans[0] === 'B' && ans[1] === 'A' ? ans : ['', ''],
      m.status(),
    );
    assert.equal(m.requests.length, 1);
    m.w.close();
  }
  const photoMatch = match
    .replace('A 一', 'A <img src="/one.jpg?private=1">')
    .replace('B 二', 'B <img src="/two.jpg">');
  const paired = fresh(
    photoMatch,
    { answers: ['B', 'A'] },
    {
      init(w) {
        w.GM_setValue('cc-vision-v1', {
          url: 'https://vision.example/chat/completions',
          model: 'vision',
          key: 'own',
        });
        for (const img of w.document.images)
          for (const [key, value] of Object.entries({ naturalWidth: 12, naturalHeight: 12, complete: true }))
            Object.defineProperty(img, key, { value });
        w.HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {}, fillRect() {} });
        w.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/jpeg;base64,AAAA';
      },
    },
  );
  await paired.go();
  assert.deepEqual(
    [...paired.d.querySelectorAll('select')].map((el) => el.value),
    ['B', 'A'],
    paired.status(),
  );
  assert.equal(paired.requests[0].data.messages[1].content.filter((part) => part.type === 'image_url').length, 2);
  assert.equal(paired.requests[0].auth, 'Bearer own');
  assert.ok(!JSON.stringify(paired.requests).includes('private='));
  paired.w.close();
  const incomplete = fresh(photoMatch.replace('A <img src="/one.jpg?private=1">', ''), { answers: ['B', 'A'] });
  await incomplete.go();
  assert.equal(incomplete.requests.length, 0);
  incomplete.w.close();
  const pairBoxes =
    '<div class="line_wid_half fl"><div>甲</div><div>乙</div></div><div class="line_wid_half fr"><div>A <img src="/a.jpg"></div><div>B <img src="/b.jpg"></div></div>' +
    '<div class="line_answer"><input name="answer1"><input name="answer2"></div><div class="line_answer_ct">' +
    '<ul class="selectBox"><li data="A"><a>A</a></li><li data="B"><a>B</a></li></ul>'.repeat(2) +
    '</div>';
  const alt = fresh(
    group('11', pairBoxes),
    { answers: ['A', 'B'] },
    {
      init(w) {
        w.GM_setValue('cc-vision-v1', {
          url: 'https://vision.example/chat/completions',
          model: 'vision',
          key: 'own',
        });
        for (const img of w.document.images)
          for (const [key, value] of Object.entries({ naturalWidth: 12, naturalHeight: 12, complete: true }))
            Object.defineProperty(img, key, { value });
        w.HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {}, fillRect() {} });
        w.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/jpeg;base64,AAAA';
      },
    },
  );
  const inputs = [...alt.d.querySelectorAll('.line_answer input')];
  [...alt.d.querySelectorAll('.selectBox')].forEach((el, i) => {
    for (const a of el.querySelectorAll('a'))
      a.onclick = () => {
        inputs[i].value = a.textContent;
      };
  });
  await alt.go();
  assert.deepEqual(
    inputs.map((x) => x.value),
    ['A', 'B'],
    alt.status(),
  );
  alt.w.close();
  for (const [id, kind] of [
    [5, '名词解释'],
    [6, '论述题'],
    [7, '计算题'],
    [9, '分录题'],
    [10, '资料题'],
  ]) {
    const essay = fresh(group(id, '<div class="stem_answer"><textarea></textarea></div>'), { answer: '文字草稿' });
    await essay.go();
    assert.equal(essay.d.querySelector('textarea').value, '文字草稿', essay.status());
    assert.equal(JSON.parse(essay.requests[0].data.messages[1].content).type, kind);
    essay.w.close();
  }
  console.log('PASS image pairing, vision key isolation, five written question types');
  const closeBox =
    '<div class="filling_answer"><label><span class="saveSingleSelect" data="A">A</span> 甲</label><label><span class="saveSingleSelect" data="B">B</span> 乙</label></div>';
  const commonBox =
    '<div class="commonItem"><div class="commonTitle">选择一</div><div class="B-answerCon"><label><span class="num_option">A</span></label><label><span class="num_option">B</span></label></div></div>';
  for (const html of [
    group('14', closeBox.repeat(2)),
    group(
      '20',
      '<div class="commonTm"><ul class="mark_letter"><li>A 甲</li><li>B 乙</li></ul>' +
        commonBox.repeat(2) +
        '</div>',
    ),
  ]) {
    const m = fresh(html, { answers: ['B', 'A'] });
    for (const el of m.d.querySelectorAll('span')) el.onclick = () => el.classList.add('check_answer');
    await m.go();
    assert.deepEqual(
      [...m.d.querySelectorAll('.check_answer')].map((e) => e.textContent),
      ['B', 'A'],
      m.status(),
    );
    await m.go();
    assert.equal(m.requests.length, 1);
    m.w.close();
  }
  const pic = group(
    '0',
    '<div class="answerBg"><span class="num_option">A</span><span class="answer_p"><img src="/test.jpg?secret=test"></span></div><div class="answerBg"><span class="num_option">B</span><span class="answer_p">乙</span></div>',
  );
  const visual = fresh(pic, { picks: ['A'] });
  const img = visual.d.querySelector('img');
  for (const [k, value] of Object.entries({ naturalWidth: 20, naturalHeight: 20, complete: true }))
    Object.defineProperty(img, k, { value });
  visual.w.HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {}, fillRect() {} });
  visual.w.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/jpeg;base64,AAAA';
  for (const row of visual.d.querySelectorAll('.answerBg')) row.onclick = () => row.classList.add('check_answer');
  await visual.go();
  assert.equal(visual.requests.length, 0, visual.status());
  visual.$('#visionUrl').value = 'https://image.example/v1';
  visual.$('#visionUrl').oninput();
  visual.$('#visionKey').value = 'vision-test';
  visual.$('#visionModel').value = 'vModel';
  visual.$('#visionSave').click();
  await visual.go();
  assert.equal(visual.requests.length, 1, visual.status());
  const req = visual.requests[0];
  assert.equal(req.auth, 'Bearer vision-test');
  assert.equal(req.url, 'https://image.example/v1/chat/completions');
  assert.equal(req.data.model, 'vModel');
  assert.equal(req.data.messages[1].content[2].type, 'image_url');
  assert.ok(!JSON.stringify(req.data).includes('secret'));
  assert.ok(visual.d.querySelector('.check_answer'));
  visual.w.close();
  console.log('PASS grouped questions, invalid response, isolated image model, no raw source URL');
  const c = mount('<iframe></iframe>'),
    doc = c.d.querySelector('iframe').contentDocument;
  doc.body.innerHTML = chapter('命中', 1) + chapter('缺失', 2) + '<button type="submit">提交</button>';
  let submitted = false;
  doc.querySelector('button').onclick = () => (submitted = true);
  await c.start();
  assert.deepEqual(
    [...doc.querySelectorAll('input:checked')].map((e) => e.value),
    ['A', 'B'],
  );
  assert.equal(c.requests.filter((r) => r.messages).length, 1);
  assert.equal(c.requests.filter((r) => r.op === 'publish').length, 0);
  assert.equal(c.requests.filter((r) => r.op === 'lookup_batch').flatMap((r) => r.items).length, 2);
  const len = c.requests.length;
  await c.advance(3);
  assert.equal(c.requests.length, len);
  assert.ok(!submitted);
  doc.body.innerHTML =
    chapter('命中', 1).replace(
      '</ul>',
      '</ul><div class="Py_answer"><span>我的答案：B</span><span>正确答案：A</span></div>',
    ) + chapter('缺失', 2).replace('</ul>', '</ul><div class="Py_answer"><span>我的答案：B</span></div>');
  await c.advance(2);
  const pub = c.requests.find((r) => r.op === 'publish');
  assert.equal(pub.items.length, 1);
  assert.equal(pub.items[0].rightAnswerContent, 'A');
  await c.advance(3);
  assert.equal(c.requests.filter((r) => r.op === 'publish').length, 1);
  c.w.close();
  const v = mount(
    '<video></video><audio></audio><div class="posCatalog_active"><input class="jobUnfinishCount" value="0"><button onclick="getTeacherAjax()">第一节</button></div><button id="next" onclick="getTeacherAjax()">第二节</button>',
  );
  const video = media(v.d.querySelector('video')),
    audio = media(v.d.querySelector('audio'));
  let jumps = 0;
  v.d.querySelector('#next').onclick = () => jumps++;
  v.$('#speed').value = '1.5';
  await v.start();
  assert.equal(video.paused, false);
  assert.equal(v.d.querySelector('video').playbackRate, 1.5);
  video.ended = true;
  video.paused = true;
  await v.advance(2);
  assert.equal(audio.paused, false);
  audio.ended = true;
  audio.paused = true;
  await v.advance(2);
  await v.advance(6);
  assert.equal(jumps, 1);
  v.w.close();
  const p = mount(
    '<div class="swiper-container"><div class="swiper-slide swiper-slide-active"></div><div class="swiper-slide"></div><button class="swiper-button-next"></button></div>',
  );
  p.d.querySelector('button').onclick = () =>
    p.d.querySelectorAll('.swiper-slide').forEach((el) => el.classList.toggle('swiper-slide-active'));
  p.$('#pageWait').value = 5;
  await p.start();
  await p.advance(6);
  assert.ok(p.d.querySelectorAll('.swiper-slide')[1].classList.contains('swiper-slide-active'));
  await p.start();
  p.w.close();
  const vq = mount(
    '<video></video><div class="ans-videoquiz"><div class="tkItem_title">命中弹题</div><div class="ans-videoquiz-opt"><label><input type="radio" name="q">A. 甲</label><label><input type="radio" name="q">B. 乙</label></div><button id="videoquiz-submit">提交</button></div>',
  );
  const vm = media(vq.d.querySelector('video'));
  await vq.start();
  assert.ok(vq.d.querySelector('input').checked, vq.status());
  assert.ok(vm.paused);
  vq.w.close();
  const face = mount('<div class="chapterVideoFaceMaskDiv"></div><video></video>');
  const blocked = media(face.d.querySelector('video'));
  await face.start();
  assert.ok(blocked.paused);
  assert.match(face.status(), /本人验证/);
  face.w.close();
  const opts =
    '<input type="hidden" name="type123" value="0"><div class="stem_answer"><div class="answerBg"><span class="num_option">A</span><span class="answer_p">苹果</span></div><div class="answerBg"><span class="num_option">B</span><span class="answer_p">雪梨</span></div></div>';
  for (const mode of ['preview', 'test/reVersionTestStartNew']) {
    const exam = mount(
      '<div class="questionLi">' +
        (mode === 'preview'
          ? '<h3>1. (单选题, 2分)</h3><p>命中整卷</p>'
          : '<div class="splitS-left"><h3 class="mark_name">逐题</h3></div>') +
        opts +
        '</div>',
      '/exam-ans/exam/' + mode,
    );
    for (const row of exam.d.querySelectorAll('.answerBg'))
      row.onclick = () => row.classList.add('check_answer_01');
    await exam.go();
    assert.equal(exam.d.querySelector('.check_answer_01 .num_option').textContent, mode === 'preview' ? 'A' : 'B');
    exam.w.close();
  }
  const mobile = mount(
    '<div class="question-item single-choice"><div class="question-name"><span class="html-content-box">命中随堂</span></div><div class="option-result">甲</div><div class="option-result">乙</div></div>',
    '/page/quiz/stu/answerQuestion2',
  );
  mobile.d.querySelector('.option-result').onclick = (e) => e.target.classList.add('active');
  await mobile.start();
  assert.ok(mobile.d.querySelector('.active'), mobile.status());
  mobile.w.close();
  const blank = mount(
    '<div class="questionLi" typename="填空题"><h3>填空测试</h3><div class="stem_answer"><input type="text"><input type="text"></div></div>',
    '/mooc2/exam/preview',
  );
  await blank.go();
  assert.deepEqual(
    [...blank.d.querySelectorAll('.stem_answer input')].map((el) => el.value),
    ['甲', '乙'],
    blank.status(),
  );
  assert.equal(blank.requests.length, 1);
  assert.ok(blank.requests[0].messages);
  blank.w.close();
  const edit = mount(
    '<div class="questionLi"><h3>填空新版</h3><input type="hidden" name="type77" value="4"><div class="stem_answer"><div class="InpDIV" contenteditable="true"></div><div class="InpDIV" contenteditable="true"></div></div></div>',
    '/exam-ans/exam/test/reVersionTestStartNew',
  );
  await edit.go();
  assert.deepEqual(
    [...edit.d.querySelectorAll('.InpDIV')].map((el) => el.textContent),
    ['甲', '乙'],
    edit.status(),
  );
  assert.equal(edit.requests.length, 1);
  await edit.go();
  assert.equal(edit.requests.length, 1);
  edit.w.close();
  for (const mutation of ['next', 'manual', 'hidden', 'newTitle']) {
    const flip = mount(
      '<div class="questionLi"><h3>第一题</h3>' + opts + '</div>',
      '/exam-ans/exam/test/reVersionTestStartNew',
    );
    let writes = 0;
    for (const row of flip.d.querySelectorAll('.answerBg'))
      row.onclick = () => {
        writes++;
        row.classList.add('check_answer_01');
      };
    const base = flip.w.GM_xmlhttpRequest;
    flip.w.GM_xmlhttpRequest = (req) => {
      const out = base(req);
      if (JSON.parse(req.data).messages) {
        const root = flip.d.querySelector('.questionLi');
        if (mutation === 'next') root.replaceWith(root.cloneNode(true));
        if (mutation === 'manual') root.querySelector('.answerBg').classList.add('check_answer_01');
        if (mutation === 'hidden') root.style.display = 'none';
        if (mutation === 'newTitle') root.querySelector('h3').textContent = '下一题';
      }
      return out;
    };
    await flip.go();
    assert.equal(flip.requests.length, 2, flip.status());
    assert.equal(writes, 0, mutation + ' ' + flip.status());
    flip.w.close();
  }
  const outer = mount('<iframe src="/mooc2/exam/preview"></iframe>'),
    nested = outer.d.querySelector('iframe').contentDocument;
  nested.open();
  nested.write('<body><div class="questionLi"><h3>命中整卷</h3>' + opts + '</div></body>');
  nested.close();
  await outer.start();
  assert.equal(outer.requests.length, 0, '课程页不可操作考试');
  outer.w.close();
  const singles = mount(
    ['命中一', '命中二']
      .map((q, i) => '<div class="questionLi" ' + (i ? 'hidden' : '') + '><h3>' + q + '</h3>' + opts + '</div>')
      .join(''),
    '/mooc-ans/exam/test/reVersionTestStartNew',
  );
  for (const row of singles.d.querySelectorAll('.answerBg'))
    row.onclick = () => row.classList.add('check_answer_01');
  await singles.go();
  assert.equal(singles.d.querySelectorAll('.check_answer_01').length, 1);
  assert.equal(singles.requests.length, 1);
  const [a, b] = singles.d.querySelectorAll('.questionLi');
  a.hidden = true;
  b.hidden = false;
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(singles.$('#log').textContent, '');
  assert.equal(singles.$('#go').disabled, false);
  await singles.go();
  assert.equal(singles.d.querySelectorAll('.check_answer_01').length, 2);
  singles.w.close();
  const reading = mount(
    '<div class="questionLi"><input name="type1" value="15" type="hidden"><h3>文章段落</h3><div class="readComprehensionQues"><div class="readingItem1" qtype="0"><div class="reader_answer_tit">命中小题</div>' +
      opts +
      '</div></div></div>',
    '/mooc2/exam/preview',
  );
  for (const row of reading.d.querySelectorAll('.answerBg'))
    row.onclick = () => row.classList.add('check_answer_01');
  await reading.go();
  assert.equal(
    JSON.parse(reading.requests[0].messages[1].content).question,
    '文章段落 命中小题',
    reading.status(),
  );
  assert.ok(reading.d.querySelector('.check_answer_01'));
  reading.w.close();
  console.log(
    'PASS exam switch, manual selection, hidden, new title, exam iframe isolation, input + contenteditable multiple blanks',
  );
  console.log(
    'PASS iframe quiz bank + AI, no submit, official-only sync, playback, next chapter, timed slide, pop quiz, pause on verification, both exam layouts and mobile',
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
