"""Offline checks for the Overture query, using a synthetic Parquet file."""

import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "workers/sweetwater-nightly"))
import discover


class DiscoveryTest(unittest.TestCase):
    def test_catalog_cannot_redirect_the_query(self):
        self.assertEqual(discover.release_path("2026-12-16.0"),
                         "s3://overturemaps-us-west-2/release/2026-12-16.0/theme=places/type=place/*.parquet")
        for value in (None, "latest", "2026-12-16.0/../", "https://catalog.invalid"):
            with self.assertRaises(ValueError):
                discover.release_path(value)

    def test_homepage_only(self):
        self.assertEqual(discover.homepage("http://WWW.Yard.test/Home?track=1#here"),
                         "https://www.yard.test/")
        for value in (None, "https://not@yard.test/", "https://yard.test:8443",
                      "https://127.0.0.1", "https://[::1]", "https://[invalid",
                      "https://yard.test/other", "https://m.facebook.com/",
                      "https://yard.test\\@local.test", "data:text/html,hello"):
            self.assertIsNone(discover.homepage(value), value)

    def test_query_filters_and_deduplicates_homepages_without_directory_contacts(self):
        with tempfile.TemporaryDirectory() as folder, discover.duckdb.connect() as db:
            path = str(Path(folder) / "sample.parquet")
            db.execute("""
                COPY (
                    SELECT {'xmin': lon, 'ymin': 34.2} AS bbox,
                           {'primary': trade} AS taxonomy,
                           {'names': {'primary': chain}, 'wikidata': NULL::VARCHAR} AS brand,
                           [{'dataset': 'meta'}, {'dataset': source}] AS sources,
                           ['https://instagram.com/', 'http://' || domain || '/?source=search'] AS websites,
                           confidence, operating_status
                    FROM (VALUES
                        ('a.test', 'painting', 0.75, 'open', -84.15, NULL, 'meta'),
                        ('www.a.test', 'landscaping', 0.99, 'open', -84.15, NULL, 'meta'),
                        ('b.test', 'kitchen_remodeling', 0.92, 'open', -84.15, NULL, 'meta'),
                        ('c.test', 'painting', 0.88, 'open', -84.15, NULL, 'meta'),
                        ('d.test', 'painting', 0.81, 'open', -84.15, NULL, 'meta'),
                        ('excluded.test', 'painting', 0.88, 'open', -84.15, NULL, 'Foursquare'),
                        ('chain.test', 'painting', 0.88, 'open', -84.15, 'Chain', 'meta'),
                        ('closed.test', 'painting', 0.88, 'permanently_closed', -84.15, NULL, 'meta'),
                        ('weak.test', 'painting', 0.69, 'open', -84.15, NULL, 'meta'),
                        ('far.test', 'painting', 0.88, 'open', -85.30, NULL, 'meta'),
                        ('shop.test', 'paint_store', 0.88, 'open', -84.15, NULL, 'meta')
                    ) t(domain, trade, confidence, operating_status, lon, chain, source)
                ) TO ? (FORMAT PARQUET)
            """, [path])
            self.assertCountEqual(discover.candidates(db, path, "2026-12-31", 5), [
                {"website": "https://www.a.test/", "category": "landscaping"},
                {"website": "https://b.test/", "category": "home improvement"},
                {"website": "https://c.test/", "category": "painting"},
                {"website": "https://d.test/", "category": "painting"},
            ])

    def test_one_rotating_five_business_batch_per_eastern_night(self):
        with tempfile.TemporaryDirectory() as folder, discover.duckdb.connect() as db:
            path = str(Path(folder) / "large.parquet")
            db.execute("""
                COPY (
                    SELECT {'xmin': -84.15, 'ymin': 34.2} AS bbox,
                           {'primary': 'painting'} AS taxonomy,
                           {'names': {'primary': NULL::VARCHAR}, 'wikidata': NULL::VARCHAR} AS brand,
                           [{'dataset': 'meta'}] AS sources,
                           ['https://company' || (i % 12) || '.test/'] AS websites,
                           0.85 AS confidence, 'open' AS operating_status
                    FROM range(1000) t(i)
                ) TO ? (FORMAT PARQUET)
            """, [path])
            def batch(night):
                rows = discover.candidates(db, path, night, 5)
                self.assertEqual(len(rows), 5)
                return {row["website"] for row in rows}

            first = batch("2026-12-31")
            second = batch("2027-01-01")
            self.assertEqual(first, batch("2026-12-31"))
            self.assertEqual(len(first | second), 10)
            self.assertEqual(len(first | second | batch("2027-01-02")), 12)


if __name__ == "__main__":
    unittest.main()
