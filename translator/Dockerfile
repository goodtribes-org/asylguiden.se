# Build context is the repo root (asylguiden.se/), like mcp/Dockerfile: this is an
# npm-workspaces monorepo and the root package-lock.json is the only lockfile.
#
#   docker build -f translator/Dockerfile .
FROM node:20-alpine AS base

# All dependencies (incl. TypeScript) for the build
FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY translator/package.json ./translator/
RUN npm ci --workspace=translator --ignore-scripts

# Build
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY translator/ ./translator/
# The unit tests run here, so CI's image build is also the test run. They use a
# mocked SDK and never call the Anthropic API.
RUN npm test --workspace=translator && npm run build --workspace=translator

# Production dependencies only
FROM base AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY translator/package.json ./translator/
RUN npm ci --workspace=translator --omit=dev --ignore-scripts && mkdir -p translator/node_modules

# Runner
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production

RUN addgroup --system --gid 1001 translator
RUN adduser --system --uid 1001 translator

COPY --from=prod-deps --chown=translator:translator /app/node_modules ./node_modules
COPY --from=prod-deps --chown=translator:translator /app/translator/node_modules ./translator/node_modules
COPY --from=builder --chown=translator:translator /app/translator/dist ./translator/dist
COPY --from=builder --chown=translator:translator /app/translator/package.json ./translator/package.json

USER translator
WORKDIR /app/translator

# One run per container start: collect ended batches, submit at most one new
# batch, exit. The chart runs it as a CronJob. ENTRYPOINT, not CMD — see the
# note in collector/Dockerfile.
ENTRYPOINT ["node", "dist/index.js"]
