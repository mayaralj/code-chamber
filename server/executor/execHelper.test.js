import { describe, it, expect } from "vitest";
import {
  execWithStdin,
  execFileAsync,
  MAX_OUTPUT_BYTES,
} from "./execHelper.js";

describe("execWithStdin", () => {
  it("passes stdin to the process and resolves with stdout on exit code 0", async () => {
    const out = await execWithStdin(
      process.execPath,
      [
        "-e",
        'const fs = require("fs"); const input = fs.readFileSync(0, "utf8"); process.stdout.write("echo:" + input);',
      ],
      "hello world",
      5000,
    );
    expect(out).toBe("echo:hello world");
  });

  it("rejects with runtime_error on non-zero exit with stderr", async () => {
    await expect(
      execWithStdin(
        process.execPath,
        ["-e", 'console.error("boom"); process.exit(1);'],
        "",
        5000,
      ),
    ).rejects.toMatchObject({
      type: "runtime_error",
      exitCode: 1,
      stderr: "boom",
    });
  });

  it("kills the process and rejects with timeout when exceeding timeoutMs", async () => {
    await expect(
      execWithStdin(
        process.execPath,
        ["-e", "setInterval(() => {}, 1000);"],
        "",
        200,
      ),
    ).rejects.toMatchObject({
      type: "timeout",
      message: "Execution timed out",
    });
  });

  it("treats exit codes 124, 137, and 143 with empty stderr as timeout", async () => {
    for (const code of [124, 137, 143]) {
      await expect(
        execWithStdin(
          process.execPath,
          ["-e", `process.exit(${code});`],
          "",
          5000,
        ),
      ).rejects.toMatchObject({
        type: "timeout",
        exitCode: code,
      });
    }
  });

  it("kills the process and rejects with output_limit when stdout exceeds MAX_OUTPUT_BYTES", async () => {
    const overLimit = MAX_OUTPUT_BYTES + 1024;
    await expect(
      execWithStdin(
        process.execPath,
        ["-e", `process.stdout.write("a".repeat(${overLimit}));`],
        "",
        5000,
      ),
    ).rejects.toMatchObject({
      type: "output_limit",
      message: "Output Limit Exceeded",
    });
  });

  it("kills the process and rejects with output_limit when stderr exceeds MAX_OUTPUT_BYTES", async () => {
    const overLimit = MAX_OUTPUT_BYTES + 1024;
    await expect(
      execWithStdin(
        process.execPath,
        ["-e", `process.stderr.write("e".repeat(${overLimit}));`],
        "",
        5000,
      ),
    ).rejects.toMatchObject({
      type: "output_limit",
      message: "Output Limit Exceeded",
    });
  });

  it("allows stdout up to MAX_OUTPUT_BYTES without rejecting", async () => {
    const out = await execWithStdin(
      process.execPath,
      ["-e", `process.stdout.write("x".repeat(${MAX_OUTPUT_BYTES}));`],
      "",
      5000,
    );
    expect(out.length).toBe(MAX_OUTPUT_BYTES);
  });
});

describe("execFileAsync", () => {
  it("executes a binary directly without shell expansion", async () => {
    const { stdout } = await execFileAsync(process.execPath, [
      "-e",
      "console.log(process.argv[1])",
      "$(echo injected)",
    ]);
    expect(stdout.trim()).toBe("$(echo injected)");
  });
});
