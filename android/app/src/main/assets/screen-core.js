/* スマホリモコン 画面操作版の共通部分（古い携帯のアプリと、操作する側のページで同じものを使います） */
var SC = (function(){
  var ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  var PREFIX = 'sumaho-screen-v0-';
  var PAGE = 'https://mukimukimukumuku.github.io/AP_sumaho-remocon/screen.html';
  function randCode(n){
    var a = new Uint32Array(n); crypto.getRandomValues(a);
    var s = ''; for (var i=0;i<n;i++) s += ABC[a[i] % ABC.length]; return s;
  }
  function norm(s){ return String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,''); }
  function peerId(room){ return PREFIX + norm(room).toLowerCase(); }
  function hex(buf){ return Array.from(new Uint8Array(buf)).map(function(b){return b.toString(16).padStart(2,'0');}).join(''); }
  async function mac(pass, nonce){
    var enc = new TextEncoder();
    var key = await crypto.subtle.importKey('raw', enc.encode(norm(pass)), {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
    return hex(await crypto.subtle.sign('HMAC', key, enc.encode(nonce)));
  }
  function same(a,b){ if (typeof a!=='string'||typeof b!=='string'||a.length!==b.length) return false; var d=0; for (var i=0;i<a.length;i++) d |= a.charCodeAt(i)^b.charCodeAt(i); return d===0; }
  /* 合言葉の間違いが続いたら、しばらく受け付けない */
  function Guard(max, lockMs){ this.max = max; this.lockMs = lockMs; this.fails = 0; this.until = 0; }
  Guard.prototype.locked = function(now){ return now < this.until; };
  Guard.prototype.fail = function(now){ this.fails++; if (this.fails >= this.max){ this.until = now + this.lockMs; this.fails = 0; } };
  Guard.prototype.ok = function(){ this.fails = 0; };
  /* QRコードのURL。合言葉は # の後ろなので、サーバーには送られません */
  function joinUrl(room, pass){ return PAGE + '#r=' + norm(room) + '&p=' + norm(pass); }
  function parseJoin(hash){
    var m = /^#r=([A-Za-z0-9]+)&p=([A-Za-z0-9]+)$/.exec(String(hash||''));
    return m ? { room: norm(m[1]), pass: norm(m[2]) } : null;
  }
  /* Tailscale の住所（100.64.0.0〜100.127.255.255）か */
  function isTailnet(ip){
    var m = /^100\.(\d+)\.\d+\.\d+$/.exec(String(ip||''));
    return !!m && Number(m[1]) >= 64 && Number(m[1]) <= 127;
  }
  /* Tailscale の中だけで通すときは、外の中継を使わない（同じ Tailscale につながった機器どうしだけで直通にする） */
  function peerOptions(tailnetOnly){ return tailnetOnly ? { config: { iceServers: [] } } : {}; }
  /* いま使っている直通の相手の住所を調べる（分からなければ ''） */
  async function remoteAddr(pc){
    if (!pc || !pc.getStats) return '';
    var st = await pc.getStats(), pair = null, cands = {};
    st.forEach(function(r){
      if (r.type === 'transport' && r.selectedCandidatePairId) pair = st.get(r.selectedCandidatePairId) || pair;
      if (r.type === 'candidate-pair' && (r.nominated || r.selected) && r.state === 'succeeded' && !pair) pair = r;
      if (r.type === 'remote-candidate') cands[r.id] = r;
    });
    if (!pair) return '';
    var c = cands[pair.remoteCandidateId] || st.get(pair.remoteCandidateId);
    return c ? String(c.address || c.ip || '') : '';
  }
  /* 画面の上の位置（表示の中の点）を、古い携帯の画面での割合（0〜1）にする */
  function toRatio(px, py, box, vw, vh){
    if (!vw || !vh || !box.width || !box.height) return null;
    var k = Math.min(box.width / vw, box.height / vh), dw = vw * k, dh = vh * k;
    var ox = (box.width - dw) / 2, oy = (box.height - dh) / 2;
    var x = (px - box.left - ox) / dw, y = (py - box.top - oy) / dh;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
  }
  /* 指の動きを、タップ・長押し・スワイプに分ける */
  function gesture(a, b, ms){
    var dx = b.x - a.x, dy = b.y - a.y;
    if (Math.sqrt(dx*dx + dy*dy) > 0.02) return { t:'swipe', x1:a.x, y1:a.y, x2:b.x, y2:b.y, ms: Math.max(80, Math.min(1500, ms)) };
    if (ms >= 600) return { t:'long', x:a.x, y:a.y };
    return { t:'tap', x:a.x, y:a.y };
  }
  var ERR = { 'network':'インターネットにつながっていません', 'peer-unavailable':'古い携帯が受付していません（アプリの受付がオフか、古い携帯がネットから外れています）', 'server-error':'つなぐためのサーバーにつながりません', 'socket-error':'つなぐためのサーバーにつながりません', 'socket-closed':'つなぐためのサーバーとの通信が切れました', 'browser-incompatible':'このブラウザでは使えません', 'webrtc':'直通の通信を開けませんでした', 'negotiation-failed':'直通の通信を開けませんでした', 'connection-closed':'切れました', 'disconnected':'つなぐためのサーバーから切れました', 'unavailable-id':'同じ部屋番号がほかで使われています。部屋番号を作り直してください' };
  function errText(type){ return ERR[type] || 'つながりません'; }
  return { PAGE:PAGE, randCode:randCode, norm:norm, peerId:peerId, mac:mac, same:same, Guard:Guard, joinUrl:joinUrl, parseJoin:parseJoin, isTailnet:isTailnet, peerOptions:peerOptions, remoteAddr:remoteAddr, toRatio:toRatio, gesture:gesture, errText:errText };
})();
if (typeof module !== 'undefined') module.exports = SC;
