import { isInside } from "./filename.ts";

export interface NoteIdentity {
  ids: string[];
  macs: string[];
}

export interface FoundNote extends NoteIdentity {
  path: string;
}

export type Choice =
  | { action: "merge"; path: string }
  | { action: "create" }
  | { action: "leftOut" }
  | { action: "leftAlone" }
  | { action: "copies"; paths: string[] };

const VALID_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PROPERTY = /^(souffle_id|souffle_mac)[ \t]*:[ \t]*(["']?)([A-Za-z0-9_-]{1,64})\2[ \t]*(?:[ \t]#.*)?$/;
export const ZONE_MARKER = /^<!--[ \t]*(?:\/[ \t]*)?souffle:/i;

export function isValidId(id: string): boolean {
  return VALID_ID.test(id);
}

/** Reads the lines of the properties one by one, because their YAML may be broken. */
export function readIdentity(text: string): NoteIdentity {
  const ids = new Set<string>();
  const macs = new Set<string>();
  const lineBreak = /\r\n|\r|\n|$/g;
  let start = text.startsWith("\u{FEFF}") ? 1 : 0;
  for (let first = true; ; first = false) {
    lineBreak.lastIndex = start;
    const end = lineBreak.exec(text);
    if (!end) break;
    const line = text.slice(start, end.index);
    const fence = /^---[ \t]*$/.test(line);
    if (first ? !fence : fence || ZONE_MARKER.test(line)) break;
    const [, name, , value] = PROPERTY.exec(line) ?? [];
    if (value !== undefined) (name === "souffle_id" ? ids : macs).add(value);
    if (end[0] === "") break;
    start = end.index + end[0].length;
  }
  return { ids: [...ids], macs: [...macs] };
}

/** The table of section 5.3 of the specification, line by line. */
export function chooseNote(
  id: string,
  notes: FoundNote[],
  { folder, mac, taken, filed }: { folder: string; mac: string; taken: ReadonlySet<string>; filed: ReadonlySet<string> },
): Choice {
  const inside = notes.filter((note) => isInside(note.path, folder));
  const own = notes.filter((note) => note.macs.includes(mac));
  const takenOver = notes.filter((note) => note.macs.some((other) => taken.has(other)));
  for (const candidates of [inside, own, takenOver]) {
    const [only, ...others] = candidates;
    if (only === undefined) continue;
    if (others.length > 0) return { action: "copies", paths: candidates.map((note) => note.path) };
    return { action: "merge", path: only.path };
  }
  if (notes.length > 0) return { action: "leftAlone" };
  return { action: filed.has(id) ? "leftOut" : "create" };
}
