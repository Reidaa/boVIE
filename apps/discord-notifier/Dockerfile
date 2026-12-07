# Build from the repository root: docker build -f apps/discord-notifier/Dockerfile .
# The build stage installs this app's dependencies and bundles each command into one file.
FROM node:26.12.1-trixie-slim AS build
COPY --from=oven/bun:1.4.5-slim /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "pnpm@$(node -p 'require("./package.json").packageManager.split("@")[1]')"
COPY packages ./packages
COPY apps/discord-notifier ./apps/discord-notifier
RUN pnpm install --frozen-lockfile --prod --filter @bovie/discord-notifier...
RUN pnpm --filter @bovie/discord-notifier run build

# The final image holds the node runtime and the bundles: discord-notifier and discord-store-migrate.
FROM node:26.12.1-trixie-slim
COPY --from=build /app/apps/discord-notifier/dist/*.mjs /app/
# discord-store-migrate reads its migrations from the drizzle folder beside it.
COPY --from=build /app/apps/discord-notifier/dist/drizzle /app/drizzle
RUN ln -s /app/discord-notifier.mjs /usr/local/bin/discord-notifier \
 && ln -s /app/discord-store-migrate.mjs /usr/local/bin/discord-store-migrate
USER node
CMD ["discord-notifier"]
