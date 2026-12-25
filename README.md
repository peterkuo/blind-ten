# Blind Ten · 盲數十秒

Live app: **https://peterkuo.github.io/blind-ten/**

A minimalist internal-clock timing duel for phones, tablets, and desktops (`v001 · Beta`). Listen to 4 steady WebAudio count-in beats (or follow the 4 silent visual pips), watch the timer fade completely dark at `2.000s`, and tap **STOP** (or press `Space`) at the exact target time.

## Modes

- **10s (Classic)**: `10.000s` target, `80 BPM` 4-beat count-in.
- **5s (Quick Sprint)**: `5.000s` target, `100 BPM` 4-beat count-in.
- **Daily Challenge**: Worldwide same-day deterministic seed (`YYYY-MM-DD`) choosing a mystery target (`6.000s`–`14.000s`) and tempo (`64`–`116 BPM`).

## Features

- **Darkroom blind phase**: Running digits disappear completely after `2.000s` — no progress bar or pulse leaks.
- **Millisecond verdict & titles**: High-resolution `performance.now()` delta (`+0.014s` / `−0.008s`) graded across tiers (`Absolute Zero`, `Atomic Clock`, `Human Metronome`, `Time Traveler`, `Premature Alien`, `Slow-Mo Drifter`, `Time-Zone Drifter`).
- **URL ghost bar duel (`#t=...`)**: Pack mode, target, milliseconds, tempo, and optional nickname into the URL fragment with zero server uploads. Opening a challenge link lets friends race directly against your ghost line on a zoomed millisecond SVG ruler.
- **History & bias scatter**: Stores personal bests and the last 20 attempts per mode locally with average drift readout and a two-tap reset guard.
- **0.3s seamless retry**: Anti-double-tap lock switches the main trigger straight into **AGAIN** after `300ms`.
- **Zero external dependencies**: Pure HTML/CSS/JS, procedural PNG icons (`180`/`192`/`512`), synthesized WebAudio metronome (lazy-initialized on user gesture with mute toggle and `M` shortcut), offline Service Worker cache, and standalone downloadable HTML (`Ctrl+S` / `⌘S`).

## Languages

Full game UI supports **Traditional Chinese (`zh-TW`)** and **English (`en`)**, while preserving the complete 18-language structure and localized directory names in `tools/directory-names.json`.

## Page views

On the official site, [GoatCounter](https://www.goatcounter.com/help/privacy) counts online page visits under the fixed path `/blind-ten/`. The request uses a fixed title and a random cache buster. It excludes URL parameters, `#t=` ghost fragments, user nicknames, and gameplay records. Local previews, offline launches, and downloaded files skip counting.

## Updates and offline use

Browser tabs check for a new release each time you open or reload the page. An installed Home Screen app keeps a separate copy and updates only when you press **? → Check for updates and install** (never reloading mid-run). Use `Ctrl+S`, `⌘S`, or **? → Download offline HTML** to save a fixed standalone copy.

## Development

Use Node.js 22.15+ or 24+ and Git. Run from the project root:

```sh
node tools/icons.mjs
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/preview.mjs
```

Open [the preview](http://127.0.0.1:4173/).

## Author and license

I write under the pen name TaiOne, which sounds like Taiwan. If these little tools make your day a bit easier, I hope they’ll bring Taiwan a little closer to your heart.

[MIT License](LICENSE) · [Handoff](docs/HANDOFF.md)
