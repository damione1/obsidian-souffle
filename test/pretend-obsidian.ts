import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import type { SettingDefinitionItem } from "obsidian";

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL("../src/main.ts", import.meta.url))],
  bundle: true,
  format: "cjs",
  platform: "node",
  external: ["obsidian"],
  write: false,
});
export const code = outputFiles[0]?.text ?? "";

export class FakeElement {
  text = "";
  disabled = false;
  children: FakeElement[] = [];
  readonly tag: string;
  readonly #listeners: [string, (event: object) => void][] = [];

  constructor(tag = "div", text = "") {
    this.tag = tag;
    this.text = text;
  }

  createDiv(options?: { text?: string }) { return this.createEl("div", options); }
  createSpan(options?: { text?: string }) { return this.createEl("span", options); }
  createEl(tag: string, options?: { text?: string }) {
    const child = new FakeElement(tag, options?.text);
    this.children.push(child);
    return child;
  }
  append(child: FakeElement) { this.children.push(child); }
  setText(text: string) { this.text = text; }
  empty() { this.text = ""; this.children = []; }
  addEventListener(name: string, listener: (event: object) => void) { this.#listeners.push([name, listener]); }
  send(name: string, event: object = {}) {
    for (const [known, listener] of this.#listeners) if (known === name) listener({ stopPropagation() { /* nothing above */ }, preventDefault() { /* no default */ }, ...event });
  }
  all(): FakeElement[] { return [this, ...this.children.flatMap((child) => child.all())]; }
  texts(): string[] { return this.all().map(({ text }) => text).filter((text) => text !== ""); }
  button(text: string): FakeElement {
    const found = this.all().find((element) => element.tag === "button" && element.text === text);
    if (!found) throw new Error(`no button ${text} in ${this.texts().join(" | ")}`);
    return found;
  }
  click(text: string) { this.button(text).send("click"); }
}

class FakeText {
  readonly inputEl = new FakeElement("input");
  #changed: (value: string) => void = () => undefined;
  setValue(value: string) { this.inputEl.text = value; return this; }
  onChange(changed: (value: string) => void) {
    this.#changed = changed;
    this.inputEl.addEventListener("input", () => this.#changed(this.inputEl.text));
    return this;
  }
}

class FakeButton {
  readonly #element: FakeElement;
  constructor(element: FakeElement) { this.#element = element; }
  setButtonText(text: string) { this.#element.setText(text); return this; }
  setCta() { return this; }
  onClick(clicked: () => void) { this.#element.addEventListener("click", clicked); return this; }
}

export class FakeSetting {
  readonly infoEl: FakeElement;
  readonly controlEl: FakeElement;
  constructor(parent: FakeElement) {
    this.infoEl = parent.createDiv();
    this.controlEl = parent.createDiv();
  }
  setName(name: string) { this.infoEl.createDiv({ text: name }); return this; }
  setDesc(text: string) { this.infoEl.createDiv({ text }); return this; }
  addText(use: (text: FakeText) => void) {
    const text = new FakeText();
    this.controlEl.append(text.inputEl);
    use(text);
    return this;
  }
  addButton(use: (button: FakeButton) => void) { use(new FakeButton(this.controlEl.createEl("button"))); return this; }
}

export class FakeModal {
  readonly contentEl = new FakeElement();
  readonly app: unknown;
  title = "";
  isOpen = false;
  static opened: FakeModal[] = [];
  constructor(app: unknown) { this.app = app; }
  setTitle(title: string) { this.title = title; }
  open() { this.isOpen = true; FakeModal.opened.push(this); this.onOpen(); }
  close() { this.isOpen = false; this.onClose(); }
  onOpen() { /* for the plugin */ }
  onClose() { /* for the plugin */ }
  type(value: string) {
    const input = this.contentEl.all().find(({ tag }) => tag === "input");
    if (!input) throw new Error("no field");
    input.text = value;
    input.send("input");
  }
}

export class FakeNotice {
  readonly messageEl = new FakeElement();
  hidden = false;
  constructor(text: string, notices: FakeNotice[]) { this.messageEl.text = text; notices.push(this); }
  hide() { this.hidden = true; }
}

class MarkdownView {
  readonly file: { path: string };
  data: string;
  constructor(path: string, data: string) { this.file = { path }; this.data = data; }
  getViewData() { return this.data; }
}

interface File { path: string }
interface Folder extends File { children: File[] }
export interface Command { id: string; name: string; callback: () => void; hotkeys?: unknown }
export interface Tab { getSettingDefinitions(): SettingDefinitionItem[] }

/**
 * A pretend Obsidian that runs the built plugin. Its disk tells upper case from lower case, so the
 * plugin has to compare without case itself. No process starts except through `spawn`.
 */
export class PretendObsidian {
  readonly files = new Map<string, string>();
  readonly folders = new Set<string>();
  readonly storage = new Map<string, string>();
  storageIsFull = false;
  readonly writes: string[] = [];
  /** How each call of Vault.process ended. */
  readonly processed: ("written" | "thrown")[] = [];
  readonly commands: Command[] = [];
  readonly tabs: Tab[] = [];
  readonly notices: FakeNotice[] = [];
  readonly modals: FakeModal[] = [];
  readonly views: MarkdownView[] = [];
  /** What Obsidian does with the links after a rename. It may wait for the person. */
  updateLinks: () => Promise<void> = () => Promise.resolve();
  readonly renameListeners = new Set<(file: File) => void>();
  onCreate: () => void = () => undefined;
  onProcess: () => void = () => undefined;
  readonly plugin: { onload(): void; onunload(): void };

  constructor(spawn: (...args: unknown[]) => unknown) {
    FakeModal.opened = this.modals;
    const { notices, commands, tabs } = this;
    const app = this.#app();
    const pretend: Record<string, unknown> = {
      obsidian: {
        Plugin: class {
          app = app;
          addCommand(command: Command) { commands.push(command); }
          addSettingTab(tab: Tab) { tabs.push(tab); }
          loadData() { throw new Error("data.json must not be read"); }
          saveData() { throw new Error("data.json must not be written"); }
        },
        Notice: class extends FakeNotice { constructor(text: string) { super(text, notices); } },
        PluginSettingTab: class { app = app; },
        Modal: FakeModal,
        Setting: FakeSetting,
        MarkdownView,
        Platform: { isMacOS: true },
        normalizePath: (path: string) => path.replace(/[\\/]+/g, "/").replace(/^\/|\/$/g, "").normalize("NFC") || "/",
      },
      "node:child_process": { spawn },
      "node:fs": { existsSync: () => true },
      "node:os": { homedir: () => "/Users/alice" },
    };
    const nodeRequire = createRequire(import.meta.url);
    const module = { exports: {} as { default: new () => { onload(): void; onunload(): void } } };
    // The wait of one second between two tries is the only delay that is made short.
    const window = { setTimeout: (action: () => void, time: number) => setTimeout(action, time === 1000 ? 1 : time), clearTimeout };
    runInNewContext(code, {
      module,
      exports: module.exports,
      require: (name: string) => pretend[name] ?? (nodeRequire(name) as unknown),
      window,
      console,
      Buffer,
      AbortController,
      createEl: (tag: string) => new FakeElement(tag),
    });
    this.plugin = new module.exports.default();
    this.plugin.onload();
  }

  put(path: string, text: string): void {
    const parts = path.split("/");
    for (let count = 1; count < parts.length; count++) this.folders.add(parts.slice(0, count).join("/"));
    this.files.set(path, text);
  }

  edit(path: string, data: string): MarkdownView {
    const view = new MarkdownView(path, data);
    this.views.push(view);
    return view;
  }

  stored(): Record<string, unknown> | null {
    return JSON.parse(this.storage.get("souffle") ?? "null") as Record<string, unknown> | null;
  }

  store(state: unknown): void {
    this.storage.set("souffle", JSON.stringify(state));
  }

  import(): void {
    this.commands[0]?.callback();
  }

  /** Waits for something to appear. The time limit of the test ends the wait. */
  async until<T>(find: () => T | undefined): Promise<T> {
    for (;;) {
      const found = find();
      if (found !== undefined) return found;
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
  }

  dialog(): Promise<FakeModal> {
    return this.until(() => this.modals.find(({ isOpen }) => isOpen));
  }

  /** The notice, other than the progress, that starts with this text. */
  notice(start: string): Promise<FakeNotice> {
    return this.until(() => this.notices.find(({ messageEl }) => messageEl.texts()[0]?.startsWith(start)));
  }

  #app() {
    const { files, folders, writes, processed, views, storage } = this;
    const folder = (path: string): Folder => ({
      path,
      children: [...files.keys(), ...folders].filter((child) => child.split("/").slice(0, -1).join("/") === path && child !== path).map((child) => ({ path: child })),
    });
    const exists = (path: string) => files.has(path) || folders.has(path);
    const read = (path: string) => {
      const text = files.get(path);
      return text === undefined ? Promise.reject(new Error("ENOENT")) : Promise.resolve(text);
    };
    return {
      loadLocalStorage: (key: string): unknown => JSON.parse(storage.get(key) ?? "null"),
      saveLocalStorage: (key: string, value: unknown) => {
        if (!this.storageIsFull) storage.set(key, JSON.stringify(value));
      },
      workspace: {
        onLayoutReady: (ready: () => void) => ready(),
        iterateAllLeaves: (use: (leaf: { view: object }) => void) => [{}, ...views].forEach((view) => use({ view })),
      },
      fileManager: {
        renameFile: (file: File, newPath: string) => {
          const { path } = file;
          if (exists(newPath)) return Promise.reject(new Error("Destination file already exists!"));
          writes.push(`rename ${path} to ${newPath}`);
          files.set(newPath, files.get(path) ?? "");
          files.delete(path);
          for (const view of views) if (view.file.path === path) view.file.path = newPath;
          file.path = newPath;
          for (const listener of this.renameListeners) listener(file);
          return this.updateLinks();
        },
      },
      vault: {
        on: (_: string, listener: (file: File) => void) => {
          this.renameListeners.add(listener);
          return listener;
        },
        offref: (listener: (file: File) => void) => this.renameListeners.delete(listener),
        adapter: { exists: (path: string) => Promise.resolve(exists(path)), read },
        getMarkdownFiles: () => [...files.keys()].filter((path) => path.endsWith(".md")).map((path) => ({ path })),
        getFiles: () => [...files.keys()].map((path) => ({ path })),
        getAllFolders: () => [...folders].map(folder),
        getFileByPath: (path: string) => (files.has(path) ? { path } : null),
        getFolderByPath: (path: string) => (folders.has(path) ? folder(path) : null),
        getRoot: () => folder(""),
        read: ({ path }: File) => read(path),
        createFolder: (path: string) => {
          writes.push(`createFolder ${path}`);
          folders.add(path);
          return Promise.resolve();
        },
        create: (path: string, text: string) => {
          this.onCreate();
          if (exists(path)) return Promise.reject(new Error("File already exists."));
          writes.push(`create ${path}`);
          files.set(path, text);
          return Promise.resolve();
        },
        process: async ({ path }: File, change: (text: string) => string) => {
          await Promise.resolve();
          this.onProcess();
          let changed: string;
          try {
            changed = change(files.get(path) ?? "");
          } catch (error) {
            processed.push("thrown");
            throw error;
          }
          processed.push("written");
          writes.push(`process ${path}`);
          files.set(path, changed);
          return changed;
        },
      },
    };
  }
}
