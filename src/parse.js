// Turns Spotify export JSON into a clean, sorted list of plays and per-artist stats.
// Supports both export formats:
//  - Extended streaming history (Streaming_History_Audio_*.json): ts, ms_played,
//    master_metadata_track_name, master_metadata_album_artist_name
//  - Account data (StreamingHistory_music_*.json): endTime, msPlayed, trackName, artistName

export const MIN_MS_PLAYED = 30_000; // plays shorter than this are treated as skips

export function normalizeRecord(r) {
  if ('master_metadata_album_artist_name' in r || 'ts' in r) {
    return {
      t: Date.parse(r.ts),
      artist: r.master_metadata_album_artist_name,
      track: r.master_metadata_track_name,
      ms: r.ms_played ?? 0,
    };
  }
  if ('artistName' in r) {
    // endTime is "YYYY-MM-DD HH:MM" in UTC
    return {
      t: Date.parse(String(r.endTime).replace(' ', 'T') + 'Z'),
      artist: r.artistName,
      track: r.trackName,
      ms: r.msPlayed ?? 0,
    };
  }
  return null;
}

/** records: array of raw export records (all files concatenated). */
export function parsePlays(records, minMs = MIN_MS_PLAYED) {
  const plays = [];
  for (const r of records) {
    const p = normalizeRecord(r);
    if (!p || !p.artist || !p.track || !Number.isFinite(p.t)) continue; // podcasts, broken rows
    if (p.ms < minMs) continue;
    plays.push(p);
  }
  plays.sort((a, b) => a.t - b.t);
  return plays;
}

/** Builds per-artist stats from sorted plays. */
export function buildArtists(plays) {
  const artists = new Map();
  for (const p of plays) {
    let a = artists.get(p.artist);
    if (!a) {
      a = { name: p.artist, first: p.t, firstTrack: p.track, times: [], ms: 0, tracks: new Map() };
      artists.set(p.artist, a);
    }
    a.times.push(p.t); // already chronological
    a.ms += p.ms;
    let s = a.tracks.get(p.track);
    if (!s) a.tracks.set(p.track, (s = { name: p.track, first: p.t, plays: 0 }));
    s.plays++;
  }
  for (const a of artists.values()) a.plays = a.times.length;
  return artists;
}

/** Keeps artists with at least minPlays, then the topN by play count. */
export function selectArtists(artists, { minPlays = 5, topN = 150 } = {}) {
  return [...artists.values()]
    .filter(a => a.plays >= minPlays)
    .sort((a, b) => b.plays - a.plays)
    .slice(0, topN);
}
