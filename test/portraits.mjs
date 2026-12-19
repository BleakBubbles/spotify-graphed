// Pictures, with fetch stubbed: portrait lookup (Wikidata + fanart.tv, direct and via proxy),
// the Cloudflare proxy function, and album covers from Spotify oEmbed.
import assert from 'node:assert/strict';
import { enrichArtists, MetaBrainz } from '../src/metabrainz.js';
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

// --- album covers (Spotify oEmbed)
const { fetchCovers } = await import('../src/covers.js');
{
  const T = id => `spotify:track:${id.repeat(22)}`, asked = [];
  globalThis.fetch = async url => {
    const id = decodeURIComponent(String(url)).split('/track/')[1]; asked.push(id[0]);
    if (id[0] === 'a') return J({ thumbnail_url: 'https://image-cdn-ak.spotifycdn.com/image/abc' });
    if (id[0] === 'b') return J({ thumbnail_url: 'https://evil.example.com/x.jpg' });
    if (id[0] === 'c') return J({}, 404);
    return J({}, 429);
  };
  const artists = [{ stack: [{ uri: T('a') }, { uri: T('b') }, { uri: 'spotify:episode:x' }] },
                   { stack: [{ uri: T('c') }, { uri: T('d') }, { uri: T('e') }] },
                   { stack: [{ uri: T('f'), cover: 'data:already' }] }];
  await fetchCovers(artists.flatMap(x => x.stack));
  const [[a, b, ep], [c, d, e], [f]] = artists.map(x => x.stack);
  assert.equal(a.cover, 'https://image-cdn-ak.spotifycdn.com/image/abc');
  assert.equal(b.cover, null, 'non-Spotify image host rejected');
  assert.equal(c.cover, null, '404 = no cover');
  assert.equal(d.cover, undefined); assert.equal(e.cover, undefined, '429 stops, nothing more set');
  assert.equal(f.cover, 'data:already');
  assert.deepEqual(asked, ['a', 'b', 'c', 'd'], 'no call for non-track URIs, existing covers, or after a 429');
  // a repeat call (a song row opening again) asks only about albums still without a `cover` field
  asked.length = 0; globalThis.fetch = async url => { asked.push(decodeURIComponent(String(url)).split('/track/')[1][0]); return J({}, 404); };
  await fetchCovers(artists.flatMap(x => x.stack));
  assert.deepEqual(asked, ['d', 'e'], 'only the albums the 429 left unlooked');
  console.log('covers ok');
}

// --- listener counts that don't come back (ListenBrainz's bot check page, offline) are counted, and the other batches still land
{
  const realFetch = globalThis.fetch, ids = Array.from({ length: 120 }, (_, i) => 'm' + i), c = new MetaBrainz(); c.lb.gap = 0;
  let call = 0;
  globalThis.fetch = async (_, init) => {
    if (++call === 1) return new Response('<!DOCTYPE html>Verifying your browser', { status: 200 });
    if (call === 2) throw new TypeError('offline');
    return J(JSON.parse(init.body).artist_mbids.map(m => ({ artist_mbid: m, total_user_count: 7 })));
  };
  const pop = await c.popularity(ids);
  assert.equal(pop.size, 20); assert.equal(c.uncounted, 100);
  globalThis.fetch = realFetch;
  console.log('missing listener counts ok');
}

// --- the whole lookup: stages run side by side, results land on the right artist, and an error stops the build cleanly
{
  const realFetch = globalThis.fetch, names = Array.from({ length: 12 }, (_, i) => 'Band ' + i), ids = names.map((_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`);
  let matched = 0, early = 0, offline = false;
  globalThis.fetch = async (url, init) => {
    url = decodeURIComponent(url);
    if (url.includes('musicbrainz.org')) {
      matched += url.includes('limit=100');
      return J({ artists: names.map((name, i) => ({ id: ids[i], name, score: 100, tags: [] })).filter(a => a.name !== 'Band 3' && url.includes(`"${a.name}"`)) });
    }
    if (url.includes('similar-artists')) {
      if (offline) throw new TypeError('offline');
      if (matched < 2) early++;
      return J([{ artist_mbid: 'like-' + url.match(/artist_mbids=([^&]+)/)[1], score: 9 }]);
    }
    if (url.includes('popularity')) return J(JSON.parse(init.body).artist_mbids.map(m => ({ artist_mbid: m, total_user_count: 100 + ids.indexOf(m) })));
    return J({ results: { bindings: [{ mbid: { value: ids[5] }, image: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/x.jpg' } }] } });
  };
  const client = () => { const c = new MetaBrainz(); c.mb.gap = 20; c.lb.gap = 0; return c; };
  const out = await enrichArtists(client(), names.map(name => ({ name })));
  assert.deepEqual([...out.keys()], names); assert.equal(out.unmatched, 1); assert.equal(out.get('Band 3').key, null);
  assert.equal(out.get('Band 11').listeners, 111); assert.ok(out.get('Band 11').similar.has('like-' + ids[11]));
  assert.ok(out.get('Band 5').image); assert.ok(early > 0, 'similar artists start before every name is matched');
  // popular artists' lists come from the saved file, so only the others are asked for
  const online = globalThis.fetch, asked = [], slow = [];
  globalThis.fetch = async (url, init) => url === '/similar.json' ? J({ ids: [ids[0], ids[1], 'x'], lists: [[1, 1000, 2, 250], [0, 500]] }) : (String(url).includes('similar-artists') && asked.push(url), online(url, init));
  const c = client(); c.savedUrl = '/similar.json';
  const some = await enrichArtists(c, names.map(name => ({ name })), { onSimilar: (i, n, left) => slow.push(left) });
  assert.deepEqual([...some.get('Band 0').similar], [[ids[1], 1], ['x', 0.25]]); assert.equal(some.get('Band 1').similar.get(ids[0]), 0.5);
  assert.equal(asked.length, 9, 'not the two saved ones, nor the unmatched one'); assert.equal(slow.at(-1), 0);
  assert.ok(some.get('Band 11').similar.has('like-' + ids[11]));
  globalThis.fetch = online;
  offline = true; await assert.rejects(enrichArtists(client(), names.map(name => ({ name }))), /couldn't reach/);
  globalThis.fetch = realFetch;
  console.log('whole lookup ok');
}

// --- a failed MusicBrainz search is retried next build, not cached as "not found"
{
  const store = new Map(), realFetch = globalThis.fetch;
  globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  globalThis.fetch = async () => new Response('busy', { status: 500 });
  const c = new MetaBrainz(); c.mb.gap = 0;
  assert.equal(await c.lookup('Some Band'), null); assert.equal(c.failed, 1); assert.equal(store.size, 0, 'failure not cached');
  globalThis.fetch = async () => J({ artists: [{ id: A, name: 'Some Band', score: 100, tags: [] }] });
  assert.equal((await c.lookup('Some Band')).mbid, A);
  globalThis.fetch = async () => J({ artists: [] });
  assert.equal(await c.lookup('Nobody'), null); assert.equal(c.failed, 1); assert.equal(store.size, 2, 'a real miss is cached');
  // the same name beats a better-tagged "The ..."; an alias is searched only when the name finds nothing
  const tags = n => Array.from({ length: n }, (_, i) => ({ name: 't' + i, count: 1 }));
  globalThis.fetch = async () => J({ artists: [
    { id: B, name: 'The Burial', score: 100, tags: tags(9), aliases: [{ name: 'Burial' }] },
    { id: C, name: 'Burial', score: 100, tags: tags(2) }] });
  assert.equal((await c.lookup('Burial')).mbid, C);
  globalThis.fetch = async url => J({ artists: decodeURIComponent(url).includes('alias:')
    ? [{ id: B, name: '파란노을', score: 100, tags: [], aliases: [{ name: 'Parannoul' }] }] : [] });
  assert.equal((await c.lookup('Parannoul')).mbid, B);
  // several artists in one search: sure matches are kept, the rest are left for lookup()
  store.clear(); let calls = 0, reply;
  globalThis.fetch = async () => { calls++; return reply(); };
  const art = (id, name, n = 0) => ({ id, name, score: 50, tags: tags(n) });
  reply = () => J({ count: 3, artists: [art(B, 'The Burial', 9), art(C, 'Burial', 2), art(A, 'Some Band')] });
  let d = new MetaBrainz(); d.mb.gap = 0;
  await d.lookupBatch(['Burial', 'Some Band', 'Parannoul']); assert.equal(calls, 1);
  assert.equal((await d.lookup('Burial')).mbid, C); assert.equal((await d.lookup('Some Band')).mbid, A); assert.equal(calls, 1, 'no more requests');
  assert.equal(store.size, 2, 'an artist the batch missed is not cached as missing');
  await d.lookupBatch(['Burial', 'Some Band', 'Parannoul']); assert.equal(calls, 1, 'nothing to batch for one artist');
  // results cut off at 100: an artist with few of them may have lost the right one, so it isn't trusted
  store.clear(); d = new MetaBrainz(); d.mb.gap = 0;
  reply = () => J({ count: 900, artists: [art(A, 'Low', 3), ...Array.from({ length: 4 }, (_, i) => art('x' + i, 'Low ' + i)), art(B, 'Queen')] });
  await d.lookupBatch(['Low', 'Queen']); assert.equal(store.size, 1); assert.equal((await d.lookup('Low')).mbid, A);
  // ...and what was crowded out is searched again, without the name that crowded it
  store.clear(); d = new MetaBrainz(); d.mb.gap = 0; calls = 0;
  const crowd = reply; reply = () => calls === 1 ? crowd() : J({ count: 2, artists: [art(B, 'Queen'), art(C, 'Burial')] });
  await d.lookupBatch(['Low', 'Queen', 'Burial']); assert.equal(calls, 2); assert.equal((await d.lookup('Queen')).mbid, B); assert.equal(calls, 2);
  // a failed batch isn't counted or cached: lookup() still tries each artist
  store.clear(); d = new MetaBrainz(); d.mb.gap = 0; reply = () => new Response('busy', { status: 500 });
  await d.lookupBatch(['Low', 'Queen']); assert.equal(d.failed, 0); assert.equal(store.size, 0);
  globalThis.fetch = realFetch; delete globalThis.localStorage;
  console.log('lookup failures, aliases and batches ok');
}
