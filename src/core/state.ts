import { randomBytes } from "node:crypto";
import { isFolderAllowed } from "./filename.ts";
import { isValidId } from "./identity.ts";
import type { State, StatePort } from "./ports.ts";

/** At least one letter other than "e", so that YAML never reads the value as a number. */
export function createMac(randomHex: () => string = () => randomBytes(4).toString("hex")): string {
  for (;;) {
    const mac = randomHex();
    if (/[abcdf]/.test(mac)) return mac;
  }
}

/** A value with the wrong shape is treated as absent. */
export function parseState(value: unknown): State {
  const { folder, mac, filed, taken } = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const validMac = typeof mac === "string" && /^[0-9a-f]{8}$/.test(mac) ? mac : null;
  const validFolder = typeof folder === "string" && isFolderAllowed(folder) ? folder : null;
  const texts = (list: unknown) => (Array.isArray(list) ? list.filter((item) => typeof item === "string") : []);
  return {
    folder: validMac === null ? null : validFolder,
    mac: validMac,
    filed: texts(filed),
    taken: texts(taken).filter(isValidId),
  };
}

/** Obsidian drops the error when its local storage is full, so the state is read back. */
export function saveState(port: StatePort, state: State): void {
  port.save(state);
  const { folder, mac, filed, taken } = port.load();
  const same = folder === state.folder && mac === state.mac && isSameList(filed, state.filed) && isSameList(taken, state.taken);
  if (!same) throw new Error("The state was not saved.");
}

function isSameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

export function withFolder(state: State, folder: string): State & { folder: string; mac: string } {
  return { ...state, folder, mac: state.mac ?? createMac() };
}
