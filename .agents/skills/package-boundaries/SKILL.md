---
name: package-boundaries
description: Where code and data live in this monorepo. Use when adding to a shared package in `packages/`, moving code between `packages/` and `apps/`, or adding a field to a shared table or type.
---

# Package boundaries

A shared package in `packages/` holds only what two or more apps use, or what the wire contract (the OfferEvent schema in `@bovie/offer-events`) needs. Everything else lives in the one app that uses it.

## Rule

- Each field of a shared table or type has a consumer outside the app it came from. A field that only one source uses lives in that source's collector, in `apps/collector-<source>/`.
- A collector adds its own data next to the shared data. It does not widen the shared shape. Example: the Business France geographic zones live in `apps/collector-business-france/src/geozone.ts`. Each zone lists its country codes. The collector's `COUNTRIES` table (`apps/collector-business-france/src/country-data.ts`) has no zone field, and nothing in the shared `@bovie/offer-events` knows the zones.
- When a shared package and one app both need the same source data for different jobs, each keeps its own copy, named for its job. The copies then change for their own reasons. Example: the Business France collector owns `COUNTRIES` (`apps/collector-business-france/src/country-data.ts`) for its CLI and searches. `@bovie/offer-events` owns `LEGACY_COUNTRY_NAMES`, a fixed map that reads country names in old messages.
- When data moves out of a shared package, a test in the receiving app checks it against the shared data that stays. Examples in `apps/collector-business-france/test/country.test.ts`: every Business France country is in exactly one zone, and the OfferEvent schema keeps every Business France country code.

## Check

Before a shared package gets a new field or export, grep `apps/` and `packages/` for its consumers. If the only consumer is one app, put it in that app.
