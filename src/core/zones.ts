import { createHash } from "node:crypto";

export const ZONES = ["title", "summary", "decisions", "actions", "transcript"] as const;
export type Zone = (typeof ZONES)[number];
export type ZoneTexts = Record<Zone, string>;

export const ZONE_LABELS: ZoneTexts = {
  title: "Title",
  summary: "Summary",
  decisions: "Decisions",
  actions: "Action items",
  transcript: "Transcript",
};

/** Line ending changes, tidying of white space and ticked boxes must not count as edits. */
function normalise(zone: Zone, text: string): string {
  const tidy = text
    .replace(/\r\n?/g, "\n")
    .normalize("NFC")
    .replace(/[ \t]+$/gm, "")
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
