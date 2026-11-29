# Starts the Agentic UI travel demo at http://127.0.0.1:8000  (no Node required)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
if (-not (Test-Path .env)) { Copy-Item .env.example .env; Write-Host "Created .env from .env.example - fill in your Azure values for Live LLM mode." }
python -m pip install --quiet -r requirements.txt
if (-not (Test-Path travel_demo/static/vendor/material-ui.production.min.js)) { python travel_demo/vendor.py }
Start-Process "http://127.0.0.1:8000/present"   # slides; the last slide opens the demo (or go straight to /)
python travel_demo/server.py
