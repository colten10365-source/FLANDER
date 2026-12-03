#!/usr/bin/env python3
"""
Build data/games.json from the public gn-math mirrors.

Three public repos carry the pieces:

    gn-math/html    - one playable HTML wrapper per game id
    gn-math/covers  - one <id>.png cover per game id
    gn-math/assets  - per-id folders for the games that ship their own files

Two facts decided the design, both measured against the live hosts:

  * jsDelivr returns 403 for every gn-math path, so nothing can be embedded
    from the CDN. Wrappers are therefore downloaded into public/g/ and served
    by this project's own server, which sends them as text/html.
  * raw.githubusercontent.com serves the covers as real image/png, so cover
    art stays remote and costs no disk.

The repo that held the id -> name table is gone (GitHub answers 451), so each
title is derived here, in this order, and tagged with the rule that produced it:

    1. <title> of assets/<id>/index.html, cleaned
    2. <title> of the wrapper itself, cleaned
    3. the game slug in the wrapper's <base href="...cdn.../<slug>/">
    4. "Game <id>"

Listings and resolved names are cached under data/, so a second run is cheap.

    python import_games.py                  # wrappers + covers + names
    python import_games.py --limit 40       # quick trial run
    python import_games.py --with-assets    # also mirror the asset folders
    python import_games.py --refresh        # ignore every cache
"""

import argparse
import json
import os
import re
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "data")
PUBLIC = os.path.join(ROOT, "public")
GAME_DIR = os.path.join(PUBLIC, "g")
ASSET_DIR = os.path.join(PUBLIC, "ga")
CATALOG = os.path.join(DATA, "games.json")
CACHE = os.path.join(DATA, "import-cache.json")

GH_API = "https://api.github.com/repos/gn-math"
RAW = "https://raw.githubusercontent.com/gn-math"

UA = {"User-Agent": "flander-importer"}

# Wrapper variants, most-patched first: the "-fix" copies are the ones upstream
# added after the plain file stopped working.
VARIANT_ORDER = ["-fix2", "-fix", ""]

TITLE_RE = re.compile(r"<title[^>]*>([^<]{1,120})</title>", re.IGNORECASE)

# A wrapper's <base href> points at wherever the game really lives. The name is
# the last meaningful segment of that path, or the host repo when the path is
# empty: ".../web-ports/untitled-goose-game@main/" and
# ".../bulbasaurchat.github.io@main/games/dadish/" both name the game.
BASE_HREF_RE = re.compile(r'base\s+href="([^"]+)"', re.IGNORECASE)
GH_PATH_RE = re.compile(
    r'https://(?:cdn\.jsdelivr\.net/gh|rawcdn\.githack\.com|raw\.githack\.com)/'
    r'(?!gn-math/)([^/"\'\s]+)/([^/@"\'\s]+)(?:@[^/"\'\s]+)?/([^"\'\s>]*)',
    re.IGNORECASE,
)
SWF_RE = re.compile(r'([A-Za-z0-9_\-]{3,40})\.swf', re.IGNORECASE)
GN_ASSET_RE = re.compile(
    r'https://cdn\.jsdelivr\.net/gh/gn-math/assets@[^/"\']+/(\d+)/',
    re.IGNORECASE,
)

# Path segments that name a folder, never a game.
GENERIC_SEGMENTS = {
    "games", "game", "src", "dist", "build", "public", "html", "assets",
    "main", "master", "files", "uploads", "jogos", "storage", "static",
    "data", "web", "www", "app", "apps", "play", "content", "media", "v1",
    "v2", "swf", "swfs", "flash", "unity", "io", "docs", "site", "index",
    "templatedata", "streamingassets", "texture", "textures", "img", "images",
    "image", "icon", "icons", "fonts", "font", "bin", "lib", "libs", "js",
    "css", "wasm", "ruffle", "player", "release", "releases", "output",
}

# Noise that rides along on a slug or a file name.
SLUG_NOISE = re.compile(
    r"\b(html5?|unblocked|poki|webgl|final|release|new|port|ported|fixed|fix|"
    r"beta|demo|full|online|free|web|itch)\b",
    re.IGNORECASE,
)

JUNK_TITLES = {
    "", "index", "game", "games", "html5", "html", "document", "untitled",
    "ruffle player", "ruffle", "unity webgl player", "webgl", "main",
    "html5 game", "gamemaker", "godot engine", "construct 3", "play",
    "new project", "my game",
}

CLEAN_PREFIXES = ["unity webgl player |", "unity web player |", "ruffle |"]


# --------------------------------------------------------------------------
# plumbing
# --------------------------------------------------------------------------

def fetch(url, timeout=25, binary=False):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
    return raw if binary else raw.decode("utf-8", "replace")


def fetch_json(url, timeout=60):
    return json.loads(fetch(url, timeout=timeout))


def cached_json(name, builder, refresh):
    path = os.path.join(DATA, name)
    if not refresh and os.path.isfile(path):
        try:
            with open(path, "r", encoding="utf-8") as fh:
                return json.load(fh)
        except (OSError, ValueError):
            pass
    value = builder()
    os.makedirs(DATA, exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(value, fh)
    return value


def repo_tree(repo):
    """Every blob path in a repo, from one API call."""
    data = fetch_json("%s/%s/git/trees/main?recursive=1" % (GH_API, repo))
    paths = [n["path"] for n in data.get("tree", []) if n.get("type") == "blob"]
    if data.get("truncated"):
        print("  warning: %s listing was truncated by GitHub" % repo)
    return paths


# --------------------------------------------------------------------------
# listings
# --------------------------------------------------------------------------

def html_index(refresh):
    paths = cached_json("tree-html.json", lambda: repo_tree("html"), refresh)
    by_id = {}
    for path in paths:
        if "/" in path:
            continue
        m = re.match(r"^(\d+)(-fix2|-fix)?\.html$", path)
        if not m:
            continue
        gid, variant = m.group(1), m.group(2) or ""
        rank = VARIANT_ORDER.index(variant)
        current = by_id.get(gid)
        if current is None or rank < current[0]:
            by_id[gid] = (rank, path)
    return {gid: name for gid, (_, name) in by_id.items()}


def cover_index(refresh):
    paths = cached_json("tree-covers.json", lambda: repo_tree("covers"), refresh)
    out = set()
    for path in paths:
        m = re.match(r"^(\d+)\.png$", path)
        if m:
            out.add(m.group(1))
    return out


def asset_index(refresh):
    """id -> [paths inside that id's folder]."""
    paths = cached_json("tree-assets.json", lambda: repo_tree("assets"), refresh)
    out = {}
    for path in paths:
        m = re.match(r"^(\d+)/(.+)$", path)
        if m:
            out.setdefault(m.group(1), []).append(path)
    return out


# --------------------------------------------------------------------------
# titles
# --------------------------------------------------------------------------

def clean_title(raw):
    text = " ".join((raw or "").split())
    low = text.lower()
    for prefix in CLEAN_PREFIXES:
        if low.startswith(prefix):
            text = text[len(prefix):].strip()
            low = text.lower()
    text = text.strip(" -|–—")
    if text.lower() in JUNK_TITLES or len(text) < 2:
        return None
    if not re.search(r"[A-Za-z]", text):          # punctuation or digits only
        return None
    return text[:60]


def slug_to_title(slug):
    text = urllib.parse.unquote(str(slug or ""))
    text = text.split("@")[0]                     # drop a pinned commit/tag
    if re.fullmatch(r"[0-9a-f]{12,}", text):      # a bare commit sha
        return None
    text = re.sub(r"\.(github\.io|html?|swf|js|css)$", "", text, flags=re.IGNORECASE)
    # thisIsAName -> this Is A Name, before separators collapse
    text = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", text)
    # split letters from trailing digits, but keep v2 / v1.2 style suffixes whole
    text = re.sub(r"(?<=[A-Za-z]{2})(?<![Vv])(?=\d)", " ", text)
    text = re.sub(r"[-_.+%]+", " ", text)
    text = SLUG_NOISE.sub(" ", text)
    text = re.sub(r"\s+", " ", text).strip()
    if not text or text.isdigit() or text.lower() in JUNK_TITLES or len(text) < 2:
        return None
    if len(text) > 42 and " " not in text:        # a hash-looking blob
        return None
    words = []
    for word in text.split(" "):
        if re.fullmatch(r"v?\d+(\.\d+)*", word):
            words.append(word)
        elif word.isupper() and len(word) <= 4:
            words.append(word)
        else:
            words.append(word[:1].upper() + word[1:])
    out = " ".join(words)[:60].strip(" '\"`;:,.|&!-")
    if not out or not re.search(r"[A-Za-z]", out):
        return None
    if re.search(r"[^A-Za-z0-9 '&:!.\-]", out):   # picked up code, not a name
        return None
    return out


def name_from_path(repo, path):
    """Best name inside one third-party CDN path."""
    segments = [s for s in (path or "").split("/") if s]
    for segment in reversed(segments):
        if "." in segment and not segment.lower().endswith(".swf"):
            continue                              # a file, not a folder
        if segment.lower() in GENERIC_SEGMENTS:
            continue
        if re.fullmatch(r"[0-9a-f]{10,}", segment.lower()):
            continue                              # a commit sha
        title = slug_to_title(segment)
        if title:
            return title
    return slug_to_title(repo)


def title_from_html(html):
    """Walk every naming signal in a wrapper, best first."""
    m = BASE_HREF_RE.search(html)
    if m:
        href = m.group(1)
        gh = GH_PATH_RE.match(href)
        if gh:
            title = name_from_path(gh.group(2), gh.group(3))
            if title:
                return title, "base-href"
        tail = [s for s in href.split("/") if s and "." not in s]
        if tail:
            title = name_from_path("", "/".join(tail))
            if title:
                return title, "base-href"

    swfs = SWF_RE.findall(html)
    if swfs:
        title = slug_to_title(swfs[0])
        if title:
            return title, "swf-name"

    for repo_owner, repo_name, path in GH_PATH_RE.findall(html):
        if repo_name.lower() in ("ruffle", "framework"):
            path_title = name_from_path("", path)
            if path_title:
                return path_title, "cdn-path"
            continue
        title = name_from_path(repo_name, path)
        if title:
            return title, "cdn-path"

    return None, None


def title_from_assets(gid, asset_paths):
    for path in asset_paths or []:
        tail = path.split("/", 1)[1]
        if tail.lower() != "index.html":
            continue
        try:
            html = fetch("%s/assets/main/%s" % (RAW, path), timeout=20)
        except (urllib.error.URLError, urllib.error.HTTPError, OSError):
            return None
        m = TITLE_RE.search(html)
        return clean_title(m.group(1)) if m else None
    return None


# --------------------------------------------------------------------------
# per-game work
# --------------------------------------------------------------------------

def derive_title(gid, html, asset_paths):
    """(title, rule) for one game, best signal first."""
    if asset_paths:
        title = title_from_assets(gid, asset_paths)
        if title:
            return title, "assets-title"

    m = TITLE_RE.search(html)
    if m:
        title = clean_title(m.group(1))
        if title:
            return title, "wrapper-title"

    title, how = title_from_html(html)
    if title:
        return title, how

    return "Game %s" % gid, "fallback"


def process_game(gid, wrapper, asset_paths, mirror_assets):
    """Download the wrapper, name it, rewrite its gn-math asset links."""
    try:
        html = fetch("%s/html/main/%s" % (RAW, wrapper), timeout=30)
    except (urllib.error.URLError, urllib.error.HTTPError, OSError) as exc:
        return {"id": gid, "error": str(exc)}

    needs = sorted(set(GN_ASSET_RE.findall(html)))
    title, how = derive_title(gid, html, asset_paths)

    if mirror_assets and needs:
        html = GN_ASSET_RE.sub(lambda m: "../ga/%s/" % m.group(1), html)

    os.makedirs(GAME_DIR, exist_ok=True)
    with open(os.path.join(GAME_DIR, "%s.html" % gid), "w", encoding="utf-8") as fh:
        fh.write(html)

    return {"id": gid, "title": title, "how": how, "needs": needs, "error": None}


def mirror_asset_folder(gid, paths, cap_bytes):
    """Copy one asset folder into public/ga/<id>/. Returns bytes written."""
    written = 0
    for path in paths:
        tail = path.split("/", 1)[1]
        dest = os.path.join(ASSET_DIR, gid, *tail.split("/"))
        if os.path.isfile(dest):
            written += os.path.getsize(dest)
            continue
        try:
            blob = fetch("%s/assets/main/%s" % (RAW, path), timeout=60, binary=True)
        except (urllib.error.URLError, urllib.error.HTTPError, OSError):
            continue
        if written + len(blob) > cap_bytes:
            return -1
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest, "wb") as fh:
            fh.write(blob)
        written += len(blob)
    return written


# --------------------------------------------------------------------------
# catalog
# --------------------------------------------------------------------------

def builtin_games():
    if not os.path.isfile(CATALOG):
        return []
    try:
        with open(CATALOG, "r", encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        return []
    out = []
    for game in data.get("games", []):
        if str(game.get("src", "")).startswith("games/"):
            game["source"] = "built-in"
            out.append(game)
    return out


def load_cache(refresh):
    if refresh or not os.path.isfile(CACHE):
        return {}
    try:
        with open(CACHE, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return {}


def main():
    parser = argparse.ArgumentParser(description="Import the gn-math catalog")
    parser.add_argument("--limit", type=int, default=0, help="only import N ids")
    parser.add_argument("--workers", type=int, default=12)
    parser.add_argument("--refresh", action="store_true", help="ignore every cache")
    parser.add_argument("--with-assets", action="store_true",
                        help="also mirror the per-id asset folders (large)")
    parser.add_argument("--asset-cap-mb", type=int, default=120,
                        help="skip an asset folder bigger than this")
    parser.add_argument("--rename", action="store_true",
                        help="re-derive titles from the wrappers already on disk")
    args = parser.parse_args()

    builtins = builtin_games()

    print("listing gn-math/html ...")
    wrappers = html_index(args.refresh)
    print("  %d playable ids" % len(wrappers))

    print("listing gn-math/covers ...")
    try:
        covers = cover_index(args.refresh)
    except (urllib.error.HTTPError, urllib.error.URLError, OSError, ValueError) as exc:
        print("  covers listing failed (%s) - cards fall back to icons" % exc)
        covers = set()
    print("  %d covers" % len(covers))

    print("listing gn-math/assets ...")
    try:
        assets = asset_index(args.refresh)
    except (urllib.error.HTTPError, urllib.error.URLError, OSError, ValueError) as exc:
        print("  assets listing failed (%s) - titles come from the wrapper" % exc)
        assets = {}
    print("  %d asset folders" % len(assets))

    ids = sorted(wrappers.keys(), key=lambda s: int(s))
    if args.limit:
        ids = ids[:args.limit]

    cache = load_cache(args.refresh)

    if args.rename:
        print("re-deriving titles from local wrappers ...")
        changed = 0
        for gid in ids:
            local = os.path.join(GAME_DIR, "%s.html" % gid)
            if not os.path.isfile(local):
                continue
            with open(local, "r", encoding="utf-8") as fh:
                html = fh.read()
            title, how = derive_title(gid, html, assets.get(gid))
            entry = cache.setdefault(gid, {"needs": sorted(set(GN_ASSET_RE.findall(html)))})
            if entry.get("title") != title:
                changed += 1
            entry["title"] = title
            entry["how"] = how
        os.makedirs(DATA, exist_ok=True)
        with open(CACHE, "w", encoding="utf-8") as fh:
            json.dump(cache, fh, indent=1, sort_keys=True)
        print("  %d titles changed" % changed)
        todo = []
    else:
        todo = [g for g in ids if g not in cache
                or not os.path.isfile(os.path.join(GAME_DIR, "%s.html" % g))]
        print("fetching %d wrappers (%d already local) ..." % (len(todo), len(ids) - len(todo)))

    done = [0]
    started = time.time()

    def work(gid):
        info = process_game(gid, wrappers[gid], assets.get(gid), args.with_assets)
        done[0] += 1
        if done[0] % 25 == 0:
            rate = done[0] / max(0.001, time.time() - started)
            print("  %d/%d  (%.1f/s)" % (done[0], len(todo), rate))
        return info

    failures = []
    if todo:
        with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
            for info in pool.map(work, todo):
                if info.get("error"):
                    failures.append(info)
                    continue
                cache[info["id"]] = {
                    "title": info["title"],
                    "how": info["how"],
                    "needs": info["needs"],
                }
        os.makedirs(DATA, exist_ok=True)
        with open(CACHE, "w", encoding="utf-8") as fh:
            json.dump(cache, fh, indent=1, sort_keys=True)

    mirrored, skipped = set(), set()
    if args.with_assets:
        wanted = set()
        for gid in ids:
            wanted.update((cache.get(gid) or {}).get("needs") or [])
        wanted = {g for g in wanted if g in assets}
        print("mirroring %d asset folders ..." % len(wanted))
        cap = args.asset_cap_mb * 1024 * 1024
        for n, gid in enumerate(sorted(wanted, key=lambda s: int(s)), 1):
            size = mirror_asset_folder(gid, assets[gid], cap)
            if size < 0:
                skipped.add(gid)
                shutil.rmtree(os.path.join(ASSET_DIR, gid), ignore_errors=True)
                print("  [%d/%d] %s skipped (over %d MB)" % (n, len(wanted), gid, args.asset_cap_mb))
            else:
                mirrored.add(gid)
                print("  [%d/%d] %s  %.1f MB" % (n, len(wanted), gid, size / 1048576.0))

    games = list(builtins)
    counts, broken = {}, 0
    for gid in ids:
        info = cache.get(gid)
        if not info:
            continue
        local = os.path.join(GAME_DIR, "%s.html" % gid)
        if not os.path.isfile(local):
            continue
        needs = info.get("needs") or []
        unmet = [n for n in needs if n not in mirrored]
        if unmet:
            broken += 1
        counts[info["how"]] = counts.get(info["how"], 0) + 1
        games.append({
            "id": "gn-%s" % gid,
            "title": info["title"],
            "category": "needs files" if unmet else "imported",
            "emoji": "\U0001F3AE",
            "accent": "#8b7bff",
            "blurb": "",
            "src": "g/%s.html" % gid,
            "cover": ("%s/covers/main/%s.png" % (RAW, gid)) if gid in covers else "",
            "source": "gn-math",
        })

    catalog = {
        "categories": sorted({g.get("category", "arcade") for g in games}),
        "games": games,
        "external": [],
        "generated": time.strftime("%Y-%m-%d %H:%M:%S"),
    }

    os.makedirs(DATA, exist_ok=True)
    with open(CATALOG, "w", encoding="utf-8") as fh:
        json.dump(catalog, fh, indent=1, ensure_ascii=False)

    print("\nwrote %s" % CATALOG)
    print("  %d games total (%d built-in, %d imported)"
          % (len(games), len(builtins), len(games) - len(builtins)))
    for how in sorted(counts):
        print("  names from %-14s %d" % (how, counts[how]))
    if broken:
        print("  %d imported games still want asset folders "
              "(run again with --with-assets)" % broken)
    if skipped:
        print("  %d asset folders skipped for size: %s"
              % (len(skipped), ", ".join(sorted(skipped))))
    if failures:
        print("  %d wrappers failed to download" % len(failures))
    return 0


if __name__ == "__main__":
    sys.exit(main())
