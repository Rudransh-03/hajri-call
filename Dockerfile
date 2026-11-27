# syntax=docker/dockerfile:1
# Hajri Call: Next.js 15 standalone on node:22-slim. Multi-arch (amd64 + arm64).
# No keys needed; nothing is downloaded at runtime.

# ── deps: install node_modules (better-sqlite3 uses its prebuilt binary; compiles only as a fallback)
FROM node:22-slim AS deps
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 npm_config_update_notifier=false npm_config_fund=false npm_config_audit=false
COPY package.json package-lock.json ./
# --legacy-peer-deps: npm 10.9 (Node 22) rejects the lockfile written by npm on Node 20 over an
# optional peer (fdir → picomatch). Installed versions are still exactly the lockfile's.
RUN npm ci --legacy-peer-deps || ( \
      echo "npm ci failed; installing a C++ toolchain to build native modules from source" && \
      apt-get update && apt-get install -y --no-install-recommends python3 make g++ && \
      rm -rf /var/lib/apt/lists/* && npm ci --legacy-peer-deps )

# ── build: next build → .next/standalone
FROM node:22-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN mkdir -p public && npm run build

# ── runner: only the standalone server, static assets and public/
FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/app/data
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
# Belt and braces: make sure better-sqlite3's native .node binary (and its loader deps) are present,
# whatever Next's file tracing decided to copy.
COPY --from=build /app/node_modules/better-sqlite3 ./node_modules/better-sqlite3
COPY --from=build /app/node_modules/bindings ./node_modules/bindings
COPY --from=build /app/node_modules/file-uri-to-path ./node_modules/file-uri-to-path
# Fail the build now (not at first request) if the native module can't load on this architecture.
RUN mkdir -p /app/data && \
    node -e "const D=require('better-sqlite3');const db=new D(':memory:');console.log('better-sqlite3 OK', process.arch, db.prepare('select sqlite_version() v').get().v)"
# Runs as root on purpose: a ./data bind mount owned by any host uid stays writable (the app
# also falls back to /tmp if it isn't). See docs/decisions/A.md.
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
