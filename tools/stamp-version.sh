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

# Writes config.js (Supabase sign-in) from env vars, or from .env when present.
# Leave SUPABASE_URL unset to build without sign-in.
if [ -f .env ]; then
  cr="$(printf '\r')"
  while IFS='=' read -r k v || [ -n "$k" ]; do
    v="${v%"$cr"}"; v="${v#[\"\']}"; v="${v%[\"\']}"
    case "$k" in SUPABASE_URL|SUPABASE_ANON_KEY|SUPABASE_PROVIDERS|GOOGLE_CLIENT_ID|GOOGLE_SITE_VERIFICATION) export "$k=$v" ;; esac
  done < .env
fi
providers="$(printf '%s' "${SUPABASE_PROVIDERS:-google}" | tr -d " '\"" | sed "s/[^,][^,]*/'&'/g; s/,/, /g")"
printf "window.CJ_CONFIG = {\r\n  supabaseUrl: '%s',\r\n  supabaseAnonKey: '%s',\r\n  providers: [%s],\r\n  googleClientId: '%s',\r\n};\r\n" \
  "${SUPABASE_URL:-}" "${SUPABASE_ANON_KEY:-}" "$providers" "${GOOGLE_CLIENT_ID:-}" > config.js
echo "config.js: ${SUPABASE_URL:-sign-in off}"

# Fills the Google Search Console tag in index.html. Only on Vercel, so local runs leave the tracked file alone.
if [ -n "${VERCEL:-}" ] && [ -n "${GOOGLE_SITE_VERIFICATION:-}" ]; then
  sed -i "s|GOOGLE_SITE_VERIFICATION|$GOOGLE_SITE_VERIFICATION|" index.html
  echo "index.html: site verification set"
fi
