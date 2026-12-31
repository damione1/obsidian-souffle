import assert from "node:assert/strict";
import { test } from "node:test";
import { merge } from "../src/core/merge.ts";
import type { Meeting } from "../src/core/ports.ts";
import { newNote } from "../src/core/render.ts";
import { EXAMPLE } from "./example.ts";

const SEED = 20261230;
const ROUNDS = 25_000;

/** Mulberry32: small, and the same on every machine. */
function generator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

const random = generator(SEED);
const below = (limit: number) => Math.floor(random() * limit);
const pick = <T>(values: readonly T[]): T => values[below(values.length)] as T;
const words = () => Array.from({ length: 1 + below(4) }, () => pick(["plan", "beta", "room", "caf\u{E9}", "\u{1F600}", "#1", "---"])).join(" ");
const some = <T>(make: () => T) => Array.from({ length: below(4) }, make);

function randomMeeting(): Meeting {
  return {
    ...EXAMPLE,
    title: words(),
    participants: some(words),
    notes: some(() => pick(["# ", "- ", ""]) + words()).join("\n"),
    summary: some(() => pick(["## ", "- ", ""]) + words()).join(pick(["\n", "\n\n"])),
    decisions: some(words),
    actionItems: some(() => ({ text: words(), owner: pick([null, "Alice"]) })),
    transcript: some(() => pick(["Me: ", "Them: ", ""]) + words()).join("\n\n"),
  };
}

function edit(note: string, marks: string[]): string {
  let text = note;
  for (let count = below(4); count > 0; count--) {
    const mark = `mark${marks.length}q`;
    marks.push(mark);
    const at = below(text.length + 1);
    text = text.slice(0, at) + pick([mark, `\n${mark}\n`, ` ${mark}`]) + text.slice(at);
  }
  const lines = text.split("\n");
  for (let count = below(4); count > 0; count--) {
    const from = below(lines.length);
    const line = lines[from] ?? "";
    const action = pick(["delete", "copy", "move", "tick"]);
    if (action === "tick") lines[from] = line.replace("- [ ]", "- [x]");
    else if (!/mark\d+q/.test(line)) {
      if (action !== "copy") lines.splice(from, 1);
      if (action !== "delete") lines.splice(below(lines.length + 1), 0, line);
    }
  }
  return lines.join(pick(["\n", "\n", "\r\n"]));
}

const ticks = (text: string) => (text.match(/^- \[x\] /gm) ?? []).length;

test(`no mark is lost in ${ROUNDS} rounds of random edits, seed ${SEED}`, () => {
  const seen = { updated: 0, kept: 0, damaged: 0, markInUpdatedNote: 0 };
  for (let round = 0; round < ROUNDS; round++) {
    const marks: string[] = [];
    const before = edit(newNote(randomMeeting(), "4f1c2a9e", "Europe/Paris"), marks);
    const next = randomMeeting();
    const result = merge(before, next);
    const context = `seed ${SEED}, round ${round}\n${before}\n=>\n${result.text}`;
    for (const mark of marks) {
      if (before.includes(mark)) assert.ok(result.text.includes(mark), `${mark} lost, ${context}`);
    }
    assert.equal(ticks(result.text), ticks(before), `tick lost, ${context}`);
    assert.equal(merge(result.text, next).text, result.text, `not stable, ${context}`);

    const found = Object.values(result.outcomes ?? {});
    if (found.includes("updated")) seen.updated++;
    if (found.includes("kept")) seen.kept++;
    if (found.includes("damaged")) seen.damaged++;
    if (marks.length > 0 && result.text !== before) seen.markInUpdatedNote++;
  }
  for (const [name, count] of Object.entries(seen)) assert.ok(count > ROUNDS / 20, `${name}: only ${count} rounds, seed ${SEED}`);
});
