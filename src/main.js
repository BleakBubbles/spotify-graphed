import { parsePlays, buildArtists, selectArtists, HISTORY } from './parse.js';
import { MetaBrainz, enrichArtists, secondsPerArtist } from './metabrainz.js';
import { addLinks, buildGraph } from './graph.js';
import { layoutGraph } from './layout.js';
import { renderGraph, stackAlbums, esc } from './render.js';
import { demoData, addDemoCovers } from './demo.js';
import { fetchCovers } from './covers.js';
import { unzip } from './unzip.js';
import { openJourney } from './journey.js';
import { loadShare, packShare, unpackShare } from './share.js';

const $ = id => document.getElementById(id);
const els = {
  files: $('files'), fileName: $('file-name'), fileNote: $('file-note'), removeFile: $('remove-file'), progress: $('progress'), progressText: $('progress-text'), cancel: $('cancel'),
  build: $('build'), demo: $('demo'), status: $('status'), slider: $('threshold'), tval: $('threshold-val'),
  ecount: $('edge-count'), showUnlinked: $('show-unlinked'), showRedundant: $('show-redundant'), showFrames: $('show-frames'), svg: $('graph'), tip: $('tip'), empty: $('empty'), fit: $('fit'), home: $('home'), playJourney: $('play-journey'),
  zoomIn: $('zoom-in'), zoomOut: $('zoom-out'), source: $('source'), newGraph: $('new-graph'), closeLanding: $('close-landing'), opts: $('opts'), optsBtn: $('opts-btn'), toast: $('toast-slot'),
};

let records = [];
let view = null;
let current = null; // the build under way: { client }. Another map taking over stops it


const status = (msg, kind = '') => {
  els.status.textContent = msg; els.status.dataset.kind = kind;
  els.status.style.animation = 'none'; void els.status.offsetWidth; els.status.style.animation = ''; // replay the toast's fade
};
// looking artists up, before there's a map to show: a bar in the Build button's place. progress() puts the button back
const progress = (i, n, what = 'Looking up artists') => {
  const on = n > 0, bar = els.progress.querySelector('.pbar');
  els.build.hidden = els.removeFile.hidden = on; els.progress.hidden = !on;
  if (!on) return;
  els.progressText.textContent = `${what} ${i}/${n}`;
  bar.setAttribute('aria-valuemax', n); bar.setAttribute('aria-valuenow', i); bar.style.setProperty('--p', i / n);
};
// stops a lookup that has no map yet; artists already found stay cached, so building again picks up from there
function cancelLookup() {
  if (els.progress.hidden) return;
  current?.client.stop(); current = null;
  progress();
}
// the landing: open first, and again from "New graph"; the status line goes with it (build progress), else it's a toast
function setLanding(open) {
  if (!open) cancelLookup(); // closing the dialog: no map should turn up later
  els.empty.hidden = !open;
  $('chrome').inert = open; // the map's controls sit behind the landing: keep keyboard and screen readers out
  (open ? els.empty : els.toast).append(els.status);
  // over a graph the landing is the New map dialog: say so to screen readers, focus into it, and back to New graph on close
  const dialog = view && open, card = els.empty.querySelector('.landing'), wasDialog = card.hasAttribute('role');
  for (const [k, v] of Object.entries({ role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'new-map-title' }))
    dialog ? card.setAttribute(k, v) : card.removeAttribute(k);
  if (dialog) els.files.focus(); else if (wasDialog) els.newGraph.focus();
}

async function readFiles(fileList) {
  cancelLookup(); // it's for the file this one replaces
  setReady(false); status('');
  records = [];
  for (const f of fileList) {
    try {
      const texts = f.name.endsWith('.zip') ? (await unzip(await f.arrayBuffer(), name => HISTORY.test(name))).map(x => x.text)
        : f.name.endsWith('.json') ? [await f.text()] : [];
      for (const text of texts) {
        const data = JSON.parse(text);
        if (Array.isArray(data)) records.push(...data);
      }
    } catch (err) { status(`Couldn't read ${f.name}: ${err.message}`, 'error'); }
  }
  // which of the two exports this is: the extended one has a `ts` on every play
  const kind = records.some(r => r.ts) ? 'Extended streaming history' : 'Account data (past year)';
  const years = [...new Set(records.map(r => (r.ts ?? r.endTime ?? '').slice(0, 4)))].filter(Boolean).sort();
  els.fileNote.textContent = records.length
    ? `${kind}: ${records.length.toLocaleString()} plays${years.length ? `, ${years[0]}${years.length > 1 ? `–${years.at(-1)}` : ''}` : ''}`
    : '';
  els.fileName.textContent = fileList.length > 1 ? `${fileList.length} files` : fileList[0]?.name ?? '';
  if (records.length) { setReady(true); els.build.focus(); }
  else if (!els.status.textContent) status('No listening history found in that', 'error');
}
// a file is in: it shows below the buttons, with Build as its submit button
const setReady = on => els.empty.classList.toggle('ready', on);

els.files.addEventListener('change', () => {
  const files = [...els.files.files];
  els.files.value = ''; // so choosing the same file again counts as a change
  readFiles(files);
});
els.removeFile.addEventListener('click', () => { records = []; setReady(false); els.files.focus(); });
els.cancel.addEventListener('click', () => { cancelLookup(); els.build.focus(); });
// a file dragged over the landing makes the whole page the drop target (.dragging shows .ldropzone).
// dragenter/dragleave fire for every child crossed, so count them to know when the file has really left
let dragDepth = 0;
const hasFiles = e => e.dataTransfer?.types.includes('Files');
els.empty.addEventListener('dragenter', e => { if (hasFiles(e)) { dragDepth++; els.empty.classList.add('dragging'); } });
els.empty.addEventListener('dragleave', e => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; els.empty.classList.remove('dragging'); } });
// a file dragged onto the map opens the New map dialog, ready to drop
addEventListener('dragenter', e => {
  if (hasFiles(e) && els.empty.hidden && view && !document.getElementById('journey')) { setLanding(true); els.empty.classList.add('dragging'); }
});
els.empty.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
els.empty.addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; els.empty.classList.remove('dragging'); if (hasFiles(e)) readFiles(e.dataTransfer.files); });

// mode: { demo } for the demo, { shared } for someone's share link, { live } for a map whose links are still coming in.
// Returns a function that puts the number of links shown in the options card
function show(graph, label, note = '', mode = {}) {
  if (!mode.live) { current?.client.stop(); current = null; }
  const layout = layoutGraph(graph);
  if (!mode.shared) history.replaceState(null, '', '/' + location.search); // a map of your own: the share link is done with
  view?.destroy();
  progress();
  setReady(false); // the New map dialog starts over
  setLanding(false);
  document.body.classList.add('has-graph');
  // on the demo or someone else's map the New graph button says so in words: it's the way to your own
  const guest = !!(mode.shared || mode.demo);
  document.body.classList.toggle('guest', guest);
  els.newGraph.setAttribute('aria-label', guest ? 'Make your own' : 'New graph');
  els.source.textContent = label;
  view = renderGraph(els.svg, els.tip, graph, layout);
  els.playJourney.hidden = false;
  unlockJourney(!mode.live);
  els.playJourney.onclick = () => openJourney(graph, +els.slider.value, view, mode.shared
    ? { shared: true, by: graph.by, make: () => setLanding(true) }
    : { share: (by, picks) => packShare(graph, +els.slider.value, by, picks) });
  const count = c => { els.ecount.textContent = `Showing ${c} of ${graph.edges.length}`; }; // "links" is in the heading
  view.setHideRedundant(!els.showRedundant.checked);
  count(view.setThreshold(+els.slider.value));
  els.slider.oninput = () => { slid(); count(view.setThreshold(+els.slider.value)); };
  els.showRedundant.onchange = () => count(view.setHideRedundant(!els.showRedundant.checked));
  view.setHideUnlinked(!els.showUnlinked.checked);
  els.showUnlinked.onchange = () => view.setHideUnlinked(!els.showUnlinked.checked);
  view.setShowFrames(els.showFrames.checked);
  els.showFrames.onchange = () => view.setShowFrames(els.showFrames.checked);
  if (!mode.live) done(graph, label, note);
  return count;
}
const done = (graph, label, note) => status(`${label}: ${graph.nodes.length} artists, ${graph.edges.length} candidate links${note}`, 'ok');
// the Journey (and the share link at its end) needs every link
function unlockJourney(on) {
  const label = on ? 'Play your journey' : 'Your journey can play once all the links are in';
  els.playJourney.disabled = !on; els.playJourney.setAttribute('aria-label', label); els.playJourney.dataset.tip = label;
}

// the slider's value and its fill (--p, for the CSS)
const slid = () => {
  els.tval.textContent = (+els.slider.value).toFixed(2);
  els.slider.parentElement.style.setProperty('--p', (els.slider.value - els.slider.min) / (els.slider.max - els.slider.min));
};
// the options card folds into its button, which stays in the corner; open at first, folded on phones (it'd cover the graph)
const setOpts = open => {
  const label = open ? 'Hide options' : 'Show options';
  els.opts.classList.toggle('folded', !open);
  els.optsBtn.setAttribute('aria-expanded', open); els.optsBtn.setAttribute('aria-label', label); els.optsBtn.dataset.tip = label;
};
els.optsBtn.addEventListener('click', () => setOpts(els.opts.classList.contains('folded')));
setOpts(!matchMedia('(max-width:640px)').matches);
// a click hides that control's tooltip until the pointer comes back
addEventListener('click', ev => {
  const t = ev.target.closest?.('[data-tip]'); if (!t) return;
  t.classList.add('tip-off'); t.addEventListener('pointerleave', () => t.classList.remove('tip-off'), { once: true });
});
els.newGraph.addEventListener('click', () => setLanding(true));
els.closeLanding.addEventListener('click', () => setLanding(false));
// the landing's light leans towards the cursor, 45% of the way (style.css has room for 50%); touch leaves it centred
const lean = (x, y) => { els.empty.style.setProperty('--lx', x + 'px'); els.empty.style.setProperty('--ly', y + 'px'); };
els.empty.addEventListener('pointermove', ev => { if (ev.pointerType !== 'touch') lean((ev.clientX - innerWidth / 2) * .45, (ev.clientY - innerHeight / 2) * .45); });
els.empty.addEventListener('pointerleave', () => lean(0, 0));
els.empty.addEventListener('click', ev => { if (ev.target === els.empty && view) setLanding(false); }); // the dialog's backdrop
addEventListener('keydown', ev => { if (ev.key === 'Escape' && !els.empty.hidden && view && !document.getElementById('journey')) setLanding(false); });

// The map shows as soon as names, genres and listener counts are in. Its links then fill in by first listen, about one
// artist a second, with covers alongside; when the last is in, the artists settle into their final places, once
els.build.addEventListener('click', async () => {
  const label = 'Your Spotify history';
  let build, graph, count, timer;
  const on = () => build === current; // false once another map has taken over
  const fill = () => { if (on()) { const added = addLinks(graph); if (added.length) count(view.linksAdded(added)); view.paint(); } };
  const settle = async () => {
    clearInterval(timer); fill();
    await view.settle(() => layoutGraph(graph));
    if (on()) unlockJourney(true);
  };
  try {
    const plays = parsePlays(records);
    if (!plays.length) throw new Error('No music plays of 30 s or longer found in those files');
    const artists = selectArtists(buildArtists(plays));
    // fanart.tv portraits: a key from .env.local in dev, else the Cloudflare proxy in production builds
    const client = new MetaBrainz({ fanartKey: import.meta.env.VITE_FANART_KEY, fanartProxy: import.meta.env.PROD ? '/api/fanart/' : '', saved: '/similar.json' });
    current?.client.stop();
    build = current = { client };
    status('');
    progress(0, artists.length);
    els.cancel.focus(); // the button that had the focus is gone
    // covers come from another service, so they load meanwhile: every artist's top card first. Their progress shows
    // only if they finish last
    let looking = true;
    const byTime = [...artists].sort((a, b) => a.first - b.first);
    const covers = fetchCovers([...byTime.map(a => stackAlbums(a)[0]), ...byTime.flatMap(stackAlbums)].filter(Boolean), (i, n) => {
      if (on() && !looking) graph ? status(`Fetching album covers ${i}/${n}`, 'busy') : progress(i, n, 'Fetching album covers');
      return on();
    });
    const enrich = await enrichArtists(client, artists, {
      onMatch: (i, n) => { if (on() && !graph) progress(i, n); },
      onReady: early => {
        if (!on()) return;
        graph = Object.assign(buildGraph(artists, early), { live: true });
        count = show(graph, label, '', { live: true });
        timer = setInterval(fill, 1000);
      },
      onSimilar: (i, n, slow) => {
        const left = Math.ceil(slow * secondsPerArtist / 60);
        if (on() && graph) status(`Adding links ${i}/${n}${slow ? ` · up to ${left} min left` : ''}`, 'busy');
      },
    });
    if (!on()) return;
    looking = false;
    const note = (enrich.unmatched ? ` · ${enrich.unmatched} not found on MusicBrainz` : '')
      + (enrich.failed ? ` · ${enrich.failed} couldn't be looked up (MusicBrainz busy?), try again later` : '')
      + (enrich.uncounted ? ` · no listener counts for ${enrich.uncounted} (ListenBrainz busy?), so no rarity frames for them; try again later` : '');
    const retry = !!(enrich.failed || enrich.uncounted); // something to gain from building again, so keep the file at hand
    if (!graph) { // everything was cached: straight to the finished map
      await covers;
      if (on()) { show(buildGraph(artists, enrich), label, note); setReady(retry); }
      return;
    }
    await settle();
    timer = setInterval(fill, 1000);
    await covers;
    if (!on()) return;
    for (const n of graph.nodes) n.image = n.e.image;
    graph.live = false; fill();
    done(graph, label, note); setReady(retry);
  } catch (err) {
    if (build && !on()) return;
    if (graph) { // the connection went partway: keep the map, with the links that made it
      graph.live = false;
      await settle();
      if (on()) setReady(true), status(`${err.message}. Some links are missing: build your map again to add them`, 'error');
    } else status(err.message || String(err), 'error');
  } finally { clearInterval(timer); if (on()) { current = null; progress(); } }
});

els.demo.addEventListener('click', () => {
  const { records: demo, enrich } = demoData();
  const artists = selectArtists(buildArtists(parsePlays(demo)));
  addDemoCovers(artists);
  show(buildGraph(artists, enrich), 'Demo', '', { demo: true });
});
// where the map is clear of the controls: below the brand and left of the map stack, and beside or below the options card if it's open
const freeAreas = () => {
  const box = s => document.querySelector(s).getBoundingClientRect(), opts = box('#opts');
  const top = box('.topleft').bottom, right = box('#chrome .stack').left, bottom = innerHeight - 40;
  return opts.width ? [[0, top, opts.left, bottom], [0, opts.bottom, right, bottom]] : [[0, top, right, bottom]];
};
els.fit.addEventListener('click', () => view?.fit(freeAreas()));
els.home.addEventListener('click', () => view?.home());
els.zoomIn.addEventListener('click', () => view?.zoomBy(1.5));
els.zoomOut.addEventListener('click', () => view?.zoomBy(1 / 1.5));
slid();
if (!location.hash.startsWith('#j1.') && !location.pathname.startsWith('/s/')) setLanding(true); // a share link opens straight onto its map

// a share link (/s/<id>, or #j1.… with the journey in the link itself): someone's journey. It opens on a title card over their map; Play runs
// the Journey, which ends on the map; "Make your own" opens the landing
async function openShared() {
  let g;
  try { g = await unpackShare(await loadShare(location)); } catch (err) { setLanding(true); status(err.message, 'error'); return; }
  if (!g) return;
  els.slider.value = g.threshold; slid();
  show(g, g.by ? `${g.by}'s journey` : 'Shared journey', '', { shared: true });
  const years = [g.nodes[0], g.nodes.at(-1)].map(n => new Date(n.first).getUTCFullYear());
  const intro = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'shared-intro' }));
  intro.innerHTML = `<div class="sintro" role="dialog" aria-modal="true" aria-labelledby="sintro-title">
    <svg class="slogo" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-logo"/></svg>
    <div class="jkick">${g.by ? `${esc(g.by)}'s` : 'A'} music journey</div>
    <h1 id="sintro-title">${g.nodes.length} artists, ${years[0]}${years[1] > years[0] ? `–${years[1]}` : ''}</h1>
    <div class="jacts"><button class="primary splay"><svg class="ic" viewBox="0 0 24 24"><use href="#i-play"/></svg>Play the journey</button>
      <button class="smap"><svg class="ic" viewBox="0 0 24 24"><use href="#i-map"/></svg>Explore the map</button></div>
    <button class="link smake">Make your own</button></div>`;
  $('chrome').inert = true;
  const close = () => { intro.remove(); $('chrome').inert = false; };
  intro.querySelector('.splay').onclick = () => { close(); els.playJourney.click(); };
  intro.querySelector('.smap').onclick = close;
  intro.querySelector('.smake').onclick = () => { close(); setLanding(true); };
  intro.querySelector('.splay').focus();
}
openShared();
