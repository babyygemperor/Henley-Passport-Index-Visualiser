#!/bin/bash

set -euo pipefail

python3 -m pip install -r requirements.txt
APP_ENV="${APP_ENV:-local}" \
PASSPORTS_API_BASE_URL="${PASSPORTS_API_BASE_URL:-same-origin}" \
HOST="${HOST:-0.0.0.0}" \
PORT="${PORT:-7319}" \
python3 main.py
