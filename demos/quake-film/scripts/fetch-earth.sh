#!/usr/bin/env bash
# Fetch the NASA GIBS imagery the quake film grades into its planet (gitignored under assets/).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p assets/earth
WMS="https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&STYLES=&FORMAT=image/jpeg&TRANSPARENT=FALSE&HEIGHT=2048&WIDTH=4096&CRS=EPSG:4326&BBOX=-90,-180,90,180"
curl -sf -o assets/earth/day.jpg "$WMS&LAYERS=BlueMarble_ShadedRelief_Bathymetry"
curl -sf -o assets/earth/night.jpg "$WMS&LAYERS=VIIRS_Black_Marble"
ls -la assets/earth
