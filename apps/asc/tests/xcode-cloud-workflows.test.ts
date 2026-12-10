import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AscClient } from "../src/asc/client.ts";
import { AscApiError } from "../src/utils/errors.ts";
import { mockClient, runCli } from "./team-harness.ts";

const workflow = {
  data: {
    type: "ciWorkflows",
    id: "WF1",
    attributes: {
      name: "Release",
      description: "Ships to TestFlight",
      containerFilePath: "App.xcodeproj",
      isEnabled: true,
      isClean: false,
      isLockedForEditing: false,
    },
  },
};

function client(overrides: Partial<AscClient> = {}) {
  return mockClient({
    get: vi.fn(async (path: string) => {
      if (path === "/v1/ciWorkflows/WF1") return workflow;
      throw new Error(`unexpected GET ${path}`);
    }) as AscClient["get"],
    patch: vi.fn(async () => workflow) as AscClient["patch"],
    ...overrides,
  });
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("xcode-cloud workflows set", () => {
  it("should show the current and new values without --yes and change nothing", async () => {
    const asc = client();
    const result = await runCli(
      [
        "xcode-cloud",
        "workflows",
        "set",
        "WF1",
        "--project",
        "apps/apple/App.xcodeproj",
        "--enabled",
      ],
      asc,
    );
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      dryRun: true,
      action: "set",
      workflow: { id: "WF1", name: "Release", isLockedForEditing: false },
      current: { containerFilePath: "App.xcodeproj", isEnabled: true },
      update: {
        containerFilePath: "apps/apple/App.xcodeproj",
        isEnabled: true,
      },
      changes: true,
    });
    expect(asc.patch).not.toHaveBeenCalled();
    expect(result.stderr).toContain("Dry run");
  });

  it("should patch only the fields that differ with --yes", async () => {
    const asc = client();
    const result = await runCli(
      [
        "xcode-cloud",
        "workflows",
        "set",
        "WF1",
        "--project",
        "apps/apple/App.xcodeproj",
        "--name",
        "Release",
        "--no-enabled",
        "--clean",
        "--yes",
      ],
      asc,
    );
    expect(result.exitCode).toBe(0);
    expect(asc.patch).toHaveBeenCalledWith("/v1/ciWorkflows/WF1", {
      data: {
        type: "ciWorkflows",
        id: "WF1",
        attributes: {
          containerFilePath: "apps/apple/App.xcodeproj",
          isEnabled: false,
          isClean: true,
        },
      },
    });
    expect(JSON.parse(result.stdout)).toEqual({
      dryRun: false,
      action: "set",
      workflowId: "WF1",
      changed: ["containerFilePath", "isEnabled", "isClean"],
    });
  });

  it("should send nothing when every value is already set", async () => {
    const asc = client();
    const result = await runCli(
      ["xcode-cloud", "workflows", "set", "WF1", "--no-clean", "--yes"],
      asc,
    );
    expect(result.exitCode).toBe(0);
    expect(asc.patch).not.toHaveBeenCalled();
    expect(JSON.parse(result.stdout).changed).toEqual([]);
  });

  it("should refuse no fields and an absolute project path", async () => {
    const none = await runCli(
      ["xcode-cloud", "workflows", "set", "WF1"],
      client(),
    );
    expect(none.exitCode).toBe(1);
    expect(none.stderr).toContain("Give at least one field");

    const absolute = await runCli(
      ["xcode-cloud", "workflows", "set", "WF1", "--project", "/App.xcodeproj"],
      client(),
    );
    expect(absolute.exitCode).toBe(1);
    expect(absolute.stderr).toContain("relative to the repository root");
  });

  it("should still list a product's workflows", async () => {
    const asc = mockClient({
      get: vi.fn(async () => ({ data: [] })) as AscClient["get"],
    });
    const result = await runCli(["xcode-cloud", "workflows", "PROD1"], asc);
    expect(result.exitCode).toBe(0);
    expect(asc.get).toHaveBeenCalledWith(
      "/v1/ciProducts/PROD1/workflows",
      expect.anything(),
    );
  });

  it("should name the Xcode Cloud role on a 403", async () => {
    const asc = client({
      patch: vi.fn(async () => {
        throw new AscApiError(403, {});
      }) as AscClient["patch"],
    });
    const result = await runCli(
      ["xcode-cloud", "workflows", "set", "WF1", "--no-enabled", "--yes"],
      asc,
    );
    expect(result.stderr).toContain("[permission]");
    expect(result.stderr).toContain("Xcode Cloud");
  });
});
