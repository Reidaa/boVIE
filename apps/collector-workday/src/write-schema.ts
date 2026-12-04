/** Rewrite `boards.schema.json` from the board schema: `pnpm --filter @bovie/collector-workday schema`. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { boardsJsonSchema } from "./api.ts";

writeFileSync(
  join(import.meta.dirname, "..", "boards.schema.json"),
  `${JSON.stringify(boardsJsonSchema(), null, 2)}\n`,
);
