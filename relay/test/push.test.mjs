// Phone alerts and Hub Link (push.js, index.js). Run: node --test relay/test/*.test.mjs
// Plays the phone itself (decrypts what the relay sends, checks the VAPID signature) and the Hub (its alert routes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Push, encryptFor, vapidKeys, pushEndpointOk, inHours, nextSlot } from '../src/push.js';
import { Hub } from '../src/index.js';

const subtle = crypto.subtle;
const b64u = (b) => Buffer.from(b).toString('base64url');
const hm = async (k, d) => new Uint8Array(await subtle.sign('HMAC', await subtle.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), d));
const cat = (...p) => Buffer.concat(p.map((x) => Buffer.from(x)));
const BNE = (iso) => Date.parse(iso + '+10:00');

function memStorage() {
  const mem = new Map();
  let alarm = null;
  return {
    mem,
    get alarm() { return alarm; },
    get: async (k) => structuredClone(mem.get(k)),
    put: async (k, v) => { mem.set(k, structuredClone(v)); },
    delete: async (k) => mem.delete(k),
    setAlarm: async (t) => { alarm = t; },
    getAlarm: async () => alarm,
  };
}

async function phone() {
  const ua = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = new Uint8Array(await subtle.exportKey('raw', ua.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const keys = { p256dh: b64u(pub), auth: b64u(auth) };
  const decrypt = async (body) => {
    body = new Uint8Array(body);
    const salt = body.slice(0, 16), idlen = body[20], asPub = body.slice(21, 21 + idlen), ct = body.slice(21 + idlen);
    const asKey = await subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: asKey }, ua.privateKey, 256));
    const ikm = (await hm(await hm(auth, shared), cat(Buffer.from('WebPush: info\0'), pub, asPub, [1]))).slice(0, 32);
    const prk = await hm(salt, ikm);
    const cek = (await hm(prk, cat(Buffer.from('Content-Encoding: aes128gcm\0'), [1]))).slice(0, 16);
    const nonce = (await hm(prk, cat(Buffer.from('Content-Encoding: nonce\0'), [1]))).slice(0, 12);
    const k = await subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
    const pt = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce }, k, ct));
    assert.equal(pt[pt.length - 1], 2);
    return JSON.parse(Buffer.from(pt.slice(0, -1)).toString());
  };
  return { keys, decrypt };
}

async function setup() {
  const storage = memStorage();
  const sent = [];
  let reply = 201;
  const p = new Push(storage, async (u, o) => { sent.push({ u, o }); return { status: reply }; });
  const ph = await phone();
  const code = await p.makeCode();
  const r = await p.subscribe({ code, sub: { endpoint: 'https://web.push.apple.com/QWxs', keys: ph.keys }, name: 'iPhone' });
  assert.equal(r.status, 200);
  return { storage, p, ph, sent, token: r.token, setReply: (n) => { reply = n; } };
}

test('encryption round trip and the VAPID signature', async () => {
  const ph = await phone();
  const body = await encryptFor(ph.keys, JSON.stringify({ hi: 1 }));
  assert.deepEqual(await ph.decrypt(body), { hi: 1 });
  const storage = memStorage();
  const v = await vapidKeys(storage);
  assert.equal(Buffer.from(v.pub, 'base64url').length, 65);
  assert.deepEqual(await vapidKeys(storage), v, 'made once, kept');
  assert.ok(pushEndpointOk('https://fcm.googleapis.com/fcm/send/x'));
  assert.ok(!pushEndpointOk('https://evil.example.com/x'));
});

test('business hours and roundup times are Brisbane weekdays', () => {
  assert.equal(inHours(BNE('2026-11-30T07:00:00')), true, 'Mon 7am');
  assert.equal(inHours(BNE('2026-11-30T17:29:00')), true);
  assert.equal(inHours(BNE('2026-11-30T17:30:00')), false, 'Mon 5:30pm');
  assert.equal(inHours(BNE('2026-11-30T06:59:00')), false);
  assert.equal(inHours(BNE('2026-11-28T10:00:00')), false, 'Saturday');
  assert.equal(nextSlot(BNE('2026-11-30T06:10:00')), BNE('2026-11-30T07:00:00'));
  assert.equal(nextSlot(BNE('2026-11-30T07:00:00')), BNE('2026-11-30T12:00:00'));
  assert.equal(nextSlot(BNE('2026-11-30T13:05:00')), BNE('2026-11-30T16:00:00'));
  assert.equal(nextSlot(BNE('2026-11-30T16:30:00')), BNE('2026-12-01T07:00:00'));
  assert.equal(nextSlot(BNE('2026-11-27T18:00:00')), BNE('2026-11-30T07:00:00'), 'Friday night waits for Monday 7am');
});

test('a major alert in hours pushes straight away with the badge count; a minor one waits for the roundup', async (t) => {
  const { p, ph, sent, storage } = await setup();
  t.mock.timers.enable({ apis: ['Date'], now: BNE('2026-11-30T10:00:00') });
  const r1 = await p.addAlerts([{ id: 'n-9527-1', level: 'major', title: '9527 Pearce', body: 'Asbestos in the board, could not fit the RCD', jn: '9527', staff: 'Pearce', url: 'https://office.aroflo.com/ims/Site/Service/workrequest/index.cfm?wrCoded=X' }], 'hub', 'https://r.example');
  assert.deepEqual(r1.pushed, ['n-9527-1']);
  assert.equal(sent.length, 1);
  const msg = await ph.decrypt(sent[0].o.body);
  assert.equal(msg.title, '9527 Pearce');
  assert.equal(msg.badge, 1);
  const r2 = await p.addAlerts([{ id: 'n-9541-1', level: 'minor', body: 'Fan left in the van' }], 'hub', 'https://r.example');
  assert.deepEqual(r2.pushed, []);
  assert.equal(r2.held, 1);
  assert.equal(sent.length, 1, 'minor not pushed');
  assert.equal(storage.alarm, BNE('2026-11-30T12:00:00'), 'roundup armed for 12pm');
  const d = await p.digest('https://r.example');
  assert.equal(d.sent, 1);
  const rd = await ph.decrypt(sent[1].o.body);
  assert.equal(rd.title, '1 thing to check');
  assert.match(rd.body, /Fan left in the van/);
  assert.equal((await p.digest('https://r.example')).sent, 0, 'nothing held twice');
  t.mock.timers.reset();
});

test('out of hours a major waits for the 7am summary', async (t) => {
  const { p, sent, storage } = await setup();
  t.mock.timers.enable({ apis: ['Date'], now: BNE('2026-11-30T21:00:00') });
  await p.addAlerts([{ id: 'n-1-a', level: 'major', body: 'Burnt neutral at the meter' }, { id: 'n-1-b', level: 'minor', body: 'Rail seized, listed for reconnect' }], 'hub', 'o');
  assert.equal(sent.length, 0);
  assert.equal(storage.alarm, BNE('2026-12-01T07:00:00'));
  await p.tick('n-1-b', true);
  t.mock.timers.setTime(BNE('2026-12-01T07:00:00'));
  const d = await p.digest('o');
  assert.equal(d.sent, 1);
  assert.equal(sent.length, 1, 'one summary, and the ticked one left out');
  t.mock.timers.reset();
});

test('edits, ticks, photos and what the lists hold', async () => {
  const { p } = await setup();
  await p.addAlerts([{ id: 'n-2-a', level: 'minor', body: 'first', url: 'https://evil.example.com/x', jn: '95x27' }], 'hub', 'o');
  let x = (await p.alerts())[0];
  assert.equal(x.url, undefined, 'only AroFlo links ride along');
  assert.equal(x.jn, '9527');
  await p.tick('n-2-a', true);
  await p.addAlerts([{ id: 'n-2-a', level: 'minor', body: 'first' }], 'hub', 'o');
  assert.equal((await p.alerts())[0].done, true, 'the same text again stays ticked');
  await p.addAlerts([{ id: 'n-2-a', level: 'major', body: 'now says burnt', renew: true }], 'hub', 'o');
  x = (await p.alerts())[0];
  assert.equal(x.done, false, 'an edit with something new comes back');
  assert.equal(x.level, 'major');
  // photos: JPEG only, 400 KB tops, gone when ticked
  assert.match(await p.putPhoto('n-2-a', Buffer.from('not a jpeg at all'.repeat(20)).toString('base64')), /only JPEG/);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(1000, 7)]);
  assert.equal(await p.putPhoto('n-2-a', jpeg.toString('base64')), null);
  assert.ok(await p.getPhoto('n-2-a'));
  assert.match(await p.putPhoto('n-2-a', Buffer.concat([jpeg, Buffer.alloc(500 * 1024)]).toString('base64')), /under 400 KB/);
  await p.tick('n-2-a', true);
  assert.equal(await p.getPhoto('n-2-a'), null, 'photo gone once ticked');
  assert.equal(await p.putPhoto('nope', jpeg.toString('base64')), 'no such alert');
  // quiet ones (the first fill-in of past notes) go in the list without a push or a roundup
  const q = await p.addAlerts([{ id: 'n-quiet-1', level: 'major', body: 'old note', quiet: true }], 'hub', 'o');
  assert.deepEqual(q.pushed, []);
  assert.equal(q.added, 1);
  assert.ok(!((await p.storage.get('pending')) || []).includes('n-quiet-1'));
  // bad ids and empty bodies are dropped
  const r = await p.addAlerts([{ id: 'x', body: 'short id' }, { id: 'good-id', body: '   ' }, { id: '../../etc', body: 'bad' }], 'hub', 'o');
  assert.equal(r.added, 0);
});

test('relay routes: the Hub adds and reads alerts with its key, the phone ticks with its own, phone_notify lands in the list', async () => {
  const storage = memStorage();
  const h = new Hub({ storage }, {});
  const sent = [];
  h.push.fetch = async (u, o) => { sent.push(u); return { status: 201 }; };
  const O = 'https://relay.example.workers.dev';
  const go = (p, init) => h.fetch(new Request(O + p, init));
  const hubKey = 'h'.repeat(64);
  await storage.put('hubkey', Buffer.from(await subtle.digest('SHA-256', new TextEncoder().encode(hubKey))).toString('hex'));
  const H = { authorization: 'Bearer ' + hubKey, 'content-type': 'application/json' };
  assert.equal((await go('/hub/alerts')).status, 401, 'no key, no list');
  assert.equal((await go('/hub/alerts', { headers: { authorization: 'Bearer ' + 'x'.repeat(64) } })).status, 401);
  // a phone
  const t = await h.rpc('tools/call', { name: 'phone_pair', arguments: {} }, O);
  const code = /code ([0-9A-F]{8})/.exec(t.content[0].text)[1];
  const ph = await phone();
  let r = await go('/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, sub: { endpoint: 'https://web.push.apple.com/QWxs', keys: ph.keys } }) });
  const tok = (await r.json()).token;
  const P = { authorization: 'Bearer ' + tok, 'content-type': 'application/json' };
  // the Hub adds one
  r = await go('/hub/alerts', { method: 'POST', headers: H, body: JSON.stringify({ items: [{ id: 'n-9527-9', level: 'minor', title: '9527 Braydon', body: 'REC panels, cost check' }] }) });
  assert.equal((await r.json()).added, 1);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(800, 3)]).toString('base64');
  r = await go('/hub/alerts/photo', { method: 'POST', headers: H, body: JSON.stringify({ id: 'n-9527-9', image: jpeg }) });
  assert.equal(r.status, 200);
  // the phone sees it, its photo, and ticks it
  r = await go('/push/alerts', { headers: P });
  const items = (await r.json()).items;
  assert.equal(items[0].id, 'n-9527-9');
  assert.equal(items[0].photo, true);
  assert.equal((await go('/push/photo?id=n-9527-9')).status, 401, 'photos need the phone key');
  r = await go('/push/photo?id=n-9527-9', { headers: P });
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  r = await go('/push/tick', { method: 'POST', headers: P, body: JSON.stringify({ id: 'n-9527-9', done: true }) });
  assert.equal((await r.json()).ok, true);
  // the Hub reads the tick back
  r = await go('/hub/alerts', { headers: H });
  assert.equal((await r.json()).items[0].done, true);
  // Claude's note goes in the list and straight to the phone
  const n = await h.rpc('tools/call', { name: 'phone_notify', arguments: { title: 'Close-outs ready', body: '3 jobs ready' } }, O);
  assert.equal(n.isError, false);
  r = await go('/push/alerts', { headers: P });
  assert.equal((await r.json()).items.filter((x) => x.src === 'claude').length, 1);
  // a phone can't use the Hub's routes, and the Hub's key can't read the phone side
  assert.equal((await go('/hub/alerts', { headers: P })).status, 401);
  // the roundup alarm runs without throwing
  await h.alarm();
  // the page and its code
  assert.match(await (await go('/push')).text(), /Hub Link/);
  const { APP, SW } = await import('../src/push.js');
  new Function(APP);
  new Function(SW);
});

test('Hub Link Hub card: the phone asks through the relay, the Hub answers on its own poll; phones and photos for the Link panel', async () => {
  const storage = memStorage();
  const h = new Hub({ storage }, {});
  h.push.fetch = async () => ({ status: 201 });
  const O = 'https://relay.example.workers.dev';
  const go = (p, init) => h.fetch(new Request(O + p, init));
  const hubKey = 'h'.repeat(64);
  await storage.put('hubkey', Buffer.from(await subtle.digest('SHA-256', new TextEncoder().encode(hubKey))).toString('hex'));
  const H = { authorization: 'Bearer ' + hubKey, 'content-type': 'application/json' };
  // the Hub makes a phone code itself now (its Link panel), and the phone signs up with it
  let r = await go('/hub/phone-code', { method: 'POST', headers: H });
  const { code, url } = await r.json();
  assert.match(code, /^[0-9A-F]{8}$/);
  assert.equal(url, O + '/push');
  const ph = await phone();
  r = await go('/push/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, sub: { endpoint: 'https://web.push.apple.com/QWxs', keys: ph.keys }, name: 'iPhone' }) });
  const P = { authorization: 'Bearer ' + (await r.json()).token, 'content-type': 'application/json' };
  r = await go('/hub/phones', { headers: H });
  const phones = (await r.json()).phones;
  assert.equal(phones.length, 1);
  assert.ok(!JSON.stringify(phones).includes('push.apple.com'), 'no push address in the list');
  // the Hub isn't polling: the phone hears so
  r = await go('/push/hub', { headers: P });
  assert.equal(r.status, 503);
  assert.match((await r.json()).error, /isn't linked/);
  // the Hub polls; the phone's ask reaches it, and its answer comes back
  const poll = go('/hub/poll', { headers: H });
  await new Promise((res) => setTimeout(res, 10));
  const ask = go('/push/hub', { method: 'POST', headers: P, body: JSON.stringify({ do: 'resume', pin: '123456', junk: 'x'.repeat(50) }) });
  const cmd = await (await poll).json();
  assert.equal(cmd.tool, 'link_do');
  assert.deepEqual(cmd.args, { do: 'resume', pin: '123456' }, 'only what the card sends, cut to size');
  await go('/hub/result', { method: 'POST', headers: H, body: JSON.stringify({ id: cmd.id, result: { status: { mode: 'running' } } }) });
  r = await ask;
  assert.equal((await r.json()).status.mode, 'running');
  // a Hub refusal (wrong PIN) shows on the phone as an error
  const poll2 = go('/hub/poll', { headers: H });
  await new Promise((res) => setTimeout(res, 10));
  const ask2 = go('/push/hub', { method: 'POST', headers: P, body: JSON.stringify({ do: 'resume', pin: '000000' }) });
  const cmd2 = await (await poll2).json();
  await go('/hub/result', { method: 'POST', headers: H, body: JSON.stringify({ id: cmd2.id, error: 'Wrong PIN' }) });
  r = await ask2;
  assert.equal(r.status, 503);
  assert.match((await r.json()).error, /Wrong PIN/);
  assert.equal((await go('/push/hub', { headers: { authorization: 'Bearer ' + 'z'.repeat(64) } })).status, 401, 'no phone key, no Hub card');
  // the Link panel's photo comes back as base64 with the Hub's key only
  await h.push.addAlerts([{ id: 'n-pic-1', level: 'minor', body: 'with a photo' }], 'hub', O);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(70000, 5)]);
  assert.equal(await h.push.putPhoto('n-pic-1', jpeg.toString('base64')), null);
  r = await go('/hub/alerts/photo?id=n-pic-1', { headers: H });
  assert.equal(Buffer.from((await r.json()).image, 'base64').length, jpeg.length);
  assert.equal((await go('/hub/alerts/photo?id=n-pic-1', { headers: P })).status, 401);
  // taking a phone off
  r = await go('/hub/phones/remove', { method: 'POST', headers: H, body: JSON.stringify({ id: phones[0].id }) });
  assert.equal((await r.json()).removed, 1);
  assert.equal((await go('/push/alerts', { headers: P })).status, 401);
});

test('hub_update: the relay passes it to the Hub, then waits for the Hub to come back on the new build (29/11)', async () => {
  const storage = memStorage();
  const h = new Hub({ storage }, {});
  h.updateWait = { step: 20, settle: 60, max: 3000 };
  const O = 'https://relay.example.workers.dev';
  const go = (p, init) => h.fetch(new Request(O + p, init));
  const hubKey = 'k'.repeat(64);
  await storage.put('hubkey', Buffer.from(await subtle.digest('SHA-256', new TextEncoder().encode(hubKey))).toString('hex'));
  const H = { authorization: 'Bearer ' + hubKey, 'content-type': 'application/json' };
  // a fake Hub: build 40 answers hub_update with installing, goes quiet (restarting), then build 41 polls again
  let build = 40;
  let up = true;
  const seen = [];
  const loop = (async () => {
    for (let k = 0; k < 40; k++) {
      if (!up) { await new Promise((r) => setTimeout(r, 30)); continue; }
      const r = await go('/hub/poll', { headers: H });
      if (r.status !== 200) continue;
      const cmd = await r.json();
      seen.push(cmd.tool);
      const result = cmd.tool === 'hub_update' ? { build, ready: 41, installing: true, note: 'Restarting' } : { build, mode: 'running' };
      await go('/hub/result', { method: 'POST', headers: H, body: JSON.stringify({ id: cmd.id, result }) });
      if (cmd.tool === 'hub_update') { up = false; setTimeout(() => { build = 41; up = true; }, 150); }
      if (cmd.tool === 'hub_status' && build === 41) return;
    }
  })();
  await new Promise((r) => setTimeout(r, 10));
  const out = await h.tool('hub_update', {}, O);
  const v = JSON.parse(out.content[0].text);
  assert.equal(v.installed, true);
  assert.equal(v.build, 41);
  assert.equal(seen[0], 'hub_update');
  assert.ok(seen.includes('hub_status'));
  await loop;
  // nothing waiting: the Hub's answer comes straight back, no waiting
  const quiet = (async () => {
    const r = await go('/hub/poll', { headers: H });
    const cmd = await r.json();
    await go('/hub/result', { method: 'POST', headers: H, body: JSON.stringify({ id: cmd.id, result: { build: 41, ready: null, installing: false, note: 'This is the newest build.' } }) });
  })();
  await new Promise((r) => setTimeout(r, 10));
  const none = JSON.parse((await h.tool('hub_update', {}, O)).content[0].text);
  assert.equal(none.installing, false);
  assert.equal(none.installed, undefined);
  await quiet;
});

test("the Hub on Ethan's iPhone: its own link, key and channel; device:'phone' reaches it and only Claude's tools do (6/12)", async () => {
  const storage = memStorage();
  const h = new Hub({ storage }, {});
  h.push.fetch = async () => ({ status: 201 });
  const O = 'https://relay.example.workers.dev';
  const go = (p, init) => h.fetch(new Request(O + p, init));
  const J = { 'content-type': 'application/json' };
  const call = (name, args) => h.rpc('tools/call', { name, arguments: args || {} }, O);
  // the PC Hub is linked already
  const pcKey = 'h'.repeat(64);
  await storage.put('hubkey', Buffer.from(await subtle.digest('SHA-256', new TextEncoder().encode(pcKey))).toString('hex'));
  const PC = { authorization: 'Bearer ' + pcKey, ...J };
  // not linked yet: a phone call says so, and the PC's link code doesn't pair a phone
  const off = await call('hub_status', { device: 'phone' });
  assert.equal(off.isError, true);
  assert.match(off.content[0].text, /phone Hub isn't linked/);
  let t = await call('hub_pair', {});
  const pcCode = /link \S+ (\w+)$/.exec(t.content[0].text)[1];
  let r = await go('/phub/pair', { method: 'POST', headers: J, body: JSON.stringify({ code: pcCode }) });
  assert.equal(r.status, 403);
  // its own code and key
  t = await call('hub_pair', { device: 'phone' });
  assert.match(t.content[0].text, /iPhone/);
  const code = /link \S+ (\w+)$/.exec(t.content[0].text)[1];
  r = await go('/hub/pair', { method: 'POST', headers: J, body: JSON.stringify({ code: 'ZZZZZZZZ' }) });
  assert.equal(r.status, 403, "the phone's code isn't spent on the PC's route");
  r = await go('/phub/pair', { method: 'POST', headers: J, body: JSON.stringify({ code }) });
  assert.equal(r.status, 200);
  const key = (await r.json()).key;
  assert.ok(key.length >= 32);
  assert.equal(await storage.get('hubkey'), Buffer.from(await subtle.digest('SHA-256', new TextEncoder().encode(pcKey))).toString('hex'), "the PC's key is untouched");
  const PH = { authorization: 'Bearer ' + key, ...J };
  // the phone's key opens only its own channel: none of the PC Hub's routes, and the PC's key not the phone's
  for (const p of ['/hub/poll', '/hub/alerts', '/hub/phones']) assert.equal((await go(p, { headers: PH })).status, 401, p);
  assert.equal((await go('/hub/result', { method: 'POST', headers: PH, body: '{}' })).status, 401);
  assert.equal((await go('/hub/phone-code', { method: 'POST', headers: PH })).status, 401);
  assert.equal((await go('/phub/poll', { headers: PC })).status, 401);
  assert.equal((await go('/phub/result', { method: 'POST', headers: PC, body: '{}' })).status, 401);
  // a call with device:'phone' goes down the phone's poll (never the PC's) without the device word
  const pcPoll = go('/hub/poll', { headers: PC });
  const poll = go('/phub/poll', { headers: PH });
  await new Promise((res) => setTimeout(res, 10));
  const ask = call('hub_run', { device: 'phone', site: 'web', dry: true, steps: [{ do: 'read' }] });
  const cmd = await (await poll).json();
  assert.equal(cmd.tool, 'hub_run');
  assert.deepEqual(cmd.args, { site: 'web', dry: true, steps: [{ do: 'read' }] });
  r = await go('/phub/result', { method: 'POST', headers: PH, body: JSON.stringify({ id: cmd.id, result: { done: 1, device: 'phone' } }) });
  assert.equal(r.status, 200);
  assert.match((await ask).content[0].text, /"device": "phone"/);
  // names map as the PC's do
  const poll2 = go('/phub/poll', { headers: PH });
  await new Promise((res) => setTimeout(res, 10));
  const ask2 = call('hub_read', { device: 'phone', site: 'aroflo' });
  const cmd2 = await (await poll2).json();
  assert.equal(cmd2.tool, 'read_page');
  await go('/phub/result', { method: 'POST', headers: PH, body: JSON.stringify({ id: cmd2.id, error: 'Claude is turned off in the Hub' }) });
  const said = await ask2;
  assert.equal(said.isError, true);
  assert.match(said.content[0].text, /turned off/);
  // what the phone hasn't got is answered here, and nothing goes down either poll for it
  for (const name of ['hub_signin', 'hub_recordings', 'hub_inbox', 'hub_update']) {
    const no = await call(name, { device: 'phone', site: 'aroflo' });
    assert.equal(no.isError, true, name);
    assert.match(no.content[0].text, /phone Hub doesn't have that yet/);
  }
  assert.equal(h.phub.cmds.length, 0);
  assert.equal(h.hub.cmds.length, 0);
  // the Hub Link card on Ethan's phone page still asks the PC Hub only
  const ph = await phone();
  const pc = await (await go('/hub/phone-code', { method: 'POST', headers: PC })).json();
  r = await go('/push/subscribe', { method: 'POST', headers: J, body: JSON.stringify({ code: pc.code, sub: { endpoint: 'https://web.push.apple.com/QWxs', keys: ph.keys }, name: 'iPhone' }) });
  const P = { authorization: 'Bearer ' + (await r.json()).token, ...J };
  const card = go('/push/hub', { headers: P });
  const linkCmd = await (await pcPoll).json();
  assert.equal(linkCmd.tool, 'link_status');
  assert.equal(h.phub.cmds.length, 0);
  await go('/hub/result', { method: 'POST', headers: PC, body: JSON.stringify({ id: linkCmd.id, result: { mode: 'running' } }) });
  assert.equal((await (await card).json()).mode, 'running');
  // without device a call still goes to the PC Hub, and device:'pc' is the same
  const pcPoll2 = go('/hub/poll', { headers: PC });
  await new Promise((res) => setTimeout(res, 10));
  const ask3 = call('hub_status', { device: 'pc' });
  const cmd3 = await (await pcPoll2).json();
  assert.equal(cmd3.tool, 'hub_status');
  assert.deepEqual(cmd3.args, {});
  await go('/hub/result', { method: 'POST', headers: PC, body: JSON.stringify({ id: cmd3.id, result: { build: 66 } }) });
  assert.match((await ask3).content[0].text, /"build": 66/);
  // any other device word is refused: it never falls through to the PC Hub, and never makes a code
  for (const [name, args] of [['hub_run', { device: 'Phone', site: 'web', steps: [{ do: 'read' }] }], ['hub_status', { device: 'iphone' }],
    ['hub_helpers', { device: '', action: 'list' }], ['hub_pair', { device: 'PHONE' }], ['hub_update', { device: 1 }]]) {
    const no = await call(name, args);
    assert.equal(no.isError, true, name);
    assert.match(no.content[0].text, /device is 'phone' or 'pc'/);
  }
  assert.equal(h.hub.cmds.length, 0);
  assert.equal(h.phub.cmds.length, 0);
});

// The Hub app for SideStore (app.js): a build goes up only with GitHub's own signed token for the Hub repo's
// iPhone workflow, only a newer one is kept, and it's read only at the secret address.
test("the Hub app for SideStore: only the Hub repo's own build can send one up, only a newer one, read only at the secret address (6/12)", async () => {
  const { GH_ISSUER } = await import('../src/app.js');
  const storage = memStorage();
  const h = new Hub({ storage }, {});
  const O = 'https://relay.example.workers.dev';
  const go = (p, init) => h.fetch(new Request(O + p, init));
  const call = (name, args) => h.rpc('tools/call', { name, arguments: args || {} }, O);
  // GitHub's signing key, and someone else's
  const mk = async (kid) => {
    const k = await subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    return { priv: k.privateKey, jwk: { ...(await subtle.exportKey('jwk', k.publicKey)), kid } };
  };
  const gh = await mk('gh1'), other = await mk('gh1');
  let asked = 0;
  h.app.fetch = async (u) => { asked++; assert.equal(u, GH_ISSUER + '/.well-known/jwks'); return { ok: true, json: async () => ({ keys: [gh.jwk] }) }; };
  const now = Math.floor(Date.now() / 1000);
  const good = {
    iss: GH_ISSUER, aud: O + '/app', exp: now + 300, iat: now, nbf: now - 5,
    repository: 'Badseed26/Custom-Browser-Hub', repository_id: '1448891418', repository_owner_id: '328668460',
    workflow_ref: 'Badseed26/Custom-Browser-Hub/.github/workflows/ios-hub.yml@refs/heads/claude/x',
    job_workflow_ref: 'Badseed26/Custom-Browser-Hub/.github/workflows/ios-hub.yml@refs/heads/claude/x',
    runner_environment: 'github-hosted', run_id: '123', sha: 'a'.repeat(40),
  };
  const sign = async (claims, key = gh.priv, head = { alg: 'RS256', typ: 'JWT', kid: 'gh1' }) => {
    const a = b64u(Buffer.from(JSON.stringify(head))) + '.' + b64u(Buffer.from(JSON.stringify(claims)));
    return a + '.' + b64u(await subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(a)));
  };
  const ipa = (n, fill) => { const b = new Uint8Array(n).fill(fill); b.set([0x50, 0x4b, 3, 4]); return b; };
  const up = async (token, version, build, body, more = {}) => go('/app/upload', { method: 'POST', headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), 'x-app-version': version, 'x-app-build': String(build), ...more }, body });
  const first = ipa(600000, 7);

  // nothing held yet: the tool says so and gives the address; the source lists no app
  let about = JSON.parse((await call('hub_app')).content[0].text);
  assert.equal(about.held, null);
  const src = about.source;
  assert.match(src, /^https:\/\/relay\.example\.workers\.dev\/app\/[0-9a-f]{40}\/source\.json$/);
  const base = src.replace(/\/source\.json$/, '');
  assert.deepEqual((await (await go(base.slice(O.length) + '/source.json')).json()).apps, []);
  assert.equal((await go(base.slice(O.length) + '/Hub.ipa')).status, 404);

  // not GitHub's build: every one of these is refused and nothing is kept
  const bad = [
    ['no token', null],
    ['not a token', 'abc'],
    ['another key', await sign(good, other.priv)],
    ['no signature check (alg none)', await sign(good, gh.priv, { alg: 'none', kid: 'gh1' })],
    ['another repo', await sign({ ...good, repository: 'someone/Custom-Browser-Hub' })],
    ['same name, another repo number', await sign({ ...good, repository_id: '5' })],
    ['another owner', await sign({ ...good, repository_owner_id: '5' })],
    ['another workflow', await sign({ ...good, workflow_ref: 'Badseed26/Custom-Browser-Hub/.github/workflows/other.yml@refs/heads/x' })],
    ['a called workflow from elsewhere', await sign({ ...good, job_workflow_ref: 'someone/else/.github/workflows/ios-hub.yml@refs/heads/x' })],
    ['made for another place', await sign({ ...good, aud: 'https://other.workers.dev/app' })],
    ['expired', await sign({ ...good, exp: now - 5 })],
    ['not from GitHub', await sign({ ...good, iss: 'https://example.com' })],
    ['someone\'s own machine', await sign({ ...good, runner_environment: 'self-hosted' })],
  ];
  for (const [what, token] of bad) {
    const r = await up(token, '0.4', 4, first);
    assert.equal(r.status, 401, what);
  }
  assert.equal(await storage.get('app:meta'), undefined);

  // the real build: odd numbers and a file that isn't an app are refused, then it's kept
  const tok = await sign(good);
  assert.equal((await up(tok, 'v0.4', 4, first)).status, 400);
  assert.equal((await up(tok, '0.4', 0, first)).status, 400);
  assert.equal((await up(tok, '0.4', 4, new Uint8Array(600000).fill(1))).status, 400);
  assert.equal((await up(tok, '0.4', 4, ipa(500, 1))).status, 400);
  let r = await up(tok, '0.4', 4, first, { 'x-app-notes': 'The relay link' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).build, 4);
  assert.ok(asked >= 1 && asked <= 2); // GitHub's keys are kept, not asked for every time

  // read at the secret address only
  const s1 = await (await go(base.slice(O.length) + '/source.json')).json();
  assert.equal(s1.apps.length, 1);
  const app = s1.apps[0];
  assert.equal(app.bundleIdentifier, 'au.wre.hub');
  assert.equal(app.version, '0.4');
  assert.equal(app.versions[0].buildVersion, '4');
  assert.equal(app.versions[0].localizedDescription, 'The relay link');
  assert.equal(app.downloadURL, base + '/Hub.ipa');
  assert.equal(app.size, 600000);
  const got = new Uint8Array(await (await go(base.slice(O.length) + '/Hub.ipa')).arrayBuffer());
  assert.equal(got.length, 600000);
  assert.ok(got.every((b, i) => b === first[i]));
  assert.equal((await go(base.slice(O.length) + '/icon.png')).headers.get('content-type'), 'image/png');
  for (const p of ['/app/' + 'a'.repeat(40) + '/source.json', '/app/' + 'a'.repeat(40) + '/Hub.ipa', '/app/source.json', '/app/Hub.ipa', '/app/', '/app/upload', base.slice(O.length) + '/other', base.slice(O.length).toUpperCase() + '/Hub.ipa']) {
    assert.equal((await go(p)).status, 404, p);
  }
  assert.equal((await go(base.slice(O.length) + '/Hub.ipa', { method: 'POST' })).status, 404);

  // an older or the same build never goes over it, and the version has to go up with the build
  r = await (await up(tok, '0.3', 3, ipa(700000, 9))).json();
  assert.equal(r.kept, true);
  r = await (await up(tok, '0.4', 4, ipa(700000, 9))).json();
  assert.equal(r.kept, true);
  assert.equal((await up(tok, '0.4', 5, ipa(700000, 9))).status, 409);
  assert.equal((await (await go(base.slice(O.length) + '/source.json')).json()).apps[0].versions[0].buildVersion, '4');
  // a newer one takes its place, and the old one's pieces are gone
  const second = ipa(300000, 9);
  assert.equal((await up(tok, '0.5', 5, second)).status, 200);
  const got2 = new Uint8Array(await (await go(base.slice(O.length) + '/Hub.ipa')).arrayBuffer());
  assert.equal(got2.length, 300000);
  assert.equal(got2[100], 9);
  assert.equal([...storage.mem.keys()].filter((k) => /^app:[0-9a-f]{12}:/.test(k)).length, 2);
  about = JSON.parse((await call('hub_app')).content[0].text);
  assert.deepEqual([about.held.version, about.held.build], ['0.5', 5]);
  assert.equal(about.source, src);

  // a new address when Ethan asks: the old one stops
  const fresh = JSON.parse((await call('hub_app', { newAddress: true })).content[0].text).source;
  assert.notEqual(fresh, src);
  assert.equal((await go(base.slice(O.length) + '/source.json')).status, 404);
  assert.equal((await go(fresh.slice(O.length))).status, 200);
  // the app's address opens nothing else: not the Hub's channels or the connector
  assert.equal((await go('/hub/poll', { headers: { authorization: 'Bearer ' + fresh.split('/')[4] } })).status, 401);
  assert.equal((await go('/phub/poll', { headers: { authorization: 'Bearer ' + fresh.split('/')[4] } })).status, 401);
});
