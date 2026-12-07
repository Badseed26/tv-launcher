// The drop box (7/12, Hub fix list item 1, on a branch till Ethan OKs the deploy): how a picture pasted into a Claude
// chat reaches a Hub upload step. A chat has no way to hand a file to the Hub, but its own sandbox can make a plain
// HTTP POST, so:
// - hub_drop (Claude's connector, signed in like every other tool) makes a one-use drop: a random id and the address
//   to POST the file to (<relay>/drop/<id>), good for 15 minutes.
// - The chat POSTs the file's bytes there. The id is the only key: 128 random bits, one file, once. 16 MB at most,
//   and only pictures the Hub takes (JPEG, PNG, WebP) and PDFs, by their first bytes (never what the chat says).
// - The Hub takes it once with its own relay key (GET /hub/drop?id=, from the hub_run upload step's {drop:'<id>'}),
//   and it's gone the moment it's handed over. Anything not taken in 15 minutes is cleared.
// The drop box only ever holds and hands over one file per id: it reaches nothing else here (no Hub channel, tool,
// key, alert or phone), and the Hub checks the file again and still waits for Ethan's Allow before the upload goes.

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export const DROP_MS = 15 * 60000;
export const MAX_DROP = 16 * 1024 * 1024;
export const MAX_OPEN = 10; // drops waiting at once
const CHUNK = 256 * 1024;
export const DROP_ID = /^[a-f0-9]{32}$/;

// What a file really is, from its first bytes. Only what the Hub's upload step takes (actions.js sniff), less GIF.
export function dropType(b) {
  const at = (i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x)) return 'image/png';
  if (b.length >= 12 && at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
  if (b.length >= 5 && at(0, '%PDF-')) return 'application/pdf';
  return null;
}

export class DropBox {
  constructor(storage) {
    this.storage = storage;
  }

  async index() {
    return (await this.storage.get('drop:idx')) || {};
  }

  async forget(id, d) {
    if (d && d.chunks) for (let i = 0; i < d.chunks; i++) await this.storage.delete('drop:' + id + ':' + i);
    await this.storage.delete('drop:' + id);
    const idx = await this.index();
    if (idx[id]) { delete idx[id]; await this.storage.put('drop:idx', idx); }
  }

  // Clears every drop past its 15 minutes (taken or not).
  async sweep(now = Date.now()) {
    const idx = await this.index();
    for (const [id, exp] of Object.entries(idx)) {
      if (exp > now) continue;
      await this.forget(id, await this.storage.get('drop:' + id));
    }
  }

  // hub_drop: a new drop for a chat (Claude's connector only).
  async make(origin) {
    await this.sweep();
    const idx = await this.index();
    if (Object.keys(idx).length >= MAX_OPEN) throw new Error(`${MAX_OPEN} drops are waiting already: use one, or wait for them to run out (15 minutes)`);
    const id = hex(crypto.getRandomValues(new Uint8Array(16)));
    const exp = Date.now() + DROP_MS;
    await this.storage.put('drop:' + id, { exp, size: 0, type: null, chunks: 0 });
    idx[id] = exp;
    await this.storage.put('drop:idx', idx);
    return { id, url: origin + '/drop/' + id, expires: new Date(exp).toISOString() };
  }

  // hub_drop {id}: whether the file is in yet (size and type only).
  async look(id) {
    if (!DROP_ID.test(String(id || ''))) return { error: 'id is the one hub_drop gave (32 letters and digits)' };
    const d = await this.storage.get('drop:' + id);
    if (!d) return { error: 'no drop with that id (or the Hub already took it)' };
    if (d.exp < Date.now()) { await this.forget(id, d); return { error: 'that drop has expired' }; }
    return d.chunks ? { id, waiting: false, type: d.type, size: d.size, expires: new Date(d.exp).toISOString() } : { id, waiting: true, expires: new Date(d.exp).toISOString() };
  }

  // POST /drop/<id>: the chat's file, once. No other sign-in than the id itself.
  async put(req, id) {
    if (!DROP_ID.test(id)) return json({ error: 'Not here' }, 404);
    const d = await this.storage.get('drop:' + id);
    if (!d) return json({ error: 'No drop with that id: ask hub_drop for a new one' }, 404);
    if (d.exp < Date.now()) { await this.forget(id, d); return json({ error: 'That drop has expired: ask hub_drop for a new one' }, 410); }
    if (d.chunks || d.busy) return json({ error: 'That drop has a file in it already: one file a drop (ask hub_drop for another)' }, 409);
    const len = req.headers.get('content-length');
    if (!/^\d{1,9}$/.test(len || '')) return json({ error: 'Say the size first (send the file whole, with Content-Length)' }, 411);
    if (Number(len) < 8) return json({ error: 'That is too small to be a picture or a PDF' }, 400);
    if (Number(len) > MAX_DROP) return json({ error: 'Over 16 MB' }, 413);
    // marked first, so two posts at once can't both fill it
    await this.storage.put('drop:' + id, { ...d, busy: true });
    try {
      const body = new Uint8Array(await req.arrayBuffer());
      if (body.length !== Number(len)) return json({ error: 'The file is not the size it said' }, 400);
      const type = dropType(body);
      if (!type) return json({ error: 'Only pictures (JPEG, PNG, WebP) and PDFs go in a drop, by their first bytes (HEIC: turn it into a JPEG first)' }, 415);
      const chunks = Math.ceil(body.length / CHUNK);
      for (let i = 0; i < chunks; i++) await this.storage.put('drop:' + id + ':' + i, body.slice(i * CHUNK, (i + 1) * CHUNK));
      await this.storage.put('drop:' + id, { exp: d.exp, size: body.length, type, chunks });
      return json({ ok: true, id, type, size: body.length, expires: new Date(d.exp).toISOString(), next: "Put it in a hub_run upload step: files:[{drop:'" + id + "', name:'<a name>'}]. The Hub takes it once." });
    } catch (e) {
      return json({ error: 'The file did not come through whole' }, 400);
    } finally {
      const now = await this.storage.get('drop:' + id);
      if (now && now.busy) await this.storage.put('drop:' + id, { exp: d.exp, size: 0, type: null, chunks: 0 });
    }
  }

  // GET /hub/drop?id= (the PC Hub's own key only): the file, once. Gone as it's handed over.
  async take(id) {
    await this.sweep();
    if (!DROP_ID.test(String(id || ''))) return json({ error: 'no drop with that id (or it was already taken)' }, 404);
    const d = await this.storage.get('drop:' + id);
    if (!d) return json({ error: 'no drop with that id (or it was already taken)' }, 404);
    if (d.exp < Date.now()) { await this.forget(id, d); return json({ error: 'that drop has expired' }, 410); }
    if (!d.chunks) return json({ error: 'nothing has been put in that drop yet' }, 409);
    const out = new Uint8Array(d.size);
    let at = 0;
    for (let i = 0; i < d.chunks; i++) {
      const c = await this.storage.get('drop:' + id + ':' + i);
      if (!c) { await this.forget(id, d); return json({ error: 'that drop is broken, ask for a new one' }, 410); }
      const u = new Uint8Array(c);
      if (at + u.length > d.size) { await this.forget(id, d); return json({ error: 'that drop is broken, ask for a new one' }, 410); }
      out.set(u, at);
      at += u.length;
    }
    await this.forget(id, d);
    if (at !== d.size) return json({ error: 'that drop is broken, ask for a new one' }, 410);
    return new Response(out, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(d.size), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
  }
}
