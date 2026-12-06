# API image. Build from the repository root (the lockfile and workspaces live there):
#   docker build -f apps/api/Dockerfile -t ignis-api .
#
# Run:      docker run -p 3000:3000 -e DATABASE_URL=... -e SESSION_SECRET=... ignis-api
# Migrate:  docker run --rm -e DATABASE_URL=... -e SESSION_SECRET=... ignis-api node dist/db/cli.js up

ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-slim AS base
WORKDIR /app
# npm ci needs every workspace manifest to match the lockfile, even the ones it does not install.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

# Compile TypeScript (needs devDependencies).
FROM base AS build
RUN npm ci -w @ignis/api --include=dev
COPY apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/
COPY apps/api/src apps/api/src
RUN npm run build -w @ignis/api

# Runtime dependencies only.
FROM base AS prod-deps
# mkdir: npm only creates apps/api/node_modules when a version conflict forces a nested install.
RUN npm ci -w @ignis/api --omit=dev && npm cache clean --force && mkdir -p apps/api/node_modules

FROM node:${NODE_VERSION}-slim AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/package.json ./
COPY --from=prod-deps /app/apps/api/package.json apps/api/
COPY --from=prod-deps /app/apps/api/node_modules apps/api/node_modules
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/migrations apps/api/migrations
# Read at runtime by the LLM client (dist/llm -> ../../prompts); server.ts loads them at boot.
COPY apps/api/prompts apps/api/prompts

WORKDIR /app/apps/api
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
