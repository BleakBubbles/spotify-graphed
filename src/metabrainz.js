// Free, keyless data source:
//   MusicBrainz  artist search      -> MBID + genre tags   (10 artists a request, max 1 request/sec)
//   ListenBrainz Labs similar-artists -> similarity scores  (session-based, experimental)
//   ListenBrainz popularity          -> listener counts     (batched)
//   Wikidata (P434 MBID -> P18 image) -> artist portraits   (batched, Wikimedia Commons)
//   fanart.tv (by MBID)              -> portraits Wikidata lacks (optional: a key for local dev, or the
//                                       /api/fanart/ proxy in functions/ that holds the key on Cloudflare)
// Responses are cached in localStorage, so only the first build is slow.

import { norm, JUNK_TAGS } from './names.js';

const MB = 'https://musicbrainz.org/ws/2/artist/';
const LB_SIMILAR = 'https://labs.api.listenbrainz.org/similar-artists/json';
const LB_POPULARITY = 'https://api.listenbrainz.org/1/popularity/artist';
const WIKIDATA = 'https://query.wikidata.org/sparql';
const COMMONS_FILE = 'http://commons.wikimedia.org/wiki/Special:FilePath/';
const FANART = 'https://webservice.fanart.tv/v3/music/';
const FANART_ASSETS = 'https://assets.fanart.tv/fanart/';
const FANART_GAP_MS = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SIM_ALGORITHM = 'session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30';
const MB_GAP_MS = 1100;   // MusicBrainz allows 1 request/sec per IP
const MB_BATCH = 10;      // artists per search: its 100 results are shared by them all
const LB_GAP_MS = 1000;   // ListenBrainz asks for at most 1 call/sec
const MIN_MATCH_SCORE = 90; // MusicBrainz search score (0-100) needed to accept a match
const CACHE = 'dg:mb:v2:'; // v2: alias fallback, so v1's cached misses are retried

const sleep = ms => new Promise(r => setTimeout(r, ms));
function cacheGet(k) { try { const v = localStorage.getItem(CACHE + k); return v ? JSON.parse(v) : null; } catch { return null; } }
function cacheSet(k, v) { try { localStorage.setItem(CACHE + k, JSON.stringify(v)); } catch { /* full or blocked */ } }

const quoted = artist => `"${artist.replace(/["\\]/g, '\\$&')}"`;
// closest name first: same name, then same after norm() ("The Burial" ~ "Burial"); then the most-tagged
const rank = (a, artist) => (a.name.toLowerCase() === artist.toLowerCase()) * 2 + (norm(a.name) === norm(artist));
const byTags = (a, b) => (b.tags?.length ?? 0) - (a.tags?.length ?? 0) || b.score - a.score;
const closest = (cands, artist) => cands.sort((a, b) => rank(b, artist) - rank(a, artist) || byTags(a, b))[0];

class Throttle {
  constructor(gap) { this.gap = gap; this.last = 0; }
  async wait() { // each caller takes the next free slot, so several can wait at once
    const w = Math.max(0, this.last + this.gap - Date.now());
    this.last = Date.now() + w;
    if (w) await sleep(w);
    if (this.stopped) throw new Error('Stopped');
  }
}

async function getJson(url, init, attempt = 0) {
  let res;
  try { res = await fetch(url, init); }
  catch { throw new Error(`The browser couldn't reach ${new URL(url).host} (offline, or the request was blocked)`); }
  if ((res.status === 503 || res.status === 429) && attempt < 4) { await sleep(1500 * (attempt + 1)); return getJson(url, init, attempt + 1); }
  if (!res.ok) return null;
  return res.json().catch(() => null);
}

export class MetaBrainz {
  /**
   * fanartKey:   fanart.tv key used straight from the browser (local dev only: it ends up in the JS).
   * fanartProxy: URL prefix of the key-holding proxy, e.g. '/api/fanart/'. Used when there's no key.
   * With neither, portraits come from Wikidata only.
   * saved:       URL of the popular artists' similar lists (scripts/similar.mjs), so only the others are asked for one by one.
   */
  constructor({ fanartKey = '', fanartProxy = '', saved = '' } = {}) {
    this.saved = new Map(); // mbid -> flat list, see loadSaved()
    this.savedUrl = saved;
    this.failed = 0; // lookups that got no answer (busy or offline): not cached, retried next build
    this.uncounted = 0; // artists whose listener counts got no usable answer (busy, offline or a bot check page)
    this.found = new Map(); // matches by cache key
    this.mb = new Throttle(MB_GAP_MS); this.lb = new Throttle(LB_GAP_MS); this.fa = new Throttle(FANART_GAP_MS);
    this.fanartKey = fanartKey; this.fanartProxy = fanartProxy;
  }

  /** Makes every lookup still to come fail, for a build that was replaced by another map. */
  stop() { for (const t of [this.mb, this.lb, this.fa]) t.stopped = true; }

  search(query, limit) { return getJson(`${MB}?query=${encodeURIComponent(query)}&limit=${limit}&fmt=json`, { headers: { Accept: 'application/json' } }); }

  /** Remembers a matched artist (in the cache, and in memory in case storage is unavailable). */
  keep(artist, best) {
    const tags = (best.tags ?? []).sort((a, b) => b.count - a.count)
      .map(t => t.name.toLowerCase()).filter(t => !JUNK_TAGS.has(t) && norm(t) !== norm(artist));
    const out = { mbid: best.id, name: best.name, tags }, key = 'artist:' + norm(artist);
    this.found.set(key, out); cacheSet(key, out);
    return out;
  }

  /**
   * Looks up many artists with one search, so lookup() finds them without a request. Only sure matches are kept
   * (the same name after norm()); lookup() searches for the rest one at a time.
   */
  async lookupBatch(artists) {
    for (let failed = 0; ;) {
      const todo = artists.filter(a => norm(a) && !this.found.has('artist:' + norm(a)) && !cacheGet('artist:' + norm(a)));
      if (todo.length < 2) return;
      await this.mb.wait();
      const body = await this.search(todo.map(a => 'artist:' + quoted(a)).join(' OR '), 100);
      if (!body) { if (failed++) return; continue; } // busy: one more go before they're looked up one by one
      const all = body.artists ?? [], cut = (body.count ?? all.length) > all.length;
      let kept = 0;
      for (const artist of todo) {
        // the same view lookup() gets: the name's own top 5 hits (further down are obscure namesakes). Fewer than 5
        // when the 100 results were cut short means other names crowded it out
        const hits = all.filter(a => norm(a.name).includes(norm(artist))).slice(0, 5);
        if (cut && hits.length < 5) continue;
        const best = closest(hits.filter(a => norm(a.name) === norm(artist)), artist);
        if (best) { this.keep(artist, best); kept++; }
      }
      if (!cut || !kept) return; // else search again without the common names that did the crowding
    }
  }

  /** -> { mbid, name, tags } or null when MusicBrainz has no confident match. */
  async lookup(artist) {
    const key = 'artist:' + norm(artist);
    const hit = this.found.get(key) ?? cacheGet(key);
    if (hit) return hit.missing ? null : hit;
    let best;
    // aliases only when the name finds nothing (e.g. Parannoul is listed as 파란노을): searching both at
    // once lets alias hits outscore the right artist (Duster 69 lists "Duster")
    for (const field of ['artist', 'alias']) {
      await this.mb.wait();
      const body = await this.search(`${field}:${quoted(artist)}`, 5);
      if (!body) { this.failed++; return null; } // failed, not "no match": don't cache
      const cands = (body.artists ?? []).filter(a => a.score >= MIN_MATCH_SCORE);
      best = field === 'artist' ? closest(cands, artist)
        : cands.filter(a => a.aliases?.some(x => norm(x.name) === norm(artist))).sort(byTags)[0];
      if (best) break;
    }
    if (!best) { cacheSet(key, { missing: true }); return null; }
    return this.keep(artist, best);
  }

  /** Fetches the popular artists' lists; without them every list is asked for. */
  async loadSaved() {
    if (!this.savedUrl) return;
    try {
      const { ids, lists } = await (await fetch(this.savedUrl)).json();
      this.saved = new Map(lists.map((l, i) => [ids[i], l])); this.savedIds = ids;
    } catch {}
  }

  /** -> [[mbid, score 0..1], ...]  (scores scaled so the most similar artist = 1) */
  async similar(mbid) {
    const flat = this.saved.get(mbid), known = [];
    if (flat) { for (let i = 0; i < flat.length; i += 2) known.push([this.savedIds[flat[i]], flat[i + 1] / 1000]); return known; }
    const key = 'sim:' + mbid;
    const hit = cacheGet(key);
    if (hit) return hit;
    await this.lb.wait();
    const body = await getJson(`${LB_SIMILAR}?artist_mbids=${mbid}&algorithm=${SIM_ALGORITHM}`);
    if (!body) return []; // failed (an unknown artist is 200 []): don't cache
    const list = Array.isArray(body) ? body.filter(a => a.artist_mbid !== mbid) : [];
    const top = Math.max(1, ...list.map(a => a.score));
    const out = list.map(a => [a.artist_mbid, +(a.score / top).toFixed(3)]);
    cacheSet(key, out);
    return out;
  }

  /** mbids -> Map(mbid -> total_user_count) */
  async popularity(mbids) {
    const out = new Map();
    for (let i = 0; i < mbids.length; i += 50) {
      await this.lb.wait();
      const chunk = mbids.slice(i, i + 50);
      const body = await getJson(LB_POPULARITY, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ artist_mbids: chunk }),
      }).catch(() => null);
      if (!Array.isArray(body)) { this.uncounted += chunk.length; continue; }
      for (const r of body) out.set(r.artist_mbid, r.total_user_count ?? 0);
    }
    return out;
  }

  /** mbids -> Map(mbid -> portrait URL): Wikidata first, then fanart.tv for the rest. Artists with neither are left out. */
  async portraits(mbids) {
    const valid = mbids.filter(id => UUID.test(id)), out = new Map(), todo = [];
    for (const id of valid) { // ids go into the query text, so only well-formed MBIDs
      const hit = cacheGet('img:' + id);
      if (hit) { if (hit.url) out.set(id, hit.url); } else todo.push(id);
    }
    for (let i = 0; i < todo.length; i += 100) {
      const chunk = todo.slice(i, i + 100);
      const q = `SELECT ?mbid (SAMPLE(?img) AS ?image) WHERE { VALUES ?mbid { ${chunk.map(id => `"${id}"`).join(' ')} } ?a wdt:P434 ?mbid; wdt:P18 ?img } GROUP BY ?mbid`;
      const body = await getJson(`${WIKIDATA}?query=${encodeURIComponent(q)}`, { headers: { Accept: 'application/sparql-results+json' } });
      if (!body?.results) continue; // failed: don't cache, retry next build
      const found = new Map(body.results.bindings.map(b => [b.mbid?.value, b.image?.value]));
      for (const id of chunk) {
        const img = found.get(id);
        // only accept Commons file URLs; ask for a small thumbnail over https
        const url = img?.startsWith(COMMONS_FILE) ? 'https://' + img.slice('http://'.length) + '?width=256' : null;
        cacheSet('img:' + id, { url });
        if (url) out.set(id, url);
      }
    }
    if (this.fanartKey || this.fanartProxy) await this.fanart(valid.filter(id => !out.has(id)), out);
    return out;
  }

  /** Adds fanart.tv artist thumbnails (most-liked first) to `out` for the given mbids. */
  async fanart(mbids, out) {
    for (const id of mbids) {
      let hit = cacheGet('fanart:' + id);
      if (!hit) {
        await this.fa.wait();
        let res;
        const url = this.fanartKey ? `${FANART}${id}?api_key=${encodeURIComponent(this.fanartKey)}` : this.fanartProxy + id;
        try { res = await fetch(url); } catch { continue; }
        // bad or missing key -> stop and cache nothing. Through the proxy, 404 means there's no proxy
        // (not deployed on Cloudflare), and so does a non-JSON answer (an index.html fallback).
        if (res.status === 401 || res.status === 403 || (!this.fanartKey && res.status === 404)) return;
        if (res.ok && !res.headers.get('content-type')?.includes('json')) return;
        if (!res.ok && res.status !== 404) continue;           // transient: try again next build
        const body = res.ok ? await res.json().catch(() => null) : null; // 404 = fanart.tv doesn't know the artist
        const best = (body?.artistthumb ?? []).sort((a, b) => Number(b.likes) - Number(a.likes))[0]?.url;
        // only accept fanart.tv asset URLs; /preview/ is their small version of the same image
        hit = { url: best?.startsWith(FANART_ASSETS) ? best.replace('/fanart/', '/preview/') : null };
        cacheSet('fanart:' + id, hit);
      }
      if (hit.url) out.set(id, hit.url);
    }
  }
}

/** Seconds a first (uncached) build is expected to take, for the progress message: the similar-artists calls, the slowest stage. */
export const secondsPerArtist = LB_GAP_MS / 1000;

/**
 * Returns Map(artistName -> { key: mbid, listeners, tags, image, similar: Map(mbid -> 0..1) }).
 * Artists MusicBrainz can't match get no tags and no similarity (so no links).
 * The similar lists are the slow part. onReady gets the Map once everything else a map needs is in (not called if
 * the lists are in by then too): `similar` is null until an artist's list arrives, earliest first listen first,
 * which addLinks() relies on. Portraits come at the very end.
 */
export async function enrichArtists(client, artists, { onMatch = () => {}, onReady = () => {}, onSimilar = () => {} } = {}) {
  artists = [...artists].sort((a, b) => a.first - b.first);
  const out = new Map();
  let done = 0;
  // the services run side by side: names are matched one after another while the similar lists follow behind,
  // and portraits start as soon as every name is matched
  let prev = Promise.resolve();
  const lookups = artists.map((a, i) => prev = prev.then(async () => {
    if (i % MB_BATCH === 0) await client.lookupBatch(artists.slice(i, i + MB_BATCH).map(x => x.name));
    const info = await client.lookup(a.name);
    out.set(a.name, { key: info?.mbid ?? null, listeners: 0, tags: info?.tags ?? [], image: null, similar: null });
    onMatch(i + 1, artists.length);
    return info;
  }));
  const matched = Promise.all(lookups).then(infos => infos.filter(Boolean).map(x => x.mbid));
  const portraits = matched.then(mbids => client.portraits(mbids)).catch(() => new Map());
  const ready = matched.then(async mbids => {
    const pop = await client.popularity(mbids);
    for (const e of out.values()) e.listeners = pop.get(e.key) ?? 0;
    if (done < artists.length) onReady(out);
  });
  ready.catch(() => {}); // awaited below; an error from the loop may come first
  await client.loadSaved();
  const slow = a => { const key = out.get(a.name)?.key; return key !== null && !client.saved.has(key); }; // its list takes a request, as far as we know yet
  for (const [i, a] of artists.entries()) {
    const info = await lookups[i];
    const sim = info ? await client.similar(info.mbid) : [];
    out.get(a.name).similar = new Map(sim);
    onSimilar(++done, artists.length, artists.slice(i + 1).filter(slow).length);
  }
  await ready;
  const imgs = await portraits;
  for (const e of out.values()) e.image = imgs.get(e.key) ?? null;
  out.unmatched = [...out.values()].filter(e => !e.key).length - client.failed; out.failed = client.failed; out.uncounted = client.uncounted;
  return out;
}
