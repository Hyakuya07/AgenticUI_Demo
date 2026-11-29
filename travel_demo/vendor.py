"""Downloads the frontend libraries once into static/vendor so the demo runs offline and
without Node/npm. Re-run only if static/vendor is deleted:  python travel_demo/vendor.py
"""

import urllib.request
from pathlib import Path

VENDOR = Path(__file__).resolve().parent / "static" / "vendor"
FILES = {
    "react.production.min.js": "https://unpkg.com/react@18.3.1/umd/react.production.min.js",
    "react-dom.production.min.js": "https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js",
    "material-ui.production.min.js": "https://unpkg.com/@mui/material@5.16.7/umd/material-ui.production.min.js",
    "htm.umd.js": "https://unpkg.com/htm@3.1.1/dist/htm.umd.js",
    "outfit-latin-wght-normal.woff2":
        "https://cdn.jsdelivr.net/npm/@fontsource-variable/outfit@5.1.0/files/outfit-latin-wght-normal.woff2",
    "material-icons-rounded.woff2":
        "https://cdn.jsdelivr.net/npm/@fontsource/material-icons-rounded@4.5.4/files/material-icons-rounded-all-400-normal.woff2",
}

if __name__ == "__main__":
    VENDOR.mkdir(parents=True, exist_ok=True)
    for name, url in FILES.items():
        dest = VENDOR / name
        if dest.exists() and dest.stat().st_size > 0:
            print(f"ok    {name}")
            continue
        req = urllib.request.Request(url, headers={"User-Agent": "vendor-script"})
        with urllib.request.urlopen(req, timeout=60) as r:
            dest.write_bytes(r.read())
        print(f"saved {name} ({dest.stat().st_size // 1024} KB)")
