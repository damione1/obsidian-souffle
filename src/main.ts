import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { Platform, Plugin } from "obsidian";
import { Importer } from "./core/import.ts";
import { LocalState } from "./obsidian/state.ts";
import { MeetingFilerSettings } from "./obsidian/settings.ts";
import { ObsidianUi } from "./obsidian/ui.ts";
import { ObsidianVault } from "./obsidian/vault.ts";
import { findServer, SouffleSource, type Delay } from "./source/souffle.ts";

const delay: Delay = (action, milliseconds) => {
  const timer = window.setTimeout(action, milliseconds);
  return () => window.clearTimeout(timer);
};

function logError(step: string, name: string): void {
  console.error(`Meeting Filer: ${name} (${step})`);
}

export default class MeetingFiler extends Plugin {
  #importer: Importer | null = null;
  #ui: ObsidianUi | null = null;

  override onload(): void {
    const ui = new ObsidianUi(this.app);
    const state = new LocalState(this.app);
    const vault = new ObsidianVault(this.app);
    const importer = new Importer({
      isMac: Platform.isMacOS,
      openSource: (signal) => {
        const launch = findServer(homedir(), existsSync);
        return new SouffleSource(() => spawn(launch.command, launch.args, launch.options), delay, signal);
      },
      layoutReady: () => new Promise((resolve) => this.app.workspace.onLayoutReady(() => resolve())),
      vault,
      state,
      ui,
      wait: (milliseconds) => new Promise((resolve) => delay(resolve, milliseconds)),
      timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
      logError,
    });
    this.#ui = ui;
    this.#importer = importer;

    this.addCommand({
      id: "import-meetings",
      name: "Import meetings",
      callback: () => {
        importer.start().catch((error: unknown) => logError("end", error instanceof Error ? error.name : typeof error));
      },
    });
    this.addSettingTab(new MeetingFilerSettings(this.app, this, { state, vault, ui, importer }));
  }

  override onunload(): void {
    this.#importer?.unload();
    this.#ui?.dispose();
  }
}
