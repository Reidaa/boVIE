SHELL := "/bin/sh"

TURBO := "pnpm exec turbo run"

i:
	pnpm install

upgrade:
	pnpm update --recursive

fmt:
	{{TURBO}} format

lint:
	{{TURBO}} lint format:check

typecheck:
	{{TURBO}} check

test:
	{{TURBO}} test

check:
	{{TURBO}} lint format:check check test

clean:
	rm -rf .turbo apps/*/dist packages/*/dist

run app="collector-business-france" *args="":
	pnpm --filter @bovie/{{app}} start {{args}}

run-help app="collector-business-france":
	pnpm --filter @bovie/{{app}} start --help

up:
	docker compose up -d --wait postgres nats

migrate store="collector-store":
	pnpm --filter @bovie/{{store}} migrate

build:
	{{TURBO}} build

verify-packages:
	{{TURBO}} verify:packages

workers:
	docker compose --profile workers up --build -d discord-intake discord-sender

down:
	docker compose down

pre-commit:
	pnpm exec prek run --all-files
