import { cleanName, printNames } from "./properties.ts";
import type { ActionItem, Meeting } from "./ports.ts";
import { closingMarker, fingerprint, openingMarker, trimLineEnds, ZONES, type ZoneTexts } from "./zones.ts";

export const UNTITLED = "Untitled meeting";

const ENTITY = /&(?=#\d+;|#x[0-9a-f]+;|[a-z][a-z0-9]*;)/gi;

export function withoutControls(text: string): string {
  return text
    .replace(/\r\n?|[\u{2028}\u{2029}]/gu, "\n")
    .replace(/[^\P{Cc}\n\t]/gu, "")
    .replace(/\p{Cs}|\u{FFFD}/gu, "?");
}

/** After this step, no HTML, marker or template tag can exist in the text. */
function clean(text: string): string {
  return withoutControls(text)
    .replace(ENTITY, "&amp;")
    .replace(/</g, "&lt;");
}

function escapePlain(line: string): string {
  return line
    .replace(/[\\`*_[#^%$~=]/g, "\\$&")
    .replace(/^[-+>]/, "\\$&")
    .replace(/^(\d+)([.)])(?=\s|$)/, "$1\\$2");
}

function oneLine(text: string): string {
  const lines = clean(text).split("\n").map((line) => line.trim());
  return escapePlain(lines.filter((line) => line !== "").join(" "));
}

/** The text of a title that oneLine made harmless. */
export function plainTitle(heading: string): string {
  return heading
    .replace(/^# /, "")
    .replace(/\\(.)/gu, "$1")
    .replace(/&lt;|&amp;(?=#\d+;|#x[0-9a-f]+;|[a-z][a-z0-9]*;)/gi, (entity) => (entity === "&lt;" ? "<" : "&"));
}

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;

/** Markdown that keeps its headings, lists and emphasis. A first heading that says `name` again is dropped. */
function renderMarkdown(source: string, name: string): string {
  const all = trimLineEnds(clean(source)).split("\n");
  const isText = (line: string) => line !== "";
  const lines = all.slice(Math.max(0, all.findIndex(isText)), all.findLastIndex(isText) + 1);
  const first = HEADING.exec(lines[0] ?? "");
  if (first && new RegExp(`^${name}(?:[ \\t]+#+)?$`, "i").test((first[2] ?? "").trim())) lines.shift();

  const escapeInline = (text: string) => text.replace(/[\\`[%$^~]|#(?=\S)/g, "\\$&");
  return lines
    .map((line) => {
      const [, signs, text] = HEADING.exec(line) ?? [];
      if (signs !== undefined) {
        const level = Math.min(6, Math.max(3, signs.length + 1));
        return `${"#".repeat(level)} ${escapeInline(text ?? "")}`.trimEnd();
      }
      return escapeInline(line)
        .replace(/^([ \t]*)(?=(?:-[- \t]*|=[= \t]*|\*[* \t]*|_[_ \t]*)$)/, "$1\\")
        .replace(/^>{7}/, "\\$&");
    })
    .join("\n")
    .replace(/^\n+/, "");
}

function renderDecisions(decisions: string[]): string {
  return decisions
    .map(oneLine)
    .filter((text) => text !== "")
    .map((text) => `- ${text}`)
    .join("\n");
}

function renderActions(items: ActionItem[]): string {
  return items
    .map(({ text, owner }) => ({ text: oneLine(text), owner: oneLine(owner ?? "") }))
    .filter(({ text }) => text !== "")
    .map(({ text, owner }) => `- [ ] ${owner === "" ? "" : `**${owner}:** `}${text}`)
    .join("\n");
}

function renderTranscript(source: string): string {
  return clean(source)
    .split("\n")
    .map((line) => escapePlain(line.trim()).replace(/^(Me|Them): /, "**$1:** "))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "");
}

/** The names for the property, never empty ones. */
export function renderNames(meeting: Meeting): string[] {
  return meeting.participants.map(cleanName).filter((name) => name !== "");
}

/**
 * The text of each zone. An empty text means that Soufflé has nothing for this section.
 * The names of the participants, one per line, go in a property: their zone holds the fingerprint only.
 */
export function render(meeting: Meeting): ZoneTexts {
  const section = (heading: string, body: string) => (body === "" ? "" : `## ${heading}\n\n${body}`);
  return {
    title: `# ${oneLine(meeting.title) || UNTITLED}`,
    notes: section("Notes", renderMarkdown(meeting.notes, "notes")),
    summary: section("Summary", renderMarkdown(meeting.summary, "summary")),
    decisions: section("Decisions", renderDecisions(meeting.decisions)),
    actions: section("Action items", renderActions(meeting.actionItems)),
    transcript: section("Transcript", renderTranscript(meeting.transcript)),
    participants: renderNames(meeting).join("\n"),
  };
}

/** Local time without offset, such as 2026-12-30T14:05:00. */
export function localDateTime(time: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US-u-ca-gregory-nu-latn", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(time);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  const date = `${part("year").padStart(4, "0")}-${part("month")}-${part("day")}`;
  return `${date}T${part("hour")}:${part("minute")}:${part("second")}`;
}

export function newNote(meeting: Meeting, mac: string, timeZone: string): string {
  const texts = render(meeting);
  const zones = ZONES.map((zone) => {
    const text = texts[zone];
    const body = text === "" || zone === "participants" ? "" : `${text}\n`;
    return `${openingMarker(zone, fingerprint(zone, text))}\n${body}${closingMarker(zone)}\n`;
  });
  const date = localDateTime(meeting.startedAt, timeZone);
  return `---\nsouffle_id: ${meeting.id}\nsouffle_mac: ${mac}\ndate: ${date}\n${printNames(renderNames(meeting))}---\n${zones.join("\n")}`;
}
