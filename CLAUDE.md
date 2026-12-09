# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# Spotify Graphed: project handoff

## Commands

- `npm install` once, then `npm run dev`: Vite dev server on :5173 with hot reload.
- Optional: copy `.env.example` to `.env.local` and set `VITE_FANART_KEY` (free personal fanart.tv key) for more portraits. Restart the dev server after changing it.
- `npm run build` → `dist/`; `npm run preview` serves the build on :5173.
- `npm run check`: Node sanity checks: `test/pipeline.mjs` (demo through parse → graph → layout, prints stats, asserts edge routing) and `test/portraits.mjs` (portrait lookup and the fanart.tv proxy, `fetch` stubbed).
- `python test/e2e_mocked.py`: Playwright run of the real UI with mocked APIs. Runs `vite build`, then serves `dist/` with `vite preview` on port **8766** (must be free). Expect `Your history: 4 artists, 2 candidate links · 1 not found on MusicBrainz` and no extra lookups on rebuild. Needs `npm install` plus `pip install playwright && playwright install chromium`. Fixture: `test/fixtures/Streaming_History_Audio_2020.json`.

There is no linter and no way to run a single test: those two scripts are the whole test suite.

## What this is

A web app that maps a listener's **music discovery journey** as a time-ordered graph with no cycles (a DAG). Each artist appears at the moment they were first heard. Links point from earlier artists to later ones that built on them, so you can see that your introduction to a genre was one artist or song, and how you moved on to nicher artists in that genre.

The premise: even when a popular artist didn't directly lead to a niche one, you probably wouldn't have found the niche one without knowing the popular one first. Links capture that dependency, so they mean "built on" rather than "directly led to". Weights are a **confidence** in that link, not a precise measurement.

The name, **Spotify Graphed**, is a play on Spotify Wrapped, and the visual design will probably take inspiration from Spotify and Spotify Wrapped. It's an independent project, not a Spotify product.

The owner (Max) designed this. Design decisions below are settled unless he reopens them.

## Status (as of 2026-12-08)

Working prototype. Vanilla JS ES modules built with Vite; D3 v7 comes from npm.

- ✅ Demo mode (synthetic listener, fictional artists) works end to end.
- ✅ Real-data flow tested against **mocked** MusicBrainz/ListenBrainz responses (`test/e2e_mocked.py`).
- ⚠️ **Never run against the live MusicBrainz or ListenBrainz APIs, or against a real Spotify export.** Do that first (see Next steps).

## Why the data comes from where it does

- **Listening history: the Spotify data export, not the Spotify Web API.** In Nov 2024 Spotify removed audio features, recommendations and related artists for new apps. In Feb 2026 Development Mode was limited to 5 users and requires the owner to have Premium, and extended quota requires about 250k monthly active users. The export (Privacy settings → Extended streaming history) has every play with a timestamp and `ms_played`, and needs no API at all.
- **Similarity and genres: MusicBrainz + ListenBrainz (free, no key).** Last.fm was the first choice, but as of **Dec 1, 2026 Last.fm API keys need a Last.fm Pro account**. Max chose to try the free route first. `src/lastfm.js` is kept as a drop-in alternative: same `enrichArtists()` output shape, and switching is a one-line import change in `main.js`.

## Architecture

| File | Role |
|---|---|
| `index.html` | UI shell (Vite entry) |
| `src/style.css` | All CSS. Look is inspired by Spotify Wrapped: black background, pill buttons, heavy DM Sans. Green is only on controls; all text is white or grey |
| `src/main.js` | Wires up UI: file input/drag-drop, Build, Try demo, slider, status line |
| `src/parse.js` | Reads both export formats → sorted plays → per-artist stats, including each artist's album `stack` |
| `src/covers.js` | Album covers from Spotify oEmbed (no key), cached |
| `src/metabrainz.js` | **Active data source.** MusicBrainz search, ListenBrainz similar artists + popularity, Wikidata portraits, throttling, localStorage cache |
| `src/lastfm.js` | Inactive alternative source (needs a key from a Last.fm Pro account) |
| `src/names.js` | `norm()` name normalization, `JUNK_TAGS` |
| `src/graph.js` | Nodes, links, weights, genre lanes. Tunables in `PARAMS` |
| `src/layout.js` | One-time positioning. Tunables in `LAYOUT` |
| `src/render.js` | SVG rendering: grid, portraits, edge routing (`route`, `elbowPath`), zoom, hover, song expansion. Tunables in `STYLE` |
| `src/demo.js` | Synthetic data with a seeded random generator (fictional artists only) |
| `functions/api/fanart/[mbid].js` | Cloudflare Pages Function: fanart.tv proxy holding the key as the `FANART_KEY` secret |
| `test/pipeline.mjs` | `npm run check`: runs the demo through parse → graph → layout in Node and prints stats |
| `test/portraits.mjs` | `npm run check`: portrait lookup + proxy function with stubbed `fetch` |
| `test/e2e_mocked.py` | Playwright: real UI build flow with network mocked, plus a cache check |

Data flow: `records → parsePlays → buildArtists → selectArtists(topN) → enrichArtists → fetchCovers → buildGraph → layoutGraph → renderGraph`.

### Contract between modules

`enrichArtists()` returns `Map(spotifyArtistName → { key, listeners, tags[], image, similar: Map(key → 0..1) })`. `image` is a portrait URL or null (optional: Last.fm and the demo leave it out, and the node shows initials). `key` is whatever ID the source uses (MBID for MetaBrainz, normalized name for Last.fm and the demo), and `similar` must be keyed the same way. `graph.js` only ever compares keys, so any new data source has to follow this contract.

## Data rules

- **Skip filter:** plays under **30 s** (`ms_played < 30000`) are dropped everywhere. A shuffle skip never counts as a first listen.
- Records with no artist or track are dropped (podcasts, episodes).
- Both export formats are supported:
  - Extended: `ts`, `ms_played`, `master_metadata_track_name`, `master_metadata_album_artist_name`, plus `master_metadata_album_album_name` and `spotify_track_uri` (albums and covers; the account-data format has neither, so its artists get no stack)
  - Account data: `endTime` ("YYYY-MM-DD HH:MM", UTC), `msPlayed`, `trackName`, `artistName`
- Artists need at least 5 plays (`minPlays`), and only the top N by play count are kept (UI choice of 75, 150 or 250; default 150).
- **First song** for an artist = the earliest play lasting at least 30 s. Max decided the "gateway song" idea needs more work, so this is deliberately simple for now.

## Data source details (`src/metabrainz.js`)

- **MusicBrainz search:** `GET https://musicbrainz.org/ws/2/artist/?query=artist:"<name>"&limit=5&fmt=json`. A result is accepted only at score ≥ 90. An exact normalized-name match is preferred, then the result with the most tags. Tags are sorted by count, and junk tags are removed. **Rate limit is 1 request/s** (gap set to 1100 ms). Browsers can't set a custom User-Agent; if MusicBrainz starts rejecting requests, add a small proxy that sets one.
- **ListenBrainz Labs similar artists:** `GET https://labs.api.listenbrainz.org/similar-artists/json?artist_mbids=<mbid>&algorithm=session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30`. Returns an array of `{artist_mbid, name, comment, type, gender, score, reference_mbid}`. `score` is a raw number (thousands), so it's **divided by the list's top score** to give 0..1. This is a **Labs (experimental)** endpoint, and MetaBrainz says the similarity dataset is still partial. Coverage of niche artists is the big unknown.
- **ListenBrainz popularity:** `POST https://api.listenbrainz.org/1/popularity/artist` with body `{"artist_mbids": [...]}`, sent in batches of 50. Returns `{artist_mbid, total_listen_count, total_user_count}` in input order. `total_user_count` is shown as listeners. Its docs mention an `inc` field that their own example leaves out; it's not sent here.
- **Cache:** localStorage, prefix `dg:mb:v1:`. Artist lookups are keyed by normalized name, similar lists by MBID. Popularity isn't cached because it's one cheap batch call. Bump the prefix version if the cached shape changes. `src/lastfm.js` caches separately under `dg:lfm:v1:`.
- **Album covers (`src/covers.js`):** `GET https://open.spotify.com/oembed?url=https://open.spotify.com/track/<id>` (no key; CORS allowed, checked live) → `thumbnail_url` (300 px). One call per album in each stack (≤ 3 per artist), using any track URI from that album, 150 ms apart. Only `spotify:track:` URIs with 22-character IDs are used, and only images on Spotify's CDNs (`*.spotifycdn.com`, `*.scdn.co`) are accepted. Cached per track ID under `dg:cover:v1:` (404 = cached miss; 429 stops the run without caching; other errors retry next build). Spotify publishes no oEmbed rate limit, so a 150-artist first build is the open question. Spotify's terms expect content to link back to Spotify; the tooltip only says "Cover: Spotify" so far. The demo uses generated placeholder covers (`addDemoCovers`).
- **Wikidata portraits:** one SPARQL `GET https://query.wikidata.org/sparql` per 100 MBIDs, matching MusicBrainz ID (P434) to image (P18). Only Wikimedia Commons file URLs are accepted, fetched as `…/Special:FilePath/<file>?width=256`. Only well-formed MBIDs go into the query text. Cached per MBID as `img:<mbid>` (misses too; failed requests aren't cached). Tested live with a known MBID: CORS is allowed. Commons photos are mostly CC-licensed and some require credit; the tooltip says "Photo: Wikimedia Commons", but proper per-photo credit isn't done. Coverage of niche artists is likely poor.
- **fanart.tv portraits (fallback):** only for MBIDs Wikidata had no image for. Two ways in: with `VITE_FANART_KEY` set (local dev) the browser calls fanart.tv directly; otherwise production builds call the proxy at `/api/fanart/<mbid>` (`functions/api/fanart/[mbid].js`, deployed with Cloudflare Pages, key in the `FANART_KEY` secret). The proxy validates the MBID, returns only `{ artistthumb: [{url, likes}] }`, turns fanart.tv's 404 into an empty list, and caches for a day (Cloudflare edge `cf.cacheTtl` + `Cache-Control`). Through the proxy, a 404 or a non-JSON answer means no proxy is deployed, so the client stops without caching misses. Direct call: `GET https://webservice.fanart.tv/v3/music/<mbid>?api_key=…` (CORS allowed, checked live without a key), 200 ms apart. Takes the most-liked `artistthumb` and uses its `/preview/` (small) URL; if that fails to load, the node retries the full-size `/fanart/` URL once. Cached as `fanart:<mbid>` (404 = cached miss; 401/403 = bad key, stops and caches nothing; other errors retry next build). Never tested with a real key or deployed. **Never put the key in a `VITE_` variable for a deployed build** (including Cloudflare build env vars): Vite bakes `VITE_` variables into the public JS. fanart.tv distinguishes project keys (for apps) from personal keys; a public deploy should use a project key.
- **Last.fm and MusicBrainz have no artist photos:** MusicBrainz only links out (to Wikidata/Commons), and since about 2019 Last.fm's API returns the same placeholder star for every artist.
- **Speed:** about 1.4 s per uncached artist (around 3.5 min for 150). The status line shows an upper-bound estimate of time left.
- Unmatched artists still appear as nodes, with no tags and no links. The status line reports how many weren't found.

## Weight (confidence) model (`src/graph.js`)

For every pair where A's first listen is before B's:

```
similarity = 0.75 × similar-artist score + 0.25 × tag Jaccard (top 5 tags)
             similar-artist score = max(A's list → B, B's list → A)
groundwork = 1 − exp(−playsOfABeforeB / 20)
recency    = exp(−daysFromLastAPlayBeforeBToBFirst / 180)
weight     = similarity^0.7 × √groundwork × √recency          (0..1)
```

- No link if similarity < 0.02 or A had no plays before B.
- Links only point forward in time, so the graph can't loop back on itself by construction.
- Every link stores its parts (`similarity`, `artistMatch`, `tagOverlap`, `groundwork`, `recency`, `playsBefore`, `gapDays`), and the hover tooltip shows them.
- Max wants similarity to eventually include **song** and **genre** levels as well as artist. Genre is covered by tags; song-level isn't done yet.

## Settled design decisions (don't undo without asking Max)

1. **Threshold slider** hides links below a minimum confidence (default 0.25). It **never moves artists**.
2. **Absolute encoding:** every link is the same neutral grey (`STYLE.EDGE_COLOR`); line opacity *and* thickness come straight from the weight, using a gentle curve `w^0.6`, an **opacity floor of 0.15** and a minimum width of 0.8 px. Max explicitly rejected rescaling opacity to the range left visible by the slider. His reasoning: the weight means confidence, so a faint line should always mean "low confidence", wherever the slider is.
3. **No hard cap on links per artist.** Fading plus the slider handle clutter instead.
4. **No text labels on links** for now. ("built on" was dropped.) The hover tooltip with the breakdown is fine.
5. **Layout from strong links only:** x = time of first listen (fixed). y comes from a force simulation where only links ≥ 0.35, the top 3 incoming per artist, **within the same genre lane** act as springs, plus a pull toward the lane (strength 0.35) and collision. Cross-genre links are drawn but never move anything; letting them pull artists between lanes made a mess.
   Tried and rejected (Dec 2026): an ordinal "sequence"/metro-map layout (artists in discovery-order columns on the grid, time gaps shown only as axis markers). Max prefers x as absolute time.
6. **Genre lanes:** an artist's lane is its top tag. The 8 most common get their own lanes, and the rest share "other". Artists with no tags get their own "untagged" lane, which doesn't use up one of the 8. **Lanes are ordered top to bottom by discovery** (the first listen of each lane's earliest artist), then "other", then "untagged" at the bottom.
7. **Cross-genre links appear as you lower the slider**, because their similarity is low, which makes their weight low. That's intended. Similarity parts are stored separately so bridges can get their own style later.
8. **Songs are part of the artist view, not a separate graph.** **Planned (decided Dec 2026, not built):** clicking an artist expands it in place into its top 6–8 songs as cover tiles, **evenly spaced in first-listen order** (not at true first-play x: songs arrive in bursts and would clump, or span years and land off-screen). The first song sits at the artist's own x. Dates go under tiles, "· 2 yr later ·" labels mark big gaps, and hovering a tile marks its true date on the axis. Neighbours in the lane slide to make room; one (maybe two) artists open at once; "+N more" opens a list. Links into an expanded artist land on its first song; links out start from the song most played before the target's first listen. No song-to-song links within one artist. Albums aren't a nesting level. **Current (to be replaced):** Clicking an artist expands its top 20 songs as dots on a line under it, each at the song's first play, with the first song ringed. A separate song-only graph was judged too dense, and song-level similarity data is thin for niche tracks.
9. Hovering an artist shows its visible links at full opacity and dims everything else.
10. **Visual direction (Dec 2026):** artists are **stacks of square album covers** (hard corners, chosen over circles and squircles; raster images of any shape are centre-cropped by `preserveAspectRatio slice`, no clip path) of one fixed size (`LAYOUT.PORTRAIT`; size doesn't encode plays). The **top cover is the album of the artist's first song** (the way in); up to 2 more albums, most-played first, peek out behind to the right, like record spines (`STYLE.STACK_OFFSET` = 12 px each, dimmed; tried diagonal up-right first). **Lighting:** a soft drop shadow under each stack (CSS `filter: drop-shadow` on `.stack`), a narrow shadow each cover casts onto the one behind (`#cast-shadow` gradient; it's lighting, not decoration, so it's allowed despite the no-gradients rule), and hovering lifts the stack 5 px with a bigger shadow. The canvas is Spotify's near-black `#121212` (header `#181818`), because shadows don't show on pure black. Not yet measured: pan/zoom smoothness with 150 shadowed stacks (CSS filters can be slow); if it stutters, drop the filter while zooming. The stack is meant to signal "this opens". If there are no covers (account-data export, or a lookup missed), the top card falls back to the artist photo (Wikidata/fanart.tv), then to initials. Name underneath. The **default view is close up**: about `STYLE.PORTRAITS_ACROSS` (7) portraits wide, starting at the first artist heard. The view should only ever fit a single-digit number of portraits across. "Show everything" fits the whole graph and "Back to start" returns. Zoom is geometric (everything scales).
11. **Links are routed orthogonally with rounded elbows.** Side-by-side artists connect right edge → left edge with one vertical jog at the midpoint. Artists heard at about the same time are stacked, so their links leave from the bottom or top instead. There's no obstacle avoidance or bundling yet.
12. **Few colours:** links are one neutral tone and all text is white or grey, so there's less visual noise. Genre lanes have no colour; they're labelled on the left.
13. **Endless grid:** horizontal and vertical gridlines fill the whole canvas and move with the zoom (an SVG pattern). Grid cell = `LAYOUT.GRID` (1.5 portraits), and lane centres sit on gridlines.

## Known risks / unknowns

- **Live APIs not tested yet.** The browser might block calls to MusicBrainz or ListenBrainz (CORS): if so, `getJson` shows "couldn't reach <host>", and the fix is a tiny proxy. ListenBrainz Labs could also change shape without notice.
- **ListenBrainz similarity coverage of niche artists.** This is exactly the part of the graph that matters most. If it's poor, Last.fm with a paid Pro account is the fallback (`src/lastfm.js`). Its Pro key would belong to Max, so a public app would need a small server to hold it.
- Name matching is search-based, so artists with common or ambiguous names may match the wrong MBID.
- The weight settings are first guesses tuned on synthetic data only.

## Next steps (suggested order)

1. **Run against a real export and the live APIs.** Check: browser blocking, the share of artists matched, the share with at least one link, and how many niche artists end up with no links at all.
2. Tune `PARAMS` and `LAYOUT` on real data (groundwork scale, recency window, layout threshold).
3. Song-level similarity in the weight (sources: ListenBrainz recording similarity, or MusicBrainz recording tags).
4. A visual style for cross-genre bridge links (low `artistMatch` or `tagOverlap`, high groundwork).
5. A better "gateway song" (currently the first song played for at least 30 s).
6. Nice to have: accept the zipped export directly (JSZip), save and share a rendered graph, a sticky time axis on narrow screens.

## Conventions

- The demo uses **fictional artist names only**. Keep it that way: its similarity values are invented and shouldn't be tied to real artists.
- `README.md` repeats the weight formula, display rules and module table. When you change one, update the other.
- Vanilla JS ES modules bundled by Vite, no framework, no TypeScript. Keep it that way unless there's a clear reason. Import npm packages by bare name (`import * as d3 from 'd3'`); there's no import map or CDN.
- `src/` modules except `main.js` and `render.js`, and `functions/`, must stay runnable in plain Node, because `npm run check` imports them without Vite. Don't import CSS or use Vite-only features (`import.meta.env`, `?raw`) there.
- Each module's tunables live in one exported constant (`PARAMS`, `LAYOUT`, `STYLE`).
- Anything from data goes into HTML through `esc()` in `render.js`, never unescaped.
- Every localStorage access is wrapped in try/catch, because storage may be unavailable or full.
