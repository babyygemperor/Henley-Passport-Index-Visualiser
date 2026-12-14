import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import generate_dataset as generator


class RefreshTest(unittest.TestCase):
    def test_requirements_and_score(self):
        passports = [{"country": "Bahamas", "code": "BS"}]
        lookup = {("Bahamas", "BS"): "BHS"}
        destinations = []
        for access, code, name, iso3 in [
            (1, "DE", "Germany", "DEU"),
            (2, "US", "United States", "USA"),
            (3, "IN", "India", "IND"),
            (4, "EG", "Egypt", "EGY"),
            (5, "GB", "United Kingdom", "GBR"),
            (6, "MV", "Maldives", "MDV"),
            (3, "BS", "The Bahamas", "BHS"),
        ]:
            lookup[name, code] = iso3
            destinations.append({
                "name": name, "code": code,
                "pivot": {"visa_access_id": access, "is_visa_free": int(access in (1, 4, 5))},
            })
        rows, scores = generator.build_dataframes(passports, {"BS": destinations}, lookup)
        self.assertEqual([row["Requirement"] for row in rows], [
            "Visa Free", "Visa Required", "eVisa", "Visa on arrival",
            "Pre-travel authorisation", "Entry restricted", "N/A"
        ])
        self.assertEqual(scores[0]["Visa Free"], 3)
        self.assertEqual(scores[0]["Visa Required"], 3)
        snapshot = generator.build_site_snapshot(rows, scores)
        self.assertEqual(snapshot["passports"]["BHS"]["access"], "7145362")

    def test_reject_incomplete_and_duplicate_matrices(self):
        passports = [{"code": i} for i in range(199)]
        destinations = [
            {"code": i, "name": str(i), "pivot": {"visa_access_id": 1, "is_visa_free": 1}}
            for i in range(227)
        ]
        matrix = {p["code"]: destinations for p in passports}
        generator.validate_matrix(passports, matrix)
        with self.assertRaises(ValueError):
            generator.validate_matrix([], {})
        for bad in ([], destinations[:-1], destinations[1:] + destinations[1:2],
                    [dict(destinations[0], pivot={"visa_access_id": 9, "is_visa_free": 0})] + destinations[1:]):
            with self.assertRaises(ValueError):
                generator.validate_matrix(passports, {**matrix, 8: bad})

    def test_failed_fetch_keeps_last_snapshot(self):
        with TemporaryDirectory() as directory:
            output = Path(directory) / "latest.json"
            generator.write_json_atomic({"old": True}, output)
            args = ["generate_dataset.py", "--output-dir", directory, "--site-json", str(output)]
            with patch("sys.argv", args), patch.object(generator, "fetch_passports", return_value=[]):
                with self.assertRaises(ValueError):
                    generator.main()
            self.assertEqual(json.loads(output.read_text()), {"old": True})
            self.assertEqual(list(Path(directory).iterdir()), [output])

    def test_site_fallback(self):
        data = json.loads(Path("static/data/latest.json").read_text())
        codes = [code for code, _ in data["destinations"]]
        self.assertGreaterEqual(len(data["passports"]), 199)
        self.assertGreaterEqual(len(set(codes)), 227)
        for code, details in data["passports"].items():
            access = details["access"]
            self.assertEqual(len(access), len(codes))
            self.assertEqual(access[codes.index(code)], "7")
            self.assertEqual(sum(key in "145" for key in access), details["score"])

    def test_map_covers_all_passports_and_destinations(self):
        data = json.loads(Path("static/data/latest.json").read_text())
        features = json.loads(Path("static/countries.geojson").read_text())["features"]
        shapes = {
            f["properties"]["ISO_A3"] for f in features
            if f["geometry"] and f["geometry"]["coordinates"]
        }
        self.assertEqual(set(data["passports"]) - shapes, set())
        self.assertEqual({code for code, _ in data["destinations"]} - shapes, set())
