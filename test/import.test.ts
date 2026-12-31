import assert from "node:assert/strict";
import { test } from "node:test";
import { PROBLEM_TEXT } from "../src/core/messages.ts";
import { SourceError, type Meeting, type SourceProblem } from "../src/core/ports.ts";
import { newNote } from "../src/core/render.ts";
import { createMac, parseState } from "../src/core/state.ts";
import { aMeeting, Device, failRead, PARIS } from "./device.ts";
import { MemoryVault } from "./memory-vault.ts";

const NOTE_A = "Meetings/2026-12-30 Meeting a.md";
const NOTE_B = "Meetings/2026-12-30 Meeting b.md";
const counts = (created: number, updated: number, unchanged: number) => `${created} new, ${updated} updated, ${unchanged} unchanged.`;
const finished = (created: number, updated: number, unchanged: number) => `Import finished. ${counts(created, updated, unchanged)}`;

function setUp(...ids: string[]) {
  const vault = new MemoryVault();
  const device = new Device(vault, ids.map((id) => aMeeting(id)));
  return { vault, device, source: device.source };
}

async function setUpFiled(...ids: string[]) {
  const all = setUp(...ids);
  await all.device.import();
  all.vault.writes.length = 0;
  return all;
}

test("each finished meeting gives one note, an ongoing one gives none", async () => {
  const { vault, device, source } = setUp("a", "b", "live", "resumed");
  source.change("live", { ongoing: true });
  source.beforeRead = (id) => { if (id === "resumed") source.change(id, { ongoing: true }); };
  assert.equal(await device.import(), finished(2, 0, 0));
  assert.deepEqual(vault.paths(), [NOTE_A, NOTE_B]);
  assert.equal(vault.text(NOTE_A), newNote(aMeeting("a"), device.state.mac ?? "", PARIS));
  assert.deepEqual(source.reads, ["a", "b", "resumed"]);
  assert.deepEqual(device.progressed, ["1 of 3", "2 of 3", "3 of 3", "hidden"]);
  assert.equal(source.closed, 1);
  assert.deepEqual(device.state.filed, ["a", "b"]);
});

test("with an unchanged source, no write function is called", async () => {
  const { vault, device } = await setUpFiled("a", "b");
  const before = vault.snapshot();
  device.timeZone = "Asia/Tokyo";
  assert.equal(await device.import(), finished(0, 0, 2));
  assert.deepEqual(vault.writes, []);
  assert.deepEqual(vault.snapshot(), before);
});

test("a change in Soufflé updates its note only, and a new time zone does not change the date", async () => {
  const { vault, device, source } = await setUpFiled("a", "b");
  source.change("a", { transcript: "Renamed" });
  device.timeZone = "Asia/Tokyo";
  assert.equal(await device.import(), finished(0, 1, 1));
  assert.deepEqual(vault.writes, [`process ${NOTE_A}`]);
  assert.match(vault.text(NOTE_A), /^Renamed$/m);
  assert.match(vault.text(NOTE_A), /^date: 2026-12-30T14:05:00$/m);
});

test("a kept section is reported at each import until the texts agree, and not when nothing changed", async () => {
  const { vault, device, source } = await setUpFiled("a");
  vault.put(NOTE_A, vault.text(NOTE_A).replace("Short summary", "My summary"));
  assert.equal(await device.import(), finished(0, 0, 1));
  source.change("a", { summary: "Other summary", transcript: "Renamed" });
  const kept = "1 note has sections you edited. They were kept, and Soufflé has a newer version.";
  assert.equal(await device.import(), `${finished(0, 1, 0)}\n${kept}`);
  assert.equal(await device.import(), `${finished(0, 0, 1)}\n${kept}`);
  assert.deepEqual(device.details, [`${NOTE_A}: You edited these sections, and Soufflé has a newer version: Summary.`]);
  assert.match(vault.text(NOTE_A), /My summary/);
  source.change("a", { summary: "My summary" });
  assert.equal(await device.import(), finished(0, 1, 0));
  assert.equal(await device.import(), finished(0, 0, 1));
});

test("a renamed or moved note is updated in place, and a new folder setting moves nothing", async () => {
  const { vault, device, source } = await setUpFiled("a", "b", "c");
  vault.move(NOTE_A, "Meetings/2026/My name.md");
  vault.move(NOTE_B, "Archive/b.md");
  device.storage = JSON.stringify({ ...device.state, folder: "New" });
  for (const id of ["a", "b", "c"]) source.change(id, { transcript: "Changed" });
  source.meetings.unshift(aMeeting("d"));
  assert.equal(await device.import(), finished(1, 3, 0));
  assert.deepEqual(vault.paths(), ["Archive/b.md", "Meetings/2026-12-30 Meeting c.md", "Meetings/2026/My name.md", "New/2026-12-30 Meeting d.md"]);
  for (const path of vault.paths().slice(0, 3)) assert.match(vault.text(path), /^Changed$/m);
});

test("the file follows the title, keeps its date, and its links are left to the vault", async () => {
  const { vault, device, source } = await setUpFiled("a", "b");
  source.change("a", { title: "Budget: 2027" });
  device.timeZone = "Asia/Tokyo";
  assert.equal(await device.import(), finished(0, 1, 1));
  const renamed = "Meetings/2026-12-30 Budget 2027.md";
  assert.deepEqual(vault.writes, [`rename ${NOTE_A} to ${renamed}`, `process ${renamed}`]);
  assert.deepEqual(vault.paths(), [renamed, NOTE_B]);
  assert.match(vault.text(renamed), /^# Budget: 2027$/m);
  assert.equal(await device.import(), finished(0, 0, 2));
  source.change("a", { title: "budget 2027" });
  assert.equal(await device.import(), finished(0, 1, 1));
  assert.deepEqual(vault.paths(), [NOTE_B, "Meetings/2026-12-30 budget 2027.md"]);
});

test("a file name or a heading that the person chose is never changed", async () => {
  const mine = "Meetings/My name.md";
  const { vault, device, source } = await setUpFiled("a", "b", "c");
  vault.move(NOTE_A, mine);
  vault.put(NOTE_B, vault.text(NOTE_B).replace("# Meeting b", "# My heading"));
  const noTitle = "Meetings/2026-12-30 Meeting c.md";
  vault.put(noTitle, vault.text(noTitle).replace(/<!-- souffle:title[\s\S]*?<!-- \/souffle:title -->\n/, ""));
  for (const id of ["a", "b", "c"]) source.change(id, { title: "New" });
  await device.import();
  assert.deepEqual(vault.paths(), [NOTE_B, noTitle, mine]);
  assert.match(vault.text(mine), /^# New$/m);
  assert.ok(!vault.writes.some((write) => write.startsWith("rename")));
});

test("a new title that is taken gets a number, and a numbered name follows too", async () => {
  const { vault, device, source } = await setUpFiled("a", "b");
  source.change("a", { title: "Meeting B" });
  await device.import();
  const second = "Meetings/2026-12-30 Meeting B (2).md";
  assert.deepEqual(vault.paths(), [second, NOTE_B].sort());
  source.change("a", { title: "Alone" });
  await device.import();
  assert.deepEqual(vault.paths(), ["Meetings/2026-12-30 Alone.md", NOTE_B]);
});

test("a file that cannot be renamed is reported, and its text is still updated", async () => {
  const { vault, device, source } = await setUpFiled("a");
  source.change("a", { title: "New" });
  vault.before = (operation) => { if (operation === "rename") throw new Error("EACCES"); };
  assert.equal(await device.import(), `${finished(0, 1, 0)}\n1 note needs your attention.`);
  assert.deepEqual(device.details, [`${NOTE_A}: could not rename this note after its new title.`]);
  assert.match(vault.text(NOTE_A), /^# New$/m);
});

test("a rename that fails again at each try is reported once", async () => {
  const { vault, device, source } = await setUpFiled("a");
  source.change("a", { title: "New" });
  vault.before = (operation) => {
    if (operation === "rename") throw new Error("EACCES");
    if (operation === "process") vault.editors.set(NOTE_A, ["typing"]);
  };
  device.onWait = () => vault.editors.clear();
  await device.import();
  assert.equal(device.details.filter((detail) => detail.includes("could not rename")).length, 1);
});

test("a note that is renamed when the person selects Stop still gets its heading", async () => {
  const { vault, device, source } = await setUpFiled("a", "b");
  for (const id of ["a", "b"]) source.change(id, { title: `New ${id}` });
  vault.before = (operation) => { if (operation === "rename") device.stop(); };
  assert.match(await device.import(), /^Import stopped\. 0 new, 1 updated/);
  assert.deepEqual(vault.paths(), [NOTE_B, "Meetings/2026-12-30 New a.md"]);
  assert.match(vault.text("Meetings/2026-12-30 New a.md"), /^# New a$/m);
});

test("a file whose links could not be updated has its new name all the same", async () => {
  const { vault, device, source } = await setUpFiled("a");
  source.change("a", { title: "New" });
  const rename = vault.rename.bind(vault);
  vault.rename = async (from, to) => {
    await rename(from, to);
    throw new Error("a link could not be updated");
  };
  assert.equal(await device.import(), finished(0, 1, 0));
  assert.match(vault.text("Meetings/2026-12-30 New.md"), /^# New$/m);
});

test("a note with unsaved text is not renamed", async () => {
  const { vault, device, source } = await setUpFiled("a");
  source.change("a", { title: "New" });
  vault.editors.set(NOTE_A, ["typing"]);
  assert.equal(await device.import(), `${finished(0, 0, 0)}\n1 note needs your attention.`);
  assert.deepEqual(vault.writes, []);
  vault.editors.clear();
  await device.import();
  assert.deepEqual(vault.paths(), ["Meetings/2026-12-30 New.md"]);
});

test("participants and notes added later in Soufflé arrive in the note", async () => {
  const vault = new MemoryVault();
  const device = new Device(vault, [aMeeting("a", { participants: [], notes: "" })]);
  await device.import();
  device.source.change("a", { participants: ["Alice", "Zoé"], notes: "Call back" });
  assert.equal(await device.import(), finished(0, 1, 0));
  assert.match(vault.text(NOTE_A), /^participants:\n {2}- "Alice"\n {2}- "Zoé"\n---$/m);
  assert.match(vault.text(NOTE_A), /## Notes\n\nCall back\n/);
});

test("a deleted note comes back only when the person asks", async () => {
  const { vault, device } = await setUpFiled("a", "b");
  vault.delete(NOTE_A);
  const leftOut = "1 meeting left out: its note is no longer in the vault. See the plugin settings to bring it back.";
  assert.equal(await device.import(), `${finished(0, 0, 1)}\n${leftOut}`);
  assert.deepEqual(vault.paths(), [NOTE_B]);
  device.shown = [];
  device.importer.forgetDeletions();
  assert.deepEqual(device.shown, ["The next import will bring back deleted notes."]);
  assert.equal(await device.import(), finished(1, 0, 1));
  assert.deepEqual(vault.paths(), [NOTE_A, NOTE_B]);
});

test("a note without its id is an ordinary note, and no second one is made", async () => {
  const { vault, device, source } = await setUpFiled("a");
  vault.put(NOTE_A, vault.text(NOTE_A).replace(/souffle_id.*\n/, ""));
  source.change("a", { transcript: "Renamed" });
  assert.match(await device.import(), /1 meeting left out/);
  assert.deepEqual(vault.writes, []);
});

test("two notes with one id in the folder: neither is written, both are named", async () => {
  const { vault, device, source } = await setUpFiled("a");
  vault.put("Meetings/copy.md", vault.text(NOTE_A));
  source.change("a", { transcript: "Renamed" });
  assert.equal(await device.import(), `${finished(0, 0, 0)}\n2 notes need your attention.`);
  const reason = "Several notes have the same meeting id. Remove souffle_id from the copies.";
  assert.deepEqual(device.details, [`${NOTE_A}: ${reason}`, `Meetings/copy.md: ${reason}`]);
  assert.deepEqual(vault.writes, []);
});

test("a copy outside the folder is ignored", async () => {
  const { vault, device, source } = await setUpFiled("a");
  vault.put("Projects/copy.md", vault.text(NOTE_A));
  source.change("a", { transcript: "Renamed" });
  assert.equal(await device.import(), finished(0, 1, 0));
  assert.deepEqual(vault.writes, [`process ${NOTE_A}`]);
});

test("a file with the name of the note is not touched, and the note gets a number", async () => {
  const { vault, device, source } = setUp("a");
  vault.put("Meetings/2026-12-30 MEETING A.md", "mine");
  vault.put("Meetings/2026-12-30 Meeting a (2).md", "mine too");
  source.meetings.push(aMeeting("b", { title: "Meeting A" }));
  assert.equal(await device.import(), finished(2, 0, 0));
  assert.equal(vault.text("Meetings/2026-12-30 MEETING A.md"), "mine");
  assert.equal(vault.text("Meetings/2026-12-30 Meeting a (2).md"), "mine too");
  assert.match(vault.text("Meetings/2026-12-30 Meeting a (3).md"), /souffle_id: a\n/);
  assert.match(vault.text("Meetings/2026-12-30 Meeting A (4).md"), /souffle_id: b\n/);
});

test("a file that appears just before the creation is not touched", async () => {
  const { vault, device } = setUp("a");
  vault.before = (operation, path) => { if (operation === "create" && path === NOTE_A) vault.put(NOTE_A, "synced"); };
  assert.equal(await device.import(), finished(1, 0, 0));
  assert.equal(vault.text(NOTE_A), "synced");
  assert.match(vault.text("Meetings/2026-12-30 Meeting a (2).md"), /souffle_id: a\n/);
});

test("when 99 notes have the name, the meeting is reported and the others go on", async () => {
  const { vault, device } = setUp("a", "b");
  vault.put(NOTE_A, "x");
  for (let n = 2; n <= 99; n++) vault.put(`Meetings/2026-12-30 Meeting a (${n}).md`, "x");
  assert.equal(await device.import(), `${finished(1, 0, 0)}\n1 meeting could not be imported.`);
  assert.deepEqual(device.details, ["Meeting a: There are already 99 notes with this name."]);
});

test("the folder is used with the case it has in the vault", async () => {
  const { vault, device } = setUp("a");
  vault.put("Work/MEETINGS/x.md", "x");
  device.answer = "work/meetings/New";
  await device.import();
  assert.deepEqual(vault.paths(), ["Work/MEETINGS/New/2026-12-30 Meeting a.md", "Work/MEETINGS/x.md"]);
  assert.equal(await device.import(), finished(0, 0, 1));
});

test("a change between read and process is kept", async () => {
  const { vault, device, source } = await setUpFiled("a");
  source.change("a", { transcript: "Renamed", summary: "Other summary" });
  vault.before = (operation) => {
    if (operation === "process") vault.put(NOTE_A, `${vault.text(NOTE_A).replace("Short summary", "Typed")}Added\n`);
  };
  assert.match(await device.import(), /0 new, 1 updated[\s\S]*1 note has sections you edited/);
  const text = vault.text(NOTE_A);
  assert.match(text, /^Renamed$/m);
  assert.match(text, /^Typed$/m);
  assert.ok(text.endsWith("Added\n"));
});

test("a note that changes into something else between read and process is not written", async () => {
  const { vault, device, source } = await setUpFiled("a");
  source.change("a", { transcript: "Renamed" });
  const cases: [string, string][] = [
    [vault.text(NOTE_A).replace("souffle_id: a", "souffle_id: z"), "This note was being edited. Run the import again."],
    [`${vault.text(NOTE_A)}<<<<<<< HEAD\n`, "This note has an unresolved sync conflict."],
  ];
  const original = vault.text(NOTE_A);
  for (const [text, reason] of cases) {
    vault.put(NOTE_A, original);
    vault.before = (operation) => { if (operation === "process") vault.put(NOTE_A, text); };
    assert.equal(await device.import(), `${finished(0, 0, 0)}\n1 note needs your attention.`);
    assert.deepEqual(device.details, [`${NOTE_A}: ${reason}`]);
    assert.equal(vault.text(NOTE_A), text);
  }
  assert.deepEqual(vault.writes, []);
});

test("a note with unsaved text is not written, and is reported after three more tries", async () => {
  const { vault, device, source } = await setUpFiled("a");
  source.change("a", { transcript: "Renamed" });
  vault.editors.set(NOTE_A, [vault.text(NOTE_A), `${vault.text(NOTE_A)}typing`]);
  assert.equal(await device.import(), `${finished(0, 0, 0)}\n1 note needs your attention.`);
  assert.deepEqual(device.details, [`${NOTE_A}: This note was being edited. Run the import again.`]);
  assert.equal(device.waits, 3);
  assert.deepEqual(vault.writes, []);
});

test("a note saved by its editor in the meantime is updated with the typed text", async () => {
  const { vault, device, source } = await setUpFiled("a");
  source.change("a", { transcript: "Renamed" });
  const typed = `${vault.text(NOTE_A)}typed\n`;
  vault.editors.set(NOTE_A, [typed.replaceAll("\n", "\r\n")]);
  device.onWait = () => { if (device.waits === 2) vault.put(NOTE_A, typed); };
  assert.equal(await device.import(), finished(0, 1, 0));
  assert.match(vault.text(NOTE_A), /^Renamed$[\s\S]*typed\n$/m);
});

test("unsaved text in a note that needs no change is no problem", async () => {
  const { vault, device } = await setUpFiled("a");
  vault.editors.set(NOTE_A, ["typing"]);
  assert.equal(await device.import(), finished(0, 0, 1));
});

test("a meeting deleted in Soufflé, or a section emptied there, changes nothing", async () => {
  const { vault, device, source } = await setUpFiled("a", "b");
  source.meetings = source.meetings.filter(({ id }) => id === "b");
  source.change("b", { summary: "", decisions: [], actionItems: [], transcript: "" });
  assert.equal(await device.import(), finished(0, 0, 1));
  assert.deepEqual(vault.writes, []);
  source.meetings.push(aMeeting("a"));
  source.beforeRead = (id) => { if (id === "a") source.meetings = source.meetings.filter((meeting) => meeting.id !== "a"); };
  assert.equal(await device.import(), finished(0, 0, 1));
});

test("notes with a conflict, damaged markers, several ids or damaged text are reported and not written", async () => {
  const { vault, device, source } = await setUpFiled("a");
  source.change("a", { summary: "Other" });
  const good = vault.text(NOTE_A);
  const cases: [string, string][] = [
    [`${good}>>>>>>> theirs\n`, "This note has an unresolved sync conflict."],
    [good.replace("<!-- /souffle:summary -->", ""), 'Section "Summary": its marker lines are damaged.'],
    [good.replace("souffle_id: a", "souffle_id: a\nsouffle_id: b"), "This note has more than one meeting id."],
    [`${good}\u{FFFD}`, "This note is not valid UTF-8 text."],
  ];
  for (const [text, reason] of cases) {
    vault.put(NOTE_A, text);
    assert.match(await device.import(), /\n1 note needs your attention\.$/, reason);
    assert.deepEqual(device.details, [`${NOTE_A}: ${reason}`]);
    assert.deepEqual(vault.writes, []);
  }
});

test("one bad meeting does not stop the others", async () => {
  const { vault, device, source } = setUp("a", "bad id", "c", "d");
  source.beforeRead = failRead("c");
  assert.equal(await device.import(), `${finished(2, 0, 0)}\n2 meetings could not be imported.`);
  assert.deepEqual(device.details, ["Meeting bad id: Soufflé could not read this meeting.", "Meeting c: Soufflé could not read this meeting."]);
  assert.deepEqual(vault.paths(), [NOTE_A, "Meetings/2026-12-30 Meeting d.md"]);
  assert.deepEqual(source.reads, ["a", "c", "d"]);
});

test("one note that cannot be updated does not stop the others", async () => {
  const { vault, device, source } = await setUpFiled("a", "b");
  for (const id of ["a", "b"]) source.change(id, { transcript: "Renamed" });
  vault.before = (operation, path) => { if (operation === "process" && path === NOTE_A) throw new Error("EACCES"); };
  assert.equal(await device.import(), `${finished(0, 1, 0)}\n1 meeting could not be imported.`);
  assert.deepEqual(device.details, [`${NOTE_A}: could not update this note.`]);
  assert.deepEqual(vault.paths(), [NOTE_A, NOTE_B]);
});

test("a note or folder that cannot be created stops the import", async () => {
  const text = 'Could not write in the folder "Meetings". Check its permissions and the free space. The import stopped.';
  const { vault, device } = setUp("a", "b", "c");
  vault.before = (operation) => { if (operation === "createFolder") throw new Error("EACCES"); };
  assert.equal(await device.import(), text);
  vault.before = (operation, path) => { if (operation === "create" && path === NOTE_B) throw new Error("ENOSPC"); };
  assert.equal(await device.import(), `${text}\nImport stopped. ${counts(1, 0, 0)}`);
  assert.deepEqual(vault.paths(), [NOTE_A]);
  vault.before = () => undefined;
  assert.equal(await device.import(), finished(2, 0, 1));
});

test("a full disk that leaves empty files does not fill the folder with them", async () => {
  const { vault, device } = setUp("a");
  vault.before = (operation, path) => {
    if (operation !== "create") return;
    vault.put(path, "");
    throw new Error("ENOSPC");
  };
  assert.match(await device.import(), /^Could not write in the folder/);
  assert.equal(vault.paths().length, 2);
});

test("a cut note left by a failed creation is named, and there is no second try", async () => {
  for (const kept of [10, 30, 120]) {
    const { vault, device } = setUp("a");
    const create = vault.create.bind(vault);
    vault.create = async (path, text) => {
      await create(path, text.slice(0, kept));
      throw new Error("ENOSPC");
    };
    const text = `The note "${NOTE_A}" may be incomplete. Check it and the free space. If it is cut, delete it. Then import again. The import stopped.`;
    assert.equal(await device.import(), text);
    assert.deepEqual(vault.paths(), [NOTE_A], String(kept));
    vault.create = create;
    vault.delete(NOTE_A);
    assert.equal(await device.import(), finished(1, 0, 0));
  }
});

test("while a note cannot be read, nothing is created or called deleted, and the others are updated", async () => {
  const { vault, device, source } = await setUpFiled("a", "b");
  vault.put("Private/diary.md", "x");
  source.meetings.push(aMeeting("c"));
  source.change("b", { transcript: "Renamed" });
  const waits = "note could not be read. No new note was created: new meetings wait until it can be read.";
  vault.before = (operation, path) => { if (operation === "read" && path === NOTE_A) throw new Error("EACCES"); };
  assert.equal(await device.import(), `${finished(0, 1, 0)}\n1 ${waits}`);
  assert.deepEqual(device.details, [`${NOTE_A}: could not read this note.`]);
  device.importer.forgetDeletions();
  assert.equal(await device.import(), `${finished(0, 0, 1)}\n1 ${waits}`);
  assert.deepEqual(vault.paths(), [NOTE_A, NOTE_B, "Private/diary.md"]);
  vault.before = () => undefined;
  assert.equal(await device.import(), finished(1, 0, 2));
  assert.equal(vault.paths().length, 4);
});

test("a note that is gone between the list and the read does not block new notes", async () => {
  const { vault, device } = setUp("a");
  vault.put("Private/diary.md", "x");
  vault.before = (operation, path) => { if (operation === "read" && path === "Private/diary.md") vault.delete(path); };
  assert.equal(await device.import(), finished(1, 0, 0));
});

test("a note taken over by a merge, then deleted, does not come back", async () => {
  const { vault, device } = setUp("a");
  vault.put(NOTE_A, newNote(aMeeting("a"), "ffffffff", PARIS));
  assert.equal(await device.import(), finished(0, 0, 1));
  vault.delete(NOTE_A);
  assert.match(await device.import(), /1 meeting left out/);
  assert.deepEqual(vault.paths(), []);
});

test("the state is saved after each creation, so a crash forgets no deletion", async () => {
  const { vault, device } = setUp("a", "b", "c");
  const saved: string[][] = [];
  vault.before = (operation) => { if (operation === "create") saved.push(device.state.filed); };
  await device.import();
  assert.deepEqual(saved, [[], ["a"], ["a", "b"]]);
});

test("each problem of the source shows its text and writes nothing", async () => {
  for (const [problem, text] of Object.entries(PROBLEM_TEXT) as [SourceProblem, string][]) {
    const { vault, device, source } = setUp("a");
    source.listProblem = problem;
    assert.equal(await device.import(), text);
    assert.deepEqual(vault.writes, [], problem);
    assert.equal(source.closed, 1, problem);
  }
});

test("without a Mac or without Soufflé, the folder is not even asked", async () => {
  const { device } = setUp("a");
  device.env.openSource = () => { throw new SourceError("notInstalled"); };
  assert.equal(await device.import(), PROBLEM_TEXT.notInstalled);
  device.env.isMac = false;
  assert.equal(await device.import(), PROBLEM_TEXT.notMac);
  assert.deepEqual(device.suggestions, []);
});

test("no finished meeting", async () => {
  const { vault, device, source } = setUp("a");
  source.change("a", { ongoing: true });
  assert.equal(await device.import(), "No finished meeting to import.");
  source.meetings = [];
  assert.equal(await device.import(), "No finished meeting to import.");
  assert.deepEqual(vault.writes, []);
});

test("an incomplete list is reported", async () => {
  const { device, source } = setUp("a");
  source.complete = false;
  assert.equal(await device.import(), `${finished(1, 0, 0)}\nSome meetings could not be listed because too many start at the same time.`);
});

test("a source that fails on the way leaves whole notes, and the next import finishes", async () => {
  for (const problem of ["noAnswer", "badAnswer"] as const) {
    const { vault, device, source } = setUp("a", "b", "c");
    source.beforeRead = (id) => { if (id === "b") throw new SourceError(problem); };
    assert.equal(await device.import(), `${PROBLEM_TEXT[problem]}\nImport stopped. ${counts(1, 0, 0)}`);
    assert.deepEqual(vault.paths(), [NOTE_A]);
    source.beforeRead = () => undefined;
    assert.equal(await device.import(), finished(2, 0, 1));
  }
});

test("an unexpected error shows a plain text and logs only its name", async () => {
  const { device, source } = setUp("a");
  source.beforeRead = () => { throw new TypeError("secret title"); };
  assert.equal(await device.import(), "Something went wrong. The import stopped. Run it again to continue.");
  assert.deepEqual(device.logged, ["import TypeError"]);
});

test("the folder is asked before the first write, and cancel writes and stores nothing", async () => {
  const { vault, device, source } = setUp("a");
  device.answer = null;
  assert.equal(await device.import(), "");
  assert.deepEqual([vault.writes, device.storage, source.reads], [[], null, []]);
  device.answer = "Work/Notes";
  assert.equal(await device.import(), finished(1, 0, 0));
  assert.deepEqual(device.suggestions, ["Meetings", "Meetings"]);
  assert.deepEqual(vault.paths(), ["Work/Notes/2026-12-30 Meeting a.md"]);
  await device.import();
  assert.equal(device.suggestions.length, 2);
});

test("the proposed folder is the first free name", async () => {
  const { vault, device } = setUp("a");
  vault.put("meetings/x.md", "x");
  vault.put("Meetings 2", "a file");
  device.answer = null;
  await device.import();
  assert.deepEqual(device.suggestions, ["Meetings 3"]);
});

test("a state that cannot be saved stops the import on the folder choice, and only then", async () => {
  const text = "The plugin could not save its state on this Mac.";
  const { vault, device, source } = setUp("a");
  device.full = true;
  assert.equal(await device.import(), text);
  assert.deepEqual(vault.writes, []);
  device.full = false;
  await device.import();
  source.meetings.push(aMeeting("b"));
  device.full = true;
  assert.equal(await device.import(), `${finished(1, 0, 1)}\n${text}`);
  device.shown = [];
  device.importer.forgetDeletions();
  assert.deepEqual(device.shown, [text]);
});

test("a second import cannot start while one runs, dialog included", async () => {
  const { vault, device, source } = setUp("a");
  let choose: (folder: string) => void = () => undefined;
  device.answer = () => new Promise((resolve) => { choose = resolve; });
  const first = device.importer.start();
  while (device.suggestions.length === 0) await Promise.resolve();
  await device.importer.start();
  device.importer.forgetDeletions();
  assert.deepEqual(device.shown, ["An import is already running.", "An import is running. Try again when it ends."]);
  source.beforeRead = () => void device.importer.start();
  choose("Meetings");
  await first;
  assert.deepEqual(device.shown.slice(2), ["An import is already running.", finished(1, 0, 0)]);
  assert.deepEqual(vault.paths(), [NOTE_A]);
  assert.equal(await device.import(), `An import is already running.\n---\n${finished(0, 0, 1)}`);
});

test("a folder changed during an import applies to the next one", async () => {
  const { vault, device, source } = setUp("a", "b");
  source.beforeRead = (id) => { if (id === "b") device.storage = JSON.stringify({ ...device.state, folder: "Later" }); };
  await device.import();
  assert.deepEqual(vault.paths(), [NOTE_A, NOTE_B]);
  assert.equal(device.state.folder, "Later");
  assert.deepEqual(device.state.filed, ["a", "b"]);
});

/** Interrupts an import at every possible place, then checks what is in the vault and that the next import ends the work. */
async function interruptEverywhere(interrupt: (device: Device) => void, check: (shown: string) => void, finishesRename: boolean): Promise<void> {
  const meetings = (["a", "b", "c", "d"] as const).map((id) => aMeeting(id));
  const changed = (meeting: Meeting): Meeting => ({ ...meeting, title: `New ${meeting.title}` });
  let interruptions = 0;
  for (let place = 0; ; place++) {
    const vault = new MemoryVault();
    const device = new Device(vault, meetings.slice(0, 2));
    await device.import();
    device.source.meetings = meetings.map(changed);
    device.storage = JSON.stringify({ ...device.state, folder: "New/Deep" });
    const old = vault.snapshot();
    vault.writes.length = 0;
    let passed = 0;
    let writesAtInterrupt = -1;
    const tick = () => {
      if (passed++ !== place) return;
      writesAtInterrupt = vault.writes.length;
      interrupt(device);
    };
    vault.before = tick;
    device.source.beforeRead = tick;
    device.onProgress = tick;
    device.onSave = tick;
    const shown = await device.import();
    if (writesAtInterrupt === -1) break;
    interruptions++;
    check(shown);
    const later = vault.writes.slice(writesAtInterrupt);
    const finishesNote = finishesRename && later.length === 1 && vault.writes[writesAtInterrupt - 1]?.startsWith("rename") && later[0]?.startsWith("process");
    assert.ok(later.length === 0 || finishesNote, `place ${place}: a write started after the interruption`);
    const mac = device.state.mac ?? "";
    const whole = new Set([...Object.values(old), ...meetings.map((meeting) => newNote(changed(meeting), mac, PARIS))]);
    for (const [path, text] of Object.entries(vault.snapshot())) assert.ok(whole.has(text), `place ${place}: ${path} is not whole`);

    vault.before = device.source.beforeRead = device.onProgress = device.onSave = () => undefined;
    const next = new Device(vault, []);
    next.source.meetings = device.source.meetings;
    next.storage = device.storage;
    assert.match(await next.import(), /^Import finished\. \d new, \d updated, \d unchanged\.$/, `place ${place}`);
    assert.deepEqual(new Set(Object.values(vault.snapshot())), new Set(meetings.map((meeting) => newNote(changed(meeting), mac, PARIS))), `place ${place}`);
    assert.equal(vault.paths().length, 4);
  }
  assert.ok(interruptions > 15, String(interruptions));
}

test("stop at any point leaves whole notes, and the next import finishes the work", async () => {
  const seen = new Set<string>();
  await interruptEverywhere((device) => device.stop(), (shown) => {
    assert.match(shown, /^Import (stopped\. \d new, \d updated, \d unchanged\.\nRun it again to continue\.|finished\. .*)$/);
    seen.add(shown);
  }, true);
  assert.ok([...seen].some((shown) => shown.startsWith("Import stopped.")));
});

test("unload at any point leaves whole notes, shows nothing more, and nothing starts afterwards", async () => {
  await interruptEverywhere((device) => device.importer.unload(), (shown) => assert.equal(shown, ""), false);
  const { vault, device } = setUp("a");
  device.importer.unload();
  assert.equal(await device.import(), "");
  assert.deepEqual(vault.writes, []);
});

test("unload tells the source at once", async () => {
  const { device, source } = setUp("a");
  let aborted = false;
  device.env.openSource = (signal) => {
    signal.addEventListener("abort", () => { aborted = true; });
    return source;
  };
  source.beforeRead = () => {
    device.importer.unload();
    assert.ok(aborted);
  };
  await device.import();
  assert.ok(aborted);
  assert.equal(device.progressed.at(-1), "hidden");
});

test("words agree in number", async () => {
  const { vault, device, source } = await setUpFiled("a", "b", "c", "d");
  for (const id of ["a", "b"]) vault.delete(`Meetings/2026-12-30 Meeting ${id}.md`);
  for (const id of ["c", "d"]) {
    const path = `Meetings/2026-12-30 Meeting ${id}.md`;
    vault.put(path, vault.text(path).replace("Short summary", "Mine").replace("<!-- /souffle:title -->", ""));
    source.change(id, { summary: "Other" });
  }
  source.meetings.push(aMeeting("e"), aMeeting("f"));
  for (const id of ["e", "f"]) vault.put(`Other/${id}.md`, newNote(aMeeting(id), "ffffffff", PARIS));
  assert.equal(await device.import(), [
    finished(0, 0, 2),
    "2 notes have sections you edited. They were kept, and Soufflé has a newer version.",
    "2 meetings left out: their notes are no longer in the vault. See the plugin settings to bring them back.",
    "2 meetings left alone: another folder of this vault already has them.",
    "2 notes need your attention.",
  ].join("\n"));
});

test("a stored state with the wrong shape is treated as absent", () => {
  const good = { folder: "Meetings", mac: "4f1c2a9e", filed: ["a"], taken: ["aaaaaaaa"] };
  assert.deepEqual(parseState(good), good);
  const absent = { folder: null, mac: null, filed: [], taken: [] };
  for (const value of [null, undefined, 3, "x", [], {}]) assert.deepEqual(parseState(value), absent);
  assert.deepEqual(parseState({ ...good, folder: ".hidden" }), { ...good, folder: null });
  assert.deepEqual(parseState({ ...good, mac: "XYZ" }), { ...good, folder: null, mac: null });
  assert.deepEqual(parseState({ ...good, taken: ["a b", 3, "ok"] }), { ...good, taken: ["ok"] });
  assert.deepEqual(parseState({ ...good, filed: "a" }), { ...good, filed: [] });
});

test("the id of a computer is never a number for YAML", () => {
  const values = ["12345678", "1234e567", "00012345", "4f1c2a9e"];
  assert.equal(createMac(() => values.shift() ?? ""), "4f1c2a9e");
  for (let n = 0; n < 500; n++) assert.match(createMac(), /^(?=.*[abcdf])[0-9a-f]{8}$/);
});
