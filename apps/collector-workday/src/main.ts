#!/usr/bin/env bun
import { requireBun } from "@bovie/cli-common";
import { main } from "./cli.ts";

requireBun("collector-workday");
await main(process.argv);
