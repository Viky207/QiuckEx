# syntax=docker/dockerfile:1.7
# Hardened multi-stage production Dockerfile for QuickEx Frontend (Issue #811)
# Build context: repository root (`.`)

# ── Stage 1: Dependencies & Build ────────────────────────────────────────────
FROM node:20-slim AS builder

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV NEXT_TELEMETRY_DISABLED=1

RUN corepack enable && corepack prepare pnpm@10.33.0 --activate

WORKDIR /workspace

# Copy workspace manifests first for deterministic layer caching
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY app/frontend/package.json ./app/frontend/package.json

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter ./app/frontend...

COPY app/frontend ./app/frontend

RUN pnpm --filter ./app/frontend run build \
    && pnpm --filter ./app/frontend --prod deploy /prod/frontend

# ── Stage 2: Hardened Distroless Runtime ─────────────────────────────────────
FROM gcr.io/distroless/nodejs20-debian12:nonroot AS runtime

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV NEXT_TELEMETRY_DISABLED=1
ENV TMPDIR=/tmp

WORKDIR /app

COPY --from=builder --chown=65532:65532 /prod/frontend /app

# Strictly non-root UID/GID (distroless nonroot = 65532)
USER 65532:65532

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD ["/nodejs/bin/node", "-e", "fetch('http://127.0.0.1:3000/health/live').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]
