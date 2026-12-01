import { describe, expect, it } from "vitest";
import { buildCodeCommand } from "../src";

describe("buildCodeCommand (item 15)", () => {
  const program = 'import os\nx = "$HOME `id`"\nprint(x)\n';

  it("passes multi-line code intact, with no shell expansion, via base64 on stdin", () => {
    const cmd = buildCodeCommand("python", program);
    expect(cmd).not.toContain("\n");
    expect(cmd).not.toMatch(/\$HOME|`id`/);
    const b64 = /'([A-Za-z0-9+/=]+)'/.exec(cmd)![1];
    expect(Buffer.from(b64, "base64").toString()).toBe(program);
    expect(cmd).toMatch(/\| base64 -d \| python3 -$/);
  });

  it("uses node for node and passes shell commands through unchanged", () => {
    expect(buildCodeCommand("node", "console.log(1)\nconsole.log(2)")).toMatch(/\| base64 -d \| node$/);
    expect(buildCodeCommand("shell", "echo hi && ls")).toBe("echo hi && ls");
  });
});
