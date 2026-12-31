import assert from "node:assert/strict";
import { test } from "node:test";
import { newNote } from "../src/core/render.ts";
import { aMeeting } from "./device.ts";
import type { Script } from "./fake-server.ts";
import { fakeServer, rawMeeting, type FakeServer } from "./fake-source.ts";
import { code, FakeElement, FakeSetting, PretendObsidian } from "./pretend-obsidian.ts";

const START = "2026-12-30T13:05:00+00:00";
const NOTE = "Meetings/2026-12-30 Meeting a.md";
const STATE = { folder: "Meetings", mac: "4f1c2a9e", filed: [], taken: [] };
const meetings = (...ids: string[]) => ids.map((id) => rawMeeting(id, START));

/** The built plugin in a pretend Obsidian, with a fake server in place of the one of the app. */
async function withPlugin(script: Script, use: (obsidian: PretendObsidian, server: FakeServer) => Promise<void>): Promise<void> {
  const server = fakeServer(script);
  try {
    await use(new PretendObsidian(server.start), server);
  } finally {
    server.remove();
  }
}

const hasEnded = ({ children }: FakeServer) => children.every((child) => child.exitCode !== null || child.signalCode !== null);

test("the built plugin adds one command without a hotkey, and never uses data.json", () => {
  const { commands, plugin } = new PretendObsidian(() => assert.fail("no process is needed"));
  assert.deepEqual(commands.map(({ id, name, hotkeys }) => [id, name, hotkeys]), [["import-meetings", "Import meetings", undefined]]);
  plugin.onunload();
  assert.doesNotMatch(code, /loadData|saveData|data\.json|node:fs/);
});

test("the command starts the server of the installed app with HOME only, and shows why it cannot go on", async () => {
  const spawned: unknown[][] = [];
  const obsidian = new PretendObsidian((...args) => {
    spawned.push(args);
    throw new Error("not in this test");
  });
  obsidian.store(STATE);
  obsidian.import();
  await obsidian.notice("This copy of Soufflé cannot share its meetings.");
  const [command, args, options] = spawned[0] as [string, string[], { env: object; cwd: string }];
  assert.equal(command, "/Applications/Soufflé.app/Contents/MacOS/souffle-mcp");
  assert.equal(args.length, 0);
  assert.deepEqual({ ...options.env }, { HOME: "/Users/alice" });
  assert.deepEqual(obsidian.writes, []);
});

test("first import: cancel writes, stores and starts nothing, then the folder is used", async () => {
  await withPlugin({ meetings: meetings("a") }, async (obsidian, server) => {
    obsidian.import();
    const first = await obsidian.dialog();
    assert.equal(first.title, "Choose a folder for this Mac");
    first.type("Elsewhere");
    first.contentEl.click("Cancel");
    // The second dialog can only open when the first import is over.
    const second = await obsidian.until(() => {
      obsidian.import();
      return obsidian.modals[1];
    });
    assert.deepEqual([obsidian.writes, obsidian.stored(), server.children.length], [[], null, 0]);

    second.type(".hidden");
    second.contentEl.click("Import");
    assert.ok(second.isOpen);
    assert.ok(second.contentEl.texts().some((text) => text.startsWith("Choose a folder inside the vault.")));
    second.type("Work/Meetings");
    second.contentEl.all().find(({ tag }) => tag === "input")?.send("keydown", { key: "Enter" });
    assert.ok(!second.isOpen);
    await obsidian.notice("Import finished. 1 new, 0 updated, 0 unchanged.");
    assert.deepEqual(obsidian.writes, ["createFolder Work", "createFolder Work/Meetings", "create Work/Meetings/2026-12-30 Meeting a.md"]);
    assert.equal(obsidian.stored()?.folder, "Work/Meetings");
    assert.ok(hasEnded(server));
  });
});

test("a note that needs no writing in the end makes the callback of Vault.process throw", async () => {
  await withPlugin({ meetings: meetings("a") }, async (obsidian) => {
    obsidian.store(STATE);
    obsidian.import();
    await obsidian.notice("Import finished. 1 new");
    const good = obsidian.files.get(NOTE) ?? "";
    const conflict = `${good}<<<<<<< HEAD\n`;
    obsidian.files.set(NOTE, good.replace(/(souffle:title )\w+/, "$1b0b0b0b0b0b0b0b0"));
    obsidian.onProcess = () => obsidian.files.set(NOTE, conflict);
    obsidian.import();
    const notice = await obsidian.notice("Import finished. 0 new, 0 updated, 0 unchanged.");
    assert.deepEqual(obsidian.processed, ["thrown"]);
    assert.equal(obsidian.files.get(NOTE), conflict);
    notice.messageEl.click("Details");
    assert.deepEqual((await obsidian.dialog()).contentEl.texts(), [`${NOTE}: This note has an unresolved sync conflict.`]);
  });
});

test("a note with unsaved text in an editor keeps its file and its text", async () => {
  await withPlugin({ meetings: meetings("a") }, async (obsidian) => {
    obsidian.store(STATE);
    obsidian.import();
    await obsidian.notice("Import finished. 1 new");
    const outdated = (obsidian.files.get(NOTE) ?? "").replace(/(souffle:title )\w+/, "$1b0b0b0b0b0b0b0b0");
    obsidian.files.set(NOTE, outdated);
    obsidian.edit("Other.md", "typing elsewhere");
    const view = obsidian.edit(NOTE, `${outdated}typing`);
    obsidian.import();
    const notice = await obsidian.notice("Import finished. 0 new, 0 updated, 0 unchanged.");
    assert.ok(notice.messageEl.texts().includes("1 note needs your attention."));
    assert.equal(obsidian.files.get(NOTE), outdated);
    assert.deepEqual(obsidian.processed, []);

    view.data = outdated.replaceAll("\n", "\r\n");
    obsidian.import();
    await obsidian.notice("Import finished. 0 new, 1 updated");
    assert.equal(obsidian.processed.at(-1), "written");
  });
});

test("a new title renames the file through the file manager, which looks after the links", async () => {
  const [meeting] = meetings("a");
  await withPlugin({ meetings: [{ ...meeting, title: "New" }] }, async (obsidian) => {
    obsidian.store(STATE);
    obsidian.import();
    await obsidian.notice("Import finished. 1 new");
    const path = "Meetings/2026-12-30 New.md";
    const old = newNote(aMeeting("a", { title: "Old" }), "4f1c2a9e", "Europe/Paris");
    obsidian.files.delete(path);
    obsidian.put("Meetings/2026-12-30 Old.md", old);
    obsidian.writes.length = 0;
    let answer: () => void = () => undefined;
    obsidian.updateLinks = () => new Promise((resolve) => { answer = resolve; });
    obsidian.import();
    // The import ends although the person has not answered about the links.
    await obsidian.notice("Import finished. 0 new, 1 updated");
    answer();
    await obsidian.until(() => (obsidian.renameListeners.size === 0 ? true : undefined));
    assert.deepEqual(obsidian.writes, [`rename Meetings/2026-12-30 Old.md to ${path}`, `process ${path}`]);
    assert.match(obsidian.files.get(path) ?? "", /^# New$/m);
  });
});

test("names are compared without case, in the folder and for the folder itself", async () => {
  await withPlugin({ meetings: meetings("a") }, async (obsidian) => {
    obsidian.store({ ...STATE, folder: "meetings" });
    obsidian.put("Meetings/2026-12-30 MEETING A.md", "mine");
    obsidian.import();
    await obsidian.notice("Import finished. 1 new");
    assert.deepEqual(obsidian.writes, ["create Meetings/2026-12-30 Meeting a (2).md"]);
    assert.equal(obsidian.files.get("Meetings/2026-12-30 MEETING A.md"), "mine");
  });
});

test("the Stop button stops the import", async () => {
  await withPlugin({ meetings: meetings("a", "b", "c") }, async (obsidian, server) => {
    obsidian.store(STATE);
    obsidian.onCreate = () => {
      const progress = obsidian.notices.at(-1)?.messageEl;
      assert.ok(progress);
      assert.ok(progress.texts().includes("Importing meetings: 1 of 3"));
      progress.click("Stop");
    };
    obsidian.import();
    const notice = await obsidian.notice("Import stopped. 1 new, 0 updated, 0 unchanged.");
    assert.equal(notice.messageEl.texts().at(-1), "Run it again to continue.");
    assert.equal(obsidian.files.size, 1);
    assert.ok(obsidian.notices[0]?.hidden);
    assert.ok(hasEnded(server));
  });
});

test("turning the plugin off in the middle of an import ends everything", async () => {
  await withPlugin({ meetings: meetings("a", "b", "c"), ignoreEnd: true }, async (obsidian, server) => {
    obsidian.store(STATE);
    let unloaded = false;
    obsidian.onCreate = () => {
      obsidian.plugin.onunload();
      unloaded = true;
    };
    obsidian.import();
    await obsidian.until(() => (unloaded && hasEnded(server) ? true : undefined));
    assert.equal(server.children[0]?.signalCode, "SIGTERM");
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(obsidian.files.size, 1);
    assert.equal(obsidian.notices.length, 1);
    assert.ok(obsidian.notices[0]?.hidden);
  });
});

test("turning the plugin off closes the folder dialog and starts nothing", async () => {
  await withPlugin({ meetings: meetings("a") }, async (obsidian, server) => {
    obsidian.import();
    const dialog = await obsidian.dialog();
    obsidian.plugin.onunload();
    assert.ok(!dialog.isOpen);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual([obsidian.writes, obsidian.stored(), server.children.length], [[], null, 0]);
  });
});

test("the folder setting changes only when the dialog is confirmed", async () => {
  await withPlugin({ meetings: meetings("a") }, async (obsidian) => {
    obsidian.put("Work/note.md", "x");
    const [folder, deleted] = obsidian.tabs[0]?.getSettingDefinitions() ?? [];
    assert.ok(folder && "render" in folder && folder.render && deleted && "action" in deleted && deleted.action);
    assert.equal(folder.name, "Folder on this computer");
    const row = new FakeSetting(new FakeElement());
    (folder.render as unknown as (setting: FakeSetting) => void)(row);
    assert.equal(row.infoEl.texts()[0], folder.name);
    assert.match(row.infoEl.texts()[1] ?? "", /^New meetings are filed here\./);
    const shown = () => row.controlEl.children[0]?.text;
    assert.equal(shown(), "Not chosen yet");

    const change = async () => {
      row.controlEl.click("Change");
      return obsidian.dialog();
    };
    let dialog = await change();
    for (const typed of ["W", "Wo", "", "Work/note.md", "work/NOTE.md/x", "a/.b", "/"]) {
      dialog.type(typed);
      assert.equal(obsidian.stored(), null, typed);
    }
    for (const wrong of ["", "Work/note.md", "work/NOTE.md/x", "a/.b", "/"]) {
      dialog.type(wrong);
      dialog.contentEl.click("Save");
      assert.ok(dialog.isOpen, wrong);
    }
    dialog.contentEl.click("Cancel");
    assert.equal(obsidian.stored(), null);

    dialog = await change();
    dialog.type(" Work//Notes/ ");
    dialog.contentEl.click("Save");
    await obsidian.until(() => (shown() === "Work/Notes" ? true : undefined));
    const { mac } = obsidian.stored() ?? {};
    assert.match(String(mac), /^[0-9a-f]{8}$/);

    // An import that runs while a name is half typed uses the saved folder.
    dialog = await change();
    dialog.type("Wor");
    obsidian.import();
    await obsidian.notice("Import finished. 1 new");
    assert.ok(obsidian.files.has("Work/Notes/2026-12-30 Meeting a.md"));
    dialog.type("Other");
    dialog.contentEl.click("Save");
    await obsidian.until(() => (shown() === "Other" ? true : undefined));
    assert.deepEqual(obsidian.stored(), { folder: "Other", mac, filed: ["a"], taken: [] });

    assert.equal(deleted.name, "Deleted notes");
    (deleted.action as () => void)();
    await obsidian.notice("The next import will bring back deleted notes.");
    assert.deepEqual(obsidian.stored()?.filed, []);
  });
});

test("when local storage drops the state, the person is told and no import starts", async () => {
  await withPlugin({ meetings: meetings("a") }, async (obsidian, server) => {
    obsidian.storageIsFull = true;
    obsidian.import();
    (await obsidian.dialog()).contentEl.click("Import");
    await obsidian.notice("The plugin could not save its state on this Mac.");
    assert.deepEqual([obsidian.writes, server.children.length], [[], 0]);
  });
});
