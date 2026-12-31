import { pathKey } from "../src/core/filename.ts";
import type { VaultPort } from "../src/core/ports.ts";

type Operation = "read" | "process" | "create" | "rename" | "createFolder" | "exists";

/** A vault in memory that behaves like the file system of a Mac: case is kept, and does not count. */
export class MemoryVault implements VaultPort {
  readonly files = new Map<string, { path: string; text: string }>();
  readonly folders = new Map<string, string>();
  readonly editors = new Map<string, string[]>();
  /** Every call that may write, successful or not. */
  readonly writes: string[] = [];
  /** Called before each operation. It may change the vault, or throw. */
  before: (operation: Operation, path: string) => void = () => undefined;

  put(path: string, text: string): void {
    const parts = path.split("/").slice(0, -1);
    for (let count = 1; count <= parts.length; count++) {
      const folder = parts.slice(0, count).join("/");
      if (!this.folders.has(pathKey(folder))) this.folders.set(pathKey(folder), folder);
    }
    this.files.set(pathKey(path), { path, text });
  }

  text(path: string): string {
    const file = this.files.get(pathKey(path));
    if (!file) throw new Error(`no file ${path}`);
    return file.text;
  }

  delete(path: string): void {
    this.files.delete(pathKey(path));
  }

  move(from: string, to: string): void {
    const text = this.text(from);
    this.delete(from);
    this.put(to, text);
  }

  paths(): string[] {
    return [...this.files.values()].map(({ path }) => path).sort();
  }

  snapshot(): Record<string, string> {
    return Object.fromEntries([...this.files.values()].map(({ path, text }) => [path, text]));
  }

  list(): string[] {
    return this.paths().filter((path) => path.endsWith(".md"));
  }

  async read(path: string): Promise<string> {
    await Promise.resolve();
    this.before("read", path);
    return this.text(path);
  }

  async process(path: string, change: (text: string) => string | null): Promise<void> {
    await Promise.resolve();
    this.before("process", path);
    const changed = change(this.text(path));
    if (changed === null) return;
    this.writes.push(`process ${path}`);
    this.put(path, changed);
  }

  async create(path: string, text: string): Promise<void> {
    await Promise.resolve();
    this.writes.push(`create ${path}`);
    this.before("create", path);
    if (this.files.has(pathKey(path))) throw new Error("File already exists.");
    if (!this.folders.has(pathKey(path.split("/").slice(0, -1).join("/")))) throw new Error("ENOENT");
    this.put(path, text);
  }

  async rename(path: string, newPath: string): Promise<void> {
    await Promise.resolve();
    this.writes.push(`rename ${path} to ${newPath}`);
    this.before("rename", path);
    if (pathKey(path) !== pathKey(newPath) && this.files.has(pathKey(newPath))) throw new Error("Destination file already exists!");
    this.move(path, newPath);
    const texts = this.editors.get(path);
    if (texts) this.editors.set(newPath, texts);
    this.editors.delete(path);
  }

  async createFolder(path: string): Promise<void> {
    await Promise.resolve();
    this.writes.push(`createFolder ${path}`);
    this.before("createFolder", path);
    if (await this.exists(path)) throw new Error("Folder already exists.");
    this.folders.set(pathKey(path), path);
  }

  async exists(path: string): Promise<boolean> {
    await Promise.resolve();
    this.before("exists", path);
    return this.files.has(pathKey(path)) || this.folders.has(pathKey(path));
  }

  spelling(path: string): string {
    const parts = path.split("/");
    for (let count = parts.length; count > 0; count--) {
      const known = this.folders.get(pathKey(parts.slice(0, count).join("/")));
      if (known !== undefined) return [known, ...parts.slice(count)].join("/");
    }
    return path;
  }

  editorTexts(path: string): string[] {
    return this.editors.get(path) ?? [];
  }
}
