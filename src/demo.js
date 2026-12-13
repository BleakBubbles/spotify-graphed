// The demo: a made-up listener of real artists, so the graph can be tried without an export. The artists, songs,
// covers and similarity are a snapshot of the real thing (demo-data.js), so nothing is looked up. Produces records
// in Spotify's extended-export format and the enrichment map metabrainz.js would return.

import { norm } from './names.js';
import { ARTISTS } from './demo-data.js';

function rng(seed) { // mulberry32
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const END = Date.parse('2026-11-30T00:00:00Z');
const WEEK = 7 * 86_400_000;

export function demoData() {
  const rand = rng(42);
  const records = [];
  const push = (t, artist, [track, album], ms) => records.push({
    ts: new Date(t).toISOString(), ms_played: ms,
    master_metadata_track_name: track, master_metadata_album_artist_name: artist,
    master_metadata_album_album_name: Object.keys(ARTISTS[artist].albums)[album],
  });

  for (const [name, { start, peak, songs }] of Object.entries(ARTISTS)) {
    let t = Date.parse(start + '-01T00:00:00Z') + rand() * 20 * 86_400_000;
    let week = 0;
    while (t < END) {
      const n = Math.floor((peak * Math.exp(-week / 50) + 0.4) * (0.5 + rand()));
      for (let i = 0; i < n; i++) {
        // songs unlock over time, so first songs differ from later favourites
        const unlocked = Math.min(songs.length, 1 + Math.floor(week / 6));
        push(t + rand() * WEEK, name, songs[Math.floor(rand() ** 1.5 * unlocked)], 60_000 + rand() * 180_000);
      }
      t += WEEK; week++;
    }
  }
  // Shuffle skips that should NOT count as a first listen (filtered by the 30 s rule)
  push(Date.parse('2019-03-10T12:00:00Z'), 'Slowdive', ARTISTS.Slowdive.songs[1], 8_000);
  push(Date.parse('2019-05-02T12:00:00Z'), 'Miles Davis', ARTISTS['Miles Davis'].songs[1], 4_000);

  const enrich = new Map(Object.entries(ARTISTS).map(([name, { listeners, tags, similar }]) =>
    [name, { key: norm(name), listeners, tags, similar: new Map(Object.entries(similar).map(([b, s]) => [norm(b), s])) }]));
  return { records, enrich };
}

/** Sets the snapshot's covers on the demo's albums. */
export function addDemoCovers(artists) {
  for (const a of artists) for (const al of a.albums.values()) al.cover = `https://i.scdn.co/image/${ARTISTS[a.name].albums[al.name]}`;
}
