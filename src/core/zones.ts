import { createHash } from "node:crypto";

export const ZONES = ["title", "notes", "summary", "decisions", "actions", "transcript", "participants"] as const;
export type Zone = (typeof ZONES)[number];
export type ZoneTexts = Record<Zone, string>;

export const ZONE_LABELS: ZoneTexts = {
  title: "Title",
  notes: "Notes",
  summary: "Summary",
  decisions: "Decisions",
  actions: "Action items",
  transcript: "Transcript",
  participants: "Participants",
};

/** Without a regular expression: one that looks for spaces before a line end takes quadratic time on a long run of spaces. */
export function trimLineEnds(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      let end = line.length;
      while (end > 0 && (line[end - 1] === " " || line[end - 1] === "\t")) end--;
      return line.slice(0, end);
    })
    .join("\n");
}

/** Line ending changes, tidying of white space and ticked boxes must not count as edits. */
function normalise(zone: Zone, text: string): string {
  const tidy = trimLineEnds(text.replace(/\r\n?/g, "\n").normalize("NFC"))
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "");
  return zone === "actions" ? tidy.replace(/^- \[.\] /gmu, "- [ ] ") : tidy;
}

export function fingerprint(zone: Zone, text: string): string {
  return createHash("sha256").update(normalise(zone, text), "utf8").digest("hex").slice(0, 16);
}

export function openingMarker(zone: Zone, print: string): string {
  return `<!-- souffle:${zone} ${print} -->`;
}

export function closingMarker(zone: Zone): string {
  return `<!-- /souffle:${zone} -->`;
}
