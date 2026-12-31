import type { Meeting } from "./ports.ts";
import { localDateTime } from "./render.ts";

const MAX_TITLE_BYTES = 180;
const FORBIDDEN = /[*"\\/<>:|?#^[\]]|\p{Cc}/u;

export const FOLDER_MESSAGE =
  'Choose a folder inside the vault. Its name cannot start with a dot or contain * " \\ < > : | ? # ^ [ ]';

/** Two paths with the same key are the same file for the Mac file system. */
export function pathKey(path: string): string {
  return path.normalize("NFC").toLowerCase().normalize("NFC");
}

export function isInside(path: string, folder: string): boolean {
  return pathKey(path).startsWith(`${pathKey(folder)}/`);
}

/** Takes a path that went through Obsidian's normalizePath. */
export function isFolderAllowed(path: string): boolean {
  return path.split("/").every((part) => part.trim() !== "" && !part.startsWith(".") && !FORBIDDEN.test(part));
}

function cutToBytes(text: string, limit: number): string {
  let bytes = 0;
  let kept = "";
  for (const { segment } of new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text)) {
    bytes += Buffer.byteLength(segment, "utf8");
    if (bytes > limit) break;
    kept += segment;
  }
  return kept;
}

function titleForFile(title: string): string {
  const spaced = title
    .normalize("NFC")
    .replace(new RegExp(FORBIDDEN, "gu"), " ")
    .replace(/\p{Cs}/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cutToBytes(spaced, MAX_TITLE_BYTES).replace(/[ .]+$/, "") || "Meeting";
}

/** The names to try, in order, without folder. */
export function* fileNames(meeting: Meeting, timeZone: string): Generator<string> {
  const base = `${localDateTime(meeting.startedAt, timeZone).slice(0, 10)} ${titleForFile(meeting.title)}`;
  yield `${base}.md`;
  for (let number = 2; number <= 99; number++) yield `${base} (${number}).md`;
}
