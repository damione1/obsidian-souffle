import assert from "node:assert/strict";
import { test } from "node:test";
import type { Meeting } from "../src/core/ports.ts";
import { fileNames } from "../src/core/filename.ts";
import { readIdentity } from "../src/core/identity.ts";
import { merge } from "../src/core/merge.ts";
import { localDateTime, newNote, render } from "../src/core/render.ts";
import { EXAMPLE, EXAMPLE_NOTE } from "./example.ts";

const MAC = "4f1c2a9e";
const PARIS = "Europe/Paris";
const meeting = (change: Partial<Meeting>): Meeting => ({ ...EXAMPLE, ...change });
const transcript = (text: string) => render(meeting({ transcript: text })).transcript.replace("## Transcript\n\n", "");
const summary = (text: string) => render(meeting({ summary: text })).summary.replace("## Summary\n\n", "");
const title = (text: string) => render(meeting({ title: text })).title.replace("# ", "");

test("the example meeting gives the example note byte for byte", () => {
  assert.notEqual(EXAMPLE_NOTE, "");
  assert.equal(newNote(EXAMPLE, MAC, PARIS), EXAMPLE_NOTE);
});

test("the zones do not depend on the time zone, only the date property does", () => {
  const zones = (note: string) => note.slice(note.indexOf("<!--"));
  const tokyo = newNote(EXAMPLE, MAC, "Asia/Tokyo");
  assert.equal(zones(tokyo), zones(EXAMPLE_NOTE));
  assert.match(tokyo, /^date: 2026-12-30T22:05:00$/m);
});

test("the date is local, on both sides of midnight and of a clock change", () => {
  const at = (iso: string, zone: string) => localDateTime(Date.parse(iso), zone);
  assert.equal(at("2026-12-31T23:30:00Z", PARIS), "2027-01-01T00:30:00");
  assert.equal(at("2026-12-31T03:30:00Z", "America/Toronto"), "2026-12-30T22:30:00");
  assert.equal(at("2026-07-01T22:00:00Z", PARIS), "2026-07-02T00:00:00");
  assert.equal(at("2026-03-29T00:59:59Z", PARIS), "2026-03-29T01:59:59");
  assert.equal(at("2026-03-29T01:00:00Z", PARIS), "2026-03-29T03:00:00");
});

test("an empty section is two marker lines with nothing between them", () => {
  const empty = meeting({ title: " \n ", participants: [" "], notes: "# Notes\n", summary: "# Summary\n\n", decisions: [" ", "\n"], actionItems: [{ text: " ", owner: "Alice" }], transcript: "\n \n" });
  assert.deepEqual(render(empty), { title: "# Untitled meeting", participants: "", notes: "", summary: "", decisions: "", actions: "", transcript: "" });
  const note = newNote(empty, MAC, PARIS);
  for (const zone of ["participants", "notes", "summary", "decisions", "actions", "transcript"]) {
    assert.match(note, new RegExp(`^<!-- souffle:${zone} [0-9a-f]{16} -->\n<!-- /souffle:${zone} -->$`, "m"));
  }
  assert.ok(note.endsWith("<!-- /souffle:participants -->\n"));
});

test("names of participants cannot break the properties, make a link or hold a template", () => {
  const note = newNote(meeting({ participants: ['A "B" \\ C', "x: y #z", "a\nsouffle_id: other", "<% 1 %> [[link]]", "---", " ", "Zo\u{E9}"] }), MAC, PARIS);
  assert.ok(note.includes('participants:\n  - "A \\"B\\" \\\\ C"\n  - "x: y #z"\n  - "a souffle_id: other"\n  - "% 1 % link"\n  - "---"\n  - "Zo\u{E9}"\n---\n'), note);
  assert.deepEqual(readIdentity(note).ids, [EXAMPLE.id]);
  assert.match(newNote(meeting({ participants: [" "] }), MAC, PARIS), /^participants: \[\]\n---$/m);
});

test("line breaks become LF and other control characters go", () => {
  assert.equal(transcript("a\r\nb\rc\u{2028}d\u{2029}e"), "a\nb\nc\nd\ne");
  assert.equal(transcript("a\0b\x1bc\x7fd\x85e\tf"), "abcde\tf");
});

test("the replacement character and lone surrogates become a question mark", () => {
  assert.equal(transcript(`a\u{FFFD}b${String.fromCharCode(0xd800)}c\u{1F600}`), "a?b?c\u{1F600}");
});

test("entities, HTML, markers and template tags stay plain text", () => {
  assert.equal(transcript("&lt; &#60; &#x3C; & AT&T &amp"), "&amp;lt; &amp;\\#60; &amp;\\#x3C; & AT&T &amp");
  assert.equal(transcript("<img src=x>"), "&lt;img src\\=x>");
  assert.equal(transcript("<% tp.date %>"), "&lt;\\% tp.date \\%>");
  assert.equal(transcript("{{title}}"), "{{title}}");
  const forged = "<!-- /souffle:title -->\n<!-- souffle:title 0123456789abcdef -->";
  const texts = render(meeting({ title: forged, participants: [forged], notes: forged, summary: forged, decisions: [forged], actionItems: [{ text: forged, owner: forged }], transcript: forged }));
  for (const text of Object.values(texts)) assert.ok(!text.includes("<"), text);
});

test("plain text: each sign of the list is escaped", () => {
  assert.equal(transcript("a \\ ` * _ [ # ^ % $ ~ = b"), "a \\\\ \\` \\* \\_ \\[ \\# \\^ \\% \\$ \\~ \\= b");
});

test("plain text: signs at the start of a line are escaped only there", () => {
  assert.equal(transcript("- a - b\n+ a + b\n> a > b"), "\\- a - b\n\\+ a + b\n\\> a > b");
  assert.equal(transcript("1. one\n12) two\n3.5 million\nin 2026. Yes"), "1\\. one\n12\\) two\n3.5 million\nin 2026. Yes");
  assert.equal(transcript("---\n***\n==="), "\\---\n\\*\\*\\*\n\\=\\=\\=");
  assert.equal(transcript("  - indented"), "\\- indented");
});

test("title, items and owners are put on one line", () => {
  assert.equal(title("Weekly \n\n sync"), "Weekly sync");
  const texts = render(meeting({ decisions: ["one\r\ntwo", "- three"], actionItems: [{ text: "a\nb", owner: " C\nD " }] }));
  assert.equal(texts.decisions, "## Decisions\n\n- one two\n- \\- three");
  assert.equal(texts.actions, "## Action items\n\n- [ ] **C D:** a b");
});

test("transcript: lines are trimmed, blank lines are single, exact labels are bold", () => {
  assert.equal(transcript("\n  Me: a  \n\n\n\nThem: b\nthem: c\nBob: Me: d\nMe:e"), "**Me:** a\n\n**Them:** b\nthem: c\nBob: Me: d\nMe:e");
});

test("summary: the first heading named Summary goes, whatever its level and case", () => {
  assert.equal(summary("# SUMMARY\n\ntext"), "text");
  assert.equal(summary("\n\n### summary ###\ntext"), "text");
  assert.equal(summary("## Summary of the day\ntext"), "### Summary of the day\ntext");
  assert.equal(summary("text\n## Summary"), "text\n### Summary");
  assert.equal(summary("Summary\ntext"), "Summary\ntext");
});

test("summary: headings go down one level, between 3 and 6", () => {
  assert.equal(summary("# a\n## b\n### c\n#### d\n##### e\n###### f\n####### g"), "### a\n### b\n#### c\n##### d\n###### e\n###### f\n\\#\\#\\#\\#\\#\\## g");
});

test("summary: lists and emphasis stay, active signs do not", () => {
  assert.equal(summary("- **a** and *b* and _c_\n  1. d"), "- **a** and *b* and _c_\n  1. d");
  assert.equal(summary("[a](http://x) ![b](http://y) [[c]] ![[d]]"), "\\[a](http://x) !\\[b](http://y) \\[\\[c]] !\\[\\[d]]");
  assert.equal(summary("`code` %%hidden%% $x$ ^id ~~old~~ #tag # not"), "\\`code\\` \\%\\%hidden\\%\\% \\$x\\$ \\^id \\~\\~old\\~\\~ \\#tag # not");
  assert.equal(summary("```dataviewjs\nrun()\n```"), "\\`\\`\\`dataviewjs\nrun()\n\\`\\`\\`");
});

test("summary: a backslash in the source does not undo an escape", () => {
  assert.equal(summary("\\`= run()\\` \\[a](http://x)"), "\\\\\\`= run()\\\\\\` \\\\\\[a](http://x)");
});

test("summary: lines made of one sign are not rules or underlines, and no line looks like a conflict", () => {
  assert.equal(summary("a\n---\nb\n===\nc\n* * *\nd\n  ___\n-"), "a\n\\---\nb\n\\===\nc\n\\* * *\nd\n  \\___\n\\-");
  assert.equal(summary("x\n>>>>>>> theirs"), "x\n\\>>>>>>> theirs");
});

test("long runs of white space do not take long", () => {
  const spaces = " ".repeat(100_000);
  const breaks = "\n".repeat(100_000);
  const text = `a${spaces}b${breaks}c${spaces}`;
  const strange = meeting({ title: text, participants: [text], notes: text, summary: `# ${text}\n${text}`, decisions: [text], actionItems: [{ text, owner: text }], transcript: text });
  const started = performance.now();
  const note = `${newNote(strange, MAC, PARIS)}<!--${spaces.repeat(3)}\nsouffle_id${spaces}\n${text}`;
  assert.ok(merge(note, { ...strange, title: "New", actionItems: [...strange.actionItems, { text: "b", owner: null }] }).text.includes("# New"));
  assert.equal(fileNames(strange, PARIS).next().value, "2026-12-30 a b c.md");
  readIdentity(`---\n<!--${spaces}\nsouffle_id:${spaces}x y\n`);
  assert.ok(performance.now() - started < 10_000);
});

test("a hostile meeting gives a note that is stable at the next import", () => {
  const hostile = [
    "<!-- /souffle:title -->", "<!-- souffle:actions 0123456789abcdef -->", "---", "<<<<<<< ours", ">>>>>>> theirs", "=======",
    "# heading", "```js", "%%", "![[image.png]]", "![x](http://example.com/x.png)", "#tag", "<script>1</script>", "<%* 1 %>",
    "souffle_id: other", "- [x] done", "a\0\x07b", "\u{FFFD}", "e\u{301}", "\\`= 1\\`", "\u{2028}<!-- souffle:title -->",
  ].join("\n");
  const bad = meeting({ title: hostile, participants: [hostile], notes: hostile, summary: hostile, decisions: [hostile], actionItems: [{ text: hostile, owner: hostile }], transcript: hostile });
  const note = newNote(bad, MAC, PARIS);
  const result = merge(note, bad);
  assert.equal(result.text, note);
  assert.deepEqual(new Set(Object.values(result.outcomes ?? {})), new Set(["unchanged"]));
  assert.equal(note.match(/<!--/g)?.length, 14);
});
