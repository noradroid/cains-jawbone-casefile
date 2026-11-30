#!/bin/sh
# Writes version.js (the build shown in the "?" popup). Vercel runs this as the build command;
# you can also run it yourself (falls back to the local git commit).
set -e
cd "$(dirname "$0")/.."
sha="${VERCEL_GIT_COMMIT_SHA:-}"
if [ -z "$sha" ] && command -v git >/dev/null 2>&1; then sha="$(git rev-parse HEAD 2>/dev/null || true)"; fi
repo=""
if [ "${VERCEL_GIT_PROVIDER:-}" = "github" ] && [ -n "${VERCEL_GIT_REPO_OWNER:-}" ] && [ -n "${VERCEL_GIT_REPO_SLUG:-}" ]; then
  repo="https://github.com/$VERCEL_GIT_REPO_OWNER/$VERCEL_GIT_REPO_SLUG"
fi
printf "window.CJ_BUILD = {\r\n  sha: '%s',\r\n  repo: '%s',\r\n};\r\n" "$sha" "$repo" > version.js
echo "version.js: ${sha:-no commit}"
