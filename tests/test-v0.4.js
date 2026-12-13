// スマホリモコン v0.4（QR・戻る・つなぎ直し・高画質の録画・カメラのエラーを日本語で）の動作テスト（jsdom 上で、見られる側と操作する側の2画面を同時に動かす）
// 使い方: node test-v0.4.js /path/to/index.html
'use strict';
const fs = require('fs');
const { JSDOM, VirtualConsole } = require('jsdom');
const nodeCrypto = require('crypto');
const qrlib = require('qrcode-generator');
const fault = { hang: 0 };

const file = process.argv[2];
const html = fs.readFileSync(file, 'utf8');
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

/* ---- PeerJS の代わり（同じプロセス内でつなぐ） ---- */
const registry = new Map();
let anon = 0;
class Emitter {
  constructor(){ this.h = {}; }
  on(e, f){ (this.h[e] = this.h[e] || []).push(f); return this; }
  emit(e, ...a){ (this.h[e] || []).forEach(f => f(...a)); }
}
class FakeConn extends Emitter {
  constructor(peerId){ super(); this.peer = peerId; this.other = null; this.open = false; this.closed = false; }
  send(d){ if (this.closed) return; const o = this.other; setTimeout(() => o.emit('data', d), 1); }
  close(){ if (this.closed) return; this.closed = true; this.other.closed = true; setTimeout(() => { this.emit('close'); this.other.emit('close'); }, 1); }
}
class FakeCall extends Emitter {
  constructor(peerId, stream){ super(); this.peer = peerId; this.stream = stream; this.other = null; }
  answer(){ const s = this.stream; setTimeout(() => this.emit('stream', s), 1); }
  close(){ if (this.closed) return; this.closed = true; setTimeout(() => { this.emit('close'); if (this.other) this.other.emit('close'); }, 1); }
}
class FakePeer extends Emitter {
  constructor(id){
    super();
    this.id = id || ('anon-' + (++anon)); this.open = false; this.disconnected = false; this.destroyed = false;
    setTimeout(() => {
      if (registry.has(this.id)) { this.emit('error', { type: 'unavailable-id' }); return; }
      registry.set(this.id, this); this.open = true; this.emit('open', this.id);
    }, 1);
  }
  connect(id){
    const a = new FakeConn(id);
    setTimeout(() => {
      const t = registry.get(id);
      if (!t) { this.emit('error', { type: 'peer-unavailable' }); return; }
      const b = new FakeConn(this.id); a.other = b; b.other = a;
      t.emit('connection', b);
      if (fault.hang > 0) { fault.hang--; return; }
      setTimeout(() => { a.open = b.open = true; a.emit('open'); b.emit('open'); }, 1);
    }, 1);
    return a;
  }
  call(id, stream){
    const out = new FakeCall(id, stream);
    const t = registry.get(id);
    const inc = new FakeCall(this.id, stream); inc.other = out; out.other = inc;
    setTimeout(() => t.emit('call', inc), 1);
    return out;
  }
  destroy(){ if (registry.get(this.id) === this) registry.delete(this.id); this.destroyed = true; this.open = false; }
  disconnect(){ this.disconnected = true; this.open = false; if (registry.get(this.id) === this) registry.delete(this.id); this.emit('disconnected'); }
  reconnect(){ this.disconnected = false; setTimeout(() => { registry.set(this.id, this); this.open = true; this.emit('open', this.id); }, 1); }
}

/* ---- ブラウザ機能の代わり ---- */
const camLog = [];
function makeWindow(hash){
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { if (!/Not implemented/.test(e.message)) console.error('jsdomError', e.message); });
  const dom = new JSDOM(html, {
    url: 'https://example.test/' + hash,
    runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w){
      w.Peer = FakePeer; w.qrcode = qrlib;
      Object.defineProperty(w, 'isSecureContext', { value: !/insecure/.test(hash), configurable: true });
      w.__camFail = []; w.RC_TIMES = { open: 300, rem: 600, retry: 200 };
      Object.defineProperty(w, 'crypto', { value: nodeCrypto.webcrypto, configurable: true });
      w.TextEncoder = TextEncoder;
      let camOpen = 0, micOpen = 0;
      w.__cam = () => camOpen;
      w.__mic = () => micOpen;
      w.__denyMic = false;
      const mkTrack = kind => {
        if (kind === 'video') camOpen++; else micOpen++;
        let live = true;
        return { kind, stop(){ if (!live) return; live = false; if (kind === 'video') camOpen--; else micOpen--; } };
      };
      class FakeStream {
        constructor(tracks){ this.tracks = tracks || []; }
        getTracks(){ return this.tracks.slice(); }
        getVideoTracks(){ return this.tracks.filter(t => t.kind === 'video'); }
        getAudioTracks(){ return this.tracks.filter(t => t.kind === 'audio'); }
      }
      w.MediaStream = FakeStream;
      Object.defineProperty(w.navigator, 'mediaDevices', { value: { getUserMedia: async (c) => {
        if (c && c.audio && w.__denyMic) throw new Error('NotAllowedError');
        if (c && c.video && w.__camFail.length){ const e = new Error('fail'); e.name = w.__camFail.shift(); throw e; }
        const t = [];
        if (c && c.video) t.push(mkTrack('video'));
        if (c && c.audio) t.push(mkTrack('audio'));
        camLog.push('open');
        return new FakeStream(t);
      } }, configurable: true });
      w.__recs = [];
      class FakeRecorder {
        constructor(stream, opt){ this.stream = stream; this.mimeType = (opt && opt.mimeType) || 'video/webm'; this.state = 'inactive'; w.__recs.push(this); }
        static isTypeSupported(t){ return /^video\/webm/.test(t); }
        start(){ this.state = 'recording'; this.ondataavailable && this.ondataavailable({ data: new w.Blob(['x']) }); }
        stop(){ this.state = 'inactive'; setTimeout(() => { this.ondataavailable && this.ondataavailable({ data: new w.Blob(['y']) }); this.onstop && this.onstop(); }, 2); }
      }
      w.MediaRecorder = FakeRecorder;
      Object.defineProperty(w.navigator, 'geolocation', { value: {
        getCurrentPosition: (ok) => setTimeout(() => ok({ coords: { latitude: 34.7812345, longitude: 135.4698765, accuracy: 12.4 } }), 1)
      }, configurable: true });
      w.HTMLMediaElement.prototype.play = () => Promise.resolve();
      Object.defineProperty(w.HTMLVideoElement.prototype, 'videoWidth', { get(){ return this.srcObject ? 1280 : 0; }, configurable: true });
      Object.defineProperty(w.HTMLVideoElement.prototype, 'videoHeight', { get(){ return this.srcObject ? 720 : 0; }, configurable: true });
      w.HTMLCanvasElement.prototype.getContext = () => ({ drawImage(){} });
      w.HTMLCanvasElement.prototype.toBlob = cb => cb({ arrayBuffer: async () => new Uint8Array([255, 216, 255, 224]).buffer });
      let blobN = 0;
      w.URL.createObjectURL = () => 'blob:fake/' + (++blobN);
      w.URL.revokeObjectURL = () => {};
    }
  });
  return dom.window;
}

let pass = 0, fail = 0;
function check(name, cond, extra){
  if (cond) { pass++; console.log('  合格 ' + name); }
  else { fail++; console.log('  不合格 ' + name + (extra ? ' : ' + extra : '')); }
}
const txt = (w, id) => w.document.getElementById(id).textContent;
const hidden = (w, id) => w.document.getElementById(id).classList.contains('hide');
const click = (w, id) => w.document.getElementById(id).click();

async function login(w, room, pw){
  w.document.getElementById('inRoom').value = room;
  w.document.getElementById('inPass').value = pw;
  click(w, 'remConnect');
  await tick(80);
}

(async () => {
  console.log('1. 最初の画面');
  const h = makeWindow('');
  check('最初の画面にボタンが2つ', !hidden(h, 'home') && hidden(h, 'device') && hidden(h, 'remote'));
  click(h, 'goDevice'); await tick(5);
  check('「見られる側」を押すと見られる側の画面', !hidden(h, 'device'));

  console.log('2. 見られる側の受付');
  const d = makeWindow('#device');
  click(d, 'devStart'); await tick(80);
  const room = txt(d, 'devRoom'), pw = txt(d, 'devPass');
  check('部屋番号8文字・合言葉6文字が出る', /^[A-Z0-9]{8}$/.test(room) && /^[A-Z0-9]{6}$/.test(pw), room + '/' + pw);
  check('受付中と出る', /受付中/.test(txt(d, 'devState')), txt(d, 'devState'));
  check('許可の確かめでカメラを開いて閉じた', d.__cam() === 0);
  check('受付中はまだ赤い表示が出ない', !d.document.body.classList.contains('live'));

  console.log('3. 合言葉の確かめ');
  const bad = makeWindow('#remote');
  await login(bad, room, 'ZZZZZZ');
  check('違う合言葉では入れない', /合言葉が違います/.test(txt(bad, 'remErr')) && hidden(bad, 'remPanel'), txt(bad, 'remErr'));
  check('見られる側に断った記録が残る', /断りました/.test(txt(d, 'devLog')));

  const r = makeWindow('#remote');
  await login(r, room.toLowerCase(), pw.toLowerCase());
  check('正しい合言葉（小文字でも）でつながる', !hidden(r, 'remPanel'), txt(r, 'remErr'));
  check('見られる側に「操作されています」と出る', /操作されています/.test(txt(d, 'devState')));

  const other = makeWindow('#remote');
  await login(other, room, pw);
  check('2台目は断られる', /ほかの端末/.test(txt(other, 'remErr')), txt(other, 'remErr'));

  console.log('4. 今いる場所');
  click(r, 'btnLoc'); await tick(40);
  const a = r.document.querySelector('#remLoc a');
  check('Googleマップのリンクが出る', a && a.href === 'https://www.google.com/maps/search/?api=1&query=' + (34.7812345).toFixed(6) + ',' + (135.4698765).toFixed(6), a && a.href);
  check('誤差が出る', /誤差 約12m/.test(txt(r, 'remLoc')), txt(r, 'remLoc'));
  check('見られる側に送った記録', /場所を送りました/.test(txt(d, 'devLog')));

  console.log('5. 写真を撮る');
  click(r, 'btnPhoto'); await tick(1200);
  check('写真が表示される', !hidden(r, 'remShot') && /^blob:/.test(r.document.getElementById('remShot').src));
  check('保存のボタンが出る', !hidden(r, 'remSave'));
  check('撮り終わるとカメラは閉じる', d.__cam() === 0 && !d.document.body.classList.contains('live'));
  check('見られる側に撮った記録', /写真を1枚撮って送りました/.test(txt(d, 'devLog')));

  console.log('6. カメラを見る');
  click(r, 'btnCam'); await tick(60);
  check('操作する側に映像が出る', !hidden(r, 'remVideo') && txt(r, 'btnCam') === 'カメラを止める', txt(r, 'btnCam'));
  check('見られる側は赤い枠と表示が出る', d.document.body.classList.contains('live') && d.document.getElementById('recBanner').classList.contains('on'));
  check('見られる側のタブ名も送信中になる', /送信中/.test(d.document.title));
  click(r, 'btnCam'); await tick(60);
  check('止めると赤い表示が消え、カメラが閉じる', !d.document.body.classList.contains('live') && d.__cam() === 0);
  check('操作する側の映像も消える', hidden(r, 'remVideo') && txt(r, 'btnCam') === 'カメラを見る');

  console.log('7. 録画（音あり）');
  check('カメラを見ていないときは録画ボタンが出ない', hidden(r, 'btnRec'));
  click(r, 'btnCam'); await tick(60);
  check('カメラを見ると「録画開始」が出る', !hidden(r, 'btnRec') && txt(r, 'btnRec') === '録画開始', txt(r, 'btnRec'));
  check('録画前はマイクを開いていない', d.__mic() === 0);
  click(r, 'btnRec'); await tick(60);
  check('録画を始めるとマイクを開く', d.__mic() === 1);
  check('見られる側に「● 録画・録音されています」が出る', txt(d, 'recBanner') === '● 録画・録音されています' && d.document.body.classList.contains('live'), txt(d, 'recBanner'));
  check('見られる側のタブ名が録画中になる', /録画中/.test(d.document.title), d.document.title);
  check('見られる側に録画開始の記録', /録画・録音を始めました/.test(txt(d, 'devLog')));
  const rec1 = r.__recs[r.__recs.length - 1];
  check('操作する側が音つきの映像を録っている', rec1 && rec1.state === 'recording' && rec1.stream.getAudioTracks().length === 1);
  check('操作する側に録画中と出て、ボタンが「録画停止」', /録画中/.test(txt(r, 'remState')) && txt(r, 'btnRec') === '録画停止', txt(r, 'remState'));
  check('録画中もカメラの映像は出たまま', !hidden(r, 'remVideo') && txt(r, 'btnCam') === 'カメラを止める');
  click(r, 'btnRec'); await tick(60);
  const save = r.document.getElementById('remClipSave');
  check('止めると動画と「動画を保存する」が出る', !hidden(r, 'remClipBox') && /^blob:/.test(save.href) && /^sumaho_(hq_)?\d{8}_\d{6}\.webm$/.test(save.download), save.download);
  check('止めるとマイクを閉じ、赤い帯は「カメラを送っています」に戻る', d.__mic() === 0 && txt(d, 'recBanner') === '● カメラを送っています' && d.document.body.classList.contains('live'));
  check('見られる側に録画停止の記録', /録画・録音を止めました/.test(txt(d, 'devLog')));
  check('ボタンは「録画開始」に戻る', txt(r, 'btnRec') === '録画開始');
  click(r, 'btnRec'); await tick(60);
  check('もう一度録画できる', d.__mic() === 1 && r.__recs[r.__recs.length - 1].state === 'recording');
  click(r, 'btnCam'); await tick(60);
  check('録画中にカメラを止めると録画も止まり、マイクも閉じる', d.__mic() === 0 && d.__cam() === 0 && r.__recs[r.__recs.length - 1].state === 'inactive' && hidden(r, 'btnRec'));

  console.log('8. 見られる側で「すべて止める」（録画中）');
  click(r, 'btnCam'); await tick(60);
  click(r, 'btnRec'); await tick(60);
  const before = r.document.getElementById('remClipSave').getAttribute('href');
  click(d, 'devStop'); await tick(60);
  check('録画中でも「すべて止める」でマイクとカメラが閉じる', d.__mic() === 0 && d.__cam() === 0);
  check('切れるまでの録画は操作する側に残る', !hidden(r, 'remClipBox') && r.document.getElementById('remClipSave').getAttribute('href') !== before && r.__recs[r.__recs.length - 1].state === 'inactive');
  check('見られる側のカメラが閉じ、受付も止まる', d.__cam() === 0 && !d.document.body.classList.contains('live') && /止めました/.test(txt(d, 'devState')));
  check('操作する側は切れたと出る', /切れました/.test(txt(r, 'remErr')) && hidden(r, 'remPanel'), txt(r, 'remErr'));

  console.log('9. 合言葉を5回間違えると、しばらく受け付けない');
  click(d, 'devStart'); await tick(80);
  for (let i = 0; i < 5; i++) { const x = makeWindow('#remote'); await login(x, room, 'AAAAA' + i); }
  const late = makeWindow('#remote');
  await login(late, room, pw);
  check('6回目は正しい合言葉でも断られる', /ほかの端末|しばらく/.test(txt(late, 'remErr')), txt(late, 'remErr'));

  console.log('10. 作り直し');
  click(d, 'devStop'); await tick(20);
  click(d, 'devNew'); await tick(5);
  check('作り直すと部屋番号が変わる', txt(d, 'devRoom') !== room);

  console.log('11. マイクが許可されていないとき');
  const d2 = makeWindow('#device'); d2.__denyMic = true;
  d2.document.getElementById('devNew').click(); await tick(5);
  click(d2, 'devStart'); await tick(80);
  check('マイクなしでも受付は始まり、記録に残る', /受付中/.test(txt(d2, 'devState')) && /マイクは許可されていません/.test(txt(d2, 'devLog')), txt(d2, 'devState'));
  const r2 = makeWindow('#remote');
  await login(r2, txt(d2, 'devRoom'), txt(d2, 'devPass'));
  click(r2, 'btnCam'); await tick(60);
  click(r2, 'btnRec'); await tick(60);
  check('録画は断られ、操作する側に理由が出る', /マイクが許可されていません/.test(txt(r2, 'remState')) && txt(r2, 'btnRec') === '録画開始' && !r2.document.getElementById('btnRec').disabled, txt(r2, 'remState'));
  check('見られる側は録画中にならない', txt(d2, 'recBanner') === '● カメラを送っています' && d2.__mic() === 0);

  console.log('12. 録画中に見られる側の画面が隠れたとき');
  d2.__denyMic = false;
  click(r2, 'btnRec'); await tick(60);
  check('（準備）録画中', d2.__mic() === 1);
  Object.defineProperty(d2.document, 'visibilityState', { get: () => 'hidden', configurable: true });
  d2.document.dispatchEvent(new d2.Event('visibilitychange')); await tick(60);
  check('画面が隠れるとマイクとカメラを止める', d2.__mic() === 0 && d2.__cam() === 0 && !d2.document.body.classList.contains('live'));
  check('操作する側の録画も止まって残る', r2.__recs[r2.__recs.length - 1].state === 'inactive' && !hidden(r2, 'remClipBox'));

  console.log('13. 小さな部品');
  check('録画の形式はwebmを先に選ぶ', d.RC.pickType(t => true) === 'video/webm;codecs=vp8,opus' && d.RC.pickType(t => t === 'video/mp4') === 'video/mp4' && d.RC.pickType(() => false) === '');
  check('経過時間の表示', d.RC.mmss(0) === '0:00' && d.RC.mmss(75000) === '1:15' && d.RC.mmss(600000) === '10:00');
  check('ファイル名の日時', /^\d{8}_\d{6}$/.test(d.RC.stamp(Date.now())));

  console.log('14. QRコード（v0.2）');
  const d3 = makeWindow('#device');
  d3.document.getElementById('devNew').click(); await tick(5);
  click(d3, 'devStart'); await tick(80);
  const room3 = txt(d3, 'devRoom'), pw3 = txt(d3, 'devPass');
  const qr = d3.document.getElementById('devQr');
  check('受付を始めるとQRコードが出る', qr && qr.querySelector('svg') && !hidden(d3, 'devQr'));
  check('QRの中身は部屋番号と合言葉入りのURL', qr.dataset.url === 'https://example.test/#remote&r=' + room3 + '&p=' + pw3, qr.dataset.url);
  check('URLの作りと読み取りが合う', JSON.stringify(d3.RC.parseJoin('#remote&r=' + room3 + '&p=' + pw3)) === JSON.stringify({ room: room3, pass: pw3 }) && d3.RC.parseJoin('#remote') === null && d3.RC.parseJoin('#remote&r=A<b&p=1') === null, JSON.stringify(d3.RC.parseJoin('#remote&r=' + room3 + '&p=' + pw3)));

  console.log('15. QRで開くと自動でつながる');
  const r3 = makeWindow('#remote&r=' + room3 + '&p=' + pw3);
  await tick(120);
  check('QRのURLで開くと、入力なしでつながる', !hidden(r3, 'remPanel'), txt(r3, 'remErr'));
  check('合言葉はアドレス欄から消える', r3.location.hash === '#remote', r3.location.hash);
  check('見られる側は操作されていると出る', /操作されています/.test(txt(d3, 'devState')));

  console.log('16. 戻るボタン');
  click(r3, 'remBack'); await tick(40);
  check('操作する側の「戻る」で最初の画面に戻る', !hidden(r3, 'home') && hidden(r3, 'remote'));
  check('戻ると見られる側との接続も切れて、受付中に戻る', /受付中/.test(txt(d3, 'devState')), txt(d3, 'devState'));
  const h2 = makeWindow('#device');
  h2.document.getElementById('devNew').click(); await tick(5);
  click(h2, 'devStart'); await tick(80);
  click(h2, 'devBack'); await tick(20);
  check('見られる側の「戻る」で最初の画面に戻り、受付も止まる', !hidden(h2, 'home') && hidden(h2, 'device') && /止めました/.test(txt(h2, 'devState')), txt(h2, 'devState'));

  console.log('17. 開ききらない接続が残っても、次はつながる（v0.1の不具合）');
  fault.hang = 1;
  const r4 = makeWindow('#remote');
  r4.document.getElementById('inRoom').value = room3; r4.document.getElementById('inPass').value = pw3; click(r4, 'remConnect');
  await tick(80);
  check('つないでいる途中は、どこまで進んだかが出る', /申し込んでいます/.test(txt(r4, 'remErr')), txt(r4, 'remErr'));
  check('見られる側は「使用中」にしない', /受付中/.test(txt(d3, 'devState')), txt(d3, 'devState'));
  await tick(400);
  check('開かない申し込みは見られる側が捨てる', /申し込みを捨てました/.test(txt(d3, 'devLog')));
  await tick(300);
  check('操作する側は止まった所を日本語で出してやめる', /つながりませんでした/.test(txt(r4, 'remErr')) && !r4.document.getElementById('remConnect').disabled, txt(r4, 'remErr'));
  await login(r4, room3, pw3);
  check('もう一度押すと、ちゃんとつながる', !hidden(r4, 'remPanel'), txt(r4, 'remErr'));

  console.log('18. 見られる側のネットが切れたとき');
  click(r4, 'btnCam'); await tick(60);
  check('（準備）カメラ送信中', d3.document.body.classList.contains('live'));
  registry.get('sumaho-remocon-v0-' + room3.toLowerCase()).disconnect(); await tick(20);
  check('赤い表示を消してカメラを閉じる', !d3.document.body.classList.contains('live') && d3.__cam() === 0);
  check('日本語で「自動でつなぎ直します」と出る', /自動でつなぎ直します/.test(txt(d3, 'devState')), txt(d3, 'devState'));
  await tick(300);
  check('しばらくすると自動で受付中に戻る', /受付中/.test(txt(d3, 'devState')), txt(d3, 'devState'));
  await login(makeWindow('#remote'), room3, pw3);
  check('戻ったあと、またつながる', /操作されています/.test(txt(d3, 'devState')), txt(d3, 'devState'));

  console.log('19. エラーは日本語');
  check('networkなどは日本語', d3.RC.errText('network') !== 'network' && /[ぁ-ん]/.test(d3.RC.errText('network')) && d3.RC.errText('peer-unavailable') !== d3.RC.errText('network'), d3.RC.errText('network'));
  check('知らない種類でも日本語', d3.RC.errText('zzz') === 'つながりません');

  console.log('20. 高画質の録画（v0.3）');
  const d5 = makeWindow('#device');
  d5.document.getElementById('devNew').click(); await tick(5);
  click(d5, 'devStart'); await tick(80);
  const r5 = makeWindow('#remote');
  await login(r5, txt(d5, 'devRoom'), txt(d5, 'devPass'));
  click(r5, 'btnCam'); await tick(60);
  click(r5, 'btnRec'); await tick(60);
  const hq = d5.__recs[d5.__recs.length - 1];
  check('古い携帯の中でも、音つきで録っている', hq && hq.state === 'recording' && hq.stream.getAudioTracks().length === 1 && hq.stream.getVideoTracks().length === 1);
  click(r5, 'btnRec'); await tick(120);
  const sv = r5.document.getElementById('remClipSave');
  check('止めると古い携帯の高画質の動画が届く', /高画質の動画です/.test(txt(r5, 'remClipInfo')) && txt(r5, 'remClipSave') === '高画質の動画を保存する' && /^sumaho_hq_\d{8}_\d{6}\.webm$/.test(sv.download), txt(r5, 'remClipInfo'));
  check('届いたことが古い携帯の記録に残る', /操作する側に届きました/.test(txt(d5, 'devLog')), txt(d5, 'devLog'));
  check('古い携帯の画面にも保存リンクが出る', !hidden(d5, 'devClipBox') && /^sumaho_hq_/.test(d5.document.getElementById('devClipSave').download));
  check('録画を止めるとマイクは閉じる', d5.__mic() === 0);
  const sentLog = (txt(d5, 'devLog').match(/高画質の動画を送っています/g) || []).length;
  click(r5, 'remBye'); await tick(60);
  await login(makeWindow('#remote'), txt(d5, 'devRoom'), txt(d5, 'devPass'));
  await tick(400);
  check('届いた動画は、つなぎ直しても送り直さない', (txt(d5, 'devLog').match(/高画質の動画を送っています/g) || []).length === sentLog);
  check('形式の選び方（mp4を先に）', d5.RC.pickHq(t => true) === 'video/mp4;codecs=avc1.42E01E,mp4a.40.2' && d5.RC.pickHq(t => /webm/.test(t)) === 'video/webm;codecs=vp8,opus' && d5.RC.ext('video/mp4') === '.mp4' && d5.RC.ext('video/webm') === '.webm' && d5.RC.mb(1048576 * 2.5) === '2.5');

  console.log('21. カメラが開けないとき（v0.4）');
  const d6 = makeWindow('#device');
  d6.document.getElementById('devNew').click(); await tick(5);
  click(d6, 'devStart'); await tick(80);
  const r6 = makeWindow('#remote');
  await login(r6, txt(d6, 'devRoom'), txt(d6, 'devPass'));
  d6.__camFail.push('NotReadableError', 'NotReadableError');
  click(r6, 'btnCam'); await tick(60);
  check('ほかのアプリが使っているときは、そう出る', /ほかのアプリが古い携帯のカメラを使っています/.test(txt(r6, 'remState')) && !r6.document.getElementById('btnCam').disabled, txt(r6, 'remState'));
  check('古い携帯の記録にも理由が残る', /ほかのアプリ/.test(txt(d6, 'devLog')));
  d6.__camFail.push('NotReadableError', 'NotReadableError');
  click(r6, 'btnPhoto'); await tick(80);
  check('写真のときも理由が出る', /写真を撮れませんでした。ほかのアプリ/.test(txt(r6, 'remState')), txt(r6, 'remState'));
  const nImg = r6.document.querySelectorAll('img').length;
  d6.__camFail.push('OverconstrainedError');
  click(r6, 'btnPhoto'); await tick(1200);
  check('細かい指定で開けないときは、指定なしで開き直して写真が届く', /開き直します/.test(txt(d6, 'devLog')) && /写真を1枚撮って送りました/.test(txt(d6, 'devLog').split('開き直します')[0]), txt(d6, 'devLog'));
  d6.__camFail.push('NotAllowedError');
  click(r6, 'btnCam'); await tick(60);
  check('許可がないときは、許可の場所を出す', /許可されていません/.test(txt(r6, 'remState')), txt(r6, 'remState'));
  check('許可がないときは開き直さない', d6.__camFail.length === 0 && d6.__cam() === 0);
  Object.defineProperty(d6.document, 'visibilityState', { get: () => 'hidden', configurable: true });
  click(r6, 'btnCam'); await tick(60);
  check('古い携帯の画面が隠れているときは、そう出る', /画面が消えている/.test(txt(r6, 'remState')), txt(r6, 'remState'));
  const d7 = makeWindow('#device-insecure');
  click(d7, 'goDevice'); await tick(5);
  click(d7, 'devStart'); await tick(80);
  check('https でないときは、受付の前に理由を出す', /https/.test(txt(d7, 'devState')) && !d7.document.getElementById('devStart').disabled, txt(d7, 'devState'));
  check('題名は v0.4', /v0\.4/.test(d7.document.title));

  console.log('\n結果: 合格 ' + pass + ' / ' + (pass + fail));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
