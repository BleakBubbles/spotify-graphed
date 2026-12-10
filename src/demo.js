// Synthetic demo: a made-up listener and made-up artists, so the graph can be tried
// without an export or API key. Produces records in Spotify's extended-export format
// (with made-up albums, but no track URIs, so nothing is looked up), a fake enrichment
// map (what metabrainz.js would return), and generated placeholder album covers.

import { norm } from './names.js';

function rng(seed) { // mulberry32
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// [name, genre tags, tier (0 = mainstream gateway … 3 = deep cut), start "YYYY-MM", peak plays/week]
const ARTISTS = [
  ['Paper Lanterns', ['indie rock', 'indie', 'alternative'], 0, '2019-02', 14],
  ['Glass Harbor', ['indie rock', 'indie', 'dream pop'], 1, '2019-06', 8],
  ['The Quiet Arcade', ['indie rock', 'post-punk', 'indie'], 2, '2019-11', 6],
  ['Moth Parade', ['indie rock', 'slowcore', 'lo-fi'], 3, '2020-05', 5],
  ['Lowfield', ['indie rock', 'slowcore', 'sadcore'], 3, '2021-01', 4],
  ['Haze Theory', ['shoegaze', 'dream pop', 'indie'], 1, '2020-02', 9],
  ['Velvet Static', ['shoegaze', 'noise pop', 'dream pop'], 2, '2020-08', 7],
  ['Driftwell', ['shoegaze', 'ambient', 'dream pop'], 3, '2021-03', 5],
  ['Pale Signal', ['shoegaze', 'blackgaze', 'post-rock'], 3, '2022-01', 4],
  ['Neon Atlas', ['electronic', 'synthpop', 'dance'], 0, '2019-04', 10],
  ['Circuit Bloom', ['electronic', 'idm', 'downtempo'], 1, '2020-10', 7],
  ['Ghostline', ['electronic', 'idm', 'glitch'], 2, '2021-06', 6],
  ['Sub Aurora', ['electronic', 'ambient', 'drone'], 3, '2021-09', 6],
  ['Tidal Form', ['electronic', 'ambient', 'idm'], 3, '2022-06', 4],
  ['Club Meridian', ['house', 'electronic', 'dance'], 0, '2021-11', 9],
  ['Deep Orchard', ['house', 'deep house', 'electronic'], 2, '2022-04', 6],
  ['Low Hum Society', ['house', 'deep house', 'minimal'], 3, '2023-01', 5],
  ['Kid Concrete', ['hip-hop', 'rap', 'pop rap'], 0, '2019-01', 12],
  ['Marlo Vance', ['hip-hop', 'rap', 'conscious hip hop'], 1, '2019-09', 8],
  ['Blocktape', ['hip-hop', 'boom bap', 'underground hip hop'], 2, '2020-07', 6],
  ['Sage Rivers', ['hip-hop', 'jazz rap', 'jazz'], 3, '2022-09', 7],
  ['The Blue Hour Trio', ['jazz', 'piano jazz', 'cool jazz'], 1, '2023-03', 8],
  ['Nadia Okoro Quintet', ['jazz', 'spiritual jazz', 'modal jazz'], 2, '2023-10', 6],
  ['Ellis Fane', ['jazz', 'free jazz', 'avant-garde'], 3, '2024-08', 4],
  ['June Arcadia', ['pop', 'synthpop', 'indie pop'], 0, '2019-01', 6],
];

// Cross-genre bridges (artist A, artist B, Last.fm match)
const BRIDGES = [
  ['Driftwell', 'Sub Aurora', 0.62],
  ['Sage Rivers', 'The Blue Hour Trio', 0.55],
  ['Neon Atlas', 'Club Meridian', 0.7],
  ['Glass Harbor', 'Haze Theory', 0.66],
  ['June Arcadia', 'Neon Atlas', 0.5],
];

const WORDS = ['Static', 'Harbor', 'Summer', 'Glass', 'Paper', 'Neon', 'Window', 'Orbit', 'Field', 'Signal',
  'Ghost', 'Velvet', 'Coastline', 'Morning', 'Ember', 'Silver', 'Hollow', 'Tide', 'Weather', 'Lantern'];

const END = Date.parse('2026-11-30T00:00:00Z');
const WEEK = 7 * 86_400_000;

const ALBUM_WORDS = ['Afterglow', 'Low Tide', 'Northern', 'Quiet Hours', 'Second Light', 'Paper Moons', 'Undertow',
  'Blue Room', 'Late Bloom', 'Distant Shore', 'Small Hours', 'Open Water'];

export function demoData() {
  const rand = rng(42);
  const albumRand = rng(7); // separate generator, so adding albums didn't change the rest of the demo
  const records = [];
  const albumOf = new Map(); // "artist|track" -> album
  const push = (t, artist, track, ms) => records.push({
    ts: new Date(t).toISOString(), ms_played: ms,
    master_metadata_track_name: track, master_metadata_album_artist_name: artist,
    master_metadata_album_album_name: albumOf.get(artist + '|' + track) ?? null,
  });

  for (const [name, , tier, start, peak] of ARTISTS) {
    const tracks = Array.from({ length: 6 + Math.floor(rand() * 8) },
      () => `${WORDS[Math.floor(rand() * WORDS.length)]} ${WORDS[Math.floor(rand() * WORDS.length)]}`);
    // 1-3 albums; earlier tracks on earlier albums
    const albums = Array.from({ length: 1 + Math.floor(albumRand() * 3) }, () => ALBUM_WORDS[Math.floor(albumRand() * ALBUM_WORDS.length)]);
    tracks.forEach((tr, i) => albumOf.set(name + '|' + tr, albums[Math.floor(i / tracks.length * albums.length)]));
    let t = Date.parse(start + '-01T00:00:00Z') + rand() * 20 * 86_400_000;
    let week = 0;
    while (t < END) {
      const rate = peak * Math.exp(-week / (30 + 20 * (3 - tier))) + 0.4;
      const n = Math.floor(rate * (0.5 + rand()));
      for (let i = 0; i < n; i++) {
        // newer tracks unlock over time, so first songs differ from later favourites
        const unlocked = Math.min(tracks.length, 1 + Math.floor(week / 6));
        const track = tracks[Math.floor(rand() ** 1.5 * unlocked)];
        push(t + rand() * WEEK, name, track, 60_000 + rand() * 180_000);
      }
      t += WEEK; week++;
    }
  }
  // Shuffle skips that should NOT count as a first listen (filtered by the 30 s rule)
  push(Date.parse('2019-03-10T12:00:00Z'), 'Velvet Static', 'Hollow Signal', 8_000);
  push(Date.parse('2019-05-02T12:00:00Z'), 'Ellis Fane', 'Ember Tide', 4_000);

  // Fake enrichment
  const listeners = [150_000, 25_000, 4_000, 400]; // ListenBrainz-scale user counts, by popularity tier
  const enrich = new Map();
  for (const [name, tags, tier] of ARTISTS) {
    enrich.set(name, { key: norm(name), listeners: Math.round(listeners[tier] * (0.3 + rand() * 1.4)), tags, similar: new Map() });
  }
  for (const [a, ta, ia] of ARTISTS) for (const [b, tb, ib] of ARTISTS) {
    if (a === b || ta[0] !== tb[0]) continue;
    enrich.get(a).similar.set(norm(b), +(Math.max(0.15, 0.95 - 0.22 * Math.abs(ia - ib)) - rand() * 0.1).toFixed(3));
  }
  for (const [a, b, m] of BRIDGES) {
    enrich.get(a).similar.set(norm(b), m);
    enrich.get(b).similar.set(norm(a), m);
  }
  return { records, enrich };
}

/** Generated placeholder covers for all the demo's made-up albums (deterministic per album). */
export function addDemoCovers(artists) {
  for (const a of artists) for (const al of a.albums.values()) {
    let h = 0;
    for (const c of a.name + al.name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const hue = h % 360, shape = h % 3;
    const art = [
      `<circle cx='190' cy='110' r='70' fill='hsl(${hue},45%,62%)'/>`,
      `<rect x='40' y='40' width='220' height='120' rx='8' fill='hsl(${hue},45%,62%)'/>`,
      `<path d='M0 190 L150 40 L300 190Z' fill='hsl(${hue},45%,62%)'/>`,
    ][shape];
    const title = al.name.replace(/[<&'"]/g, '');
    al.cover = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'>
      <rect width='300' height='300' fill='hsl(${hue},30%,20%)'/>${art}
      <text x='24' y='270' fill='#fff' font-family='DM Sans,sans-serif' font-weight='900' font-size='30'>${title}</text></svg>`);
  }
}
