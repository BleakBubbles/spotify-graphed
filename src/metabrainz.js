// Free, keyless data source:
//   MusicBrainz  artist search      -> MBID + genre tags   (max 1 request/sec)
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
const LB_GAP_MS = 250;
const MIN_MATCH_SCORE = 90; // MusicBrainz search score (0-100) needed to accept a match
const CACHE = 'dg:mb:v2:'; // v2: alias fallback, so v1's cached misses are retried

const sleep = ms => new Promise(r => setTimeout(r, ms));
function cacheGet(k) { try { const v = localStorage.getItem(CACHE + k); return v ? JSON.parse(v) : null; } catch { return null; } }
function cacheSet(k, v) { try { localStorage.setItem(CACHE + k, JSON.stringify(v)); } catch { /* full or blocked */ } }

class Throttle {
  constructor(gap) { this.gap = gap; this.last = 0; }
  async wait() { const w = this.last + this.gap - Date.now(); if (w > 0) await sleep(w); this.last = Date.now(); }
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
   */
  constructor({ fanartKey = '', fanartProxy = '' } = {}) {
    this.failed = 0; // lookups that got no answer (busy or offline): not cached, retried next build
    this.uncounted = 0; // artists whose listener counts got no usable answer (busy, offline or a bot check page)
    this.mb = new Throttle(MB_GAP_MS); this.lb = new Throttle(LB_GAP_MS); this.fa = new Throttle(FANART_GAP_MS);
    this.fanartKey = fanartKey; this.fanartProxy = fanartProxy;
  }

  /** -> { mbid, name, tags } or null when MusicBrainz has no confident match. */
  async lookup(artist) {
    const key = 'artist:' + norm(artist);
    const hit = cacheGet(key);
    if (hit) return hit.missing ? null : hit;
    const name = `"${artist.replace(/["\\]/g, '\\$&')}"`, same = x => norm(x) === norm(artist);
    // closest name first: same name, then same after norm() ("The Burial" ~ "Burial"); then the most-tagged
    const rank = a => (a.name.toLowerCase() === artist.toLowerCase()) * 2 + same(a.name);
    const byTags = (a, b) => (b.tags?.length ?? 0) - (a.tags?.length ?? 0) || b.score - a.score;
    let best;
    // aliases only when the name finds nothing (e.g. Parannoul is listed as 파란노을): searching both at
    // once lets alias hits outscore the right artist (Duster 69 lists "Duster")
    for (const field of ['artist', 'alias']) {
      await this.mb.wait();
      const body = await getJson(`${MB}?query=${encodeURIComponent(field + ':' + name)}&limit=5&fmt=json`, { headers: { Accept: 'application/json' } });
      if (!body) { this.failed++; return null; } // failed, not "no match": don't cache
      const cands = (body.artists ?? []).filter(a => a.score >= MIN_MATCH_SCORE);
      best = field === 'artist' ? cands.sort((a, b) => rank(b) - rank(a) || byTags(a, b))[0]
        : cands.filter(a => a.aliases?.some(x => same(x.name))).sort(byTags)[0];
      if (best) break;
    }
    if (!best) { cacheSet(key, { missing: true }); return null; }
    const tags = (best.tags ?? []).sort((a, b) => b.count - a.count)
      .map(t => t.name.toLowerCase()).filter(t => !JUNK_TAGS.has(t) && norm(t) !== norm(artist));
    const out = { mbid: best.id, name: best.name, tags };
    cacheSet(key, out);
    return out;
  }

  /** -> [[mbid, score 0..1], ...]  (scores scaled so the most similar artist = 1) */
  async similar(mbid) {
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

/** Seconds a first (uncached) build is expected to take, for the progress message. */
export const secondsPerArtist = (MB_GAP_MS + LB_GAP_MS) / 1000;

/**
 * Returns Map(artistName -> { key: mbid, listeners, tags, image, similar: Map(mbid -> 0..1) }).
 * Artists MusicBrainz can't match get no tags and no similarity (so no links).
 */
export async function enrichArtists(client, artists, onProgress = () => {}) {
  const out = new Map();
  let done = 0, unmatched = 0;
  for (const a of artists) {
    const info = await client.lookup(a.name);
    const sim = info ? await client.similar(info.mbid) : [];
    if (!info) unmatched++; // includes failed lookups, see client.failed
    out.set(a.name, { key: info?.mbid ?? null, listeners: 0, tags: info?.tags ?? [], image: null, similar: new Map(sim) });
    onProgress(++done, artists.length, a.name);
  }
  const mbids = [...out.values()].map(e => e.key).filter(Boolean);
  const pop = await client.popularity(mbids);
  const imgs = await client.portraits(mbids).catch(() => new Map());
  for (const e of out.values()) { e.listeners = pop.get(e.key) ?? 0; e.image = imgs.get(e.key) ?? null; }
  out.unmatched = unmatched - client.failed; out.failed = client.failed; out.uncounted = client.uncounted;
  return out;
}
