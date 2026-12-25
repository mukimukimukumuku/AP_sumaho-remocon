// スマホリモコン v0.5（画面操作版）の動作テスト：古い携帯の受付（engine.html）と操作する側のページ（screen.html）を jsdom 上で同時に動かす
// 使い方: node test-v0.5.js /path/to/repo
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const nodeCrypto = require('crypto');

const repo = process.argv[2];
const core = fs.readFileSync(path.join(repo, 'screen-core.js'), 'utf8');
const inline = html => html.replace('<script src="peerjs.min.js"></script>', '').replace('<script src="qrcode.js"></script>', '').replace('<script src="screen-core.js"></script>', '<script>' + core + '</script>');
const engineHtml = inline(fs.readFileSync(path.join(repo, 'android/app/src/main/assets/engine.html'), 'utf8'));
const screenHtml = inline(fs.readFileSync(path.join(repo, 'screen.html'), 'utf8'));
const setupHtml = inline(fs.readFileSync(path.join(repo, 'android/app/src/main/assets/setup.html'), 'utf8'));
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

/* ---- PeerJS の代わり ---- */
const registry = new Map(); let anon = 0;
const net = { remoteIp: '203.0.113.5' };
class Emitter { constructor(){ this.h = {}; } on(e, f){ (this.h[e] = this.h[e] || []).push(f); return this; } emit(e, ...a){ (this.h[e] || []).forEach(f => f(...a)); } }
class FakeConn extends Emitter {
  constructor(peerId){ super(); this.peer = peerId; this.other = null; this.open = false; this.closed = false;
    this.peerConnection = { getStats: async () => { const m = new Map(); m.set('T', { type:'transport', selectedCandidatePairId:'P' }); m.set('P', { type:'candidate-pair', remoteCandidateId:'R', state:'succeeded', nominated:true }); m.set('R', { type:'remote-candidate', id:'R', address: net.remoteIp }); return m; } }; }
  send(d){ if (this.closed) return; const o = this.other; setTimeout(() => o.emit('data', JSON.parse(JSON.stringify(d))), 1); }
  close(){ if (this.closed) return; this.closed = true; this.other.closed = true; setTimeout(() => { this.emit('close'); this.other.emit('close'); }, 1); }
}
class FakeCall extends Emitter {
  constructor(peerId, stream){ super(); this.peer = peerId; this.stream = stream; }
  answer(){ const s = this.stream; setTimeout(() => this.emit('stream', s), 1); }
  close(){ this.closed = true; }
}
const peerOpts = [];
class FakePeer extends Emitter {
  constructor(id, opts){
    super();
    if (typeof id === 'object'){ opts = id; id = undefined; }
    peerOpts.push(opts || {});
    this.id = id || ('anon-' + (++anon)); this.open = false; this.destroyed = false; this.disconnected = false;
    setTimeout(() => { if (registry.has(this.id)) { this.emit('error', { type:'unavailable-id' }); return; } registry.set(this.id, this); this.open = true; this.emit('open', this.id); }, 1);
  }
  connect(id){
    const a = new FakeConn(id);
    setTimeout(() => {
      const t = registry.get(id);
      if (!t) { this.emit('error', { type:'peer-unavailable' }); return; }
      const b = new FakeConn(this.id); a.other = b; b.other = a;
      t.emit('connection', b);
      setTimeout(() => { a.open = b.open = true; a.emit('open'); b.emit('open'); }, 1);
    }, 1);
    return a;
  }
  call(id, stream){ const t = registry.get(id); const inc = new FakeCall(this.id, stream); setTimeout(() => t.emit('call', inc), 1); return new FakeCall(id, stream); }
  destroy(){ if (registry.get(this.id) === this) registry.delete(this.id); this.destroyed = true; this.open = false; }
  reconnect(){}
}

function base(w){
  w.Peer = FakePeer;
  Object.defineProperty(w, 'crypto', { value: nodeCrypto.webcrypto, configurable: true });
  w.TextEncoder = TextEncoder;
}

/* ---- 古い携帯（アプリの中の受付） ---- */
function makeDevice(opt){
  opt = opt || {};
  const calls = [];
  const state = { control:true, engine:true, projection:true, shotOk:false, source:'projection', active:false, listening:true, keepAwake:true, autoProjection:false, tailnetOnly:!!opt.tailnetOnly, locked:false, screenOn:true, sdk:29, device:'Test Phone（Android 10）', w:1080, h:2340 };
  const N = {
    status: () => JSON.stringify(state), creds: () => JSON.stringify({ room: opt.room || 'ABCD2345', pass:'PQRS6789' }),
    note: s => calls.push(['note', s]), setActive: (on, fps) => { state.active = on; calls.push(['active', on, fps]); },
    tap: (x, y) => { calls.push(['tap', x, y]); return state.control; }, longPress: (x, y) => { calls.push(['long', x, y]); return true; },
    swipe: (a, b, c, d, ms) => { calls.push(['swipe', a, b, c, d, ms]); return true; }, key: k => { calls.push(['key', k]); return true; },
    text: s => { calls.push(['text', s]); return s !== 'NOFOCUS'; }, wake: () => calls.push(['wake']),
    apps: () => JSON.stringify([{ pkg:'com.android.settings', name:'設定' }, { pkg:'com.example.camera', name:'カメラ' }]),
    launch: p => { calls.push(['launch', p]); return true; }
  };
  let seq = 0;
  const vc = new VirtualConsole(); vc.on('jsdomError', e => { if (!/Not implemented/.test(e.message)) console.error('jsdomError', e.message); });
  const dom = new JSDOM(engineHtml, { url:'https://appassets.androidplatform.net/assets/engine.html', runScripts:'dangerously', pretendToBeVisual:true, virtualConsole:vc,
    beforeParse(w){
      base(w); w.Native = N; w.SC_TIMES = { open:300, retry:200 };
      w.HTMLCanvasElement.prototype.getContext = () => ({ drawImage(){ calls.push(['draw']); } });
      w.HTMLCanvasElement.prototype.captureStream = function(){ return { kind:'canvas-stream' }; };
      w.createImageBitmap = async () => ({ width: 480, height: 1040, close(){} });
      w.fetch = async () => { seq++; return { status: 200, headers: { get: () => String(seq) }, blob: async () => ({}) }; };
    } });
  return { w: dom.window, calls, state };
}

/* ---- 操作する側のページ ---- */
function makeRemote(hash){
  const vc = new VirtualConsole(); vc.on('jsdomError', e => { if (!/Not implemented/.test(e.message)) console.error('jsdomError', e.message); });
  const dom = new JSDOM(screenHtml, { url:'https://mukimukimukumuku.github.io/AP_sumaho-remocon/screen.html' + (hash || ''), runScripts:'dangerously', pretendToBeVisual:true, virtualConsole:vc,
    beforeParse(w){
      base(w); w.SC_TIMES = { wait:600 };
      w.HTMLMediaElement.prototype.play = () => Promise.resolve();
      Object.defineProperty(w.HTMLVideoElement.prototype, 'videoWidth', { get(){ return this.srcObject ? 480 : 0; }, configurable:true });
      Object.defineProperty(w.HTMLVideoElement.prototype, 'videoHeight', { get(){ return this.srcObject ? 1040 : 0; }, configurable:true });
    } });
  const w = dom.window;
  w.document.getElementById('scr').getBoundingClientRect = () => ({ left:0, top:100, width:400, height:600 });
  return w;
}

let pass = 0, fail = 0;
function check(name, cond, extra){ if (cond){ pass++; console.log('  合格 ' + name); } else { fail++; console.log('  不合格 ' + name + (extra ? ' : ' + extra : '')); } }
const txt = (w, id) => w.document.getElementById(id).textContent;
const hidden = (w, id) => w.document.getElementById(id).classList.contains('hide');
const click = (w, id) => w.document.getElementById(id).click();
async function login(w, room, pw, tail){
  w.document.getElementById('inRoom').value = room; w.document.getElementById('inPass').value = pw;
  if (tail) w.document.getElementById('inTail').checked = true;
  click(w, 'go'); await tick(80);
}
function pointer(w, type, x, y){ const e = new w.MouseEvent(type, { clientX:x, clientY:y, bubbles:true, cancelable:true }); w.document.getElementById('scr').dispatchEvent(e); }

(async () => {
  const SC = require(path.join(repo, 'screen-core.js'));
  console.log('1. 共通部分');
  check('Tailscale の住所を見分ける', SC.isTailnet('100.64.0.1') && SC.isTailnet('100.127.255.254') && !SC.isTailnet('100.63.0.1') && !SC.isTailnet('100.128.0.1') && !SC.isTailnet('192.168.1.2') && !SC.isTailnet(''));
  const r = SC.toRatio(200, 400, { left:0, top:100, width:400, height:600 }, 480, 1040);
  check('表示の中の点を、古い携帯の画面の割合にする（左右の余白を考える）', r && Math.abs(r.x - 0.5) < 0.001 && Math.abs(r.y - 0.5) < 0.001, JSON.stringify(r));
  check('映像の外の点は無視する', SC.toRatio(5, 400, { left:0, top:100, width:400, height:600 }, 480, 1040) === null);
  check('短く触れるとタップ', SC.gesture({x:.5,y:.5}, {x:.505,y:.5}, 120).t === 'tap');
  check('長く押すと長押し', SC.gesture({x:.5,y:.5}, {x:.5,y:.5}, 900).t === 'long');
  check('動かすとスワイプ', (g => g.t === 'swipe' && g.ms === 300)(SC.gesture({x:.5,y:.8}, {x:.5,y:.2}, 300)));
  check('QR の URL を作って読める', (j => j && j.room === 'ABCD2345' && j.pass === 'PQRS6789')(SC.parseJoin('#' + SC.joinUrl('abcd2345', 'pqrs6789').split('#')[1])));
  check('Tailscale の中だけのときは外の中継を使わない', JSON.stringify(SC.peerOptions(true)) === '{"config":{"iceServers":[]}}' && JSON.stringify(SC.peerOptions(false)) === '{}');

  console.log('2. 古い携帯の受付と、操作する側からのつなぎ方');
  const d = makeDevice();
  await tick(30);
  check('受付が始まる', d.calls.some(c => c[0] === 'note' && /受付中/.test(c[1])));
  const bad = makeRemote();
  await login(bad, 'ABCD2345', 'ZZZZZZZZ');
  check('違う合言葉では入れない', /合言葉が違います/.test(txt(bad, 'err')) && hidden(bad, 'panel'), txt(bad, 'err'));
  const rm = makeRemote();
  await login(rm, 'abcd2345', 'pqrs6789');
  check('正しい合言葉（小文字でも）でつながる', !hidden(rm, 'panel'), txt(rm, 'err'));
  check('古い携帯は画面を送り始める', d.calls.some(c => c[0] === 'active' && c[1] === true) && d.calls.some(c => c[0] === 'draw'));
  await tick(400);
  check('操作する側に画面が届く', rm.document.getElementById('scr').srcObject && rm.document.getElementById('scr').srcObject.kind === 'canvas-stream');
  const other = makeRemote();
  await login(other, 'ABCD2345', 'PQRS6789');
  check('2台目は断られる', /ほかの端末/.test(txt(other, 'err')), txt(other, 'err'));

  console.log('3. 操作');
  pointer(rm, 'pointerdown', 200, 400); await tick(5); pointer(rm, 'pointerup', 200, 400); await tick(20);
  const tap = d.calls.find(c => c[0] === 'tap');
  check('画面に触れると、同じ場所をタップする', tap && Math.abs(tap[1] - 0.5) < 0.01 && Math.abs(tap[2] - 0.5) < 0.01, JSON.stringify(tap));
  pointer(rm, 'pointerdown', 200, 600); await tick(5); pointer(rm, 'pointerup', 200, 200); await tick(20);
  check('指を動かすとスワイプする', d.calls.some(c => c[0] === 'swipe' && c[2] > c[4]));
  click(rm, 'kBack'); click(rm, 'kHome'); click(rm, 'kRecent'); await tick(20);
  check('戻る・ホーム・最近', ['back','home','recents'].every(k => d.calls.some(c => c[0] === 'key' && c[1] === k)));
  click(rm, 'kApps'); await tick(30);
  const appBtns = Array.from(rm.document.querySelectorAll('#apps button'));
  check('アプリの一覧が出る', !hidden(rm, 'apps') && appBtns.some(b => b.textContent === 'カメラ'));
  appBtns.find(b => b.textContent === 'カメラ').click(); await tick(20);
  check('一覧から選ぶとアプリを開く', d.calls.some(c => c[0] === 'launch' && c[1] === 'com.example.camera') && hidden(rm, 'apps'));
  click(rm, 'kText'); rm.document.getElementById('tx').value = 'こんにちは'; click(rm, 'txGo'); await tick(20);
  check('文字を送る', d.calls.some(c => c[0] === 'text' && c[1] === 'こんにちは'));
  rm.document.getElementById('tx').value = 'NOFOCUS'; click(rm, 'txGo'); await tick(20);
  check('入力欄が選ばれていないときは、そう出る', /入力欄をタップ/.test(txt(rm, 'state')), txt(rm, 'state'));
  click(rm, 'kWake'); await tick(20);
  check('画面を起こす', d.calls.some(c => c[0] === 'wake'));
  click(rm, 'kFps'); await tick(20);
  check('なめらかさを変える', d.calls.some(c => c[0] === 'active' && c[2] === 12) && /なめらか$/.test(txt(rm, 'kFps')), txt(rm, 'kFps'));

  console.log('4. 古い携帯の様子を知らせる');
  d.state.locked = true; await tick(2100);
  check('ロックされたら知らせる', /ロックされています/.test(txt(rm, 'state')), txt(rm, 'state'));
  d.state.locked = false; d.state.screenOn = false; await tick(2100);
  check('画面が消えたら知らせる', /画面が消えています/.test(txt(rm, 'state')), txt(rm, 'state'));
  d.state.screenOn = true; d.state.projection = false; d.state.source = 'none'; await tick(2100);
  check('画面の共有が止まったら知らせる', /画面の共有」が止まっています/.test(txt(rm, 'state')), txt(rm, 'state'));
  d.state.projection = true; d.state.source = 'projection'; await tick(2100);
  check('戻ったら、送っている表示に戻る', /画面を送っています/.test(txt(rm, 'state')), txt(rm, 'state'));
  d.state.control = false;
  pointer(rm, 'pointerdown', 200, 400); await tick(5); pointer(rm, 'pointerup', 200, 400); await tick(30);
  check('ユーザー補助がオフのときは、そう出る', /ユーザー補助/.test(txt(rm, 'state')), txt(rm, 'state'));
  d.state.control = true;

  console.log('5. 切る・つなぎ直す');
  click(rm, 'kMore'); click(rm, 'kBye'); await tick(40);
  check('切ると最初の画面に戻る', !hidden(rm, 'login') && hidden(rm, 'panel'));
  check('古い携帯は画面を送るのをやめる', d.calls.filter(c => c[0] === 'active').pop()[1] === false);
  check('切っても受付は続く（画面の共有も止めない）', registry.has(SC.peerId('ABCD2345')));
  await login(rm, 'ABCD2345', 'PQRS6789');
  check('もう一度つなげる', !hidden(rm, 'panel'), txt(rm, 'err'));

  console.log('6. QR で開く');
  click(rm, 'kMore'); click(rm, 'kBye'); await tick(40);
  const q = makeRemote('#r=ABCD2345&p=PQRS6789');
  await tick(100);
  check('QR の URL で開くと自動でつながり、アドレスから合言葉を消す', !hidden(q, 'panel') && !/p=/.test(q.location.href), q.location.href);

  console.log('7. Tailscale の中だけ');
  const t = makeDevice({ tailnetOnly:true, room:'TTTT2345' });
  await tick(20);
  check('古い携帯は外の中継を使わない設定で受付する', peerOpts.some(o => o.config && o.config.iceServers && o.config.iceServers.length === 0));
  const rt = makeRemote(); net.remoteIp = '203.0.113.9';
  await login(rt, 'TTTT2345', 'PQRS6789');
  check('Tailscale の外からは断る', /Tailscale の中だけ/.test(txt(rt, 'err')) && hidden(rt, 'panel'), txt(rt, 'err'));
  net.remoteIp = '100.101.102.103';
  await login(rt, 'TTTT2345', 'PQRS6789', true);
  check('Tailscale の中からはつながる', !hidden(rt, 'panel'), txt(rt, 'err'));

  console.log('8. 古い携帯の設定画面');
  const st = { control:false, engine:false, projection:false, shotOk:false, source:'none', active:false, listening:false, keepAwake:true, autoProjection:false, tailnetOnly:false, sdk:29, device:'Test' };
  const flags = [];
  const sdom = new JSDOM(setupHtml, { url:'https://appassets.androidplatform.net/assets/setup.html', runScripts:'dangerously', pretendToBeVisual:true,
    beforeParse(w){ base(w); w.qrcode = require('qrcode-generator'); w.Native = { status: () => JSON.stringify(st), creds: () => JSON.stringify({ room:'ABCD2345', pass:'PQRS6789' }), log: () => '', setFlag: (k, v) => { flags.push([k, v]); st[k] = v; }, openAccessibility(){}, openBattery(){}, startProjection(){ flags.push(['proj']); }, stopProjection(){}, renew(){} }; } });
  const s = sdom.window; await tick(20);
  check('準備ができていないと「まだ準備中」と出る', /まだ準備中/.test(txt(s, 'sum')));
  check('部屋番号・合言葉と QR が出る', txt(s, 'room') === 'ABCD2345' && /<svg/.test(s.document.getElementById('qr').innerHTML));
  check('Android 10 以下では、共有を始める必要があると出る', /共有を始めないと/.test(txt(s, 'n3')));
  click(s, 'b2'); click(s, 'b3'); await tick(10);
  check('受付と画面の共有のボタンが働く', flags.some(f => f[0] === 'listening' && f[1] === true) && flags.some(f => f[0] === 'proj'));
  st.control = st.engine = st.projection = true; await tick(2100);
  check('全部そろうと「準備できています」', /準備できています/.test(txt(s, 'sum')), txt(s, 'sum'));

  console.log('\n結果: 合格 ' + pass + ' / ' + (pass + fail));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
