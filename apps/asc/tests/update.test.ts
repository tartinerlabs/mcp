import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProgram } from "../src/cli.ts";
import { CHECKOUT, type StepRunner } from "../src/commands/update.ts";
import { CredentialsError, LocalCommandError } from "../src/utils/errors.ts";

async function run(args: string[], runStep: StepRunner) {
  let stderr = "";
  // asc update must not ask for an App Store Connect key.
  const program = createProgram(
    () => {
      throw new CredentialsError("no key");
    },
    { runStep },
  );
  const all = (command: Command): Command[] => [
    command,
    ...command.commands.flatMap(all),
  ];
  for (const command of all(program)) {
    command.exitOverride().configureOutput({
      writeErr: (text) => {
        stderr += text;
      },
    });
  }
  const exitCode = await program
    .parseAsync(args, { from: "user" })
    .then(() => 0)
    .catch((error: { exitCode?: number }) => error.exitCode ?? 1);
  const stdout = vi
    .mocked(console.log)
    .mock.calls.map(([text]) => text)
    .join("\n");
  return { exitCode, stdout, stderr };
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("asc update", () => {
  it("finds the repository root", () => {
    expect(existsSync(join(CHECKOUT, "pnpm-lock.yaml"))).toBe(true);
  });

  it("only prints the steps without --yes", async () => {
    const runStep = vi.fn<StepRunner>();
    const { exitCode, stdout, stderr } = await run(["update"], runStep);
    expect(exitCode).toBe(0);
    expect(runStep).not.toHaveBeenCalled();
    expect(JSON.parse(stdout)).toEqual({
      dryRun: true,
      checkout: CHECKOUT,
      steps: ["git pull --ff-only", "pnpm install", "pnpm build"],
    });
    expect(stderr).toContain("Dry run");
  });

  it("pulls, installs and builds in the checkout with --yes", async () => {
    const runStep = vi.fn<StepRunner>(async () => {});
    const { exitCode, stdout } = await run(["update", "--yes"], runStep);
    expect(exitCode).toBe(0);
    expect(runStep.mock.calls).toEqual([
      ["git", ["pull", "--ff-only"], CHECKOUT],
      ["pnpm", ["install"], CHECKOUT],
      ["pnpm", ["build"], CHECKOUT],
    ]);
    expect(JSON.parse(stdout).dryRun).toBe(false);
  });

  it("stops at the first failing step", async () => {
    const runStep = vi.fn<StepRunner>(async (command) => {
      if (command === "git") {
        throw new LocalCommandError("git pull --ff-only failed.");
      }
    });
    const { exitCode, stderr } = await run(["update", "--yes"], runStep);
    expect(exitCode).toBe(1);
    expect(runStep).toHaveBeenCalledTimes(1);
    expect(stderr).toContain("[unavailable] git pull --ff-only failed.");
  });
});
