import { Modal, Notice, Setting, type App } from "obsidian";
import type { ImportUi, Progress } from "../core/import.ts";
import { detailText, type Detail } from "../core/messages.ts";
import { checkFolder } from "./state.ts";

const RESULT_TIME = 10_000;

class FolderModal extends Modal {
  #choice: string | null = null;
  #typed: string;
  readonly #confirm: string;
  readonly #resolve: (folder: string | null) => void;

  constructor(app: App, suggestion: string, confirm: string, resolve: (folder: string | null) => void) {
    super(app);
    this.#typed = suggestion;
    this.#confirm = confirm;
    this.#resolve = resolve;
  }

  override onOpen(): void {
    this.setTitle("Choose a folder for this Mac");
    this.contentEl.createEl("p", {
      text: "Meetings from Soufflé on this Mac will be filed in this folder of the vault. The choice applies to this computer only. If you use this vault on another Mac, choose a different folder there.",
    });
    const problem = createEl("p", { cls: "mod-warning" });
    const submit = () => {
      const checked = checkFolder(this.app, this.#typed);
      if (checked.problem !== undefined) {
        problem.setText(checked.problem);
        return;
      }
      this.#choice = checked.path;
      this.close();
    };
    new Setting(this.contentEl).setName("Folder").addText((text) => {
      text.setValue(this.#typed).onChange((value) => {
        this.#typed = value;
        problem.empty();
      });
      text.inputEl.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.isComposing) return;
        event.preventDefault();
        submit();
      });
    });
    this.contentEl.append(problem);
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(this.#confirm).setCta().onClick(submit))
      .addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()));
  }

  override onClose(): void {
    this.contentEl.empty();
    this.#resolve(this.#choice);
  }
}

class DetailsModal extends Modal {
  readonly #details: Detail[];

  constructor(app: App, details: Detail[]) {
    super(app);
    this.#details = details;
  }

  override onOpen(): void {
    this.setTitle("Import details");
    const list = this.contentEl.createEl("ul");
    for (const detail of this.#details) list.createEl("li", { text: detailText(detail) });
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}

export class ObsidianUi implements ImportUi {
  readonly #app: App;
  readonly #notices = new Set<Notice>();
  readonly #modals = new Set<Modal>();

  constructor(app: App) {
    this.#app = app;
  }

  inform(text: string): void {
    new Notice(text);
  }

  fail(lines: string[], details: Detail[]): void {
    this.#show(lines, details, 0);
  }

  result(lines: string[], details: Detail[]): void {
    this.#show(lines, details, details.length > 0 ? 0 : RESULT_TIME);
  }

  askFolder(suggestion: string, confirm = "Import"): Promise<string | null> {
    return new Promise((resolve) => this.#open(new FolderModal(this.#app, suggestion, confirm, resolve)));
  }

  progress(total: number, stop: () => void): Progress {
    const notice = this.#lastingNotice();
    const text = notice.messageEl.createDiv();
    const update = (done: number) => text.setText(`Importing meetings: ${done} of ${total}`);
    update(0);
    const button = notice.messageEl.createEl("button", { text: "Stop" });
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      button.disabled = true;
      stop();
    });
    return { update, hide: () => notice.hide() };
  }

  /** Removes everything that is still shown. An open folder dialog counts as cancelled. */
  dispose(): void {
    for (const modal of this.#modals) modal.close();
    this.#modals.clear();
    for (const notice of this.#notices) notice.hide();
    this.#notices.clear();
  }

  #open(modal: Modal): void {
    this.#modals.add(modal);
    modal.open();
  }

  #lastingNotice(): Notice {
    const notice = new Notice("", 0);
    this.#notices.add(notice);
    return notice;
  }

  #show(lines: string[], details: Detail[], time: number): void {
    const notice = time === 0 ? this.#lastingNotice() : new Notice("", time);
    for (const line of lines) notice.messageEl.createDiv({ text: line });
    if (details.length === 0) return;
    notice.messageEl.createEl("button", { text: "Details" }).addEventListener("click", () => {
      this.#open(new DetailsModal(this.#app, details));
    });
  }
}
