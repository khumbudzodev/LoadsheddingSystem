import json
import threading
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import urlopen

import app


class DashboardDataTests(unittest.TestCase):
    def test_normalize_stage_uses_eskom_status(self):
        result = app.normalize_stage({
            "status": {
                "eskom": {"name": "Stage 3", "stage": "3", "stage_updated": "2026-01-01T10:00:00Z"},
                "capetown": {"name": "Cape Town", "stage": 0},
            }
        })
        self.assertEqual(result["stage"], 3)
        self.assertEqual(result["name"], "Stage 3")
        self.assertEqual(result["updated"], "2026-01-01T10:00:00Z")

    def test_normalize_stage_handles_no_load_shedding(self):
        result = app.normalize_stage({"status": {"eskom": {"stage": 0}}})
        self.assertEqual(result["stage"], 0)
        self.assertEqual(result["name"], "No load-shedding")

    def test_normalize_stage_rejects_malformed_upstream_data(self):
        with self.assertRaisesRegex(app.UpstreamError, "without a stage"):
            app.normalize_stage({"status": {"eskom": {"name": "Eskom"}}})

    @patch.object(app, "API_KEY", "")
    def test_missing_api_key_is_an_explicit_error(self):
        with self.assertRaisesRegex(app.UpstreamError, "Set ESKOMSE_PUSH_API_KEY"):
            app.fetch_eskomsepush("/status")


class DashboardEndpointTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = app.ThreadingHTTPServer(("127.0.0.1", 0), app.DashboardHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever)
        cls.thread.start()
        cls.base_url = "http://127.0.0.1:{}".format(cls.server.server_port)

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def get_json(self, path):
        try:
            with urlopen(self.base_url + path, timeout=2) as response:
                return response.status, json.loads(response.read().decode("utf-8"))
        except HTTPError as exc:
            return exc.code, json.loads(exc.read().decode("utf-8"))

    @patch.object(app, "API_KEY", "")
    def test_status_endpoint_requests_live_data_configuration(self):
        status, payload = self.get_json("/api/status")
        self.assertEqual(status, 503)
        self.assertEqual(payload["code"], "api_key_required")

    def test_area_endpoint_rejects_malformed_ids(self):
        status, payload = self.get_json("/api/area?id=bad%20id")
        self.assertEqual(status, 400)
        self.assertIn("error", payload)

    @patch.object(app, "API_KEY", "test-key")
    @patch.object(app, "fetch_eskomsepush", return_value={"info": {"name": "Athlone"}, "events": []})
    def test_area_endpoint_accepts_slash_in_area_ids(self, fetch):
        status, payload = self.get_json("/api/area?id=capetown%2Fathlone")
        self.assertEqual(status, 200)
        self.assertEqual(payload["area"]["name"], "Athlone")
        fetch.assert_called_once_with("/area", {"id": "capetown/athlone"})


if __name__ == "__main__":
    unittest.main()
