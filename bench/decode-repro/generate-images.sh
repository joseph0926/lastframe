#!/usr/bin/env bash
# Writes 55 distinct 4000x3000 JPEGs (about 2.5 MB each, 137 MB in all) to img/.
# They stand in for full-size photos used directly as grid thumbnails.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p img
ffmpeg -loglevel error -y -f lavfi -i "testsrc2=size=4000x3000:rate=1,noise=alls=12:allf=t" \
  -frames:v 55 -q:v 4 img/p-%02d.jpg
