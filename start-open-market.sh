#!/bin/sh
cd "$(dirname "$0")"
echo "Starting Open Market. Keep this window open."
node tools/serve-all.mjs
