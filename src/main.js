import { parsePlays, buildArtists, selectArtists, HISTORY } from './parse.js';
import { MetaBrainz, enrichArtists, secondsPerArtist } from './metabrainz.js';
import { buildGraph } from './graph.js';
import { layoutGraph } from './layout.js';
import { renderGraph, stackAlbums, esc } from './render.js';
import { demoData, addDemoCovers } from './demo.js';
import { fetchCovers } from './covers.js';
import { unzip } from './unzip.js';
import { openJourney } from './journey.js';
import { packShare, unpackShare } from './share.js';

const $ = id => document.getElementById(id);
const els = {
  files: $('files'), fileNote: $('file-note'), topN: $('top-n'),
  build: $('build'), demo: $('demo'), status: $('status'), slider: $('threshold'), tval: $('threshold-val'),
  ecount: $('edge-count'), showUnlinked: $('show-unlinked'), showRedundant: $('show-redundant'), showFrames: $('show-frames'), svg: $('graph'), tip: $('tip'), empty: $('empty'), fit: $('fit'), home: $('home'), playJourney: $('play-journey'),
  zoomIn: $('zoom-in'), zoomOut: $('zoom-out'), source: $('source'), newGraph: $('new-graph'), closeLanding: $('close-landing'), opts: $('opts'), optsBtn: $('opts-btn'), toast: $('toast-slot'),
};

let records = [];
let view = null;


const status = (msg, kind = '') => {
  els.status.textContent = msg; els.status.dataset.kind = kind;
  els.status.style.animation = 'none'; void els.status.offsetWidth; els.status.style.animation = ''; // replay the toast's fade
};
// the landing: open first, and again from "New graph"; the status line goes with it (build progress), else it's a toast
function setLanding(open) {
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
    : 'No listening history found in that';
  updateBuildState();
}
const updateBuildState = () => { els.build.disabled = !records.length; };

els.files.addEventListener('change', () => readFiles(els.files.files));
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

// mode: { demo } for the demo, { shared } for someone's share link
function show(graph, label, note = '', mode = {}) {
  const layout = layoutGraph(graph);
  if (!mode.shared && location.hash) history.replaceState(null, '', location.pathname + location.search); // a map of your own: the share link is done with
  view?.destroy();
  setLanding(false);
  document.body.classList.add('has-graph');
  // on the demo or someone else's map the New graph button says so in words: it's the way to your own
  const guest = !!(mode.shared || mode.demo);
  document.body.classList.toggle('guest', guest);
  els.newGraph.setAttribute('aria-label', guest ? 'Make your own' : 'New graph');
  els.source.textContent = label;
  view = renderGraph(els.svg, els.tip, graph, layout);
  els.playJourney.hidden = false;
  els.playJourney.onclick = () => openJourney(graph, +els.slider.value, view, mode.shared
    ? { shared: true, by: graph.by, make: () => setLanding(true) }
    : { share: by => packShare(graph, +els.slider.value, by) });
  const count = c => { els.ecount.textContent = `Showing ${c} of ${graph.edges.length}`; }; // "links" is in the heading
  view.setHideRedundant(!els.showRedundant.checked);
  count(view.setThreshold(+els.slider.value));
  els.slider.oninput = () => { slid(); count(view.setThreshold(+els.slider.value)); };
  els.showRedundant.onchange = () => count(view.setHideRedundant(!els.showRedundant.checked));
  view.setHideUnlinked(!els.showUnlinked.checked);
  els.showUnlinked.onchange = () => view.setHideUnlinked(!els.showUnlinked.checked);
  view.setShowFrames(els.showFrames.checked);
  els.showFrames.onchange = () => view.setShowFrames(els.showFrames.checked);
  status(`${label}: ${graph.nodes.length} artists, ${graph.edges.length} candidate links${note}`, 'ok');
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
els.empty.addEventListener('click', ev => { if (ev.target === els.empty && view) setLanding(false); }); // the dialog's backdrop
addEventListener('keydown', ev => { if (ev.key === 'Escape' && !els.empty.hidden && view && !document.getElementById('journey')) setLanding(false); });

els.build.addEventListener('click', async () => {
  els.build.disabled = true;
  try {
    const plays = parsePlays(records);
    if (!plays.length) throw new Error('No music plays of 30 s or longer found in those files');
    const artists = selectArtists(buildArtists(plays), { topN: +els.topN.value });
    // fanart.tv portraits: a key from .env.local in dev, else the Cloudflare proxy in production builds
    const client = new MetaBrainz({ fanartKey: import.meta.env.VITE_FANART_KEY, fanartProxy: import.meta.env.PROD ? '/api/fanart/' : '' });
    const enrich = await enrichArtists(client, artists, (i, n, name) => {
      const left = Math.ceil(((n - i) * secondsPerArtist) / 60);
      status(`Looking up artists ${i}/${n} — ${name}${n - i ? ` (up to ~${left} min left; cached after the first run)` : ''}`);
    });
    await fetchCovers(artists.flatMap(stackAlbums).filter(Boolean), (i, n) => status(`Fetching album covers ${i}/${n} (cached after the first run)`));
    const note = (enrich.unmatched ? ` · ${enrich.unmatched} not found on MusicBrainz` : '')
      + (enrich.failed ? ` · ${enrich.failed} couldn't be looked up (MusicBrainz busy?), try again later` : '')
      + (enrich.uncounted ? ` · no listener counts for ${enrich.uncounted} (ListenBrainz busy?), so no rarity frames for them; try again later` : '');
    show(buildGraph(artists, enrich), 'Your Spotify history', note);
  } catch (err) {
    status(err.message || String(err), 'error');
  } finally { updateBuildState(); }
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
if (!location.hash.startsWith('#j1.')) setLanding(true); // a share link opens straight onto its map
updateBuildState();

// a share link (#j1.…): someone's journey, packed into the link. It opens on a title card over their map; Play runs
// the Journey, which ends on the map; "Make your own" opens the landing
async function openShared() {
  let g;
  try { g = await unpackShare(location.hash); } catch (err) { setLanding(true); status(err.message, 'error'); return; }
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
