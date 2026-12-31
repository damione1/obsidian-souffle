import { appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

/** What the fake server does. It is given as JSON in a file, and requests are written to a log. */
export interface Script {
  /** Meetings as the server stores them, in any order. */
  meetings?: Record<string, unknown>[];
  tools?: string[];
  /** Bytes per piece of an answer. Pieces cut characters in the middle. */
  pieceBytes?: number;
  /** Raw text sent in place of the answer to this method or tool. */
  raw?: Record<string, string>;
  /** Text of a tool error for this tool, or for a meeting id. */
  toolErrors?: Record<string, string>;
  /** No answer to this method or tool. */
  silent?: string[];
  /** Ends with this code when it receives this method or tool. */
  exitOn?: { name: string; code: number };
  exitAtStart?: { code: number; message: string };
  ignoreEnd?: boolean;
  ignoreTerm?: boolean;
  ignoreTo?: boolean;
  noise?: boolean;
}

interface Request {
  id?: number;
  method: string;
  params?: { name?: string; arguments?: { id?: string; to?: string; limit?: number } };
}

const [scriptPath, logPath] = process.argv.slice(2);
if (scriptPath === undefined || logPath === undefined) throw new Error("fake server: two paths are needed");
const script = JSON.parse(readFileSync(scriptPath, "utf8")) as Script;
const log = (value: unknown) => appendFileSync(logPath, `${JSON.stringify(value)}\n`);
log({ pid: process.pid, env: Object.keys(process.env).sort(), cwd: process.cwd() });

if (script.exitAtStart) {
  process.stderr.write(script.exitAtStart.message);
  process.exit(script.exitAtStart.code);
}
if (script.ignoreEnd) setInterval(() => undefined, 1000);
if (script.ignoreTerm) process.on("SIGTERM", () => log({ signal: "SIGTERM" }));

async function write(text: string): Promise<void> {
  const bytes = Buffer.from(text, "utf8");
  const size = script.pieceBytes ?? bytes.length;
  for (let start = 0; start < bytes.length; start += size) {
    await new Promise((resolve) => process.stdout.write(bytes.subarray(start, start + size), resolve));
    if (script.pieceBytes !== undefined) await new Promise((resolve) => setImmediate(resolve));
  }
}

const startOf = (meeting: Record<string, unknown>) => String(meeting.started_at);

function callTool(name: string, args: { id?: string; to?: string; limit?: number }): unknown {
  const failure = script.toolErrors?.[name] ?? script.toolErrors?.[args.id ?? ""];
  if (failure !== undefined) return { content: [{ type: "text", text: failure }], isError: true };
  const meetings = script.meetings ?? [];
  if (name === "get_meeting") {
    const meeting = meetings.find(({ id }) => id === args.id);
    if (!meeting) return { content: [{ type: "text", text: `Meeting not found: ${args.id}` }], isError: true };
    return { content: [], structuredContent: meeting, isError: false };
  }
  const to = script.ignoreTo || args.to === undefined ? Infinity : Date.parse(args.to);
  const page = meetings
    .filter((meeting) => Number.isNaN(Date.parse(startOf(meeting))) ? to === Infinity : Date.parse(startOf(meeting)) <= to)
    .sort((a, b) => (startOf(a) < startOf(b) ? 1 : startOf(a) > startOf(b) ? -1 : 0))
    .slice(0, args.limit ?? 20);
  return { content: [], structuredContent: { meetings: page }, isError: false };
}

function answer({ method, params }: Request): unknown {
  if (method === "initialize") return { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "rmcp", version: "2.2.0" } };
  if (method === "tools/list") return { tools: (script.tools ?? ["list_meetings", "get_meeting", "list_dictations"]).map((name) => ({ name })) };
  return callTool(params?.name ?? "", params?.arguments ?? {});
}

for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line) as Request;
  log(request);
  if (request.id === undefined) continue;
  const name = request.params?.name ?? request.method;
  if (script.exitOn?.name === name) process.exit(script.exitOn.code);
  if (script.silent?.includes(name)) continue;
  if (script.noise) await write('{"jsonrpc":"2.0","method":"notifications/message","params":{}}\n{"jsonrpc":"2.0","id":9999,"result":{}}\n');
  const raw = script.raw?.[name];
  await write(raw ?? `${JSON.stringify({ jsonrpc: "2.0", id: request.id, result: answer(request) })}\n`);
}
