import { readFileSync } from "node:fs";
import type { Meeting } from "../src/core/ports.ts";

export const EXAMPLE: Meeting = {
  id: "7c0e5b0e-3f43-4a55-9b1a-0d8f4a4f2c11",
  title: "Weekly sync",
  startedAt: Date.parse("2026-12-30T13:05:00Z"),
  ongoing: false,
  participants: ["Alice Martin", "Bob"],
  notes: "Ask about the price.\n- Bring the old plan",
  summary: "## Summary\n\n- The beta opens on 12 January.\n\n## Topics\n- Release plan",
  decisions: ["Open the beta on 12 January"],
  actionItems: [
    { text: "Write the release notes", owner: "Alice" },
    { text: "Book the room", owner: null },
  ],
  transcript: "Me: Shall we fix the date?\n\nThem: Yes, 12 January works.",
};

const spec = readFileSync(new URL("../docs/SPEC.md", import.meta.url), "utf8");
const block = /### 3\.7 The note\n\n```markdown\n([\s\S]*?)```/.exec(spec);

/** The note printed in section 3.7 of the specification, read from the file itself. */
export const EXAMPLE_NOTE = block?.[1] ?? "";
