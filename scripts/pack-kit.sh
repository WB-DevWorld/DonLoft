#!/usr/bin/env bash
# Packs kit/ into the folder given, then installs the file in an empty app and loads both parts.
set -euo pipefail
cd "$(dirname "$0")/.."
out=${1:?Give the folder for the packed kit}
rm -rf kit/dist
npm run --silent kit
mkdir -p "$out"
out=$(cd "$out" && pwd)
file=$(cd kit && npm pack --silent --pack-destination "$out")
app=$(mktemp -d)
trap 'rm -rf "$app"' EXIT
cd "$app"
npm init -y >/dev/null
npm install --silent --no-audit --no-fund "$out/$file"
node --input-type=module -e "
  import { donloft, readWebhook } from 'donloft-app-kit'
  import { openPicker, finishPick } from 'donloft-app-kit/browser'
  import { mediaSigner, signature } from 'donloft-app-kit/media'
  for (const f of [donloft, readWebhook, openPicker, finishPick, mediaSigner, signature]) if (typeof f !== 'function') process.exit(1)
"
echo "$out/$file"
