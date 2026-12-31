import { normalizePath, type App } from "obsidian";
import { FOLDER_MESSAGE, isFolderAllowed, pathKey } from "../core/filename.ts";
import type { State, StatePort } from "../core/ports.ts";
import { parseState } from "../core/state.ts";

const KEY = "meeting-filer";

/**
 * State of this computer. It is not in data.json, because that file travels with the vault and
 * would apply the folder of one Mac on another one.
 */
export class LocalState implements StatePort {
  readonly #app: App;

  constructor(app: App) {
    this.#app = app;
  }

  load(): State {
    return parseState(this.#app.loadLocalStorage(KEY));
  }

  save({ folder, mac, filed, taken }: State): void {
    this.#app.saveLocalStorage(KEY, { ...(folder !== null && { folder }), ...(mac !== null && { mac }), filed, taken });
  }
}

export type FolderCheck = { path: string; problem?: undefined } | { problem: string };

export function checkFolder(app: App, typed: string): FolderCheck {
  const path = normalizePath(typed.trim());
  if (!isFolderAllowed(path)) return { problem: FOLDER_MESSAGE };
  const key = `${pathKey(path)}/`;
  const throughFile = app.vault.getFiles().some((file) => key.startsWith(`${pathKey(file.path)}/`));
  return throughFile ? { problem: FOLDER_MESSAGE } : { path };
}
