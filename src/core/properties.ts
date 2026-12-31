import { ZONE_MARKER } from "./identity.ts";
import { trimLineEnds } from "./zones.ts";

export interface NamesProperty {
  /** null: written in a way this plugin does not write, so the person did it. */
  names: string[] | null;
  start: number;
  end: number;
  lineEnding: string;
}

/** A participant as it goes in the property: one line, and no sign that makes a link, a tag of HTML or a template. */
export function cleanName(name: string): string {
  return name
    .replace(/[\p{Cc}\u{2028}\u{2029}<>[\]]/gu, " ")
    .replace(/\p{Cs}|\u{FFFD}/gu, "?")
    .replace(/\s+/g, " ")
    .trim();
}

export function printNames(names: string[], lineEnding = "\n"): string {
  if (names.length === 0) return `participants: []${lineEnding}`;
  return ["participants:", ...names.map((name) => `  - ${JSON.stringify(name)}`), ""].join(lineEnding);
}

/** Obsidian changes the quotes when the person edits another property. */
function readScalar(source: string): string | null {
  const text = source.trim();
  if (text.startsWith('"')) {
    try {
      const value: unknown = JSON.parse(text);
      return typeof value === "string" ? value : null;
    } catch {
      return null;
    }
  }
  if (text.startsWith("'")) return /^'(?:[^']|'')*'$/.test(text) ? text.slice(1, -1).replaceAll("''", "'") : null;
  return text === "" || /^[,[\]{}#&*!|>%@`]|^[-?:](?:\s|$)|: |:$|\s#/.test(text) ? null : text;
}

/** Finds the property without reading the rest of the YAML, which may be broken. */
export function findNames(text: string): NamesProperty | "absent" | "damaged" {
  const lines: { content: string; ending: string; start: number; end: number }[] = [];
  const line = /([^\r\n]*)(\r\n|\r|\n|$)/y;
  line.lastIndex = text.startsWith("\u{FEFF}") ? 1 : 0;
  let closed = false;
  while (line.lastIndex < text.length && !closed) {
    const start = line.lastIndex;
    const [whole = "", content = "", ending = ""] = line.exec(text) ?? [];
    const fence = trimLineEnds(content) === "---";
    if ((lines.length === 0 && !fence) || ZONE_MARKER.test(content)) return "absent";
    closed = lines.length > 0 && fence;
    lines.push({ content, ending, start, end: start + whole.length });
  }
  if (!closed) return "absent";

  const own = lines.flatMap(({ content }, index) => (/^(?:participants|"participants"|'participants')[ \t]*:(?:[ \t]|$)/.test(content) ? [index] : []));
  const [first] = own;
  if (first === undefined) return "absent";
  const head = lines[first];
  if (own.length > 1 || !head) return "damaged";

  const value = head.content.slice(head.content.indexOf(":") + 1).trim();
  const names: (string | null)[] = [];
  let next = first + 1;
  if (value === "") {
    for (; next < lines.length - 1; next++) {
      const [, item] = /^[ \t]*-[ \t]+(.*)$/.exec(lines[next]?.content ?? "") ?? [];
      if (item === undefined) break;
      names.push(readScalar(item));
    }
  }
  let after = next;
  while (after < lines.length - 1 && /^[ \t]*(?:#.*)?$/.test(lines[after]?.content ?? "")) after++;
  const goesOn = after < lines.length - 1 && /^[ \t-]/.test(lines[after]?.content ?? "");
  const known = names.filter((name) => name !== null);
  const readable = (value === "" || value === "[]") && !goesOn && known.length === names.length;
  return { names: readable ? known : null, start: head.start, end: lines[next - 1]?.end ?? head.end, lineEnding: head.ending };
}
