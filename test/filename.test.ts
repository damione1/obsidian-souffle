import assert from "node:assert/strict";
import { test } from "node:test";
import { fileNames, isFolderAllowed, isInside, newNames } from "../src/core/filename.ts";
import { writtenTitle } from "../src/core/merge.ts";
import { newNote } from "../src/core/render.ts";
import { EXAMPLE } from "./example.ts";

const PARIS = "Europe/Paris";
const nameOf = (title: string) => fileNames({ ...EXAMPLE, title }, PARIS).next().value as string;

test("the name is the local date and the title", () => {
  assert.equal(nameOf("Weekly sync"), "2026-12-30 Weekly sync.md");
  const late = { ...EXAMPLE, startedAt: Date.parse("2026-12-30T23:30:00Z") };
  assert.equal(fileNames(late, PARIS).next().value, "2026-12-31 Weekly sync.md");
});

test("forbidden signs, control characters and white space become one space", () => {
  assert.equal(nameOf('a*b"c\\d/e<f>g:h|i?j#k^l[m]n'), "2026-12-30 a b c d e f g h i j k l m n.md");
  assert.equal(nameOf("  a\n\t\0 b  "), "2026-12-30 a b.md");
});

test("dots and spaces at the end go, and an empty title becomes Meeting", () => {
  assert.equal(nameOf("Plan. . ."), "2026-12-30 Plan.md");
  for (const title of ["", "  ", "...", "???", "\n"]) assert.equal(nameOf(title), "2026-12-30 Meeting.md", JSON.stringify(title));
});

test("accents are composed", () => {
  assert.equal(nameOf("Re\u{301}union"), "2026-12-30 R\u{E9}union.md");
});

test("a long title is cut at a character boundary, at 180 bytes at most", () => {
  const title = (name: string) => name.slice("2026-12-30 ".length, -".md".length);
  assert.equal(title(nameOf("a".repeat(500))).length, 180);
  const family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}";
  const cut = title(nameOf(family.repeat(50)));
  assert.equal(cut, family.repeat(10));
  assert.equal(Buffer.byteLength(cut), 180);
  assert.equal(title(nameOf(`a${"\u{E9}".repeat(200)}`)), `a${"\u{E9}".repeat(89)}`);
});

test("numbers go from 2 to 99", () => {
  const names = [...fileNames(EXAMPLE, PARIS)];
  assert.equal(names.length, 99);
  assert.equal(names[1], "2026-12-30 Weekly sync (2).md");
  assert.equal(names[98], "2026-12-30 Weekly sync (99).md");
});

test("a new title changes a name the plugin gave, and no other", () => {
  const next = (name: string, oldTitle: string, title = "New") => [...newNames(name, oldTitle, title)][0];
  assert.equal(next("2026-12-30 Old.md", "Old"), "2026-12-30 New.md");
  assert.equal(next("2026-12-30 Old (12).md", "Old"), "2026-12-30 New.md");
  assert.equal(next("2026-12-30 Old (2) (3).md", "Old (2)"), "2026-12-30 New.md");
  assert.equal(next("2026-12-30 Re\u{301}union.md", "R\u{E9}union"), "2026-12-30 New.md");
  assert.equal(next("2026-12-30 Meeting.md", "Untitled meeting"), "2026-12-30 New.md");
  for (const title of ["A\u{7}B", "A\u{FFFD}B", "A\u{2028}B"]) {
    const note = newNote({ ...EXAMPLE, title }, "4f1c2a9e", PARIS);
    assert.equal(next(nameOf(title), writtenTitle(note) ?? ""), "2026-12-30 New.md", JSON.stringify(title));
  }
  for (const name of ["Old.md", "2026-12-30 Old mine.md", "2026-12-30 Old (mine).md", "x 2026-12-30 Old.md", "2026-12-30 old.md"]) assert.equal(next(name, "Old"), undefined, name);
  assert.equal(next("2026-12-30 Old.md", "Old", "Old?"), undefined);
});

test("folder check", () => {
  for (const path of ["Meetings", "Work/Meetings 2", "R\u{E9}unions", "a.b"]) assert.ok(isFolderAllowed(path), path);
  for (const path of ["", "/", ".", "..", ".hidden", "a/.b", "a/../b", "a//b", " ", "a/ /b", "a\0b", ...Array.from('*"\\<>:|?#^[]', (sign) => `a${sign}b`)]) {
    assert.ok(!isFolderAllowed(path), JSON.stringify(path));
  }
});

test("inside a folder means in it or below it, without regard to case or accents form", () => {
  assert.ok(isInside("Meetings/a.md", "Meetings"));
  assert.ok(isInside("meetings/2026/a.md", "Meetings"));
  assert.ok(isInside("Re\u{301}unions/a.md", "R\u{E9}unions"));
  assert.ok(!isInside("Meetings 2/a.md", "Meetings"));
  assert.ok(!isInside("Meetings.md", "Meetings"));
});
