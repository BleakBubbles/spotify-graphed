// Draws the graph into an <svg>: an endless background grid, a time axis, artist portraits,
// and weighted edges routed orthogonally with rounded elbows. Geometric zoom: the whole
// world scales. Hover an artist to isolate its edges, hover an edge for its weight
// breakdown, click an artist to expand its songs.

import * as d3 from 'd3';
import { LAYOUT } from './layout.js';
import { redundantLinks, PARAMS } from './graph.js';

export const STYLE = {
  CURVE: 0.6,          // gentle curve on weight -> opacity/width
  MIN_OPACITY: 0.15,
  MIN_WIDTH: 1.5,
  MAX_WIDTH: 7,
  EDGE_COLOR: '#d9d9d9', // one neutral tone for every edge
  ELBOW: 24,           // corner radius of edge bends, world px
  ARROW: 10,           // arrowhead length (and width) where a link enters the later artist, world px
  DOT: 10,             // diameter of the dot where a link leaves the earlier artist, world px
  PORTRAITS_ACROSS: 7, // the default view is about this many portraits wide...
  FAR_PX: 40, // portraits smaller than this on screen drop the frames' fine detail and moving light (.far)
  MIN_PORTRAIT_PX: 110, // ...or fewer, so a portrait is at least this big on screen (phones: about 3 across)
  STACK_OFFSET: 4,     // how far each card behind the top one peeks out above it (world px)
  STACK_SPREAD: 10,    // ...and how far on hover, when the stack fans up to say "this opens"
  SONGS_SHOWN: 5,      // cards in an opened artist's song column; with more songs than that, the last is "+N more"
  SONG_STEP: 180,      // card centre to card centre along the flyout path: a card (LAYOUT.PORTRAIT), its name and date, and a gap
  GAP_DAYS: 90,        // a longer gap between two songs' first plays gets a "7 mo later" note
  // Rarity frames (graph.js decides the tier), inset on the artist card so nothing else moves. Each tier
  // adds to the last, so rarity reads from more than colour: w = frame width (world px), metal = light (gems,
  // lips), base (the flat frame), dark (grooves, outlines); grooves = [count, width px, depth 0..1] of engraved channels round the frame (depth = how far the groove's colour
  // stands out from the metal: rare almost blends in, legendary is pronounced);
  // bevel = bright inner edge; crest = [half-width, height] of an arched ornament with a gem in the middle of
  // each edge, pointing outward so it never covers the art (links stop at its tip: it's their port);
  // corners = [half-width, height, sink] of side-crest arches coming out from under the four corners (only the
  // part outside the card is drawn; h - sink shows past the corner point; half-width 17.6 makes the legs meet the
  // frame edges 32 px apart, the side crests' base: solved numerically for h 26, sink 18, CORNER_K, so re-solve if those change); ornate = an engraved echo inside the crest; shine = a highlight sweeping round it; glow = a halo.
  // sheen = [strength 0..1, half-width] of the reflection of a light fixed to the screen: it slides across
  // the frame as the card moves on screen (pan, zoom). Shinier tiers: stronger, sharper. glints = how many
  // little stars twinkle on the frame at rest. pane = [strength, half-width] of the same light's reflection in
  // the pane over the art: much fainter and broader than the frame's so the cover stays readable; plastic on
  // uncommon up to crystal on legendary (stronger, sharper). The frame casts a faint, short shadow onto the
  // art just inside it (INSET_SHADOW, INSET_DEPTH), light enough that the cover still shows as it is.
  INSET_SHADOW: 0.3,   // how dark that shadow is where it starts, at the frame's inner edge (was 0.55, too recessed)
  INSET_DEPTH: 5,      // how far it reaches into the art (was 8)
  LIGHT_DISTANCE: 150, // how close the light over the screen centre is (screen px): closer = the sheen sweeps faster as you pan
  FRAMES: {
    uncommon:  { w: 4, metal: ['#f2f4f6', '#aab2bb', '#5f6872'], sheen: [0.3, 0.08], pane: [0.1, 0.3] },
    rare:      { w: 6, metal: ['#dcefff', '#4d8fe3', '#1b4892'], sheen: [0.5, 0.05], pane: [0.15, 0.2], grooves: [1, 1, 0.3], bevel: true },
    epic:      { w: 7, metal: ['#f1e3ff', '#a467f2', '#4f2194'], sheen: [0.7, 0.035], pane: [0.2, 0.13], grooves: [1, 1.6, 0.6], glints: 2, bevel: true, crest: [11, 7] },
    legendary: { w: 9, metal: ['#fff5cc', '#f2bd40', '#93620f'], sheen: [0.95, 0.025], pane: [0.27, 0.08], grooves: [2, 2.2, 1], glints: 4, bevel: true, crest: [16, 11], corners: [17.6, 26, 18], ornate: true, shine: true, glow: true },
  },
};

const fmtDate = d3.utcFormat('%b %-d, %Y');
const fmtMonth = d3.utcFormat('%B %Y');
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// The album of the artist's first song (the way in): the top card of its stack
const wayInAlbum = n => n.albums?.get(n.tracks?.get(n.firstTrack)?.album);
// The artist's picture: that album's cover, else an artist photo
const picture = n => wayInAlbum(n)?.cover ?? n.image ?? null;
const credit = n => {
  const p = picture(n);
  if (!p || p.startsWith('data:')) return '';
  return /spotifycdn\.com|scdn\.co/.test(p) ? 'Cover: Spotify' : p.includes('fanart.tv') ? 'Photo: fanart.tv' : 'Photo: Wikimedia Commons';
};
const fmtShort = d3.utcFormat("%b '%y");
const gapText = days => { const m = Math.round(days / 30.44); return m >= 24 ? `${Math.round(m / 12)} yr later` : `${m} mo later`; };
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/**
 * The cards behind an artist's top card (its way-in song), which fly out into a column when it opens:
 * its other top songs by plays, in first-listen order, at most SONGS_SHOWN cards. When the artist has
 * more songs than that, the last card is "+N more" (not in the stack) and `more` holds the rest, most
 * played first. A long gap since the previous song (the way-in song, for the first card) gets a note.
 */
export function flyoutSongs(n, S = STYLE) {
  const wayIn = n.tracks.get(n.firstTrack);
  const all = [...n.tracks.values()].filter(s => s !== wayIn).sort((a, b) => b.plays - a.plays);
  const shown = all.length > S.SONGS_SHOWN ? S.SONGS_SHOWN - 1 : S.SONGS_SHOWN;
  const songs = all.slice(0, shown).sort((a, b) => a.first - b.first);
  const tiles = songs.map((s, i) => {
    const prev = i ? songs[i - 1] : wayIn, days = prev ? (s.first - prev.first) / 864e5 : 0;
    return { s, gap: days > S.GAP_DAYS ? gapText(days) : null, album: n.albums?.get(s.album) };
  });
  return { tiles, more: all.slice(songs.length) };
}

/** Every album whose cover an artist's stack shows, top card first (may hold undefined: no album info). */
export const stackAlbums = n => [wayInAlbum(n), ...flyoutSongs(n).tiles.map(t => t.album)];

const initials = name => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => [...w][0]).join('').toUpperCase();

/** SVG path through orthogonal points [[x,y],...], each bend rounded to radius r. */
export function elbowPath(pts, r = STYLE.ELBOW) {
  const toward = (c, p, d) => { const len = Math.hypot(p[0] - c[0], p[1] - c[1]) || 1; return [c[0] + (p[0] - c[0]) / len * d, c[1] + (p[1] - c[1]) / len * d]; };
  let d = `M${pts[0]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [p, c, n] = [pts[i - 1], pts[i], pts[i + 1]];
    const rr = Math.min(r, Math.hypot(c[0] - p[0], c[1] - p[1]) / 2, Math.hypot(n[0] - c[0], n[1] - c[1]) / 2);
    d += `L${toward(c, p, rr)}Q${c} ${toward(c, n, rr)}`;
  }
  return d + `L${pts.at(-1)}`;
}

/**
 * Orthogonal route from an earlier artist a to a later artist b (world coordinates). It stops `arrow`
 * short of b, where the arrowhead goes, and keeps clear of the cards sticking up out of either
 * artist's stack (`peek(n)`) and of the rarity crest in the middle of each edge (`port(n)`: links start and
 * end at its tip), both in world px.
 */
export function route(a, b, R = LAYOUT.PORTRAIT / 2, arrow = 0, peek = () => 0, port = () => 0) {
  const LABEL = 34; // the name sits under a portrait; vertical routes leave/enter below it
  const ax = a.x + R + port(a), bx = b.x - R - port(b) - arrow;
  if (bx - ax >= arrow) { // side by side: out of a's right edge, across, into b's left edge
    const mx = (ax + bx + arrow) / 2;
    return elbowPath([[ax, a.y], [mx, a.y], [mx, b.y], [bx, b.y]]);
  }
  // first heard at about the same time, so stacked: leave from a's bottom/top, enter b's top/bottom
  const down = b.y >= a.y, top = n => R + Math.max(peek(n), port(n));
  const y1 = down ? a.y + R + LABEL : a.y - top(a), y2 = down ? b.y - top(b) - arrow : b.y + R + LABEL + arrow;
  // too close for a jog between them (a's bottom is already past b's top): the vertical legs would run backwards
  // and the arrow point away from b. Leave a's right edge instead, cross to over (or under) b, and turn into it
  if ((down ? y2 - y1 : y1 - y2) < arrow && b.x - ax >= arrow && (down ? y2 - a.y : a.y - y2) >= arrow)
    return elbowPath([[ax, a.y], [b.x, a.y], [b.x, y2]]);
  const my = (y1 + y2) / 2;
  return elbowPath([[a.x, y1], [a.x, my], [b.x, my], [b.x, y2]]);
}

/** A soft shadow (or glow) of a size×size square, blurred like CSS drop-shadow's blur radius, as an image:
 * scaling an image on pan and zoom is cheap, where a CSS/SVG blur filter gets re-blurred every frame. */
function softSquare(size, blur, color) {
  const pad = Math.ceil(blur * 1.5), c = document.createElement('canvas'), x = c.getContext('2d');
  c.width = c.height = size + 2 * pad;
  x.shadowColor = color; x.shadowBlur = blur; x.shadowOffsetX = c.width; // draw off canvas, keep only the shadow
  x.fillRect(pad - c.width, pad, size, size);
  return { href: c.toDataURL(), pad };
}

/** A rarity crest on the top edge of a card of half-size R: an arch b wide each side, h tall; k = fullness
 * (0.35 is a pointed arch, higher is blunter). */
const crestPath = (R, b, h, k = 0.35) => `M${-b},${-R}Q${-k * b},${-R - k * h} 0,${-R - h}Q${k * b},${-R - k * h} ${b},${-R}Z`;
const EDGES = [0, 90, 180, 270]; // the crest on the top edge, turned to each of the four
const CORNERS = [45, 135, 225, 315];
const CORNER_K = 0.45; // nearly straight legs, so they cross the frame edges at a clear angle and read as running under it
/** The part of a corner crest that shows outside the card (pointing up): the side crests' arch (b wide each side,
 * h tall) with its base sunk `sink` behind the corner point. The sheen is clipped to it; the arch itself is drawn
 * whole behind the card. */
function cornerPath(R, b, h, sink) {
  const c = R * Math.SQRT2, y0 = sink - c, k = CORNER_K, pts = [];
  for (let i = 0; i <= 24; i++) { // the arch's left half (quadratic Bézier), sampled
    const t = i / 24, u = 1 - t;
    const x = u * u * -b + 2 * u * t * -k * b, y = u * u * y0 + 2 * u * t * (y0 - k * h) + t * t * (y0 - h);
    if (Math.abs(x) - y > c) pts.push([x, y]); // outside the card's corner
  }
  const right = pts.slice(0, -1).reverse().map(([x, y]) => [-x, y]);
  return `M0,${-c}` + [...pts, ...right].map(([x, y]) => `L${x.toFixed(2)},${y.toFixed(2)}`).join('') + 'Z';
}

export function renderGraph(svgEl, tipEl, graph, layout) {
  const { nodes, edges, lanes } = graph;
  const svg = d3.select(svgEl);
  svg.selectAll('*').remove();
  const byId = new Map(nodes.map(n => [n.id, n]));
  const P = LAYOUT.PORTRAIT, R = P / 2, G = LAYOUT.GRID;
  const backsOf = new Map(nodes.map(n => [n, flyoutSongs(n).tiles])); // the cards behind each artist's top one
  const peek = n => backsOf.get(n).length * STYLE.STACK_OFFSET;
  let showFrames = true; // links stop at the crest tips only while frames show
  const port = n => showFrames ? STYLE.FRAMES[n.rarity]?.crest?.[1] ?? 0 : 0;
  const reroute = () => { for (const e of edges) e.d = route(e.s, e.t, R, STYLE.ARROW, peek, port); };
  for (const e of edges) { e.s = byId.get(e.source); e.t = byId.get(e.target); }
  reroute();
  const f = w => w ** STYLE.CURVE;

  // --- endless grid: a pattern on a full-screen rect, moved with the zoom; lines on multiples of G
  const defs = svg.append('defs');
  // the shadow a cover casts onto the one behind it: dark at the cover's edge, fading out
  // rarity frames: the metal itself is flat (STYLE.FRAMES metal[1]); its shine comes from the moving sheen
  // below, plus one shared highlight band that sweeps round legendary frames
  // Per tier also: the frame band as a clip path (cards are centred on 0,0, so one serves every card of the
  // tier) and the sheen, a soft diagonal band of light across a big square that's slid around under the clip
  // the inset shadow: four strips along the frame's inner edges, each fading from dark to clear (gradients, no
  // blur filter, so it costs nothing extra on pan and zoom)
  for (const [id, x2, y2] of [['top', 0, 1], ['bottom', 0, -1], ['left', 1, 0], ['right', -1, 0]]) {
    const g = defs.append('linearGradient').attr('id', `inset-${id}`)
      .attr('x1', x2 < 0 ? 1 : 0).attr('y1', y2 < 0 ? 1 : 0).attr('x2', x2 < 0 ? 0 : x2).attr('y2', y2 < 0 ? 0 : y2);
    g.append('stop').attr('offset', 0).attr('stop-color', '#000').attr('stop-opacity', STYLE.INSET_SHADOW);
    g.append('stop').attr('offset', 1).attr('stop-color', '#000').attr('stop-opacity', 0);
  }
  for (const [tier, { w, crest, corners, pane, sheen: [strength, half] }] of Object.entries(STYLE.FRAMES)) {
    const q = R - w, clip = defs.append('clipPath').attr('id', `band-${tier}`); // the frame, crests included
    defs.append('clipPath').attr('id', `pane-${tier}`).append('rect').attr('x', -q).attr('y', -q).attr('width', 2 * q).attr('height', 2 * q);
    const pg = defs.append('linearGradient').attr('id', `pane-sheen-${tier}`).attr('x1', 0).attr('y1', 0).attr('x2', 1).attr('y2', 1);
    [[0.5 - pane[1], 0], [0.5, pane[0]], [0.5 + pane[1], 0]].forEach(([o, a]) => pg.append('stop').attr('offset', o).attr('stop-color', '#fff').attr('stop-opacity', a));
    clip.append('path').attr('clip-rule', 'evenodd').attr('d', `M${-R},${-R}h${P}v${P}h${-P}ZM${-q},${-q}v${2 * q}h${2 * q}v${-2 * q}Z`);
    if (crest) for (const a of EDGES) clip.append('path').attr('d', crestPath(R, ...crest)).attr('transform', `rotate(${a})`);
    if (corners) for (const a of CORNERS) clip.append('path').attr('d', cornerPath(R, ...corners)).attr('transform', `rotate(${a})`);
    const sh = defs.append('linearGradient').attr('id', `sheen-${tier}`).attr('x1', 0).attr('y1', 0).attr('x2', 1).attr('y2', 1);
    [[0.5 - half, 0], [0.5, strength], [0.5 + half, 0]].forEach(([o, a]) => sh.append('stop').attr('offset', o).attr('stop-color', '#fff').attr('stop-opacity', a));
  }
  const shine = defs.append('linearGradient').attr('id', 'shine').attr('x1', 0).attr('y1', 0).attr('x2', 1).attr('y2', 1);
  [[0.4, 0], [0.5, 0.85], [0.6, 0]].forEach(([o, a]) => shine.append('stop').attr('offset', o).attr('stop-color', '#fff').attr('stop-opacity', a));
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) // sweep across, then rest a moment
    shine.append('animateTransform').attr('attributeName', 'gradientTransform').attr('type', 'translate')
      .attr('values', '-1 -1; 1 1; 1 1').attr('keyTimes', '0; 0.45; 1').attr('dur', '3.5s').attr('repeatCount', 'indefinite');
  else shine.attr('gradientTransform', 'translate(1 1)'); // parked off the frame
  const cast = defs.append('linearGradient').attr('id', 'cast-shadow').attr('x1', 0).attr('y1', 1).attr('x2', 0).attr('y2', 0);
  cast.append('stop').attr('offset', 0).attr('stop-color', '#000').attr('stop-opacity', 0.6);
  cast.append('stop').attr('offset', 1).attr('stop-color', '#000').attr('stop-opacity', 0);
  // a plain arrowhead at the later artist's end of each link, and a dot just outside the earlier artist where
  // it leaves (so a link starting there reads apart from one passing behind). Both fade with their link
  // (opacity is on the link's group).
  defs.append('marker').attr('id', 'dot').attr('markerUnits', 'userSpaceOnUse').attr('orient', 'auto')
    .attr('viewBox', '0 0 10 10').attr('refX', 0).attr('refY', 5).attr('markerWidth', STYLE.DOT).attr('markerHeight', STYLE.DOT)
    .append('circle').attr('cx', 5).attr('cy', 5).attr('r', 5).attr('fill', STYLE.EDGE_COLOR);
  defs.append('marker').attr('id', 'arrow').attr('markerUnits', 'userSpaceOnUse').attr('orient', 'auto')
    .attr('viewBox', '0 0 10 10').attr('refX', 0).attr('refY', 5).attr('markerWidth', STYLE.ARROW).attr('markerHeight', STYLE.ARROW)
    .append('path').attr('d', 'M0,0L10,5L0,10Z').attr('fill', STYLE.EDGE_COLOR);
  const pattern = defs.append('pattern').attr('id', 'grid').attr('patternUnits', 'userSpaceOnUse')
    .attr('x', -G / 2).attr('y', -G / 2).attr('width', G).attr('height', G);
  const gridline = pattern.append('path').attr('class', 'gridline').attr('d', `M${G / 2},0V${G}M0,${G / 2}H${G}`);
  svg.append('rect').attr('width', '100%').attr('height', '100%').attr('fill', 'url(#grid)');

  const gWorld = svg.append('g');
  const gEdges = gWorld.append('g').attr('fill', 'none');
  const gNodes = gWorld.append('g');
  const gSongs = gWorld.append('g'); // an opened artist's songs float above everything
  const gMarker = svg.append('g').attr('class', 'song-marker');
  const gAxis = svg.append('g').attr('class', 'axis');
  const gLaneLabels = svg.append('g').attr('class', 'lane-labels');

  let threshold = 0.3, transform = d3.zoomIdentity, hovered = null;
  let open = null;   // { n, ...geometry }: the artist whose songs are flown out, and where they go (placeFlyout)
  let picked = null; // the selected link; one thing is selected at a time, an artist (open) or a link
  let card = null;   // world position of the selected thing's card (top left), fixed when it's selected
  let marker = null; // first play of the hovered song tile, marked on the time axis
  const DUR = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220;

  // --- tooltip
  const showTip = (ev, html) => {
    tipEl.innerHTML = html; tipEl.hidden = false;
    const box = svgEl.getBoundingClientRect(), tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
    let x = ev.clientX - box.left + 14, y = ev.clientY - box.top + 14;
    if (x + tw > box.width) x -= tw + 28;
    if (y + th > box.height) y -= th + 28;
    tipEl.style.transform = `translate(${Math.max(4, x)}px,${Math.max(4, y)}px)`;
  };
  const hideTip = () => { tipEl.hidden = true; };
  const touch = () => matchMedia('(hover: none)').matches; // no hover: song tooltips open on a tap instead
  // the selected artist's or link's details: a card that's part of the graph, so it pans and zooms with it and
  // is left behind when you pan away (placed in redraw from its world position)
  const panel = tipEl.parentNode.appendChild(Object.assign(document.createElement('div'), { id: 'details', className: 'pop', hidden: true }));

  const tierName = t => t[0].toUpperCase() + t.slice(1);
  const badge = (t, tag = 'span') => `<${tag} class="badge" data-rarity="${t}"${tag === 'button' ? ` aria-label="${tierName(t)}: what rarities mean"` : ''} ${STYLE.FRAMES[t] ? `style="background:${STYLE.FRAMES[t].metal[1]};color:${STYLE.FRAMES[t].metal[2]}"` : ''}>${tierName(t)}</${tag}>`;
  // with frames on, the tier is a badge in the frame's metal beside the name; with them off, a plain row.
  // Either opens the rarity key (in the details card; the hover tooltip can't be clicked)
  const title = (n, tag) => `<b>${esc(n.name)}${n.rarity && showFrames ? ` ${badge(n.rarity, tag)}` : ''}</b>`;
  // the rarity key: every tier and its ListenBrainz listener range, the given artist's tier marked
  const key = document.body.appendChild(Object.assign(document.createElement('dialog'), { id: 'rarity-key' }));
  key.addEventListener('click', ev => { if (ev.target === key || ev.target.closest('.close')) key.close(); }); // the backdrop or ×
  const openKey = tier => {
    const fmt = x => x.toLocaleString('en'), tiers = [...PARAMS.RARITY, ['common', Infinity]];
    key.innerHTML = `<button class="close" aria-label="Close">×</button><h2>Rarity</h2>
      <p>How many people listen to an artist on ListenBrainz. The bands are fixed, so a tier means the same for everyone.</p>
      <table>${tiers.map(([t, max], i) => `<tr${t === tier ? ' class="this"' : ''}><td>${badge(t)}</td><td>${
        i === 0 ? `fewer than ${fmt(max)}` : max === Infinity ? `${fmt(tiers[i - 1][1])} or more` : `${fmt(tiers[i - 1][1])} – ${fmt(max - 1)}`} listeners</td></tr>`).join('')}</table>`;
    key.showModal();
  };
  panel.addEventListener('click', ev => { const b = ev.target.closest('[data-rarity]'); if (b) openKey(b.dataset.rarity); });
  const alsoBuiltOn = n => [...redundant].filter(e => e.target === n.id).sort((a, b) => b.weight - a.weight).map(e => e.s.name);
  const details = n => `${title(n, 'button')}
    <div class="row"><span>First listen</span><span>${(n.approx ? fmtMonth : fmtDate)(new Date(n.first))}</span></div>
    <div class="row"><span>First song</span><span>${esc(n.firstTrack)}${wayInAlbum(n) ? ` <small>(${esc(wayInAlbum(n).name)})</small>` : ''}</span></div>
    ${n.plays ? `<div class="row"><span>Your plays</span><span>${n.plays.toLocaleString()}</span></div>` : ''}
    <div class="row"><span>ListenBrainz listeners</span><span>${n.listeners ? n.listeners.toLocaleString() : '—'}</span></div>
    ${alsoBuiltOn(n).length ? `<div class="row"><span>Also built on</span><span>${alsoBuiltOn(n).map(esc).join(', ')} <small>(through the links shown)</small></span></div>` : ''}
    ${n.rarity && !showFrames ? `<div class="row"><span>Rarity</span><span><button class="link" data-rarity="${n.rarity}">${tierName(n.rarity)}</button></span></div>` : ''}
    <div class="tags">${n.tags.slice(0, 5).map(t => `<i>${esc(t)}</i>`).join('')}</div>
    ${credit(n) ? `<div class="hint">${credit(n)}</div>` : ''}`;

  const edgeTip = e => `<b>${esc(e.s.name)} → ${esc(e.t.name)}</b>
    <div class="row"><span>${esc(e.s.name)}'s first song</span><span>${esc(e.s.firstTrack)}</span></div>
    <div class="row"><span>${esc(e.t.name)}'s first song</span><span>${esc(e.t.firstTrack)}</span></div>
    <div class="row strong"><span>Confidence</span><span>${e.weight.toFixed(2)}</span></div>
    ${e.similarity === undefined ? '' : `<div class="row"><span>Similarity</span><span>${e.similarity.toFixed(2)} <small>(artist ${e.artistMatch.toFixed(2)}, tags ${e.tagOverlap.toFixed(2)})</small></span></div>
    <div class="row"><span>Groundwork</span><span>${e.groundwork.toFixed(2)} <small>(${e.playsBefore} plays before)</small></span></div>
    <div class="row"><span>Recency</span><span>${e.recency.toFixed(2)} <small>(${Math.round(e.gapDays)} day gap)</small></span></div>`}`; // a shared map's links carry the confidence only

  // --- edges (positions never change, so paths are computed once above)
  let edgeSel = gEdges.selectAll('g');
  let hideRedundant = true, redundant = new Set(), drawn = []; // links already shown through a path of links at least as confident
  function drawEdges() {
    const shown = edges.filter(e => e.weight >= threshold);
    redundant = hideRedundant ? redundantLinks(shown) : new Set();
    const vis = drawn = shown.filter(e => !redundant.has(e)).sort((a, b) => a.weight - b.weight);
    if (picked && !vis.includes(picked)) { picked = null; showCard(null); } // went under the threshold or became redundant
    edgeSel = gEdges.selectAll('g.edge').data(vis, e => e.source + '\u0000' + e.target)
      .join(enter => {
        const g = enter.append('g').attr('class', 'edge');
        g.append('path').attr('class', 'line');
        g.append('path').attr('class', 'hit').on('click', (ev, e) => selectLink(e, d3.pointer(ev, gWorld.node())));
        return g;
      });
    edgeSel.selectAll('path').attr('d', e => e.d);
    edgeSel.select('.line')
      .attr('stroke', STYLE.EDGE_COLOR).attr('marker-start', 'url(#dot)').attr('marker-end', 'url(#arrow)')
      .attr('stroke-width', e => Math.max(STYLE.MIN_WIDTH, STYLE.MAX_WIDTH * f(e.weight)));
    edgeSel.order();
    styleEdges();
    return vis.length;
  }
  // selecting (click) picks out what's selected and mutes the rest: an open artist keeps its links and the artists
  // they reach, a selected link keeps its two artists. Hover only shows what can be clicked (the stack lifts and
  // fans, a link brightens), so the click is what reveals anything
  const focusId = () => open?.n.id;
  const litEdge = e => (picked ? e === picked : e.source === focusId() || e.target === focusId());
  const styleEdges = () => {
    const any = !!(open || picked);
    edgeSel.classed('muted', e => any && !litEdge(e)).classed('picked', e => e === picked);
    edgeSel.attr('opacity', e =>
      !any ? Math.max(STYLE.MIN_OPACITY, f(e.weight)) : litEdge(e) ? 1 : 0.04);
  };

  // --- nodes: a stack of song cards (the way-in song's album cover on top), initials underneath
  // (shown when there's no picture or it fails to load), name below
  svg.style('--off', `${STYLE.STACK_OFFSET}px`).style('--spread', `${STYLE.STACK_SPREAD}px`); // for the CSS fan-out
  const nodeSel = gNodes.selectAll('g').data(nodes, n => n.id).join('g').attr('class', 'node')
    .attr('transform', n => `translate(${n.x},${n.y})`)
    .on('mouseenter', (ev, n) => { hovered = n.id; styleEdges(); styleNodes(); })
    .on('mouseleave', function () { hovered = null; this.classList.remove('calm'); styleEdges(); styleNodes(); })
    .on('click', function (ev, n) {
      hideTip();
      // closing it by clicking it leaves the graph as a click outside would: no hover focus until the pointer leaves
      if (open?.n === n) { hovered = null; this.classList.add('calm'); }
      toggleFlyout(n);
    });
  // one fixed hit area from the top of the fanned-out stack to below the name: the stack lifting and
  // fanning on hover can't move it out from under the pointer, and the gap between card and name counts
  const fanned = n => backsOf.get(n).length * STYLE.STACK_SPREAD + 6;
  nodeSel.append('rect').attr('class', 'hit').attr('x', -R).attr('width', P)
    .attr('y', n => -R - fanned(n)).attr('height', n => P + fanned(n) + 32);
  const shape = `M${-R},${-R}h${P}v${P}h${-P}Z`; // square cover; images crop to their own box (slice)
  // a rarity frame, inset on a card (see STYLE.FRAMES)
  const glow = softSquare(P, 6, '#f2bd40aa');
  function addFrame(card, tier) {
    const T = STYLE.FRAMES[tier], w = T.w, q = R - w, m = R - w / 2; // inner edge, frame centre line (glints)
    const band = `${shape}M${-q},${-q}v${2 * q}h${2 * q}v${-2 * q}Z`; // the frame: card square minus its inside
    const f = card.append('g').attr('class', `frame ${tier}`);
    // the pane over the art: a faint shadow from the frame, and the glass catches the same light, faintly
    const pane = f.append('g').attr('class', 'pane').attr('clip-path', `url(#pane-${tier})`);
    const D = STYLE.INSET_DEPTH;
    for (const [id, x, y, wd, ht] of [['top', -q, -q, 2 * q, D], ['bottom', -q, q - D, 2 * q, D], ['left', -q, -q, D, 2 * q], ['right', q - D, -q, D, 2 * q]])
      pane.append('rect').attr('x', x).attr('y', y).attr('width', wd).attr('height', ht).attr('fill', `url(#inset-${id})`);
    pane.append('rect').attr('class', 'sheen')
      .attr('x', -2 * P).attr('y', -2 * P).attr('width', 4 * P).attr('height', 4 * P).attr('fill', `url(#pane-sheen-${tier})`);
    // the legendary sweep crosses the glass too, fainter; card-sized so it shares the frame's gradient box and moves as one band
    if (T.shine) pane.append('rect').attr('class', 'shine').attr('x', -R).attr('y', -R).attr('width', 2 * R).attr('height', 2 * R)
      .attr('fill', 'url(#shine)').attr('opacity', 0.33);
    f.append('path').attr('class', 'metal').attr('d', band).attr('fill-rule', 'evenodd').attr('fill', T.metal[1]); // flat: all the shine comes from the moving light
    // engraved grooves: a dark channel in the darker shade, with a faint lit lip just inside it so it reads as cut in
    const square = a => `M${-a},${-a}h${2 * a}v${2 * a}h${-2 * a}Z`;
    const [count = 0, width = 0, depth = 0] = T.grooves ?? [];
    for (let i = 1; i <= count; i++) { // wider on rarer tiers; depth fades the dark channel and its lit lip into the flat metal
      const a = R - w * i / (count + 1);
      f.append('path').attr('class', 'groove').attr('d', square(a)).attr('stroke', T.metal[2]).attr('stroke-width', width).attr('stroke-opacity', depth);
      f.append('path').attr('class', 'groove-lip').attr('d', square(a - width / 2 - 0.4)).attr('stroke', T.metal[0])
        .attr('stroke-opacity', (0.25 + 0.12 * width) * depth);
    }
    if (T.bevel) f.append('path').attr('class', 'bevel').attr('d', `M${-q},${-q}h${2 * q}v${2 * q}h${-2 * q}Z`);
    if (T.crest) { // arched crests mid-edge, pointing outward, each with a gem (and an engraved echo on ornate tiers)
      const [b, h] = T.crest;
      for (const a of EDGES) {
        const c = f.append('g').attr('transform', `rotate(${a})`);
        c.append('path').attr('class', 'crest').attr('d', crestPath(R, b, h)).attr('fill', T.metal[1]).attr('stroke', T.metal[2]);
        if (T.ornate) c.append('path').attr('class', 'crest-echo').attr('d', crestPath(R + h * 0.2, b * 0.55, h * 0.45)).attr('stroke', T.metal[2]);
        const [gy, gr] = T.ornate ? [0.38, 0.13] : [0.32, 0.2]; // ornate: a smaller pearl that sits inside the echo
        c.append('circle').attr('class', 'gem').attr('cy', -R - h * gy).attr('r', h * gr).attr('fill', T.metal[0]).attr('stroke', T.metal[2]);
      }
    }
    if (T.corners) { // whole arches behind the card, so their legs visibly run in under the frame; pearls on top
      const [b, h, sink] = T.corners;
      const under = card.insert('g', ':first-child').attr('class', 'frame-under');
      for (const a of CORNERS) {
        under.append('path').attr('class', 'crest').attr('transform', `rotate(${a})`)
          .attr('d', crestPath(R * Math.SQRT2 - sink, b, h, CORNER_K)).attr('fill', T.metal[1]).attr('stroke', T.metal[2]);
        f.append('circle').attr('transform', `rotate(${a})`).attr('class', 'gem').attr('cy', -R * Math.SQRT2 - (h - sink) * 0.4).attr('r', 1.8).attr('fill', T.metal[0]).attr('stroke', T.metal[2]);
      }
    }
    // the screen-fixed light's reflection: positioned on every pan and zoom (redraw)
    f.append('g').attr('clip-path', `url(#band-${tier})`).append('rect').attr('class', 'sheen')
      .attr('x', -2 * P).attr('y', -2 * P).attr('width', 4 * P).attr('height', 4 * P).attr('fill', `url(#sheen-${tier})`);
    if (T.shine) f.append('path').attr('class', 'shine').attr('d', band).attr('fill-rule', 'evenodd').attr('fill', 'url(#shine)');
    if (T.glow) card.insert('image', ':first-child').attr('class', 'glow').attr('href', glow.href)
      .attr('x', -R - glow.pad).attr('y', -R - glow.pad).attr('width', P + 2 * glow.pad).attr('height', P + 2 * glow.pad);
    if (T.glints) { // four-point stars at spots along the frame that stay put for each artist, twinkling out of step (CSS)
      let h = [...card.datum().id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
      const rnd = () => ((h = (h * 1103515245 + 12345) >>> 0) / 2 ** 32);
      const s = w * 0.9;
      for (let i = 0; i < T.glints; i++) {
        const side = Math.floor(rnd() * 4), t = (rnd() * 1.6 - 0.8) * m; // along one side, clear of the corners
        const [x, y] = [[t, -m], [m, t], [t, m], [-m, t]][side];
        // placed by a wrapper: CSS scale on the path itself would scale its translate too, flying it in from the card centre
        f.append('g').attr('transform', `translate(${x},${y})`).append('path').attr('class', 'glint')
          .style('--delay', `${(rnd() * 4).toFixed(2)}s`).style('--dur', `${(2.5 + rnd() * 2).toFixed(2)}s`)
          .attr('d', `M0,${-s}Q0,0 ${s},0Q0,0 0,${s}Q0,0 ${-s},0Q0,0 0,${-s}Z`);
      }
    }
  }
  const addImage = (sel, href, half = R, before = null) => sel.insert('image', before)
    .attr('href', href).attr('x', -half).attr('y', -half).attr('width', 2 * half).attr('height', 2 * half)
    .attr('preserveAspectRatio', 'xMidYMid slice')
    .on('error', function () {
      // fanart.tv preview missing -> try the full-size image once; anything else -> plain card / initials
      const h = this.getAttribute('href');
      if (h.includes('assets.fanart.tv/preview/')) this.setAttribute('href', h.replace('/preview/', '/fanart/'));
      else this.remove();
    });
  // the cards go in their own group, so the stack can lift on hover (CSS) while the name stays put.
  // Behind the top card sit the songs that fly out when it opens, furthest first, STACK_OFFSET apart;
  // on hover they fan up to STACK_SPREAD one after another (CSS, by --k). Each card in front casts a
  // narrow shadow onto the one behind, just above its own top edge.
  const castShadow = sel => sel.append('rect').attr('class', 'cast').attr('fill', 'url(#cast-shadow)')
    .attr('x', -R).attr('y', -R - STYLE.STACK_OFFSET).attr('width', P).attr('height', STYLE.STACK_OFFSET);
  // the stack's shadow on the canvas below (lifted cards cast a bigger one: CSS on .shadow)
  const drop = softSquare(P, 12, 'rgba(0,0,0,.55)');
  nodeSel.append('image').attr('class', 'shadow').attr('href', drop.href).attr('preserveAspectRatio', 'none')
    .attr('x', -R - drop.pad).attr('y', n => -R - peek(n) - drop.pad + 8)
    .attr('width', P + 2 * drop.pad).attr('height', n => P + peek(n) + 2 * drop.pad);
  // an opened artist's cards get theirs the same way (a live blur is redone every frame they fly: Firefox dropped half its frames)
  const liftedDrop = softSquare(P, 20, 'rgba(0,0,0,.65)');
  const addShadow = (sel, s, y) => sel.insert('image', ':first-child').attr('href', s.href)
    .attr('x', -R - s.pad).attr('y', -R - s.pad + y).attr('width', P + 2 * s.pad).attr('height', P + 2 * s.pad);
  const stackSel = nodeSel.append('g').attr('class', 'stack');
  stackSel.each(function (n) {
    const backs = backsOf.get(n);
    for (let k = backs.length; k >= 1; k--) {
      const card = d3.select(this).append('g').attr('class', 'back').style('--k', k);
      if (k < backs.length) castShadow(card);
      card.append('path').attr('class', 'disc').attr('d', shape);
      card.datum({ album: backs[k - 1].album });
    }
  });
  const topSel = stackSel.append('g').attr('class', 'top');
  topSel.filter(n => backsOf.get(n).length).call(castShadow);
  topSel.append('path').attr('class', 'disc').attr('d', shape);
  topSel.append('text').attr('class', 'initials').attr('dy', '0.35em').text(n => initials(n.name));
  topSel.filter(n => STYLE.FRAMES[n.rarity]).each(function (n) { addFrame(d3.select(this), n.rarity); });
  topSel.append('path').attr('class', 'ring').attr('d', shape);
  // pictures go in as they arrive: while a map is still filling in (graph.live), covers come one by one, and an
  // artist photo waits until it's known there's no cover
  const put = (el, href, before) => { if (href && el.href !== href) { el.href = href; d3.select(el).select('image:not(.glow)').remove(); addImage(d3.select(el), href, R, before); } };
  function paint() {
    nodeSel.selectAll('.back').each(function (b) { put(this, b.album?.cover); });
    topSel.each(function (n) { if (!graph.live || !wayInAlbum(n) || wayInAlbum(n).cover !== undefined) put(this, picture(n), '.frame,.ring'); });
  }
  paint();
  nodeSel.append('text').attr('class', 'name').attr('y', R + 24).text(n => n.name);

  const neighbours = id => new Set([id, ...drawn.filter(e => e.source === id || e.target === id)
    .flatMap(e => [e.source, e.target])]);
  let hideUnlinked = false; // hide artists with no link at the current threshold (they never move; others don't either)
  const isHidden = () => {
    const linked = new Set(edges.filter(e => e.weight >= threshold).flatMap(e => [e.source, e.target]));
    return n => hideUnlinked && !linked.has(n.id);
  };
  function styleNodes() {
    const focus = focusId(), hidden = isHidden();
    const near = picked ? new Set([picked.source, picked.target]) : focus ? neighbours(focus) : null;
    if (open && hidden(open.n)) toggleFlyout(null); // its last link just went under the threshold
    nodeSel.classed('muted', n => !!near && !near.has(n.id)).classed('expanded', n => n === open?.n)
      .classed('hidden', hidden);
  }

  // --- song flyout: clicking an artist flies the cards behind its top card out of the stack, in a
  // straight column up or down (whichever side of the screen has more room). The view never moves;
  // cards past the screen edge are there to pan to. The artist, its links and the artists they reach
  // stay as they are; the rest is muted (and ignores the pointer, so a click on it lands on the
  // background). Click outside, click the artist again or press Esc to close.
  const closeAll = () => (open ? toggleFlyout(null) : picked && selectLink(null));
  const onKey = ev => { if (ev.key === 'Escape' && !key.open) closeAll(); }; // Esc in the rarity key closes only the key
  window.addEventListener('keydown', onKey);
  // d3.zoom swallows the click that ends a pan, so this only sees real clicks
  svg.on('click', ev => { if (!ev.target.closest('.node,.tile,.more,.edge')) closeAll(); });

  // up or down, whichever side of the screen has more room; card i's position relative to the artist
  function placeFlyout(n) {
    const sy = transform.applyY(n.y), dy = svgEl.clientHeight - 40 - sy >= sy ? 1 : -1;
    return { n, at: i => [0, dy * (i + 1) * STYLE.SONG_STEP] };
  }

  // the card: content in, then its world position, nudged once so it opens fully on screen; after that it stays
  // with the graph. place(w, h) gives its top left in world units (the card is scaled by the zoom, so its CSS
  // pixels are world units)
  function showCard(html, place, sideways = false) { // sideways: nudge only left or right (an artist's card keeps its side)
    panel.hidden = !html; panel.classList.remove('shown'); card = null;
    if (!html) return;
    panel.innerHTML = html;
    const w = panel.offsetWidth, h = panel.offsetHeight, k = transform.k, W = svgEl.clientWidth, H = svgEl.clientHeight - 40;
    const [x, y] = place(w, h), sx = transform.applyX(x), sy = transform.applyY(y);
    card = [transform.invertX(Math.max(8, Math.min(W - w * k - 8, sx))), sideways ? y : transform.invertY(Math.max(8, Math.min(H - h * k - 8, sy)))];
    requestAnimationFrame(() => panel.classList.add('shown'));
  }
  function toggleFlyout(n) {
    open = n && n !== open?.n ? placeFlyout(n) : null;
    picked = null; marker = null; hideTip();
    if (open) nodeSel.filter(x => x === open.n).classed('flown', true); // its back cards are now the flying ones
    svg.classed('focused', !!open);
    // on the other side of the artist from its songs, centred on it: above the stack, or below the name
    showCard(open && details(open.n), (w, h) => {
      const n = open.n, gap = 16, down = open.at(0)[1] > 0, k = transform.k, W = svgEl.clientWidth, cx = transform.applyX(n.x);
      // phones: centred, it would cover the links leaving the artist's top or bottom, so it hangs to the side of them
      const x = W >= 640 ? n.x - w / 2 : cx + 12 + w * k <= W - 8 ? n.x + 12 / k : n.x - 12 / k - w;
      return [x, down ? n.y - R - peek(n) - gap - h : n.y + R + 34 + gap];
    }, true);
    drawFlyout(); styleEdges(); styleNodes(); redraw();
  }
  // selecting a link: it and its two artists stay lit, its card opens beside where it was clicked (above or to
  // the left of it near the screen's edges). Clicking it again, the background or Esc closes it
  function selectLink(e, at) {
    if (open) toggleFlyout(null);
    picked = e && e !== picked ? e : null;
    svg.classed('focused', !!picked);
    showCard(picked && edgeTip(picked), (w, h) => {
      const gap = 14 / transform.k, W = svgEl.clientWidth, H = svgEl.clientHeight - 40;
      const right = transform.applyX(at[0]) + 14 + w * transform.k < W, below = transform.applyY(at[1]) + 14 + h * transform.k < H;
      return [right ? at[0] + gap : at[0] - gap - w, below ? at[1] + gap : at[1] - gap - h];
    });
    styleEdges(); styleNodes(); redraw();
    // no animation: the dimming and the card change at once (.still drops transitions until they've applied)
    for (const el of [svgEl, panel]) el.classList.add('still');
    requestAnimationFrame(() => requestAnimationFrame(() => { svgEl.classList.remove('still'); panel.classList.remove('still'); }));
  }

  const songTip = (n, t) => `<b>${esc(t.s.name)}</b>
    <div class="row"><span>Artist</span><span>${esc(n.name)}</span></div>
    ${t.s.album ? `<div class="row"><span>Album</span><span>${esc(t.s.album)}</span></div>` : ''}
    <div class="row"><span>First play</span><span>${fmtDate(new Date(t.s.first))}</span></div>
    <div class="row"><span>Plays</span><span>${t.s.plays}</span></div>`;
  const moreTip = (n, more) => `<b>${more.length} more by ${esc(n.name)}</b>
    ${more.slice(0, 25).map(s => `<div class="row"><span>${esc(clip(s.name, 40))}</span><span>${s.plays}</span></div>`).join('')}
    ${more.length > 25 ? `<div class="hint">and ${more.length - 25} more</div>` : ''}`;

  // Cards start where they sit in the stack (fanned out, as the pointer is on the artist), all fly out
  // together, fast then settling (no overshoot), and snap back on closing; their names fade in once they land. A
  // copy of the artist's top card and name sits above them, so they slide out from behind it.
  const CLOSE = DUR * 0.7;
  // y of the k-th card behind the top one, relative to the artist, as the CSS puts it (lifted on hover)
  const stackY = (n, k) => (hovered === n.id ? -5 - k * STYLE.STACK_SPREAD : -k * STYLE.STACK_OFFSET);
  function drawFlyout() {
    const flys = open ? [{ ...open, ...flyoutSongs(open.n) }] : [];
    const out = svg.transition().duration(DUR).ease(d3.easePolyOut.exponent(4));
    const back = svg.transition().duration(CLOSE).ease(d3.easeCubicOut);
    const to = (d, i) => `translate(${d.at(i).join(',')})`;
    const from = (d, i) => `translate(0,${stackY(d.n, i + 1)})`;
    gSongs.selectAll('g.flyout').data(flys, d => d.n.id).join(
      enter => enter.append('g').attr('class', 'flyout').attr('transform', d => `translate(${d.n.x},${d.n.y})`)
        .each(function (d) {
          const el = nodeSel.filter(x => x === d.n);
          d3.select(this).append('g').attr('class', 'cards');
          const copy = d3.select(this).append('g').attr('class', 'node copy'); // .node, for the same styles
          copy.append(() => el.select('.top').node().cloneNode(true)).attr('transform', 'translate(0,-5)').call(addShadow, liftedDrop, 16);
          copy.append(() => el.select('.name').node().cloneNode(true));
        }),
      update => update.interrupt(), // reopened while closing
      exit => exit.each(function (d) {
        const g = d3.select(this);
        g.selectAll('.title,.date').interrupt().attr('opacity', 0);
        g.selectAll('g.tile').style('pointer-events', 'none').transition(back).attr('transform', (x, i) => from(d, i));
        g.selectAll('g.more').style('pointer-events', 'none').transition(back).attr('transform', from(d, d.tiles.length - 1)).attr('opacity', 0);
        g.select('.top').transition(back).attr('transform', `translate(0,${hovered === d.n.id ? -5 : 0})`);
        g.transition(back).remove().on('end', () => nodeSel.filter(x => x === d.n).classed('flown', false));
      }),
    ).each(function (d) {
      const cards = d3.select(this).select('.cards');
      const tiles = cards.selectAll('g.tile').data(d.tiles, x => x.s.name).join(enter => {
        const g = enter.append('g').attr('class', 'tile').attr('transform', (x, i) => from(d, i)).style('pointer-events', 'none');
        const card = g.append('g').attr('class', 'card').call(addShadow, drop, 8);
        card.append('path').attr('class', 'disc').attr('d', shape);
        card.append('text').attr('class', 'initials').attr('dy', '0.35em').text(x => initials(x.s.name));
        card.filter(x => x.album?.cover).each(function (x) { addImage(d3.select(this), x.album.cover); });
        card.append('path').attr('class', 'ring').attr('d', shape);
        g.append('text').attr('class', 'title').attr('y', R + 24).attr('opacity', 0).text(x => clip(x.s.name, 18));
        g.append('text').attr('class', 'date').attr('y', R + 42).attr('opacity', 0).text(x => fmtShort(new Date(x.s.first)) + (x.gap ? ` · ${x.gap}` : ''));
        return g;
      })
        .on('mouseenter', (ev, x) => { marker = x.s.first; redraw(); })
        .on('mousemove', (ev, x) => showTip(ev, songTip(d.n, x)))
        .on('mouseleave', () => { marker = null; redraw(); hideTip(); })
        .on('click', (ev, x) => { if (touch()) { marker = x.s.first; redraw(); showTip(ev, songTip(d.n, x)); } }); // no hover: a tap pins it until the next touch
      // cards ignore the pointer until they land, so one passing over the artist doesn't steal its hover
      const land = function () { this.style.pointerEvents = ''; };
      tiles.transition(out).attr('transform', (x, i) => to(d, i)).on('end', land);
      tiles.selectAll('.title,.date').transition().delay(DUR * 0.5).duration(DUR * 0.5).attr('opacity', 1);
      const more = cards.selectAll('g.more').data(d.more.length ? [d] : []).join(enter => {
        const g = enter.append('g').attr('class', 'more').attr('transform', from(d, d.tiles.length - 1)).attr('opacity', 0).style('pointer-events', 'none');
        g.append('path').attr('d', shape);
        g.append('text').attr('dy', '0.35em');
        return g;
      }).on('mousemove', ev => showTip(ev, moreTip(d.n, d.more))).on('mouseleave', hideTip)
        .on('click', ev => { if (touch()) showTip(ev, moreTip(d.n, d.more)); });
      more.transition(out).attr('transform', to(d, d.tiles.length)).attr('opacity', 1).on('end', land);
      more.select('text').text(`+${d.more.length} more`);
    });
  }

  // --- everything that follows the zoom
  // where the reflection of a light hanging close over the screen centre sits on each frame: from the
  // card's offset from the centre, in units of LIGHT_DISTANCE, so a card crossing under the light sees
  // the sheen sweep corner to corner, and cards far from it catch little
  const sheenSel = nodeSel.selectAll('.sheen');
  // --- genre labels
  const labelUp = R + STYLE.SONGS_SHOWN * STYLE.STACK_OFFSET + 22; // just above the lane's portraits and the cards peeking out of them
  const rows = lanes.map(g => ({ g, on: false, y: layout.laneY.get(g), low: 0 })); // y: the row it labels; low: its lowest lit artist, world px
  const labelSel = gLaneLabels.selectAll('text').data(rows).join('text').attr('x', 16).text(r => r.g);
  function placeLanes() {
    labelSel.attr('y', r => {
      const y = transform.applyY(r.y - labelUp);
      return r.on && transform.applyY(r.low) > 60 ? Math.max(24, y) : y; // a lit one isn't cut off at the top while its artists show
    });
  }
  /** The Journey: these artists' genres stand out (none: all back to rest). In a crowded genre artists sit far from
   * their row, so the label moves next to them. */
  function lightLanes(ns = []) {
    const to = rows.map(r => {
      const [a, b] = d3.extent(ns.filter(n => n.lane === r.g), n => n.y), home = layout.laneY.get(r.g);
      r.on = a !== undefined;
      if (r.on) r.low = b;
      return r.on ? Math.max(a, Math.min(b, home)) : home;
    });
    labelSel.classed('lane-on', r => r.on);
    const mix = rows.map((r, i) => d3.interpolateNumber(r.y, to[i]));
    svg.transition('lanes').duration(DUR && 700).ease(d3.easeCubicInOut).tween('y', () => t => {
      rows.forEach((r, i) => { r.y = mix[i](t); }); placeLanes();
    });
  }

  function redraw() {
    const W = svgEl.clientWidth, H = svgEl.clientHeight;
    gWorld.attr('transform', transform);
    // cards off screen skip the sheen update and pause their glints (.off); classes change only on the edge
    const pad = P * transform.k;
    const far = pad < STYLE.FAR_PX;
    if (far !== svgEl.classList.contains('far')) svgEl.classList.toggle('far', far);
    nodeSel.each(function (n) {
      const x = transform.applyX(n.x), y = transform.applyY(n.y);
      const on = x > -pad && x < W + pad && y > -pad && y < H + pad;
      if (on !== n.onScreen) { n.onScreen = on; this.classList.toggle('off', !on); }
    });
    if (!far) sheenSel.filter(n => n.onScreen).attr('transform', n => {
      const d = (transform.applyX(n.x) - W / 2 + transform.applyY(n.y) - H / 2) / (2 * STYLE.LIGHT_DISTANCE);
      const t = -Math.max(-2, Math.min(2, d)) * P / 2; // past ±1 the band is off the card; clamp keeps it off
      return `translate(${t},${t})`;
    });
    pattern.attr('patternTransform', transform);
    gridline.attr('stroke-width', 1 / transform.k); // keep gridlines 1px on screen
    placeLanes();
    gMarker.selectAll('*').remove();
    if (marker !== null) { // the hovered song's true first-play date, on the time axis
      const x = transform.applyX(layout.x(marker));
      gMarker.append('line').attr('x1', x).attr('x2', x).attr('y1', 0).attr('y2', H - 32);
      gMarker.append('text').attr('x', x).attr('y', H - 40).text(fmtDate(new Date(marker)));
    }
    if (card) panel.style.transform = `translate(${transform.applyX(card[0])}px,${transform.applyY(card[1])}px) scale(${transform.k})`;
    const vx = transform.rescaleX(layout.x);
    // ticks spread over the stretch of time on screen, not the whole timeline (else a phone gets one tick in view)
    const t = d3.scaleTime().domain([vx.invert(0), vx.invert(W)]).range([0, W]), count = Math.max(2, Math.floor(W / 110));
    // years stand out from the months; the first label on screen always names its year, as January may be out of view
    // (first clear of the left edge and the feedback button in that corner)
    const ticks = t.ticks(count), plain = t.tickFormat(count), isYear = d => +d3.timeYear(d) === +d;
    const first = ticks.find(d => t(d) >= 90), named = first && !isYear(first) ? first : null;
    gAxis.attr('transform', `translate(0,${H - 32})`)
      .call(d3.axisBottom(t).tickValues(ticks).tickSizeOuter(0)
        .tickFormat(d => +d !== +named ? plain(d) : d3.timeFormat(+d3.timeMonth(d) === +d ? '%b %Y' : '%b %-d, %Y')(d)))
      .selectAll('.tick').classed('year', isYear).classed('named', d => +d === +named);
  }


  // a click may wobble up to 5 px and still count as a click; further is a pan
  const zoom = d3.zoom().scaleExtent([0.02, 4]).clickDistance(5)
    .interpolate((a, b) => Math.abs(a[2] / b[2] - 1) < 1e-3 ? d3.interpolate(a, b) : d3.interpolateZoom(a, b)) // at the same zoom straight there: d3's own way swoops out and back in
    .on('start', hideTip).on('zoom', ev => { transform = ev.transform; redraw(); });
  svg.call(zoom).on('dblclick.zoom', null);
  // default view: close up, a few portraits wide, starting at the first artist you heard
  const across = () => Math.max(1, Math.min(STYLE.PORTRAITS_ACROSS, svgEl.clientWidth / STYLE.MIN_PORTRAIT_PX));
  const home = () => {
    const W = svgEl.clientWidth, H = svgEl.clientHeight, k = W / (across() * P);
    const first = nodes.reduce((a, b) => (b.first < a.first ? b : a));
    svg.call(zoom.transform, d3.zoomIdentity.translate(W / across() - k * first.x, H / 2 - k * first.y).scale(k));
  };
  // whole graph on screen, in whichever of the free areas ([left, top, right, bottom], clear of the controls) shows it
  // largest; over the whole screen if they're all too cramped
  const fitTransform = (areas = [], ns = nodes) => {
    const [x0, x1] = d3.extent(ns, n => n.x), [y0, y1] = d3.extent(ns, n => n.y);
    const w = x1 - x0 + 2 * P, h = y1 - y0 + 2 * P, scale = ([l, t, r, b]) => Math.min((r - l) / w, (b - t) / h);
    const whole = [0, 0, svgEl.clientWidth, svgEl.clientHeight - 40];
    const best = d3.greatest(areas, scale) ?? whole, at = scale(best) >= 0.6 * scale(whole) ? best : whole, k = Math.min(scale(at), svgEl.clientWidth / (across() * P)); // a few artists: no closer than the default view
    return d3.zoomIdentity.translate((at[0] + at[2]) / 2 - k * (x0 + x1) / 2, (at[1] + at[3]) / 2 - k * (y0 + y1) / 2).scale(k);
  };
  const fit = areas => svg.call(zoom.transform, fitTransform(areas));
  const glide = (t, ms) => svg.transition().duration(ms).ease(d3.easeCubicInOut).call(zoom.transform, t).end().catch(() => {});
  const ro = new ResizeObserver(() => redraw());
  ro.observe(svgEl);

  const count = drawEdges();
  styleNodes();
  home();
  return {
    paint,
    /** Draws links just added to graph.edges (addLinks in graph.js), fading them in; returns how many links show. */
    linksAdded(es) {
      for (const e of es) { e.s = byId.get(e.source); e.t = byId.get(e.target); e.d = route(e.s, e.t, R, STYLE.ARROW, peek, port); }
      const c = drawEdges(), fresh = new Set(es);
      edgeSel.filter(e => fresh.has(e)).classed('new', true);
      styleNodes();
      return c;
    },
    /** Glides artists, with everything attached to them, up or down to where relayout() puts them. */
    settle(relayout) {
      const from = new Map(nodes.map(n => [n, n.y]));
      relayout();
      const to = new Map(nodes.map(n => [n, n.y])), y0 = card?.[1], held = card;
      const at = (n, t) => from.get(n) + (to.get(n) - from.get(n)) * t;
      const ends = open ? [open.n] : picked ? [picked.s, picked.t] : []; // the open card belongs to these
      const movers = nodeSel.filter(n => Math.abs(from.get(n) - to.get(n)) > 1);
      if (movers.empty()) return Promise.resolve();
      const step = t => {
        for (const n of nodes) n.y = at(n, t);
        movers.attr('transform', n => `translate(${n.x},${n.y})`);
        gSongs.selectAll('g.flyout').attr('transform', d => `translate(${d.n.x},${d.n.y})`);
        if (held && card === held) card[1] = y0 + d3.mean(ends, n => n.y - from.get(n));
        reroute(); gEdges.selectAll('.edge path').attr('d', e => e.d);
        redraw();
      };
      return svg.transition('settle').duration(DUR && 900).ease(d3.easeCubicInOut).tween('y', () => step).end().catch(() => {});
    },
    setThreshold(t) { threshold = t; const c = drawEdges(); styleNodes(); return c; },
    setHideUnlinked(on) { hideUnlinked = on; styleNodes(); },
    setHideRedundant(on) { hideRedundant = on; const c = drawEdges(); styleNodes(); return c; },
    setShowFrames(on) {
      showFrames = on; svg.classed('no-frames', !on);
      reroute(); gEdges.selectAll('.edge path').attr('d', e => e.d);
    },
    fit,
    home,
    zoomBy: f => svg.transition().duration(250).call(zoom.scaleBy, f), // the map's + and − buttons, about the screen centre
    // for the journey (journey.js): its own camera, the graph's elements, and closing what's selected
    fitAnimated: (ms, areas, ns) => glide(fitTransform(areas, ns), ms), // ns: the artists to fit (all, unless given)
    // put world point (cx, cy) at screen point (sx, sy) at scale k, over ms
    camera: (cx, cy, k, ms, sx, sy) => glide(d3.zoomIdentity.translate(sx - k * cx, sy - k * cy).scale(k), ms),
    // the current transform, the screen size, the portrait size and the default view's scale
    cam: () => ({ t: transform, W: svgEl.clientWidth, H: svgEl.clientHeight, P, k0: svgEl.clientWidth / (across() * P) }),
    lightLanes,
    svg: svgEl,
    deselect: () => closeAll(),
    edgeCount: count,
    destroy() { svg.interrupt('settle').interrupt('lanes'); ro.disconnect(); window.removeEventListener('keydown', onKey); panel.remove(); key.remove(); },
  };
}
