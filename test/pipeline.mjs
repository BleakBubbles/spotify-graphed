import { demoData } from '../src/demo.js';
import { parsePlays, buildArtists, selectArtists } from '../src/parse.js';
import { buildGraph, PARAMS } from '../src/graph.js';
import { layoutGraph } from '../src/layout.js';
const { records, enrich } = demoData();
const plays = parsePlays(records);
console.log('records', records.length, 'plays', plays.length);
const arts = buildArtists(plays);
console.log('Slowdive first', new Date(arts.get('Slowdive').first).toISOString().slice(0,10), arts.get('Slowdive').firstTrack);
const sel = selectArtists(arts);
const g = buildGraph(sel, enrich);
console.log('nodes', g.nodes.length, 'edges', g.edges.length, 'lanes', g.lanes);
const ws = g.edges.map(e=>e.weight).sort((a,b)=>a-b);
const q = p => ws[Math.floor(p*(ws.length-1))].toFixed(3);
console.log('weight quantiles', q(0), q(.25), q(.5), q(.75), q(.9), q(1));
console.log('>=0.35:', ws.filter(w=>w>=0.35).length, '>=0.25:', ws.filter(w=>w>=0.25).length);
for (const e of g.edges.sort((a,b)=>b.weight-a.weight).slice(0,8)) console.log(e.source,'->',e.target,e.weight.toFixed(2), e.similarity.toFixed(2), e.groundwork.toFixed(2), e.recency.toFixed(2));
const bridges = g.edges.filter(e => g.nodes.find(n=>n.id===e.source).genre !== g.nodes.find(n=>n.id===e.target).genre);
console.log('cross-genre', bridges.slice(0,6).map(e=>`${e.source}->${e.target} ${e.weight.toFixed(2)}`));
const L = layoutGraph(g);
console.log('layout', L.width, L.height, 'springs', L.springCount, g.nodes.slice(0,3).map(n=>[n.id, n.x|0, n.y|0]));

// edge routing: side-by-side artists connect right edge -> left edge; stacked ones top/bottom; no NaN
import { route } from '../src/render.js';
import assert from 'node:assert/strict';
const side = route({ x: 0, y: 0 }, { x: 400, y: 300 }, 60);
assert.match(side, /^M60,0/); assert.match(side, /L340,300$/);
const stacked = route({ x: 0, y: 0 }, { x: 10, y: 400 }, 60);
assert.match(stacked, /^M0,94/); assert.match(stacked, /L10,340$/);
// with an arrowhead: the path stops that far short, and clear of the cards peeking out of either stack
assert.match(route({ x: 0, y: 0 }, { x: 400, y: 50 }, 60, 10), /L330,50$/);
assert.match(route({ x: 0, y: 0 }, { x: 10, y: 400 }, 60, 10, () => 20), /L10,310$/);
assert.match(route({ x: 0, y: 400 }, { x: 10, y: 0 }, 60, 10, () => 20), /^M0,320/);
// rarity crests are the ports: links start at the earlier artist's crest tip and end (arrow included) at the later one's
assert.match(route({ x: 0, y: 0 }, { x: 400, y: 50 }, 60, 10, () => 0, () => 11), /^M71,0.*L319,50$/);
assert.ok(!/NaN/.test(route({ x: 0, y: 0 }, { x: 400, y: 0 }, 60)), 'straight edge has no NaN');
// diagonal neighbours, too close to jog between: out of a's right edge, across, then down into b's top (not backwards)
assert.match(route({ x: 0, y: 0 }, { x: 106, y: 130 }, 55, 10), /^M55,0.*L106,65$/);
assert.match(route({ x: 0, y: 130 }, { x: 106, y: 0 }, 55, 10), /^M55,130.*L106,99$/); // and up into b's label
console.log('routing ok');

// links coming in by first listen: the same links and weights as all at once, and which are redundant never changes
{
  const { addLinks, redundantLinks } = await import('../src/graph.js');
  const { records, enrich } = demoData(), artists = selectArtists(buildArtists(parsePlays(records)));
  const id = e => `${e.source}>${e.target}:${e.weight}`, hidden = es => [...redundantLinks(es.filter(e => e.weight >= 0.25))].map(id).sort();
  const full = buildGraph(artists, enrich), part = buildGraph(artists, new Map([...enrich].map(([k, e]) => [k, { ...e, similar: null }])));
  assert.equal(part.edges.length, 0); assert.deepEqual(part.lanes, full.lanes);
  layoutGraph(part);
  let before = [];
  for (const n of part.nodes) {
    n.e.similar = enrich.get(n.id).similar;
    assert.ok(addLinks(part).every(e => e.target === n.id));
    const now = hidden(part.edges); assert.ok(before.every(x => now.includes(x)), 'a redundant link stays redundant'); 
    assert.ok(now.filter(x => !before.includes(x)).every(x => x.includes('>' + n.id + ':')), 'a link already drawn stays drawn'); before = now;
  }
  assert.deepEqual(part.edges.map(id), full.edges.map(id));
  // settling: artists keep their x, and linked ones end up as close as in a map laid out with every link from the start
  const xs = part.nodes.map(n => n.x), apart = g => { const y = new Map(g.nodes.map(n => [n.id, n.y])), es = g.edges.filter(e => e.weight >= 0.35); return es.reduce((s, e) => s + Math.abs(y.get(e.source) - y.get(e.target)), 0) / es.length; };
  const was = part.nodes.map(n => n.y); layoutGraph(part); layoutGraph(full);
  assert.deepEqual(part.nodes.map(n => n.x), xs);
  assert.ok(apart(part) < apart(full) * 1.25, `settled ${apart(part)} vs ${apart(full)}`);
  console.log('filling in ok: settled', apart(part).toFixed(0), 'vs', apart(full).toFixed(0), 'px apart; moved up to', Math.max(...part.nodes.map((n, i) => Math.abs(n.y - was[i]))).toFixed(0), 'px');
}

// genre lanes: top to bottom in order of discovery, then "other", then "untagged"
{
  const { records, enrich } = demoData();
  const g3 = buildGraph(selectArtists(buildArtists(parsePlays(records))), enrich);
  const firstOf = l => Math.min(...g3.nodes.filter(n => n.lane === l).map(n => n.first));
  const real = g3.lanes.filter(l => l !== 'other' && l !== 'untagged');
  assert.ok(real.every((l, i) => i === 0 || firstOf(l) >= firstOf(real[i - 1])), 'lanes in discovery order');
  // tiny case: the earliest artist is untagged and there are more genres than lanes
  const a = (name, first) => ({ name, first, plays: 10, playTimes: [first], tracks: new Map() });
  const e = tags => ({ key: tags[0], listeners: 0, tags, similar: new Map() });
  const small = buildGraph([a('U', 1), a('X', 2), a('Y', 3), a('Z', 4)],
    new Map([['X', e(['jazz'])], ['Y', e(['rock'])], ['Z', e(['folk'])]]), { ...PARAMS, GENRE_LANES: 2 });
  assert.deepEqual(small.lanes, ['jazz', 'rock', 'other', 'untagged']);
  console.log('lane order ok:', g3.lanes.join(' > '));
}

// rarity: fixed ListenBrainz listener counts; unknown counts get no tier
{
  const { rarity } = await import('../src/graph.js');
  assert.deepEqual([299, 300, 1_999, 9_999, 49_999, 50_000, 0, undefined].map(n => rarity(n)),
    ['legendary', 'epic', 'epic', 'rare', 'uncommon', 'common', null, null]);
  console.log('rarity ok');
}

// stack and song flyout
import { flyoutSongs, stackAlbums, STYLE } from '../src/render.js';
// the way-in song's album on top, then the albums of the songs behind it; account-data export gets no albums
{
  const rec = (ts, track, album, id) => ({ ts, ms_played: 60000, master_metadata_track_name: track,
    master_metadata_album_artist_name: 'A', master_metadata_album_album_name: album, spotify_track_uri: `spotify:track:${id}` });
  const plays = parsePlays([
    rec('2020-01-01T00:00:00Z', 't1', 'Debut', 'a'.repeat(22)),
    ...Array.from({ length: 5 }, (_, i) => rec(`2020-02-0${i + 1}T00:00:00Z`, 't2', 'Big One', 'b'.repeat(22))),
    ...Array.from({ length: 3 }, (_, i) => rec(`2020-03-0${i + 1}T00:00:00Z`, 't3', 'Middle', 'c'.repeat(22))),
    rec('2020-04-01T00:00:00Z', 't4', 'Big One', 'd'.repeat(22)),
  ]);
  const A = buildArtists(plays).get('A');
  assert.deepEqual(stackAlbums(A).map(al => al.name), ['Debut', 'Big One', 'Middle', 'Big One']);
  assert.equal(stackAlbums(A)[1].uri, 'spotify:track:' + 'b'.repeat(22));
  const old = buildArtists(parsePlays([{ endTime: '2020-01-01 10:00', msPlayed: 60000, trackName: 't', artistName: 'B' }])).get('B');
  assert.deepEqual(stackAlbums(old).filter(Boolean), []);
  console.log('stack ok');
}

// the cards behind the way-in song: other top songs by plays, in first-listen order; "+N more" takes the last card
{
  const D = 864e5, track = (name, first, plays) => [name, { name, first, plays, album: null }];
  const n = { firstTrack: 'a', tracks: new Map([track('a', 0, 5), track('b', 10 * D, 9), track('c', 20 * D, 1),
    track('d', 400 * D, 7), track('e', 410 * D, 3)]) };
  const fly = flyoutSongs(n, { ...STYLE, SONGS_SHOWN: 3 }); // 4 other songs, 3 cards: 2 songs + "+2 more"
  assert.deepEqual(fly.tiles.map(t => t.s.name), ['b', 'd'], 'top 2 by plays, way-in excluded, by first listen');
  assert.deepEqual(fly.tiles.map(t => t.gap), [null, '13 mo later'], 'first gap measured from the way-in song');
  assert.deepEqual(fly.more.map(s => s.name), ['e', 'c'], 'rest, most played first');
  const all = flyoutSongs(n, { ...STYLE, SONGS_SHOWN: 4 });
  assert.deepEqual([all.tiles.length, all.more.length], [4, 0], 'exactly enough cards: no "more"');
  console.log('song flyout ok');
}

// the export can be dropped in as its zip: only the listening history comes out, deflated and stored entries alike
{
  const { unzip } = await import('../src/unzip.js');
  const { HISTORY } = await import('../src/parse.js');
  const { readFileSync } = await import('node:fs');
  const zip = readFileSync(new URL('./fixtures/my_spotify_data.zip', import.meta.url));
  const files = await unzip(zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength), n => HISTORY.test(n));
  assert.deepEqual(files.map(f => f.name.split('/').pop()), ['Streaming_History_Audio_2020.json', 'StreamingHistory_music_0.json']);
  assert.equal(files[0].text, readFileSync(new URL('./fixtures/Streaming_History_Audio_2020.json', import.meta.url), 'utf8'));
  assert.equal(JSON.parse(files[1].text)[0].artistName, 'A');
  await assert.rejects(unzip(new ArrayBuffer(40)), /not a zip/);
  console.log('unzip ok');
}

// redundant links: dropped only when a path of links at least as confident connects the same pair
import { redundantLinks } from '../src/graph.js';
{
  const L = (source, target, weight) => ({ source, target, weight });
  const ab = L('A', 'B', 0.6), bc = L('B', 'C', 0.5), ac = L('A', 'C', 0.4), cd = L('C', 'D', 0.3), ad = L('A', 'D', 0.9);
  const r = redundantLinks([ab, bc, ac, cd, ad]);
  assert.ok(r.has(ac));             // A→B→C, every link stronger
  assert.ok(!r.has(ad));            // the only other path runs through a weaker link (C→D)
  assert.equal(r.size, 1);
  const x = L('X', 'Y', 0.5), y = L('Y', 'Z', 0.5), z = L('X', 'Z', 0.5); // ties count as explained
  assert.deepEqual([...redundantLinks([x, y, z])], [z]);
  // every dropped link is still explained by the links that remain
  const vis = g.edges.filter(e => e.weight >= 0.25), gone = redundantLinks(vis), kept = vis.filter(e => !gone.has(e));
  for (const e of gone) assert.ok(redundantLinks([...kept, e]).has(e));
  console.log(`redundant links ok: ${gone.size} of ${vis.length} visible links at 0.25 are redundant`);
}

// journey: the story in first-listen order, and steps grouped by density
import { buildJourney, chunkSteps, highlights, byLane, duration, highlightSteps, legs, visits, aim, JOURNEY, tiers } from '../src/journey.js';
{
  layoutGraph(g); // the steps need positions
  const J = buildJourney(g, 0.25);
  assert.equal(J.steps.length, g.nodes.length);
  assert.ok(J.steps.every((s, i) => !i || J.steps[i - 1].n.first <= s.n.first));
  { // the end's rarity tiles: every tier, most common first; unknown listener counts aren't counted
    assert.deepEqual(tiers([{ rarity: 'epic' }, { rarity: null }, { rarity: 'common' }, { rarity: 'epic' }]),
      [['common', 1], ['uncommon', 0], ['rare', 0], ['epic', 2], ['legendary', 0]]);
    assert.equal(J.tiers.reduce((sum, [, n]) => sum + n, 0), g.nodes.filter(n => n.listeners > 0).length);
  }
  { // artists hidden on the map ("All artists" off) are left out; nobody's story runs through them
    const lone = g.nodes.filter(n => !g.edges.some(e => e.weight >= 0.7 && (e.source === n.id || e.target === n.id)));
    assert.ok(lone.length > 0); // the demo has none at 0.25; 0.7 leaves some alone
    const Js = buildJourney(g, 0.7, new Set(lone.map(n => n.id)));
    assert.equal(Js.steps.length, g.nodes.length - lone.length);
    assert.ok(Js.steps.every(s => !lone.includes(s.n) && !lone.includes(s.from)));
  }
  const steps = chunkSteps(J.steps, { W: 885, H: 936, P: 120 });
  assert.deepEqual(steps.flat(), J.steps); // every artist once, in order
  for (const st of steps) {
    assert.ok(st.length <= JOURNEY.MAX_N);
    for (let i = 1; i < st.length; i++) assert.ok(st[i].n.first - st[i - 1].n.first < JOURNEY.GAP_DAYS * 864e5);
  }
  { // highlights: the first, the rarest, the most played, the first of the big genres, and one in every year
    const n = (id, y, plays, listeners, lane) => ({ id, first: Date.UTC(y, 0, 1), plays, listeners, lane });
    const ns = [n('first', 2018, 6, 9e5, 'pop'), n('b', 2018, 5, 8e5, 'pop'), n('jazz', 2019, 5, 8e5, 'jazz'), n('rare', 2019, 5, 90, 'pop'),
      n('fav', 2020, 900, 8e5, 'pop'), n('odd', 2020, 5, null, 'other'), n('quiet', 2021, 5, 8e5, 'pop'), n('gap', 2021, 7, 8e5, 'pop')];
    const P = { rarest: 1, plays: 1, genres: 2 };
    assert.deepEqual([...highlights(ns, P).keys()].sort(), ['fav', 'first', 'gap', 'jazz', 'rare']);
    assert.deepEqual([...highlights(ns.map(x => ({ ...x, plays: undefined })), P).keys()].sort(), ['fav', 'first', 'jazz', 'quiet', 'rare'], 'no play counts: the first of each empty year');
    assert.deepEqual([...highlights(ns, P).values()], ['First artist', 'Rarest find', 'Most played', 'First jazz artist', 'Most played find of 2021']);
    // a shared map's own picks win. Why, only as far as the map shows it: not for a favourite
    assert.deepEqual([...highlights(ns.map(x => ({ ...x, plays: undefined, pick: x.id === 'fav' || x.id === 'jazz' })), P)], [['jazz', 'First jazz artist'], ['fav', '']]);
  }
  { // one year: only its artists, and reasons that say which year they're about
    const y = buildJourney(g, 0.25, new Set(), 2022).steps.map(s => s.n);
    assert.ok(y.length > 0 && y.length < g.nodes.length && y.every(n => new Date(n.first).getUTCFullYear() === 2022));
    const why = [...highlights(y, JOURNEY.PICKS, 2022).values()];
    assert.ok(why[0] === 'First find of 2022' && why.every(w => w.endsWith(' of 2022')), why.join());
  }
  { // camera legs: neighbouring lanes together, a tall lane whole even if its first artist would fit with the ones above, one too tall split top to bottom
    const cam = { W: 885, H: 936, P: 120 }, at = (lane, ...ys) => ys.map(y => ({ lane, n: { x: 0, y } })), ys = st => legs(st, cam).map(l => l.map(s => s.n.y));
    assert.deepEqual(ys([...at(0, 0), ...at(1, 150), ...at(2, 330, 640)]), [[0, 150], [330, 640]]);
    assert.deepEqual(ys(at(0, 2000, 0, 1900, 100)), [[0, 100], [1900, 2000]]);
    // it goes through them from whichever end is nearer
    const two = [...at(0, 0), ...at(1, 2000)], first = from => visits(two, cam, undefined, from).stops[0][0].n.y;
    assert.deepEqual([first(undefined), first(-100), first(2100)], [0, 0, 2000]);
    // the camera stays put when they're in view, else moves up or down only as far as it must; from another zoom it centres them
    const go = (x, y, k = 1) => aim([{ n: { x, y } }], { t: { x: 500, y: 300, k }, W: 1000, P: 100 }, 600, 1); // looking at (0, 0)
    assert.deepEqual([go(200, 100), go(900, 100), go(0, 400), go(0, -400), go(200, 100, 2)], [[0, 0], [900, 0], [0, 220], [0, -220], [200, 100]]);
  }
  const picks = highlights(g.nodes);
  { // the highlights tour still introduces every artist once, in order; quick steps hold only the others
    const hs = highlightSteps(J.steps, picks, { W: 885, H: 936, P: 120 });
    assert.deepEqual(hs.flatMap(st => [...st]), J.steps);
    const cam = { W: 885, H: 936, P: 120 };
    assert.ok(duration(hs, cam) < duration(steps, cam), 'highlights are the shorter tour');
    for (const st of hs.filter(st => st.quick)) { // a summary's camera legs: everyone once, lanes top to bottom, never too small
      const ls = legs(st, cam), kMin = JOURNEY.portrait(cam.W, cam.H) / cam.P, span = (l, f) => Math.max(...l.map(f)) - Math.min(...l.map(f));
      assert.deepEqual(ls.flat().sort((a, b) => a.i - b.i), [...st]);
      const v = visits(st, cam);
      assert.ok(v.stops.length <= JOURNEY.QUICK.MAX_LEGS);
      assert.deepEqual([...v.stops.flat(), ...v.rest].sort((a, b) => a.i - b.i), [...st]);
      assert.ok(ls.flat().every((s, i, a) => !i || a[i - 1].lane <= s.lane));
      for (const l of ls) assert.ok(l.length === 1 || Math.min(cam.W / (span(l, s => s.n.x) + 2.6 * cam.P), cam.H * 0.5 / (span(l, s => s.n.y) + 2.4 * cam.P)) >= kMin);
    }
    assert.ok(hs.every(st => st.every(s => picks.has(s.n.id) !== st.quick) && st.length <= (st.quick ? JOURNEY.QUICK : JOURNEY).MAX_N));
  }
  { // a quick step's boxes: lanes in the map's order, everyone in one, in the order they were heard
    const boxes = byLane(J.steps, g.lanes);
    assert.deepEqual(boxes.map(([l]) => l), g.lanes.filter(l => J.steps.some(s => s.n.lane === l)));
    assert.deepEqual(boxes.flatMap(([, ss]) => ss).sort((a, b) => a.i - b.i), J.steps);
    assert.ok(boxes.every(([l, ss]) => ss.every((s, i) => s.n.lane === l && (!i || ss[i - 1].i < s.i))));
  }
  console.log(`journey ok: ${J.steps.length} artists in ${steps.length} steps, ${picks.size} highlights`);
}
