import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { aMeeting, Device } from "./device.ts";
import { DiskVault } from "./disk-vault.ts";

async function onDisk(use: (root: string, device: Device, vault: DiskVault) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "obsidian-souffle-disk-"));
  try {
    const vault = new DiskVault(root);
    await use(root, new Device(vault, [aMeeting("a", { title: "R\u{E9}union" }), aMeeting("b")]), vault);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("bytes outside the sections are identical after an update", async () => {
  await onDisk(async (root, device) => {
    await device.import();
    const path = join(root, "Meetings/2026-12-30 R\u{E9}union.md");
    const between = Buffer.from("\r\n\tmy text  \r\n\n\u{A0}e\u{301} \u{1F600}\n", "utf8");
    const [head, tail] = readFileSync(path, "utf8").split("\n\n<!-- souffle:participants");
    const start = Buffer.from("\u{FEFF}---\ntags: [broken\n", "utf8");
    const rest = Buffer.from(`\n\n<!-- souffle:participants${tail}`, "utf8");
    const body = Buffer.from((head ?? "").replace("---\n", ""), "utf8");
    writeFileSync(path, Buffer.concat([start, body, Buffer.from("\n"), between, rest, between]));

    device.source.change("a", { transcript: "Changed" });
    assert.equal(await device.import(), "Import finished. 0 new, 1 updated, 1 unchanged.");
    const after = readFileSync(path);
    assert.ok(after.subarray(0, start.length).equals(start));
    assert.ok(after.subarray(-between.length).equals(between));
    assert.ok(after.includes(Buffer.concat([Buffer.from("<!-- /souffle:title -->\n"), between, Buffer.from("\n\n<!-- souffle:participants")])));
    assert.match(after.toString("utf8"), /^Changed$/m);
  });
});

test("on disk, the file follows the title", async () => {
  await onDisk(async (_, device, vault) => {
    await device.import();
    device.source.change("a", { title: "Bilan" });
    assert.equal(await device.import(), "Import finished. 0 new, 1 updated, 1 unchanged.");
    assert.deepEqual(vault.list(), ["Meetings/2026-12-30 Bilan.md", "Meetings/2026-12-30 Meeting b.md"]);
  });
});

test("a second import does not touch the files", async () => {
  await onDisk(async (root, device, vault) => {
    await device.import();
    const files = vault.list().map((path) => join(root, path));
    const before = files.map((path) => [statSync(path).mtimeMs, readFileSync(path, "hex")]);
    vault.writes = 0;
    await device.import();
    assert.equal(vault.writes, 0);
    assert.deepEqual(files.map((path) => [statSync(path).mtimeMs, readFileSync(path, "hex")]), before);
  });
});

test("an existing file at the target path is unchanged, and the new note gets a number", async () => {
  await onDisk(async (root, device, vault) => {
    mkdirSync(join(root, "Meetings"));
    const mine = join(root, "Meetings/2026-12-30 Re\u{301}union.md");
    writeFileSync(mine, "mine");
    assert.equal(await device.import(), "Import finished. 2 new, 0 updated, 0 unchanged.");
    assert.equal(readFileSync(mine, "utf8"), "mine");
    assert.equal(vault.list().length, 3);
    assert.match(readFileSync(join(root, "Meetings/2026-12-30 R\u{E9}union (2).md"), "utf8"), /souffle_id: a/);
  });
});

test("a note that is not UTF-8 is reported, and its bytes stay", async () => {
  await onDisk(async (root, device) => {
    await device.import();
    const path = join(root, "Meetings/2026-12-30 Meeting b.md");
    const bytes = Buffer.concat([readFileSync(path), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a])]);
    writeFileSync(path, bytes);
    device.source.change("b", { title: "Renamed" });
    assert.match(await device.import(), /1 note needs your attention/);
    assert.ok(readFileSync(path).equals(bytes));
  });
});
