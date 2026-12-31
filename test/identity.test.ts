import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseNote, isValidId, readIdentity, type FoundNote } from "../src/core/identity.ts";
import { EXAMPLE, EXAMPLE_NOTE } from "./example.ts";

const ID = EXAMPLE.id;

test("the ids of a note are found in its properties, even when they are not valid YAML", () => {
  const found: [string, string][] = [
    ["new note", EXAMPLE_NOTE],
    ["BOM", `\u{FEFF}${EXAMPLE_NOTE}`],
    ["CRLF", EXAMPLE_NOTE.replaceAll("\n", "\r\n")],
    ["CR", EXAMPLE_NOTE.replaceAll("\n", "\r")],
    ["quotes", `---\nsouffle_id: "${ID}"\n---\n`],
    ["single quotes, spaces and comment", `---\nsouffle_id :  '${ID}'  # mine\n---\n`],
    ["broken YAML", `---\ntags: [a, b\n: : :\n\tx\nsouffle_id: ${ID}\n---\n`],
    ["no closing line", `---\nsouffle_id: ${ID}`],
    ["same id twice", `---\nsouffle_id: ${ID}\nsouffle_id: ${ID}\n---\n`],
  ];
  for (const [name, text] of found) assert.deepEqual(readIdentity(text).ids, [ID], name);
  assert.deepEqual(readIdentity(EXAMPLE_NOTE).macs, ["4f1c2a9e"]);
});

test("an id elsewhere than in the properties does not count", () => {
  const property = `souffle_id: ${ID}`;
  const not: [string, string][] = [
    ["empty", ""],
    ["body", `---\ntags: a\n---\n${property}\n`],
    ["no properties", `${property}\n---\n`],
    ["after a marker", `---\n<!-- souffle:title 0123456789abcdef -->\n${property}\n---\n`],
    ["pasted zones", EXAMPLE_NOTE.slice(EXAMPLE_NOTE.indexOf("<!--"))],
    ["blank line first", `\n---\n${property}\n---\n`],
    ["indented", `---\n  ${property}\n---\n`],
    ["bad id", "---\nsouffle_id: a b\n---\n"],
    ["other quote", `---\nsouffle_id: "${ID}'\n---\n`],
  ];
  for (const [name, text] of not) assert.deepEqual(readIdentity(text).ids, [], name);
});

test("several ids are all returned", () => {
  assert.deepEqual(readIdentity("---\nsouffle_id: a\nsouffle_id: b\n---\n").ids, ["a", "b"]);
});

test("ids that could not be found again are refused", () => {
  assert.ok(isValidId(ID));
  for (const id of ["", "a b", "a/b", "a\n", "\u{E9}", "x".repeat(65)]) assert.ok(!isValidId(id), JSON.stringify(id));
});

test("the note of a meeting: each line of the table", () => {
  const note = (path: string, mac: string): FoundNote => ({ path, ids: [ID], macs: [mac] });
  const choose = (notes: FoundNote[], filed: string[] = [], taken: string[] = []) =>
    chooseNote(ID, notes, { folder: "Meetings", mac: "aaaaaaaa", taken: new Set(taken), filed: new Set(filed) });
  const inside = note("Meetings/a.md", "bbbbbbbb");
  const mine = note("Archive/b.md", "aaaaaaaa");
  const other = note("Meetings 2/c.md", "bbbbbbbb");

  assert.deepEqual(choose([other, mine, inside]), { action: "merge", path: inside.path });
  assert.deepEqual(choose([inside, note("Meetings/x/d.md", "aaaaaaaa"), mine]), { action: "copies", paths: [inside.path, "Meetings/x/d.md"] });
  assert.deepEqual(choose([other, mine]), { action: "merge", path: mine.path });
  assert.deepEqual(choose([mine, note("e.md", "aaaaaaaa"), other]), { action: "copies", paths: [mine.path, "e.md"] });
  assert.deepEqual(choose([other], [], ["bbbbbbbb"]), { action: "merge", path: other.path });
  assert.deepEqual(choose([other, mine], [], ["bbbbbbbb"]), { action: "merge", path: mine.path });
  assert.deepEqual(choose([other, note("f.md", "bbbbbbbb")], [], ["bbbbbbbb"]), { action: "copies", paths: [other.path, "f.md"] });
  assert.deepEqual(choose([other]), { action: "leftAlone" });
  assert.deepEqual(choose([other], [ID]), { action: "leftAlone" });
  assert.deepEqual(choose([], [ID]), { action: "leftOut" });
  assert.deepEqual(choose([]), { action: "create" });
});
