---
name: tiger-style
description: How this repo applies TigerBeetle's Tiger Style. Use when you write, refactor or review code, and when you decide whether to fix or to defer an improvement that you found.
---

# Tiger Style

This repo follows [Tiger Style](https://github.com/tigerbeetle/tigerbeetle/blob/main/docs/TIGER_STYLE.md). Its design goals, in order, are safety, performance and developer experience.

## Zero technical debt

- When you find a better design, make it in the same change. Do not defer it because "it costs more than it saves" or "the copies are small".
- Do not make a change that is worse for a design goal. Say which goal and why.
- Ask the user before a change that alters behavior that users see, or a contract. Examples: the OfferEvent wire format, a stored payload, an error message.

## Rules, as they apply to TypeScript here

- **Formatting and naming case:** Biome (`biome.json`) sets them. Do not apply Zig's 4-space indent or `snake_case`.
- **One source of truth:** do not keep a copy or an alias of a value. Derive it. Example: the parsed offer keeps its primary place only in `locations[0]`. Only the wire payload repeats it as `country` and `city`, for old messages.
- **Types before assertions:** make an invalid state impossible to write when a type can do it. Example: `locations: [Location, ...Location[]]` guarantees a primary place.
- **Assertions:** use `node:assert/strict` for programmer errors, such as a broken precondition or invariant. Assert before the first side effect. Example: `publishPage` asserts that each event was on its page before it publishes. Test the negative space: a test must show that the assertion fires.
- **External data is not a programmer error:** reject it with a typed error and handle it. Example: details for another offer raise `UnexpectedResponse`. Do not assert on data from an API, a message or a database.
- **Limits:** give every loop and retry a fixed upper bound, or say why it runs until a stop signal.
- **Say why:** a comment gives the reason, not a repeat of the code.
