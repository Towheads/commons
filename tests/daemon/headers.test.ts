import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { LABEL, LOG, PLIST, SOCKET } from "../../src/daemon/paths.ts";
import { STATE_FILE } from "../../src/state/state.ts";
import { ROOT } from "./helpers.ts";

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const SCRIPTS = ["scripts/daemon-install", "scripts/daemon-uninstall", "scripts/statusline"];

/** The comment block a script opens with, after its shebang. */
function header(path: string): string {
  const lines = read(path).split("\n");
  expect(lines[0]).toMatch(/^#!/);
  const block: string[] = [];
  for (const line of lines.slice(1)) {
    if (!line.startsWith("#")) break;
    block.push(line);
  }
  return block.join("\n");
}

describe("each script opens with a header the agent can read aloud", () => {
  test.each(SCRIPTS)("%s names the files it touches and the removal command", (path) => {
    const h = header(path);
    expect(h).toContain(SOCKET);
    expect(h).toContain(`~/${PLIST}`);
    expect(h).toContain("scripts/daemon-uninstall");
    expect(h).toMatch(/network calls?/i);
  });

  test.each(["scripts/daemon-install", "scripts/daemon-uninstall"])(
    "%s names the service definition and the template",
    (path) => {
      const h = header(path);
      expect(h).toContain(LABEL);
      expect(h).toContain("scripts/daemon.plist.template");
    },
  );

  test("the install header names the network call, the notifier, the log and the state file", () => {
    const h = header("scripts/daemon-install");
    for (const word of ["git fetch", "osascript", LOG, STATE_FILE, "launchctl"]) {
      expect(h).toContain(word);
    }
  });

  test("the scripts with no network call say none", () => {
    expect(header("scripts/daemon-uninstall")).toMatch(/Network calls: none/);
    expect(header("scripts/statusline")).toMatch(/Network calls: none/);
  });

  test.each(SCRIPTS)("%s: every path its header names is one the code uses", (path) => {
    const h = header(path);
    const known = new Set([SOCKET, LOG, STATE_FILE]);
    for (const m of h.matchAll(/\.commons\/[\w.]*\w/g)) expect(known, m[0]).toContain(m[0]);
    for (const m of h.matchAll(/~\/Library\/[\w./-]*\w/g)) expect(m[0]).toBe(`~/${PLIST}`);
    for (const m of h.matchAll(/scripts\/[\w.-]*\w/g))
      expect(existsSync(join(ROOT, m[0])), m[0]).toBe(true);
  });
});

describe("the code agrees with the headers", () => {
  test("install and uninstall use the plist path the paths module names", () => {
    for (const path of ["scripts/daemon-install", "scripts/daemon-uninstall"]) {
      expect(read(path)).toContain(`plist="$HOME/${PLIST}"`);
    }
  });

  test("uninstall removes the socket the daemon serves on", () => {
    expect(read("scripts/daemon-uninstall")).toContain(`"$root/${SOCKET}"`);
  });

  test("the template carries the label and sends output to the log the header names", () => {
    const t = read("scripts/daemon.plist.template");
    expect(t).toContain(`<string>${LABEL}</string>`);
    expect(t).toContain(`<string>@CLONE@/${LOG}</string>`);
    expect(t).toContain("@CLONE@/src/daemon/main.ts");
  });

  test("the statusline script reads the socket the daemon serves on", () => {
    expect(read("src/daemon/paths.ts")).toContain(`"${SOCKET}"`);
    expect(read("scripts/statusline")).toContain("src/daemon/statusline.ts");
  });
});
