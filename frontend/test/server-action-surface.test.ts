import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Every export of a "use server" module becomes an HTTP endpoint that any
 * client can call with any arguments. Only functions that check the session
 * themselves belong in one. Helpers that take a userId or sign arbitrary S3
 * keys must live in a plain server module instead.
 */
const ALLOWED_ACTIONS: Record<string, string[]> = {
  "actions/generation.ts": ["generateSong", "getPlayUrl"],
  "actions/song.ts": ["renameSong", "setPublishedStatus", "toggleLikeSong"],
};

const SRC = fileURLToPath(new URL("../src", import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

const isServerActionModule = (source: string) =>
  /^\s*(\/\/.*\n|\/\*[\s\S]*?\*\/\s*)*["']use server["']/.test(source);

function exportedNames(source: string) {
  const names = [
    ...source.matchAll(
      /^export\s+(?:default\s+)?(?:async\s+)?(?:function|const|let)\s+(\w+)/gm,
    ),
  ].map((m) => m[1]!);
  return names.sort();
}

describe('"use server" modules', () => {
  const modules = sourceFiles(SRC)
    .map((path) => ({
      file: relative(SRC, path).replaceAll("\\", "/"),
      source: readFileSync(path, "utf8"),
    }))
    .filter(({ source }) => isServerActionModule(source));

  it("are only the reviewed action files", () => {
    expect(modules.map((m) => m.file).sort()).toEqual(
      Object.keys(ALLOWED_ACTIONS).sort(),
    );
  });

  it.each(Object.entries(ALLOWED_ACTIONS))(
    "%s exports only session-checked actions",
    (file, allowed) => {
      const module = modules.find((m) => m.file === file);
      expect(module).toBeDefined();
      expect(exportedNames(module!.source)).toEqual([...allowed].sort());
    },
  );
});
