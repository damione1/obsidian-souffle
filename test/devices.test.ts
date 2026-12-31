import assert from "node:assert/strict";
import { test } from "node:test";
import { newNote } from "../src/core/render.ts";
import { aMeeting, Device, PARIS } from "./device.ts";
import { MemoryVault } from "./memory-vault.ts";

const text = (created: number, updated: number, unchanged: number) => `Import finished. ${created} new, ${updated} updated, ${unchanged} unchanged.`;

/** Two Macs with one vault. */
function twoMacs(idsA: string[], idsB: string[], folderB = "Meetings 2") {
  const vault = new MemoryVault();
  const a = new Device(vault, idsA.map((id) => aMeeting(id)), "Meetings");
  const b = new Device(vault, idsB.map((id) => aMeeting(id)), folderB);
  return { vault, a, b };
}

test("different meetings and folders: each Mac leaves the notes of the other alone and does not count them", async () => {
  const { vault, a, b } = twoMacs(["a1", "a2"], ["b1"]);
  await a.import();
  const before = vault.snapshot();
  assert.equal(await b.import(), text(1, 0, 0));
  assert.deepEqual(b.suggestions, ["Meetings 2"]);
  assert.notEqual(a.state.mac, b.state.mac);
  b.source.change("b1", { transcript: "Renamed" });
  assert.equal(await b.import(), text(0, 1, 0));
  for (const [path, content] of Object.entries(before)) assert.equal(vault.text(path), content);
  assert.equal(await a.import(), text(0, 0, 2));
});

test("a damaged note of the other Mac is not reported here", async () => {
  const { vault, a, b } = twoMacs(["a1"], ["b1"]);
  await a.import();
  vault.put("Meetings/2026-12-30 Meeting a1.md", `${vault.text("Meetings/2026-12-30 Meeting a1.md")}<<<<<<< HEAD\n`);
  assert.equal(await b.import(), text(1, 0, 0));
  assert.deepEqual(b.details, []);
});

test("same folder, two ids, one file name: two files", async () => {
  const { vault, a, b } = twoMacs(["a1"], ["b1"], "Meetings");
  for (const device of [a, b]) device.source.meetings = device.source.meetings.map((meeting) => ({ ...meeting, title: "Weekly" }));
  await a.import();
  assert.equal(await b.import(), text(1, 0, 0));
  assert.match(vault.text("Meetings/2026-12-30 Weekly.md"), /souffle_id: a1/);
  assert.match(vault.text("Meetings/2026-12-30 Weekly (2).md"), /souffle_id: b1/);
  assert.equal(await a.import(), text(0, 0, 1));
});

test("copied database, other folder: a note filed by one is neither changed nor doubled by the other", async () => {
  const { vault, a, b } = twoMacs(["x"], ["x"]);
  await a.import();
  const before = vault.snapshot();
  b.source.change("x", { transcript: "Renamed" });
  assert.equal(await b.import(), `${text(0, 0, 0)}\n1 meeting left alone: another folder of this vault already has it.`);
  assert.deepEqual(vault.snapshot(), before);
  assert.deepEqual(b.source.reads, []);
});

test("copied database, both filed before they synced: each updates its own note", async () => {
  const { vault, a, b } = twoMacs(["x"], ["x"]);
  await a.import();
  const other = new MemoryVault();
  const bAlone = new Device(other, b.source.meetings, "Meetings 2");
  await bAlone.import();
  for (const [path, content] of Object.entries(other.snapshot())) vault.put(path, content);
  b.storage = bAlone.storage;
  b.source.change("x", { transcript: "From B" });
  assert.equal(await b.import(), text(0, 1, 0));
  a.source.change("x", { transcript: "From A" });
  assert.equal(await a.import(), text(0, 1, 0));
  assert.match(vault.text("Meetings/2026-12-30 Meeting x.md"), /^From A$/m);
  assert.match(vault.text("Meetings 2/2026-12-30 Meeting x.md"), /^From B$/m);
  assert.equal(vault.paths().length, 2);
});

test("a new Mac that takes the folder of the old one goes on with its notes", async () => {
  const { vault, a, b } = twoMacs(["x"], ["x"], "Meetings");
  await a.import();
  b.source.change("x", { transcript: "Renamed" });
  assert.equal(await b.import(), text(0, 1, 0));
  assert.deepEqual(vault.paths(), ["Meetings/2026-12-30 Meeting x.md"]);
});

test("state lost, same folder: no duplicate, notes updated even when moved, deleted notes back once", async () => {
  const { vault, a } = twoMacs(["kept", "moved", "deleted"], []);
  await a.import();
  vault.move("Meetings/2026-12-30 Meeting moved.md", "Archive/moved.md");
  vault.delete("Meetings/2026-12-30 Meeting deleted.md");
  a.storage = null;
  a.source.change("kept", { transcript: "Renamed" });
  a.source.change("moved", { transcript: "Renamed" });
  assert.equal(await a.import(), text(1, 2, 0));
  assert.deepEqual(a.suggestions, ["Meetings", "Meetings 2"]);
  assert.deepEqual(vault.paths(), ["Archive/moved.md", "Meetings/2026-12-30 Meeting deleted.md", "Meetings/2026-12-30 Meeting kept.md"]);
  assert.match(vault.text("Archive/moved.md"), /^Renamed$/m);
});

test("notes taken over from an old Mac or a lost state stay updated after a move or a new folder setting", async () => {
  for (const lost of [false, true]) {
    const { vault, a, b } = twoMacs(["x", "y"], ["x", "y"], "Meetings");
    await a.import();
    if (lost) a.storage = null;
    const device = lost ? a : b;
    assert.equal(await device.import(), text(0, 0, 2));
    vault.move("Meetings/2026-12-30 Meeting x.md", "Archive/x.md");
    device.source.change("x", { transcript: "Moved" });
    assert.equal(await device.import(), text(0, 1, 1));
    device.storage = JSON.stringify({ ...device.state, folder: "Work" });
    device.source.change("x", { transcript: "Again" });
    device.source.change("y", { transcript: "Again" });
    assert.equal(await device.import(), text(0, 2, 0));
    assert.deepEqual(vault.paths(), ["Archive/x.md", "Meetings/2026-12-30 Meeting y.md"]);
    assert.match(vault.text("Archive/x.md"), /^Again$/m);
  }
});

test("copied database, other folders: neither Mac ever takes over the notes of the other", async () => {
  const { vault, a, b } = twoMacs(["x", "y"], ["x", "y"]);
  a.source.meetings = a.source.meetings.slice(0, 1);
  await a.import();
  assert.equal(await b.import(), `${text(1, 0, 0)}\n1 meeting left alone: another folder of this vault already has it.`);
  a.source.meetings.push(aMeeting("y"));
  for (const device of [a, b]) for (const id of ["x", "y"]) device.source.change(id, { transcript: "Renamed" });
  for (const device of [a, b]) {
    assert.equal(await device.import(), `${text(0, 1, 0)}\n1 meeting left alone: another folder of this vault already has it.`);
    assert.deepEqual(device.state.taken, []);
  }
  assert.equal(vault.paths().length, 2);
});

test("after a takeover and a new folder setting, a Mac still updates its own note, not the one of the other Mac", async () => {
  const { vault, a, b } = twoMacs(["p", "r"], ["p", "r"]);
  await a.import();
  vault.put("Meetings 2/2026-12-30 Meeting p.md", newNote(aMeeting("p"), "bbbbbbbb", PARIS));
  b.storage = JSON.stringify({ folder: "Meetings 2", mac: "bbbbbbbb", filed: ["p"], taken: [] });
  vault.move("Meetings/2026-12-30 Meeting r.md", "Meetings 2/r.md");
  assert.equal(await b.import(), text(0, 0, 2));
  assert.deepEqual(b.state.taken, [a.state.mac]);
  const before = vault.text("Meetings/2026-12-30 Meeting p.md");
  b.storage = JSON.stringify({ ...b.state, folder: "Work" });
  b.source.change("p", { transcript: "Renamed" });
  assert.equal(await b.import(), text(0, 1, 1));
  assert.deepEqual(b.details, []);
  assert.match(vault.text("Meetings 2/2026-12-30 Meeting p.md"), /^Renamed$/m);
  assert.equal(vault.text("Meetings/2026-12-30 Meeting p.md"), before);
});

test("nothing is taken over from a note with several ids or computers, or from several notes of one meeting", async () => {
  const theirs = (id: string) => newNote(aMeeting(id), "bbbbbbbb", PARIS);
  const mixes: [string, Record<string, string>][] = [
    ["two ids", { "Meetings/x.md": theirs("x").replace("souffle_id: x", "souffle_id: x\nsouffle_id: z") }],
    ["two computers", { "Meetings/x.md": theirs("x").replace("souffle_mac: bbbbbbbb", "souffle_mac: bbbbbbbb\nsouffle_mac: cccccccc") }],
    ["two notes", { "Meetings/x.md": theirs("x"), "Meetings/x copy.md": theirs("x") }],
  ];
  for (const [name, notes] of mixes) {
    const { vault, a } = twoMacs(["x", "y"], []);
    for (const [path, content] of Object.entries(notes)) vault.put(path, content);
    vault.put("Meetings 2/y.md", theirs("y"));
    a.source.change("y", { transcript: "Renamed" });
    assert.match(await a.import(), /1 meeting left alone/, name);
    assert.deepEqual(a.state.taken, [], name);
    assert.equal(vault.text("Meetings 2/y.md"), theirs("y"), name);
  }
});

test("a note of this Mac that is not synced yet does not get a second one", async () => {
  const { vault, a } = twoMacs(["x"], []);
  await a.import();
  const content = vault.text("Meetings/2026-12-30 Meeting x.md");
  vault.delete("Meetings/2026-12-30 Meeting x.md");
  assert.match(await a.import(), /1 meeting left out/);
  vault.put("Meetings/2026-12-30 Meeting x.md", content);
  assert.equal(await a.import(), text(0, 0, 1));
});
