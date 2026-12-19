# Gridline utility dashboard

A responsive South African utility dashboard built with Python's standard library. It connects to EskomSePush for live grid status, area search, and schedules. Without a configured API key, it shows a connection setup message rather than invented outage information. The local server binds to `127.0.0.1`; your API key stays on the server.

## Run

Requires Python 3.9 or newer.

```powershell
python app.py
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000). Overview, schedule, utility tracking, and preparedness pages are available. Meter readings and checklist selections are saved locally in this browser.

## Enable live data

Create an EskomSePush API key at [sepush.co.za](https://sepush.co.za/) and set it in the environment before starting the server:

```powershell
$env:ESKOMSE_PUSH_API_KEY = "your-api-key"
python app.py
```

The key stays on the server and is never sent to the browser. Area search and schedules are available with a key. To load one area automatically, you can optionally set its EskomSePush area ID:

```powershell
$env:ESKOMSE_PUSH_AREA_ID = "your-area-id"
python app.py
```

The selected area is otherwise saved in this browser. Set `PORT` to change the default port `8000`.

The dashboard checks live data every five minutes. Utility readings and preparedness checklist updates are stored in browser local storage and are not uploaded. To run the focused Python tests:

```powershell
python -m unittest -v
```
