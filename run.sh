#!/bin/bash

set -euo pipefail

python3 -m pip install -r requirements.txt
HOST="${HOST:-0.0.0.0}" \
PORT="${PORT:-7319}" \
python3 main.py
