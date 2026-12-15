# Build context is the repo root (asylguiden.se/), like frontend/Dockerfile, so the
# root package-lock.json is used: this is an npm-workspaces monorepo and there is no
# mcp/package-lock.json. `npm ci` (not `npm install --frozen-lockfile`, which is a
# yarn flag npm ignores) makes the build reproducible.
#
#   docker build -f mcp/Dockerfile .
FROM node:20-alpine AS base

# All dependencies (incl. TypeScript) for the build
FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY mcp/package.json ./mcp/
RUN npm ci --workspace=mcp --ignore-scripts

# Build
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY mcp/ ./mcp/
RUN npm run build --workspace=mcp

# Production dependencies only
FROM base AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY mcp/package.json ./mcp/
RUN npm ci --workspace=mcp --omit=dev --ignore-scripts && mkdir -p mcp/node_modules

# Runner
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3100

RUN addgroup --system --gid 1001 mcp
RUN adduser --system --uid 1001 mcp

COPY --from=prod-deps --chown=mcp:mcp /app/node_modules ./node_modules
COPY --from=prod-deps --chown=mcp:mcp /app/mcp/node_modules ./mcp/node_modules
COPY --from=builder --chown=mcp:mcp /app/mcp/dist ./mcp/dist
COPY --from=builder --chown=mcp:mcp /app/mcp/package.json ./mcp/package.json

# Build info for the version route (#112): the commit CI built from (GIT_SHA
# build-arg, `dev` without it) and when this image was built. Written with node
# so the JSON is always well formed; owned by root, read-only for the app user.
ARG GIT_SHA=dev
ENV BUILD_INFO_FILE=/app/build-info.json
RUN node -e 'require("fs").writeFileSync(process.env.BUILD_INFO_FILE, JSON.stringify({ commit: process.env.GIT_SHA || "dev", builtAt: new Date().toISOString() }) + "\n")'

USER mcp
WORKDIR /app/mcp

EXPOSE 3100

# ENTRYPOINT, not CMD: with only a CMD, any args given to the container (k8s
# `args`) replace the whole command. See the note in collector/Dockerfile.
ENTRYPOINT ["node", "dist/index.js"]
