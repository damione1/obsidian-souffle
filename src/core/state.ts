import { randomBytes } from "node:crypto";
import { isFolderAllowed } from "./filename.ts";
import type { State } from "./ports.ts";

/** At least one letter other than "e", so that YAML never reads the value as a number. */
export function createMac(randomHex: () => string = () => randomBytes(4).toString("hex")): string {
  for (;;) {
    const mac = randomHex();
    if (/[abcdf]/.test(mac)) return mac;
  }
}

/** A value with the wrong shape is treated as absent. */
export function parseState(value: unknown): State {
  const { folder, mac, filed } = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const validMac = typeof mac === "string" && /^[0-9a-f]{8}$/.test(mac) ? mac : null;
  const validFolder = typeof folder === "string" && isFolderAllowed(folder) ? folder : null;
  return {
    folder: validMac === null ? null : validFolder,
    mac: validMac,
    filed: Array.isArray(filed) ? filed.filter((id) => typeof id === "string") : [],
  };
}

export function withFolder(state: State, folder: string): State & { folder: string; mac: string } {
  return { ...state, folder, mac: state.mac ?? createMac() };
}
