// npm run check: a journey survives the trip through a share link, and broken or hostile links are refused.
import assert from 'node:assert/strict';
import { demoData } from '../src/demo.js';
import { parsePlays, buildArtists, selectArtists } from '../src/parse.js';
import { buildGraph } from '../src/graph.js';
import { packShare, unpackShare, SHARE } from '../src/share.js';

const { records, enrich } = demoData();
const g = buildGraph(selectArtists(buildArtists(parsePlays(records))), enrich);
// real-looking pictures: a Spotify cover on the first artist, a Commons photo on the second, a hostile URL on the third
const al = [...g.nodes[0].albums.values()][0]; g.nodes[0].tracks.get(g.nodes[0].firstTrack).album = al.name;
al.cover = 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02' + 'a'.repeat(24);
g.nodes[1].albums = new Map(); g.nodes[1].image = 'https://commons.wikimedia.org/wiki/Special:FilePath/Some%20Band.jpg?width=256';
g.nodes[2].albums = new Map(); g.nodes[2].image = 'javascript:alert(1)';

const link = await packShare(g, 0.25);
const s = await unpackShare(link);
const kept = g.edges.filter(e => e.weight >= 0.25);
assert.equal(s.nodes.length, g.nodes.length);
assert.equal(s.edges.length, kept.length);
assert.deepEqual(s.nodes.map(n => n.id), g.nodes.map(n => n.id), 'order kept');
assert.deepEqual(s.nodes.map(n => n.lane), g.nodes.map(n => n.lane));
assert.deepEqual(s.nodes.map(n => n.rarity), g.nodes.map(n => n.rarity));
for (const [i, n] of s.nodes.entries()) {
  const o = g.nodes[i], a = new Date(n.first), b = new Date(o.first);
  assert.equal(a.getUTCFullYear() * 12 + a.getUTCMonth(), b.getUTCFullYear() * 12 + b.getUTCMonth(), 'same month');
  assert.equal(n.plays, undefined, 'no play counts');
  if (i) assert.ok(n.first > s.nodes[i - 1].first || a.getUTCMonth() !== new Date(s.nodes[i - 1].first).getUTCMonth(), 'order within a month');
}
for (const [i, e] of s.edges.entries()) assert.ok(Math.abs(e.weight - kept[i].weight) < 0.001 && e.source === kept[i].source && e.target === kept[i].target);
assert.equal(s.nodes[0].image, 'https://i.scdn.co/image/ab67616d00001e02' + 'a'.repeat(24));
assert.equal(s.nodes[1].image, 'https://commons.wikimedia.org/wiki/Special:FilePath/Some%20Band.jpg?width=256');
assert.equal(s.nodes[2].image, null, 'hostile picture URL dropped');
assert.equal(s.threshold, 0.25);
assert.equal(s.by, '', 'no name unless given');
assert.equal((await unpackShare(await packShare(g, 0.25, '  Zoë   B. '))).by, 'Zoë B.');
{ // the tour's highlights come along, and only when given
  const picks = new Set([g.nodes[0].id, g.nodes[5].id]);
  assert.deepEqual((await unpackShare(await packShare(g, 0.25, '', picks))).nodes.filter(n => n.pick).map(n => n.id), [...picks]);
  assert.ok(s.nodes.every(n => !n.pick));
}
{ // one year: its artists and the earlier ones linked to them, nothing else of the history
  const yearOf = n => new Date(n.first).getUTCFullYear(), Y = 2022, of = g.nodes.filter(n => yearOf(n) === Y).map(n => n.id);
  const y = await unpackShare(await packShare(g, 0.25, '', new Set([of[0], g.nodes[0].id]), Y)), rest = y.nodes.filter(n => yearOf(n) !== Y);
  assert.equal(y.year, Y); assert.equal(s.year, null);
  assert.deepEqual(y.nodes.filter(n => yearOf(n) === Y).map(n => n.id), of);
  assert.ok(rest.length > 0 && rest.every(n => yearOf(n) < Y && y.edges.some(e => e.source === n.id)));
  assert.ok(y.nodes.length < g.nodes.length && y.edges.every(e => of.includes(e.target)));
  assert.ok(y.lanes.every(l => y.nodes.some(n => n.lane === l)), 'no unused genres');
}
assert.equal(await unpackShare('#other'), null);

// hostile links: tampered fields, bad encoding, a deflate bomb
const { deflateRawSync } = await import('node:zlib');
const make = obj => SHARE.PREFIX + deflateRawSync(JSON.stringify(obj)).toString('base64url');
const base = { v: 1, t: 0.25, lanes: ['pop'], nodes: [['A', 240, 0, 100, 'x', '', '', ['pop']], ['B', 241, 0, 100, 'y', '', '', []]], edges: [[0, 1, 500]] };
assert.equal((await unpackShare(make(base))).edges.length, 1);
assert.equal((await unpackShare(make({ ...base, by: 'a\u202eb\n' + 'x'.repeat(90) }))).by, 'a b ' + 'x'.repeat(26), 'a received name is cleaned and cut');
const broken = [
  { ...base, by: { a: 1 } }, { ...base, by: 'x'.repeat(201) },        // a name that isn't text, or far too long
  { ...base, nodes: [base.nodes[1], base.nodes[0]] },                 // months out of order
  { ...base, edges: [[1, 0, 500]] },                                   // a link back in time
  { ...base, edges: [[0, 5, 500]] },                                   // a link to nowhere
  { ...base, nodes: [base.nodes[0], ['A', 241, 0, 1, '', '', '', []]] }, // the same name twice
  { ...base, nodes: [['A', 240, 3, 100, '', '', '', []]], edges: [] }, // no such lane
  { ...base, nodes: [[{}, 240, 0, 100, '', '', '', []]], edges: [] },  // a name that isn't text
  { ...base, h: [2] }, { ...base, h: 'A' }, { ...base, h: [0, 0, 0] }, // highlights that don't exist, or too many
  { ...base, y: 2019 }, { ...base, y: 2021 }, { ...base, y: '2020' }, // a year with later artists, with none, or not a number
  { ...base, v: 2 },
];
for (const b of broken) await assert.rejects(unpackShare(make(b)));
await assert.rejects(unpackShare(SHARE.PREFIX + '!!!'));
await assert.rejects(unpackShare(SHARE.PREFIX + 'AAAA'));
await assert.rejects(unpackShare(SHARE.PREFIX + deflateRawSync(' '.repeat(5e6)).toString('base64url')), 'deflate bomb');
console.log(`share ok: ${g.nodes.length} artists, ${kept.length} links in ${link.length} characters`);
