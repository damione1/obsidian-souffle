import type { Refusal } from "./merge.ts";
import type { SourceProblem } from "./ports.ts";
import { ZONE_LABELS, type Zone } from "./zones.ts";

export interface Detail {
  /** Path of a note, or title of a meeting. */
  what: string;
  reason: string;
}

export interface Report {
  stopped: boolean;
  created: number;
  updated: number;
  unchanged: number;
  leftOut: number;
  leftAlone: number;
  kept: Detail[];
  attention: Detail[];
  unread: Detail[];
  failed: Detail[];
  listComplete: boolean;
  stateSaved: boolean;
}

export const TEXT = {
  alreadyRunning: "An import is already running.",
  tryLater: "An import is running. Try again when it ends.",
  deletionsForgotten: "The next import will bring back deleted notes.",
  noMeeting: "No finished meeting to import.",
  stateNotSaved: "The plugin could not save its state on this Mac.",
  unexpected: "Something went wrong. The import stopped. Run it again to continue.",
  copies: "Several notes have the same meeting id. Remove souffle_id from the copies.",
  beingEdited: "This note was being edited. Run the import again.",
  cannotRead: "Soufflé could not read this meeting.",
  cannotUpdate: "could not update this note.",
  cannotRename: "could not rename this note after its new title.",
  cannotReadNote: "could not read this note.",
  nameTaken: "There are already 99 notes with this name.",
} as const;

export const PROBLEM_TEXT: Record<Exclude<SourceProblem, "closed">, string> = {
  notMac: "This plugin works on macOS only.",
  notInstalled: "Soufflé 0.24 or later was not found in the Applications folder. Install or update it, then try again.",
  cannotShare: "This copy of Soufflé cannot share its meetings. Update Soufflé, then try again.",
  noDatabase: "Soufflé has no meetings yet. Open Soufflé once, then try again.",
  databaseTooNew: "This copy of Soufflé is older than its data. Update Soufflé, then try again.",
  databaseUnreadable: "Soufflé could not read its meetings. Open Soufflé, then try again.",
  noAnswer: "Soufflé did not answer. The import stopped. Run it again to continue.",
  badAnswer: "Soufflé gave an answer the plugin cannot read. The import stopped.",
};

export const REFUSAL_TEXT: Record<Refusal, string> = {
  conflict: "This note has an unresolved sync conflict.",
  severalIds: "This note has more than one meeting id.",
  otherId: TEXT.beingEdited,
  notUtf8: "This note is not valid UTF-8 text.",
};

export function cannotWriteText(folder: string): string {
  return `Could not write in the folder "${folder}". Check its permissions and the free space. The import stopped.`;
}

export function cutNoteText(path: string): string {
  return `The note "${path}" may be incomplete. Check it and the free space. If it is cut, delete it. Then import again. The import stopped.`;
}

export function damagedText(zone: Zone): string {
  if (zone === "participants") return "The participants property is there twice, or its marker lines are damaged.";
  return `Section "${ZONE_LABELS[zone]}": its marker lines are damaged.`;
}

export function keptText(zones: Zone[]): string {
  return `You edited these sections, and Soufflé has a newer version: ${zones.map((zone) => ZONE_LABELS[zone]).join(", ")}.`;
}

export function detailText({ what, reason }: Detail): string {
  return `${what}: ${reason}`;
}

export function firstLine(report: Report): string {
  const { stopped, created, updated, unchanged } = report;
  return `Import ${stopped ? "stopped" : "finished"}. ${created} new, ${updated} updated, ${unchanged} unchanged.`;
}

const notesIn = (details: Detail[]) => new Set(details.map(({ what }) => what)).size;

export function reportLines(report: Report): string[] {
  const line = (count: number, one: string, many: string) => (count === 0 ? [] : [`${count} ${count === 1 ? one : many}`]);
  return [
    firstLine(report),
    ...line(
      notesIn(report.kept),
      "note has sections you edited. They were kept, and Soufflé has a newer version.",
      "notes have sections you edited. They were kept, and Soufflé has a newer version.",
    ),
    ...line(
      report.leftOut,
      "meeting left out: its note is no longer in the vault. See the plugin settings to bring it back.",
      "meetings left out: their notes are no longer in the vault. See the plugin settings to bring them back.",
    ),
    ...line(
      report.leftAlone,
      "meeting left alone: another folder of this vault already has it.",
      "meetings left alone: another folder of this vault already has them.",
    ),
    ...line(notesIn(report.attention), "note needs your attention.", "notes need your attention."),
    ...line(
      report.unread.length,
      "note could not be read. No new note was created: new meetings wait until it can be read.",
      "notes could not be read. No new note was created: new meetings wait until they can be read.",
    ),
    ...line(report.failed.length, "meeting could not be imported.", "meetings could not be imported."),
    ...(report.listComplete ? [] : ["Some meetings could not be listed because too many start at the same time."]),
    ...(report.stateSaved ? [] : [TEXT.stateNotSaved]),
    ...(report.stopped ? ["Run it again to continue."] : []),
  ];
}

export function reportDetails(report: Report): Detail[] {
  return [...report.kept, ...report.attention, ...report.unread, ...report.failed];
}
