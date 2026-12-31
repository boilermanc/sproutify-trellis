"""Read-only Overture Maps Places discovery. Only the worker consumes stdout."""

import json
import re
import sys
from datetime import date
from urllib.parse import urlsplit
from urllib.request import urlopen

import duckdb


CATALOG = "https://stac.overturemaps.org/catalog.json"
TRADES = {
    "landscaping": ("landscaping", "landscape_architect", "lawn_service", "gardener"),
    "painting": ("painting",),
    "home improvement": (
        "contractor", "building_contractor", "altering_and_remodeling_contractor",
        "handyman", "bathroom_remodeling", "kitchen_remodeling", "closet_remodeling",
    ),
}
CATEGORY = {label: trade for trade, labels in TRADES.items() for label in labels}
SHARED_HOSTS = {
    "angi.com", "bbb.org", "bit.ly", "business.site", "facebook.com", "fb.com",
    "goo.gl", "google.com", "homeadvisor.com", "houzz.com", "instagram.com",
    "linkedin.com", "linktr.ee", "maps.app.goo.gl", "nextdoor.com", "pinterest.com",
    "thumbtack.com", "tiktok.com", "twitter.com", "x.com", "yellowpages.com",
    "yelp.com", "youtu.be", "youtube.com",
}


def release_path(version):
    # Only accept the version string, never a URL or SQL from the catalog.
    if not isinstance(version, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}\.[0-9]+", version):
        raise ValueError("Invalid Overture release")
    return f"s3://overturemaps-us-west-2/release/{version}/theme=places/type=place/*.parquet"


def homepage(raw):
    if not isinstance(raw, str) or len(raw) > 2048 or not raw.isascii() or re.search(r"[\x00-\x20\\\x7f]", raw):
        return None
    try:
        url = urlsplit(raw)
        host = url.hostname
    except ValueError:
        return None
    if url.scheme not in ("http", "https") or not host or url.netloc.lower() != host or len(host) > 253:
        return None
    domain = host.removeprefix("www.")
    if not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", domain):
        return None
    if any(domain == site or domain.endswith("." + site) for site in SHARED_HOSTS):
        return None
    if not re.fullmatch(r"/(?:(?:home|index|en|en-us)(?:/|\.html?|\.php)?)?", url.path or "/", re.I):
        return None
    return f"https://{host}/"


def first_homepage(websites):
    for site in websites or []:
        url = homepage(site)
        if url:
            return url
    return None


def candidates(db, path, night, limit):
    # Select one rotating window of distinct homepages in the directory itself.
    # No contact fields are needed. Only the selected sites can supply evidence.
    offset = date.fromisoformat(night).toordinal() * limit
    db.create_function("first_homepage", first_homepage, ["VARCHAR[]"], "VARCHAR", null_handling="special")
    try:
        rows = db.execute(r"""
            WITH local_listings AS MATERIALIZED (
                SELECT websites, taxonomy.primary AS label, confidence
                FROM read_parquet(?)
                WHERE bbox.xmin BETWEEN -84.30 AND -83.90
                  AND bbox.ymin BETWEEN 34.03 AND 34.35
                  AND operating_status = 'open' AND confidence >= 0.70
                  AND brand.names.primary IS NULL AND brand.wikidata IS NULL
                  AND taxonomy.primary IN (SELECT unnest(?))
                  AND len(websites) > 0 AND len(sources) > 0
                  AND NOT list_contains(list_transform(sources, s -> lower(s.dataset)), 'foursquare')
            ), homepages AS MATERIALIZED (
                SELECT first_homepage(websites) AS url, label, confidence FROM local_listings
            ), businesses AS (
                SELECT DISTINCT ON (domain)
                       regexp_replace(url, '^https://(www[.])?', '') AS domain, url, label
                FROM homepages WHERE url IS NOT NULL
                ORDER BY domain, confidence DESC, label, url
            ), numbered AS (
                SELECT url, label, row_number() OVER (ORDER BY domain) - 1 AS position,
                       count(*) OVER () AS total
                FROM businesses
            )
            SELECT url, label FROM numbered
            ORDER BY (position + total - (? % total)) % total
            LIMIT ?
        """, [path, list(CATEGORY), offset, limit]).fetchall()
    finally:
        db.remove_function("first_homepage")
    return [{"website": url, "category": CATEGORY[label]} for url, label in rows]


def discover(night, limit):
    with urlopen(CATALOG, timeout=15) as response:
        path = release_path(json.loads(response.read(512 * 1024))["latest"])
    with duckdb.connect(config={"threads": 4, "memory_limit": "512MB"}) as db:
        db.execute("INSTALL httpfs FROM core; LOAD httpfs; SET s3_region='us-west-2';")
        db.execute("SET http_timeout=30; SET http_retries=1; SET enable_progress_bar=false;")
        return candidates(db, path, night, limit)


if __name__ == "__main__":
    try:
        print(json.dumps(discover(sys.argv[1], int(sys.argv[2])), separators=(",", ":")))
    except Exception:
        # Tracebacks from readers can include request details. Fail distinctly
        # from a successful empty search without dumping the data into CI logs.
        sys.exit("Overture Places discovery unavailable.")
