// The drop box (drop.js, 7/12): a chat's picture or PDF for the PC Hub's upload step.
// Run: node --test relay/test/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hub } from '../src/index.js';
import { dropType, MAX_OPEN } from '../src/drop.js';

const sha = async (t) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))).toString('hex');

function memStorage() {
  const mem = new Map();
  return {
    mem,
    get: async (k) => structuredClone(mem.get(k)),
    put: async (k, v) => { mem.set(k, structuredClone(v)); },
    delete: async (k) => mem.delete(k),
    setAlarm: async () => {},
    getAlarm: async () => null,
  };
}

const O = 'https://relay.example.workers.dev';
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const PDF = new TextEncoder().encode('%PDF-1.4\n% made-up receipt\n%%EOF\n');

async function setup() {
  const storage = memStorage();
  const h = new Hub({ storage }, {});
  h.push.fetch = async () => ({ status: 201 });
  const pcKey = 'p'.repeat(64), phKey = 'f'.repeat(64);
  await storage.put('hubkey', await sha(pcKey));
  await storage.put('phubkey', await sha(phKey));
  const go = (p, init) => h.fetch(new Request(O + p, init));
  const post = (url, bytes, extra = {}) => h.fetch(new Request(url, { method: 'POST', body: bytes, headers: { 'content-type': 'application/octet-stream', 'content-length': String(bytes.length), ...extra } }));
  const drop = async () => JSON.parse((await h.tool('hub_drop', {}, O)).content[0].text);
  return { storage, h, go, post, drop, PC: { authorization: 'Bearer ' + pcKey }, PH: { authorization: 'Bearer ' + phKey } };
}

test('drop box: hub_drop gives a one-use address, the chat posts a picture once, the PC Hub takes it once with its own key (7/12)', async () => {
  const { storage, h, go, post, drop, PC, PH } = await setup();
  const tools = await h.rpc('tools/list', {}, O);
  assert.ok(tools.tools.some((t) => t.name === 'hub_drop'), 'Claude sees the tool');
  // 10/12 (Hub fix list 37): hub_signin can be asked of the phone Hub, and hub_run says how a signed-out run signs in
  const si = tools.tools.find((t) => t.name === 'hub_signin');
  assert.deepEqual(si.inputSchema.properties.device.enum, ['pc', 'phone']);
  assert.match(tools.tools.find((t) => t.name === 'hub_run').description, /\{do:'signin', site:'aroflo'\} first in the run/);
  const d = await drop();
  assert.match(d.id, /^[a-f0-9]{32}$/);
  assert.equal(d.url, `${O}/drop/${d.id}`);
  assert.ok(Date.parse(d.expires) - Date.now() > 14 * 60000 && Date.parse(d.expires) - Date.now() <= 15 * 60000);
  // not in yet: the Hub hears so, and the drop stays
  let r = await go(`/hub/drop?id=${d.id}`, { headers: PC });
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /nothing has been put in that drop yet/);
  assert.equal(JSON.parse((await h.tool('hub_drop', { id: d.id }, O)).content[0].text).waiting, true);
  // the chat's post: just the bytes, no sign-in but the id
  r = await post(d.url, PNG);
  assert.equal(r.status, 200);
  const put = await r.json();
  assert.deepEqual([put.ok, put.type, put.size], [true, 'image/png', PNG.length]);
  assert.match(put.next, new RegExp(`drop:'${d.id}'`));
  assert.deepEqual(JSON.parse((await h.tool('hub_drop', { id: d.id }, O)).content[0].text), { id: d.id, waiting: false, type: 'image/png', size: PNG.length, expires: d.expires });
  // one file a drop
  r = await post(d.url, PDF);
  assert.equal(r.status, 409);
  // only the PC Hub's own key takes it: none, a wrong one, the phone Hub's
  assert.equal((await go(`/hub/drop?id=${d.id}`)).status, 401);
  assert.equal((await go(`/hub/drop?id=${d.id}`, { headers: { authorization: 'Bearer nope' } })).status, 401);
  assert.equal((await go(`/hub/drop?id=${d.id}`, { headers: PH })).status, 401);
  assert.equal((await go(`/phub/drop?id=${d.id}`, { headers: PH })).status, 404);
  assert.equal((await go(`/drop/${d.id}`)).status, 404, 'nobody reads a drop back from its own address');
  // taken once, then gone, every piece
  r = await go(`/hub/drop?id=${d.id}`, { headers: PC });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/octet-stream');
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), PNG);
  r = await go(`/hub/drop?id=${d.id}`, { headers: PC });
  assert.equal(r.status, 404);
  assert.match((await r.json()).error, /no drop with that id \(or it was already taken\)/);
  assert.deepEqual([...storage.mem.keys()].filter((k) => k.startsWith('drop:') && k !== 'drop:idx'), []);
  assert.deepEqual(await storage.get('drop:idx'), {});
  // after it's taken the address takes nothing more
  assert.equal((await post(d.url, PNG)).status, 404);
  // a PDF and a bigger file (several pieces) come back whole
  const d2 = await drop();
  const big = new Uint8Array(700 * 1024);
  big.set(PDF);
  for (let i = PDF.length; i < big.length; i++) big[i] = i % 251;
  assert.equal((await post(d2.url, big)).status, 200);
  assert.deepEqual(new Uint8Array(await (await go(`/hub/drop?id=${d2.id}`, { headers: PC })).arrayBuffer()), big);
  // the phone can't ask for a drop
  const ph = await h.tool('hub_drop', { device: 'phone' }, O);
  assert.equal(ph.isError, true);
  assert.match(ph.content[0].text, /PC Hub only/);
});

test("drop box: only pictures and PDFs by their first bytes, 16 MB, the size said first, real ids, and 15 minutes (7/12)", async () => {
  const { storage, h, go, post, drop, PC } = await setup();
  const d = await drop();
  const no = async (bytes, status, why, extra) => {
    const r = await post(d.url, bytes, extra);
    assert.equal(r.status, status, why);
    assert.match((await r.json()).error, why);
  };
  await no(new TextEncoder().encode('just some text, not a picture'), 415, /Only pictures \(JPEG, PNG, WebP\) and PDFs/);
  await no(Uint8Array.from([0, 0, 0, 0x18, ...new TextEncoder().encode('ftypheic'), 0, 0, 0, 0]), 415, /HEIC: turn it into a JPEG first/);
  await no(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 415, /Only pictures/);
  await no(PNG, 413, /Over 16 MB/, { 'content-length': String(16 * 1024 * 1024 + 1) });
  await no(PNG, 400, /not the size it said/, { 'content-length': String(PNG.length + 10) });
  const nolen = await h.fetch(new Request(d.url, { method: 'POST', body: PNG }));
  assert.equal(nolen.status, 411);
  // a refused post leaves the drop open for the right file
  assert.equal((await post(d.url, PNG)).status, 200);
  // ids are the relay's own: 32 hex, made by hub_drop
  for (const id of ['abc', 'A'.repeat(32), '0'.repeat(32), '../hub/poll']) {
    assert.equal((await post(`${O}/drop/${id}`, PNG)).status, 404, id);
    assert.equal((await go(`/hub/drop?id=${encodeURIComponent(id)}`, { headers: PC })).status, 404, id);
  }
  // past 15 minutes: refused both ways and cleared
  const late = await drop();
  assert.equal((await post(late.url, PNG)).status, 200);
  const rec = await storage.get('drop:' + late.id);
  await storage.put('drop:' + late.id, { ...rec, exp: Date.now() - 1 });
  const idx = await storage.get('drop:idx');
  idx[late.id] = Date.now() - 1;
  await storage.put('drop:idx', idx);
  const r = await go(`/hub/drop?id=${late.id}`, { headers: PC });
  assert.ok(r.status === 404 || r.status === 410, String(r.status));
  assert.equal(await storage.get('drop:' + late.id), undefined);
  assert.equal(await storage.get('drop:' + late.id + ':0'), undefined, 'its file is gone too');
  const late2 = await drop();
  const rec2 = await storage.get('drop:' + late2.id);
  await storage.put('drop:' + late2.id, { ...rec2, exp: Date.now() - 1 });
  assert.equal((await post(late2.url, PNG)).status, 410);
  // ten waiting at most
  const many = [];
  for (let i = 0; i < MAX_OPEN; i++) { try { many.push(await drop()); } catch (e) { break; } }
  const over = await h.rpc('tools/call', { name: 'hub_drop', arguments: {} }, O);
  assert.equal(over.isError, true);
  assert.match(over.content[0].text, /drops are waiting already/);
  // what the first bytes say
  assert.equal(dropType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(dropType(PNG), 'image/png');
  assert.equal(dropType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
  assert.equal(dropType(PDF), 'application/pdf');
  assert.equal(dropType(new TextEncoder().encode('GIF89a')), null);
});
