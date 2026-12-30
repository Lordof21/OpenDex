#!/usr/bin/env bash
# Runs every measurement that needs no phone. Needs: python>=3.11, node, ffmpeg, gcc, a Chromium (CHROMIUM=/path, else Playwright's).
# usage: docs/research/video_latency/run.sh [WORK_DIR]
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$HERE/../../.." && pwd); W=${1:-$(mktemp -d)}
export PYTHONDONTWRITEBYTECODE=1
mkdir -p "$W/deps"; cp "$HERE"/*.py "$HERE"/split.c "$HERE"/build.mjs "$W"/; cp "$REPO"/frontend/package*.json "$W/deps/"
python3 -m venv "$W/v"
"$W/v/bin/pip" -q install "uvicorn[standard]==0.58.0" websockets==17.4 fastapi==0.168.5 pydantic pydantic-settings aiosqlite zeroconf Pillow send2trash playwright
(cd "$W/deps" && npm ci --silent --ignore-scripts && npm i --silent --no-save esbuild@0.25)
node "$W/build.mjs" "$REPO" "$W/deps" "$W/od.js"
for s in 1280x720 1920x1080; do ffmpeg -loglevel error -y -f lavfi -i testsrc2=size=$s:rate=60 -frames:v 600 -c:v libx264 -preset veryfast \
  -tune zerolatency -profile:v high -pix_fmt yuv420p -b:v 8M -maxrate 8M -bufsize 1M -g 3600 -bf 0 -bsf:v h264_metadata=aud=insert -f h264 "$W/$s.h264"; done
cd "$W"
echo "== video hatti";      ./v/bin/python video_e2e.py "$REPO" 2>/dev/null
echo "== girdi yolu";       ./v/bin/python input_path.py "$REPO" 2>/dev/null
echo "== pencere acilisi";  ./v/bin/python window_open.py "$REPO" 2>/dev/null
echo "== adb modeli";       ./v/bin/python adb_model.py
echo "== baslik/veri";      gcc -O2 -o split split.c && ./split 0 0 && ./split 20 0 && ./split 0 1 && taskset -c 0 ./split 0 0
