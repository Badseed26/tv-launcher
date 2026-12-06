// The Hub app for Ethan's iPhone, kept here so SideStore on the phone can update it (6/12, Ethan: "no easier
// way?"). The Hub repo's own build (GitHub's Mac, after its self test passes) sends each new version up; SideStore
// reads a "source" from a long secret address and shows an Update button. Ethan still taps Update himself: nothing
// here installs anything.
// - Sending a build up needs no kept secret: the build proves who it is with GitHub's own signed token (OIDC), and
//   the relay takes one only from the Hub repo's ios-hub.yml workflow (repo by name and number, owner by number,
//   GitHub's own machines, made for this relay, not expired). Anything else is refused.
// - Only a newer build is kept (the build number and the version both have to go up), so an old build can't be put
//   back over a new one.
// - Reading it needs the secret address (40 random characters in the path). The file has the Hub's site list and
//   guard rules in it (no key, login or customer data), so it isn't public. Any other address answers "Not here".
// Nothing here can reach the Hub's channels, keys, alerts or tools.

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const none = () => new Response('Not here', { status: 404 });
const unb64url = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const GH_ISSUER = 'https://token.actions.githubusercontent.com';
// Where a build may come from: the Hub repo's own iPhone workflow, and nothing else.
export const APP_FROM = { repo: 'badseed26/custom-browser-hub', repoId: '1448891418', ownerId: '328668460', workflow: '.github/workflows/ios-hub.yml' };
const CHUNK = 256 * 1024;
const MAX = 24 * 1024 * 1024;
const BUNDLE = 'au.wre.hub';
// A plain tile with an H (PNG, 120 px): SideStore wants a picture for the app.
const ICON_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAHgAAAB4CAIAAAC2BqGFAAAA3UlEQVR42u3YsQkAIBAEQXMDQ8u0EXvWFjR5Hn5g84MJr/UxFVBDABq0QIMGTQE0aIEGDZoCaNACDRq0QIMWaNCgBRq0QIMGLdCgBRo0aIEGrbTQa5/H8q+ABg0aNGjQoEGDBg0aNGjQoEGDBg0aNGjQoEGDLgodE2jQoEGDBg0aNGjQoEGDBg0aNGjQoN2koEGDBg0aNGjQoEGDBg0aNGjQoEGDBg0aNGjQoJNDVw40aNACDRo0AtCgBRo0aAqgQQs0aNAUQIMWaNCgBRq0QIMGLdCgBRo0aIEGra8uoUngk/xjwMsAAAAASUVORK5CYII=';

// GitHub's signed token for a workflow run, checked: its signature (GitHub's published keys), who it's for, that
// it's still good, and that it's the Hub repo's iPhone workflow. Gives the claims, or throws why not.
export async function checkBuildToken(token, audience, keys, now = Date.now()) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('not a token');
  let head, c;
  try {
    head = JSON.parse(new TextDecoder().decode(unb64url(parts[0])));
    c = JSON.parse(new TextDecoder().decode(unb64url(parts[1])));
  } catch (e) { throw new Error('not a token'); }
  if (!head || head.alg !== 'RS256' || typeof head.kid !== 'string') throw new Error('wrong kind of token');
  const jwk = (keys || []).find((k) => k && k.kid === head.kid && k.kty === 'RSA');
  if (!jwk) throw new Error('not signed with one of GitHub\'s keys');
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const good = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64url(parts[2]), enc.encode(parts[0] + '.' + parts[1]));
  if (!good) throw new Error('the signature is wrong');
  const sec = Math.floor(now / 1000);
  if (!c || c.iss !== GH_ISSUER) throw new Error('not from GitHub');
  if (c.aud !== audience) throw new Error('made for somewhere else');
  if (typeof c.exp !== 'number' || c.exp <= sec) throw new Error('expired');
  if ((typeof c.nbf === 'number' && c.nbf > sec + 60) || (typeof c.iat === 'number' && c.iat > sec + 60)) throw new Error('not good yet');
  const wf = APP_FROM.repo + '/' + APP_FROM.workflow + '@';
  if (String(c.repository || '').toLowerCase() !== APP_FROM.repo || String(c.repository_id) !== APP_FROM.repoId || String(c.repository_owner_id) !== APP_FROM.ownerId) throw new Error('not the Hub repo');
  if (!String(c.workflow_ref || '').toLowerCase().startsWith(wf) || !String(c.job_workflow_ref || '').toLowerCase().startsWith(wf)) throw new Error('not the iPhone Hub\'s build');
  if (c.runner_environment !== 'github-hosted') throw new Error('not one of GitHub\'s machines');
  return c;
}

export class AppStore {
  constructor(storage) {
    this.storage = storage;
    this.keysAt = 0;
    this.keys = null;
    // tests put their own in
    this.fetch = (...a) => fetch(...a);
  }

  // GitHub's published signing keys, kept an hour.
  async githubKeys() {
    if (this.keys && Date.now() - this.keysAt < 3600000) return this.keys;
    const r = await this.fetch(GH_ISSUER + '/.well-known/jwks', { headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error('GitHub\'s keys could not be read');
    const o = await r.json();
    this.keys = Array.isArray(o.keys) ? o.keys : [];
    this.keysAt = Date.now();
    return this.keys;
  }

  async meta() {
    return (await this.storage.get('app:meta')) || null;
  }

  // The secret part of the address, made the first time it's asked for. fresh: a new one (the old address stops).
  async token(fresh) {
    let t = await this.storage.get('app:token');
    if (!t || fresh) {
      t = hex(crypto.getRandomValues(new Uint8Array(20)));
      await this.storage.put('app:token', t);
    }
    return t;
  }

  // For Claude's hub_app tool: what's held, and the address Ethan adds to SideStore once.
  async about(origin, fresh) {
    const m = await this.meta();
    const t = await this.token(fresh);
    return {
      held: m ? { version: m.version, build: m.build, kb: Math.round(m.size / 1024), date: m.date } : null,
      source: origin + '/app/' + t + '/source.json',
      note: m
        ? 'Ethan adds the source address once in SideStore on his iPhone (Sources, the + at the top, paste it). After that a new Hub build shows there as an Update. The address is his: never put it in a repo, a log, a notice or a page.'
        : 'No build is held yet: the Hub repo\'s next iPhone build sends one up. The source address is ready for SideStore (Sources, +) all the same. The address is his: never put it in a repo, a log, a notice or a page.',
    };
  }

  async route(req, p, m, origin) {
    if (p === '/app/upload') return m === 'POST' ? this.upload(req, origin) : none();
    const got = /^\/app\/([0-9a-f]{40})\/(source\.json|Hub\.ipa|icon\.png)$/.exec(p);
    if (!got || (m !== 'GET' && m !== 'HEAD')) return none();
    const t = await this.storage.get('app:token');
    if (!t || got[1] !== t) return none();
    if (got[2] === 'icon.png') {
      return new Response(unb64url(ICON_PNG), { headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=86400' } });
    }
    const meta = await this.meta();
    if (got[2] === 'source.json') return json(this.source(meta, origin + '/app/' + t));
    if (!meta) return none();
    const out = new Uint8Array(meta.size);
    let at = 0;
    for (let i = 0; i < meta.chunks; i++) {
      const c = await this.storage.get('app:' + meta.gen + ':' + i);
      if (!c) return none();
      const u = new Uint8Array(c);
      out.set(u, at);
      at += u.length;
    }
    if (at !== meta.size) return none();
    return new Response(out, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(meta.size), 'content-disposition': 'attachment; filename="Hub.ipa"', 'cache-control': 'no-store' } });
  }

  // The source SideStore reads (AltStore's format, with the older single-version fields too).
  source(meta, base) {
    const about = 'Ethan\'s Hub for iPhone: his work sites in sealed tabs, with Claude behind the guard and the send block.';
    const app = {
      name: 'Hub', bundleIdentifier: BUNDLE, developerName: 'WRE', subtitle: 'Work sites, sealed tabs', localizedDescription: about,
      iconURL: base + '/icon.png', tintColor: '6f8cff', screenshotURLs: [], versions: [],
    };
    if (meta) {
      const notes = meta.notes || ('Build ' + meta.build);
      app.versions.push({ version: meta.version, buildVersion: String(meta.build), date: meta.date, localizedDescription: notes, downloadURL: base + '/Hub.ipa', size: meta.size, minOSVersion: '18.0' });
      Object.assign(app, { version: meta.version, versionDate: meta.date, versionDescription: notes, downloadURL: base + '/Hub.ipa', size: meta.size });
    }
    return { name: 'Hub (Ethan)', identifier: 'au.wre.hub.source', subtitle: 'Hub updates for Ethan\'s iPhone', apps: meta ? [app] : [], news: [] };
  }

  // A new build from the Hub repo's own workflow.
  async upload(req, origin) {
    const auth = req.headers.get('authorization') || '';
    if (!/^Bearer \S+$/.test(auth)) return json({ error: 'no token' }, 401);
    let claims;
    try {
      claims = await checkBuildToken(auth.slice(7), origin + '/app', await this.githubKeys());
    } catch (e) {
      return json({ error: 'Not taken: ' + String(e && e.message || e) }, 401);
    }
    const version = req.headers.get('x-app-version') || '', buildText = req.headers.get('x-app-build') || '';
    if (!/^\d{1,3}(\.\d{1,3}){1,2}$/.test(version) || !/^[1-9]\d{0,5}$/.test(buildText)) return json({ error: 'The version or build number is missing or odd' }, 400);
    const build = Number(buildText);
    const had = await this.meta();
    if (had && build <= had.build) return json({ ok: true, kept: true, note: 'Not newer than the build held, so nothing changed', held: { version: had.version, build: had.build } });
    if (had && version === had.version) return json({ error: 'The version has to go up with the build number (SideStore compares versions)', held: { version: had.version, build: had.build } }, 409);
    const len = Number(req.headers.get('content-length') || 0);
    if (len > MAX) return json({ error: 'Too big' }, 413);
    const body = new Uint8Array(await req.arrayBuffer());
    if (body.length < 10000 || body.length > MAX) return json({ error: 'Too small or too big to be the app' }, 400);
    if (!(body[0] === 0x50 && body[1] === 0x4b && body[2] === 3 && body[3] === 4)) return json({ error: 'Not an app file' }, 400);
    const notes = String(req.headers.get('x-app-notes') || '').replace(/[^\x20-\x7e]/g, '').slice(0, 300);
    const gen = hex(crypto.getRandomValues(new Uint8Array(6)));
    const chunks = Math.ceil(body.length / CHUNK);
    for (let i = 0; i < chunks; i++) await this.storage.put('app:' + gen + ':' + i, body.slice(i * CHUNK, (i + 1) * CHUNK));
    const meta = {
      version, build, size: body.length, chunks, gen, notes, sha: hex(await crypto.subtle.digest('SHA-256', body)),
      date: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), run: String(claims.run_id || ''), commit: String(claims.sha || '').slice(0, 40),
    };
    await this.storage.put('app:meta', meta);
    if (had) for (let i = 0; i < had.chunks; i++) await this.storage.delete('app:' + had.gen + ':' + i);
    return json({ ok: true, version, build, size: body.length, sha: meta.sha });
  }
}
