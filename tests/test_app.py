import json
import shutil
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import main


class ServerTest(unittest.TestCase):
    def setUp(self):
        self.client = main.app.test_client()
        self.now = datetime.now(timezone.utc)
        self.snapshot = json.loads((main.STATIC_DIR / "data/latest.json").read_text())
        self.snapshot["checked"] = self.now.isoformat()

    def health(self):
        with patch.object(main, "get_dataset_state", return_value={"snapshot": self.snapshot}):
            return self.client.get("/health")

    def test_same_origin_and_single_health_check(self):
        page = self.client.get("/").text
        self.assertIn('id="map-container"', page)
        self.assertNotIn("passportsservice", page)
        self.assertNotIn("data-dataset=", page)
        response = self.health()
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.cache_control.no_store)
        self.assertEqual(response.json["status"], "ok")
        self.assertEqual(response.json["checked"], self.snapshot["checked"])
        self.assertEqual(response.json["passports"], len(self.snapshot["passports"]))

    def test_stale_data_is_served_but_unhealthy(self):
        self.snapshot["checked"] = (self.now - timedelta(hours=31)).isoformat()
        with patch.object(main, "get_dataset_state", return_value={"snapshot": self.snapshot}):
            self.assertEqual(self.client.get("/dataset").json, self.snapshot)
            self.assertEqual(self.client.get("/health").status_code, 503)

    def test_health_rejects_bad_time_and_incomplete_data(self):
        for checked in [None, "invalid", (self.now + timedelta(hours=2)).isoformat()]:
            with self.subTest(checked=checked), patch.object(main.app.logger, "exception"):
                self.snapshot["checked"] = checked
                self.assertEqual(self.health().status_code, 503)
        self.snapshot["checked"] = self.now.isoformat()
        self.snapshot["passports"] = {}
        self.assertEqual(self.health().status_code, 503)

    def test_missing_ui_or_unreadable_data_is_unhealthy(self):
        with TemporaryDirectory() as empty, patch.object(main, "STATIC_DIR", Path(empty)):
            with self.assertLogs(main.app.logger):
                self.assertEqual(self.health().status_code, 503)
        with patch.object(main, "get_dataset_state", side_effect=ValueError("private error")):
            with self.assertLogs(main.app.logger):
                response = self.client.get("/health")
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.json, {"status": "unhealthy"})

    def test_volume_takes_over_only_after_completed_refresh_and_survives_restart(self):
        with TemporaryDirectory() as directory:
            volume = Path(directory)
            marker = volume / main.DATASET_VERSION_FILENAME
            with patch.multiple(main, DATA_DIR=volume, DATASET_VERSION_PATH=marker,
                                DATASET_STATE=None, DATASET_SIGNATURE=None):
                self.assertEqual(self.client.get("/dataset").status_code, 200)
                for name in (main.LATEST_REQUIREMENTS_FILENAME, main.LATEST_COUNTS_FILENAME):
                    shutil.copy(main.BASE_DIR / name, volume)
                marker.write_text(json.dumps({"completed_at": self.now.isoformat()}))
                self.assertEqual(self.client.get("/dataset").json["checked"], self.now.isoformat())
                main.DATASET_STATE = None
                self.assertEqual(self.client.get("/health").json["checked"], self.now.isoformat())
