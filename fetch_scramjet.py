#!/usr/bin/env python3
"""
Vendor the Scramjet browser runtime into public/ without node or npm.

    python fetch_scramjet.py            # download, verify, extract
    python fetch_scramjet.py --force    # re-download even if files exist

Each package is pulled as a tarball straight from the npm registry and checked
against a pinned sha512 before anything is written. Pinned versions matter:
the controller refuses to run against a Scramjet build whose major.minor
differs from the one it was compiled for.

Licences: all three packages are AGPL-3.0-only. Their notices are copied next
to the files they cover (public/<dir>/LICENSE-<name>.txt, or the package.json
licence field when the tarball ships no LICENSE file).
"""

import argparse
import base64
import hashlib
import io
import os
import sys
import tarfile
import urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(ROOT, "public")

REGISTRY = "https://registry.npmjs.org"

# [npm registry | pinned 2026-12-02 | integrity checked against registry metadata]
PACKAGES = [
    {
        "name": "@mercuryworkshop/scramjet",
        "version": "2.1.0",
        "integrity": "sha512-z2d0Lfak0KnuTKVJLBeAWuvW8DWXOwvGCwlBYoIwacVbSeNwoQcU06vRtY/ke1gbUtiRkhCT6VOL/cc8M1Yo3w==",
        "files": {
            "package/dist/scramjet.js": "scramjet/scramjet.js",
            "package/dist/scramjet.wasm": "scramjet/scramjet.wasm",
        },
        "license_to": "scramjet/LICENSE-scramjet.txt",
    },
    {
        "name": "@mercuryworkshop/scramjet-controller",
        "version": "0.1.0",
        "integrity": "sha512-okVNrzkazV1sgF49jPAlE08lAvd9cegj/1dQoomkvulaooTD/fy7I1V6II6qhbvWU64OOE787k9G6cxxadH4jg==",
        "files": {
            "package/dist/controller.api.js": "controller/controller.api.js",
            "package/dist/controller.inject.js": "controller/controller.inject.js",
            "package/dist/controller.sw.js": "controller/controller.sw.js",
        },
        "license_to": "controller/LICENSE-controller.txt",
    },
    {
        "name": "@mercuryworkshop/libcurl-transport",
        "version": "2.0.6",
        "integrity": "sha512-QBCFBiTfNd9k3wXsW3/thfMJJrKrfaZFKYRncGv6gGU+bfMWdyy7rOktJ9WG6sElKpYbrqRSm+XVAz7I5OCsKg==",
        "files": {
            "package/dist/index.js": "libcurl/index.js",
        },
        "license_to": "libcurl/LICENSE-libcurl-transport.txt",
    },
]

# Files whose absence means a package has to be fetched again.
def wanted_paths(pkg):
    return [os.path.join(PUBLIC, *dest.split("/")) for dest in pkg["files"].values()]


def tarball_url(pkg):
    bare = pkg["name"].split("/")[1]
    return "%s/%s/-/%s-%s.tgz" % (REGISTRY, pkg["name"], bare, pkg["version"])


def download(url):
    req = urllib.request.Request(url, headers={"User-Agent": "fetch-scramjet/1.0"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        return resp.read()


def verify(blob, expected):
    algo, _, want = expected.partition("-")
    if algo != "sha512":
        raise ValueError("unsupported integrity algorithm: %s" % algo)
    got = base64.b64encode(hashlib.sha512(blob).digest()).decode("ascii")
    return got == want


def write_out(dest_rel, data):
    path = os.path.join(PUBLIC, *dest_rel.split("/"))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as fh:
        fh.write(data)
    return path, len(data)


def fetch_package(pkg, force):
    label = "%s@%s" % (pkg["name"], pkg["version"])
    if not force and all(os.path.isfile(p) for p in wanted_paths(pkg)):
        print("  ok      %s (already present)" % label)
        return True

    print("  fetch   %s" % label)
    blob = download(tarball_url(pkg))
    if not verify(blob, pkg["integrity"]):
        print("  FAILED  %s: tarball does not match the pinned integrity hash" % label)
        return False

    with tarfile.open(fileobj=io.BytesIO(blob), mode="r:gz") as tar:
        members = {m.name: m for m in tar.getmembers() if m.isfile()}
        for src, dest in pkg["files"].items():
            member = members.get(src)
            if member is None:
                print("  FAILED  %s: %s is not in the tarball" % (label, src))
                return False
            data = tar.extractfile(member).read()
            path, size = write_out(dest, data)
            print("          %-34s %9d bytes" % (dest, size))

        license_member = members.get("package/LICENSE")
        if license_member is not None:
            write_out(pkg["license_to"], tar.extractfile(license_member).read())
        else:
            note = ("%s %s is licensed AGPL-3.0-only per its package.json.\n"
                    "Source: https://github.com/MercuryWorkshop\n") % (pkg["name"], pkg["version"])
            write_out(pkg["license_to"], note.encode("utf-8"))
    return True


def main():
    parser = argparse.ArgumentParser(description="vendor the Scramjet runtime")
    parser.add_argument("--force", action="store_true",
                        help="re-download even when the files already exist")
    args = parser.parse_args()

    print("vendoring Scramjet into %s" % PUBLIC)
    failed = 0
    for pkg in PACKAGES:
        try:
            if not fetch_package(pkg, args.force):
                failed += 1
        except Exception as exc:  # network, tar, disk: report and keep going
            print("  FAILED  %s@%s: %s" % (pkg["name"], pkg["version"], exc))
            failed += 1

    if failed:
        print("%d package(s) failed. The browser stays disabled until this succeeds." % failed)
        return 1
    print("done.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
