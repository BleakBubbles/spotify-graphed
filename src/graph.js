// Builds the discovery DAG: nodes are artists, edges point from an earlier artist A
// to a later artist B, weighted by our confidence that A laid the groundwork for B.
//
// weight = similarity^0.7 * sqrt(groundwork) * sqrt(recency)      (all terms in 0..1)
//   similarity  = 0.75 * similar-artist score + 0.25 * tag (genre) overlap
//   groundwork  = 1 - exp(-playsOfABeforeB / GROUNDWORK_SCALE)
//   recency     = exp(-daysSinceLastAPlayBeforeB / RECENCY_DAYS)
// Edges always go forward in time, so the graph is acyclic by construction.


export const PARAMS = {
  ARTIST_SIM_SHARE: 0.75,
  GROUNDWORK_SCALE: 20,  // ~20 plays of A before B ≈ 63% groundwork
  RECENCY_DAYS: 180,     // a 6-month gap cuts recency to ~37%
  MIN_SIMILARITY: 0.02,  // below this, no edge at all
  TAGS_COMPARED: 5,
  GENRE_LANES: 8,        // most common primary tags get their own lane
  // Rarity by ListenBrainz listener count (total_user_count): fewer listeners, rarer. Fixed counts, so tiers
  // mean the same for everyone. Scale checked Dec 2026: Radiohead ~461k, The Beatles ~422k, Taylor Swift ~192k.
  // shortcut: first guesses; tune on real data. Last.fm's counts are ~10x bigger, so lastfm.js would need its own.
  RARITY: [['legendary', 300], ['epic', 2_000], ['rare', 10_000], ['uncommon', 50_000]], // [tier, fewer than this many]
};

/** Rarity tier for a listener count; null when the count is unknown (artist not found, or no data). */
export const rarity = (listeners, P = PARAMS) => (listeners ? P.RARITY.find(([, max]) => listeners < max)?.[0] ?? 'common' : null);

const DAY = 86_400_000;

function jaccard(a, b) {
  if (!a.length || !b.length) return 0;
  const sa = new Set(a), inter = b.filter(x => sa.has(x)).length;
  return inter / (sa.size + b.length - inter);
}

/** Number of values in sorted array strictly less than x. */
function countBefore(sorted, x) {
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < x) lo = m + 1; else hi = m; }
  return lo;
}

export function similarity(ea, eb, P = PARAMS) {
  // each source's similar list is keyed the same way as its artists (MBID, or normalized name)
  const artist = Math.max(ea.similar.get(eb.key) ?? 0, eb.similar.get(ea.key) ?? 0);
  const tags = jaccard(ea.tags.slice(0, P.TAGS_COMPARED), eb.tags.slice(0, P.TAGS_COMPARED));
  return { artist, tags, value: P.ARTIST_SIM_SHARE * artist + (1 - P.ARTIST_SIM_SHARE) * tags };
}

/**
 * artists: selected artist stats from parse.js
 * enrich:  Map(name -> { key, listeners, tags, image?, similar: Map(key -> 0..1) }); similar is null while it's still
 *          being looked up, and that artist gets its links later, from addLinks()
 */
export function buildGraph(artists, enrich, P = PARAMS) {
  const nodes = artists
    .map(a => {
      const e = enrich.get(a.name) ?? { key: null, listeners: 0, tags: [], similar: new Map() };
      return { id: a.name, ...a, listeners: e.listeners, rarity: rarity(e.listeners, P), tags: e.tags, image: e.image ?? null, genre: e.tags[0] ?? 'untagged', e };
    })
    .sort((a, b) => a.first - b.first);

  // Genre lanes: the most common primary tags each get a lane; the rest share "other".
  // Artists with no tags keep their own "untagged" lane and don't use up one of the slots.
  const counts = new Map();
  for (const n of nodes) counts.set(n.genre, (counts.get(n.genre) ?? 0) + 1);
  const top = new Set([...counts].filter(([g]) => g !== 'untagged')
    .sort((a, b) => b[1] - a[1]).slice(0, P.GENRE_LANES).map(([g]) => g));
  for (const n of nodes) n.lane = top.has(n.genre) || n.genre === 'untagged' ? n.genre : 'other';
  // top to bottom in order of discovery (nodes are sorted by first listen); then "other", then "untagged"
  const lanes = [...new Set(nodes.map(n => n.lane))].filter(g => g !== 'other' && g !== 'untagged');
  for (const g of ['other', 'untagged']) if (nodes.some(n => n.lane === g)) lanes.push(g);

  const graph = { nodes, edges: [], lanes };
  addLinks(graph, P);
  return graph;
}

/**
 * Adds the links leading into every artist whose similar list has come in since last time; returns the new ones.
 * Lists come in by first listen, so all earlier artists are in too: each link is added once, at its final weight,
 * and whether it's redundant is final as well (that only depends on links into earlier artists).
 */
export function addLinks({ nodes, edges }, P = PARAMS) {
  const added = [];
  for (const [j, B] of nodes.entries()) {
    if (B.linked) continue;
    if (!B.e.similar) break;
    B.linked = true;
    for (let i = 0; i < j; i++) {
      const A = nodes[i];
      if (A.first >= B.first) continue;
      const sim = similarity(A.e, B.e, P);
      if (sim.value < P.MIN_SIMILARITY) continue;
      const before = countBefore(A.times, B.first);
      if (!before) continue;
      const gapDays = (B.first - A.times[before - 1]) / DAY;
      const groundwork = 1 - Math.exp(-before / P.GROUNDWORK_SCALE);
      const recency = Math.exp(-gapDays / P.RECENCY_DAYS);
      const weight = sim.value ** 0.7 * Math.sqrt(groundwork) * Math.sqrt(recency);
      added.push({
        source: A.id, target: B.id, weight,
        similarity: sim.value, artistMatch: sim.artist, tagOverlap: sim.tags,
        groundwork, recency, playsBefore: before, gapDays,
      });
    }
  }
  edges.push(...added);
  return added;
}

// Transitive reduction by confidence: a link A→C is redundant when another path from A to C, made of links at
// least as confident as A→C, is drawn anyway, since it already shows A as groundwork for C. Weakest first, so
// every redundant link stays explained by links that remain. Pass only the links on screen.
export function redundantLinks(edges) {
  const out = new Map(), gone = new Set();
  for (const e of edges) { if (!out.has(e.source)) out.set(e.source, []); out.get(e.source).push(e); }
  for (const e of [...edges].sort((a, b) => a.weight - b.weight)) {
    const seen = new Set([e.source]), todo = [e.source];
    search: while (todo.length) for (const x of out.get(todo.pop()) ?? []) {
      if (x === e || gone.has(x) || x.weight < e.weight || seen.has(x.target)) continue;
      if (x.target === e.target) { gone.add(e); break search; }
      seen.add(x.target); todo.push(x.target);
    }
  }
  return gone;
}
