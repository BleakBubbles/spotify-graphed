// npm run similar: collects public/similar.json, the similar-artists lists of popular artists, which the app uses
// instead of asking ListenBrainz for them one a second. Run it every few months; it takes about 40 minutes.
// ListenBrainz's charts stop at 1,000 artists and have a bot check, so popular artists are found by following the
// lists themselves: next is always the artist with the highest scores, added up, in the lists so far.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { MetaBrainz } from '../src/metabrainz.js';

const COUNT = 1500, START = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'; // Radiohead
const FILE = new URL('../public/similar.json', import.meta.url), sleep = ms => new Promise(r => setTimeout(r, ms));
const weight = new Map([[START, 1]]), names = new Map(); // every artist seen and not fetched yet; names only for the log

const { fetch: send } = globalThis;
let answered;
globalThis.fetch = async (url, init) => { // says who we are, as MetaBrainz asks, and adds up the raw scores, which follow popularity
  answered = false;
  const res = await send(url, { ...init, headers: { 'User-Agent': 'Discograph/1.0 ( https://discograph.app )' } });
  if (res.ok) for (const a of await res.clone().json()) { names.set(a.artist_mbid, a.name); if (!done.has(a.artist_mbid)) weight.set(a.artist_mbid, (weight.get(a.artist_mbid) ?? 0) + a.score); }
  answered = res.ok; // and it was JSON
  return res;
};

const client = new MetaBrainz(), got = [], done = new Set();
client.lb.gap = 1500; // gentler than the one a second they allow: this runs for a while
while (got.length < COUNT && weight.size) {
  const mbid = [...weight].reduce((a, b) => b[1] > a[1] ? b : a)[0];
  let list = [], tries = 0;
  do { // their server is down now and then: wait it out, for up to an hour
    if (tries) { console.log('no answer, waiting a minute'); await sleep(60_000); }
    list = await client.similar(mbid).catch(() => []);
  } while (!answered && ++tries < 60);
  if (!answered) break;
  done.add(mbid); weight.delete(mbid);
  if (list.length) got.push([mbid, list]);
  console.log(`${got.length}/${COUNT} ${names.get(mbid)}`);
}
const had = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')).lists.length : 0;
if (got.length < had * 0.9) throw new Error(`ListenBrainz stopped answering after ${got.length} lists; the ${had} already saved are kept`);

// ids: the artists with a list, in the order of `lists`, then everyone else in them.
// Each list is flat: position in ids, score in thousandths, ...
const at = new Map(got.map(([mbid], i) => [mbid, i]));
const pos = id => at.get(id) ?? (at.set(id, at.size), at.size - 1);
const lists = got.map(([, list]) => list.flatMap(([id, score]) => [pos(id), Math.round(score * 1000)]));
writeFileSync(FILE, JSON.stringify({ taken: new Date().toISOString().slice(0, 10), ids: [...at.keys()], lists }));
console.log(`${got.length} lists saved, ${at.size} artists in them`);
