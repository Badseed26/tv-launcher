// Helper and Allow sync between the PC Hub and the phone Hub (index.js syncPost, syncGet, syncNudge, 6/12).
// Run: node --test relay/test/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hub } from '../src/index.js';

const subtle = crypto.subtle;
const sha = async (t) => Buffer.from(await subtle.digest('SHA-256', new TextEncoder().encode(t))).toString('hex');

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

test('sync: each Hub on its own key posts in its own name only, the other Hub is nudged and takes what changed (6/12)', async () => {
  const storage = memStorage();
  const h = new Hub({ storage }, {});
  h.push.fetch = async () => ({ status: 201 });
  const O = 'https://relay.example.workers.dev';
  const go = (p, init) => h.fetch(new Request(O + p, init));
  const pcKey = 'p'.repeat(64), phKey = 'f'.repeat(64);
  await storage.put('hubkey', await sha(pcKey));
  await storage.put('phubkey', await sha(phKey));
  const PC = { authorization: 'Bearer ' + pcKey, 'content-type': 'application/json' };
  const PH = { authorization: 'Bearer ' + phKey, 'content-type': 'application/json' };
  const item = (k, t, d, r) => ({ k, t, d, r, m: 'x'.repeat(44) });

  // no key, the wrong key: turned away
  assert.equal((await go('/hub/sync?since=0')).status, 401);
  assert.equal((await go('/hub/sync', { method: 'POST', headers: { authorization: 'Bearer nope', 'content-type': 'application/json' }, body: '{"items":[]}' })).status, 401);
  // the PC can't post in the phone's name, nor the phone in the PC's
  assert.equal((await go('/hub/sync', { method: 'POST', headers: PC, body: JSON.stringify({ items: [item('helper|aroflo/a1', 5, 'phone', { code: 'x' })] }) })).status, 400);
  assert.equal((await go('/phub/sync', { method: 'POST', headers: PH, body: JSON.stringify({ items: [item('helper|aroflo/a1', 5, 'pc', { code: 'x' })] }) })).status, 400);
  // an item with no signature, or a list too long: refused whole
  assert.equal((await go('/hub/sync', { method: 'POST', headers: PC, body: JSON.stringify({ items: [{ k: 'a', t: 1, d: 'pc', r: {} }] }) })).status, 400);
  assert.equal((await go('/hub/sync', { method: 'POST', headers: PC, body: JSON.stringify({ items: new Array(601).fill(item('a', 1, 'pc', {})) }) })).status, 400);

  // the PC posts two: the phone's poll gets one nudge (nothing rides on it)
  const r1 = await (await go('/hub/sync', { method: 'POST', headers: PC, body: JSON.stringify({ items: [item('helper|aroflo/a1', 10, 'pc', { code: 'one' }), item('switch|autoWork', 1, 'pc', { on: true })] }) })).json();
  assert.equal(r1.took, 2);
  await go('/hub/sync', { method: 'POST', headers: PC, body: JSON.stringify({ items: [item('allow|aroflo|POST|x/y', 3, 'pc', { on: true })] }) });
  assert.deepEqual(h.phub.cmds.map((c) => [c.tool, c.args]), [['hub_sync', {}]], 'one nudge waiting, however many posts');
  assert.equal(h.hub.cmds.length, 0, "the PC isn't nudged by its own post");
  const poll = await (await go('/phub/poll', { headers: PH })).json();
  assert.equal(poll.tool, 'hub_sync');

  // the phone takes everything since 0, in order, then nothing new
  const all = await (await go('/phub/sync?since=0', { headers: PH })).json();
  assert.deepEqual(all.items.map((x) => x.k), ['helper|aroflo/a1', 'switch|autoWork', 'allow|aroflo|POST|x/y']);
  assert.equal(all.items[0].m, 'x'.repeat(44), 'the signature goes along as it came');
  assert.equal(all.more, false);
  const none = await (await go(`/phub/sync?since=${all.v}`, { headers: PH })).json();
  assert.deepEqual(none.items, []);

  // an older item never goes over a newer one; a newer one does and comes again
  await go('/phub/sync', { method: 'POST', headers: PH, body: JSON.stringify({ items: [item('helper|aroflo/a1', 9, 'phone', { code: 'older' })] }) });
  const same = await (await go(`/hub/sync?since=${all.v}`, { headers: PC })).json();
  assert.deepEqual(same.items, [], 'the older one was left out');
  assert.equal(h.hub.cmds.length, 0, 'and nobody was nudged');
  await go('/phub/sync', { method: 'POST', headers: PH, body: JSON.stringify({ items: [item('helper|aroflo/a1', 20, 'phone', { code: 'newer' })] }) });
  assert.deepEqual(h.hub.cmds.map((c) => c.tool), ['hub_sync'], 'the PC is nudged');
  const back = await (await go(`/hub/sync?since=${all.v}`, { headers: PC })).json();
  assert.deepEqual(back.items.map((x) => [x.k, x.d, x.r.code]), [['helper|aroflo/a1', 'phone', 'newer']]);

  // pages: max at a time, more says there's another, v says where the page ended
  const p1 = await (await go('/hub/sync?since=0&max=2', { headers: PC })).json();
  assert.equal(p1.items.length, 2);
  assert.equal(p1.more, true);
  const p2 = await (await go(`/hub/sync?since=${p1.v}&max=2`, { headers: PC })).json();
  assert.equal(p2.items.length, 1);
  assert.equal(p2.more, false);

  // the sync routes are the Hubs' own: Claude's connector has no tool for them
  const tools = await h.rpc('tools/list', {}, O);
  assert.ok(!tools.tools.some((t) => /sync/.test(t.name)), 'no sync tool');
});
