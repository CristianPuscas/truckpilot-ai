# syntax=docker/dockerfile:1
#
# TruckPilot AI — production image for self-hosting (docs/SELF_HOSTING.md).
# Multi-stage, works on arm64 (Oracle Ampere A1) and amd64. Build context = repo root:
#
#   docker compose --env-file .env.production build        (from deploy/selfhost)
#
# BUILD-TIME values (inlined into the JavaScript bundle / headers when `next build` runs):
#   NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY  -> public by design
#   APP_URL                                                          -> https:// enables HSTS + upgrade-insecure-requests
# They are passed as build args because Next.js replaces process.env.NEXT_PUBLIC_* in the
# bundle and evaluates next.config.ts headers() during the build. Changing any of them
# means REBUILDING the image (setting them only at runtime has no effect on the browser).
# None of them is a secret. Secrets (SUPABASE_SECRET_KEY, CRON_SECRET, ANTHROPIC_API_KEY)
# are NEVER build args: they reach the running container only via env_file at runtime.

ARG NODE_IMAGE=node:22-slim

# ---- 1. dependencies (cached while package-lock.json is unchanged) -----------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    SUPABASE_TELEMETRY_DISABLED=1 \
    npm_config_update_notifier=false \
    npm_config_fund=false \
    npm_config_audit=false
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# ---- 2. build (.next/standalone) ---------------------------------------------------
FROM ${NODE_IMAGE} AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .

ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
ARG APP_URL
ENV NEXT_PUBLIC_SUPABASE_URL=${NEXT_PUBLIC_SUPABASE_URL} \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY} \
    APP_URL=${APP_URL}

# Fails early on a missing build arg or a secret key in the public variable; no .env file
# may ride along inside the standalone output (.dockerignore already excludes them).
RUN set -eu; \
    for v in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY APP_URL; do \
      eval "val=\${$v:-}"; \
      if [ -z "$val" ]; then echo "Build arg $v is empty. Run: docker compose --env-file .env.production build" >&2; exit 1; fi; \
    done; \
    case "$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY" in sb_secret_*) \
      echo "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY holds a SECRET key; use the publishable key." >&2; exit 1;; esac; \
    mkdir -p public; \
    npm run build; \
    rm -f .next/standalone/.env .next/standalone/.env.*

# ---- 3. runtime (only the traced files; no source, no dev dependencies) -------------
FROM ${NODE_IMAGE} AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

# The official node image ships an unprivileged "node" user (uid 1000).
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public

USER node
EXPOSE 3000

# /login is public and renders without a session. Node's fetch: no curl in the slim image.
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/login',{redirect:'manual'}).then(r=>process.exit(r.status===200?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "server.js"]
