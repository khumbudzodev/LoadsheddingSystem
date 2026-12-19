import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlparse
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
API_BASE = "https://developer.sepush.co.za/business/2.0"
PORT = int(os.environ.get("PORT", "8000"))
API_KEY = os.environ.get("ESKOMSE_PUSH_API_KEY", "").strip()
AREA_ID = os.environ.get("ESKOMSE_PUSH_AREA_ID", "").strip()


class UpstreamError(Exception):
    pass


def fetch_eskomsepush(path, params=None):
    if not API_KEY:
        raise UpstreamError("Set ESKOMSE_PUSH_API_KEY to connect to EskomSePush.")
    query = "?" + urlencode(params) if params else ""
    request = Request(
        API_BASE + path + query,
        headers={"Token": API_KEY, "Accept": "application/json"},
    )
    try:
        with urlopen(request, timeout=10) as response:
            data = json.loads(response.read().decode("utf-8"))
    except HTTPError as exc:
        if exc.code in (401, 403):
            raise UpstreamError("EskomSePush rejected the API key. Check your configuration.")
        if exc.code == 429:
            raise UpstreamError("EskomSePush rate limit reached. Try again shortly.")
        raise UpstreamError("EskomSePush returned HTTP {}.".format(exc.code))
    except (URLError, TimeoutError, json.JSONDecodeError) as exc:
        raise UpstreamError("Could not retrieve data from EskomSePush: {}.".format(exc))
    if not isinstance(data, dict):
        raise UpstreamError("EskomSePush returned an unexpected response.")
    return data


def normalize_stage(status_data):
    if not isinstance(status_data, dict):
        raise UpstreamError("EskomSePush returned an invalid grid status.")
    status = status_data.get("status", status_data)
    if isinstance(status, dict):
        candidate = status.get("eskom")
        if not isinstance(candidate, dict):
            candidate = next(
                (value for value in status.values() if isinstance(value, dict) and "stage" in value),
                {},
            )
    else:
        candidate = {}
    if not isinstance(candidate, dict) or "stage" not in candidate:
        raise UpstreamError("EskomSePush returned a status without a stage.")
    stage = candidate["stage"]
    try:
        stage = int(stage)
    except (TypeError, ValueError):
        raise UpstreamError("EskomSePush returned an invalid grid stage.")
    if stage < 0:
        raise UpstreamError("EskomSePush returned an invalid grid stage.")
    return {
        "stage": stage,
        "name": candidate.get("name") or ("No load-shedding" if stage == 0 else "Stage {}".format(stage)),
        "updated": candidate.get("stage_updated") or candidate.get("updated") or None,
    }


def live_status():
    return {
        "source": "eskomsepush",
        "status": normalize_stage(fetch_eskomsepush("/status")),
    }


def live_area(area_id):
    data = fetch_eskomsepush("/area", {"id": area_id})
    info = data.get("info") or {}
    events = data.get("events") or []
    if not isinstance(info, dict) or not isinstance(events, list):
        raise UpstreamError("EskomSePush returned an invalid area schedule.")
    return {
        "source": "eskomsepush",
        "area": {
            "name": info.get("name") or "Selected area",
            "region": info.get("region") or "",
        },
        "events": [
            {
                "start": event.get("start"),
                "end": event.get("end"),
                "note": event.get("note") or "Scheduled interruption",
            }
            for event in events
            if isinstance(event, dict)
        ],
    }


class DashboardHandler(BaseHTTPRequestHandler):
    def send_json(self, status_code, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        params = parse_qs(parsed.query)
        if parsed.path == "/api/status":
            if not API_KEY:
                self.send_json(503, {
                    "error": "Live grid data is not connected. Set ESKOMSE_PUSH_API_KEY and restart the app.",
                    "code": "api_key_required",
                })
                return
            try:
                payload = live_status()
                payload["area_id"] = AREA_ID
                self.send_json(200, payload)
            except UpstreamError as exc:
                self.send_json(502, {"error": str(exc)})
            return

        if parsed.path == "/api/areas":
            query = (params.get("q") or [""])[0].strip()
            if len(query) < 2 or len(query) > 100:
                self.send_json(400, {"error": "Enter at least 2 characters to search."})
                return
            try:
                data = fetch_eskomsepush("/areas_search", {"text": query})
                areas = data.get("areas")
                if not isinstance(areas, list):
                    raise UpstreamError("EskomSePush returned an invalid area search response.")
                valid_areas = [
                    area for area in areas
                    if isinstance(area, dict) and isinstance(area.get("id"), str)
                    and isinstance(area.get("name"), str)
                ]
                self.send_json(200, {"areas": valid_areas[:10]})
            except UpstreamError as exc:
                self.send_json(502, {"error": str(exc)})
            return

        if parsed.path == "/api/area":
            area_id = (params.get("id") or [""])[0].strip()
            if (
                not area_id
                or len(area_id) > 200
                or any(char.isspace() or ord(char) < 32 or ord(char) == 127 for char in area_id)
            ):
                self.send_json(400, {"error": "A valid area ID is required."})
                return
            try:
                self.send_json(200, live_area(area_id))
            except UpstreamError as exc:
                self.send_json(502, {"error": str(exc)})
            return

        relative = "index.html" if parsed.path == "/" else parsed.path.lstrip("/")
        target = (STATIC / relative).resolve()
        if STATIC.resolve() not in target.parents or not target.is_file():
            self.send_error(404)
            return
        content_type = "text/javascript" if target.suffix == ".js" else (
            "text/css" if target.suffix == ".css" else "text/html; charset=utf-8"
        )
        body = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        print("{} - {}".format(self.address_string(), fmt % args))


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), DashboardHandler)
    print("Utility dashboard running at http://127.0.0.1:{}".format(PORT))
    if not API_KEY:
        print("Live grid data is not connected. Set ESKOMSE_PUSH_API_KEY to enable live data.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping dashboard.")
        server.server_close()
