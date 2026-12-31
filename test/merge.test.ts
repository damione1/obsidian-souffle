import assert from "node:assert/strict";
import { test } from "node:test";
import { merge, writtenTitle, type Outcome } from "../src/core/merge.ts";
import type { Meeting } from "../src/core/ports.ts";
import { newNote } from "../src/core/render.ts";
import { ZONES, type Zone } from "../src/core/zones.ts";
import { EXAMPLE, EXAMPLE_NOTE } from "./example.ts";

const CHANGED: Meeting = {
  ...EXAMPLE,
  title: "New title",
  participants: ["Carol"],
  notes: "New notes",
  summary: "New summary",
  decisions: ["New decision"],
  actionItems: [{ text: "Book the room", owner: null }, { text: "New action", owner: null }],
  transcript: "Me: New words",
};
const NEW_NOTE = newNote(CHANGED, "4f1c2a9e", "Europe/Paris");
const all = (outcome: Outcome) => Object.fromEntries(ZONES.map((zone) => [zone, outcome]));

function outcomes(text: string, meeting: Meeting): Record<Zone, Outcome> {
  const result = merge(text, meeting);
  assert.ok(result.outcomes, result.refusal);
  return result.outcomes;
}

test("row 4: nothing new, nothing written, edited or not", () => {
  assert.equal(merge(EXAMPLE_NOTE, EXAMPLE).text, EXAMPLE_NOTE);
  assert.deepEqual(outcomes(EXAMPLE_NOTE, EXAMPLE), all("unchanged"));
  const edited = EXAMPLE_NOTE.replace("Release plan", "Release plan, maybe");
  assert.equal(merge(edited, EXAMPLE).text, edited);
  assert.deepEqual(outcomes(edited, EXAMPLE), all("unchanged"));
});

test("row 5: unedited sections are all updated, and give the note of the new meeting", () => {
  assert.equal(merge(EXAMPLE_NOTE, CHANGED).text, NEW_NOTE);
  assert.deepEqual(outcomes(EXAMPLE_NOTE, CHANGED), all("updated"));
});

test("the title the plugin wrote is read back as it was, and not when the person changed it", () => {
  for (const title of ["Weekly sync", "a * b_c [d] #1 \\ $x", "R&D <b> &lt; &#60; &amp; 3 < 4", "1. Plan", "- x", "Caf\u{E9} \u{1F600}"]) {
    assert.equal(writtenTitle(newNote({ ...EXAMPLE, title }, "4f1c2a9e", "Europe/Paris")), title);
  }
  assert.equal(writtenTitle(EXAMPLE_NOTE.replace("# Weekly sync", "# My title")), null);
  assert.equal(writtenTitle(EXAMPLE_NOTE.replace("<!-- /souffle:title -->", "")), null);
  assert.equal(writtenTitle("nothing"), null);
});

test("text outside the sections and the properties stay identical byte for byte", () => {
  const mine = (n: number) => `\n  my  text ${n}\t \n\n\n<!-- my comment -->\u{A0}e\u{301}\n`;
  let n = 0;
  const dress = (note: string) => {
    n = 0;
    return note
      .replace("---\nsouffle_id", "---\ntags: [broken, yaml\naliases: : :\nsouffle_id")
      .replace(/(^<!-- souffle:.*$)/gm, (line) => `${mine(n++)}${line}`) + mine(99);
  };
  assert.equal(merge(dress(EXAMPLE_NOTE), CHANGED).text, dress(NEW_NOTE));
});

test("row 7: an edit or an addition keeps its section, and the others are updated", () => {
  const edits: [Zone, string, string][] = [
    ["title", "# Weekly sync", "# Weekly sync with Bob"],
    ["notes", "- Bring the old plan", "- Bring the old plan and a pen"],
    ["summary", "- Release plan", "- Release plan\n\nMy own line"],
    ["decisions", "- Open the beta on 12 January", "* Open the beta on 12 January"],
    ["actions", "- [ ] Book the room", "- [ ] Book the room \u{1F4C5} 2027-01-05"],
    ["transcript", "12 January works.", "13 January works."],
  ];
  for (const [zone, from, to] of edits) {
    const edited = EXAMPLE_NOTE.replace(from, to);
    assert.notEqual(edited, EXAMPLE_NOTE, zone);
    const result = merge(edited, CHANGED);
    assert.deepEqual(result.outcomes, { ...all("updated"), [zone]: "kept" });
    const part = (note: string) => note.slice(note.indexOf(`<!-- souffle:${zone} `), note.indexOf(`<!-- /souffle:${zone} `));
    assert.equal(part(result.text), part(edited));
  }
});

const PROPERTY = 'participants:\n  - "Alice Martin"\n  - "Bob"\n';
const withProperty = (property: string) => {
  assert.ok(EXAMPLE_NOTE.includes(PROPERTY));
  return EXAMPLE_NOTE.replace(PROPERTY, () => property);
};

test("participants: the same names in another YAML style count as unedited", () => {
  const styles = [
    "participants:\n  - Alice Martin\n  - Bob\n",
    "participants:\n- 'Alice Martin'\n- Bob  \n",
    "'participants':\n  - Alice Martin\n  - \"Bob\"\ntags:\n  - mine\n",
    "participants:\n  - Alice Martin\n  - Bob\n\n# my comment\nrating: 3\n",
  ];
  for (const style of styles) {
    const note = withProperty(style);
    assert.equal(merge(note, EXAMPLE).text, note);
    const result = merge(note, CHANGED);
    assert.deepEqual(result.outcomes, all("updated"), style);
    const rest = style.replace(/^.*participants.*\n(?: *- (?:.Alice Martin.|Alice Martin|"?Bob"?) *\n)+/, "");
    assert.ok(result.text.includes(`\nparticipants:\n  - "Carol"\n${rest}---\n<!--`), result.text);
  }
});

test("participants: a list the person changed, or wrote in another way, is kept and reported", () => {
  const edits = [
    'participants:\n  - "Alice Martin"\n',
    'participants:\n  - "Alice Martin"\n  - "Bob"\n  - Mine\n',
    "participants:\n  - Alice Martin\n  - Bob # my friend\n",
    "participants: [Alice Martin, Bob]\n",
    "participants: Alice\n",
    "participants: []\n",
    "participants:\n",
    "participants:\n  - Alice Martin\n  - Bob\n\n  - Mine\n",
    "participants:\n  - Alice Martin\n  - Bob\n    Mine\n",
    "participants:\n  - Alice Martin\n  - Bob\n  # comment\n  - Mine\n",
    "participants:\n  - Alice Martin\n  - name: Bob\n",
  ];
  for (const edit of edits) {
    const note = withProperty(edit);
    const result = merge(note, CHANGED);
    assert.deepEqual(result.outcomes, { ...all("updated"), participants: "kept" }, edit);
    assert.ok(result.text.includes(edit), edit);
    assert.equal(merge(note, EXAMPLE).text, note, edit);
  }
});

test("participants: a removed property stays removed, and a doubled one is reported", () => {
  const removed = merge(withProperty(""), CHANGED);
  assert.deepEqual(removed.outcomes, { ...all("updated"), participants: "none" });
  assert.ok(!removed.text.includes("Carol"));
  const doubled = merge(withProperty(PROPERTY + PROPERTY), CHANGED);
  assert.equal(doubled.outcomes?.participants, "damaged");
  assert.ok(!doubled.text.includes("Carol"));
  const inText = merge(`${withProperty("")}\n${PROPERTY}`, CHANGED);
  assert.equal(inText.outcomes?.participants, "none");
});

test("participants: names that start with a sign and lost their quotes are read", () => {
  const signs: Meeting = { ...EXAMPLE, participants: ["-x", "?x", ":x"] };
  const note = newNote(signs, "4f1c2a9e", "Europe/Paris").replace(/^( {2}- )"(.*)"$/gm, "$1$2");
  assert.ok(note.includes("  - -x\n  - ?x\n  - :x\n"));
  assert.equal(merge(note, CHANGED).outcomes?.participants, "updated");
});

test("participants: without the closing line of the properties, a list in the text of the person is not touched", () => {
  const open = withProperty("").replace(/^(date: .*\n)---\n/m, "$1");
  assert.notEqual(open, withProperty(""));
  const mine = `\n${PROPERTY}\n---\nmore\n`;
  const result = merge(open + mine, CHANGED);
  assert.equal(result.outcomes?.participants, "none");
  assert.ok(result.text.endsWith(mine));
});

test("participants: the person made the same change", () => {
  const same = merge(withProperty("participants:\n  - Carol\n"), CHANGED);
  assert.equal(same.outcomes?.participants, "updated");
  assert.ok(same.text.includes("participants:\n  - Carol\n"));
});

test("row 6: when both sides say the same, only the fingerprint changes", () => {
  const edited = EXAMPLE_NOTE.replace("# Weekly sync", "# New title  ");
  const result = merge(edited, { ...EXAMPLE, title: "New title" });
  assert.equal(result.outcomes?.title, "updated");
  assert.ok(result.text.includes("\n# New title  \n"));
  assert.equal(merge(result.text, { ...EXAMPLE, title: "Third title" }).outcomes?.title, "updated");
});

test("row 3: a section emptied in Soufflé keeps its text", () => {
  const emptied: Meeting = { ...EXAMPLE, participants: [], notes: "", summary: "", decisions: [], actionItems: [], transcript: "" };
  assert.equal(merge(EXAMPLE_NOTE, emptied).text, EXAMPLE_NOTE);
  assert.deepEqual(outcomes(EXAMPLE_NOTE, emptied), all("unchanged"));
});

test("a section that was empty is filled later, unless the person wrote in it", () => {
  const early: Meeting = { ...EXAMPLE, summary: "", decisions: [], actionItems: [] };
  const note = newNote(early, "4f1c2a9e", "Europe/Paris");
  assert.equal(merge(note, EXAMPLE).text, EXAMPLE_NOTE);
  const written = note.replace("<!-- /souffle:summary -->", "My summary\n<!-- /souffle:summary -->");
  const result = merge(written, EXAMPLE);
  assert.equal(result.outcomes?.summary, "kept");
  assert.ok(result.text.includes("My summary"));
});

test("row 1: a removed section stays removed", () => {
  const removed = EXAMPLE_NOTE.replace(/<!-- souffle:decisions[\s\S]*?<!-- \/souffle:decisions -->\n/, "");
  const result = merge(removed, CHANGED);
  assert.deepEqual(result.outcomes, { ...all("updated"), decisions: "none" });
  assert.ok(!result.text.includes("New decision"));
});

test("sections in another order are updated in place", () => {
  const blocks = EXAMPLE_NOTE.match(/<!-- souffle:[\s\S]*?<!-- \/souffle:.*-->\n/g) ?? [];
  const newBlocks = NEW_NOTE.match(/<!-- souffle:[\s\S]*?<!-- \/souffle:.*-->\n/g) ?? [];
  const head = EXAMPLE_NOTE.slice(0, EXAMPLE_NOTE.indexOf("<!--"));
  const newHead = NEW_NOTE.slice(0, NEW_NOTE.indexOf("<!--"));
  assert.equal(blocks.length, 7);
  assert.equal(merge(head + blocks.reverse().join("mine\n"), CHANGED).text, newHead + newBlocks.reverse().join("mine\n"));
});

test("row 2: damaged markers are reported and nothing changes in the section", () => {
  const open = /<!-- souffle:summary [0-9a-f]{16} -->\n/;
  const close = "<!-- /souffle:summary -->\n";
  const damages: [string, (note: string) => string][] = [
    ["no closing line", (note) => note.replace(close, "")],
    ["no opening line", (note) => note.replace(open, "")],
    ["closing line first", (note) => note.replace(open, close).replace(/([\s\S]*)<!-- \/souffle:summary -->\n/, "$1<!-- souffle:summary 436afd5cdcac632a -->\n")],
    ["doubled section", (note) => note + (/<!-- souffle:summary[\s\S]*?<!-- \/souffle:summary -->\n/.exec(note)?.[0] ?? "")],
    ["bad fingerprint", (note) => note.replace("436afd5cdcac632a", "436AFD5CDCAC632A")],
    ["text before the marker", (note) => note.replace("<!-- souffle:summary", "x <!-- souffle:summary")],
    ["text after the marker", (note) => note.replace(close, "<!-- /souffle:summary --> x\n")],
    ["other case and spaces", (note) => `${note}<!--  / Souffle:SUMMARY -->\n`],
    ["another marker inside", (note) => note.replace("- Release plan\n", "- Release plan\n<!-- souffle:other 0123456789abcdef -->\n")],
    ["a section inside", (note) => {
      const decisions = /<!-- souffle:decisions[\s\S]*?<!-- \/souffle:decisions -->\n/.exec(note)?.[0] ?? "";
      return note.replace(decisions, "").replace("- Release plan\n", `- Release plan\n${decisions}`);
    }],
  ];
  for (const [name, damage] of damages) {
    const damaged = damage(EXAMPLE_NOTE);
    assert.notEqual(damaged, EXAMPLE_NOTE, name);
    const result = merge(damaged, CHANGED);
    assert.deepEqual(result.outcomes, { ...all("updated"), summary: "damaged" }, name);
    assert.ok(result.text.includes("- The beta opens on 12 January."), name);
    assert.ok(!result.text.includes("New summary"), name);
  }
});

test("a tick survives an update, with any character in the box", () => {
  const ticked = EXAMPLE_NOTE.replace("- [ ] Book", "- [x] Book");
  const result = merge(ticked, CHANGED);
  assert.equal(result.outcomes?.actions, "updated");
  assert.equal(result.text, NEW_NOTE.replace("- [ ] Book", "- [x] Book"));
  assert.equal(merge(result.text, CHANGED).text, result.text);
  const emoji = EXAMPLE_NOTE.replace("- [ ] Book", "- [\u{1F44D}] Book");
  assert.ok(merge(emoji, CHANGED).text.includes("- [\u{1F44D}] Book"));
});

test("a ticked item that has gone keeps the section as it is", () => {
  const ticked = EXAMPLE_NOTE.replace("- [ ] **Alice", "- [x] **Alice");
  const result = merge(ticked, CHANGED);
  assert.equal(result.outcomes?.actions, "kept");
  assert.ok(result.text.includes("- [x] **Alice:** Write the release notes\n- [ ] Book the room\n"));
  assert.ok(!result.text.includes("New action"));
});

test("ticks of items with the same text are given in order", () => {
  const items = (...texts: string[]): Meeting => ({ ...EXAMPLE, actionItems: texts.map((text) => ({ text, owner: null })) });
  const note = newNote(items("Call", "Call"), "4f1c2a9e", "Europe/Paris");
  const second = note.replace("- [ ] Call\n- [ ] Call", "- [ ] Call\n- [x] Call");
  assert.ok(merge(second, items("Mail", "Call", "Call")).text.includes("- [ ] Mail\n- [ ] Call\n- [x] Call\n"));
  assert.equal(merge(second, items("Mail", "Call")).outcomes?.actions, "kept");
});

test("CRLF, trailing spaces and NFD count as unedited, and an update keeps CRLF", () => {
  const accents: Meeting = { ...EXAMPLE, title: "R\u{E9}union", transcript: "D\u{E9}j\u{E0}\n\nvu" };
  const note = newNote(accents, "4f1c2a9e", "Europe/Paris");
  const variants = [note.replaceAll("\n", "\r\n"), note.replace(/(\S)$/gm, "$1  "), note.normalize("NFD")];
  for (const variant of variants) {
    assert.equal(merge(variant, accents).text, variant);
    assert.deepEqual(outcomes(variant, CHANGED), all("updated"));
  }
  assert.equal(merge(note.replaceAll("\n", "\r\n"), CHANGED).text, NEW_NOTE.replaceAll("\n", "\r\n"));
});

test("a last line without line break and a BOM are kept", () => {
  assert.equal(merge(`\u{FEFF}${EXAMPLE_NOTE.trimEnd()}`, CHANGED).text, `\u{FEFF}${NEW_NOTE.trimEnd()}`);
});

test("the whole note is refused on a conflict, several ids, another id or damaged text", () => {
  const refused: [string, string][] = [
    ["conflict", `${EXAMPLE_NOTE}<<<<<<< HEAD\n`],
    ["conflict", `${EXAMPLE_NOTE}>>>>>>> theirs\r\n`],
    ["severalIds", EXAMPLE_NOTE.replace("---\n", "---\nsouffle_id: other\n")],
    ["otherId", EXAMPLE_NOTE.replace(EXAMPLE.id, "other")],
    ["otherId", EXAMPLE_NOTE.replace(/souffle_id.*\n/, "")],
    ["notUtf8", `${EXAMPLE_NOTE}\u{FFFD}`],
  ];
  for (const [refusal, text] of refused) assert.deepEqual(merge(text, CHANGED), { text, refusal });
});

test("a dollar sign or a backslash from the source is copied as it is", () => {
  const tricky: Meeting = { ...EXAMPLE, transcript: "$& $1 \\ $`" };
  assert.equal(merge(EXAMPLE_NOTE, tricky).text, newNote(tricky, "4f1c2a9e", "Europe/Paris"));
});
