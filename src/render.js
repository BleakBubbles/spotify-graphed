// Draws the graph into an <svg>: an endless background grid, a time axis, artist portraits,
// and weighted edges routed orthogonally with rounded elbows. Geometric zoom: the whole
// world scales. Hover an artist to isolate its edges, hover an edge for its weight
// breakdown, click an artist to expand its songs.

import * as d3 from 'd3';
import { LAYOUT } from './layout.js';

export const STYLE = {
  CURVE: 0.6,          // gentle curve on weight -> opacity/width
  MIN_OPACITY: 0.15,
  MIN_WIDTH: 0.8,
  MAX_WIDTH: 5,
  EDGE_COLOR: '#d9d9d9', // one neutral tone for every edge
  ELBOW: 24,           // corner radius of edge bends, world px
  ARROW: 10,           // arrowhead length (and width) where a link enters the later artist, world px
  DOT: 10,             // diameter of the dot where a link leaves the earlier artist, world px
  PORTRAITS_ACROSS: 7, // the default view is about this many portraits wide
  STACK_OFFSET: 4,     // how far each card behind the top one peeks out above it (world px)
  STACK_SPREAD: 10,    // ...and how far on hover, when the stack fans up to say "this opens"
  SONGS_SHOWN: 5,      // cards in an opened artist's song column; with more songs than that, the last is "+N more"
  SONG_STEP: 180,      // card centre to card centre along the flyout path: a card (LAYOUT.PORTRAIT), its name and date, and a gap
  GAP_DAYS: 90,        // a longer gap between two songs' first plays gets a "7 mo later" note
  // Rarity frames (graph.js decides the tier), inset on the artist card so nothing else moves. Each tier
  // adds to the last, so rarity reads from more than colour: w = frame width (world px), metal = light,
  // base, dark; bevel = bright inner edge; studs = gems at the corners (not mid-edge: links arrive and leave there);
  // filigree = ornaments in the inner corners; shine = a highlight sweeping round it; glow = a halo.
  FRAMES: {
    uncommon:  { w: 4, metal: ['#f2f4f6', '#aab2bb', '#5f6872'] },
    rare:      { w: 6, metal: ['#dcefff', '#4d8fe3', '#1b4892'], bevel: true },
    epic:      { w: 7, metal: ['#f1e3ff', '#a467f2', '#4f2194'], bevel: true, studs: true },
    legendary: { w: 9, metal: ['#fff5cc', '#f2bd40', '#93620f'], bevel: true, studs: true, filigree: true, shine: true, glow: true },
  },
};

const fmtDate = d3.utcFormat('%b %-d, %Y');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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
 * artist's stack (`peek(n)`, world px).
 */
export function route(a, b, R = LAYOUT.PORTRAIT / 2, arrow = 0, peek = () => 0) {
  const LABEL = 34; // the name sits under a portrait; vertical routes leave/enter below it
  if (b.x - a.x >= 2 * R + 2 * arrow) { // side by side: out of a's right edge, across, into b's left edge
    const mx = (a.x + R + b.x - R) / 2;
    return elbowPath([[a.x + R, a.y], [mx, a.y], [mx, b.y], [b.x - R - arrow, b.y]]);
  }
  // first heard at about the same time, so stacked: leave from a's bottom/top, enter b's top/bottom
  const down = b.y >= a.y;
  const y1 = down ? a.y + R + LABEL : a.y - R - peek(a), y2 = down ? b.y - R - peek(b) - arrow : b.y + R + LABEL + arrow;
  const my = (y1 + y2) / 2;
  return elbowPath([[a.x, y1], [a.x, my], [b.x, my], [b.x, y2]]);
}

export function renderGraph(svgEl, tipEl, graph, layout) {
  const { nodes, edges, lanes } = graph;
  const svg = d3.select(svgEl);
  svg.selectAll('*').remove();
  const byId = new Map(nodes.map(n => [n.id, n]));
  const P = LAYOUT.PORTRAIT, R = P / 2, G = LAYOUT.GRID;
  const backsOf = new Map(nodes.map(n => [n, flyoutSongs(n).tiles])); // the cards behind each artist's top one
  const peek = n => backsOf.get(n).length * STYLE.STACK_OFFSET;
  for (const e of edges) { e.s = byId.get(e.source); e.t = byId.get(e.target); e.d = route(e.s, e.t, R, STYLE.ARROW, peek); }
  const f = w => w ** STYLE.CURVE;

  // --- endless grid: a pattern on a full-screen rect, moved with the zoom; lines on multiples of G
  const defs = svg.append('defs');
  // the shadow a cover casts onto the one behind it: dark at the cover's edge, fading out
  // rarity frames: a brushed-metal gradient per tier (light-base-light-base-dark, so it catches the light
  // twice across the card), and one shared highlight band that sweeps round legendary frames
  for (const [tier, { metal: [hi, base, lo] }] of Object.entries(STYLE.FRAMES)) {
    const g = defs.append('linearGradient').attr('id', `metal-${tier}`).attr('x1', 0).attr('y1', 0).attr('x2', 1).attr('y2', 1);
    [[0, hi], [0.3, base], [0.5, hi], [0.7, base], [1, lo]].forEach(([o, c]) => g.append('stop').attr('offset', o).attr('stop-color', c));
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

  let threshold = 0.25, transform = d3.zoomIdentity, hovered = null;
  let open = null;   // { n, ...geometry }: the artist whose songs are flown out, and where they go (placeFlyout)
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

  const nodeTip = n => `<b>${esc(n.name)}</b>
    <div class="row"><span>First listen</span><span>${fmtDate(new Date(n.first))}</span></div>
    <div class="row"><span>First song</span><span>${esc(n.firstTrack)}${wayInAlbum(n) ? ` <small>(${esc(wayInAlbum(n).name)})</small>` : ''}</span></div>
    <div class="row"><span>Your plays</span><span>${n.plays.toLocaleString()}</span></div>
    <div class="row"><span>ListenBrainz listeners</span><span>${n.listeners ? n.listeners.toLocaleString() : '—'}</span></div>
    ${n.rarity ? `<div class="row"><span>Rarity</span><span>${n.rarity[0].toUpperCase() + n.rarity.slice(1)}</span></div>` : ''}
    <div class="tags">${n.tags.slice(0, 5).map(t => `<i>${esc(t)}</i>`).join('')}</div>
    <div class="hint">Click to show songs${credit(n) ? ` · ${credit(n)}` : ''}</div>`;

  const edgeTip = e => `<b>${esc(e.s.name)} → ${esc(e.t.name)}</b>
    <div class="row"><span>${esc(e.s.name)}'s first song</span><span>${esc(e.s.firstTrack)}</span></div>
    <div class="row"><span>${esc(e.t.name)}'s first song</span><span>${esc(e.t.firstTrack)}</span></div>
    <div class="row strong"><span>Confidence</span><span>${e.weight.toFixed(2)}</span></div>
    <div class="row"><span>Similarity</span><span>${e.similarity.toFixed(2)} <small>(artist ${e.artistMatch.toFixed(2)}, tags ${e.tagOverlap.toFixed(2)})</small></span></div>
    <div class="row"><span>Groundwork</span><span>${e.groundwork.toFixed(2)} <small>(${e.playsBefore} plays before)</small></span></div>
    <div class="row"><span>Recency</span><span>${e.recency.toFixed(2)} <small>(${Math.round(e.gapDays)} day gap)</small></span></div>`;

  // --- edges (positions never change, so paths are computed once above)
  let edgeSel = gEdges.selectAll('g');
  function drawEdges() {
    const vis = edges.filter(e => e.weight >= threshold).sort((a, b) => a.weight - b.weight);
    edgeSel = gEdges.selectAll('g.edge').data(vis, e => e.source + '\u0000' + e.target)
      .join(enter => {
        const g = enter.append('g').attr('class', 'edge');
        g.append('path').attr('class', 'line');
        g.append('path').attr('class', 'hit')
          .on('mousemove', (ev, e) => showTip(ev, edgeTip(e)))
          .on('mouseleave', hideTip);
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
  // hovering an artist, or opening it, picks out its links and mutes the rest; an open artist wins over hover
  const focusId = () => open?.n.id ?? hovered;
  const styleEdges = () => {
    const focus = focusId(), touches = e => e.source === focus || e.target === focus;
    edgeSel.classed('muted', e => !!focus && !touches(e));
    edgeSel.attr('opacity', e =>
      !focus ? Math.max(STYLE.MIN_OPACITY, f(e.weight)) : touches(e) ? 1 : 0.04);
  };

  // --- nodes: a stack of song cards (the way-in song's album cover on top), initials underneath
  // (shown when there's no picture or it fails to load), name below
  svg.style('--off', `${STYLE.STACK_OFFSET}px`).style('--spread', `${STYLE.STACK_SPREAD}px`); // for the CSS fan-out
  const nodeSel = gNodes.selectAll('g').data(nodes, n => n.id).join('g').attr('class', 'node')
    .attr('transform', n => `translate(${n.x},${n.y})`)
    .on('mouseenter', (ev, n) => { hovered = n.id; styleEdges(); styleNodes(); })
    .on('mousemove', function (ev, n) { if (!this.classList.contains('calm')) showTip(ev, nodeTip(n)); })
    .on('mouseleave', function () { hovered = null; this.classList.remove('calm'); hideTip(); styleEdges(); styleNodes(); })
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
  function addFrame(card, tier) {
    const T = STYLE.FRAMES[tier], w = T.w, q = R - w, m = R - w / 2; // inner edge, frame centre line
    const band = `${shape}M${-q},${-q}v${2 * q}h${2 * q}v${-2 * q}Z`; // the frame: card square minus its inside
    const f = card.append('g').attr('class', `frame ${tier}`);
    f.append('path').attr('class', 'metal').attr('d', band).attr('fill-rule', 'evenodd').attr('fill', `url(#metal-${tier})`);
    if (T.bevel) f.append('path').attr('class', 'bevel').attr('d', `M${-q},${-q}h${2 * q}v${2 * q}h${-2 * q}Z`);
    if (T.filigree) { // a bracket and a dot in each inner corner
      const a = q - 4, L = 18;
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        f.append('path').attr('class', 'filigree').attr('d', `M${sx * a},${sy * (a - L)}V${sy * a}H${sx * (a - L)}`);
        f.append('circle').attr('class', 'filigree-dot').attr('cx', sx * (a - 6)).attr('cy', sy * (a - 6)).attr('r', 1.8);
      }
    }
    if (T.shine) f.append('path').attr('class', 'shine').attr('d', band).attr('fill-rule', 'evenodd').attr('fill', 'url(#shine)');
    if (T.studs) {
      const s = w * 0.85; // a diamond a little wider than the frame
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]])
        f.append('path').attr('class', 'stud').attr('fill', T.metal[0])
          .attr('d', `M${sx * m},${sy * m - s}L${sx * m + s},${sy * m}L${sx * m},${sy * m + s}L${sx * m - s},${sy * m}Z`);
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
  const stackSel = nodeSel.append('g').attr('class', 'stack');
  stackSel.each(function (n) {
    const backs = backsOf.get(n);
    for (let k = backs.length; k >= 1; k--) {
      const card = d3.select(this).append('g').attr('class', 'back').style('--k', k);
      if (k < backs.length) castShadow(card);
      card.append('path').attr('class', 'disc').attr('d', shape);
      if (backs[k - 1].album?.cover) addImage(card, backs[k - 1].album.cover);
    }
  });
  const topSel = stackSel.append('g').attr('class', 'top');
  topSel.filter(n => backsOf.get(n).length).call(castShadow);
  topSel.append('path').attr('class', 'disc').attr('d', shape);
  topSel.append('text').attr('class', 'initials').attr('dy', '0.35em').text(n => initials(n.name));
  topSel.filter(n => picture(n)).each(function (n) { addImage(d3.select(this), picture(n)); });
  topSel.filter(n => STYLE.FRAMES[n.rarity]).each(function (n) { addFrame(d3.select(this), n.rarity); });
  topSel.append('path').attr('class', 'ring').attr('d', shape);
  nodeSel.append('text').attr('class', 'name').attr('y', R + 24).text(n => n.name);

  const neighbours = id => new Set([id, ...edges.filter(e => e.weight >= threshold && (e.source === id || e.target === id))
    .flatMap(e => [e.source, e.target])]);
  let hideUnlinked = false; // hide artists with no link at the current threshold (they never move; others don't either)
  const isHidden = () => {
    const linked = new Set(edges.filter(e => e.weight >= threshold).flatMap(e => [e.source, e.target]));
    return n => hideUnlinked && !linked.has(n.id);
  };
  function styleNodes() {
    const focus = focusId(), near = focus ? neighbours(focus) : null, hidden = isHidden();
    if (open && hidden(open.n)) toggleFlyout(null); // its last link just went under the threshold
    nodeSel.classed('muted', n => !!near && !near.has(n.id)).classed('expanded', n => n === open?.n)
      .classed('hidden', hidden);
  }

  // --- song flyout: clicking an artist flies the cards behind its top card out of the stack, in a
  // straight column up or down (whichever side of the screen has more room). The view never moves;
  // cards past the screen edge are there to pan to. The artist, its links and the artists they reach
  // stay as they are; the rest is muted (and ignores the pointer, so a click on it lands on the
  // background). Click outside, click the artist again or press Esc to close.
  const onKey = ev => { if (ev.key === 'Escape' && open) toggleFlyout(null); };
  window.addEventListener('keydown', onKey);
  // d3.zoom swallows the click that ends a pan, so this only sees real clicks
  svg.on('click', ev => { if (open && !ev.target.closest('.node,.tile,.more')) toggleFlyout(null); });

  // up or down, whichever side of the screen has more room; card i's position relative to the artist
  function placeFlyout(n) {
    const sy = transform.applyY(n.y), dy = svgEl.clientHeight - 40 - sy >= sy ? 1 : -1;
    return { n, at: i => [0, dy * (i + 1) * STYLE.SONG_STEP] };
  }

  function toggleFlyout(n) {
    open = n && n !== open?.n ? placeFlyout(n) : null;
    marker = null; hideTip();
    if (open) nodeSel.filter(x => x === open.n).classed('flown', true); // its back cards are now the flying ones
    svg.classed('flyout-open', !!open);
    drawFlyout(); styleEdges(); styleNodes(); redraw();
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
          copy.append(() => el.select('.top').node().cloneNode(true)).attr('transform', 'translate(0,-5)');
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
        const card = g.append('g').attr('class', 'card');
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
        .on('mouseleave', () => { marker = null; redraw(); hideTip(); });
      // cards ignore the pointer until they land, so one passing over the artist doesn't steal its hover
      const land = function () { this.style.pointerEvents = ''; };
      tiles.transition(out).attr('transform', (x, i) => to(d, i)).on('end', land);
      tiles.selectAll('.title,.date').transition().delay(DUR * 0.5).duration(DUR * 0.5).attr('opacity', 1);
      const more = cards.selectAll('g.more').data(d.more.length ? [d] : []).join(enter => {
        const g = enter.append('g').attr('class', 'more').attr('transform', from(d, d.tiles.length - 1)).attr('opacity', 0).style('pointer-events', 'none');
        g.append('path').attr('d', shape);
        g.append('text').attr('dy', '0.35em');
        return g;
      }).on('mousemove', ev => showTip(ev, moreTip(d.n, d.more))).on('mouseleave', hideTip);
      more.transition(out).attr('transform', to(d, d.tiles.length)).attr('opacity', 1).on('end', land);
      more.select('text').text(`+${d.more.length} more`);
    });
  }

  // --- everything that follows the zoom
  function redraw() {
    const W = svgEl.clientWidth, H = svgEl.clientHeight;
    gWorld.attr('transform', transform);
    pattern.attr('patternTransform', transform);
    gridline.attr('stroke-width', 1 / transform.k); // keep gridlines 1px on screen
    gLaneLabels.selectAll('text').data(lanes).join('text')
      .attr('x', 16).attr('y', g => transform.applyY(layout.laneY.get(g) - R - STYLE.SONGS_SHOWN * STYLE.STACK_OFFSET - 22))
      .text(g => g); // just above the lane's portraits and the cards peeking out of them
    gMarker.selectAll('*').remove();
    if (marker !== null) { // the hovered song's true first-play date, on the time axis
      const x = transform.applyX(layout.x(marker));
      gMarker.append('line').attr('x1', x).attr('x2', x).attr('y1', 0).attr('y2', H - 32);
      gMarker.append('text').attr('x', x).attr('y', H - 40).text(fmtDate(new Date(marker)));
    }
    gAxis.attr('transform', `translate(0,${H - 32})`)
      .call(d3.axisBottom(transform.rescaleX(layout.x)).ticks(Math.max(2, Math.floor(W / 110))).tickSizeOuter(0));
  }


  // a click may wobble up to 5 px and still count as a click; further is a pan
  const zoom = d3.zoom().scaleExtent([0.02, 4]).clickDistance(5).on('zoom', ev => { transform = ev.transform; redraw(); });
  svg.call(zoom).on('dblclick.zoom', null);
  // default view: close up, a few portraits wide, starting at the first artist you heard
  const home = () => {
    const W = svgEl.clientWidth, H = svgEl.clientHeight, k = W / (STYLE.PORTRAITS_ACROSS * P);
    const first = nodes.reduce((a, b) => (b.first < a.first ? b : a));
    svg.call(zoom.transform, d3.zoomIdentity.translate(W / STYLE.PORTRAITS_ACROSS - k * first.x, H / 2 - k * first.y).scale(k));
  };
  // whole graph on screen
  const fit = () => {
    const [x0, x1] = d3.extent(nodes, n => n.x), [y0, y1] = d3.extent(nodes, n => n.y);
    const W = svgEl.clientWidth, H = svgEl.clientHeight - 40, w = x1 - x0 + 2 * P, h = y1 - y0 + 2 * P;
    const k = Math.min(W / w, H / h);
    svg.call(zoom.transform, d3.zoomIdentity.translate(W / 2 - k * (x0 + x1) / 2, H / 2 - k * (y0 + y1) / 2).scale(k));
  };
  const ro = new ResizeObserver(() => redraw());
  ro.observe(svgEl);

  const count = drawEdges();
  styleNodes();
  home();
  return {
    setThreshold(t) { threshold = t; const c = drawEdges(); styleNodes(); return c; },
    setHideUnlinked(on) { hideUnlinked = on; styleNodes(); },
    fit,
    home,
    edgeCount: count,
    destroy() { ro.disconnect(); window.removeEventListener('keydown', onKey); },
  };
}
