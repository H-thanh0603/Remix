# Multi-stage Dockerfile for VerseLoom Node.js services (api-gateway, multiplayer-server, web-client)
# Node 24 includes built-in node:sqlite unflagged.
FROM node:24-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN npm install -g pnpm@12.14.0

FROM base AS builder
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/verse-dsl/package.json packages/verse-dsl/package.json
COPY packages/npc-memory/package.json packages/npc-memory/package.json
COPY packages/neuro-symbolic/package.json packages/neuro-symbolic/package.json
COPY packages/remix-graph/package.json packages/remix-graph/package.json
COPY apps/api-gateway/package.json apps/api-gateway/package.json
COPY apps/web-client/package.json apps/web-client/package.json
COPY services/multiplayer-server/package.json services/multiplayer-server/package.json
RUN pnpm install --frozen-lockfile

COPY packages ./packages
COPY apps ./apps
COPY services/multiplayer-server ./services/multiplayer-server

ARG NEXT_PUBLIC_API_URL=http://localhost:4001
ARG NEXT_PUBLIC_MULTIPLAYER_WS_URL=ws://localhost:4002
ARG NEXT_PUBLIC_ASSET_URL=http://localhost:4003
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_MULTIPLAYER_WS_URL=$NEXT_PUBLIC_MULTIPLAYER_WS_URL
ENV NEXT_PUBLIC_ASSET_URL=$NEXT_PUBLIC_ASSET_URL

RUN pnpm build

# --- Runtime target: API Gateway ---
FROM node:24-slim AS api-gateway
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder --chown=node:node /app /app
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
EXPOSE 4001
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4001/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/api-gateway/dist/index.js"]

# --- Runtime target: Multiplayer WebSocket Server ---
FROM node:24-slim AS multiplayer-server
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder --chown=node:node /app /app
USER node
EXPOSE 4002
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4002/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "services/multiplayer-server/dist/index.js"]

# --- Runtime target: Next.js Web Client ---
FROM node:24-slim AS web-client
WORKDIR /app/apps/web-client
ENV NODE_ENV=production
COPY --from=builder --chown=node:node /app /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npx", "next", "start", "-p", "3000", "-H", "0.0.0.0"]
