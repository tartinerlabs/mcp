#!/usr/bin/env node
import { createBingClient } from "./bing/client.ts";
import { createProgram } from "./cli.ts";

// The key is read from BING_API_KEY when a command runs, never from a flag,
// so it stays out of shell history and process listings.
await createProgram(() => createBingClient()).parseAsync();
