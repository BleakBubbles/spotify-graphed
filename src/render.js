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
  PORTRAITS_ACROSS: 7, // the default view is about this many portraits wide
  STACK_OFFSET: 12,    // how far each album behind the top one peeks out to the right (world px)
  SONGS_SHOWN: 20,
};

const fmtDate = d3.utcFormat('%b %-d, %Y');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// The artist's picture: the cover of the album it was discovered through, else an artist photo
const picture = n => n.stack?.[0]?.cover ?? n.image ?? null;
const credit = n => {
  const p = picture(n);
  if (!p || p.startsWith('data:')) return '';
  return /spotifycdn\.com|scdn\.co/.test(p) ? 'Cover: Spotify' : p.includes('fanart.tv') ? 'Photo: fanart.tv' : 'Photo: Wikimedia Commons';
};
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

/** Orthogonal route from an earlier artist a to a later artist b (world coordinates). */
export function route(a, b, R = LAYOUT.PORTRAIT / 2) {
  const LABEL = 34; // the name sits under a portrait; vertical routes leave/enter below it
  if (b.x - a.x >= 2 * R) { // side by side: out of a's right edge, across, into b's left edge
    const mx = (a.x + R + b.x - R) / 2;
    return elbowPath([[a.x + R, a.y], [mx, a.y], [mx, b.y], [b.x - R, b.y]]);
  }
  // first heard at about the same time, so stacked: leave from a's bottom/top, enter b's top/bottom
  const down = b.y >= a.y;
  const y1 = down ? a.y + R + LABEL : a.y - R, y2 = down ? b.y - R : b.y + R + LABEL;
  const my = (y1 + y2) / 2;
  return elbowPath([[a.x, y1], [a.x, my], [b.x, my], [b.x, y2]]);
}

export function renderGraph(svgEl, tipEl, graph, layout) {
  const { nodes, edges, lanes } = graph;
  const svg = d3.select(svgEl);
  svg.selectAll('*').remove();
  const byId = new Map(nodes.map(n => [n.id, n]));
  for (const e of edges) { e.s = byId.get(e.source); e.t = byId.get(e.target); e.d = route(e.s, e.t); }
  const f = w => w ** STYLE.CURVE;
  const P = LAYOUT.PORTRAIT, R = P / 2, G = LAYOUT.GRID;

  // --- endless grid: a pattern on a full-screen rect, moved with the zoom; lines on multiples of G
  const defs = svg.append('defs');
  // the shadow a cover casts onto the one behind it: dark at the cover's edge, fading out
  const cast = defs.append('linearGradient').attr('id', 'cast-shadow');
  cast.append('stop').attr('offset', 0).attr('stop-color', '#000').attr('stop-opacity', 0.6);
  cast.append('stop').attr('offset', 1).attr('stop-color', '#000').attr('stop-opacity', 0);
  const pattern = defs.append('pattern').attr('id', 'grid').attr('patternUnits', 'userSpaceOnUse')
    .attr('x', -G / 2).attr('y', -G / 2).attr('width', G).attr('height', G);
  const gridline = pattern.append('path').attr('class', 'gridline').attr('d', `M${G / 2},0V${G}M0,${G / 2}H${G}`);
  svg.append('rect').attr('width', '100%').attr('height', '100%').attr('fill', 'url(#grid)');

  const gWorld = svg.append('g');
  const gEdges = gWorld.append('g').attr('fill', 'none');
  const gSongs = gWorld.append('g');
  const gNodes = gWorld.append('g');
  const gAxis = svg.append('g').attr('class', 'axis');
  const gLaneLabels = svg.append('g').attr('class', 'lane-labels');

  let threshold = 0.25, transform = d3.zoomIdentity, hovered = null;
  const expanded = new Set();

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
    <div class="row"><span>First song</span><span>${esc(n.firstTrack)}${n.stack?.[0] ? ` <small>(${esc(n.stack[0].name)})</small>` : ''}</span></div>
    <div class="row"><span>Your plays</span><span>${n.plays.toLocaleString()}</span></div>
    <div class="row"><span>ListenBrainz listeners</span><span>${n.listeners ? n.listeners.toLocaleString() : '—'}</span></div>
    <div class="tags">${n.tags.slice(0, 5).map(t => `<i>${esc(t)}</i>`).join('')}</div>
    <div class="hint">Click to ${expanded.has(n.id) ? 'collapse' : 'expand'} songs${credit(n) ? ` · ${credit(n)}` : ''}</div>`;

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
      .attr('stroke', STYLE.EDGE_COLOR)
      .attr('stroke-width', e => Math.max(STYLE.MIN_WIDTH, STYLE.MAX_WIDTH * f(e.weight)));
    edgeSel.order();
    styleEdges();
    return vis.length;
  }
  const styleEdges = () => edgeSel.select('.line').attr('stroke-opacity', e => {
    const base = Math.max(STYLE.MIN_OPACITY, f(e.weight));
    if (!hovered) return base;
    return e.source === hovered || e.target === hovered ? 1 : 0.04;
  });

  // --- nodes: a stack of album covers (the album you found the artist through on top), initials
  // underneath (shown when there's no picture or it fails to load), name below
  const nodeSel = gNodes.selectAll('g').data(nodes, n => n.id).join('g').attr('class', 'node')
    .attr('transform', n => `translate(${n.x},${n.y})`)
    .on('mouseenter', (ev, n) => { hovered = n.id; styleEdges(); styleNodes(); })
    .on('mousemove', (ev, n) => showTip(ev, nodeTip(n)))
    .on('mouseleave', () => { hovered = null; hideTip(); styleEdges(); styleNodes(); })
    .on('click', (ev, n) => {
      expanded.has(n.id) ? expanded.delete(n.id) : expanded.add(n.id);
      drawSongs(); showTip(ev, nodeTip(n));
    });
  const shape = `M${-R},${-R}h${P}v${P}h${-P}Z`; // square cover; images crop to their own box (slice)
  const addImage = (sel, href) => sel.append('image')
    .attr('href', href).attr('x', -R).attr('y', -R).attr('width', P).attr('height', P)
    .attr('preserveAspectRatio', 'xMidYMid slice')
    .on('error', function () {
      // fanart.tv preview missing -> try the full-size image once; anything else -> plain card / initials
      const h = this.getAttribute('href');
      if (h.includes('assets.fanart.tv/preview/')) this.setAttribute('href', h.replace('/preview/', '/fanart/'));
      else this.remove();
    });
  // the covers go in their own group, so the stack can lift on hover (CSS) while the name stays put
  const stackSel = nodeSel.append('g').attr('class', 'stack');
  const off = STYLE.STACK_OFFSET;
  // the other albums peek out behind, furthest first; each card in front casts a narrow shadow onto the next
  stackSel.each(function (n) {
    const backs = (n.stack ?? []).slice(1);
    for (let k = backs.length; k >= 1; k--) {
      const card = d3.select(this).append('g').attr('class', 'back').attr('transform', `translate(${k * off},0)`);
      card.append('path').attr('class', 'disc').attr('d', shape);
      if (backs[k - 1].cover) addImage(card, backs[k - 1].cover);
      d3.select(this).append('rect').attr('class', 'cast').attr('fill', 'url(#cast-shadow)')
        .attr('x', R + (k - 1) * off).attr('y', -R).attr('width', Math.min(8, off)).attr('height', P);
    }
  });
  stackSel.append('path').attr('class', 'disc').attr('d', shape);
  stackSel.append('text').attr('class', 'initials').attr('dy', '0.35em').text(n => initials(n.name));
  stackSel.filter(n => picture(n)).each(function (n) { addImage(d3.select(this), picture(n)); });
  stackSel.append('path').attr('class', 'ring').attr('d', shape);
  nodeSel.append('text').attr('class', 'name').attr('y', R + 24).text(n => n.name);

  const neighbours = id => new Set(edges.filter(e => e.weight >= threshold && (e.source === id || e.target === id))
    .flatMap(e => [e.source, e.target]));
  function styleNodes() {
    const near = hovered ? neighbours(hovered) : null;
    nodeSel.classed('dim', n => near && !near.has(n.id)).classed('expanded', n => expanded.has(n.id));
  }

  // --- songs (expanded artists): dots on a line under the artist, at each song's first play
  function drawSongs() {
    const rows = nodes.filter(n => expanded.has(n.id)).map(n => {
      const songs = [...n.tracks.values()].sort((a, b) => b.plays - a.plays).slice(0, STYLE.SONGS_SHOWN)
        .sort((a, b) => a.first - b.first);
      return { n, songs, y: n.y + R + 48 };
    });
    gSongs.selectAll('g.songrow').data(rows, d => d.n.id).join(enter => {
      const g = enter.append('g').attr('class', 'songrow');
      g.append('line').attr('class', 'stem');
      return g;
    }).each(function (d) {
      const g = d3.select(this), xs = d.songs.map(s => layout.x(s.first));
      g.select('.stem').attr('x1', d.n.x).attr('y1', d.y).attr('x2', Math.max(d.n.x, ...xs)).attr('y2', d.y);
      g.selectAll('circle').data(d.songs, s => s.name).join('circle')
        .attr('class', (s, i) => i === 0 ? 'song first' : 'song')
        .attr('r', s => 4 + Math.min(8, Math.sqrt(s.plays)))
        .attr('cx', s => layout.x(s.first)).attr('cy', (s, i) => d.y + (i % 3) * 14)
        .on('mousemove', (ev, s) => showTip(ev, `<b>${esc(s.name)}</b><div class="row"><span>Artist</span><span>${esc(d.n.name)}</span></div>
          <div class="row"><span>First play</span><span>${fmtDate(new Date(s.first))}</span></div>
          <div class="row"><span>Plays</span><span>${s.plays}</span></div>`))
        .on('mouseleave', hideTip);
    });
    styleNodes();
  }

  // --- everything that follows the zoom
  function redraw() {
    const W = svgEl.clientWidth, H = svgEl.clientHeight;
    gWorld.attr('transform', transform);
    pattern.attr('patternTransform', transform);
    gridline.attr('stroke-width', 1 / transform.k); // keep gridlines 1px on screen
    gLaneLabels.selectAll('text').data(lanes).join('text')
      .attr('x', 16).attr('y', g => transform.applyY(layout.laneY.get(g) - R - 22)).text(g => g); // just above the lane's portraits
    gAxis.attr('transform', `translate(0,${H - 32})`)
      .call(d3.axisBottom(transform.rescaleX(layout.x)).ticks(Math.max(2, Math.floor(W / 110))).tickSizeOuter(0));
  }


  const zoom = d3.zoom().scaleExtent([0.02, 4]).on('zoom', ev => { transform = ev.transform; redraw(); });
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
    fit,
    home,
    edgeCount: count,
    destroy() { ro.disconnect(); },
  };
}
