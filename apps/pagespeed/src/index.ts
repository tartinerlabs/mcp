#!/usr/bin/env node
import { createProgram } from "./cli.ts";
import { createPageSpeedClient } from "./google/client.ts";

// The key is read from GOOGLE_API_KEY when a command runs, never from a flag,
// so it stays out of shell history and process listings.
await createProgram(() => createPageSpeedClient()).parseAsync();
