import { readIdentity } from "./identity.ts";
import type { Meeting } from "./ports.ts";
import { findNames, printNames } from "./properties.ts";
import { plainTitle, render, renderNames } from "./render.ts";
import { fingerprint, trimLineEnds, ZONES, type Zone } from "./zones.ts";

export type Outcome = "none" | "damaged" | "unchanged" | "updated" | "kept";

/** Why nothing at all may be written in the note. */
export type Refusal = "conflict" | "severalIds" | "otherId" | "notUtf8";

export type MergeResult =
  | { text: string; refusal: Refusal; outcomes?: undefined }
  | { text: string; refusal?: undefined; outcomes: Record<Zone, Outcome> };

interface Marker {
  kind: "open" | "close" | "other";
  names: string[];
  print: string;
  start: number;
  /** End of the line without and with its line break. */
  end: number;
  next: number;
}

interface Replacement {
  start: number;
  end: number;
  text: string;
}

const MARKER_LIKE = /<!--[ \t]*(?:\/[ \t]*)?souffle:[ \t]*([a-z]*)/gi;
const OPENING = /^<!-- souffle:([a-z]+) ([0-9a-f]{16}) -->[ \t]*$/;
const CLOSING = /^<!-- \/souffle:([a-z]+) -->[ \t]*$/;
const ITEM = /^- \[(.)\] (.*)$/u;

function findMarkers(text: string): Marker[] {
  const markers: Marker[] = [];
  const line = /([^\r\n]*)(\r\n|\r|\n|$)/y;
  while (line.lastIndex < text.length) {
    const start = line.lastIndex;
    const [whole, content = ""] = line.exec(text) ?? [""];
    if (whole === "") break;
    if (!content.includes("<!--")) continue;
    const names = [...content.matchAll(MARKER_LIKE)].map((match) => (match[1] ?? "").toLowerCase());
    if (names.length === 0) continue;
    const opening = OPENING.exec(content);
    markers.push({
      kind: opening ? "open" : CLOSING.test(content) ? "close" : "other",
      names,
      print: opening?.[2] ?? "",
      start,
      end: start + content.length,
      next: start + whole.length,
    });
  }
  return markers;
}

function findZone(markers: Marker[], zone: Zone): "absent" | "damaged" | { open: Marker; close: Marker } {
  const own = markers.filter((marker) => marker.names.includes(zone));
  if (own.length === 0) return "absent";
  const [open, close] = own;
  const intact =
    own.length === 2 &&
    open?.kind === "open" &&
    close?.kind === "close" &&
    markers.indexOf(close) === markers.indexOf(open) + 1;
  return intact ? { open, close } : "damaged";
}

/** Puts the ticks of the old list in the new one. null: a ticked item would be lost. */
function carryTicks(oldText: string, newText: string): string | null {
  const boxes = new Map<string, string[]>();
  for (const line of oldText.split(/\r\n|\r|\n/)) {
    const [, box, item] = ITEM.exec(trimLineEnds(line.normalize("NFC"))) ?? [];
    if (box !== undefined && item !== undefined) boxes.set(item, [...(boxes.get(item) ?? []), box]);
  }
  const ticked = newText
    .split("\n")
    .map((line) => {
      const [, , item] = ITEM.exec(line) ?? [];
      const box = item === undefined ? undefined : boxes.get(item.normalize("NFC"))?.shift();
      return box === undefined ? line : `- [${box}] ${item}`;
    })
    .join("\n");
  const lost = [...boxes.values()].flat().some((box) => box !== " ");
  return lost ? null : ticked;
}

function mergeZone(
  text: string,
  zone: Zone,
  { open, close }: { open: Marker; close: Marker },
  rendered: string,
): { outcome: Outcome; replacements: Replacement[] } {
  const old = text.slice(open.next, close.start);
  const current = fingerprint(zone, old);
  const next = fingerprint(zone, rendered);
  if (rendered === "" || next === open.print) return { outcome: "unchanged", replacements: [] };

  const print = printReplacement(zone, open, next);
  if (current === open.print) {
    const content = zone === "actions" ? carryTicks(old, rendered) : rendered;
    if (content === null) return { outcome: "kept", replacements: [] };
    const lineEnding = text.slice(open.end, open.next);
    const body = `${content}\n`.replaceAll("\n", lineEnding);
    return { outcome: "updated", replacements: [print, { start: open.next, end: close.start, text: body }] };
  }
  if (current === next) return { outcome: "updated", replacements: [print] };
  return { outcome: "kept", replacements: [] };
}

/** The zone holds the fingerprint, and the property holds the names. */
function mergeNames(text: string, open: Marker, meeting: Meeting): { outcome: Outcome; replacements: Replacement[] } {
  const property = findNames(text);
  if (property === "absent") return { outcome: "none", replacements: [] };
  if (property === "damaged") return { outcome: "damaged", replacements: [] };
  const names = renderNames(meeting);
  const next = fingerprint("participants", names.join("\n"));
  if (names.length === 0 || next === open.print) return { outcome: "unchanged", replacements: [] };

  const current = property.names === null ? null : fingerprint("participants", property.names.join("\n"));
  if (current !== open.print && current !== next) return { outcome: "kept", replacements: [] };
  const replacements = [printReplacement("participants", open, next)];
  if (current !== next) replacements.push({ start: property.start, end: property.end, text: printNames(names, property.lineEnding) });
  return { outcome: "updated", replacements };
}

function printReplacement(zone: Zone, open: Marker, print: string): Replacement {
  const start = open.start + `<!-- souffle:${zone} `.length;
  return { start, end: start + print.length, text: print };
}

function findRefusal(text: string, id: string): Refusal | null {
  if (/^(?:<{7}|>{7})/m.test(text)) return "conflict";
  if (text.includes("\u{FFFD}")) return "notUtf8";
  const { ids } = readIdentity(text);
  if (ids.length > 1) return "severalIds";
  return ids[0] === id ? null : "otherId";
}

/** The title this plugin last wrote in the note, or null when the person changed or removed it. */
export function writtenTitle(text: string): string | null {
  const found = findZone(findMarkers(text), "title");
  if (typeof found === "string") return null;
  const title = text.slice(found.open.next, found.close.start);
  return fingerprint("title", title) === found.open.print ? plainTitle(title.trim()) : null;
}

/**
 * Brings the changes of a meeting into its note. Only the text between two markers is replaced,
 * and only if its fingerprint shows that this plugin wrote it. The same holds for the property with the participants.
 */
export function merge(text: string, meeting: Meeting): MergeResult {
  const refusal = findRefusal(text, meeting.id);
  if (refusal !== null) return { text, refusal };

  const rendered = render(meeting);
  const markers = findMarkers(text);
  const replacements: Replacement[] = [];
  const outcomes: Record<Zone, Outcome> = {
    title: "none",
    notes: "none",
    summary: "none",
    decisions: "none",
    actions: "none",
    transcript: "none",
    participants: "none",
  };
  for (const zone of ZONES) {
    const found = findZone(markers, zone);
    if (found === "absent") continue;
    if (found === "damaged") {
      outcomes[zone] = "damaged";
      continue;
    }
    const result = zone === "participants" ? mergeNames(text, found.open, meeting) : mergeZone(text, zone, found, rendered[zone]);
    outcomes[zone] = result.outcome;
    replacements.push(...result.replacements);
  }

  let merged = "";
  let position = 0;
  for (const { start, end, text: replacement } of replacements.sort((a, b) => a.start - b.start)) {
    merged += text.slice(position, start) + replacement;
    position = end;
  }
  return { text: merged + text.slice(position), outcomes };
}
