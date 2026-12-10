# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# Spotify Graphed: project handoff

## Commands

- `npm install` once, then `npm run dev`: Vite dev server on :5173 with hot reload.
- Optional: copy `.env.example` to `.env.local` and set `VITE_FANART_KEY` (free personal fanart.tv key) for more portraits. Restart the dev server after changing it.
- `npm run build` → `dist/`; `npm run preview` serves the build on :5173.
- `npm run check`: Node sanity checks: `test/pipeline.mjs` (demo through parse → graph → layout, prints stats, asserts edge routing) and `test/portraits.mjs` (portrait lookup and the fanart.tv proxy, `fetch` stubbed).
- `python test/e2e_mocked.py`: Playwright run of the real UI with mocked APIs. Runs `vite build`, then serves `dist/` with `vite preview` on port **8766** (must be free). Playwright MCP screenshots land in `.playwright-mcp/` (gitignored). Expect `Your history: 4 artists, 2 candidate links · 1 not found on MusicBrainz` and no extra lookups on rebuild. Needs `npm install` plus `pip install playwright && playwright install chromium`. Fixture: `test/fixtures/Streaming_History_Audio_2020.json`.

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
| `src/unzip.js` | Reads entries out of a .zip with the platform's `DecompressionStream` (no dependency; no ZIP64). The export can be dropped in as downloaded; `HISTORY` in `parse.js` picks the `Streaming_History…`/`StreamingHistory…` files out of it |
| `src/parse.js` | Reads both export formats → sorted plays → per-artist stats: first listen and first song, per-song and per-album stats |
| `src/covers.js` | Album covers from Spotify oEmbed (no key), cached |
| `src/metabrainz.js` | **Active data source.** MusicBrainz search, ListenBrainz similar artists + popularity, Wikidata portraits, throttling, localStorage cache |
| `src/lastfm.js` | Inactive alternative source (needs a key from a Last.fm Pro account) |
| `src/names.js` | `norm()` name normalization, `JUNK_TAGS` |
| `src/graph.js` | Nodes, links, weights, genre lanes. Tunables in `PARAMS` |
| `src/layout.js` | One-time positioning. Tunables in `LAYOUT` |
| `src/render.js` | SVG rendering: grid, portraits, edge routing (`route`, `elbowPath`), zoom, hover, song flyout (`flyoutSongs`). Tunables in `STYLE` |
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
- **Input:** the export's .zip as downloaded or its .json files (`readFiles` in `main.js`). From a zip only the history files are read; a bare .json is read whatever its name. Test fixture: `test/fixtures/my_spotify_data.zip`.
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
- **Album covers (`src/covers.js`):** `GET https://open.spotify.com/oembed?url=https://open.spotify.com/track/<id>` (no key; CORS allowed, checked live) → `thumbnail_url` (300 px). One call per album shown in any stack (`stackAlbums`: the way-in album plus the albums of up to 5 songs behind it, deduplicated) at build time, using any track URI from that album, 150 ms apart. Only `spotify:track:` URIs with 22-character IDs are used, and only images on Spotify's CDNs (`*.spotifycdn.com`, `*.scdn.co`) are accepted. Cached per track ID under `dg:cover:v1:` (404 = cached miss; 429 stops the run without caching; other errors retry next build). Spotify publishes no oEmbed rate limit, so a 150-artist first build is the open question. Spotify's terms expect content to link back to Spotify; the tooltip only says "Cover: Spotify" so far. The demo uses generated placeholder covers (`addDemoCovers`).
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

1. **Threshold slider** hides links below a minimum confidence (default 0.25). It **never moves artists**. A **"Hide unlinked artists"** checkbox (off by default) hides artists with no link at the current threshold (`.node.hidden`, `setHideUnlinked`); the rest stay put, and an open artist that loses its last link closes.
2. **Absolute encoding:** every link is the same neutral grey (`STYLE.EDGE_COLOR`); line opacity *and* thickness come straight from the weight, using a gentle curve `w^0.6`, an **opacity floor of 0.15** and a minimum width of 0.8 px. Max explicitly rejected rescaling opacity to the range left visible by the slider. His reasoning: the weight means confidence, so a faint line should always mean "low confidence", wherever the slider is.
3. **No hard cap on links per artist.** Fading plus the slider handle clutter instead.
4. **No text labels on links** for now. ("built on" was dropped.) The hover tooltip with the breakdown is fine.
5. **Layout from strong links only:** x = time of first listen (fixed). y comes from a force simulation where only links ≥ 0.35, the top 3 incoming per artist, **within the same genre lane** act as springs, plus a pull toward the lane (strength 0.35) and collision. Cross-genre links are drawn but never move anything; letting them pull artists between lanes made a mess.
   Tried and rejected (Dec 2026): an ordinal "sequence"/metro-map layout (artists in discovery-order columns on the grid, time gaps shown only as axis markers). Max prefers x as absolute time.
6. **Genre lanes:** an artist's lane is its top tag. The 8 most common get their own lanes, and the rest share "other". Artists with no tags get their own "untagged" lane, which doesn't use up one of the 8. **Lanes are ordered top to bottom by discovery** (the first listen of each lane's earliest artist), then "other", then "untagged" at the bottom.
7. **Cross-genre links appear as you lower the slider**, because their similarity is low, which makes their weight low. That's intended. Similarity parts are stored separately so bridges can get their own style later.
8. **Songs are part of the artist view, not a separate graph.** The **stack is made of song cards**: the top card is the way-in song (the artist card itself, showing its album cover), and behind it sit the songs that fly out (`flyoutSongs`). Clicking an artist **flies those cards out of the stack** (inspired by a Dock folder on macOS): the same cards, the **same size as the artist card**, each with its name and month below, in a **straight column** up or down from the artist, whichever side of the screen has more room (`placeFlyout`). **Motion:** cards start where they sit in the (fanned) stack, all fly out together (`DUR` 220 ms, quart-out `d3.easePolyOut.exponent(4)`, no overshoot, no stagger: snappy over bouncy), and their names fade in as they land; closing snaps them back into the stack faster (`CLOSE`, cubic-out). Tried: a 30 ms stagger with `d3.easeBackOut` overshoot (bouncy). A copy of the top card and name (`.node.copy`) is drawn above the column so cards slide out from behind it; the real back cards are hidden (`.flown`) while they're out. The open artist's stack stays lifted. **The view never pans or zooms**, and cards past the screen edge are left there for the user to pan to. At most `SONGS_SHOWN` (5) cards besides the artist's own; when the artist has more songs the last is "+N more" (not in the stack; tooltip lists the rest). No panel: the opened artist, its links and the artists they reach stay as they are, and **everything else is dimmed** (decision 9). Dimmed things ignore the pointer while an artist is open, so clicking them lands on the background; an `svg` click handler closes on any click outside an artist or card (d3.zoom swallows the click that ends a pan). Tried and rejected: blurring the background (clashed with the hover dim). Click outside, click the artist again or press Esc to close; one artist open at a time; lane labels fade while open. Songs (`flyoutSongs`): the top songs by plays other than the way-in song, in **first-listen order**, evenly spaced (not to scale); a gap of more than `GAP_DAYS` (90) since the previous song (the way-in song, for the first card) adds "· 7 mo later" to the date. Hovering a card marks its true first-play date on the time axis. Song covers are fetched at build time with the rest of the stack. Tried and rejected (Dec 2026): song dots at true first-play x (confusing); a row that pushed everything below down (shifting); a 4×2 grid fanned out over the artist; a row or column on a panel over a dimmed graph that panned/zoomed to fit (no pan/zoom on click); small tiles (songs must be artist-sized); a column that bent sideways to fit on screen (no curve; off-screen is fine); a stack of the top 3 albums with a separate song column (cards should be the same ones that fan out). **Not built yet (step 3):** links into the open artist landing on its first song and links out leaving from the song most played before the target's first listen. No song-to-song links within one artist. Albums aren't a nesting level.
9. **Only clicking reveals the path (Dec 2026, Max):** opening an artist shows its visible links at full opacity and dims everything else; hover only lifts and fans the stack (no label: name, frame and time axis already say it; tried a small peek with name, rarity and first heard, redundant). All the **details** (first song, plays, listeners, tags, credits) are a card on the other side of the open artist from its songs (above the stack when they fly down, below the name when they fly up), centred on it (clamped to the screen's width) and part of the graph, so it pans and zooms with it (`#details`, placed in `redraw()`; tried: beside the first song card at a fixed screen size; no cursor-following tooltip over the songs, and it works without hover, for touch). Links keep their hover tooltip. Highlighting on hover too was more convenient but made the click feel underwhelming (nothing new happened). **Dimming (`.muted`) is the one way the background is muted.** Each artist has one fixed invisible hit area (`.node .hit`, from the top of the fanned stack to below the name) because the stack lifts and fans on hover and would otherwise slide out from under the pointer. Song cards ignore the pointer while flying, so they never steal the artist's hover. Closing an artist by clicking it returns the graph to rest, like a click outside: the node gets `.calm` (no lift, fan or tooltip) until the pointer leaves it.
10. **Visual direction (Dec 2026):** artists are **stacks of square cover cards** (hard corners, chosen over circles and squircles; raster images of any shape are centre-cropped by `preserveAspectRatio slice`, no clip path) of one fixed size (`LAYOUT.PORTRAIT`; size doesn't encode plays). The **top cover is the album of the artist's first song** (the way in); the song cards behind it (decision 8) peek out **above** it, tight (`STYLE.STACK_OFFSET` = 4 px each). **On hover they fan up** to `STYLE.STACK_SPREAD` (10 px) all together in 180 ms, quart-out, no bounce (CSS), after a 30 ms hover-intent delay, folding back after 50 ms (interruptible: it reverses from wherever it is). No white border on hover; the motion is the hover state (the open artist keeps its border), to say "this opens". (Tried: 3 albums 12 px apart and dimmed; diagonal up-right; to the right like record spines.) **Lighting:** a soft drop shadow under each stack (`.shadow`, a pre-blurred image from `softSquare`, since a blur filter gets re-blurred every pan/zoom frame), a narrow shadow each card casts onto the one behind, just above its own top edge (`#cast-shadow` gradient; it's lighting, not decoration, so it's allowed despite the no-gradients rule), and hovering lifts the stack 5 px with a bigger shadow. The canvas is Spotify's near-black `#121212` (header `#181818`), because shadows don't show on pure black. **Performance (Dec 2026):** no blur filters or blend modes on the graph at rest: shadows and legendary's glow are pre-blurred images, the inset shadow is gradients, and cards off screen (`.off`, set in `redraw()`) skip sheen updates and hide their glints (even paused, 274 off-screen glints cost paint every zoom frame). Zoomed far out (portraits under `STYLE.FAR_PX` 40 on screen) the svg gets `.far`, which hides the frames' fine detail and moving light (glints, legendary shine, sheen, pane, grooves, gems, bevels, cast shadows): the shared SMIL shine alone kept a zoomed-out view repainting at 13 fps. Measured Dec 2026 with 250 artists (10 shifted copies of the demo, 1,772 visible links) in Chrome on Intel UHD graphics: 164 fps at rest at any zoom; zooming 55 fps close up, 28 at 19 px portraits, 11 with the whole graph on screen (the base cost of the SVG: links and nodes, no single culprit left). The stack is meant to signal "this opens". If there are no covers (account-data export, or a lookup missed), the top card falls back to the artist photo (Wikidata/fanart.tv), then to initials. Name underneath. The **default view is close up**: about `STYLE.PORTRAITS_ACROSS` (7) portraits wide, or fewer so each is at least `STYLE.MIN_PORTRAIT_PX` (110) on screen (phones: about 3 across), starting at the first artist heard. The view should only ever fit a single-digit number of portraits across. "Show everything" fits the whole graph and "Back to start" returns. Zoom is geometric (everything scales).
11. **Links are routed orthogonally with rounded elbows**, start with a **dot** just outside the earlier artist (`#dot` marker, `STYLE.DOT` 10 px) and end in a **plain arrowhead** at the later one (`#arrow`, `STYLE.ARROW` 10 px), both in the link colour; conventional over anything novel. The dot tells a link that starts at an artist apart from one passing behind it. The route stops short by the arrow's length and keeps clear of either artist's peeking cards (`route(a, b, R, arrow, peek)`). A link's opacity is set on its group, so the markers fade with it. Side-by-side artists connect right edge → left edge with one vertical jog at the midpoint. Artists heard at about the same time are stacked, so their links leave from the bottom or top instead. There's no obstacle avoidance or bundling yet.
12. **Few colours:** links are one neutral tone and all text is white or grey, so there's less visual noise. Rarity frames (decision 14) are the deliberate exception. Genre lanes have no colour; they're labelled on the left.
13. **Endless grid:** horizontal and vertical gridlines fill the whole canvas and move with the zoom (an SVG pattern). Grid cell = `LAYOUT.GRID` (1.5 portraits), and lane centres sit on gridlines.
14. **Rarity frames (Dec 2026).** How niche an artist is, by **fixed ListenBrainz listener counts** (`total_user_count`) so tiers mean the same for everyone: legendary < 300, epic < 2,000, rare < 10,000, uncommon < 50,000, else common (`PARAMS.RARITY`, `rarity()` in `graph.js`; first guesses, tune on real data; scale checked Dec 2026: Radiohead ~461k, The Beatles ~422k, Taylor Swift ~192k). Unknown counts (not found, no data) get no tier. Shown as a **frame inset on the artist's top card** (so no geometry changes), inspired by rarity frames on game cards, and **more than colour**: each tier adds to the last (`STYLE.FRAMES`): uncommon = thin silver; rare = wider blue metal with a bright bevel; epic = violet, plus a **crest** in the middle of each edge (a pointed arch with a gem, pointing outward so it never covers the art; links start and end at its tip, so it's their port: `port()` in `route`); legendary = gold, a taller crest with an engraved echo inside, plus corner crests (8 crests to epic's 4; `corners: [half-width, height, sink]`): an arch with nearly straight legs (`CORNER_K`) drawn whole **behind the card** (`.frame-under`), its base sunk behind the corner point, so its legs cross both frame edges at a clear angle and run in under the frame; the sheen is clipped to the part outside the card (`cornerPath`). Tried: spikes sitting on the corner (too pointy); concave legs tangent to the edges (looked like the frame flaring out), a shine that sweeps round it (SMIL on the shared `#shine` gradient; parked under reduced motion) and a soft glow. Common has no frame. **Light fixed to the screen:** every frame has a sheen (a diagonal band of light, clipped to the frame by a per-tier `#band-<tier>` clip path) positioned in `redraw()` from the card's offset from the screen centre, as if a light hung close over the centre (`STYLE.LIGHT_DISTANCE` 150 screen px: closer = faster sweep), so it slides corner to corner as a card passes under the light and cards far from it catch little; shinier tiers have a stronger, sharper sheen (`sheen: [strength, half-width]`). **Glints:** epic (2) and legendary (4) frames have little four-point stars that twinkle out of step at rest (CSS animation; positions seeded from the artist's name; no glow filter; paused off screen and under reduced motion). The frame metal is a **flat colour** (Dec 2026: tried a fixed brushed-metal gradient, but its painted-in highlights competed with the moving sheen); all its shine comes from the light. Depth comes from a second, darker shade: **engraved grooves** (`grooves: [count, width, depth]`: rare 1, epic 1, legendary 2), each a dark channel with a lit lip inside it. Rarer = wider and **deeper**, where depth is how far the groove's colour stands out from the metal: rare almost blends in (0.3), epic is visible (0.6), legendary is pronounced (1). Uncommon stays plain. Tried and rejected (Dec 2026): knurled notches between legendary's grooves, diamond studs on the corners and filigree brackets in the inner corners (looked unnatural). **Pane (Dec 2026):** framed cards act like a frame with glass over the art: the art sits recessed under the frame (an inset shadow, `STYLE.INSET_SHADOW`: four gradient strips along the inner edges, no blur filter), and the pane catches the same light as the frame, much fainter and broader so the cover stays readable (`pane: [strength, half-width]`: plastic on uncommon up to crystal on legendary). Common has no frame, so no pane. A **"Rarity frames" checkbox** (on by default; `setShowFrames`) hides every frame, pane and crest (`.no-frames`) and reroutes links to the card edges, since the crest ports are gone. Legendary's periodic sweep crosses the pane too, at a third of its strength, as one band with the frame's. The sheen and sweep gradients are a deliberate exception to the no-gradients rule, like the cast shadow; rarity metals are the only colour outside the covers besides green controls. The tooltip names the tier: a badge in the frame's metal colour, its text in the metal's dark shade (common: plain grey), beside the artist's name (a plain "Rarity" row instead when frames are off).

**Phones (Dec 2026, first pass):** under 640 px wide the header is one slim bar with an **Options** button that opens its controls as a sheet (closes on Build or Try demo); link tap areas are wider on touch screens (`pointer:coarse`). Taps arrive as clicks and d3.zoom handles pinch, so no separate touch code. The header and Options sheet are placeholder UI: everything outside the graph hasn't been through design iterations yet and is expected to change.

## Known risks / unknowns

- **Live APIs not tested yet.** The browser might block calls to MusicBrainz or ListenBrainz (CORS): if so, `getJson` shows "couldn't reach <host>", and the fix is a tiny proxy. ListenBrainz Labs could also change shape without notice.
- **ListenBrainz similarity coverage of niche artists.** This is exactly the part of the graph that matters most. If it's poor, Last.fm with a paid Pro account is the fallback (`src/lastfm.js`). Its Pro key would belong to Max, so a public app would need a small server to hold it.
- Name matching is search-based, so artists with common or ambiguous names may match the wrong MBID.
- The weight settings are first guesses tuned on synthetic data only.

## Next steps (suggested order)

Max's product and feature ideas (hideable unlinked artists, shareable journeys, mobile, …) are in `BACKLOG.md`.

1. **Run against a real export and the live APIs.** Check: browser blocking, the share of artists matched, the share with at least one link, and how many niche artists end up with no links at all.
2. Tune `PARAMS` and `LAYOUT` on real data (groundwork scale, recency window, layout threshold).
3. Song-level similarity in the weight (sources: ListenBrainz recording similarity, or MusicBrainz recording tags).
4. A visual style for cross-genre bridge links (low `artistMatch` or `tagOverlap`, high groundwork).
5. A better "gateway song" (currently the first song played for at least 30 s).
6. Nice to have: save and share a rendered graph, a sticky time axis on narrow screens.

## Conventions

- The demo uses **fictional artist names only**. Keep it that way: its similarity values are invented and shouldn't be tied to real artists.
- `README.md` repeats the weight formula, display rules and module table. When you change one, update the other.
- Vanilla JS ES modules bundled by Vite, no framework, no TypeScript. Keep it that way unless there's a clear reason. Import npm packages by bare name (`import * as d3 from 'd3'`); there's no import map or CDN.
- `src/` modules except `main.js` and `render.js`, and `functions/`, must stay runnable in plain Node, because `npm run check` imports them without Vite. Don't import CSS or use Vite-only features (`import.meta.env`, `?raw`) there.
- Each module's tunables live in one exported constant (`PARAMS`, `LAYOUT`, `STYLE`).
- Anything from data goes into HTML through `esc()` in `render.js`, never unescaped.
- Every localStorage access is wrapped in try/catch, because storage may be unavailable or full.
