// Positions artists once. x = time of first listen (fixed). y comes from a force
// simulation that uses only high-confidence edges as springs, plus a gentle pull
// toward each artist's genre lane. Weak edges never move anything, so positions
// stay put while the threshold slider changes. A map shown before all its links are in is laid out
// again once they are, starting from where its artists are.

import * as d3 from 'd3';

export const LAYOUT = {
  MIN_WEIGHT: 0.35,     // only edges at least this confident act as springs
  MAX_SPRINGS_IN: 3,    // and only each artist's strongest few incoming ones (same lane only)
  PORTRAIT: 120,        // portrait diameter, world px; everything below is sized from it
  GRID: 180,            // background grid cell (1.5 portraits); lane centres sit on gridlines
  LANE_GAP: 360,        // two grid cells per genre lane
  TICKS: 400,
};

export function layoutGraph(graph, L = LAYOUT) {
  const { nodes, edges, lanes } = graph;
  const width = Math.max(L.PORTRAIT * 10, nodes.length * L.PORTRAIT * 0.8); // room for portraits side by side
  const height = lanes.length * L.LANE_GAP;
  const x = d3.scaleTime().domain(d3.extent(nodes, n => n.first)).range([0, width]);
  const laneY = new Map(lanes.map((g, i) => [g, (i + 0.5) * L.LANE_GAP]));

  const byId = new Map(nodes.map(n => [n.id, n]));
  const springs = d3.groups(edges.filter(e => e.weight >= L.MIN_WEIGHT), e => e.target)
    .flatMap(([, es]) => es.sort((a, b) => b.weight - a.weight).slice(0, L.MAX_SPRINGS_IN))
    .map(e => ({ source: byId.get(e.source), target: byId.get(e.target), weight: e.weight }))
    // cross-genre springs would drag artists out of their lanes; they're still drawn, just not used here
    .filter(l => l.source.lane === l.target.lane);

  for (const n of nodes) {
    n.r = L.PORTRAIT / 2;
    n.fx = x(n.first);
    n.fy = null;
    n.y ??= laneY.get(n.lane) + (Math.random() - 0.5) * 20;
  }

  d3.forceSimulation(nodes)
    .force('springs', d3.forceLink(springs).strength(l => 0.05 + 0.2 * l.weight).distance(L.PORTRAIT * 1.5))
    .force('lane', d3.forceY(n => laneY.get(n.lane)).strength(0.35))
    .force('collide', d3.forceCollide(n => n.r + 24).iterations(4)) // + room for the name under the portrait
    .stop()
    .tick(L.TICKS);

  for (const n of nodes) { n.x = n.fx; n.fy = n.y; }
  return { width, height, x, laneY, springCount: springs.length };
}
