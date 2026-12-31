import assert from "node:assert/strict";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { MeetingError, SourceError, type SourceProblem } from "../src/core/ports.ts";
import { serverLaunches, SouffleSource, type Delay } from "../src/source/souffle.ts";
import type { Script } from "./fake-server.ts";
import { delay, fakeServer, rawMeeting, withFakeSource, type FakeSource } from "./fake-source.ts";

const DAY = "2026-12-30T13:05:00+00:00";
const problem = (name: SourceProblem) => (error: unknown) => error instanceof SourceError && error.problem === name;
const hasEnded = (child: ChildProcessWithoutNullStreams) => child.exitCode !== null || child.signalCode !== null;
const minutesEarlier = (count: number) => new Date(Date.parse(DAY) - count * 60_000).toISOString().replace("Z", "+00:00");

async function listFails(script: Script, expected: SourceProblem, limits = {}): Promise<void> {
  await withFakeSource(script, async ({ source, child }) => {
    await assert.rejects(source.list(), problem(expected), JSON.stringify(script).slice(0, 200));
    await source.close();
    assert.ok(hasEnded(child()));
  }, limits);
}

test("the server of the installed app is found, and nothing but HOME is given to it", () => {
  const rest = { args: [], options: { cwd: "/", env: { HOME: "/Users/alice" }, shell: false } };
  assert.deepEqual(serverLaunches("/Users/alice"), [
    { command: "/Applications/Soufflé.app/Contents/MacOS/souffle-mcp", ...rest },
    { command: "/Users/alice/Applications/Soufflé.app/Contents/MacOS/souffle-mcp", ...rest },
  ]);
});

test("the second place is used when the first is empty, and only then", async () => {
  const missing = () => spawn("/nonexistent/souffle-mcp", [], { env: {} });
  const server = fakeServer({ meetings: [rawMeeting("a", DAY)] });
  try {
    for (const launches of [[missing, server.start], [server.start, () => assert.fail("not needed")]]) {
      const source = new SouffleSource(launches, delay, new AbortController().signal);
      assert.equal((await source.list()).meetings.length, 1);
      await source.close();
    }
    const nowhere = new SouffleSource([missing, missing], delay, new AbortController().signal);
    await assert.rejects(nowhere.list(), problem("notInstalled"));
    await nowhere.close();
  } finally {
    server.remove();
  }
});

test("an abort while the server starts ends it", async () => {
  const server = fakeServer({ meetings: [], ignoreEnd: true });
  try {
    const controller = new AbortController();
    const source = new SouffleSource([server.start], delay, controller.signal);
    const listed = assert.rejects(source.list(), problem("closed"));
    controller.abort();
    await listed;
    await source.close();
    const [child] = server.children;
    assert.equal(child?.signalCode, "SIGTERM");
  } finally {
    server.remove();
  }
});

test("the version is the same everywhere, and has its line in versions.json", () => {
  const read = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
  const { version, minAppVersion } = JSON.parse(read("manifest.json")) as { version: string; minAppVersion: string };
  assert.equal((JSON.parse(read("package.json")) as { version: string }).version, version);
  assert.equal((JSON.parse(read("versions.json")) as Record<string, string>)[version], minAppVersion);
  assert.ok(read("src/source/souffle.ts").includes(`version: "${version}" }`));
});

test("the plugin starts the server only as serverLaunches says, and does not use the file system", () => {
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.equal(main.match(/\bspawn\(/g)?.length, 1);
  assert.match(main, /spawn\(launch\.command, launch\.args, launch\.options\)/);
  assert.doesNotMatch(main, /process\.env|SOUFFLE_DB|node:fs/);
});

test("the conversation follows the protocol and calls only the two tools", async () => {
  await withFakeSource({ meetings: [rawMeeting("a", DAY)], noise: true }, async ({ source, log }) => {
    assert.deepEqual(await source.list(), { meetings: [{ id: "a", title: "Meeting a", ongoing: false }], complete: true });
    const meeting = await source.read("a");
    assert.equal(meeting?.transcript, "Me: Hello");
    assert.equal(meeting?.startedAt, Date.parse(DAY));
    await source.close();
    const [start, ...requests] = log();
    assert.deepEqual(start?.env?.filter((name) => !name.startsWith("__")), ["HOME"]);
    assert.equal(start?.cwd, "/");
    assert.deepEqual(requests.map(({ method, params }) => [method, params?.name, params?.arguments]), [
      ["initialize", undefined, undefined],
      ["notifications/initialized", undefined, undefined],
      ["tools/list", undefined, undefined],
      ["tools/call", "list_meetings", { limit: 200 }],
      ["tools/call", "get_meeting", { id: "a", include: ["transcript", "summary", "notes", "metadata"] }],
    ]);
  });
});

test("answers in pieces cut inside characters are read", async () => {
  const text = "D\u{E9}j\u{E0} vu \u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467} \u{2028} fin";
  for (const pieceBytes of [1, 3, 7]) {
    await withFakeSource({ meetings: [rawMeeting("a", DAY, { transcript: text })], pieceBytes }, async ({ source }) => {
      await source.list();
      assert.equal((await source.read("a"))?.transcript, text);
      await source.close();
    });
  }
});

test("a very large answer is read, and one above the limit stops the import", async () => {
  const transcript = "\u{E9}t\u{E9} ".repeat(3_000_000);
  const script = { meetings: [rawMeeting("a", DAY, { transcript })] };
  await withFakeSource(script, async ({ source }) => {
    const [listed] = (await source.list()).meetings;
    assert.equal(listed?.id, "a");
    assert.ok((await source.read("a"))?.transcript === transcript);
    await source.close();
  });
  await listFails(script, "badAnswer", { lineBytes: 1_000_000 });
});

test("answers that are not valid stop the import", async () => {
  await listFails({ raw: { initialize: "hello\n" } }, "badAnswer");
  await listFails({ raw: { "tools/list": "[1]\n" } }, "badAnswer");
  await listFails({ raw: { "tools/list": '{"jsonrpc":"2.0","id":2}\n' } }, "badAnswer");
  await listFails({ raw: { "tools/list": '{"jsonrpc":"2.0","id":2,"error":{"code":1,"message":"x"}}\n' } }, "badAnswer");
  await listFails({ raw: { list_meetings: '{"jsonrpc":"2.0","id":3,"result":{"structuredContent":{"meetings":[1]}}}\n' } }, "badAnswer");
  await listFails({ meetings: [rawMeeting("a", DAY, { title: 3 })] }, "badAnswer");
});

test("silence stops the import, at the start and later", async () => {
  await listFails({ silent: ["initialize"] }, "noAnswer", { start: 200 });
  await listFails({ silent: ["list_meetings"] }, "noAnswer", { request: 200 });
});

test("a server that ends is told from a missing database", async () => {
  const message = "souffle-mcp: Souffle database not found at /x. Launch Souffle at least once so it can create it.";
  await listFails({ exitAtStart: { code: 1, message } }, "noDatabase");
  await listFails({ exitAtStart: { code: 1, message: "other" } }, "badAnswer");
  await listFails({ exitOn: { name: "tools/list", code: 1 } }, "badAnswer");
});

test("a server that cannot be started, or is too old, cannot share its meetings", async () => {
  const forbidden = () => spawn("/etc/hosts", [], { env: {} });
  const refused = () => { throw new Error("no"); };
  for (const launch of [forbidden, refused]) {
    const source = new SouffleSource([launch], delay, new AbortController().signal);
    await assert.rejects(source.list(), problem("cannotShare"));
    await source.close();
  }
  await listFails({ tools: ["list_meetings"] }, "cannotShare");
  await listFails({ meetings: [rawMeeting("a", DAY, { is_ongoing: undefined })] }, "cannotShare");
});

test("a refused list says why", async () => {
  await listFails({ toolErrors: { list_meetings: "This Souffle database is at schema version 26, newer than version 25, which" } }, "databaseTooNew");
  await listFails({ toolErrors: { list_meetings: "Query failed: disk I/O error" } }, "databaseUnreadable");
});

test("all pages are read, each meeting once", async () => {
  const meetings = Array.from({ length: 450 }, (_, n) => rawMeeting(`m${n}`, minutesEarlier(n)));
  await withFakeSource({ meetings }, async ({ source, log }) => {
    const { meetings: listed, complete } = await source.list();
    assert.ok(complete);
    assert.deepEqual(listed.map(({ id }) => id), meetings.map(({ id }) => id));
    const dates = log().filter(({ params }) => params?.name === "list_meetings").map(({ params }) => params?.arguments?.to);
    assert.deepEqual(dates, [undefined, minutesEarlier(199), minutesEarlier(398)]);
    await source.close();
  });
});

test("a full page with one start time neither loops nor hides older meetings", async () => {
  const same = Array.from({ length: 250 }, (_, n) => rawMeeting(`same${n}`, DAY));
  const older = Array.from({ length: 30 }, (_, n) => rawMeeting(`old${n}`, minutesEarlier(n + 1)));
  await withFakeSource({ meetings: [...same, ...older] }, async ({ source, log }) => {
    const { meetings, complete } = await source.list();
    assert.equal(complete, false);
    assert.equal(meetings.length, 230);
    assert.equal(meetings.filter(({ id }) => id.startsWith("old")).length, 30);
    assert.equal(log().filter(({ params }) => params?.name === "list_meetings").length, 4);
    await source.close();
  });
});

test("dates the server could not read are never sent, and a server that ignores them does not loop", async () => {
  const strange = Array.from({ length: 5 }, (_, n) => rawMeeting(`x${n}`, " bad"));
  const good = Array.from({ length: 300 }, (_, n) => rawMeeting(`m${n}`, minutesEarlier(n)));
  const first = [...good.slice(0, 195), ...strange];
  await withFakeSource({ meetings: first }, async ({ source, log }) => {
    assert.equal((await source.list()).meetings.length, 200);
    const dates = log().flatMap(({ params }) => (params?.arguments?.to === undefined ? [] : [params.arguments.to]));
    assert.deepEqual(dates, [minutesEarlier(194)]);
    await source.close();
  });
  await listFails({ meetings: good, ignoreTo: true }, "badAnswer");
});

test("one meeting that cannot be read does not end the conversation", async () => {
  const wrong: Record<string, unknown>[] = [
    { title: null }, { started_at: "yesterday" }, { is_ongoing: "no" }, { transcript: 3 }, { summary: [] },
    { structured_summary: [] }, { notes: 3 }, { metadata: [] }, { metadata: { participants: "x" } }, { metadata: { participants: [{ name: 1 }] } }, { structured_summary: { decisions: "x" } }, { structured_summary: { action_items: [{ text: 1 }] } },
  ];
  const meetings = [...wrong.map((change, n) => rawMeeting(`w${n}`, DAY, change)), rawMeeting("ok", DAY), rawMeeting("refused", DAY)];
  await withFakeSource({ toolErrors: { refused: "Query failed: x" }, meetings }, async ({ source }) => {
    await listSafely(source);
    for (let n = 0; n < wrong.length; n++) await assert.rejects(source.read(`w${n}`), MeetingError, JSON.stringify(wrong[n]));
    await assert.rejects(source.read("refused"), MeetingError);
    assert.equal(await source.read("gone"), null);
    assert.equal((await source.read("ok"))?.id, "ok");
    await source.close();
  });
});

/** The list refuses titles that are not text, so this test starts the server with a list that is empty. */
async function listSafely(source: FakeSource["source"]): Promise<void> {
  await source.list().catch(() => undefined);
}

test("missing sections are empty, and names, notes, decisions, items and owners are read", async () => {
  const structured = { decisions: ["d"], action_items: [{ text: "a", owner: "Alice" }, { text: "b", owner: null }, { text: "c" }], open_questions: ["q"] };
  const meetings = [rawMeeting("none", DAY, { transcript: undefined }), rawMeeting("full", DAY, { summary: "s", structured_summary: structured, notes: "n", metadata: { participants: [{ name: "Alice", email: "a@example.com" }, { name: "b@example.com", email: "b@example.com" }, { name: "Carol <c@example.com>", email: null }, { name: "D @ Home" }] } })];
  await withFakeSource({ meetings }, async ({ source }) => {
    await source.list();
    const none = await source.read("none");
    assert.deepEqual([none?.summary, none?.decisions, none?.actionItems, none?.transcript], ["", [], [], ""]);
    const full = await source.read("full");
    assert.deepEqual([none?.participants, none?.notes, full?.participants, full?.notes], [[], "", ["Alice", "", "Carol", "D @ Home"], "n"]);
    assert.ok(!JSON.stringify(full).includes("example.com"));
    assert.deepEqual(full?.decisions, ["d"]);
    assert.deepEqual(full?.actionItems, [{ text: "a", owner: "Alice" }, { text: "b", owner: null }, { text: "c", owner: null }]);
    await source.close();
  });
});

test("a server that ends during a read stops the import, and later reads fail too", async () => {
  await withFakeSource({ meetings: [rawMeeting("a", DAY)], exitOn: { name: "get_meeting", code: 0 } }, async ({ source, child }) => {
    await source.list();
    await assert.rejects(source.read("a"), problem("badAnswer"));
    await assert.rejects(source.read("a"), problem("badAnswer"));
    await source.close();
    assert.ok(hasEnded(child()));
  });
});

test("the server ends when it is closed: by itself, then with SIGTERM, then with SIGKILL", async () => {
  const signals: [Script, NodeJS.Signals | null][] = [
    [{}, null],
    [{ ignoreEnd: true }, "SIGTERM"],
    [{ ignoreEnd: true, ignoreTerm: true }, "SIGKILL"],
  ];
  for (const [script, signal] of signals) {
    await withFakeSource(script, async ({ source, child }) => {
      await source.list();
      await source.close();
      assert.ok(hasEnded(child()));
      assert.equal(child().signalCode, signal);
      await source.close();
    }, { end: 300 });
  }
});

test("aborting ends the server at once, even in the middle of a request", async () => {
  await withFakeSource({ silent: ["get_meeting"], ignoreEnd: true, meetings: [rawMeeting("a", DAY)] }, async ({ source, child, controller }) => {
    await source.list();
    const reading = assert.rejects(source.read("a"), problem("closed"));
    const ended = new Promise((resolve) => child().once("exit", resolve));
    controller.abort();
    await reading;
    await ended;
    assert.equal(child().signalCode, "SIGTERM");
    await source.close();
  });
});

test("the time limit of a request ends with its answer", async () => {
  let running = 0;
  const counted: Delay = (action, milliseconds) => {
    running++;
    const cancel = delay(action, milliseconds);
    return () => {
      running--;
      cancel();
    };
  };
  const server = fakeServer({ meetings: [rawMeeting("a", DAY)] });
  try {
    const source = new SouffleSource([server.start], counted, new AbortController().signal);
    await source.list();
    assert.equal(running, 0);
    await source.read("a");
    assert.equal(running, 0);
    await source.close();
    assert.equal(running, 0);
  } finally {
    server.remove();
  }
});

test("nothing starts after an abort, and closing before a start does nothing", async () => {
  const controller = new AbortController();
  controller.abort();
  let started = false;
  const source = new SouffleSource([() => { started = true; throw new Error("started"); }], delay, controller.signal);
  await source.close();
  await assert.rejects(source.list(), problem("closed"));
  assert.equal(started, false);
});
