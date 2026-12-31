import { Notice, PluginSettingTab, type App, type Plugin, type SettingDefinitionItem } from "obsidian";
import type { Importer } from "../core/import.ts";
import { TEXT } from "../core/messages.ts";
import type { StatePort } from "../core/ports.ts";
import { withFolder } from "../core/state.ts";
import { checkFolder } from "./state.ts";

export class MeetingFilerSettings extends PluginSettingTab {
  readonly #state: StatePort;
  readonly #importer: Importer;

  constructor(app: App, plugin: Plugin, state: StatePort, importer: Importer) {
    super(app, plugin);
    this.#state = state;
    this.#importer = importer;
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        name: "Folder on this computer",
        desc: "New meetings are filed here. This applies to this computer only and is not synced with the vault. Notes already filed stay where they are and are still updated.",
        control: { type: "text", key: "folder", validate: (value: string) => checkFolder(this.app, value).problem },
      },
      {
        name: "Deleted notes",
        desc: "The import does not bring back notes you deleted. Select this to forget the deletions: the next import creates those notes again.",
        action: () => this.#importer.forgetDeletions(),
      },
    ];
  }

  override getControlValue(key: string): unknown {
    return key === "folder" ? (this.#state.load().folder ?? "") : undefined;
  }

  override setControlValue(key: string, value: unknown): void {
    if (key !== "folder" || typeof value !== "string") return;
    const checked = checkFolder(this.app, value);
    if (checked.problem !== undefined) return;
    try {
      this.#state.save(withFolder(this.#state.load(), checked.path));
    } catch {
      new Notice(TEXT.stateNotSaved);
    }
  }
}
