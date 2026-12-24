// Sharing a journey by link. The graph is packed into text (JSON, deflated, base64url), which the server keeps for a
// year (worker/index.js) under a short link, /s/<id>. If it can't be saved, the text itself is the link's #fragment. Only what the Journey shows goes in: each artist's name, the
// month of its first listen (days are spread evenly within the month on the way back, keeping the order), its
// genre lane and top tags, listener count, way-in song and album, one picture, and the links at or above the
// sharer's confidence threshold, weight only, plus which artists are the tour's highlights and the sharer's name if they typed one. No play counts, exact dates or other songs.
// A shared link is untrusted input: unpackShare checks every field and rebuilds picture URLs from allowlisted
// patterns, so nothing from the link reaches the page except as text (through esc) or as one of those URLs.
import { rarity, redundantLinks } from './graph.js';

export const SHARE = { PREFIX: '#j1.', MAX_CHARS: 200_000, MAX_BYTES: 1 << 20, MAX_NODES: 500, MAX_EDGES: 30_000, MAX_NAME: 30, ID: /^[A-Za-z0-9]{10}$/ };

// a typed or received name: one short line, without control characters or the ones that flip text direction
export const cleanName = s => [...s.replace(/[\p{Cc}\u2028-\u202e\u2066-\u2069]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, SHARE.MAX_NAME).join('');

// pictures: [code, the only URL shape accepted, URL from its captured part]
const IMG = [
  ['s', /^https:\/\/(?:i\.scdn\.co|[a-z0-9-]+\.spotifycdn\.com)\/image\/([0-9a-f]{40})$/, id => `https://i.scdn.co/image/${id}`],
  ['w', /^https:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\/([^/?#\s"'<>\\]{1,240})\?width=256$/, f => `https://commons.wikimedia.org/wiki/Special:FilePath/${f}?width=256`],
  ['f', /^https:\/\/assets\.fanart\.tv\/preview\/(music\/[0-9a-f-]{36}\/artistthumb\/[\w.-]{1,120})$/, p => `https://assets.fanart.tv/preview/${p}`],
];
const packImg = url => { for (const [k, re] of IMG) { const m = re.exec(url ?? ''); if (m) return k + m[1]; } return ''; };
const unpackImg = s => {
  const t = s && IMG.find(([k]) => k === s[0]), m = t && t[1].exec(t[2](s.slice(1)));
  return m ? t[2](m[1]) : null; // rebuilt, then checked against the same pattern
};

const DAY = 864e5;
const month = t => { const d = new Date(t); return (d.getUTCFullYear() - 2000) * 12 + d.getUTCMonth(); };
const wayIn = n => n.albums?.get(n.tracks?.get(n.firstTrack)?.album);

const b64url = bytes => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const deflate = async text => new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
async function inflate(bytes) { // capped, so a tiny link can't unpack into something huge
  const r = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), parts = [];
  for (let n = 0; ;) {
    const { done, value } = await r.read(); if (done) break;
    if ((n += value.length) > SHARE.MAX_BYTES) { r.cancel(); throw new Error('too big'); }
    parts.push(value);
  }
  return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
}

const yearOf = n => new Date(n.first).getUTCFullYear();
// one year of a graph: the artists first heard then, the earlier ones whose links lead to them (as drawn: not the
// redundant ones), and those links. Nothing else of the listener's history goes in the link, unused genre lanes included
function oneYear(graph, threshold, year) {
  const byId = new Map(graph.nodes.map(n => [n.id, n])), drawn = graph.edges.filter(e => e.weight >= threshold), gone = redundantLinks(drawn);
  const into = drawn.filter(e => !gone.has(e) && yearOf(byId.get(e.target)) === year), from = new Set(into.map(e => e.source));
  const nodes = graph.nodes.filter(n => yearOf(n) === year || from.has(n.id));
  return { nodes, edges: into, lanes: graph.lanes.filter(l => nodes.some(n => n.lane === l)) };
}

/** The fragment (starting '#j1.') for a graph: its artists, its links at or above `threshold`, the sharer's name if given, the ids of the tour's highlights, and the year if it's of one alone. */
export async function packShare(graph, threshold, name = '', picks = new Set(), year = null) {
  if (year) graph = oneYear(graph, threshold, year);
  const idx = new Map(graph.nodes.map((n, i) => [n.id, i]));
  const nodes = graph.nodes.map(n => [n.name, month(n.first), graph.lanes.indexOf(n.lane), n.listeners || 0,
    n.firstTrack ?? '', wayIn(n)?.name ?? '', packImg(wayIn(n)?.cover ?? n.image), n.tags.slice(0, 3)]);
  const edges = graph.edges.filter(e => e.weight >= threshold).map(e => [idx.get(e.source), idx.get(e.target), Math.round(e.weight * 1000)]);
  const h = graph.nodes.flatMap((n, i) => picks.has(n.id) ? [i] : []); // which, not why: no play counts
  return SHARE.PREFIX + b64url(await deflate(JSON.stringify({ v: 1, t: threshold, by: cleanName(name) || undefined, lanes: graph.lanes, nodes, edges, h: h.length ? h : undefined, y: year ?? undefined })));
}

/** Stores a packed graph and gives its short address, or the long one if that fails (offline, over a limit, no server in dev). */
export async function saveShare(packed) {
  try { // 4 s at most: browsers only let a click copy or share for about 5
    const res = await fetch('/api/share', { method: 'POST', body: packed, signal: AbortSignal.timeout(4000) }), id = await res.text();
    if (res.ok && SHARE.ID.test(id)) return '/s/' + id;
  } catch {}
  return '/' + packed;
}

/** The packed graph an address stands for: from storage for /s/<id>, else its fragment. Throws if it can't be had. */
export async function loadShare({ pathname, hash }) {
  if (!pathname.startsWith('/s/')) return hash;
  const id = pathname.slice(3).replace(/\/$/, '');
  const res = SHARE.ID.test(id) ? await fetch('/api/share/' + id).catch(() => null) : { status: 404 };
  if (res?.status === 404) throw new Error('This shared journey has expired or never existed');
  if (!res?.ok) throw new Error('Could not load this shared journey. Check your connection and reload the page.');
  return res.text();
}

/**
 * A graph from a fragment, shaped like buildGraph's ({ nodes, edges, lanes }) plus { threshold, by, year } (by: the sharer's name, or ''; year: if it's of one year, else null); null if
 * the fragment isn't a share link. Throws on a broken or tampered link.
 */
export async function unpackShare(hash) {
  if (!hash?.startsWith(SHARE.PREFIX)) return null;
  const bad = () => { throw new Error('This share link is broken or incomplete'); };
  const ok = c => c || bad();
  const str = (s, max, min = 0) => typeof s === 'string' && s.length >= min && s.length <= max;
  const int = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
  ok(hash.length <= SHARE.MAX_CHARS && /^[\w-]+$/.test(hash.slice(SHARE.PREFIX.length)));
  let d;
  try { d = JSON.parse(await inflate(unb64url(hash.slice(SHARE.PREFIX.length)))); } catch { bad(); }
  ok(d && d.v === 1 && typeof d.t === 'number' && d.t >= 0 && d.t <= 1 && (d.by === undefined || str(d.by, 200)));
  ok(Array.isArray(d.lanes) && d.lanes.length <= 20 && d.lanes.every(l => str(l, 60, 1)) && new Set(d.lanes).size === d.lanes.length);
  ok(Array.isArray(d.nodes) && d.nodes.length >= 1 && d.nodes.length <= SHARE.MAX_NODES);
  ok(Array.isArray(d.edges) && d.edges.length <= SHARE.MAX_EDGES);
  let prev = -1;
  for (const x of d.nodes) {
    ok(Array.isArray(x) && x.length === 8);
    const [name, m, lane, listeners, track, album, img, tags] = x;
    ok(str(name, 200, 1) && int(m, 0, 2400) && m >= prev && int(lane, 0, d.lanes.length - 1) && int(listeners, 0, 1e10)
      && str(track, 300) && str(album, 300) && str(img, 300) && Array.isArray(tags) && tags.length <= 5 && tags.every(t => str(t, 60, 1)));
    prev = m;
  }
  ok(new Set(d.nodes.map(x => x[0])).size === d.nodes.length); // names are the ids
  for (const e of d.edges) ok(Array.isArray(e) && e.length === 3 && int(e[0], 0, d.nodes.length - 1) && int(e[1], e[0] + 1, d.nodes.length - 1) && int(e[2], 0, 1000));

  ok(d.h === undefined || (Array.isArray(d.h) && d.h.length <= d.nodes.length && d.h.every(i => int(i, 0, d.nodes.length - 1)))); // older links have none
  const lastYear = 2000 + Math.floor(d.nodes.at(-1)[1] / 12);
  ok(d.y === undefined || d.y === lastYear); // a year's journey: earlier artists only led to it, and none came later

  // days spread evenly within each month, in the shared order
  const inMonth = new Map();
  for (const [, m] of d.nodes) inMonth.set(m, (inMonth.get(m) ?? 0) + 1);
  const seen = new Map();
  const nodes = d.nodes.map(([name, m, lane, listeners, track, album, img, tags]) => {
    const k = seen.get(m) ?? 0; seen.set(m, k + 1);
    const start = Date.UTC(2000, m, 1), days = (Date.UTC(2000, m + 1, 1) - start) / DAY;
    const first = start + Math.floor((k + 0.5) / inMonth.get(m) * days) * DAY;
    return {
      id: name, name, first, firstTrack: track, approx: true, // approx: only the month of `first` is real
      tracks: new Map(track ? [[track, { name: track, first, album: album || null }]] : []),
      albums: new Map(album ? [[album, { name: album, first }]] : []),
      listeners, rarity: rarity(listeners), tags, image: unpackImg(img), genre: tags[0] ?? 'untagged', lane: d.lanes[lane],
    };
  });
  for (const i of d.h ?? []) nodes[i].pick = true;
  const edges = d.edges.map(([s, t, w]) => ({ source: nodes[s].id, target: nodes[t].id, weight: w / 1000 }));
  return { nodes, edges, lanes: d.lanes, threshold: d.t, by: cleanName(d.by ?? ''), year: d.y ?? null };
}
