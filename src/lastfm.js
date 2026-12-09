// Alternative data source: Last.fm (needs a key owned by a Last.fm Pro account since Dec 1, 2026).
// Not used by default — main.js uses metabrainz.js. Same enrichArtists() output shape.
import { norm, JUNK_TAGS } from './names.js';

const API = 'https://ws.audioscrobbler.com/2.0/';
const CACHE_PREFIX = 'dg:lfm:v1:';
const REQ_GAP_MS = 220; // ~4.5 requests/sec, under Last.fm's 5/sec guideline

function cacheGet(key) {
  try { const v = localStorage.getItem(CACHE_PREFIX + key); return v ? JSON.parse(v) : null; }
  catch { return null; }
}
function cacheSet(key, val) {
  try { localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(val)); } catch { /* full or blocked */ }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export class LastFm {
  constructor(apiKey) { this.key = apiKey; this.last = 0; }

  async call(params, attempt = 0) {
    const wait = this.last + REQ_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    this.last = Date.now();
    const url = API + '?' + new URLSearchParams({ ...params, api_key: this.key, format: 'json', autocorrect: '1' });
    const res = await fetch(url);
    const body = await res.json().catch(() => ({}));
    if (body.error === 29 && attempt < 4) { await sleep(2000 * (attempt + 1)); return this.call(params, attempt + 1); }
    if (body.error === 10 || body.error === 26) throw new Error('Last.fm rejected the API key');
    return body; // error 6 (artist not found) is returned as-is and handled by callers
  }

  /** Returns { name, listeners, tags: [string] } or null if Last.fm doesn't know the artist. */
  async info(artist) {
    const key = 'info:' + norm(artist);
    const hit = cacheGet(key);
    if (hit !== null) return hit.missing ? null : hit;
    const b = await this.call({ method: 'artist.getInfo', artist });
    if (!b.artist) { cacheSet(key, { missing: true }); return null; }
    const tags = [].concat(b.artist.tags?.tag ?? [])
      .map(t => t.name.toLowerCase()).filter(t => !JUNK_TAGS.has(t) && norm(t) !== norm(artist));
    const out = { name: b.artist.name, listeners: +b.artist.stats?.listeners || 0, tags };
    cacheSet(key, out);
    return out;
  }

  /** Returns [[normalizedName, match 0..1], ...] */
  async similar(artist) {
    const key = 'sim:' + norm(artist);
    const hit = cacheGet(key);
    if (hit) return hit;
    const b = await this.call({ method: 'artist.getSimilar', artist, limit: '100' });
    const out = [].concat(b.similarartists?.artist ?? []).map(a => [norm(a.name), +(+a.match).toFixed(3)]);
    cacheSet(key, out);
    return out;
  }
}

/**
 * Fetches info + similar lists for every selected artist.
 * Returns Map(artistName -> { key, listeners, tags, similar: Map(key -> match 0..1) }).
 */
export async function enrichArtists(client, artists, onProgress = () => {}) {
  const out = new Map();
  let done = 0;
  for (const a of artists) {
    const info = await client.info(a.name);
    const sim = info ? await client.similar(info.name) : [];
    out.set(a.name, { key: norm(info?.name ?? a.name), listeners: info?.listeners ?? 0, tags: info?.tags ?? [], similar: new Map(sim) });
    onProgress(++done, artists.length, a.name);
  }
  return out;
}
