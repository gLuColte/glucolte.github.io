#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
preview_dir="${TMPDIR:-/tmp}/glucolte-secret-santa-preview"
exec bundle exec jekyll serve --destination "$preview_dir" --host 127.0.0.1 --port "${1:-4000}"
