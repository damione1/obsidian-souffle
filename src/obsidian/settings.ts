import { Notice, PluginSettingTab, type App, type Plugin, type Setting, type SettingDefinitionItem } from "obsidian";
import { suggestFolder, type Importer } from "../core/import.ts";
import { TEXT } from "../core/messages.ts";
import type { StatePort, VaultPort } from "../core/ports.ts";
import { saveState, withFolder } from "../core/state.ts";
import type { ObsidianUi } from "./ui.ts";

const FOLDER = {
  name: "Folder on this computer",
  desc: "New meetings are filed here. This applies to this computer only and is not synced with the vault. Notes already filed stay where they are and are still updated.",
};

export interface SettingsTools {
  state: StatePort;
  vault: VaultPort;
  ui: ObsidianUi;
  importer: Importer;
}

export class MeetingFilerSettings extends PluginSettingTab {
  readonly #tools: SettingsTools;

  constructor(app: App, plugin: Plugin, tools: SettingsTools) {
    super(app, plugin);
    this.#tools = tools;
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        ...FOLDER,
        render: (setting) => this.#renderFolder(setting),
      },
      {
        name: "Deleted notes",
        desc: "The import does not bring back notes you deleted. Select this to forget the deletions: the next import creates those notes again.",
        action: () => this.#tools.importer.forgetDeletions(),
      },
    ];
  }

  /** A text field here would be saved at each key, and an import could use a half typed name. */
  #renderFolder(setting: Setting): void {
    setting.setName(FOLDER.name).setDesc(FOLDER.desc);
    const shown = setting.controlEl.createSpan();
    const show = () => shown.setText(this.#tools.state.load().folder ?? "Not chosen yet");
    show();
    setting.addButton((button) => button.setButtonText("Change").onClick(() => void this.#changeFolder().then(show)));
  }

  async #changeFolder(): Promise<void> {
    const { state, vault, ui } = this.#tools;
    const folder = await ui.askFolder(state.load().folder ?? (await suggestFolder(vault)), "Save");
    if (folder === null) return;
    try {
      saveState(state, withFolder(state.load(), folder));
    } catch {
      new Notice(TEXT.stateNotSaved);
    }
  }
}
