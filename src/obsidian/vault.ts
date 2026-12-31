import { MarkdownView, type App, type TFile } from "obsidian";
import { pathKey } from "../core/filename.ts";
import type { VaultPort } from "../core/ports.ts";

/** Thrown in the callback of Vault.process, so that nothing is returned to write. */
class NothingToWrite extends Error {}

export class ObsidianVault implements VaultPort {
  readonly #app: App;

  constructor(app: App) {
    this.#app = app;
  }

  list(): string[] {
    return this.#app.vault.getMarkdownFiles().map((file) => file.path);
  }

  /** A file that a failed creation has left may not be in the index yet. */
  read(path: string): Promise<string> {
    const { vault } = this.#app;
    const file = vault.getFileByPath(path);
    return file ? vault.read(file) : vault.adapter.read(path);
  }

  async process(path: string, change: (text: string) => string | null): Promise<void> {
    try {
      await this.#app.vault.process(this.#file(path), (text) => {
        const changed = change(text);
        if (changed === null) throw new NothingToWrite();
        return changed;
      });
    } catch (error) {
      if (!(error instanceof NothingToWrite)) throw error;
    }
  }

  async create(path: string, text: string): Promise<void> {
    await this.#app.vault.create(path, text);
  }

  /** Does not wait for the links in other notes: Obsidian may ask the person about them first. */
  async rename(path: string, newPath: string): Promise<void> {
    const { vault, fileManager } = this.#app;
    const file = this.#file(path);
    await new Promise<void>((resolve, reject) => {
      const moved = vault.on("rename", (renamed) => {
        if (renamed === file) resolve();
      });
      fileManager.renameFile(file, newPath).then(resolve, reject).finally(() => vault.offref(moved));
    });
  }

  async createFolder(path: string): Promise<void> {
    await this.#app.vault.createFolder(path);
  }

  async exists(path: string): Promise<boolean> {
    const slash = path.lastIndexOf("/");
    const parent = slash === -1 ? this.#app.vault.getRoot() : this.#app.vault.getFolderByPath(path.slice(0, slash));
    if (parent?.children.some((child) => pathKey(child.path) === pathKey(path))) return true;
    return this.#app.vault.adapter.exists(path);
  }

  spelling(path: string): string {
    const known = new Map(this.#app.vault.getAllFolders().map((folder) => [pathKey(folder.path), folder.path]));
    const parts = path.split("/");
    for (let count = parts.length; count > 0; count--) {
      const folder = known.get(pathKey(parts.slice(0, count).join("/")));
      if (folder !== undefined) return [folder, ...parts.slice(count)].join("/");
    }
    return path;
  }

  editorTexts(path: string): string[] {
    const texts: string[] = [];
    this.#app.workspace.iterateAllLeaves(({ view }) => {
      if (view instanceof MarkdownView && view.file?.path === path) texts.push(view.getViewData());
    });
    return texts;
  }

  #file(path: string): TFile {
    const file = this.#app.vault.getFileByPath(path);
    if (!file) throw new Error("The note is gone.");
    return file;
  }
}
