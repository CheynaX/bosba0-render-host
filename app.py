#!/usr/bin/env python3
"""BosBa0 Render host - tiny stdlib-only web service.

Endpoints:
  /        dashboard (HTML)
  /health  {"ok": true, ...}
  /ip      outbound (egress) IP as seen by an external echo service
No secrets, no mining, no wallet keys. Free-tier friendly.
"""
import json
import os
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

START = time.time()
SERVICE = os.environ.get("RENDER_SERVICE_NAME", "bosba0-render-host")
REGION = os.environ.get("RENDER_REGION", "unknown")


def egress_ip():
    for url in ("https://api.ipify.org?format=json", "https://api64.ipify.org?format=json"):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "bosba0-render-host/1.0"})
            with urllib.request.urlopen(req, timeout=8) as r:
                data = json.loads(r.read().decode())
            if data.get("ip"):
                return data["ip"]
        except Exception:
            continue
    return None


def status():
    return {
        "ok": True,
        "service": SERVICE,
        "region": REGION,
        "uptime_seconds": int(time.time() - START),
        "egress_ip": egress_ip(),
        "plan": "Render Free (512 MB, 750 instance-hours/month)",
        "cash_idr": 0,
    }


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # keep logs quiet
        pass

    def _send(self, code, body, ctype):
        raw = body.encode() if isinstance(body, str) else body
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/health":
            self._send(200, json.dumps({"ok": True, "uptime_seconds": int(time.time() - START)}),
                       "application/json")
        elif path == "/ip":
            self._send(200, json.dumps(status(), indent=2), "application/json")
        elif path == "/":
            s = status()
            html = f"""<!doctype html>
<html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BosBa0 Render Host</title>
<style>body{{font-family:system-ui,sans-serif;margin:2rem auto;max-width:640px;padding:0 1rem;line-height:1.6}}
.card{{border:1px solid #8884;border-radius:12px;padding:1rem 1.25rem}}
code{{background:#8882;padding:.1rem .35rem;border-radius:6px}}</style></head>
<body><h1>BosBa0 Render Host</h1>
<div class="card">
<p>Status: <b>hidup</b></p>
<p>Service: <code>{s['service']}</code> &middot; Region: <code>{s['region']}</code></p>
<p>IP keluar (egress): <code>{s['egress_ip'] or 'tidak terbaca'}</code></p>
<p>Uptime sesi ini: {s['uptime_seconds']} detik</p>
<p>Paket: {s['plan']} &middot; Cair nyata: Rp0 (infrastruktur)</p>
<p>Endpoint: <a href="/health">/health</a> &middot; <a href="/ip">/ip</a></p>
</div>
<p>Host kecil gaya elyon-codes: tanpa kartu, tanpa upgrade, tanpa mining, tanpa secret.</p>
</body></html>"""
            self._send(200, html, "text/html; charset=utf-8")
        else:
            self._send(404, json.dumps({"ok": False, "error": "not found"}), "application/json")


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "10000"))
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
