// Portrait lookup (Wikidata + fanart.tv, direct and via proxy) and the Cloudflare proxy function, with fetch stubbed.
import assert from 'node:assert/strict';
import { MetaBrainz } from '../src/metabrainz.js';
const A = 'a74b1b7f-0000-0000-0000-000000000001', B = '8f6bd1e4-0000-0000-0000-000000000002', C = '10adbe5e-0000-0000-0000-000000000003';
let mode = 'ok', fanartCalls = 0;
const J = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async url => {
  url = String(url);
  if (url.startsWith('https://query.wikidata.org/'))
    return J({ results: { bindings: [{ mbid: { value: A }, image: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/X.jpg' } }] } });
  fanartCalls++;
  if (mode === 'badkey') return new Response('{}', { status: 401 });
  if (url.includes(B)) return J({ artistthumb: [
    { url: `https://assets.fanart.tv/fanart/music/${B}/artistthumb/a.jpg`, likes: '1' },
    { url: `https://assets.fanart.tv/fanart/music/${B}/artistthumb/b.jpg`, likes: '5' }] });
  return new Response('{}', { status: 404 });
};
let out = await new MetaBrainz({ fanartKey: 'k' }).portraits([A, B, C, 'not-a-uuid']);
assert.equal(out.get(A), 'https://commons.wikimedia.org/wiki/Special:FilePath/X.jpg?width=256');
assert.equal(out.get(B), `https://assets.fanart.tv/preview/music/${B}/artistthumb/b.jpg`);
assert.equal(out.has(C), false); assert.equal(fanartCalls, 2, 'fanart only asked about artists Wikidata lacked');
mode = 'badkey'; fanartCalls = 0;
out = await new MetaBrainz({ fanartKey: 'bad' }).portraits([A, B, C]);
assert.equal(out.size, 1); assert.equal(fanartCalls, 1, 'stops after the first 401');
fanartCalls = 0; out = await new MetaBrainz().portraits([A, B, C]);
assert.equal(out.size, 1); assert.equal(fanartCalls, 0, 'no key -> no fanart calls');
console.log('portrait lookup ok');

// --- proxy mode: same answers via /api/fanart/<mbid>
mode = 'ok'; fanartCalls = 0;
out = await new MetaBrainz({ fanartProxy: '/api/fanart/' }).portraits([A, B, C]);
assert.equal(out.get(B), `https://assets.fanart.tv/preview/music/${B}/artistthumb/b.jpg`);
assert.equal(fanartCalls, 2, 'B found, then a 404 (= no proxy deployed) stops it');
// static host answering every path with index.html -> stop, don't cache misses
const realFetch = globalThis.fetch; fanartCalls = 0;
globalThis.fetch = async url => String(url).startsWith('/api/') ? (fanartCalls++, new Response('<html>', { headers: { 'content-type': 'text/html' } })) : realFetch(url);
out = await new MetaBrainz({ fanartProxy: '/api/fanart/' }).portraits([A, B, C]);
assert.equal(out.size, 1); assert.equal(fanartCalls, 1, 'html fallback -> stop');
globalThis.fetch = realFetch;

// --- the Pages Function itself
const { onRequestGet } = await import('../functions/api/fanart/[mbid].js');
let upstream;
globalThis.fetch = async (url, init) => { upstream = { url: String(url), init };
  if (String(url).includes(B)) return J({ name: 'x', artistthumb: [{ id: '9', url: 'https://assets.fanart.tv/fanart/music/b.jpg', likes: '5', lang: 'en' }], hdmusiclogo: [] });
  if (String(url).includes('badkey')) return J({}, 401);
  return J({ status: 'error' }, 404); };
const call = async (mbid, key = 'secret') => { const r = await onRequestGet({ params: { mbid }, env: { FANART_KEY: key } }); return [r.status, await r.json(), r.headers.get('cache-control')]; };
let [st, body, cc] = await call(B);
assert.equal(st, 200); assert.deepEqual(body, { artistthumb: [{ url: 'https://assets.fanart.tv/fanart/music/b.jpg', likes: '5' }] }); assert.match(cc, /max-age=86400/);
assert.match(upstream.url, /api_key=secret$/); assert.equal(upstream.init.cf.cacheTtl, 86400);
[st, body] = await call(C); assert.equal(st, 200); assert.deepEqual(body, { artistthumb: [] });
[st] = await call('../../etc'); assert.equal(st, 400);
upstream = null; [st] = await call(C, ''); assert.equal(st, 401); assert.equal(upstream, null, 'no key -> no upstream call');
console.log('proxy ok');
