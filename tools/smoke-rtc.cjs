// Run: node tools/smoke-rtc.cjs (needs the playwright package and its Chromium). Screenshots go to /tmp/smoke-mp/.
// Network step smoke: REAL PeerJS (the vendored bundle) and REAL WebRTC data channels between two browser contexts (two "machines": separate storage)
// in headless Chromium. Only the signalling server is faked: 0.peerjs.com is not reachable from this sandbox, so its WebSocket is answered in this node
// process (context.routeWebSocket) with the PeerJS server protocol (OPEN / ID-TAKEN / OFFER / ANSWER / CANDIDATE relay / EXPIRE). No web server: page.route.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml' };
// https (WebCrypto's crypto.subtle needs a secure page, like GitHub Pages): the files are still served from disk by page.route, no server
async function serve(page, ROOT = path.resolve(__dirname, '..')) {
  await page.route('https://kaivos.test/**', async (route) => {
    const u = new URL(route.request().url()); let p = decodeURIComponent(u.pathname); if (p.endsWith('/')) p += 'index.html';
    const f = path.join(ROOT, p);
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) return route.fulfill({ status: 404, body: 'nf' });
    route.fulfill({ status: 200, body: fs.readFileSync(f), headers: { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' } });
  });
}
const OUT = '/tmp/smoke-mp/'; fs.mkdirSync(OUT, { recursive: true });
const PEERJS = /^wss:\/\/0\.peerjs\.com/;

// ---- a fake PeerJS signalling server (peerjs-server protocol, enough for PeerJS 1.5.5)
const clients = new Map();   // peer id -> ws route
const sig = { opened: [], relayed: 0, taken: 0, expired: 0 };
async function fakeSignalling(ctx) {
  await ctx.routeWebSocket(PEERJS, (ws) => {
    const u = new URL(ws.url()), id = u.searchParams.get('id');
    if (!id || clients.has(id)) { sig.taken++; ws.send(JSON.stringify({ type: 'ID-TAKEN', payload: { msg: 'ID "' + id + '" is taken' } })); ws.close(); return; }
    clients.set(id, ws); sig.opened.push(id);
    ws.send(JSON.stringify({ type: 'OPEN' }));
    ws.onMessage((raw) => {
      let m; try { m = JSON.parse(raw); } catch (e) { return; }
      if (!m || m.type === 'HEARTBEAT') return;
      const dst = clients.get(m.dst);
      if (!dst) { if (m.type === 'OFFER') { sig.expired++; ws.send(JSON.stringify({ type: 'EXPIRE', src: m.dst, payload: { msg: 'Could not connect to peer ' + m.dst } })); } return; }
      sig.relayed++;
      dst.send(JSON.stringify({ type: m.type, src: id, dst: m.dst, payload: m.payload }));
    });
    ws.onClose(() => { if (clients.get(id) === ws) clients.delete(id); });
  });
}

(async () => {
  const browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });   // headless: plain host candidates (no mDNS names to resolve)
  const errors = [];
  const log = (...a) => console.log(...a);
  const check = (ok, what) => { log((ok ? 'OK   ' : 'FAIL ') + what); if (!ok) errors.push('check failed: ' + what); };
  const watch = (p, tag) => { p.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ' console: ' + m.text()); }); p.on('pageerror', (e) => errors.push(tag + ' pageerror: ' + e.message)); };
  const machine = async (tag) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, ignoreHTTPSErrors: true }); await fakeSignalling(ctx); const p = await ctx.newPage(); watch(p, tag); await serve(p); return p; };
  const text = (p) => p.evaluate(() => document.getElementById('loading-text').innerText);
  const sum = (p) => p.evaluate(() => { const m = window.__game.mine; let a = 0; for (let i = 0; i < m.mat.length; i++) a = (a * 31 + m.mat[i] * 7 + m.den[i]) >>> 0; return a; });

  // 1. the host: a new multiplayer world, then "Avaa peli verkkoon"
  const host = await machine('host');
  await host.goto('https://kaivos.test/');
  await host.click('[data-act="multi"]'); await host.click('[data-act="new-mp"]'); await host.fill('#mn-name', 'Verkkomaailma'); await host.click('[data-act="start"]');
  await host.waitForFunction(() => window.__game && window.__game.net && window.__game.net.role === 'host', null, { timeout: 60000 });
  check(!(await host.evaluate(() => typeof window.Peer)).includes('function'), 'PeerJS is not loaded before going online');
  await host.click('[data-act="net-online"]');
  await host.waitForFunction(() => document.querySelector('[data-net="code"]') && /^[A-Z2-9]{6}$/.test(document.querySelector('[data-net="code"]').textContent), null, { timeout: 20000 });
  const code = await host.textContent('[data-net="code"]'), link = await host.inputValue('[data-net="link"]');
  log('game code', code, 'link', link);
  check(link === 'https://kaivos.test/?mp=join&code=' + code, 'the link carries the code');
  check(sig.opened.includes('kaivos-' + code), 'the host holds kaivos-' + code + ' on the signalling server');
  check(await host.evaluate(() => typeof window.Peer === 'function'), 'PeerJS loaded on demand (vendored, dynamic import)');
  // the password
  await host.fill('[data-net="password"]', 'kaveri42'); await host.click('[data-act="set-password"]');
  await host.waitForFunction(() => /Salasana asetettu/.test(document.querySelector('.net-lock').textContent), null, { timeout: 10000 }).catch(async (e) => { console.log('LOCK', await host.textContent('.net-lock'), errors); throw e; });
  const blob = await host.evaluate(async () => { await window.__game.save(); return window.__game.slots.readRaw(window.__game.saver.slot); });
  const lobby = JSON.parse(blob).lobby;
  check(lobby && lobby.code === code && lobby.lock && lobby.lock.it === 310000 && lobby.online === true && !blob.includes('kaveri42'), 'the world save keeps code, salt + key (310 000 rounds), online; never the password');
  // a lot of digging before the guest comes: the welcome is big (paged in chunks)
  await host.evaluate(async () => {
    const { touch } = await import('https://kaivos.test/js/mine/model/sand.js');
    const m = window.__game.mine; let x = 12345;
    for (let y = 20; y < Math.min(m.h, 400); y++) for (let i = 0; i < m.w; i++) { x = (x * 1103515245 + 12345) >>> 0; if ((x >>> 16) % 3 === 0) { const k = y * m.w + i; m.mat[k] = 0; m.den[k] = 0; m.build[k] = 0; } }
    touch(m, 0, 20, m.w - 1, Math.min(m.h, 400) - 1);
  });
  const welcomeKB = await host.evaluate(async () => { const { getDelta } = await import('https://kaivos.test/js/mine/model/mine.js'); return Math.round(JSON.stringify(getDelta(window.__game.mine)).length / 1024); });
  log('welcome delta about', welcomeKB, 'KB');
  await host.screenshot({ path: OUT + 'rtc-host-online.png' });

  // 2. a wrong code
  const lost = await machine('lost');
  await lost.goto('https://kaivos.test/?mp=join&code=ZZZ999');
  await lost.fill('#mn-jname', 'Eksynyt'); await lost.click('[data-act="join-go"]');
  await lost.waitForFunction(() => /Peliä ei löytynyt/.test(document.getElementById('loading-text').innerText), null, { timeout: 20000 });
  check(true, 'code not found: "' + (await text(lost)).split('\n')[0] + '"');
  await lost.context().close();

  // 3. the guest: the link opens the join form with the code; a wrong password first
  const guest = await machine('guest');
  await guest.goto(link);
  check(await guest.inputValue('#mn-code') === code, 'the link prefills the code');
  await guest.fill('#mn-jname', 'Aino'); await guest.fill('#mn-jpw', 'vaara'); await guest.click('[data-act="join-go"]');
  await guest.waitForFunction(() => /Väärä salasana/.test(document.getElementById('loading-text').innerText), null, { timeout: 30000 });
  check(true, 'wrong password: "' + (await text(guest)).split('\n')[0] + '"');
  await guest.screenshot({ path: OUT + 'rtc-guest-wrongpw.png' });
  await guest.click('[data-act="join-retry"]');
  await guest.waitForSelector('#mn-jpw');
  check(await guest.inputValue('#mn-code') === code && await guest.inputValue('#mn-jname') === 'Aino', 'retry: code and name prefilled');
  await guest.screenshot({ path: OUT + 'rtc-guest-joinform.png' });
  await guest.fill('#mn-jpw', 'kaveri42'); await guest.click('[data-act="join-go"]');
  await guest.waitForFunction(() => window.__game && window.__game.net && window.__game.net.client.status === 'ready', null, { timeout: 60000 });
  check(true, 'the right password: the guest is in');
  check(await guest.evaluate(() => !location.search.includes('kaveri42') && !location.href.includes('pw')), 'the password never went into the URL');
  let hs = 0, gs = 1, waited = 0;   // the host's sand is still falling into the holes: compare once it has settled (the guest is ~100 ms behind)
  for (; waited < 30 && hs !== gs; waited++) { await guest.waitForTimeout(1000); hs = await sum(host); gs = await sum(guest); }
  check(hs === gs, 'terrain identical after the paged welcome (' + hs + ' / ' + gs + ', after ' + waited + ' s)');
  await guest.waitForFunction(() => window.__game.net.transport.rtt() != null, null, { timeout: 8000 }).catch(() => {});
  await guest.waitForTimeout(300);
  const rt = await guest.evaluate(() => window.__game.net.transport.rtt());
  check(rt != null && rt >= 0, 'latency measured over the data channel: ' + rt + ' ms');
  check(/Yhteys isäntään: \d+ ms/.test(await guest.textContent('.net-panel')), 'the guest panel shows the latency');
  check((await host.evaluate(() => window.__game.net.host.roster().map((r) => r[1]))).includes('Aino'), 'Aino is on the host\'s roster');
  check(await host.evaluate(() => window.__game.net.host.guests[0].peer.startsWith('r:kaivos-g-')), 'the host knows the guest by its WebRTC connection (r:kaivos-g-...)');
  // the guest plays: walks right for a moment; positions agree
  await guest.bringToFront(); await guest.keyboard.down('KeyD'); await guest.waitForTimeout(700); await guest.keyboard.up('KeyD'); await guest.waitForTimeout(1200);
  const gp = await guest.evaluate(() => { const p = window.__game.mine.player; return [p.x, p.y]; });
  const hp = await host.evaluate(() => { const p = window.__game.mine.players.find((q) => q.id !== 'p0'); return [p.x, p.y]; });
  check(Math.abs(gp[0] - hp[0]) < 0.05 && Math.abs(gp[1] - hp[1]) < 0.05, 'the guest moved; host copy agrees (' + gp.map((v) => v.toFixed(2)) + ' vs ' + hp.map((v) => v.toFixed(2)) + ')');
  await guest.screenshot({ path: OUT + 'rtc-guest-in.png' });
  await host.screenshot({ path: OUT + 'rtc-host-roster.png' });

  // 4. the player cap: 2 -> a third player is refused as full
  await host.selectOption('[data-net="max"]', '2');
  const third = await machine('third');
  await third.goto(link); await third.fill('#mn-jname', 'Eero'); await third.fill('#mn-jpw', 'kaveri42'); await third.click('[data-act="join-go"]');
  await third.waitForFunction(() => /täynnä/.test(document.getElementById('loading-text').innerText), null, { timeout: 30000 });
  check(true, 'full: "' + (await text(third)).split('\n')[0] + '"');
  await third.context().close();

  // 5. kick, then the host leaves
  await host.click('[data-act="kick"]');
  await guest.waitForFunction(() => window.__game.net.client.status === 'left', null, { timeout: 10000 });
  check(await guest.evaluate(() => window.__game.net.client.reason) === 'kick', 'kicked: the guest is told');
  const guest2 = await machine('guest2');
  await guest2.goto(link); await guest2.fill('#mn-jname', 'Liisa'); await guest2.fill('#mn-jpw', 'kaveri42'); await guest2.click('[data-act="join-go"]');
  await guest2.waitForFunction(() => window.__game && window.__game.net && window.__game.net.client.status === 'ready', null, { timeout: 60000 });
  check(true, 'another guest joins after the kick');
  await host.click('[data-act="net-stop"]');
  await guest2.waitForFunction(() => window.__game.net.client.status === 'left', null, { timeout: 15000 });
  check(await guest2.evaluate(() => window.__game.net.client.reason) === 'hostLeft', 'the host stopped: "' + (await text(guest2)).split('\n')[0] + '"');
  await guest2.screenshot({ path: OUT + 'rtc-guest-hostleft.png' });
  log('signalling: relayed', sig.relayed, 'expired', sig.expired, 'taken', sig.taken, 'peers', sig.opened.length);
  log(errors.length ? 'errors:\n' + errors.join('\n') : 'errors: none');
  await browser.close();
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
