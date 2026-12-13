// Album covers from Spotify's oEmbed endpoint: no key, and browsers may call it (CORS).
// One call per album, using any track URI from that album, so it needs the extended export
// (which has spotify_track_uri). Called at build time for the albums of every card in every
// artist's stack (its way-in song and the songs that fly out). Cached in localStorage per track ID.

const OEMBED = 'https://open.spotify.com/oembed?url=';
const CACHE = 'dg:cover:v1:';
const GAP_MS = 150; // Spotify publishes no oEmbed rate limit; stay gentle
const TRACK = /^spotify:track:([A-Za-z0-9]{22})$/;
const IMAGE = /^https:\/\/[a-z0-9.-]+\.(spotifycdn\.com|scdn\.co)\//; // only Spotify's image CDNs

const sleep = ms => new Promise(r => setTimeout(r, ms));
function cacheGet(k) { try { const v = localStorage.getItem(CACHE + k); return v ? JSON.parse(v) : null; } catch { return null; } }
function cacheSet(k, v) { try { localStorage.setItem(CACHE + k, JSON.stringify(v)); } catch { /* full or blocked */ } }

/**
 * Sets `cover` on each album not looked up yet (no `cover` field): an image URL, or null when
 * Spotify has none. Albums whose lookup failed stay without the field and are tried again later.
 * Stops when onProgress returns false.
 */
export async function fetchCovers(albums, onProgress = () => {}) {
  const todo = [...new Set(albums)].filter(al => al.cover === undefined && TRACK.test(al.uri ?? ''));
  let last = 0;
  for (const [i, al] of todo.entries()) {
    if (onProgress(i + 1, todo.length) === false) return;
    const id = al.uri.match(TRACK)[1];
    let hit = cacheGet(id);
    if (!hit) {
      const wait = last + GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      let res;
      try { res = await fetch(OEMBED + encodeURIComponent(`https://open.spotify.com/track/${id}`)); } catch { continue; }
      if (res.status === 429) return; // rate limited: stop, the rest get covers on a later build
      if (!res.ok && res.status !== 404) continue; // transient: try again next build
      const body = res.ok ? await res.json().catch(() => null) : null;
      hit = { url: IMAGE.test(body?.thumbnail_url ?? '') ? body.thumbnail_url : null };
      cacheSet(id, hit);
    }
    al.cover = hit.url;
  }
}
