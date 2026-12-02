#!/bin/sh
# Frontend container entrypoint: bring the user-account database up to date,
# then start Next.js.
#
# A failed or skipped migration does NOT stop the server. Crash-looping would
# take the whole site down for a problem that only affects accounts and
# bookmarks; instead the reason is logged with a `[db-migrate] ERROR:` prefix
# for ops to act on. See docs/ops/databasmigrering.md.
#
# Set SKIP_DB_MIGRATIONS=true to start without touching the database.

node /app/frontend/scripts/migrate-on-start.mjs \
  || echo "[db-migrate] continuing to start the server without a completed migration" >&2

exec node /app/frontend/server.js
