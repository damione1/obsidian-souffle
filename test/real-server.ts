import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";

const APP = "/Applications/Soufflé.app";
const SERVER = `${APP}/Contents/MacOS/souffle-mcp`;
const ownFolders = new Set<string>();

/** Why the tests with the real server cannot run here, or false. */
export function reasonToSkip(): string | false {
  if (!existsSync(SERVER)) return "Soufflé is not installed";
  const version = execFileSync("/usr/bin/plutil", ["-extract", "CFBundleShortVersionString", "raw", `${APP}/Contents/Info.plist`], { encoding: "utf8" }).trim();
  const [major = 0, minor = 0] = version.split(".").map(Number);
  return major === 0 && minor < 24 ? `Soufflé ${version} is older than 0.24.0` : false;
}

export function makeDatabaseFolder(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "obsidian-souffle-server-")));
  ownFolders.add(folder);
  return folder;
}

export function removeDatabaseFolder(folder: string): void {
  if (!ownFolders.delete(folder)) throw new Error("This folder was not made by this helper.");
  rmSync(folder, { recursive: true, force: true });
}

/**
 * The only place where a test starts the real server. Without SOUFFLE_DB it would open the real
 * meetings of the person who runs the tests, so the database must be in a folder made above.
 */
export function startRealServer(database: string | undefined, start: typeof spawn = spawn): ChildProcessWithoutNullStreams {
  if (!database) throw new Error("Refused: no database was given.");
  const real = realpathSync(database);
  const folder = [...ownFolders].find((own) => real.startsWith(own + sep));
  if (folder === undefined || !folder.startsWith(realpathSync(tmpdir()) + sep)) {
    throw new Error("Refused: the database is not in a temporary folder of this helper.");
  }
  if (!statSync(real).isFile()) throw new Error("Refused: the database is not a file.");
  return start(SERVER, [], { cwd: "/", env: { HOME: folder, SOUFFLE_DB: real } });
}
