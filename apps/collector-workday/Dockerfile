# Build from the repository root: docker build -f apps/collector-workday/Dockerfile .
# The build stage installs this app's dependencies and bundles each command into one file.
FROM node:26.12.1-trixie-slim AS build
COPY --from=oven/bun:1.4.5-slim /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "pnpm@$(node -p 'require("./package.json").packageManager.split("@")[1]')"
COPY packages ./packages
COPY apps/collector-workday ./apps/collector-workday
RUN pnpm install --frozen-lockfile --prod --filter @bovie/collector-workday...
RUN pnpm --filter @bovie/collector-workday run build

# The final image holds the bun runtime and the bundles: collector-workday and collector-store-migrate.
FROM oven/bun:1.4.5-slim
COPY --from=build /app/apps/collector-workday/dist/*.mjs /app/
# collector-store-migrate reads its migrations from the drizzle folder beside it.
COPY --from=build /app/apps/collector-workday/dist/drizzle /app/drizzle
RUN ln -s /app/collector-workday.mjs /usr/local/bin/collector-workday \
 && ln -s /app/collector-store-migrate.mjs /usr/local/bin/collector-store-migrate
USER bun
CMD ["collector-workday"]
