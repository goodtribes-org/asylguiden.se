# CLAUDE.md — asylguiden.se

Guidance for Claude Code and other agents working in this repository.

## Read first

- [`docs/README.md`](docs/README.md) — the content and operations runbook. If a change
  alters something a page there describes, update that page **in the same PR** and
  bump its "Senast kontrollerad mot koden" line.
- [`docs/beslutslogg.md`](docs/beslutslogg.md) — architecture decisions and the
  alternatives that were rejected. Do not quietly reverse one; add a new entry.
- [`backend/README.md`](backend/README.md) — seeding in `bootstrap()`, the search index.

## Rules

These apply to everyone working here, not only to whoever happens to work from a
parent directory that carries them.

- **Infrastructure changes need explicit human approval before any code is written.**
  Adding or swapping a service, database, cache, volume, CronJob or Helm component,
  or changing the `docker-compose` service topology, is a larger plan to be validated
  first.
- **Never add or change a URL/hostname or the ingress** (Helm ingress values,
  Traefik routes, the deploy repo). Raise the need with ops instead.
- **No cluster access.** Do not try to fix the cluster, kubeconfig, manifests or
  ingress. If the deploy pipeline or rollout fails, report it and call ops —
  see [`docs/ops/nar-kalla-ops.md`](docs/ops/nar-kalla-ops.md).
- **Never write secrets to git**, and do not document where secrets live or what
  they are called beyond what is needed to use them.
- **`lastVerifiedAt` means human verification.** No automated path may write it or set
  `verificationStatus: verified`.
- Keep changes small and scoped to one issue. Build what CI builds before pushing:
  `npm run build:backend`, `npm run build:collector`, `npm run build:frontend`,
  and `npm run check:messages --workspace=frontend`.
