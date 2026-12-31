import type { Meeting } from "./ports.ts";
import { localDateTime, UNTITLED, withoutControls } from "./render.ts";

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
  const spaced = withoutControls(title)
    .normalize("NFC")
    .replace(new RegExp(FORBIDDEN, "gu"), " ")
    .replace(/\s+/g, " ")
    .trim();
  return cutToBytes(spaced, MAX_TITLE_BYTES).replace(/[ .]+$/, "") || "Meeting";
}

/** The names to try, in order, without folder. */
export function* fileNames(meeting: Meeting, timeZone: string): Generator<string> {
  yield* numbered(`${localDateTime(meeting.startedAt, timeZone).slice(0, 10)} ${titleForFile(meeting.title)}`);
}

/**
 * The names to try when the title changes, with the date the file has already. Empty when the file
 * name does not have to change, or is not the one the old title gave: then the person chose it.
 */
export function newNames(name: string, oldTitle: string, title: string): Generator<string> | [] {
  const [, date = "", rest = ""] = /^(\d{4}-\d\d-\d\d) (.+)\.md$/su.exec(name.normalize("NFC")) ?? [];
  const next = titleForFile(title);
  const given = oldTitle === UNTITLED ? [titleForFile(oldTitle), titleForFile("")] : [titleForFile(oldTitle)];
  const old = given.find((text) => rest === text || (rest.startsWith(text) && /^ \(\d\d?\)$/.test(rest.slice(text.length))));
  return old === undefined || old === next ? [] : numbered(`${date} ${next}`);
}

function* numbered(base: string): Generator<string> {
  yield `${base}.md`;
  for (let number = 2; number <= 99; number++) yield `${base} (${number}).md`;
}
