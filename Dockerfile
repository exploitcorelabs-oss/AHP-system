# Production image for every backend service and the unified web app.
#
# One image, many containers: docker-compose.prod.yml picks what each
# container runs with `working_dir` and `command`. The shared workspace
# packages export TypeScript source, so services run through tsx rather
# than a separate compile step; what makes this a production image is the
# frozen install, the pre-built Prisma client and Next.js build, NODE_ENV,
# and the non-root user.

FROM node:22-slim AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /repo

COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @a-health/database exec prisma generate
# Build the web app once, here, so a container start never compiles.
RUN pnpm --filter a-health-web build

FROM node:22-slim AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=build --chown=node:node /repo /repo
USER node

CMD ["node", "--version"]
