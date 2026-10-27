# syntax=docker/dockerfile:1.7
#
# Build context is the REPOSITORY ROOT, not this directory:
#
#   docker build -f apps/api/Dockerfile -t jack-api .
#
# The API is one package in a pnpm workspace and imports @jack/contracts from
# that package's *built* dist, so a context narrowed to apps/api cannot produce
# a working image.

# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS base

# Debian slim, not Alpine. `argon2` publishes prebuilt binaries for glibc only;
# on musl it falls back to compiling from source, which needs a full toolchain
# in the image for no benefit. Prisma's query engine links against OpenSSL,
# which the slim image also does not ship.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable

WORKDIR /app

# ---------------------------------------------------------------------------
FROM base AS build

COPY . .

RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

# There is no postinstall hook in this repo, so nothing generates the Prisma
# client on install. Without this step every model is `any` and the build
# produces thousands of lint/type errors - the exact failure that kept CI red
# before 2026-10-13.
RUN pnpm --filter @jack/api db:generate

# `...` builds @jack/api *and its workspace dependencies*, which is what puts
# packages/contracts/dist on disk.
RUN pnpm turbo run build --filter=@jack/api...

# ---------------------------------------------------------------------------
FROM base AS runtime

ENV NODE_ENV=production

# devDependencies are deliberately kept. The Prisma CLI is one of them, and the
# release runs `prisma migrate deploy` from this same image as a pre-deploy
# task - pruning them would mean building and versioning a second image whose
# only job is to run migrations.
COPY --from=build /app /app

WORKDIR /app/apps/api

# Matches API_PORT in the task definition. Nothing is hardcoded: the app reads
# the port from the environment, and EXPOSE is documentation for the platform.
EXPOSE 4000

# PID 1 is node, so the SIGTERM that ECS/App Runner sends on deploy reaches the
# process and `app.enableShutdownHooks()` can drain in-flight requests.
CMD ["node", "dist/main.js"]
