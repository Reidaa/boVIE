# Build from the repository root: docker build -f apps/collector-business-france/Dockerfile .
# The build stage installs this app's dependencies and bundles each command into one file.
FROM node:26.12.1-trixie-slim AS build
COPY --from=oven/bun:1.4.5-slim /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "pnpm@$(node -p 'require("./package.json").packageManager.split("@")[1]')"
COPY packages ./packages
COPY apps/collector-business-france ./apps/collector-business-france
RUN pnpm install --frozen-lockfile --prod --filter @bovie/collector-business-france...
RUN pnpm --filter @bovie/collector-business-france run build

# The final image holds the bun runtime and the bundles: collector-business-france and collector-store-migrate.
FROM oven/bun:1.4.5-slim
COPY --from=build /app/apps/collector-business-france/dist/*.mjs /app/
# collector-store-migrate reads its migrations from the drizzle folder beside it.
COPY --from=build /app/apps/collector-business-france/dist/drizzle /app/drizzle
RUN ln -s /app/collector-business-france.mjs /usr/local/bin/collector-business-france \
 && ln -s /app/collector-store-migrate.mjs /usr/local/bin/collector-store-migrate
USER bun
CMD ["collector-business-france"]
