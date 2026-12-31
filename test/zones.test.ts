import assert from "node:assert/strict";
import { test } from "node:test";
import { fingerprint, ZONES } from "../src/core/zones.ts";
import { EXAMPLE, EXAMPLE_NOTE } from "./example.ts";

test("the fingerprints printed in the specification are those of its example", () => {
  for (const zone of ZONES) {
    const found = new RegExp(`<!-- souffle:${zone} ([0-9a-f]{16}) -->\n([\\s\\S]*?)<!-- /souffle:${zone} -->`).exec(EXAMPLE_NOTE);
    assert.ok(found, zone);
    assert.equal(fingerprint(zone, zone === "participants" ? EXAMPLE.participants.join("\n") : (found[2] ?? "")), found[1], zone);
  }
});

test("line endings, white space, blank lines, NFD and ticks do not change a fingerprint", () => {
  const text = "## Action items\n\n- [ ] Café\n- [ ] Room";
  const print = fingerprint("actions", text);
  const same = [
    text.replaceAll("\n", "\r\n"),
    text.replaceAll("\n", "\r"),
    text.replaceAll("\n", " \t\n"),
    `\n\n${text}\n\n`,
    text.replace("\n\n", "\n\n \n\n"),
    text.normalize("NFD"),
    text.replace("[ ]", "[x]"),
    text.replace("[ ]", "[\u{1F44D}]"),
  ];
  for (const variant of same) assert.equal(fingerprint("actions", variant), print, JSON.stringify(variant));
});

test("a change of words, of bullet, of indent or a tick outside action items changes a fingerprint", () => {
  const text = "- [ ] One\n- [ ] Two";
  for (const variant of [text.replace("One", "one"), text.replaceAll("- ", "* "), `  ${text}`, text.replace("[ ]", "[]")]) {
    assert.notEqual(fingerprint("actions", variant), fingerprint("actions", text), variant);
  }
  assert.notEqual(fingerprint("summary", text.replace("[ ]", "[x]")), fingerprint("summary", text));
});
