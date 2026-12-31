import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SourceError } from "../src/core/ports.ts";
import { SouffleSource } from "../src/source/souffle.ts";
import { changeDatabase, createDatabase, type Row } from "./database.ts";
import { Device } from "./device.ts";
import { DiskVault } from "./disk-vault.ts";
import { EXAMPLE, EXAMPLE_NOTE } from "./example.ts";
import { delay } from "./fake-source.ts";
import { makeDatabaseFolder, reasonToSkip, removeDatabaseFolder, startRealServer } from "./real-server.ts";

const skip = reasonToSkip();

test("the launcher refuses a database outside its temporary folder", () => {
  const own = makeDatabaseFolder();
  const outside = mkdtempSync(join(tmpdir(), "obsidian-souffle-outside-"));
  let starts = 0;
  const start = (() => void starts++) as unknown as typeof spawn;
  try {
    const stranger = join(outside, "souffle.db");
    writeFileSync(stranger, "");
    symlinkSync(stranger, join(own, "link.db"));
    symlinkSync(outside, join(own, "folder"));
    mkdirSync(join(own, "directory.db"));
    const refused = [undefined, "", stranger, join(own, "link.db"), join(own, "folder/souffle.db"), join(own, "absent.db"), join(own, "directory.db"), own, `${own}/../`];
    for (const path of refused) assert.throws(() => startRealServer(path, start), String(path));
    assert.equal(starts, 0);
    assert.throws(() => removeDatabaseFolder(outside));

    writeFileSync(join(own, "souffle.db"), "");
    startRealServer(join(own, "souffle.db"), start);
    assert.equal(starts, 1);
  } finally {
    removeDatabaseFolder(own);
    rmSync(outside, { recursive: true, force: true });
  }
});

async function withServer(rows: Row[], use: (tools: { path: string; folder: string; open: () => SouffleSource; children: ChildProcessWithoutNullStreams[] }) => Promise<void>, version?: number): Promise<void> {
  const folder = makeDatabaseFolder();
  const path = join(folder, "souffle.db");
  const children: ChildProcessWithoutNullStreams[] = [];
  try {
    createDatabase(path, rows, version);
    const open = () => new SouffleSource([() => {
      const child = startRealServer(path);
      children.push(child);
      return child;
    }], delay, new AbortController().signal);
    await use({ path, folder, open, children });
    for (const child of children) assert.ok(child.exitCode !== null || child.signalCode !== null, "the server has ended");
  } finally {
    for (const child of children) child.kill("SIGKILL");
    removeDatabaseFolder(folder);
  }
}

const EXAMPLE_ROW: Row = {
  id: EXAMPLE.id,
  title: EXAMPLE.title,
  startedAt: "2026-12-30T13:05:00+00:00",
  summary: EXAMPLE.summary,
  structured: { decisions: EXAMPLE.decisions, action_items: EXAMPLE.actionItems, open_questions: ["When?"] },
  notes: EXAMPLE.notes,
  participants: EXAMPLE.participants.map((name) => ({ name, email: "private@example.com", is_organizer: false })),
  segments: [{ text: "Shall we fix the date?", speaker: "me" }, { text: "Yes, 12 January works.", speaker: "them" }],
};

test("an import from the real server gives the note of the specification, then updates it", { skip }, async () => {
  const rows: Row[] = [EXAMPLE_ROW, { id: "live", title: "Live", startedAt: "2026-12-30T14:00:00+00:00", ongoing: true }];
  await withServer(rows, async ({ path, folder, open, children }) => {
    const root = join(folder, "vault");
    mkdirSync(root);
    const vault = new DiskVault(root);
    const device = new Device(vault, []);
    device.env.openSource = open;
    const first = await device.import();
    assert.equal(first, "Import finished. 1 new, 0 updated, 0 unchanged.", first);
    assert.deepEqual(vault.list(), ["Meetings/2026-12-30 Weekly sync.md"]);
    const note = () => readFileSync(join(root, vault.list()[0] ?? ""), "utf8");
    assert.equal(note(), EXAMPLE_NOTE.replace("4f1c2a9e", device.state.mac ?? ""));

    assert.equal(await device.import(), "Import finished. 0 new, 0 updated, 1 unchanged.");
    changeDatabase(path, "UPDATE meetings SET title = 'Renamed'");
    assert.equal(await device.import(), "Import finished. 0 new, 1 updated, 0 unchanged.");
    assert.equal(note(), EXAMPLE_NOTE.replace("4f1c2a9e", device.state.mac ?? "").replace("# Weekly sync", "# Renamed").replace(/(souffle:title )\w+/, (_, name: string) => name + (/souffle:title (\w+)/.exec(note())?.[1] ?? "")));
    assert.deepEqual(vault.list(), ["Meetings/2026-12-30 Renamed.md"]);
    assert.ok(!note().includes("private@example.com"));
    assert.equal(children.length, 3);
  });
});

test("the real server lists several pages, with dates of any precision", { skip }, async () => {
  const at = (n: number) => new Date(Date.parse("2026-12-30T13:05:00Z") - n * 1000).toISOString();
  const rows = Array.from({ length: 450 }, (_, n): Row => ({ id: `m${n}`, title: "x", startedAt: at(n).replace("Z", n % 3 === 0 ? "678901+00:00" : "+00:00") }));
  await withServer(rows, async ({ open }) => {
    const source = open();
    const { meetings, complete } = await source.list();
    await source.close();
    assert.ok(complete);
    assert.equal(meetings.length, 450);
    assert.equal(new Set(meetings.map(({ id }) => id)).size, 450);
  });
});

test("the real server accepts the date made for a page with one start time", { skip }, async () => {
  const rows = [
    ...Array.from({ length: 230 }, (_, n): Row => ({ id: `same${n}`, title: "x", startedAt: "2026-12-30T13:05:00.123600+00:00" })),
    { id: "close", title: "x", startedAt: "2026-12-30T13:05:00.122900+00:00" },
    { id: "older", title: "x", startedAt: "2026-12-29T13:05:00+00:00" },
  ];
  await withServer(rows, async ({ open }) => {
    const source = open();
    const { meetings, complete } = await source.list();
    await source.close();
    assert.equal(complete, false);
    const ids = new Set(meetings.map(({ id }) => id));
    assert.ok(ids.has("close"));
    assert.ok(ids.has("older"));
    assert.equal(meetings.length, 202);
  });
});

test("a very large meeting is read from the real server", { skip }, async () => {
  const text = "D\u{E9}j\u{E0} vu \u{1F600} ".repeat(1_000_000);
  await withServer([{ id: "big", title: "Big", startedAt: "2026-12-30T13:05:00+00:00", segments: [{ text, speaker: null }] }], async ({ open }) => {
    const source = open();
    await source.list();
    const meeting = await source.read("big");
    assert.equal(await source.read("absent"), null);
    await source.close();
    assert.ok(meeting?.transcript.trim() === text.trim());
  });
});

test("a database that is too new, or without its schema, says so", { skip }, async () => {
  const problemOf = async (open: () => SouffleSource) => {
    const source = open();
    try {
      await source.list();
      return "none";
    } catch (error) {
      return error instanceof SourceError ? error.problem : String(error);
    } finally {
      await source.close();
    }
  };
  await withServer([EXAMPLE_ROW], async ({ open }) => assert.equal(await problemOf(open), "databaseTooNew"), 26);
  await withServer([EXAMPLE_ROW], async ({ path, open }) => {
    changeDatabase(path, "DROP TABLE schema_version");
    assert.equal(await problemOf(open), "databaseUnreadable");
  });
});
