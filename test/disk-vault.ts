import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { VaultPort } from "../src/core/ports.ts";

/** A vault on the real file system, in a folder made by the test. */
export class DiskVault implements VaultPort {
  readonly root: string;
  writes = 0;

  constructor(root: string) {
    this.root = root;
  }

  list(): string[] {
    return readdirSync(this.root, { recursive: true, encoding: "utf8" }).filter((path) => path.endsWith(".md")).sort();
  }

  read(path: string): Promise<string> {
    return readFile(join(this.root, path), "utf8");
  }

  async process(path: string, change: (text: string) => string | null): Promise<void> {
    await Promise.resolve();
    const changed = change(readFileSync(join(this.root, path), "utf8"));
    if (changed === null) return;
    this.writes++;
    writeFileSync(join(this.root, path), changed);
  }

  async create(path: string, text: string): Promise<void> {
    this.writes++;
    await writeFile(join(this.root, path), text, { flag: "wx" });
  }

  async rename(path: string, newPath: string): Promise<void> {
    this.writes++;
    await rename(join(this.root, path), join(this.root, newPath));
  }

  async createFolder(path: string): Promise<void> {
    this.writes++;
    await mkdir(join(this.root, path));
  }

  async exists(path: string): Promise<boolean> {
    await Promise.resolve();
    return existsSync(join(this.root, path));
  }

  spelling(path: string): string {
    return path;
  }

  editorTexts(): string[] {
    return [];
  }
}
