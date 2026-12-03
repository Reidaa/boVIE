# Build from the repository root: docker build -f apps/discord-sender/Dockerfile .
# The build stage installs this app's dependencies and bundles each command into one file.
FROM node:26.12.1-trixie-slim AS build
COPY --from=oven/bun:1.4.5-slim /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "pnpm@$(node -p 'require("./package.json").packageManager.split("@")[1]')"
COPY packages ./packages
COPY apps/discord-sender ./apps/discord-sender
RUN pnpm install --frozen-lockfile --prod --filter @bovie/discord-sender...
RUN pnpm --filter @bovie/discord-sender run build

# The final image holds the node runtime and the bundles: discord-sender and discord-store-migrate.
FROM node:26.12.1-trixie-slim
COPY --from=build /app/apps/discord-sender/dist/*.mjs /app/
# discord-store-migrate reads its migrations from the drizzle folder beside it.
COPY --from=build /app/apps/discord-sender/dist/drizzle /app/drizzle
RUN ln -s /app/discord-sender.mjs /usr/local/bin/discord-sender \
 && ln -s /app/discord-store-migrate.mjs /usr/local/bin/discord-store-migrate
USER node
CMD ["discord-sender"]
