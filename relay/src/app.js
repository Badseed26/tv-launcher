// The Hub app for Ethan's iPhone, kept here so SideStore on the phone can update it (6/12, Ethan: "no easier
// way?"). The Hub repo's own build (GitHub's Mac, after its self test passes) sends each new version up; SideStore
// reads a "source" from a long secret address and shows an Update button. Ethan still taps Update himself: nothing
// here installs anything.
// - Sending a build up needs no kept secret: the build proves who it is with GitHub's own signed token (OIDC), and
//   the relay takes one only from the Hub repo's ios-hub.yml workflow (repo by name and number, owner by number,
//   a push or a run by hand on main or a claude/ branch, GitHub's own machines, not expired). The token is made
//   for this one file: its audience names this relay, the version, the build number and the file's SHA-256, so a
//   token can't be used again with another file or other numbers. Anything else is refused.
//   What that doesn't do: tell the reviewed workflow from an edited one. Whoever can push a branch to the Hub
//   repo can change what that workflow sends, the same trust the PC Hub's own build already rests on.
// - Only a newer build is kept (the build number and the version both have to go up, the build by 50 at most),
//   one upload at a time, so an old build can't be put back over a new one.
// - Reading it needs the secret address (40 random characters in the path). The file has the Hub's site list and
//   guard rules in it (no key, login or customer data), so it isn't public. Any other address answers "Not here".
// Nothing here can reach the Hub's channels, keys, alerts or tools.

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const none = () => new Response('Not here', { status: 404 });
const unb64url = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const GH_ISSUER = 'https://token.actions.githubusercontent.com';
// Where a build may come from: the Hub repo's own iPhone workflow, and nothing else. Names are matched exactly.
export const APP_FROM = { repo: 'Badseed26/Custom-Browser-Hub', repoId: '1448891418', ownerId: '328668460', workflow: '.github/workflows/ios-hub.yml' };
const CHUNK = 256 * 1024;
const MAX = 16 * 1024 * 1024;
const JUMP = 50;
const BUNDLE = 'au.wre.hub';
// A plain tile with an H (PNG, 120 px): SideStore wants a picture for the app.
const ICON_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAHgAAAB4CAIAAAC2BqGFAAAA3UlEQVR42u3YsQkAIBAEQXMDQ8u0EXvWFjR5Hn5g84MJr/UxFVBDABq0QIMGTQE0aIEGDZoCaNACDRq0QIMWaNCgBRq0QIMGLdCgBRo0aIEGrbTQa5/H8q+ABg0aNGjQoEGDBg0aNGjQoEGDBg0aNGjQoEGDLgodE2jQoEGDBg0aNGjQoEGDBg0aNGjQoN2koEGDBg0aNGjQoEGDBg0aNGjQoEGDBg0aNGjQoJNDVw40aNACDRo0AtCgBRo0aAqgQQs0aNAUQIMWaNCgBRq0QIMGLdCgBRo0aIEGra8uoUngk/xjwMsAAAAASUVORK5CYII=';
// What the app asks the phone for (project.yml's usage lines), listed in the source: AltStore's format wants them
// named, and some SideStore builds check. Change these when project.yml's change.
const PRIVACY = {
  NSFaceIDUsageDescription: 'Unlocks the Hub.',
  NSCameraUsageDescription: 'Lets you take a photo to upload to a site.',
  NSMicrophoneUsageDescription: 'Lets you record a video to upload to a site.',
  NSPhotoLibraryAddUsageDescription: 'Lets you save a picture from a site.',
};

// "0.3.1" as numbers, and whether a is higher than b.
const verParts = (v) => String(v).split('.').map(Number);
export function versionHigher(a, b) {
  const x = verParts(a), y = verParts(b);
  for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
  return false;
}

// A token's two readable parts, not yet trusted. null if it isn't one.
export function readToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || !parts.every((x) => /^[A-Za-z0-9_-]+$/.test(x))) return null;
  try {
    const head = JSON.parse(new TextDecoder().decode(unb64url(parts[0])));
    const claims = JSON.parse(new TextDecoder().decode(unb64url(parts[1])));
    if (!head || typeof head !== 'object' || !claims || typeof claims !== 'object') return null;
    return { head, claims, parts };
  } catch (e) { return null; }
}

// GitHub's signed token for a workflow run, checked: its signature (GitHub's published keys), that it's still
// good, that it's the Hub repo's iPhone workflow, and that it was made for this upload (audience: this relay's
// upload address with the version and build number, then the file's SHA-256). Gives the claims and that SHA-256,
// or throws why not.
export async function checkBuildToken(token, audience, keys, now = Date.now()) {
  const t = readToken(token);
  if (!t) throw new Error('not a token');
  const { head, claims: c, parts } = t;
  if (head.alg !== 'RS256' || typeof head.kid !== 'string') throw new Error('wrong kind of token');
  const jwk = (keys || []).find((k) => k && k.kid === head.kid && k.kty === 'RSA');
  if (!jwk) throw new Error('not signed with one of GitHub\'s keys');
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const good = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64url(parts[2]), enc.encode(parts[0] + '.' + parts[1]));
  if (!good) throw new Error('the signature is wrong');
  const sec = Math.floor(now / 1000);
  if (c.iss !== GH_ISSUER) throw new Error('not from GitHub');
  if (typeof c.aud !== 'string' || !c.aud.startsWith(audience) || !/^[0-9a-f]{64}$/.test(c.aud.slice(audience.length))) throw new Error('made for somewhere or something else');
  if (typeof c.exp !== 'number' || c.exp <= sec) throw new Error('expired');
  if (typeof c.iat !== 'number' || c.iat > sec + 60 || (c.nbf !== undefined && (typeof c.nbf !== 'number' || c.nbf > sec + 60))) throw new Error('not good yet');
  if (c.repository !== APP_FROM.repo || String(c.repository_id) !== APP_FROM.repoId || String(c.repository_owner_id) !== APP_FROM.ownerId) throw new Error('not the Hub repo');
  const ref = String(c.ref || '');
  if (!(ref === 'refs/heads/main' || /^refs\/heads\/claude\/[A-Za-z0-9._\/-]+$/.test(ref))) throw new Error('not one of the Hub\'s own branches');
  if (c.event_name !== 'push' && c.event_name !== 'workflow_dispatch') throw new Error('not a push or a run by hand');
  const wf = APP_FROM.repo + '/' + APP_FROM.workflow + '@' + ref;
  if (c.workflow_ref !== wf || c.job_workflow_ref !== wf) throw new Error('not the iPhone Hub\'s build');
  if (c.runner_environment !== 'github-hosted') throw new Error('not one of GitHub\'s machines');
  return { claims: c, sha: c.aud.slice(audience.length) };
}

export class AppStore {
  constructor(storage) {
    this.storage = storage;
    this.keysAt = 0;
    this.keysTried = 0;
    this.keys = null;
    this.busy = false;
    // tests put their own in
    this.fetch = (...a) => fetch(...a);
  }

  // GitHub's published signing keys, kept an hour. A key id that isn't in the kept list (GitHub changed keys)
  // has them read again, but never more than once a minute, whatever is sent.
  async githubKeys(kid) {
    const now = Date.now();
    const has = this.keys && this.keys.some((k) => k && k.kid === kid);
    if (this.keys && now - this.keysAt < 3600000 && has) return this.keys;
    if (now - this.keysTried < 60000) return this.keys || [];
    this.keysTried = now;
    try {
      const r = await this.fetch(GH_ISSUER + '/.well-known/jwks', { headers: { accept: 'application/json' } });
      if (!r.ok) return this.keys || [];
      const o = await r.json();
      this.keys = Array.isArray(o.keys) ? o.keys : [];
      this.keysAt = now;
    } catch (e) { /* the kept ones, if any */ }
    return this.keys || [];
  }

  async meta() {
    return (await this.storage.get('app:meta')) || null;
  }

  // The secret part of the address, made the first time it's asked for.
  async token() {
    let t = await this.storage.get('app:token');
    if (!t) {
      t = hex(crypto.getRandomValues(new Uint8Array(20)));
      await this.storage.put('app:token', t);
    }
    return t;
  }

  // For Claude's hub_app tool: what's held, and the address Ethan adds to SideStore once.
  async about(origin) {
    const m = await this.meta();
    const t = await this.token();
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
    // compared as hashes, so how long the comparison takes says nothing about the address
    if (!t || hex(await crypto.subtle.digest('SHA-256', enc.encode(got[1]))) !== hex(await crypto.subtle.digest('SHA-256', enc.encode(t)))) return none();
    if (got[2] === 'icon.png') {
      return new Response(unb64url(ICON_PNG), { headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=86400' } });
    }
    const meta = await this.meta();
    if (got[2] === 'source.json') return json(this.source(meta, origin + '/app/' + t));
    if (!meta) return none();
    const headers = { 'content-type': 'application/octet-stream', 'content-length': String(meta.size), 'content-disposition': 'attachment; filename="Hub.ipa"', 'cache-control': 'no-store' };
    if (m === 'HEAD') return new Response(null, { headers });
    const out = new Uint8Array(meta.size);
    let at = 0;
    for (let i = 0; i < meta.chunks; i++) {
      const c = await this.storage.get('app:' + meta.gen + ':' + i);
      if (!c) return none();
      const u = new Uint8Array(c);
      if (at + u.length > meta.size) return none();
      out.set(u, at);
      at += u.length;
    }
    if (at !== meta.size) return none();
    return new Response(out, { headers });
  }

  // The source SideStore reads (AltStore's format, with the older single-version fields too).
  source(meta, base) {
    const about = 'Ethan\'s Hub for iPhone: his work sites in sealed tabs, with Claude behind the guard and the send block.';
    const app = {
      name: 'Hub', bundleIdentifier: BUNDLE, developerName: 'WRE', subtitle: 'Work sites, sealed tabs', localizedDescription: about,
      iconURL: base + '/icon.png', tintColor: '6f8cff', screenshotURLs: [], versions: [],
      appPermissions: { entitlements: [], privacy: PRIVACY },
    };
    if (meta) {
      const notes = meta.notes || ('Build ' + meta.build);
      app.versions.push({ version: meta.version, buildVersion: String(meta.build), date: meta.date, localizedDescription: notes, downloadURL: base + '/Hub.ipa', size: meta.size, minOSVersion: '18.0' });
      Object.assign(app, { version: meta.version, versionDate: meta.date, versionDescription: notes, downloadURL: base + '/Hub.ipa', size: meta.size });
    }
    return { name: 'Hub (Ethan)', identifier: 'au.wre.hub.source', subtitle: 'Hub updates for Ethan\'s iPhone', apps: meta ? [app] : [], news: [] };
  }

  // Is this build newer than the one held? null if so, else what to answer.
  newer(had, version, build) {
    if (!had) return build <= 9999 ? null : json({ error: 'The build number is too high for a first build' }, 400);
    if (build <= had.build) return json({ ok: true, kept: true, note: 'Not newer than the build held, so nothing changed', held: { version: had.version, build: had.build } });
    if (build > had.build + JUMP) return json({ error: 'The build number jumps too far past the one held', held: { version: had.version, build: had.build } }, 409);
    if (!versionHigher(version, had.version)) return json({ error: 'The version has to go up with the build number (SideStore compares versions)', held: { version: had.version, build: had.build } }, 409);
    return null;
  }

  // A new build from the Hub repo's own workflow.
  async upload(req, origin) {
    // only at the relay's own https address, so the token's audience is that address and nothing else
    if (!/^https:\/\/[a-z0-9.-]+$/.test(origin)) return json({ error: 'Not taken here' }, 401);
    const auth = req.headers.get('authorization') || '';
    const seen = /^Bearer \S+$/.test(auth) ? readToken(auth.slice(7)) : null;
    if (!seen || typeof seen.head.kid !== 'string') return json({ error: 'Not taken: no token' }, 401);
    const version = req.headers.get('x-app-version') || '', buildText = req.headers.get('x-app-build') || '';
    if (!/^\d{1,3}(\.\d{1,3}){1,2}$/.test(version) || !/^[1-9]\d{0,5}$/.test(buildText)) return json({ error: 'The version or build number is missing or odd' }, 400);
    const build = Number(buildText);
    let checked;
    try {
      checked = await checkBuildToken(auth.slice(7), origin + '/app/upload?v=' + version + '&b=' + build + '&sha256=', await this.githubKeys(seen.head.kid));
    } catch (e) {
      return json({ error: 'Not taken: ' + String(e && e.message || e) }, 401);
    }
    let no = this.newer(await this.meta(), version, build);
    if (no) return no;
    const len = req.headers.get('content-length');
    if (!/^\d{1,9}$/.test(len || '')) return json({ error: 'The size has to be said first' }, 411);
    if (Number(len) < 10000 || Number(len) > MAX) return json({ error: 'Too small or too big to be the app' }, 400);
    if (this.busy) return json({ error: 'Another build is going up right now' }, 409);
    this.busy = true;
    try {
      const body = new Uint8Array(await req.arrayBuffer());
      if (body.length !== Number(len)) return json({ error: 'The file is not the size it said' }, 400);
      if (!(body[0] === 0x50 && body[1] === 0x4b && body[2] === 3 && body[3] === 4)) return json({ error: 'Not an app file' }, 400);
      const sha = hex(await crypto.subtle.digest('SHA-256', body));
      if (sha !== checked.sha) return json({ error: 'Not taken: the token was made for another file' }, 401);
      // pieces left by an upload that died part way are cleared first
      const left = await this.storage.get('app:pending');
      if (left) for (let i = 0; i < left.chunks; i++) await this.storage.delete('app:' + left.gen + ':' + i);
      const notes = String(req.headers.get('x-app-notes') || '').replace(/[^\x20-\x7e]/g, '').slice(0, 300);
      const gen = hex(crypto.getRandomValues(new Uint8Array(6)));
      const chunks = Math.ceil(body.length / CHUNK);
      await this.storage.put('app:pending', { gen, chunks });
      for (let i = 0; i < chunks; i++) await this.storage.put('app:' + gen + ':' + i, body.slice(i * CHUNK, (i + 1) * CHUNK));
      // looked at again now the file is in: nothing newer may have landed meanwhile
      const had = await this.meta();
      no = this.newer(had, version, build);
      if (no) {
        for (let i = 0; i < chunks; i++) await this.storage.delete('app:' + gen + ':' + i);
        await this.storage.delete('app:pending');
        return no;
      }
      const c = checked.claims;
      const meta = {
        version, build, size: body.length, chunks, gen, notes, sha,
        date: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), run: String(c.run_id || ''), commit: String(c.sha || '').slice(0, 40),
      };
      await this.storage.put('app:meta', meta);
      await this.storage.delete('app:pending');
      if (had) for (let i = 0; i < had.chunks; i++) await this.storage.delete('app:' + had.gen + ':' + i);
      return json({ ok: true, version, build, size: body.length, sha });
    } finally {
      this.busy = false;
    }
  }
}
