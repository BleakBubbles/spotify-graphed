// Journey: a full-screen, Wrapped-style tour of the listener's discovery, played on the real graph.
// Artists are grouped into steps by density, not the calendar (chunkSteps). The camera frames each step's new
// artists and where their links start; links draw on from their source, the artist lights up as they arrive and
// its rarity frame is revealed, more grandly the rarer the tier. Artists already passed stay lit at half strength
// (the trail), and the tour ends zoomed out on the whole lit map with a summary.
// Chosen from five prototype variants (branch prototype/journey). Tunables in JOURNEY.
import { STYLE, esc } from './render.js';
import { cleanName, saveShare, SHARE } from './share.js';

export const JOURNEY = {
  GAP_DAYS: 120,   // a step ends before an artist heard more than this long after the step's last one
  MAX_N: 6,        // most new artists in one step
  // how long a step stays, like subtitles: EACH per artist, its time in the spotlight before the next lights up, then a
  // BEAT, the same however many there are. So one artist is quick and a crowd gets the time it needs
  EACH: 1200, BEAT: 1200, // ms
  FLY: 1100,       // ms the camera takes between steps
  DRAW: 900,       // ms a link takes to draw on
  PICKS: { rarest: 4, plays: 4, genres: 4 }, // highlights: how many artists of each kind, before a year without one gets its own
  // the stretches between highlights, each a summary: more artists at once, faster. The camera goes through them in legs
  // (legs()), up close: each lights up in one RIPPLE (ms) and stays for EACH per artist; a BEAT ends the summary.
  // portrait: how small (px) one leg's portraits may get, from the screen size
  QUICK: { MAX_N: 12, EACH: 400, BEAT: 800, FLY: 900, RIPPLE: 300, portrait: (W, H) => Math.max(28, Math.min(44, Math.min(W, H) / 20)) },
  SHORT: 12,       // a tour of this many artists or fewer has no summaries: everyone gets a stop
  REVEAL: { rare: 250, epic: 500, legendary: 1000 }, // extra ms after a frame reveal, so the grand ones aren't rushed
  BURST: { epic: { sparks: 16, reach: 1 }, legendary: { sparks: 32, reach: 1.7, ring: true } }, // reach: how far out it flies
  SPEEDS: [1, 1.5, 2], // the speed button's: they divide EACH, BEAT and FLY. Links drawing on and frame reveals keep their pace
  SETTLE: 1500,    // ms after a step's last artist starts before its animations are all done and, paused, the map can be moved
  // zoom caps, as the smallest portrait on screen (px), from the screen size; tune through use.
  // minPortrait: how far out the camera may go to show where links start (885×936 fits starting points 3 lanes up);
  // past it a starting point gets a pin at the screen's edge instead. stepPortrait: stricter, for how many new
  // artists one step groups, so steps stay focused
  minPortrait: (W, H) => Math.max(36, Math.min(80, Math.min(W, H) / 20)),
  stepPortrait: (W, H) => Math.max(44, Math.min(90, Math.min(W, H) / 12)),
};

const fmtMonth = t => new Date(t).toLocaleString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const yearOf = n => new Date(n.first).getUTCFullYear();
const RANK = { common: 0, uncommon: 1, rare: 2, epic: 3, legendary: 4 };
const extent = (a, f) => [Math.min(...a.map(f)), Math.max(...a.map(f))];
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- the story, from the graph ----------
// skip: ids of artists hidden on the map ("All artists" off), left out of the tour and the summary. They have no
// link at the threshold, so no other artist's story runs through them. year: only the artists first heard then
export function buildJourney(graph, threshold, skip = new Set(), year = null) {
  const byId = new Map(graph.nodes.map(n => [n.id, n]));
  const nodes = graph.nodes.filter(n => !skip.has(n.id) && (!year || yearOf(n) === year)).sort((a, b) => a.first - b.first);
  const steps = nodes.map((n, i) => { // what led here: the strongest visible link in
    const inn = graph.edges.filter(e => e.target === n.id && e.weight >= threshold).sort((a, b) => b.weight - a.weight)[0];
    return { n, i, lane: graph.lanes.indexOf(n.lane), from: inn ? byId.get(inn.source) : null };
  });
  const rarest = nodes.filter(n => n.listeners > 0).sort((a, b) => a.listeners - b.listeners)[0];
  return { steps, rarest, tiers: tiers(nodes), first: nodes[0], last: nodes.at(-1) };
}

// how many artists of each rarity, most common first. Artists with no known listener count have no tier and aren't counted
export const tiers = nodes => Object.keys(RANK).map(t => [t, nodes.filter(n => n.rarity === t).length]);

/**
 * The artists the tour stops at by default, id → why, in a few words (the strongest reason: they're added in that order); it goes through the others quickly. The first one, the rarest, the most
 * played, the first in each of the biggest genres, and the most played of any year left without one. On a shared map:
 * the sharer's own picks (`pick`), since it has no play counts, so one picked for those has no reason (''); an old link has neither, so it goes without favourites.
 * year: the nodes are that year's alone, so the reasons say so.
 */
export function highlights(nodes, { rarest, plays, genres } = JOURNEY.PICKS, year = null) {
  const of = year ? ` of ${year}` : '', few = n => Math.min(n, Math.ceil(nodes.length / 6)); // in a small year, the third rarest isn't rare
  const picks = new Map(), add = (ns, why) => ns.forEach((n, i) => { if (!picks.has(n.id)) picks.set(n.id, why(n, i)); });
  const byPlays = nodes.filter(n => n.plays).sort((a, b) => b.plays - a.plays);
  add(nodes.slice(0, 1), () => `First ${year ? 'find' : 'artist'}${of}`);
  add(nodes.filter(n => n.listeners > 0).sort((a, b) => a.listeners - b.listeners).slice(0, few(rarest)), (n, i) => (i ? 'One of the rarest finds' : 'Rarest find') + of);
  add(byPlays.slice(0, few(plays)), (n, i) => (i ? 'One of the most played' : 'Most played') + (year ? ` find${i ? 's' : ''}${of}` : ''));
  const lanes = [...new Set(nodes.map(n => n.lane))].filter(l => l !== 'other' && l !== 'untagged').map(l => nodes.filter(n => n.lane === l));
  add(lanes.sort((a, b) => b.length - a.length).slice(0, genres).map(ns => ns[0]), n => `First ${n.lane} artist${of}`);
  const marked = nodes.filter(n => n.pick);
  if (marked.length) return new Map(marked.map(n => [n.id, picks.get(n.id) ?? '']));
  for (const y of new Set(nodes.map(yearOf))) {
    if (!nodes.some(n => yearOf(n) === y && picks.has(n.id))) {
      const top = byPlays.find(n => yearOf(n) === y);
      add([top ?? nodes.find(n => yearOf(n) === y)], () => `${top ? 'Most played' : 'First'} find of ${y}`);
    }
  }
  return picks;
}

// the scale at which artists fit in a space, with room around them
const fits = (ns, W, H, P) => {
  const [x0, x1] = extent(ns, s => s.n.x), [y0, y1] = extent(ns, s => s.n.y);
  return Math.min(W / (x1 - x0 + 2.6 * P), H / (y1 - y0 + 2.4 * P));
};

// the camera's stops in a quick step: its artists lane by lane, top to bottom like its boxes, as many lanes together as
// fit in the room (px) above the caption without getting too small. A lane is only split if it doesn't fit by itself
export function legs(st, { W, H, P }, room = H * 0.5) {
  const ok = ns => fits(ns, W, room, P) >= JOURNEY.QUICK.portrait(W, H) / P, out = [];
  const add = ns => { if (out.length && ok([...out.at(-1), ...ns])) out.at(-1).push(...ns); else out.push([...ns]); };
  for (const l of [...new Set(st.map(s => s.lane))].sort((a, b) => a - b)) {
    const ns = st.filter(s => s.lane === l), span = f => { const [a, b] = extent(ns, f); return b - a; };
    if (ok(ns)) { add(ns); continue; }
    const f = span(s => s.n.y) / room > span(s => s.n.x) / W ? s => s.n.y : s => s.n.x; // split along its longer side, so each part is close together
    out.push([]); // its parts start a stop of their own
    for (const s of [...ns].sort((a, b) => f(a) - f(b))) { if (!out.at(-1).length) out.at(-1).push(s); else add([s]); }
  }
  return out;
}

// a step grows until its new artists would no longer fit on screen at the step zoom cap (in the half of the screen
// left above a tall caption), the next artist is more than GAP_DAYS later, or it has MAX_N artists
export function chunkSteps(steps, { W, H, P }) {
  const kMin = JOURNEY.stepPortrait(W, H) / P, out = [];
  for (const s of steps) {
    const cur = out.at(-1);
    if (cur && cur.length < JOURNEY.MAX_N && s.n.first - cur.at(-1).n.first < JOURNEY.GAP_DAYS * 864e5
      && fits([...cur, s], W, H * 0.5, P) >= kMin) { cur.push(s); continue; }
    out.push([s]);
  }
  return out;
}

// the highlights tour: every artist once, in order, the runs between highlights as quick steps (`.quick` on the array)
export function highlightSteps(steps, picks, cam) {
  const runs = [];
  for (const s of steps) {
    const quick = !picks.has(s.n.id);
    if (runs.at(-1)?.quick !== quick) runs.push(Object.assign([], { quick }));
    runs.at(-1).push(s);
  }
  return runs.flatMap(r => {
    if (!r.quick) return chunkSteps(r, cam).map(st => Object.assign(st, { quick: false }));
    const size = Math.ceil(r.length / Math.ceil(r.length / JOURNEY.QUICK.MAX_N)); // a long run is split evenly
    return Array.from({ length: Math.ceil(r.length / size) }, (_, k) => Object.assign(r.slice(k * size, (k + 1) * size), { quick: true }));
  });
}

// ---------- words and cards ----------
// a quick step's artists by genre lane, top to bottom like the map, each lane's in the order they were heard: [lane, steps][]
export const byLane = (st, lanes) => lanes.map(l => [l, st.filter(s => s.n.lane === l)]).filter(([, ss]) => ss.length);
// in a quick step: just who, a cover with the name under it, boxed by genre
const mention = s => `<li>${card(s.n, 44)}<span class="jwho">${esc(s.n.name)}</span></li>`;
const genreBox = ([lane, ss]) => `<li class="jbox"><span>${esc(lane)}</span><ul>${ss.map(mention).join('')}</ul></li>`;
// a transition, nothing else: every drawn link in, strongest first, then the new artist, marked by its cover
// ("A, B → [cover] C"; just "[cover] C" with none), and its rarity (none for common: a badge should mean something)
const badge = n => { const T = STYLE.FRAMES[n.rarity]; return T ? `<i class="jbadge" style="--metal:${T.metal[1]}">${n.rarity[0].toUpperCase() + n.rarity.slice(1)}</i>` : ''; };
const transition = (s, srcs, frames) => `<li>${srcs.length ? `<span class="jfrom">${srcs.map(n => esc(n.name)).join(', ')}</span>` : ''}<b class="jnew">${srcs.length ? '<span class="jarr">→</span>' : ''}${card(s.n, 28)}${esc(s.n.name)}${frames ? badge(s.n) : ''}</b></li>`;
// a small cover, its rarity frame a border in the tier's metal (pins, the list and the summary)
function card(n, size) {
  const T = STYLE.FRAMES[n.rarity], cover = n.albums?.get(n.tracks?.get(n.firstTrack)?.album)?.cover ?? n.image;
  const ini = n.name.split(/\s+/).slice(0, 2).map(w => [...w][0]).join('').toUpperCase();
  const style = [`--s:${size}px`, T && `--metal:${T.metal[1]};--bw:${Math.max(3, T.w * size / 110)}px`].filter(Boolean).join(';');
  return `<div class="jcard ${n.rarity ?? ''}" style="${style}">${cover ? `<img src="${esc(cover)}" alt="">` : `<span>${esc(ini)}</span>`}</div>`;
}
const span = J => { const m = Math.round((J.last.first - J.first.first) / (30.44 * 864e5)); return m >= 24 ? `${Math.round(m / 12)} years` : `${m} months`; };
const artists = n => `${n} artist${n === 1 ? '' : 's'}`;
// one framed tile per rarity, its count inside, framed like the artists on the map
const tile = ([t, n]) => {
  const T = STYLE.FRAMES[t];
  return `<li class="${n ? '' : 'none'}"${T ? ` style="--metal:${T.metal[1]};--bw:${Math.max(2, T.w * 0.75)}px"` : ''}><b>${n}</b>${t[0].toUpperCase() + t.slice(1)}</li>`;
};
// a shared journey is someone else's: the same facts, without "you". by: the sharer's name, if given
const kicker = (shared, by, year) => `${by ? `${by}'s` : shared ? 'A' : 'Your'} ${year ? `${year}${shared && !by ? ' music journey' : ''}` : shared && !by ? 'music journey' : 'journey'}`;
const summary = (J, shared, by, year) => `<div class="jsum">
    <div class="jkick">${esc(kicker(shared, by, year))}</div>
    <h2>${artists(J.steps.length)} ${year ? `discovered in ${year}` : `in ${span(J)}`}.</h2>
    ${J.rarest ? `<ul class="jtiers">${J.tiers.map(tile).join('')}</ul>` : ''}
    ${J.rarest ? `<div class="jrow">${card(J.rarest, 72)}<p>${shared ? 'Rarest' : 'Your rarest'} find: <b>${esc(J.rarest.name)}</b></p></div>` : ''}
    ${shared ? '' : `<input type="text" class="jname" maxlength="${SHARE.MAX_NAME}" placeholder="Your name (optional)" aria-label="Your name, added to the link (optional)" autocomplete="off" spellcheck="false" value="${esc(by)}">`}
    <div class="jacts"><button class="primary jdone"><svg class="ic" viewBox="0 0 24 24"><use href="#i-map"/></svg>${shared ? 'Explore the map' : 'Back to my map'}</button>
      ${shared ? '<button class="jmake"><svg class="ic" viewBox="0 0 24 24"><use href="#i-upload"/></svg>Make your own</button>'
        : '<button class="jshare"><svg class="ic" viewBox="0 0 24 24"><use href="#i-link"/></svg>Share</button>'}</div>
    ${shared ? '' : `<p class="jhint">Sharing saves ${year ? `your ${year}` : 'this map'} online for a year, for anyone with the link: ${year ? `the artists you discovered in ${year}, the earlier ones that led to them` : 'your artists'}, the month and first song for each, their genres and links, which ones are highlights, and your name if you add it.</p>`}
  </div>`;

// ---------- the graph's state during the tour ----------
// Classes on the graph's own elements: the graph goes dark; per artist 0 dark, 1 links drawing in, 2 lit and
// current (its links bright, a pulse running along them now and then), 3 lit (the trail)
function stage(svg) {
  const frames = !svg.classList.contains('no-frames'); // with frames off, artists just light up: nothing to reveal
  svg.classList.add('tour'); if (frames) svg.classList.add('reveal-frames'); svg.style.setProperty('--draw', `${JOURNEY.DRAW}ms`);
  const node = new Map(), into = new Map();
  svg.querySelectorAll('g.node').forEach(g => node.set(g.__data__.id, g));
  svg.querySelectorAll('g.edge').forEach(g => {
    const line = g.querySelector('.line'), pulse = line.cloneNode();
    g.style.setProperty('--len', line.getTotalLength());
    pulse.setAttribute('class', 'pulse'); pulse.removeAttribute('marker-start'); pulse.removeAttribute('marker-end');
    line.after(pulse);
    const t = g.__data__.target; if (!into.has(t)) into.set(t, []); into.get(t).push(g);
  });
  const CLASSES = ['seen', 'now', 'flash', 'on', 'hot', 'drawn', 'done', 'revealed', 'reveal', 'src', 'beyond'];
  const link = (e, st, instant) => {
    e.classList.toggle('on', st >= 1); e.classList.toggle('hot', st === 1 || st === 2);
    if (st === 0) e.classList.remove('drawn', 'done');
    else if (!e.classList.contains('drawn')) {
      if (instant) e.classList.add('drawn', 'done');
      else { void e.getBBox(); e.classList.add('drawn'); setTimeout(() => e.classList.add('done'), JOURNEY.DRAW); }
    }
  };
  return {
    node, into, frames,
    // instant: no animation (seeking). waiting: ids whose turn is still to come; links from them wait for it (linksFrom)
    set(id, st, instant, waiting) {
      const g = node.get(id);
      g.classList.toggle('seen', st >= 2); g.classList.toggle('now', st === 2);
      if (st === 2 && !instant) { g.classList.remove('flash'); void g.getBBox(); g.classList.add('flash'); }
      for (const e of into.get(id) ?? []) if (!waiting?.has(e.__data__.source)) link(e, st, instant);
    },
    // an artist's turn has come: its links to those (ids) already introduced draw on
    linksFrom(id, ids) { for (const t of ids) for (const e of into.get(t) ?? []) if (e.__data__.source === id) link(e, 2); },
    // where the current step's links start: lit at full strength while the step lasts (null: none)
    sources(ids) { node.forEach((g, id) => g.classList.toggle('src', !!ids?.has(id))); },
    // the rarity frame: hidden until its artist is reached; CSS animates the reveal by tier
    reveal(id, on, animate) {
      if (!frames) return;
      const g = node.get(id);
      g.classList.toggle('revealed', on); g.classList.remove('reveal');
      if (on && animate && STYLE.FRAMES[g.__data__.rarity]) { void g.getBBox(); g.classList.add('reveal'); }
    },
    instant(fn) { svg.classList.add('instant'); fn(); void svg.getBBox(); svg.classList.remove('instant'); },
    stop() {
      svg.classList.remove('tour', 'reveal-frames', 'instant', 'explore');
      svg.querySelectorAll('.pulse').forEach(p => p.remove());
      svg.querySelectorAll(CLASSES.map(c => '.' + c).join(',')).forEach(g => g.classList.remove(...CLASSES));
    },
  };
}

// ---------- before the tour ----------
const SPEED_KEY = 'dg:speed';
const savedSpeed = () => { // the viewer's own, kept on this device
  try { return JOURNEY.SPEEDS.find(s => s === +localStorage.getItem(SPEED_KEY)) ?? 1; } catch { return 1; }
};
const hidden = view => new Set([...view.svg.querySelectorAll('g.node.hidden')].map(g => g.__data__.id)); // "All artists" off
// what a tour goes through. short: there's something to go through quickly, so highlights and full differ
function outline(graph, threshold, view, year) {
  const J = buildJourney(graph, threshold, hidden(view), year), picks = highlights(J.steps.map(s => s.n), JOURNEY.PICKS, year);
  return { J, picks, short: picks.size < J.steps.length && J.steps.length > JOURNEY.SHORT };
}
const split = ({ J, picks, short }, whole, cam) => whole || !short ? chunkSteps(J.steps, cam) : highlightSteps(J.steps, picks, cam);
/** About how long a tour's steps take at normal speed, in ms: each one's camera moves, artists and beat. */
export const duration = (steps, cam) => steps.reduce((sum, st) => {
  const { EACH, BEAT, FLY } = st.quick ? JOURNEY.QUICK : JOURNEY;
  return sum + FLY * (st.quick ? legs(st, cam).length : 1) + EACH * st.length + BEAT;
}, 0);
const about = ms => ms < 45e3 ? 'under a minute' : `about ${Math.round(ms / 6e4)} min`;
// "Max's 2024 in music", "Your music journey", "A 2024 music journey" (nobody's name)
const title = (whose, year) => `${whose} ${!year ? 'music journey' : whose === 'A' ? `${year} music journey` : `${year} in music`}`;

/**
 * The start screen, over the dimmed map: whose journey, how many artists, which year (a menu of its own: the browser's
 * can't be styled) and highlights or full, with how long each takes. Everything's chosen already, so it's one press to
 * start. On your own map Play opens it; a share link opens on it, with two more ways to go. opts: openJourney's, plus by
 */
export function openSetup(graph, threshold, view, opts = {}) {
  view.deselect();
  const skip = hidden(view), years = new Map(); // year → how many artists
  for (const n of graph.nodes) if (!skip.has(n.id)) years.set(yearOf(n), (years.get(yearOf(n)) ?? 0) + 1);
  const most = Math.max(...years.values()), icon = id => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${id}"/></svg>`;
  const row = (y, label, n, width) => `<label><input type="radio" name="jyear" value="${y}"${y ? '' : ' checked'}><b>${label}</b><i style="--w:${width}"></i><span>${n}</span></label>`;
  const box = document.body.appendChild(Object.assign(document.createElement('dialog'), { id: 'jsetup' }));
  box.setAttribute('aria-labelledby', 'jsetup-title');
  box.innerHTML = `<div class="sintro">${opts.shared ? '' : '<button class="jclose" aria-label="Close">×</button>'}
    ${opts.shared ? '<svg class="slogo" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-logo"/></svg>' : ''}
    <div class="jkick"></div><h1 id="jsetup-title"></h1>
    ${graph.year || years.size < 2 ? '' : `<div class="syear"><button class="sdrop" aria-expanded="false" aria-controls="jsetup-years"><span></span></button>
      <div class="smenu" id="jsetup-years" role="radiogroup" aria-label="Which year to play" hidden>${row('', 'All years', graph.nodes.length - skip.size, 0)}${[...years].sort((a, b) => b[0] - a[0]).map(([y, n]) => row(y, y, n, n / most)).join('')}</div></div>`}
    <div class="smode" role="radiogroup" aria-label="How much to play"><label><input type="radio" name="jmode" value=""><b>Highlights</b><span></span></label><label><input type="radio" name="jmode" value="full"><b>Full</b><span></span></label></div>
    <div class="jacts">${opts.shared ? `<button class="link smake">Make your own</button><button class="smap">${icon('map')}Explore the map</button>` : ''}<button class="primary splay">${icon('play')}Play</button></div></div>`;
  const q = s => box.querySelector(s), drop = q('.sdrop'), menu = q('.smenu'), mode = q('.smode');
  let year = graph.year ?? null;
  const show = () => {
    const o = outline(graph, threshold, view, year), n = o.J.steps.length, [a, b] = [o.J.first, o.J.last].map(yearOf);
    q('.jkick').textContent = title(opts.by ? `${opts.by}'s` : opts.shared ? 'A' : 'Your', year);
    q('h1').textContent = `${artists(n)}${year ? ` discovered in ${year}` : `, ${a}${b > a ? `–${b}` : ''}`}`;
    if (drop) drop.firstChild.textContent = year ?? 'All years';
    const [hi, all] = [false, true].map(whole => about(duration(split(o, whole, view.cam()), view.cam()) / savedSpeed()));
    mode.classList.toggle('one', !o.short); // a short tour has only the full version: one tile, so the card keeps its height
    [q('.smode [value=""]'), q('.smode [value="full"]')].forEach((r, k) => { r.checked = (full || !o.short) === !!k; r.parentElement.lastChild.textContent = k ? all : hi; });
  };
  const open = on => { menu.hidden = !on; drop.setAttribute('aria-expanded', on); if (on) menu.querySelector(':checked').focus(); else drop.focus(); };
  if (drop) {
    drop.onclick = () => open(menu.hidden);
    menu.onchange = ev => { year = +ev.target.value || null; show(); };
    menu.onclick = ev => { if (ev.detail) setTimeout(open, 0, false); }; // a click chooses and closes; the arrow keys (no detail) choose and stay
    menu.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(false); } };
  }
  mode.onchange = ev => { full = !!ev.target.value; };
  box.oncancel = ev => { if (menu && !menu.hidden) { ev.preventDefault(); open(false); } }; // Esc: the menu first
  box.onkeydown = ev => ev.stopPropagation(); // the map's own keys
  box.onpointerdown = ev => { // outside the menu closes it, outside the card closes that
    if (menu && !menu.hidden && !ev.target.closest('.syear')) open(false); else if (ev.target === box) box.close();
  };
  box.onclose = () => box.remove();
  q('.splay').onclick = () => { box.close(); openJourney(graph, threshold, view, { ...opts, year }); };
  const on = (s, fn) => { if (q(s)) q(s).onclick = () => { box.close(); fn?.(); }; };
  on('.jclose'); on('.smap'); on('.smake', opts.make);
  show(); box.showModal(); q('.splay').focus();
}

// ---------- the tour ----------
let current = null;

// opts: { share: (name, highlights, year) => Promise<packed graph> } on your own map; { shared: true, make() } on a shared one;
// year: tour only that year's discoveries. A shared map may be of one year (graph.year), whatever opts say
export function openJourney(graph, threshold, view, opts = {}) {
  closeJourney();
  view.deselect();
  const year = graph.year ?? opts.year ?? null, { J, picks, short } = outline(graph, threshold, view, year);
  const root = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'journey' }));
  root.innerHTML = `<button class="jclose" title="Close (Esc)" aria-label="Close the journey">×</button><div class="jpins"></div>
    <div class="jtime" aria-live="polite"></div>
    <div class="jcap"><p class="jnote"></p><ul class="jlist" aria-live="polite"></ul></div>
    <div class="jctl"><div class="jbar"><div class="sl"><input type="range" min="0" step="1" value="0" aria-label="Place in the journey"></div><div class="jyears" aria-hidden="true"></div></div>
      <button class="jprev" aria-label="Previous step"><svg class="ic" viewBox="0 0 24 24"><use href="#i-prev"/></svg></button><button class="jplay" aria-label="Pause"><svg class="ic" viewBox="0 0 24 24"><use href="#i-pause"/></svg></button><button class="jnext" aria-label="Next step"><svg class="ic" viewBox="0 0 24 24"><use href="#i-next"/></svg></button><button class="jspeed"></button>${short ? '<button class="jmode"></button>' : ''}</div>`;
  document.body.classList.add('cinema');
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
  const S = stage(view.svg), cap = root.querySelector('.jcap'), pins = root.querySelector('.jpins'), time = root.querySelector('.jtime');
  // one year: what was already known stays lit, as where its links start; what came later isn't there at all
  if (year) S.instant(() => graph.nodes.forEach(n => {
    if (yearOf(n) < year) { S.set(n.id, 3, true); S.reveal(n.id, true); } else if (yearOf(n) > year) S.node.get(n.id).classList.add('beyond');
  }));
  let speed = savedSpeed();
  let steps, at, i = -1, playing = true, token = 0, timer, settled = false;
  let more = false, resume; // more: the step has camera legs left; resume: goes on to the next one after a pause
  // at rest (paused, or on the end screen, with every animation done) the map can be panned and zoomed; nothing on
  // it can be opened, and artists not reached yet are hidden, so wandering ahead gives nothing away
  const rest = () => view.svg.classList.toggle('explore', settled && (!playing || i === steps.length));
  const unpin = () => requestAnimationFrame(() => { if (view.svg.classList.contains('explore') && view.cam().t !== pinnedAt) pins.innerHTML = ''; }); // the pins point from where the camera stopped
  let pinnedAt;

  // "September 2019"; "Sep – Nov 2019" within a year; "Nov 2019 – Feb 2020" across one
  const fmtRange = st => {
    const [a, b] = [st[0].n.first, st.at(-1).n.first].map(t => new Date(t)), mon = d => d.toLocaleString('en', { month: 'short', timeZone: 'UTC' });
    if (fmtMonth(a) === fmtMonth(b)) return fmtMonth(a);
    return a.getUTCFullYear() === b.getUTCFullYear() ? `${mon(a)} – ${mon(b)} ${b.getUTCFullYear()}` : `${mon(a)} ${a.getUTCFullYear()} – ${mon(b)} ${b.getUTCFullYear()}`;
  };
  // the progress bar: one notch per step, the last one the end screen. Hovering or dragging shows the step's date in
  // place of the current one; the tour only moves on release
  const bar = root.querySelector('.jbar input');
  let when = '', held = false;
  const say = (text = when) => { time.textContent = text; time.classList.toggle('peek', text !== when); };
  const mark = () => { bar.value = i; bar.style.setProperty('--p', i / steps.length); bar.setAttribute('aria-valuetext', i < steps.length ? `Step ${i + 1} of ${steps.length}, ${when}` : 'The end'); say(); };
  const setUpBar = () => {
    bar.max = steps.length;
    const years = root.querySelector('.jyears'), W = years.clientWidth;
    const label = st => year ? new Date(st[0].n.first).toLocaleString('en', { month: 'short', timeZone: 'UTC' }) : yearOf(st[0].n); // within one year: months
    let last = -Infinity; // where the last label is; one too close to it is left out
    years.innerHTML = steps.map((st, k) => {
      const x = k / steps.length * W;
      if (k && label(st) === label(steps[k - 1]) || x - last < 36) return '';
      last = x;
      return `<span style="left:${x / W * 100}%">${label(st)}</span>`;
    }).join('');
  };
  bar.onpointermove = ev => {
    if (!steps) return;
    const { left, width } = bar.getBoundingClientRect(), k = Math.round(Math.max(0, Math.min(1, (ev.clientX - left - 6) / (width - 12))) * steps.length); // 6: half the handle
    say(k < steps.length ? fmtRange(steps[k]) : 'The end');
  };
  bar.onpointerleave = () => { if (!held) say(); };
  bar.oninput = () => bar.style.setProperty('--p', bar.value / bar.max);
  bar.onpointerdown = ev => { if (steps) { held = true; bar.setPointerCapture(ev.pointerId); clearTimeout(timer); bar.onpointermove(ev); } }; // captured: a drag may leave the bar
  bar.onpointerup = bar.onpointercancel = () => { if (held) { held = false; go(+bar.value); } };
  bar.onchange = () => { if (!held && steps && +bar.value !== i) go(+bar.value); }; // Home, End, Page Up and Down
  // a legendary find: a quick round flash and a ring of sparks from the card as its frame lands. Plain divs on
  // CSS animations, a dozen of them, removed after a second
  const burst = n => { // where the camera puts the card (the frame itself is mid-animation, scaled up)
    const { t, P } = view.cam(), [x, y] = t.apply([n.x, n.y]), b = root.appendChild(document.createElement('div'));
    const { sparks, reach, ring } = JOURNEY.BURST[n.rarity], [hi, metal] = STYLE.FRAMES[n.rarity].metal;
    b.className = 'jburst'; b.style.cssText = `left:${x}px;top:${y}px;--s:${P * t.k}px;--hi:${hi};--metal:${metal};--reach:${reach}`;
    b.innerHTML = `<i class="core"></i><i class="ring"></i>${ring ? '<i class="ring"></i>' : ''}` + Array.from({ length: sparks }, (_, k) =>
      `<i class="spark" style="--a:${(k + Math.random() * 0.8) / sparks * 360}deg;--d:${0.5 + Math.random() * 0.8};--w:${2 + Math.random() * 3}px"></i>`).join('');
    setTimeout(() => b.remove(), 1800);
  };
  const srcsOf = s => (S.into.get(s.n.id) ?? []).map(g => g.__data__).sort((a, b) => b.weight - a.weight).map(e => e.s);
  // the steps, and at: artist id → the step it lights up in
  const plan = () => {
    steps = split({ J, picks, short }, full, view.cam());
    at = new Map(steps.flatMap((st, k) => st.map(s => [s.n.id, k])));
    setUpBar();
  };
  const setAll = upTo => S.instant(() => J.steps.forEach(({ n: { id } }) => { S.set(id, at.get(id) < upTo ? 3 : 0, true); S.reveal(id, at.get(id) < upTo); }));
  // a starting point the camera couldn't fit: a pin where the line from the frame's centre to it leaves the frame
  const pinOffscreen = (st, bottom) => {
    const { t, W, P } = view.cam(), m = 44, cx = W / 2, cy = bottom / 2, seen = new Set();
    pins.innerHTML = ''; pinnedAt = t;
    for (const s of st) for (const src of srcsOf(s)) {
      const [x, y] = t.apply([src.x, src.y]), r = P * t.k / 2;
      if (seen.has(src.id) || (x > -r && x < W + r && y > -r && y < bottom + r)) continue;
      seen.add(src.id);
      const dx = x - cx, dy = y - cy, f = Math.min((W / 2 - m) / Math.abs(dx || 1e-9), (bottom / 2 - m) / Math.abs(dy || 1e-9));
      const el = pins.appendChild(document.createElement('div'));
      el.className = 'jpin'; el.style.cssText = `left:${cx + dx * f}px;top:${cy + dy * f}px;--a:${Math.atan2(dy, dx)}rad`;
      el.innerHTML = `<i></i>${card(src, 36)}<span>${esc(src.name)}</span>`;
    }
  };
  // the ending: zoom out to the whole lit map, with the summary beside it
  const finale = async my => {
    setAll(steps.length); if (year) S.instant(() => J.steps.forEach(s => S.set(s.n.id, 2, true))); // the year's own, brighter than what came before
    S.sources(null); view.lightLanes(); cap.hidden = true; pins.innerHTML = '';
    when = fmtRange([J.steps[0], J.steps.at(-1)]); mark();
    // the summary is laid out first, so the map can fit beside it (or below), clear of the close button and the time
    const fin = root.appendChild(Object.assign(document.createElement('div'), { className: 'jfin wait', innerHTML: summary(J, opts.shared, opts.shared ? opts.by : myName, year) }));
    const right = fin.offsetLeft + fin.offsetWidth, under = fin.offsetTop + fin.offsetHeight, low = time.offsetTop;
    await view.fitAnimated(2200, [[right, 0, innerWidth - 64, low], [0, under, innerWidth, low]], J.steps.map(s => s.n));
    if (my !== token) return;
    fin.classList.remove('wait'); settled = true; rest();
    const done = fin.querySelector('.jdone'); done.onclick = closeJourney; done.focus();
    const make = fin.querySelector('.jmake'); if (make) make.onclick = () => { closeJourney(); opts.make(); };
    const share = fin.querySelector('.jshare');
    if (share) { // packed ahead; nothing is uploaded until the click
      let packed, link, saved; // link: the address of `saved`, once it's known
      const pack = () => { const by = myName; packed = null; opts.share(by, picks, year).then(p => { if (by === myName) packed = p; }).catch(() => { share.disabled = true; }); };
      pack();
      fin.querySelector('.jname').oninput = ev => { myName = cleanName(ev.target.value); fin.querySelector('.jkick').textContent = kicker(false, myName, year); pack(); };
      share.onclick = async () => {
        if (!packed) return;
        if (saved !== packed) { saved = packed; link = saveShare(packed).then(path => location.origin + path); }
        const say = t => { share.lastChild.textContent = t; setTimeout(() => { share.lastChild.textContent = 'Share'; }, 2500); };
        if (navigator.share && matchMedia('(hover: none)').matches) {
          const title = title(myName ? `${myName}'s` : 'My', year), url = await link;
          try { await navigator.share({ title, url }); } catch (err) { if (err.name === 'NotAllowedError') say('Link ready, tap again'); } // saving took longer than a tap counts for
          return;
        }
        // Safari only lets a click write the clipboard straight away, so it gets the promise of a link
        try { await navigator.clipboard.write([new ClipboardItem({ 'text/plain': link.then(l => new Blob([l], { type: 'text/plain' })) })]); say('Link copied'); } catch { prompt('Copy this link', await link); }
      };
    }
  };
  const go = async k => {
    if (!steps) plan();
    const my = ++token; clearTimeout(timer); settled = more = false; resume = null; rest();
    root.querySelector('.jfin')?.remove();
    if (k >= steps.length) { i = steps.length; return finale(my); }
    i = Math.max(0, k);
    const st = steps[i];
    setAll(i); S.sources(null); // everything before this step lit, everything from it on dark
    pins.innerHTML = '';
    // the time and the transitions show at once and stay; the caption is laid out first so the camera knows how
    // much screen is left above it. A lone artist's line (why it's a highlight, else its first song) is apart from the list
    when = fmtRange(st); mark();
    const list = cap.querySelector('.jlist');
    list.classList.toggle('quick', !!st.quick); const boxes = st.quick && byLane(st, graph.lanes);
    list.innerHTML = boxes ? boxes.map(genreBox).join('') : st.map(s => transition(s, srcsOf(s), S.frames)).join(''); list.scrollTop = 0;
    const note = cap.querySelector('.jnote');
    note.classList.toggle('head', !!st.quick);
    note.classList.toggle('wait', !st.quick); // a lone artist's line takes its space now (the framing), shows once its artist's links have drawn in
    note.textContent = st.quick ? `${st.length} new artist${st.length > 1 ? 's' : ''}` : st.length > 1 ? '' : picks.get(st[0].n.id) || (st[0].n.firstTrack ? `First song: ${st[0].n.firstTrack}` : '');
    cap.hidden = false;
    const cam = view.cam(), { W, H, P, k0 } = cam, bottom = cap.getBoundingClientRect().top - 12;
    const kMin = (st.quick ? JOURNEY.QUICK.portrait : JOURNEY.minPortrait)(W, H) / P, pace = st.quick ? JOURNEY.QUICK : JOURNEY;
    const lis = cap.querySelectorAll('.jlist li:not(.jbox)'), shown = boxes ? boxes.flatMap(([, ss]) => ss) : st;
    const waiting = new Set(st.map(s => s.n.id)); // in a summary, lane by lane, an artist's turn may come before that of one that led to it
    const lit = new Set(), stops = st.quick ? legs(st, cam, bottom) : [st]; // a summary's panel stays while the camera goes through its genres
    const fitK = b => Math.min(W / (b[1] - b[0] + 2.6 * P), bottom / (b[3] - b[2] + 2.4 * P));
    // frame each stop's new artists, then add starting points nearest first while they still fit at the zoom cap
    const frames = stops.map(leg => {
      const box = extent(leg, s => s.n.x).concat(extent(leg, s => s.n.y)); // x0, x1, y0, y1
      const mx = (box[0] + box[1]) / 2, my_ = (box[2] + box[3]) / 2;
      const srcs = [...new Set(leg.flatMap(srcsOf))].sort((a, b) => Math.hypot(a.x - mx, a.y - my_) - Math.hypot(b.x - mx, b.y - my_));
      for (const n of srcs) {
        const b = [Math.min(box[0], n.x), Math.max(box[1], n.x), Math.min(box[2], n.y), Math.max(box[3], n.y)];
        if (fitK(b) >= kMin) box.splice(0, 4, ...b);
      }
      return box;
    });
    // never closer than the default view; the cap limits starting points only, the step's own artists always fit. One
    // scale for all of a summary's stops, so the camera glides between them without zooming in and out
    const k1 = Math.min(k0, ...frames.map(fitK));
    for (const [l, leg] of stops.entries()) {
      more = l < stops.length - 1;
      view.lightLanes(leg.map(s => s.n)); // their genres' labels grow
      const [x0, x1, y0, y1] = frames[l];
      await view.camera((x0 + x1) / 2, (y0 + y1) / 2, k1, pace.FLY / speed, W / 2, bottom / 2);
      if (my !== token) return;
      pinOffscreen(st.quick ? [] : st, bottom);
      for (const s of leg) { // links draw in from their lit starting points; the artist lights up, its frame revealed, as they arrive
        const r = lis[shown.indexOf(s)];
        waiting.delete(s.n.id);
        for (const src of srcsOf(s)) if (!waiting.has(src.id)) lit.add(src.id);
        S.sources(lit); S.set(s.n.id, 1, false, waiting);
        S.linksFrom(s.n.id, st.filter(o => !waiting.has(o.n.id)).map(o => o.n.id)); r?.classList.add('on'); // its row comes in as its links draw, and stays
        if (r && !st.quick) { const list = r.parentElement, below = r.offsetTop + r.offsetHeight + 14 - list.clientHeight; if (below > list.scrollTop) list.scrollTo({ top: below, behavior: 'smooth' }); } // the list is capped: follow the row in
        setTimeout(() => {
          if (my !== token) return;
          S.set(s.n.id, 2, false, waiting); S.reveal(s.n.id, true, !st.quick);
          note.classList.remove('wait'); r?.classList.add('lit'); // its badge pops in as the frame lands
          if (JOURNEY.BURST[s.n.rarity] && S.frames && !st.quick) burst(s.n);
        }, S.into.get(s.n.id)?.length && !st.quick ? JOURNEY.DRAW : 0); // a quick step's artists don't wait for their links
        await sleep(st.quick ? pace.RIPPLE / leg.length / speed : pace.EACH / speed + (S.frames ? JOURNEY.REVEAL[s.n.rarity] ?? 0 : 0)); if (my !== token) return;
      }
      if (st.quick) { await sleep((pace.EACH * leg.length - pace.RIPPLE) / speed); if (my !== token) return; }
      if (more && !playing) { // paused partway: wait here, the map free to move, until Play goes on to the next genres
        await sleep(JOURNEY.SETTLE); if (my !== token) return;
        if (!playing) { settled = true; rest(); await new Promise(r => { resume = r; }); if (my !== token) return; settled = false; rest(); }
      }
    }
    if (playing && !held) timer = setTimeout(() => go(i + 1), pace.BEAT / speed);
    await sleep(JOURNEY.SETTLE); if (my !== token) return;
    settled = true; rest();
  };

  const play = root.querySelector('.jplay');
  play.onclick = () => { playing = !playing; play.setAttribute('aria-label', playing ? 'Pause' : 'Play'); play.querySelector('use').setAttribute('href', playing ? '#i-pause' : '#i-play'); if (playing && more) { resume?.(); resume = null; } else if (playing) go(i + 1); else { clearTimeout(timer); rest(); } };
  const pace = root.querySelector('.jspeed'), showPace = () => { pace.textContent = `${speed}×`; pace.setAttribute('aria-label', `Speed: ${speed}×`); };
  showPace();
  pace.onclick = () => {
    speed = JOURNEY.SPEEDS[(JOURNEY.SPEEDS.indexOf(speed) + 1) % JOURNEY.SPEEDS.length]; showPace();
    try { localStorage.setItem(SPEED_KEY, speed); } catch {}
  };
  const mode = root.querySelector('.jmode');
  if (mode) {
    const show = () => { mode.textContent = full ? 'Full' : 'Highlights'; mode.setAttribute('aria-label', full ? 'Full journey: switch to highlights' : 'Highlights: switch to the full journey'); };
    show();
    mode.onclick = () => { // carries on from the artist it's at; from the end, starts over
      full = !full; show();
      if (!steps) return;
      const id = steps[i]?.[0].n.id;
      plan(); go(id ? at.get(id) : 0);
    };
  }
  root.querySelector('.jprev').onclick = () => go(i - 1);
  root.querySelector('.jnext').onclick = () => go(i + 1);
  root.querySelector('.jclose').onclick = closeJourney;
  const onKey = ev => { // capture, ahead of the graph's own keys
    if (ev.target.matches?.('.jname') && ev.key !== 'Escape') return; // typing a name
    const act = { Escape: closeJourney, ArrowRight: () => go(i + 1), ArrowLeft: () => go(i - 1), ' ': () => play.click() }[ev.key];
    if (act) { ev.preventDefault(); ev.stopImmediatePropagation(); act(); }
  };
  window.addEventListener('keydown', onKey, true);
  for (const ev of ['wheel', 'pointermove']) window.addEventListener(ev, unpin, true); // capture: d3.zoom stops wheel events
  sleep(400).then(() => token === 0 && go(0)); // let the controls go and fullscreen settle before framing
  current = () => {
    clearTimeout(timer); token++; S.stop(); view.lightLanes(); root.remove();
    window.removeEventListener('keydown', onKey, true);
    for (const ev of ['wheel', 'pointermove']) window.removeEventListener(ev, unpin, true);
    document.body.classList.remove('cinema');
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  };
}

let full = false; // the whole tour instead of the highlights; kept until the page is closed, like the name
let myName = ''; // typed on the end screen; kept until the page is closed

export function closeJourney() { current?.(); current = null; }
