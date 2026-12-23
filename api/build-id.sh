#!/bin/sh
# Prints a short fingerprint of the named files and folders. The images record it when they are
# built and scripts/staging-smoke.sh works it out from the checkout, so a deploy that never
# happened is noticed. Usage: build-id.sh <file or folder>...
set -eu
for path in "$@"; do [ -e "$path" ] || { echo "build-id.sh: no $path" >&2; exit 1; }; done
find "$@" -type f | LC_ALL=C sort | while IFS= read -r file; do sha256sum "$file"; done | sha256sum | cut -c1-16
