# Discograph: details

Deploying, how it works and what's missing. To run it, see [README.md](README.md).

## Deploying (Cloudflare Workers)

The site is a Cloudflare Worker, set up in `wrangler.toml`: it serves the built `dist` folder, and `worker/index.js` answers the rest (short share links, and a proxy that calls fanart.tv with a key kept on Cloudflare). Every push to `main` builds (`npm run build`) and deploys (`npx wrangler deploy`) it.

- `name` in `wrangler.toml` must match the Worker's name in the Cloudflare dashboard.
- **Shared journeys** are kept in a KV namespace (binding `SHARES`), each for a year. The first deploy creates it. The free plan allows 1,000 new links a day; past that, Share gives the long link instead.
- **Optional, for fanart.tv portraits:** in the Worker's **Settings → Variables and Secrets**, add the secret `FANART_KEY` (a project key for a public site). Don't use a `VITE_` variable: those are built into the public JavaScript. Without it the site works with Wikidata portraits only.

To run it all locally, with made-up storage: `npm run build`, then `npx wrangler dev`. Keys go in a `.dev.vars` file (`FANART_KEY=...`). Under `npm run dev` there's no server part, so Share gives the long link.

## How it works

| File | Job |
|---|---|
| `src/unzip.js` | Reads the export's zip with the browser's built-in `DecompressionStream` (no library) |
| `src/parse.js` | Reads both export formats, drops plays under 30 s (skips), builds per-artist stats: first listen, first song, all play times, per-song and per-album stats |
| `src/covers.js` | Album covers via Spotify oEmbed (no key), cached |
| `src/metabrainz.js` | Data source (no key needed): MusicBrainz search for MBID and genre tags, ListenBrainz Labs similar artists, ListenBrainz popularity for listener counts, Wikidata for artist portraits (Wikimedia Commons photos), then fanart.tv for the rest if you set a key. Rate-limited and cached |
| `public/similar.json` | ListenBrainz's similar-artists lists for about 1,500 popular artists, so only the others are asked for one a second. `npm run similar` (`scripts/similar.mjs`) collects them again; do that every few months |
| `src/lastfm.js` | Drop-in alternative source, not used. Needs a key from a Last.fm Pro account since Dec 1, 2026. Swap the import in `main.js` to use it |
| `src/names.js` | Name normalization and junk-tag list |
| `src/graph.js` | Builds links and their weights. All tunables are in `PARAMS` |
| `src/layout.js` | One-time layout: x = first listen, y = force simulation (genre lanes and strong same-genre links). Tunables in `LAYOUT` |
| `src/render.js` | SVG drawing: endless grid, portraits, orthogonal links, zoom, slider, hover, song flyout. Tunables in `STYLE` |
| `src/demo.js` | The demo: a made-up listener of real artists |
| `src/demo-data.js` | Its snapshot of real songs, covers, tags, listener counts and similarity |
| `src/journey.js` | The Journey: a full-screen tour of your discovery on the graph itself. Tunables in `JOURNEY` |
| `src/share.js` | Share links: the Journey's map packed into text, saved under a short link (`/s/…`) or, if that fails, put in the link itself (`#j1.…`); unpacking checks every field |
| `worker/index.js` | The server part: stores and returns shared journeys, and runs the fanart.tv proxy |

### Link weight (confidence)

For every pair where A was first heard before B:

```
similarity = 0.75 × similar-artist score + 0.25 × tag overlap (Jaccard of top 5 tags)
groundwork = 1 − e^(−playsOfABeforeB / 20)
recency    = e^(−daysSinceLastAPlayBeforeB / 180)
weight     = similarity^0.7 × √groundwork × √recency
```

The similar-artist score is ListenBrainz's session-based score, scaled so each artist's most similar artist = 1. The higher of the two directions is used. Links only point forward in time, so the graph is acyclic by construction. All the terms for a link show when you click it.

### Display rules

- **Controls:** floating over the graph like a map's. Top right, the options card (foldable): the **Link confidence** slider and the **Show** tiles below; bottom right, play your journey, zoom, back to start and zoom to fit. Icons say their names on hover. **New graph** (top left) reopens the start page.
- **Slider:** hides links below the confidence threshold. It never moves artists. Turning off **All artists** also hides artists left with no link at that threshold.
- **Redundant links** are hidden unless **All links** is on: a link A→C is hidden when another path from A to C, made of visible links at least as confident, is drawn anyway (a transitive reduction by confidence, `redundantLinks()` in `graph.js`). The artist's details list hidden ones as "Also built on".
- **Artists:** stacks of cover cards (from Spotify's embed service, no key). The top card is the album of the first song you heard by them; behind it sit their top songs, which fan up when you hover. Without covers, an artist photo (Wikidata, fanart.tv) or initials stand in. The view opens close up at your first artist; **Zoom to fit** zooms out to the whole graph.
- **Rarity:** a frame on the artist card shows how niche they are, from ListenBrainz listener counts: none (common), silver (uncommon, under 50k), blue with a bevel and an engraved groove (rare, under 10k), violet with a groove and an outward crest mid-edge (epic, under 2k), gold with two grooves, taller crests plus four corner crests, shine and glow (legendary, under 300). Links start and end at the crest tips. The **Frames** tile turns frames off. Framed cards have a pane of glass over the art (faint on uncommon, clearer on rarer tiers) and the art sits recessed under the frame. Frames and panes catch a light hanging close over the centre of the screen, so their sheen sweeps across as you pan and zoom (stronger on rarer tiers), and epic and legendary frames glint at rest.
- **Links:** one neutral grey, routed at right angles with rounded corners, with a small dot where they leave the earlier artist and a plain arrowhead where they enter the later one, so a link that starts at an artist reads apart from one passing behind it. Thickness and opacity are set from the absolute weight on a gentle curve (`w^0.6`), with an opacity floor of 0.15 and a minimum width of 1.5 px.
- **Genre lanes:** one per top genre, ordered top to bottom by when you first heard that genre. Smaller genres share "other", and artists with no tags go in "untagged" at the bottom.
- **Layout:** only high-confidence links (≥ 0.35, top 3 incoming per artist, same lane) act as springs. Cross-genre links are drawn but don't pull artists out of their lanes.
- **Hover an artist:** its stack lifts and fans out. **Hover a link:** it brightens. Hover only shows what can be clicked.
- **Click a link:** it and its two artists stay lit, everything else dims, and a card beside it shows how confident the link is and why. One thing is open at a time: clicking one of its artists opens that artist instead.
- **Play your journey:** a full-screen tour of the graph in steps. It stops at about 15 highlights (your first artist, the rarest, the most played, the first in each big genre, and one in every year), saying why it was picked when it's one on its own, and sums up the others in between, a group at a time (how many, and their covers by genre) while the camera visits the two spots with the most of them; **Highlights / Full** switches to every artist. The start screen says how long each takes and can play a single year's discoveries; sharing then holds only that year and the earlier artists that led to it. A share link marks which artists are highlights, without play counts. The graph goes dark; the camera moves to each step's new artists, always at the same zoom and up or down no more than it must, their two strongest links draw on, artists light up and their rarity frames are revealed (grander the rarer), the current genres' labels grow, and the lit trail builds up until it ends on the whole map with a summary. It follows your options: the slider and **All links** decide the links, **All artists** off skips the hidden ones, and **Frames** off drops the frame reveals. Paused, once a step's animations are done, and on the end screen, you can pan and zoom around what's been revealed so far. Click or drag the progress bar to jump to any step, or to the end. The speed button plays it at 1×, 1.5× or 2×, and your choice is remembered. In the list of transitions, each new artist above common has its rarity as a badge beside its name (not with Frames off).
- **On a phone:** the options card starts folded (the button top right opens it under the name); tap an artist to open it, pinch to zoom.
- **Click an artist:** its links go to full opacity, everything else dims, its details appear in a card on the other side of it from its songs, and the cards behind it fly out of the stack, in a straight column up or down (whichever side has more room), in the order you first heard them: up to 5, or 4 plus "+N more". The view doesn't move; pan to see cards past the edge. The details card belongs to the graph: it pans and zooms with it and stays with the artist when you pan away. The artist and its links stay as they are; everything else dims, as on hover. The artist card itself is the song you found them through; hover a song to see its real date on the time axis. Click outside, click the artist again or press Esc to close.

## Not done yet

- Song-level similarity in the weight. Right now similarity is artist-level plus genre tags.
- ListenBrainz's similarity data is still partial and likely thinnest for niche artists. If coverage of your history is poor, Last.fm (paid) is the fallback.
- A better "gateway song". For now it's the first song played for at least 30 s.
- A separate style for cross-genre bridges. The similarity parts are already stored on each link (`artistMatch`, `tagOverlap`).
- On a first build the map shows once names, genres and listener counts are in. Links then fill in by first listen, about one artist a second, and artists settle into their final places once at the end.
- Spotify names are matched to MusicBrainz by search (score ≥ 90, exact normalized name preferred). Unmatched artists still appear, but get no tags or links. The status line says how many.
- Not yet run on a real Spotify export. It was tested with the demo, with mocked responses, and against the live MusicBrainz and ListenBrainz APIs with a made-up history of 28 real artists.
