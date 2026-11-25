#!/bin/sh
# Copies stored changes into the server's data directory, so it starts with known changes
# and spends no Firecrawl credit. usage: seed.sh <directory that holds .vigia/changes>
set -eu
src="${1:?usage: seed.sh <directory that holds .vigia/changes>}"
data="${VIGIA_DATA:-/var/lib/vigia}"
mkdir -p "$data/.vigia/changes"
cp "$src"/.vigia/changes/*.json "$data/.vigia/changes/"
ls -1 "$data/.vigia/changes"
