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
  ecount: $('edge-count'), hideUnlinked: $('hide-unlinked'), hideRedundant: $('hide-redundant'), showFrames: $('show-frames'), svg: $('graph'), tip: $('tip'), empty: $('empty'), fit: $('fit'), home: $('home'), playJourney: $('play-journey'),
};

let records = [];
let view = null;


const status = (msg, kind = '') => { els.status.textContent = msg; els.status.dataset.kind = kind; };

async function readFiles(fileList) {
  records = [];
  let n = 0;
  for (const f of fileList) {
    try {
      const texts = f.name.endsWith('.zip') ? (await unzip(await f.arrayBuffer(), name => HISTORY.test(name))).map(x => x.text)
        : f.name.endsWith('.json') ? [await f.text()] : [];
      for (const text of texts) {
        const data = JSON.parse(text);
        if (Array.isArray(data)) { records.push(...data); n++; }
      }
    } catch (err) { status(`Couldn't read ${f.name}: ${err.message}`, 'error'); }
  }
  els.fileNote.textContent = n
    ? `${n} history file${n > 1 ? 's' : ''}, ${records.length.toLocaleString()} rows`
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
  els.empty.hidden = true;
  view = renderGraph(els.svg, els.tip, graph, layout);
  els.playJourney.hidden = false;
  els.playJourney.onclick = () => openJourney(graph, +els.slider.value, view);
  const count = c => { els.ecount.textContent = `${c} of ${graph.edges.length} links`; };
  view.setHideRedundant(els.hideRedundant.checked);
  count(view.setThreshold(+els.slider.value));
  els.slider.oninput = () => {
    els.tval.textContent = (+els.slider.value).toFixed(2);
    count(view.setThreshold(+els.slider.value));
  };
  els.hideRedundant.onchange = () => count(view.setHideRedundant(els.hideRedundant.checked));
  view.setHideUnlinked(els.hideUnlinked.checked);
  els.hideUnlinked.onchange = () => view.setHideUnlinked(els.hideUnlinked.checked);
  view.setShowFrames(els.showFrames.checked);
  els.showFrames.onchange = () => view.setShowFrames(els.showFrames.checked);
  status(`${label}: ${graph.nodes.length} artists, ${graph.edges.length} candidate links${note}`, 'ok');
}

// phones: Options opens the header's controls as a sheet; building or loading the demo closes it
const header = document.querySelector('header'), optionsBtn = $('options');
const setOptions = open => { header.classList.toggle('open', open); optionsBtn.setAttribute('aria-expanded', open); };
optionsBtn.addEventListener('click', () => setOptions(!header.classList.contains('open')));
for (const b of [els.build, els.demo]) b.addEventListener('click', () => setOptions(false));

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
els.tval.textContent = (+els.slider.value).toFixed(2);
updateBuildState();
