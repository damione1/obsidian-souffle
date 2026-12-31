import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import type { SettingDefinitionItem } from "obsidian";
import { aMeeting } from "./device.ts";
import { newNote } from "../src/core/render.ts";
import { MemoryVault } from "./memory-vault.ts";

/** Stand-in for the few elements of the interface that a notice needs. */
class FakeElement {
  text = "";
  children: FakeElement[] = [];
  createDiv(options?: { text: string }) { return this.createEl("div", options); }
  createEl(_tag: string, options?: { text?: string }) {
    const child = new FakeElement();
    child.text = options?.text ?? "";
    this.children.push(child);
    return child;
  }
  setText(text: string) { this.text = text; }
  addEventListener() { /* nothing is clicked in these tests */ }
  all(): string[] { return [this.text, ...this.children.flatMap((child) => child.all())].filter((text) => text !== ""); }
}

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL("../src/main.ts", import.meta.url))],
  bundle: true,
  format: "cjs",
  platform: "node",
  external: ["obsidian"],
  write: false,
});
const code = outputFiles[0]?.text ?? "";

interface Command { id: string; name: string; callback: () => void; hotkeys?: unknown }
interface Tab {
  getSettingDefinitions(): SettingDefinitionItem[];
  getControlValue(key: string): unknown;
  setControlValue(key: string, value: unknown): void;
}

/** Loads the built plugin in a pretend Obsidian. No process can be started from it. */
function load(vault: MemoryVault, stored: unknown) {
  const storage = new Map<string, string>([["meeting-filer", JSON.stringify(stored)]]);
  const commands: Command[] = [];
  const tabs: Tab[] = [];
  const notices: FakeElement[] = [];
  const spawned: unknown[][] = [];
  const file = (path: string) => (vault.files.has(path.normalize("NFC").toLowerCase()) ? { path } : null);
  const app = {
    loadLocalStorage: (key: string): unknown => JSON.parse(storage.get(key) ?? "null"),
    saveLocalStorage: (key: string, value: unknown) => void storage.set(key, JSON.stringify(value)),
    workspace: { onLayoutReady: (ready: () => void) => ready(), iterateAllLeaves: () => undefined },
    vault: {
      getMarkdownFiles: () => vault.list().map((path) => ({ path })),
      getFiles: () => vault.paths().map((path) => ({ path })),
      getFileByPath: file,
      read: ({ path }: { path: string }) => vault.read(path),
      process: ({ path }: { path: string }, change: (text: string) => string) => vault.process(path, change),
    },
  };
  class Plugin {
    app = app;
    addCommand(command: Command) { commands.push(command); }
    addSettingTab(tab: Tab) { tabs.push(tab); }
    loadData() { throw new Error("data.json must not be read"); }
    saveData() { throw new Error("data.json must not be written"); }
  }
  class Notice {
    messageEl = new FakeElement();
    constructor(text: string) { this.messageEl.text = text; notices.push(this.messageEl); }
    hide() { /* nothing to hide */ }
  }
  const obsidian = {
    Plugin,
    Notice,
    PluginSettingTab: class { app = app; },
    Modal: class {},
    Setting: class {},
    MarkdownView: class {},
    Platform: { isMacOS: true },
    normalizePath: (path: string) => path.replace(/[\\/]+/g, "/").replace(/^\/|\/$/g, "").normalize("NFC") || "/",
  };
  const nodeRequire = createRequire(import.meta.url);
  const pretend: Record<string, unknown> = {
    obsidian,
    "node:child_process": { spawn: (...args: unknown[]) => { spawned.push(args); throw new Error("not in tests"); } },
    "node:fs": { existsSync: () => true },
    "node:os": { homedir: () => "/Users/alice" },
  };
  const module = { exports: {} as { default: new () => { onload(): void; onunload(): void } } };
  const window = { setTimeout, clearTimeout };
  runInNewContext(code, { module, exports: module.exports, require: (name: string) => pretend[name] ?? (nodeRequire(name) as unknown), window, console, Buffer, AbortController, Intl });
  const plugin = new module.exports.default();
  plugin.onload();
  return { plugin, commands, tab: tabs[0] as Tab, notices, spawned, stored: () => JSON.parse(storage.get("meeting-filer") ?? "null") as Record<string, unknown> };
}

const STATE = { folder: "Meetings", mac: "4f1c2a9e", filed: ["a"] };

test("the built plugin adds one command without a hotkey, and never uses data.json", () => {
  const { commands, plugin } = load(new MemoryVault(), STATE);
  assert.deepEqual(commands.map(({ id, name, hotkeys }) => [id, name, hotkeys]), [["import-meetings", "Import meetings", undefined]]);
  plugin.onunload();
  assert.doesNotMatch(code, /loadData|saveData|data\.json/);
});

test("the command starts the server of the installed app with HOME only, and shows why it cannot go on", async () => {
  const vault = new MemoryVault();
  vault.put("Meetings/a.md", newNote(aMeeting("a"), "4f1c2a9e", "Europe/Paris"));
  const { commands, notices, spawned } = load(vault, STATE);
  commands[0]?.callback();
  while (notices.length === 0) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(notices[0]?.all(), ["This copy of Soufflé cannot share its meetings. Update Soufflé, then try again."]);
  const [command, args, options] = spawned[0] as [string, string[], { env: object; cwd: string }];
  assert.equal(command, "/Applications/Soufflé.app/Contents/MacOS/souffle-mcp");
  assert.equal(args.length, 0);
  assert.deepEqual({ ...options.env }, { HOME: "/Users/alice" });
  assert.deepEqual(vault.writes, []);
});

test("the settings read and write the state of this computer", () => {
  const vault = new MemoryVault();
  vault.put("Work/note.md", "x");
  const { tab, stored, notices } = load(vault, null);
  const [folder, deleted] = tab.getSettingDefinitions();
  assert.ok(folder && "control" in folder && folder.control && deleted && "action" in deleted && deleted.action);
  assert.equal(folder.name, "Folder on this computer");
  assert.equal(tab.getControlValue("folder"), "");

  const validate = folder.control.validate as (value: string) => string | undefined;
  for (const wrong of ["", "/", ".hidden", "a/.b", "a:b", "Work/note.md", "work/NOTE.md/x"]) {
    assert.match(validate(wrong) ?? "", /^Choose a folder inside the vault/, wrong);
    tab.setControlValue("folder", wrong);
    assert.equal(stored(), null, wrong);
  }
  assert.equal(validate(" Work//Notes/ "), undefined);
  tab.setControlValue("folder", " Work//Notes/ ");
  assert.equal(tab.getControlValue("folder"), "Work/Notes");
  const { mac } = stored();
  assert.match(String(mac), /^[0-9a-f]{8}$/);
  tab.setControlValue("folder", "Other");
  assert.deepEqual(stored(), { folder: "Other", mac, filed: [] });
  assert.equal(deleted.name, "Deleted notes");
  (deleted.action as () => void)();
  assert.deepEqual(notices[0]?.all(), ["The next import will bring back deleted notes."]);
});
