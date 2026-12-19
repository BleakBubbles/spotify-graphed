// npm run check: short share links through the Worker, with Cloudflare's storage and rate limit stubbed.
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import worker from '../worker/index.js';
import { loadShare, saveShare, unpackShare, SHARE } from '../src/share.js';

const kv = new Map(); let ttl, allowed = true, broken = false;
const env = {
  SHARES: { get: async k => kv.get(k) ?? null, put: async (k, v, o) => { if (broken) throw new Error('limit'); kv.set(k, v); ttl = o.expirationTtl; } },
  SHARE_LIMIT: { limit: async () => ({ success: allowed }) },
  ASSETS: { fetch: async r => new Response('app ' + new URL(r.url).pathname) },
};
const call = (path, init = {}) => worker.fetch(new Request('https://x.test' + path, { ...init, headers: init.body ? { 'Content-Length': String(init.body.length) } : {} }), env);
globalThis.fetch = (path, init) => call(path, init);

const make = name => SHARE.PREFIX + deflateRawSync(JSON.stringify({ v: 1, t: 0.3, lanes: ['pop'], nodes: [[name, 240, 0, 100, 'x', '', '', ['pop']]], edges: [] })).toString('base64url');
const packed = make('A'), path = await saveShare(packed);
assert.match(path, /^\/s\/[A-Za-z0-9]{10}$/);
assert.equal(ttl, 365 * 86400, 'kept for a year');
assert.equal((await unpackShare(await loadShare({ pathname: path, hash: '' }))).nodes[0].name, 'A');
assert.equal(await saveShare(packed), path, 'the same journey keeps its link');
assert.notEqual(await saveShare(make('B')), path);
assert.equal(await loadShare({ pathname: '/', hash: packed }), packed, 'long links still work');
await assert.rejects(loadShare({ pathname: '/s/AAAAAAAAAA', hash: '' }), /expired/);
await assert.rejects(loadShare({ pathname: '/s/../fanart', hash: '' }), /expired/);

// nothing but a journey is stored, and any failure falls back to the long link
const n = kv.size;
for (const body of ['hello', SHARE.PREFIX + 'AAAA']) assert.equal((await call('/api/share', { method: 'POST', body })).status, 400);
assert.equal((await call('/api/share', { method: 'POST', body: 'x'.repeat(SHARE.MAX_CHARS + 1) })).status, 413);
allowed = false; assert.equal(await saveShare(make('C')), '/' + make('C')); allowed = true;
broken = true; assert.equal(await saveShare(make('C')), '/' + make('C'));
assert.equal(kv.size, n);

const page = await call(path);
assert.equal(await page.text(), 'app /'); assert.equal(page.headers.get('X-Robots-Tag'), 'noindex');
assert.equal((await call('/api/fanart/nope')).status, 400, 'the fanart.tv proxy runs here too');
assert.equal((await call('/api/other')).status, 404);
const missing = await call('/assets/index-gone.css');
assert.equal(missing.status, 404); assert.equal(missing.headers.get('Cache-Control'), 'no-store', 'a file missing mid-deploy is never cached');
console.log('worker ok');
