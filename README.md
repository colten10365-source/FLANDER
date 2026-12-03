# flander

A game hub with a live chat, served by one Python file. No npm, no build step,
no dependencies — Python 3.8 or newer is the whole requirement.

## Run it

```powershell
python server.py
```

Then open <http://localhost:8080>.

To let other machines on the same network in:

```powershell
python server.py --host 0.0.0.0 --port 8080
```

## What is in it

* **842 games.** Eight are written from scratch and live in `public/games/`.
  The other 834 are imported from the public `gn-math` mirrors (see below).
* **Live chat.** Pick a name, talk. Server-sent events push messages, so there
  is no polling and no websocket library. History is the last 200 messages,
  kept in memory — restarting the server clears it.
* **Hub UI.** Glossy monochrome shell — black on black, glass panels, rim light
  and a sheen sweep on hover. Search (`/` focuses it), category filter, sort,
  favourites and recently-played in `localStorage`, a shuffle button,
  deep links (`#play/<id>`), infinite scroll, fullscreen, and a phone layout.
* **A settings panel** (the gear, top right) that drives all of it live.

### Settings

Everything is stored in `localStorage` under `flander.settings` and applied as a
custom property or a `data-` attribute on `<html>`, so nothing needs a reload.
Anything saved under the old `nova.*` keys is carried over on first load.

| Group | Controls |
|---|---|
| Look | dark/light mode, accent (mono, nova, sunset, ice), gloss strength, motion on/off, corner rounding |
| Catalog | card size, compact cards, cover art on/off, cover colour (drag to 0 for fully monochrome art), hide broken games, opening view, default sort, tiles per scroll batch |
| Chat | open on load, auto-join with the saved name, timestamps, sound |
| Your data | clear favourites, clear recent |

The footer exports every setting plus your favourites and recent list to a JSON
file, imports one back, or resets everything to defaults.

Mono is the default accent, so the whole site stays black and white until you
pick another one.

### The built-in games

| Game | Controls |
|---|---|
| Neon Snake | arrows / WASD, swipe on touch |
| Blockfall | arrows, up rotates, space hard drops |
| 2048 | arrows / WASD, swipe |
| Brick Buster | mouse or arrows, space launches |
| Jet Dodge | space / click / tap |
| Minefield | left click reveals, right click flags |
| Volley | mouse or W/S, first to 7 |
| Match Grid | click to flip |

`P` pauses and `R` restarts in every game that has a loop.

## The browser

The **Browser** entry in the sidebar opens a tabbed browser inside the hub,
powered by [Scramjet](https://github.com/MercuryWorkshop/scramjet) 2.1.0. Each
tab is a Scramjet frame: pages are fetched through a service worker, the
controller, libcurl.js (TLS runs in the page) and a Wisp relay.

* Address bar takes a URL, a bare hostname, or a search. Search engine is
  picked next to it (DuckDuckGo, Google, Bing, Brave) and remembered.
* Tabs, back, forward, reload, new-tab page, fullscreen. `Ctrl+L` focuses the
  address bar. `#browser` deep-links to it.
* Nothing loads until the first visit to the view.

Requirements and limits:

* **Service workers need `https` or `localhost`.** `http://localhost:8080` works.
  `http://192.168.x.x:8080` does not, so with `--host 0.0.0.0` the browser view
  only works for people on the host machine, or behind an https front.
* Python's `server.py` hosts the relay itself at `/wisp/` (`wisp.py`, standard
  library, Wisp v1). It rejects other origins. When the hub is shared
  (`--host 0.0.0.0`) it also refuses loopback, LAN and other non-public
  destinations; pass `--wisp-allow-private` to lift that. Bound to 127.0.0.1
  nothing is blocked. Every refusal and failed dial prints a `wisp:` line in
  the console, which is where to look when a page shows error code 7.
* The runtime is vendored in `public/scramjet/`, `public/controller/` and
  `public/libcurl/`. `python fetch_scramjet.py` re-downloads it from the npm
  registry against pinned sha512 hashes (`--force` to overwrite). All three
  packages are AGPL-3.0-only; licence notices sit beside the files.
* The relay resolves names with the system resolver first and falls back to
  public DNS (1.1.1.1, then 8.8.8.8, plain UDP) when the system answer is
  missing, loopback or `0.0.0.0` (hosts-file blockers, filtered DNS).
* **Run connection check** on the browser's start page dials Google,
  DuckDuckGo and Wikipedia from the server and prints the DNS answers and
  result for each. Run it first when a page shows "error code 7".
* Verified in headless Edge: Wikipedia, DuckDuckGo, Google and YouTube home
  pages each load in a tab. Logins and video playback are untested.

## Opening the site

1. **Decoy.** Every load starts on a fake IXL page (tab title and icon match).
   **Ctrl+Shift+7** switches to the real site; press it again to switch back.
   It also works while focus is inside a game or a browser tab. Turn the decoy
   off in Settings, Cloak. The lock is not remembered between loads.
2. **First run.** A new visitor accepts the terms of service (one checkbox),
   then picks mode, accent and tab disguise, then lands on **Home**.
3. **Navigation.** The top bar has Games, Browser and More (Favourites,
   Built-in). Recent lives in Settings, Your data. The brand mark goes Home.

## Ads and premium

Google AdSense (`ca-pub-7903764541384206`) loads on every page until the
browser redeems a code. Settings, Info, Premium takes the code.

* 11 single-use codes live in `data/premium-codes.json` (created on first run).
  The server marks a code used the moment it is redeemed.
* The admin code `7177` turns ads off and opens a panel listing every code with
  its status, a Copy button, and Reset to put a used code back in play.
* Six wrong tries from one address lock redemption for a minute.
* "Ads off" is a flag in that browser's localStorage, so a person who edits
  their own storage can switch ads off without a code. Only the code itself is
  enforced server-side.
* AdSense needs your site approved in your account and a real domain. Nothing
  shows on `localhost`.

## Cloak

Settings, Cloak group:

* **Tab disguise** sets the tab title and icon to Google Classroom, IXL or
  Kahoot!. Icons are in `public/cloak/`, fetched from Google's favicon service.
* **Open in about:blank** reopens the site inside a blank window and sends the
  original tab to Google Classroom. **Auto-launch** tries it on every load; the
  browser may hold the pop-up until your first click.

The site's own icon is `public/favicon.svg` (plus `favicon.ico`, `icon-256.png`).

## The importer

```powershell
python import_games.py
```

It writes `data/games.json` and fills `public/g/` with one HTML file per game.
Re-running is cheap: listings and resolved names are cached under `data/`.

Useful flags:

| Flag | What it does |
|---|---|
| `--limit 40` | import only the first 40 ids, for a trial run |
| `--rename` | re-derive every title from the files already on disk, no downloads |
| `--refresh` | ignore every cache and start over |
| `--with-assets` | also mirror the per-id asset folders (large) |
| `--workers 16` | parallel downloads, default 12 |

### Why it works the way it does

Two things were measured against the live hosts before any of this was written:

* **jsDelivr answers 403 for every `gn-math` path.** Nothing can be embedded
  from that CDN, so the wrappers are downloaded into `public/g/` and served by
  this project's own server, which sends them as `text/html`. Serving them
  straight from `raw.githubusercontent.com` does not work: that host sends
  `text/plain` with `nosniff`, so the browser refuses to run them.
* **Cover art is fine to hotlink.** `raw.githubusercontent.com` serves the PNGs
  as real `image/png`, so covers stay remote and cost no disk. A cover that
  fails to load falls back to an icon tile on its own.

### Where the names come from

The repo that held the id-to-name table is gone — GitHub answers 451 for
`gn-math/gn-math.github.io`. Titles are therefore derived from the files
themselves, best signal first, and each one is tagged with the rule that
produced it in `data/import-cache.json`:

| Rule | Count | Source |
|---|---|---|
| `base-href` | 555 | the game folder in the wrapper's `<base href>` |
| `cdn-path` | 113 | any other CDN path in the wrapper |
| `swf-name` | 96 | the `.swf` filename, for the Flash titles |
| `assets-title` | 37 | `<title>` of `assets/<id>/index.html` |
| `wrapper-title` | 1 | `<title>` of the wrapper itself |
| `fallback` | 32 | nothing usable found — named `Game <id>` |

Thirty-two games are still called `Game <id>`, and a derived name is a guess
from a folder name, not an official title. Both are fixed the same way: edit
the `title` field in `data/games.json`. A later `--rename` run would overwrite
that, so make lasting corrections there and skip `--rename`, or correct them in
`data/import-cache.json` instead, which `--rename` reads from.

### Games marked "needs files"

A handful of wrappers load their content from `gn-math/assets`, which the CDN
also blocks. Those are categorised `needs files` and will not run until you
mirror the folders:

```powershell
python import_games.py --with-assets
```

That downloads each required folder into `public/ga/<id>/` and rewrites the
wrapper to point there. Folders over `--asset-cap-mb` (120 MB by default) are
skipped and reported by id.

## Adding your own games

Drop a self-contained HTML file in `public/games/` and add an entry to
`data/games.json`:

```json
{
  "id": "my-game",
  "title": "My Game",
  "category": "arcade",
  "emoji": "🎮",
  "accent": "#5cf2d6",
  "blurb": "one line about it",
  "src": "games/my-game.html",
  "source": "built-in"
}
```

Anything whose `src` starts with `games/` is treated as built-in and is kept
across importer runs. `src` can also be an absolute URL, which is loaded into
the iframe as-is — that only works for hosts that allow framing.

## Layout

```
server.py              HTTP, static files, chat API, SSE stream, /wisp/ route
wisp.py                WebSocket + Wisp v1 relay for the browser
fetch_scramjet.py      vendors the Scramjet runtime into public/
import_games.py        catalog importer
data/games.json        the catalog the UI reads
data/import-cache.json resolved titles, keyed by id
public/index.html      the hub
public/css/style.css   theming and layout
public/js/app.js       catalog browsing, player, chat client
public/js/browser.js   in-site browser: tabs, address bar, Scramjet boot
public/sw.js           Scramjet service worker (must stay at the site root)
public/scramjet/       Scramjet runtime + wasm (vendored)
public/controller/     Scramjet controller + service worker bundle (vendored)
public/libcurl/        libcurl.js Wisp transport (vendored)
public/games/          the eight games written for this project
public/g/              imported wrappers, one per id
public/ga/             mirrored asset folders (only with --with-assets)
```

## Chat limits

Set near the top of `server.py`: 200 messages of history, 300 characters each,
1.2 seconds between messages per client, 45 seconds before a silent client is
dropped. `BLOCKED_WORDS` holds the word filter; it masks rather than rejects.
