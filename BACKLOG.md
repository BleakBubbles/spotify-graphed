# Backlog

Max's ideas, recorded 2026-12-09, in no particular order. Nothing here is decided or scheduled yet.
Notes under an item are Claude's: what exists already, what it touches, and open questions.
The technical next steps in `CLAUDE.md` (real data, tuning, song similarity) are separate and still stand.

## Graph view

- ~~**Show which way links point.**~~ Done 2026-12-09: a dot where each link leaves the earlier artist and a plain arrowhead where it enters the later one.
- **Artists with no links above the threshold.** "Should be shown (option?)"
  - Today every artist is always drawn, linked or not; the slider only hides links (decision 1).
  - Open question: does this mean an option to *hide* unlinked artists, or a way to *mark* them (e.g. "no links at this threshold")?
- **Rarity tiers by how niche an artist is**, shown with colour, flare, etc.
  - Data exists: ListenBrainz listener counts per artist (`listeners`, shown in the tooltip).
  - Touches decision 12 (few colours; all text white or grey). Rarity would be a deliberate exception and needs its own rules.
  - Open question: tiers by fixed listener counts, or relative to the user's own artists?

## Journey (shareable "Wrapped"-style story)

- **Generate a journey that travels chronologically.** Each month of interest is a slide; artists lead to artists; rarer artists get flare. Wrapped-style text to make it more interesting.
- **The journey plays like a video in the browser** and can be shared by link.
  - A share link needs the journey's data stored somewhere, or encoded in the link. Today the app is fully client-side with no server except the fanart.tv proxy.
- **Customisable journey:** genres to include (multiselect), threshold, date range, which songs or albums to show.
- **After watching a shared journey, viewers are prompted to make their own.**

## Product

- **Ads for revenue?**
  - Open question. Check Spotify's and MetaBrainz's terms for commercial use of their data first (covers come from Spotify's embed service).
- **Needing the Spotify data export is annoying.**
  - The export is required because Spotify's Web API no longer gives new apps what's needed (see "Why the data comes from where it does" in `CLAUDE.md`). Options: make the export easier (accept the zip directly, a step-by-step guide, explain the wait), or an alternative source such as Last.fm or ListenBrainz scrobble history.
- **Accounts?** Probably not; it's more of a one-time thing.
  - A shared journey link may need *some* storage even without accounts.

## Platform

- **Mobile.**
  - Hover is used heavily (fan-out, link focus, tooltips, the "calm" state after closing), and none of it exists on touch. Needs a touch interaction model, not just a narrow layout.
