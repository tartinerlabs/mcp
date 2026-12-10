import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as z from "zod";
import { LocalCommandError } from "../utils/errors.ts";

// Updates the checkout this CLI runs from: asc is run from a clone (a launcher
// script points at apps/asc/dist/index.js), so updating means pulling and
// rebuilding that clone. The other CLIs in the clone are rebuilt too.

/** The repository root: four levels up from src/commands or dist/commands. */
export const CHECKOUT = fileURLToPath(new URL("../../../../", import.meta.url));

const STEPS: [string, string[]][] = [
  ["git", ["pull", "--ff-only"]],
  ["pnpm", ["install"]],
  ["pnpm", ["build"]],
];

/** Runs one command in `cwd`; its output goes to stderr so stdout stays JSON. */
export type StepRunner = (
  command: string,
  args: string[],
  cwd: string,
) => Promise<void>;

export const runStep: StepRunner = (command, args, cwd) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", 2, 2] });
    const name = [command, ...args].join(" ");
    child.on("error", () =>
      reject(new LocalCommandError(`Could not run ${name}.`)),
    );
    child.on("close", (code) =>
      code === 0
        ? resolve()
        : reject(
            new LocalCommandError(`${name} failed with exit code ${code}.`),
          ),
    );
  });

export const updateInput = z.object({ yes: z.boolean().optional() });

/** Pulls the checkout (fast-forward only), installs dependencies and builds. */
export async function updateCheckout(
  input: z.output<typeof updateInput>,
  run: StepRunner = runStep,
  checkout: string = CHECKOUT,
) {
  const steps = STEPS.map(([command, args]) => [command, ...args].join(" "));
  if (!input.yes) return { dryRun: true, checkout, steps };
  for (const [command, args] of STEPS) {
    await run(command, args, checkout);
  }
  return { dryRun: false, checkout, steps };
}
