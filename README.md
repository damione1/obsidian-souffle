# Souffle for Obsidian

An Obsidian plugin that files your finished meetings from [Soufflé](https://usesouffle.app) as notes. Run the import again at any time: it brings changes in, does not make a second note for the same meeting, and does not replace what you wrote.

**This plugin is new.** Its rules are covered by automated tests, but few people have used it. Keep a backup of your vault, as you should with any plugin that writes notes.

Your transcripts become ordinary notes. If your vault is synced or shared, they go with it.

In Obsidian, the plugin is listed as `Souffle`, without the accent, because plugin names use basic Latin letters. It is made by the author of Soufflé, not by Obsidian. The Soufflé app is separate and has its own licence.

## What you need

- A Mac
- Obsidian 1.13 or later
- Soufflé 0.24.0 or later, in the Applications folder

## Install by hand

1. Download `main.js` and `manifest.json` from the [latest release](https://github.com/damione1/obsidian-souffle/releases/latest).
2. In your vault, create the folder `.obsidian/plugins/souffle`.
3. Copy the two files into it.
4. Restart Obsidian. In Settings, under Community plugins, turn on Souffle.

## Use

Open the command palette and run **Souffle: Import meetings**.

The first time, the plugin asks for a folder. Nothing is written before you choose. Then each finished meeting becomes one note. A meeting that is still being recorded is skipped until it ends.

You can stop an import with the `Stop` button. Run it again to continue.

A note looks like this:

```markdown
---
souffle_id: 7c0e5b0e-3f43-4a55-9b1a-0d8f4a4f2c11
souffle_mac: 4f1c2a9e
date: 2026-12-30T14:05:00
participants:
  - "Alice Martin"
  - "Bob"
---
<!-- souffle:title f915bcf363839256 -->
# Weekly sync
<!-- /souffle:title -->

<!-- souffle:notes c553f700cbfdba44 -->
## Notes

Ask about the price.
- Bring the old plan
<!-- /souffle:notes -->

<!-- souffle:summary 436afd5cdcac632a -->
## Summary

- The beta opens on 12 January.

### Topics
- Release plan
<!-- /souffle:summary -->

<!-- souffle:decisions 74282c4d2346c72a -->
## Decisions

- Open the beta on 12 January
<!-- /souffle:decisions -->

<!-- souffle:actions 25921dec11b3ec29 -->
## Action items

- [ ] **Alice:** Write the release notes
- [ ] Book the room
<!-- /souffle:actions -->

<!-- souffle:transcript 5cae5cfe4eeb0180 -->
## Transcript

**Me:** Shall we fix the date?

**Them:** Yes, 12 January works.
<!-- /souffle:transcript -->

<!-- souffle:participants 061ad5912ec8da20 -->
<!-- /souffle:participants -->
```

The `<!-- souffle:... -->` lines are comments, which Obsidian does not show in reading view. They tell the plugin which text is its own.

## One folder for each Mac

If you use the same vault on two Macs, choose a different folder on each one. The folder setting stays on the computer: it is not in the vault, and it is not synced. Each Mac updates its own notes and leaves the notes of the other alone. Choose two separate folders, not one inside the other. If both Macs have a copy of the same Soufflé data and you import once into the folder of the other Mac, this Mac goes on updating the notes of the other, even after you choose another folder.

To change the folder, use "Change" in the plugin settings.

To move to a new Mac, choose the folder of the old one. The new Mac then goes on with the same notes.

## What is kept and what is updated

A note has six sections: title, notes, summary, decisions, action items and transcript. The participants are in the property `participants`. "Notes" holds what you typed in Soufflé.

- **Text outside the sections is yours.** Write before, between or after them. The plugin never changes it. Properties and tags are yours too. The plugin writes four properties when it creates the note, and later changes only `participants`.
- **Participants are a property**, so you can filter on them, for example with `["participants":Alice]` in the search. If you change the list yourself, the plugin keeps yours.
- **A section you did not change is updated** when the meeting changes in Soufflé.
- **A section you changed is kept as it is.** The other sections are still updated. The result tells you when Soufflé has a newer version of a section you changed.
- **Ticked action items stay ticked.** If a ticked item is no longer in Soufflé, the whole section is kept.
- **The file name follows the title** when you rename a meeting in Soufflé. The date stays at the start. Obsidian updates the links to the note, as you set it in its settings. It may ask you first, once for each renamed note that has links.
- **You can rename or move a note.** The plugin finds it again by its `souffle_id` property. A file name you chose, or a heading you changed, stays yours: the file is not renamed any more.
- **You can delete a section**, with its two marker lines. It does not come back.
- **You can delete a note.** It does not come back, unless you select "Deleted notes" in the plugin settings. It can also come back once if Obsidian loses the data it keeps on this computer, for example after you reinstall it.

Do not edit the marker lines. If they are damaged, the plugin leaves the section alone and tells you.

If a note has an unresolved sync conflict, the plugin does not write in it.

### Get a full new version of a note

1. Remove the `souffle_id` line from the old note. The note stays, with everything in it.
2. In the plugin settings, select "Deleted notes".
3. Import again.

This also brings back the other notes you deleted.

## What it runs and reads

This plugin uses things outside your vault:

- It starts `souffle-mcp`, a small program inside the Soufflé app. This program reads the meeting database of Soufflé. The plugin has no other way to read your meetings, and it does not open the database itself.
- It looks for the app in `/Applications` and in the `Applications` folder of your user account, nowhere else.
- The program runs only during an import, and is ended afterwards.

In your vault, it reads all Markdown notes to find the ones that belong to a meeting. It keeps nothing else from them.

## Privacy

- The plugin makes no network request. It has no account, no payment, no ads and no telemetry.
- It asks for the title, times, participants, notes, summary, decisions, action items and transcript of meetings. It writes the names of participants, never their e-mail addresses. A guest who has only an address in Soufflé is left out. It never asks for your dictations.
- It writes notes in your vault. On this computer, outside the vault, it keeps the folder you chose, a random id for the computer, the ids of the meetings it filed, and the random ids of computers whose notes it took over.
- It does not write titles, text or paths in the developer console.
- Text from a meeting is made harmless in the note: images, HTML, code, tags and note links in it stay plain text. An address written in full, such as `https://example.com`, can still show as a link.

## Known limits

- Do not type in a note while it is being updated. The plugin does not write in a note that has unsaved text, but a key pressed in the few milliseconds of the update itself could be lost.
- If you edit a note in a canvas card or in a hover preview during an import, the update of that note may be undone. Your text stays, and the next import brings the update again.
- If one of your notes cannot be read, the import creates no new note until it can, so that no meeting gets two notes.
- Another program that writes in the same note at the same instant, such as a sync tool, can conflict with the update.
- A change of white space alone inside a section does not count as an edit, and may be replaced.
- The cursor may move in an open note that is updated.
- A section or a list of participants that is emptied in Soufflé keeps its last text in the note. For example, the last participant you remove stays.
- If more than 200 meetings start at the same millisecond, some cannot be listed. The result says so.
- The plugin cannot write back to Soufflé.

## Check where a release comes from

From version 0.1.1, GitHub builds the files of a release from this repository and signs a proof of it. With the [GitHub CLI](https://cli.github.com):

```sh
gh attestation verify main.js --repo damione1/obsidian-souffle
```

## Development

You need [Node.js](https://nodejs.org) 24.3 or later. `npm run build` makes `main.js`.

```sh
npm ci
npm run build
npm run lint
npm run typecheck
npm test
```

The tests use invented data in temporary folders. Some of them start the server of the installed app on an invented database, and are skipped when Soufflé 0.24.0 or later is not installed. Never start that server yourself without `SOUFFLE_DB`: it would open your real meetings.

The rules of the plugin are in [docs/SPEC.md](docs/SPEC.md).

## Licence

[MIT](LICENSE)
