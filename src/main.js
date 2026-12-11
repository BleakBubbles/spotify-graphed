import { parsePlays, buildArtists, selectArtists, HISTORY } from './parse.js';
import { MetaBrainz, enrichArtists, secondsPerArtist } from './metabrainz.js';
import { buildGraph } from './graph.js';
import { layoutGraph } from './layout.js';
import { renderGraph, stackAlbums } from './render.js';
import { demoData, addDemoCovers } from './demo.js';
import { fetchCovers } from './covers.js';
import { unzip } from './unzip.js';
import { openJourney } from './journey.js';

const $ = id => document.getElementById(id);
const els = {
  files: $('files'), drop: $('drop'), fileNote: $('file-note'), topN: $('top-n'),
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
for (const ev of ['dragover', 'dragenter']) els.drop.addEventListener(ev, e => { e.preventDefault(); els.drop.classList.add('over'); });
for (const ev of ['dragleave', 'drop']) els.drop.addEventListener(ev, () => els.drop.classList.remove('over'));
els.drop.addEventListener('drop', e => { e.preventDefault(); readFiles(e.dataTransfer.files); });

function show(artists, enrich, label, note = '') {
  const graph = buildGraph(artists, enrich);
  const layout = layoutGraph(graph);
  view?.destroy();
  setLanding(false);
  document.body.classList.add('has-graph');
  els.source.textContent = label;
  view = renderGraph(els.svg, els.tip, graph, layout);
  els.playJourney.hidden = false;
  els.playJourney.onclick = () => openJourney(graph, +els.slider.value, view);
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
      + (enrich.failed ? ` · ${enrich.failed} couldn't be looked up (MusicBrainz busy?), try again later` : '');
    show(artists, enrich, 'Your history', note);
  } catch (err) {
    status(err.message || String(err), 'error');
  } finally { updateBuildState(); }
});

els.demo.addEventListener('click', () => {
  const { records: demo, enrich } = demoData();
  const artists = selectArtists(buildArtists(parsePlays(demo)));
  addDemoCovers(artists);
  show(artists, enrich, 'Demo listener (made-up artists)');
});
els.fit.addEventListener('click', () => view?.fit());
els.home.addEventListener('click', () => view?.home());
els.zoomIn.addEventListener('click', () => view?.zoomBy(1.5));
els.zoomOut.addEventListener('click', () => view?.zoomBy(1 / 1.5));
slid();
setLanding(true);
updateBuildState();
