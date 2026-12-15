FROM node:20-alpine AS base

# Dependencies
FROM base AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app
COPY package.json package-lock.json ./
COPY frontend/package.json ./frontend/
COPY backend/package.json ./backend/
RUN npm install --workspace=frontend --ignore-scripts

# Build
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/frontend/node_modules ./frontend/node_modules
COPY frontend/ ./frontend/
COPY package.json package-lock.json ./

RUN npx --workspace=frontend prisma generate
RUN npm run build --workspace=frontend

# Prisma CLI for applying migrations on start (frontend/scripts/migrate-on-start.mjs).
# The standalone output carries only the runtime client, so the CLI is installed
# on its own, at the version the lockfile pins for frontend. Its install script
# downloads the schema engine for this platform (musl, OpenSSL 3), so the
# runner never needs to fetch anything.
FROM base AS prisma-cli
WORKDIR /prisma-cli
COPY package-lock.json /tmp/package-lock.json
RUN PRISMA_VERSION="$(node -p "const p = require('/tmp/package-lock.json').packages; (p['frontend/node_modules/prisma'] || p['node_modules/prisma']).version")" \
 && echo "prisma CLI ${PRISMA_VERSION}" \
 && npm init -y >/dev/null \
 && npm install --omit=dev --no-audit --no-fund --no-package-lock "prisma@${PRISMA_VERSION}" \
 && npm cache clean --force

# Runner
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

COPY --from=builder /app/frontend/public ./frontend/public
COPY --from=builder --chown=nextjs:nodejs /app/frontend/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/frontend/.next/static ./frontend/.next/static

# Migrate-on-start: the CLI, the schema + migrations, and the script that
# decides what to run. Owned by root, so the app user cannot alter them.
COPY --from=prisma-cli /prisma-cli/node_modules ./prisma-cli/node_modules
COPY --from=builder /app/frontend/prisma ./frontend/prisma
COPY --from=builder /app/frontend/scripts/migrate-on-start.mjs ./frontend/scripts/migrate-on-start.mjs
COPY --from=builder /app/frontend/docker-entrypoint.sh ./frontend/docker-entrypoint.sh
ENV PRISMA_CLI=/app/prisma-cli/node_modules/prisma/build/index.js

# Build info for the version route (#112): the commit CI built from (GIT_SHA
# build-arg, `dev` without it) and when this image was built. Written with node
# so the JSON is always well formed; owned by root, read-only for the app user.
ARG GIT_SHA=dev
ENV BUILD_INFO_FILE=/app/build-info.json
RUN node -e 'require("fs").writeFileSync(process.env.BUILD_INFO_FILE, JSON.stringify({ commit: process.env.GIT_SHA || "dev", builtAt: new Date().toISOString() }) + "\n")'

USER nextjs

EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["sh", "frontend/docker-entrypoint.sh"]
