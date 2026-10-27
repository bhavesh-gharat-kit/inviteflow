# InviteFlow — one Dockerfile, two runtime images.
#
#   --target web      the Next.js server          (next build, output: 'standalone')
#   --target worker   scripts/worker.ts           (the sender, the follow-up
#                                                  evaluator and the bounce poller)
#
# Both are built from the same `deps` and `builder` stages, so the web app and
# the worker can never be running different versions of lib/sending/dispatcher.ts
# — which matters more here than image size, because the two halves share a
# database queue and claim each other's rows.
#
# `migrate` is a third target: the one-shot that runs `prisma migrate deploy`
# before either of the others starts. docker-compose.yml wires it up with
# `service_completed_successfully`, so the app never boots against a schema it
# was not built for.
#
# No NEXT_PUBLIC_* variables exist in this app, so nothing environment-specific
# is baked into the build and one image is promotable from staging to
# production — see the Next.js self-hosting guide on environment variables.

# ---------------------------------------------------------------------------
# deps — the full dependency tree, including devDependencies
# ---------------------------------------------------------------------------
# Dev dependencies are needed twice over: `next build` needs typescript and
# tailwind, and the worker image needs `tsx` to run a .ts entrypoint and
# `prisma` to run migrations.
FROM node:22-bookworm-slim AS deps
WORKDIR /app

# openssl: Prisma's query engine links against it.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# package-lock.json first, so a source-only change does not re-run the install.
COPY package.json package-lock.json ./
# `npm ci` honours the lockfile exactly. `--ignore-scripts` keeps third-party
# postinstall scripts from running during the build; Prisma's generate is then
# invoked explicitly below, which is the one we actually want.
RUN npm ci --ignore-scripts

# The generated Prisma client is derived from the schema, so it belongs here
# rather than in every stage that needs it.
COPY prisma ./prisma
RUN npx prisma generate

# ---------------------------------------------------------------------------
# builder — next build
# ---------------------------------------------------------------------------
FROM deps AS builder
WORKDIR /app

COPY tsconfig.json next.config.ts eslint.config.mjs ./
COPY src ./src
COPY public ./public

# Next 16 reads next.config.ts at build time. `output: 'standalone'` is set
# there, which is what produces .next/standalone.
#
# A build must not need real secrets: every page in this app is `instant = false`
# (session-derived), so nothing is prerendered that would touch the database.
# These placeholders exist only to satisfy module-load-time validation.
ENV NEXT_TELEMETRY_DISABLED=1
ENV DATABASE_URL="mysql://build:build@127.0.0.1:3306/build"
ENV NEXTAUTH_SECRET="build-time-placeholder-not-used-at-runtime"
ENV NEXTAUTH_URL="http://localhost:3100"
RUN npm run build

# ---------------------------------------------------------------------------
# migrate — one-shot schema migration
# ---------------------------------------------------------------------------
# Needs the Prisma CLI (a devDependency) and the migrations, and nothing else.
FROM deps AS migrate
WORKDIR /app
COPY prisma ./prisma
# `migrate deploy` only applies migrations that already exist. It never
# generates one and never resets, so it is the only safe form in production.
CMD ["npx", "prisma", "migrate", "deploy"]

# ---------------------------------------------------------------------------
# web — the Next.js server
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS web
WORKDIR /app

RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3100
ENV HOSTNAME=0.0.0.0

# The standalone server carries its own pruned node_modules. `public` and
# `.next/static` are NOT copied into it by next build and have to be placed by
# hand, or every asset 404s — see the `output` config documentation.
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public

# Local file storage (STORAGE_PROVIDER=local) writes here, and the compose file
# mounts a volume over it. Created and owned before dropping privileges.
RUN mkdir -p /app/public/uploads && chown -R node:node /app/public/uploads

USER node
EXPOSE 3100

# Hits a real route rather than /, because / redirects to the sign-in page and
# a redirect proves only that the HTTP server is up, not that the app booted.
#
# A healthy answer here is 401 (CRON_SECRET set, none supplied) or 503 (no
# CRON_SECRET configured). Both prove the route handler ran, which means Next
# started and the module graph loaded. Deliberately NOT `curl -f`: that treats
# those very status codes as failures and exits non-zero, so the check would
# report every healthy container as unhealthy.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD curl -sS -o /dev/null -w '%{http_code}' "http://127.0.0.1:3100/api/cron/dispatch" | grep -qE '^(401|503)$'

CMD ["node", "server.js"]

# ---------------------------------------------------------------------------
# worker — the sender, the follow-up evaluator and the bounce poller
# ---------------------------------------------------------------------------
# Not a standalone build: the entrypoint is scripts/worker.ts, run through tsx,
# so this image keeps the full dependency tree and the TypeScript sources. It is
# bigger than the web image and never serves traffic, which is the right
# trade-off for the process that must not disagree with the web app about how
# sending works.
FROM deps AS worker
WORKDIR /app

ENV NODE_ENV=production
# A bounded chunk so the stale-claim reclaim, the rate budget and any changed
# settings are re-read about once a minute (see the comments in scripts/worker.ts).
ENV WORKER_CHUNK_MS=60000

COPY tsconfig.json next.config.ts ./
COPY src ./src
COPY scripts ./scripts

RUN mkdir -p /app/public/uploads && chown -R node:node /app/public /app/scripts
USER node

# No healthcheck: a worker with an empty queue is idle, not unhealthy, and
# there is nothing to probe. Compose restarts it on exit; what to watch instead
# is the queue depth and the poller's own last_polled_at, both of which the app
# surfaces. docs/RUNBOOK.md says how.
#
# tsx is invoked directly rather than through `npm run worker`, so SIGTERM
# reaches the Node process rather than npm — which is what makes the graceful
# shutdown in scripts/worker.ts (finish the current message, release the rest
# of the claim) actually happen on `docker compose stop`.
CMD ["npx", "tsx", "scripts/worker.ts"]
