#!/usr/bin/env bash
#
# fetch-kz-snapshot.sh — (re)generate data/kz-products.json
#
# One-time / maintenance script. NOT part of the app runtime — it never runs on
# a user's device. Run it from anywhere; it writes relative to the repo root.
#
# What it does:
#   1. Pages through the Open Food Facts search API for all products tagged
#      with country "Kazakhstan" (public API, no key required).
#   2. Normalizes each product into the exact shape js/api.js uses at runtime
#      (minus `image` — no images in the snapshot, keeps it small).
#   3. Writes a flat JSON object keyed by barcode to data/kz-products.json.
#
# Politeness: sleeps between requests (SLEEP env var, default 2s) and backs
# off automatically on HTTP 429. OFF search API is rate-limited to ~10 req/min,
# so if you see 429 waits, that's normal — just let it run.
#
# Recommended cadence: monthly. After regenerating:
#   git add data/kz-products.json && git commit -m "refresh KZ snapshot" && git push
# and bump CACHE_VERSION in sw.js so installed clients re-download the snapshot.
#
# Usage:
#   ./tools/fetch-kz-snapshot.sh            # default 2s between pages
#   SLEEP=6 ./tools/fetch-kz-snapshot.sh    # gentler pacing, avoids 429 entirely
#
# If the OFF search API is flaky (503s), just re-run the script: fetched pages
# are cached in a work dir and are not re-downloaded within the same day.
#
set -euo pipefail
cd "$(dirname "$0")/.."

OUT="data/kz-products.json"
BASE="https://world.openfoodfacts.org/api/v2/search"
FIELDS="code,product_name,brands,nutriscore_grade,nova_group,additives_tags,nutrient_levels"
UA="TazaScan-Snapshot/1.0 (one-time snapshot script; https://github.com/openfoodfacts)"
SLEEP="${SLEEP:-2}"
MAX_PAGES=500          # sanity cap
MAX_CONSEC_FAIL=10     # abort after this many consecutive hard failures
FAIL_WAIT=60           # seconds to wait after a 5xx/429 before retrying

# Resumable page cache (per-day, so a monthly refresh never reuses stale pages).
TMP_DIR="${SNAPSHOT_CACHE_DIR:-${TMPDIR:-/tmp}/taza-kz-snapshot-$(date +%Y%m%d)}"
mkdir -p "$TMP_DIR"

# Loop until the API's own total `count` is exhausted. (OFF pagination can
# return slightly fewer than page_size on a middle page, so "fewer than 100
# returned" alone would stop too early; it is kept only as a fallback when
# the API omits `count`.)
page=1
fails=0
total_pages=0
while [ "$page" -le "$MAX_PAGES" ]; do
  pfile="$TMP_DIR/page_$(printf '%03d' "$page").json"

  if [ ! -s "$pfile" ]; then
    url="${BASE}?countries_tags_en=kazakhstan&fields=${FIELDS}&page_size=100&page=${page}"
    printf 'page %d ... ' "$page"
    http_code="$(curl -sS -m 90 -o "$pfile" -w '%{http_code}' -H "User-Agent: $UA" "$url" || echo 000)"

    if [ "$http_code" != "200" ]; then
      fails=$((fails + 1))
      echo "HTTP $http_code — retry in ${FAIL_WAIT}s ($fails/$MAX_CONSEC_FAIL)"
      rm -f "$pfile"
      [ "$fails" -ge "$MAX_CONSEC_FAIL" ] && { echo "too many failures, aborting (fetched pages are kept in $TMP_DIR — just re-run)"; exit 1; }
      sleep "$FAIL_WAIT"
      continue
    fi
    # Guard against an HTML error page sneaking through with HTTP 200.
    if ! python3 -c 'import json,sys; json.load(open(sys.argv[1]))' "$pfile" 2>/dev/null; then
      fails=$((fails + 1))
      echo "invalid JSON — retry in ${FAIL_WAIT}s ($fails/$MAX_CONSEC_FAIL)"
      rm -f "$pfile"
      [ "$fails" -ge "$MAX_CONSEC_FAIL" ] && { echo "too many failures, aborting"; exit 1; }
      sleep "$FAIL_WAIT"
      continue
    fi
    freshly_fetched=1
  else
    printf 'page %d ... (cached) ' "$page"
    freshly_fetched=0
  fi
  fails=0

  read -r n total_count <<EOF2
$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(len(d.get("products",[])), d.get("count") or 0)' "$pfile")
EOF2
  if [ "$total_pages" -eq 0 ] && [ "$total_count" -gt 0 ]; then
    total_pages=$(( (total_count + 99) / 100 ))
    echo "got $n products (total: $total_count -> $total_pages pages)"
  else
    echo "got $n products"
  fi

  if [ "$n" -eq 0 ]; then break; fi
  if [ "$total_pages" -gt 0 ]; then
    [ "$page" -ge "$total_pages" ] && break
  else
    [ "$n" -lt 100 ] && break   # fallback when the API returned no count
  fi
  page=$((page + 1))
  [ "$freshly_fetched" -eq 1 ] && sleep "$SLEEP"
done

# Merge all pages into the normalized snapshot (same shape as js/api.js).
python3 - "$TMP_DIR" "$OUT" <<'PY'
import glob, json, os, sys

tmp_dir, out_path = sys.argv[1], sys.argv[2]
GRADES = ("a", "b", "c", "d", "e")
LEVEL_KEYS = ("fat", "saturated-fat", "sugars", "salt")
LEVEL_VALS = ("low", "moderate", "high")

products = {}
for path in sorted(glob.glob(os.path.join(tmp_dir, "page_*.json"))):
    with open(path) as fh:
        data = json.load(fh)
    for p in data.get("products", []):
        code = str(p.get("code", "")).strip()
        if not code.isdigit():
            continue
        additives = []
        for tag in p.get("additives_tags") or []:
            # "en:e330" -> "E330"
            a = str(tag).split(":")[-1].upper()
            if a.startswith("E") and a[1:2].isdigit():
                additives.append(a)
        ns = p.get("nutriscore_grade")
        ns = ns if ns in GRADES else None
        try:
            nova = int(p.get("nova_group"))
            nova = nova if nova in (1, 2, 3, 4) else None
        except (TypeError, ValueError):
            nova = None
        lv = p.get("nutrient_levels") or {}
        levels = {k: lv[k] for k in LEVEL_KEYS if lv.get(k) in LEVEL_VALS}

        entry = {}
        name = (p.get("product_name") or "").strip()
        brand = (p.get("brands") or "").strip()
        if name:
            entry["name"] = name
        if brand:
            entry["brand"] = brand
        if ns:
            entry["nutriscore"] = ns
        if nova:
            entry["nova"] = nova
        if additives:
            entry["additives"] = additives
        if levels:
            entry["levels"] = levels
        products[code] = entry

with open(out_path, "w") as fh:
    json.dump(products, fh, ensure_ascii=False, separators=(",", ":"))

size = os.path.getsize(out_path)
# Spec: if the snapshot exceeds 5 MB, strip `levels` to shrink it.
if size > 5 * 1024 * 1024:
    for entry in products.values():
        entry.pop("levels", None)
    with open(out_path, "w") as fh:
        json.dump(products, fh, ensure_ascii=False, separators=(",", ":"))
    size = os.path.getsize(out_path)
    print("snapshot exceeded 5 MB -> stripped nutrient levels")

print(f"{len(products)} products -> {out_path} ({size} bytes)")
PY

echo "Done. Commit data/kz-products.json and bump CACHE_VERSION in sw.js."
