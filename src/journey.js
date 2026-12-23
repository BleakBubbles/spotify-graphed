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
  HOLD: 3400,      // ms a step stays on screen once all its artists are lit, when playing
  FLY: 1300,       // ms the camera takes between steps
  DRAW: 900,       // ms a link takes to draw on
  STAGGER: 450,    // ms between artists lighting up within a step
  REVEAL: { rare: 250, epic: 500, legendary: 1000 }, // extra ms after a frame reveal, so the grand ones aren't rushed
  BURST: { epic: { sparks: 16, reach: 1 }, legendary: { sparks: 32, reach: 1.7, ring: true } }, // reach: how far out it flies
  SPEEDS: [1, 1.5, 2], // the speed button's: they divide HOLD, FLY and STAGGER. Links drawing on and frame reveals keep their pace
  SETTLE: 1500,    // ms after a step's last artist starts before its animations are all done and, paused, the map can be moved
  // zoom caps, as the smallest portrait on screen (px), from the screen size; tune through use.
  // minPortrait: how far out the camera may go to show where links start (885×936 fits starting points 3 lanes up);
  // past it a starting point gets a pin at the screen's edge instead. stepPortrait: stricter, for how many new
  // artists one step groups, so steps stay focused
  minPortrait: (W, H) => Math.max(36, Math.min(80, Math.min(W, H) / 20)),
  stepPortrait: (W, H) => Math.max(44, Math.min(90, Math.min(W, H) / 12)),
};

const fmtMonth = t => new Date(t).toLocaleString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const RANK = { common: 0, uncommon: 1, rare: 2, epic: 3, legendary: 4 };
const extent = (a, f) => [Math.min(...a.map(f)), Math.max(...a.map(f))];
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- the story, from the graph ----------
// skip: ids of artists hidden on the map ("All artists" off), left out of the tour and the summary. They have no
// link at the threshold, so no other artist's story runs through them
export function buildJourney(graph, threshold, skip = new Set()) {
  const byId = new Map(graph.nodes.map(n => [n.id, n]));
  const nodes = graph.nodes.filter(n => !skip.has(n.id)).sort((a, b) => a.first - b.first);
  const steps = nodes.map((n, i) => { // what led here: the strongest visible link in
    const inn = graph.edges.filter(e => e.target === n.id && e.weight >= threshold).sort((a, b) => b.weight - a.weight)[0];
    return { n, i, from: inn ? byId.get(inn.source) : null };
  });
  const rarest = nodes.filter(n => n.listeners > 0).sort((a, b) => a.listeners - b.listeners)[0];
  return { steps, rarest, tiers: tiers(nodes), first: nodes[0], last: nodes.at(-1) };
}

// how many artists of each rarity, most common first. Artists with no known listener count have no tier and aren't counted
export const tiers = nodes => Object.keys(RANK).map(t => [t, nodes.filter(n => n.rarity === t).length]);

// a step grows until its new artists would no longer fit on screen at the step zoom cap (in the half of the screen
// left above a tall caption), the next artist is more than GAP_DAYS later, or it has MAX_N artists
export function chunkSteps(steps, { W, H, P }) {
  const kMin = JOURNEY.stepPortrait(W, H) / P, out = [];
  for (const s of steps) {
    const cur = out.at(-1);
    if (cur && cur.length < JOURNEY.MAX_N && s.n.first - cur.at(-1).n.first < JOURNEY.GAP_DAYS * 864e5) {
      const ns = [...cur, s], [x0, x1] = extent(ns, t => t.n.x), [y0, y1] = extent(ns, t => t.n.y);
      if (Math.min(W / (x1 - x0 + 2.6 * P), H * 0.5 / (y1 - y0 + 2.4 * P)) >= kMin) { cur.push(s); continue; }
    }
    out.push([s]);
  }
  return out;
}

// ---------- words and cards ----------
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
// one framed tile per rarity, its count inside, framed like the artists on the map
const tile = ([t, n]) => {
  const T = STYLE.FRAMES[t];
  return `<li class="${n ? '' : 'none'}"${T ? ` style="--metal:${T.metal[1]};--bw:${Math.max(2, T.w * 0.75)}px"` : ''}><b>${n}</b>${t[0].toUpperCase() + t.slice(1)}</li>`;
};
// a shared journey is someone else's: the same facts, without "you". by: the sharer's name, if given
const kicker = (shared, by) => by ? `${by}'s journey` : shared ? 'A music journey' : 'Your journey';
const summary = (J, shared, by) => `<div class="jsum">
    <div class="jkick">${esc(kicker(shared, by))}</div>
    <h2>${J.steps.length} artists in ${span(J)}.</h2>
    ${J.rarest ? `<ul class="jtiers">${J.tiers.map(tile).join('')}</ul>` : ''}
    ${J.rarest ? `<div class="jrow">${card(J.rarest, 72)}<p>${shared ? 'Rarest' : 'Your rarest'} find: <b>${esc(J.rarest.name)}</b></p></div>` : ''}
    ${shared ? '' : `<input type="text" class="jname" maxlength="${SHARE.MAX_NAME}" placeholder="Your name (optional)" aria-label="Your name, added to the link (optional)" autocomplete="off" spellcheck="false" value="${esc(by)}">`}
    <div class="jacts"><button class="primary jdone"><svg class="ic" viewBox="0 0 24 24"><use href="#i-map"/></svg>${shared ? 'Explore the map' : 'Back to my map'}</button>
      ${shared ? '<button class="jmake"><svg class="ic" viewBox="0 0 24 24"><use href="#i-upload"/></svg>Make your own</button>'
        : '<button class="jshare"><svg class="ic" viewBox="0 0 24 24"><use href="#i-link"/></svg>Share</button>'}</div>
    ${shared ? '' : '<p class="jhint">Sharing saves this map online for a year, for anyone with the link: your artists, the month and first song for each, their genres and links, and your name if you add it.</p>'}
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
  const CLASSES = ['seen', 'now', 'flash', 'on', 'hot', 'drawn', 'done', 'revealed', 'reveal', 'src', 'lane-on'];
  return {
    node, into, frames,
    set(id, st, instant) { // instant: no animation (seeking)
      const g = node.get(id);
      g.classList.toggle('seen', st >= 2); g.classList.toggle('now', st === 2);
      if (st === 2 && !instant) { g.classList.remove('flash'); void g.getBBox(); g.classList.add('flash'); }
      for (const e of into.get(id) ?? []) {
        e.classList.toggle('on', st >= 1); e.classList.toggle('hot', st === 1 || st === 2);
        if (st === 0) e.classList.remove('drawn', 'done');
        else if (!e.classList.contains('drawn')) {
          if (instant) e.classList.add('drawn', 'done');
          else { void e.getBBox(); e.classList.add('drawn'); setTimeout(() => e.classList.add('done'), JOURNEY.DRAW); }
        }
      }
    },
    // where the current step's links start: lit at full strength while the step lasts (null: none)
    // the genre lanes of the step's artists: their labels brighten (null: none)
    lanes(names) { svg.querySelectorAll('.lane-labels text').forEach(t => t.classList.toggle('lane-on', !!names?.has(t.__data__))); },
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

// ---------- the tour ----------
let current = null;
const SPEED_KEY = 'dg:speed';

// opts: { share: name => Promise<packed graph> } on your own map; { shared: true, make() } on a shared one
export function openJourney(graph, threshold, view, opts = {}) {
  closeJourney();
  view.deselect();
  const J = buildJourney(graph, threshold, new Set([...view.svg.querySelectorAll('g.node.hidden')].map(g => g.__data__.id)));
  const root = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'journey' }));
  root.innerHTML = `<button class="jclose" title="Close (Esc)" aria-label="Close the journey">×</button><div class="jpins"></div>
    <div class="jtime" aria-live="polite"></div>
    <div class="jcap"><p class="jnote"></p><ul class="jlist" aria-live="polite"></ul></div>
    <div class="jctl"><div class="jbar"><div class="sl"><input type="range" min="0" step="1" value="0" aria-label="Place in the journey"></div><div class="jyears" aria-hidden="true"></div></div>
      <button class="jprev" aria-label="Previous step"><svg class="ic" viewBox="0 0 24 24"><use href="#i-prev"/></svg></button><button class="jplay" aria-label="Pause"><svg class="ic" viewBox="0 0 24 24"><use href="#i-pause"/></svg></button><button class="jnext" aria-label="Next step"><svg class="ic" viewBox="0 0 24 24"><use href="#i-next"/></svg></button><button class="jspeed"></button></div>`;
  document.body.classList.add('cinema');
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
  const S = stage(view.svg), cap = root.querySelector('.jcap'), pins = root.querySelector('.jpins'), time = root.querySelector('.jtime');
  let speed = 1; // the viewer's own, kept on this device
  try { speed = JOURNEY.SPEEDS.find(s => s === +localStorage.getItem(SPEED_KEY)) ?? 1; } catch {}
  let steps, i = -1, playing = true, token = 0, timer, settled = false;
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
    const years = root.querySelector('.jyears'), W = years.clientWidth, year = st => new Date(st[0].n.first).getUTCFullYear();
    let last = -Infinity; // where the last label is; one too close to it is left out
    years.innerHTML = steps.map((st, k) => {
      const x = k / steps.length * W;
      if (k && year(st) === year(steps[k - 1]) || x - last < 36) return '';
      last = x;
      return `<span style="left:${x / W * 100}%">${year(st)}</span>`;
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
  const setAll = upTo => S.instant(() => steps.forEach((x, j) => x.forEach(s => { S.set(s.n.id, j < upTo ? 3 : 0, true); S.reveal(s.n.id, j < upTo); })));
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
    setAll(steps.length); S.sources(null); S.lanes(null); cap.hidden = true; pins.innerHTML = '';
    when = fmtRange([J.steps[0], J.steps.at(-1)]); mark();
    // the summary is laid out first, so the map can fit beside it (or below), clear of the close button and the time
    const fin = root.appendChild(Object.assign(document.createElement('div'), { className: 'jfin wait', innerHTML: summary(J, opts.shared, opts.shared ? opts.by : myName) }));
    const right = fin.offsetLeft + fin.offsetWidth, under = fin.offsetTop + fin.offsetHeight, low = time.offsetTop;
    await view.fitAnimated(2200, [[right, 0, innerWidth - 64, low], [0, under, innerWidth, low]]);
    if (my !== token) return;
    fin.classList.remove('wait'); settled = true; rest();
    const done = fin.querySelector('.jdone'); done.onclick = closeJourney; done.focus();
    const make = fin.querySelector('.jmake'); if (make) make.onclick = () => { closeJourney(); opts.make(); };
    const share = fin.querySelector('.jshare');
    if (share) { // packed ahead; nothing is uploaded until the click
      let packed, link, saved; // link: the address of `saved`, once it's known
      const pack = () => { const by = myName; packed = null; opts.share(by).then(p => { if (by === myName) packed = p; }).catch(() => { share.disabled = true; }); };
      pack();
      fin.querySelector('.jname').oninput = ev => { myName = cleanName(ev.target.value); fin.querySelector('.jkick').textContent = kicker(false, myName); pack(); };
      share.onclick = async () => {
        if (!packed) return;
        if (saved !== packed) { saved = packed; link = saveShare(packed).then(path => location.origin + path); }
        const say = t => { share.lastChild.textContent = t; setTimeout(() => { share.lastChild.textContent = 'Share'; }, 2500); };
        if (navigator.share && matchMedia('(hover: none)').matches) {
          const title = myName ? `${myName}'s music journey` : 'My music journey', url = await link;
          try { await navigator.share({ title, url }); } catch (err) { if (err.name === 'NotAllowedError') say('Link ready, tap again'); } // saving took longer than a tap counts for
          return;
        }
        // Safari only lets a click write the clipboard straight away, so it gets the promise of a link
        try { await navigator.clipboard.write([new ClipboardItem({ 'text/plain': link.then(l => new Blob([l], { type: 'text/plain' })) })]); say('Link copied'); } catch { prompt('Copy this link', await link); }
      };
    }
  };
  const go = async k => {
    if (!steps) { steps = chunkSteps(J.steps, view.cam()); setUpBar(); }
    const my = ++token; clearTimeout(timer); settled = false; rest();
    root.querySelector('.jfin')?.remove();
    if (k >= steps.length) { i = steps.length; return finale(my); }
    i = Math.max(0, k);
    const st = steps[i];
    setAll(i); S.sources(null); S.lanes(new Set(st.map(s => s.n.lane))); // everything before this step lit, everything from it on dark
    pins.innerHTML = '';
    // the time and the transitions show at once and stay; the caption is laid out first so the camera knows how
    // much screen is left above it. A lone artist's first song is apart from the list
    when = fmtRange(st); mark();
    const list = cap.querySelector('.jlist');
    list.innerHTML = st.map(s => transition(s, srcsOf(s), S.frames)).join(''); list.scrollTop = 0;
    const note = cap.querySelector('.jnote');
    note.classList.add('wait'); // takes its space now (the framing), shows once its artist's links have drawn in
    note.textContent = st.length === 1 && st[0].n.firstTrack ? `First song: ${st[0].n.firstTrack}` : '';
    cap.hidden = false;
    const { W, H, P, k0 } = view.cam(), bottom = cap.getBoundingClientRect().top - 12, kMin = JOURNEY.minPortrait(W, H) / P;
    // frame the new artists, then add starting points nearest first while they still fit at the zoom cap
    const box = extent(st, s => s.n.x).concat(extent(st, s => s.n.y)); // x0, x1, y0, y1
    const fitK = b => Math.min(W / (b[1] - b[0] + 2.6 * P), bottom / (b[3] - b[2] + 2.4 * P));
    const mx = (box[0] + box[1]) / 2, my_ = (box[2] + box[3]) / 2;
    const srcs = [...new Set(st.flatMap(srcsOf))].sort((a, b) => Math.hypot(a.x - mx, a.y - my_) - Math.hypot(b.x - mx, b.y - my_));
    for (const n of srcs) {
      const b = [Math.min(box[0], n.x), Math.max(box[1], n.x), Math.min(box[2], n.y), Math.max(box[3], n.y)];
      if (fitK(b) >= kMin) box.splice(0, 4, ...b);
    }
    // never closer than the default view; the cap limits starting points only, the step's own artists always fit
    await view.camera((box[0] + box[1]) / 2, (box[2] + box[3]) / 2, Math.min(k0, fitK(box)), JOURNEY.FLY / speed, W / 2, bottom / 2);
    if (my !== token) return;
    pinOffscreen(st, bottom);
    const lit = new Set(); S.sources(lit);
    const rows = cap.querySelectorAll('.jlist li');
    for (const [j, s] of st.entries()) { // links draw in from their lit starting points; the artist lights up, its frame revealed, as they arrive
      for (const src of srcsOf(s)) lit.add(src.id);
      S.sources(lit); S.set(s.n.id, 1); rows[j]?.classList.add('on'); // its row comes in as its links draw, and stays
      if (rows[j]) { const r = rows[j], l = r.parentElement, below = r.offsetTop + r.offsetHeight + 14 - l.clientHeight; if (below > l.scrollTop) l.scrollTo({ top: below, behavior: 'smooth' }); } // the list is capped: follow the row in
      setTimeout(() => {
        if (my !== token) return;
        S.set(s.n.id, 2); S.reveal(s.n.id, true, true);
        note.classList.remove('wait'); rows[j]?.classList.add('lit'); // its badge pops in as the frame lands
        if (JOURNEY.BURST[s.n.rarity] && S.frames) burst(s.n);
      }, S.into.get(s.n.id)?.length ? JOURNEY.DRAW : 0);
      await sleep(JOURNEY.STAGGER / speed + (S.frames ? JOURNEY.REVEAL[s.n.rarity] ?? 0 : 0)); if (my !== token) return;
    }
    if (playing && !held) timer = setTimeout(() => go(i + 1), JOURNEY.HOLD / speed);
    await sleep(JOURNEY.SETTLE); if (my !== token) return;
    settled = true; rest();
  };

  const play = root.querySelector('.jplay');
  play.onclick = () => { playing = !playing; play.setAttribute('aria-label', playing ? 'Pause' : 'Play'); play.querySelector('use').setAttribute('href', playing ? '#i-pause' : '#i-play'); if (playing) go(i + 1); else { clearTimeout(timer); rest(); } };
  const pace = root.querySelector('.jspeed'), showPace = () => { pace.textContent = `${speed}×`; pace.setAttribute('aria-label', `Speed: ${speed}×`); };
  showPace();
  pace.onclick = () => {
    speed = JOURNEY.SPEEDS[(JOURNEY.SPEEDS.indexOf(speed) + 1) % JOURNEY.SPEEDS.length]; showPace();
    try { localStorage.setItem(SPEED_KEY, speed); } catch {}
  };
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
    clearTimeout(timer); token++; S.stop(); root.remove();
    window.removeEventListener('keydown', onKey, true);
    for (const ev of ['wheel', 'pointermove']) window.removeEventListener(ev, unpin, true);
    document.body.classList.remove('cinema');
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  };
}

let myName = ''; // typed on the end screen; kept until the page is closed

export function closeJourney() { current?.(); current = null; }
