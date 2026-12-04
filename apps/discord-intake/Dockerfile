# Build from the repository root: docker build -f apps/discord-intake/Dockerfile .
# The build stage installs this app's dependencies and bundles each command into one file.
FROM node:26.12.1-trixie-slim AS build
COPY --from=oven/bun:1.4.5-slim /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "pnpm@$(node -p 'require("./package.json").packageManager.split("@")[1]')"
COPY packages ./packages
COPY apps/discord-intake ./apps/discord-intake
RUN pnpm install --frozen-lockfile --prod --filter @bovie/discord-intake...
RUN pnpm --filter @bovie/discord-intake run build

# The final image holds the node runtime and the bundles: discord-intake and discord-store-migrate.
FROM node:26.12.1-trixie-slim
COPY --from=build /app/apps/discord-intake/dist/*.mjs /app/
# discord-store-migrate reads its migrations from the drizzle folder beside it.
COPY --from=build /app/apps/discord-intake/dist/drizzle /app/drizzle
RUN ln -s /app/discord-intake.mjs /usr/local/bin/discord-intake \
 && ln -s /app/discord-store-migrate.mjs /usr/local/bin/discord-store-migrate
USER node
CMD ["discord-intake"]
