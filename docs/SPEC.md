# Souffle for Obsidian: specification of the first version

Status: ready to build. Sources read on 31 December 2026 (UTC). Soufflé facts come from its code at tag `v0.24.0` and from runs of its bundled server on an invented database.

## 1. Problem

Soufflé is a free, open source Mac app that records and transcribes meetings on the Mac. Its meetings live in its own database. People who keep their work in Obsidian want them next to their other notes, where they can link, tag and complete them.

The plugin files each finished meeting as one note. Running it again brings changes in, never makes a duplicate, and **never loses what the person wrote**. When a rule below conflicts with that last point, that point wins.

It is for people who use Soufflé and Obsidian on a Mac, with a vault that may be synced between several Macs.

## 2. Scope

In: one import command, one folder setting per computer, one button to bring deleted notes back.

Out: dictation into a note, transcription of audio files, writing back to Soufflé, automatic or background import, templates, folders outside the vault, mobile, Windows and Linux.

| Setting considered | Decision |
| --- | --- |
| Folder | Kept. Two Macs need two folders. |
| Path of the server | No. It would choose a program to run. Two fixed places are enough (section 7). |
| Date range, choice of meetings | No. The import can be stopped and deleted notes stay out. |
| File name or date format, sections to include | No. A section can be deleted in a note and stays deleted. |
| Update existing notes, yes or no | No. Updating is safe by construction (section 5). |

## 3. Behaviour

### 3.1 Names

- Plugin name `Souffle`, id `souffle`, first version `0.1.0`. Name and id were free in the catalogue on the date read.
- Command id `import-meetings`, name `Import meetings`, plain `callback`, no default hotkey, no ribbon icon.

### 3.2 State of this computer

**There is no `data.json`.** `loadData` and `saveData` are never called, because that file travels with the vault. State goes through `App.loadLocalStorage` and `App.saveLocalStorage` (since Obsidian 1.8.7, "for this vault", kept in the app on this computer and not in the vault), under one key, `souffle`:

```json
{ "folder": "Meetings", "mac": "4f1c2a9e", "filed": ["7c0e5b0e-3f43-4a55-9b1a-0d8f4a4f2c11"], "taken": [] }
```

- `folder`: absent until the person chooses it.
- `mac`: 8 random hexadecimal characters, made with the first folder choice. Not derived from the computer or the person. At least one of them is `a`, `b`, `c`, `d` or `f`: a value such as `00012345` or `1234e567` is a number in YAML, and Obsidian would change it when the person edits the properties.
- `filed`: ids of meetings this Mac has filed. Its only use is to remember a note deleted on purpose. Saved after each creation and at the end of a run.

- `taken`: `souffle_mac` values of other computers, or former ones of this computer, whose notes this computer has taken over (5.3).

Obsidian drops the error when its local storage is full. So the state is read back after each saving and compared: a difference counts as a failure to save (section 6).

A value with the wrong shape is treated as absent. The documentation does not say what happens to this storage when a vault is moved or renamed. The plugin does not rely on it: losing it costs one question (the folder) and the memory of deletions, never text and never a duplicate of a note that is in the vault (section 5.3).

### 3.3 First import on a computer

When `folder` is absent, the command opens a dialog before anything is written:

- Title: `Choose a folder for this Mac`
- Text: `Meetings from Soufflé on this Mac will be filed in this folder of the vault. The choice applies to this computer only. If you use this vault on another Mac, choose a different folder there.`
- Field `Folder`, prefilled with `Meetings`. If that path exists in the vault, prefilled with the first free name among `Meetings 2`, `Meetings 3`, and so on.
- Buttons `Import` and `Cancel`. Cancel, Escape or closing the dialog writes nothing and stores nothing.

A person who moves to a new Mac, or whose storage was lost, types the former folder to go on with the same notes.

Folder check of the dialog, which the settings use too: apply `normalizePath`, then refuse an empty path or `/`, any part that starts with `.`, any of `* " \ < > : | ? # ^ [ ]`, and a path where a file exists. Message: `Choose a folder inside the vault. Its name cannot start with a dot or contain * " \ < > : | ? # ^ [ ]`. Hidden folders are refused because Obsidian does not list their notes, which would cause duplicates.

### 3.4 Settings tab

Use `getSettingDefinitions()`. No item is a control that Obsidian saves by itself: a text control is saved at each key, so an import could use a half typed name, and an emptied field would leave its first letter as the folder.

1. `Folder on this computer`. Description: `New meetings are filed here. This applies to this computer only and is not synced with the vault. Notes already filed stay where they are and are still updated.` It shows the folder, or `Not chosen yet`, and a button `Change`. The button opens the dialog of 3.3, prefilled with the folder if there is one, with a button `Save` in place of `Import`. Only `Save` changes the state. A chosen folder cannot be emptied.
2. `Deleted notes`, an action. Description: `The import does not bring back notes you deleted. Select this to forget the deletions: the next import creates those notes again.` It empties `filed`, then shows `The next import will bring back deleted notes.` While an import runs it does nothing and shows `An import is running. Try again when it ends.`

A folder change during an import applies to the next one.

### 3.5 Course of an import

1. If an import runs already, show `An import is already running.` and stop. A single flag in memory, cleared in a `finally`. This includes the time the dialog is open.
2. Check macOS. Wait for `workspace.onLayoutReady`, so that the list of files is complete.
3. Ask for the folder if needed (3.3).
4. Start the server and list all meetings (section 7). On failure, stop: nothing was written.
5. Scan the vault for meeting notes (5.2).
6. For each meeting, newest first, one at a time: skip it if `is_ongoing`, choose its note (5.3), read the meeting only if a note will be created or a note to merge into was found, then create or merge.
7. End the server, save the state, show the result.

A meeting that was resumed between the list and the read comes back with `is_ongoing: true`: skip it. A finished meeting that is resumed keeps its id and its start time. While it records it is skipped, and its note stays as it is. When it ends, the next import updates the note.

**Progress**: one lasting `Notice`, `Importing meetings: 12 of 340`, with a `Stop` button. If the person closes the notice, the import goes on.

**Stop**: the flag is read before each meeting and before each write. The note being written is finished. Final text starts with `Import stopped.` instead of `Import finished.` and ends with `Run it again to continue.`

**Unload**: `onunload` sets the same flag, ends the server at once (SIGTERM) and hides the notice. No write starts after it.

**Result**: a notice of 10 seconds, or lasting when it has a `Details` button. The first line is always shown, the others only when their count is not zero:

```text
Import finished. 3 new, 2 updated, 335 unchanged.
1 note has sections you edited. They were kept, and Soufflé has a newer version.
2 meetings left out: their notes are no longer in the vault. See the plugin settings to bring them back.
4 meetings left alone: another folder of this vault already has them.
2 notes need your attention.
1 note could not be read. No new note was created: new meetings wait until it can be read.
1 meeting could not be imported.
```

On the first line, "unchanged" counts the notes that were read and compared and needed no writing. It includes a note whose only news is a kept section, and not one that was refused as a whole.

`Details` appears for lines 2, 5, 6 and 7. It opens a modal titled `Import details` that lists each note path or meeting title with its reason. The import never opens this modal itself, so it cannot take the focus from someone who is typing. Words agree in number.

### 3.6 File name

`YYYY-MM-DD Title.md`, with the date of `started_at` in the time zone of the Mac at creation. `started_at` is in UTC in the source.

Title for the file, in this order: line breaks, control characters and invalid characters as in section 4; NFC normalisation; replace line breaks, tabs and `* " \ / < > : | ? # ^ [ ]` with a space; collapse white space; trim; cut at a character boundary (`Intl.Segmenter`) so that it is at most 180 bytes in UTF-8; trim spaces and dots at the end. If nothing is left: `Meeting`.

If the name is taken in the folder, whoever owns that file, add ` (2)`, ` (3)`, up to 99. Compare without case and in NFC, because the Mac file system does. `Vault.create` throws when the file exists: then check `adapter.exists`, and try the next number if it is true. But first read that file. If it holds the id of the meeting, or the start of the note, or cannot be read, it may be a cut note: stop at once and name it (section 6), because a second try would give two notes with one id. The plugin never deletes it. If the creation of the next number fails too, stop as in section 6, "cannot be written": a full disk can leave an empty file at each try. After 99 names, the meeting counts as one that fails. A file that exists is never opened for writing here.

**When the title changes in Soufflé, the file name follows it**, if all of this is true:

- the title zone still holds what the plugin wrote;
- the file name is still `YYYY-MM-DD ` and the old title, with or without a number.

Otherwise the person chose the name or the heading, and the file keeps its name. The date in the name does not change, nor does the folder. The number rule above applies to the new name. An existing file is never replaced.

The rename comes before the new heading is written, because the old heading is the proof that the plugin chose the name. `Stop` between the two still lets the heading be written. After an unload or an error in between, the next import writes it. If the title has changed once more by then, the file keeps its name from then on. The rename goes through `FileManager.renameFile`, which updates the links to the note as the person set it in Obsidian, and may ask. The plugin goes on as soon as the file has its new name. If several renamed notes have links, Obsidian asks for one after the other, and the next rename waits for the answer. It is not done while an editor has unsaved text (5.5). If it fails, the text is still updated and the note is reported: `could not rename this note after its new title.`

### 3.7 The note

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

The fingerprints above are real and can serve as test values. The file ends with one line break.

- **The properties `souffle_id`, `souffle_mac` and `date` are written once, at creation, and never again.** They need no YAML quoting. `date` is the local start time without offset, in the time zone at creation. The only property that is updated is `participants` (5.6). So the person's properties and tags, and a block that is not valid YAML, are safe.
- Nothing that depends on the time zone, the language or the clock goes in a zone. The same meeting gives the same text on every Mac and every day.
- **`participants` is a property**, a list of names, so that notes can be filtered by person. Its zone at the end of the note is always empty: it only holds the fingerprint of the names. Control characters, line breaks and `< > [ ]` in a name become a space. Without participants the property is `[]`.
- The seven zones are always written, in this order. An empty section is its two marker lines with nothing between them, not even a blank line. That keeps the place for a summary that arrives later, and shows nothing in reading view.
- Sources: `title`, `metadata.participants` (names only), `notes`, `summary`, `structured_summary.decisions`, `structured_summary.action_items`, `transcript`. An empty title becomes `Untitled meeting`. Items that are empty after trimming are dropped. `owner`, when not empty, goes in bold before the text.
- Speakers: the server labels paragraphs `Me: ` (microphone) and `Them: ` (system audio), or nothing. A line that starts with one of the two exact labels gets it in bold. Real names are not known.

## 4. Text from Soufflé is made harmless

Titles, names, notes, summaries and transcripts may contain anything, including text that came from a calendar invitation. They must not break the note, forge a marker, load an image from the network, or run code through another plugin that reacts to new notes. Pure function `render(meeting)`:

**All text**: CRLF, CR, U+2028 and U+2029 become LF; other control characters except tab are removed; U+FFFD becomes `?`; `&` that starts an HTML entity becomes `&amp;`; every `<` becomes `&lt;`. After this no marker, HTML or `<%` can exist in a zone.

**Plain text** (title, decisions, action items, owner, transcript): add `\` before each of `` \ ` * _ [ # ^ % $ ~ = ``. At the start of a line, also before `-`, `+` and `>`, and before the dot or bracket of a list number. Title, items and owner are put on one line. In a transcript, trim each line and allow at most one blank line in a row.

**Summary and notes** (Markdown written by a model or by the person): keep headings, lists and emphasis.
- Drop the first line if it is a heading whose text is the name of the section, `Summary` or `Notes`, without regard to case. Stored summaries usually start with it.
- Move the other headings down one level, with a result between 3 and 6.
- Add `\` before each of `` \ ` [ % $ ^ ~ ``, and before `#` followed by a character that is not a space. This removes links, images, comments, code, maths, tags and block ids. The backslash is in the list because a `\` already in the source would otherwise cancel the one that is added, and make the sign active.
- Add `\` before the first character of a line made only of `-`, `=` or `*` or `_` and spaces, and of a line that starts with seven `>`.

Template syntax such as `{{title}}` stays as plain text: Obsidian expands it only when a person inserts a template.

## 5. What the person wrote is never lost

### 5.1 Principle

1. The plugin writes only between the two markers of a zone, on the opening marker line, and in the property `participants` (5.6). All other text is kept by slicing the string, never by parsing and printing it again.
2. The opening marker holds a fingerprint of what the plugin last wrote there. The plugin replaces the content of a zone **only if that content still matches the fingerprint**. So the text it removes is always text it wrote.
3. When in doubt (markers, identity, conflict, editor), it writes nothing and says so.

Point 2 is why damaged markers cannot cause a loss: whatever the markers enclose, it is replaced only if it is, as a whole, the plugin's own text. The one limit is a chance match on 64 bits.

**Fingerprint**: first 16 hexadecimal characters of the SHA-256 (`node:crypto`, because it must be synchronous) of the normalised zone text in UTF-8. Normalising: line breaks to LF; NFC; remove spaces and tabs at line ends; several blank lines become one; remove blank lines at both ends; in `actions` only, `- [x] ` with any single character becomes `- [ ] `. So line ending changes and tidying by editors or sync tools do not count as edits, and neither does ticking a box. A change of white space alone inside a zone may therefore be overwritten. Any other change, such as another bullet sign, counts as an edit, which is the safe side.

### 5.2 Find the notes

Read every file of `getMarkdownFiles()` with `Vault.read`. The metadata cache is not used, so it does not matter whether it is late. Reading 10,000 files of 4 KB took about 0.5 s in a trial outside Obsidian.

A note is a meeting note if its first line is `---` (a BOM is allowed) and a line `souffle_id: <id>` follows before the next line that is `---`, the first zone marker or the end of the file. The id may be quoted and must match `[A-Za-z0-9_-]{1,64}`. `souffle_mac` is read the same way. The YAML does not have to be valid. If several different ids are found, the note counts for each of them and is never written. A zone pasted in another note does not make it a meeting note. Creations of the run are added to the result of the scan.

**If a note cannot be read**, it may be the note of any meeting. In that run nothing is created, and no meeting is counted as "left out". Notes that were found are still updated. The result says that new meetings wait. A note that is gone from the vault does not count.

A listed meeting whose id does not match this pattern is never filed, because its note could not be found again: it counts as a meeting that fails (section 6).

### 5.3 Choose the note of a meeting

Ids are random UUIDs (version 4) made by Soufflé, so two databases do not share ids unless one was copied from the other. The import starts from the meetings of this Mac, so notes whose ids are not in its database are never opened for writing, counted or reported. This covers the notes of the other Mac, and meetings deleted in Soufflé: their notes stay as they are.

Among the notes that hold the id, "inside" means in the folder of this computer or below it, and "mine" means outside, with the `mac` of this computer as `souffle_mac`. If there is no such note, "mine" means outside, with a `souffle_mac` in `taken`. So a note of this computer always comes before one it has taken over. Take the first line that applies:

| Notes with this id | Action |
| --- | --- |
| Exactly one inside | Merge into it. Ignore the others. |
| Several inside | Write nothing. Attention: `Several notes have the same meeting id. Remove souffle_id from the copies.` |
| None inside, exactly one mine | Merge into it. The note was moved, or the folder setting changed. |
| None inside, several mine | As "Several inside". |
| Only notes that are neither | Write nothing, create nothing. Count as "left alone". |
| None, id in `filed` | Create nothing. Count as "left out". |
| None, id not in `filed` | Create the note in the folder. Add the id to `filed`. |

**Taking over.** Right after the scan, for each listed meeting with exactly one note inside, add the `souffle_mac` of that note to `taken` if it is not the `mac` of this computer. The note must have exactly one `souffle_id` and one `souffle_mac`: with several, it is a mix of notes and proves nothing. Doing it before the first meeting makes the result independent of their order. So the notes of an old Mac, or of this Mac before its storage was lost, stay its own when they are moved or when the folder setting changes. Ids in `filed` are not used for this: with a copied database they would be too wide.

**A takeover is not undone.** If the folder of the other Mac was chosen by mistake and an import ran, choosing another folder later does not remove its `mac` from `taken`. With a copied database, this computer goes on updating the notes of the other Mac, for meetings that have no note of its own. This cannot be told apart from a new Mac that takes over from an old one. The README says so.

When a merge target is found, add its id to `filed`. Create missing folders with `Vault.createFolder`.

What this means in practice:

| Situation | Result |
| --- | --- |
| Both Macs recorded the same meeting | Two ids, so two notes, one in each folder. |
| Both Macs use the same folder | Works. Two ids with one file name: the second file gets ` (2)`. If both create the same name before they sync, the sync tool has a conflict, treated in 5.4. This is why the dialog asks for different folders. |
| One database was copied to the other Mac | Each meeting stays in the note that exists already, and the other Mac leaves it alone. If both filed it before they synced, there are two notes and each Mac updates its own. |
| Copied database and same folder | Choosing the folder means "these notes are mine": both Macs update the same note, under the same rules. This is also how a new Mac takes over from an old one. Only a Mac that has taken over, here or as in the row on folders below, writes in a note made by another. |
| Local storage lost, plugin reinstalled | The dialog comes back. With the same folder, all its notes are found and updated. Notes moved elsewhere are updated too if at least one note with the same former `mac` is still in the folder, and are left alone if not. They are never duplicated. Notes deleted on purpose come back once: no memory of them exists. |
| One folder inside the folder of the other Mac, or a note of the other Mac moved into the folder of this one | To avoid. With a copied database, this Mac sees those notes as its own, takes over the `mac` of the other one, and then also updates its other notes of meetings that have no note here, under the same rules. Only text of the plugin changes. The README asks for separate folders. |
| A note cannot be read | Nothing is created in that run (5.2), so no duplicate. |
| A note is not synced yet | On this Mac's own notes, `filed` prevents a second one. |
| The person removed `souffle_id` | It is an ordinary note now. With the id in `filed`, no new note is made. |

### 5.4 Merge

`merge(text, meeting)` is a pure, synchronous function. It returns the new text and one outcome per zone.

**Whole note first.** Write nothing and report under "attention" if:
- a line starts with seven `<` or seven `>`: `This note has an unresolved sync conflict.`
- the note holds several different ids: `This note has more than one meeting id.`
- the text contains U+FFFD: `This note is not valid UTF-8 text.` Writing it back would damage it.

**Markers.** A marker is a whole line, with only spaces or tabs allowed after it:

```text
<!-- souffle:NAME 0123456789abcdef -->
<!-- /souffle:NAME -->
```

A line is "marker-like" if it contains `<!--`, then optional spaces and `/`, then `souffle:`, without regard to case. For each zone name:

- **absent**: no marker and no marker-like line has this name.
- **intact**: exactly one opening and one closing marker, in this order, no marker-like line between them, and no other marker-like line with this name in the note.
- **damaged**: anything else.

The position and order of the zones do not matter.

**Decision per zone.** `recorded` is the fingerprint in the marker, `current` that of the text in the note, `next` that of the newly rendered text. Take the first line that applies:

| # | Zone | Condition | Action | Outcome |
| --- | --- | --- | --- | --- |
| 1 | absent | | Nothing. The person removed the section, and it stays removed. | none |
| 2 | damaged | | Nothing. | attention: `Section "X": its marker lines are damaged.` |
| 3 | intact | rendered text is empty | Nothing. A section that had text is never emptied. | unchanged |
| 4 | intact | `next` = `recorded` | Nothing. Soufflé has nothing new, whether or not the person edited. | unchanged |
| 5 | intact | `current` = `recorded` | Replace the content and the fingerprint. For `actions`, see below. | updated |
| 6 | intact | `current` = `next` | Replace the fingerprint only. Both sides now say the same. | updated |
| 7 | intact | otherwise | Nothing. The person's version stays. | kept |

**Ticks.** On line 5 for `actions`, give each new item the box character of an old item with exactly the same text, in order when texts repeat. If an old item with a box that is not a space has no match, keep the zone (line 7). A date or word added to an item is an edit: it freezes this section only.

**Line endings.** Written content uses the line ending of the opening marker line.

**Where new content goes when a zone is kept**: not in the note. It stays in Soufflé, and the result names the note and the section on every import until the texts agree. A second copy in the note would double a long transcript and need rules of its own. The README explains how to get a full new version: remove `souffle_id` from the old note, use "Deleted notes" in the settings, import again. The old note stays, with everything in it. This also brings back the other deleted notes.

Line 3 matters because Soufflé clears decisions and action items when a finished meeting is resumed, until it is summarised again.

### 5.5 Write

1. `Vault.read` the note and run `merge`. If the text is the same, **do not call any write function**.
2. Otherwise call `Vault.process`. In its callback, run the checks again **on the text it gives**: the note still holds the id, no editor has unsaved text, then `merge`. If a check fails, throw a private error, so that nothing is returned to write. The documentation does not say that a throw prevents the write: M5 confirms it. If it does not hold, return the received text unchanged instead.
3. Editor check: for each leaf whose view is a `MarkdownView` on this file (`iterateAllLeaves`), compare `getViewData()` with the text, line endings aside. If they differ, the person is typing. Try again after 1 second, three times at most, then report: `This note was being edited. Run the import again.` The plugin does not save the editor for the person.

`Vault.process` guarantees that the file does not change between its read and its write within Obsidian, and its callback is synchronous. **It does not guarantee** anything against another program that writes at the same instant, nor for a key pressed in the few milliseconds between the callback and the reload of the editor. These two gaps are accepted and named in the README ("do not type in a note while it is being updated").

**Known limit.** The editor check sees Markdown tabs only. An edit in a canvas card or in a hover preview is not seen as unsaved text. In the code of Obsidian, such an editor then saves its own copy over the update. The text of the person wins, the update is undone although the result says "updated", and the next import repairs it. The README names this.

The guidelines prefer the `Editor` API for the active note. The plugin uses `Vault.process` for all notes, so that there is one path to prove safe. The cursor may move in an open note that is updated.

### 5.6 The property with the participants

The lines of the property are found without reading the rest of the YAML, between the first line and the closing `---`. If a zone marker comes first, the block is not closed and nothing is touched. They are `participants:` at the start of a line, then one `- name` per line, plain or in quotes, because Obsidian changes the quotes when the person edits another property. The fingerprint is that of the names, one per line, so the YAML style does not count.

| Property | Action | Outcome |
| --- | --- | --- |
| Not there, or its zone is not there | Nothing. The person removed it. | none |
| There twice, or damaged markers | Nothing. | attention |
| Soufflé has no participant, or nothing new | Nothing. | unchanged |
| The names match the fingerprint | Replace the lines of the property and the fingerprint. | updated |
| The names are the new ones already | Replace the fingerprint only. | updated |
| Other names, or written in a way this section does not describe (`[a, b]`, comments, nested values) | Nothing. | kept |

`processFrontMatter` is not used: it writes the whole block again, and fails on YAML that is not valid.

## 6. Errors

Errors that stop the import show a lasting notice. Only the last column says what was written.

| Case | How it is seen | Text | Written |
| --- | --- | --- | --- |
| Not a Mac | `Platform.isMacOS` | `This plugin works on macOS only.` | Nothing |
| Soufflé not installed, or without its server | no server file in the two places (`ENOENT`) | `Soufflé 0.24 or later was not found in the Applications folder. Install or update it, then try again.` | Nothing |
| Server that cannot be started | any other error at the start | `This copy of Soufflé cannot share its meetings. Update Soufflé, then try again.` | Nothing |
| Server too old | `tools/list` lacks `list_meetings` or `get_meeting`, or a listed meeting lacks `is_ongoing` | same text | Nothing |
| Database missing | exit code 1 before the handshake, stderr contains `database not found` | `Soufflé has no meetings yet. Open Soufflé once, then try again.` | Nothing |
| Database too new | tool error contains `newer than version` | `This copy of Soufflé is older than its data. Update Soufflé, then try again.` | Nothing |
| Database not readable | any other error on the first list | `Soufflé could not read its meetings. Open Soufflé, then try again.` | Nothing |
| No finished meeting | empty list | `No finished meeting to import.` | Nothing |
| One meeting fails | tool error or invalid shape for one `get_meeting`, or an id refused in 5.2 | in details: `TITLE: Soufflé could not read this meeting.` The import goes on. | The other meetings |
| Meeting gone since the list | tool error starts with `Meeting not found` | None. Skipped, its note stays. | The other meetings |
| No answer in time | section 7 | `Soufflé did not answer. The import stopped. Run it again to continue.` | Meetings done before |
| Answer that is not valid JSON-RPC, or server ended early | | `Soufflé gave an answer the plugin cannot read. The import stopped.` | Meetings done before |
| Folder or new note cannot be written | `createFolder` or `create` throws, and the file does not exist | `Could not write in the folder "X". Check its permissions and the free space. The import stopped.` | Meetings done before |
| A note cannot be read in the scan | `read` throws, and the note is still in the vault | in details: `PATH: could not read this note.` and line 6 of the result | Updates only, no new note (5.2) |
| New note cut | `create` throws, and the file holds the id of the meeting or the start of the note | `The note "PATH" may be incomplete. Check it and the free space. If it is cut, delete it. Then import again. The import stopped.` | Meetings done before, and that file |
| A note cannot be renamed | `renameFile` throws, or 99 names are taken | in details: `PATH: could not rename this note after its new title.` | Its text, under the old name |
| One found note cannot be updated | `read` or `process` throws | in details: `PATH: could not update this note.` The import goes on. | The other meetings |
| Too many notes with one name | 99 names are taken | in details: `TITLE: There are already 99 notes with this name.` The import goes on. | The other meetings |
| Anything else | an error the plugin does not expect | `Something went wrong. The import stopped. Run it again to continue.` | Meetings done before |
| Local storage cannot be saved | the state read back is not the one saved | `The plugin could not save its state on this Mac.` If this happens on the folder choice, the import does not start. | Notes stay valid |

When the import stops after some notes were written, the text is followed by the first line of the result, which starts with `Import stopped.` The person's texts are never replaced by the server's own error text, which speaks to developers.

## 7. Reading meetings

One module, `src/source/souffle.ts`, hides everything about Soufflé behind this interface. It also takes an `AbortSignal`, which ends the server at once on unload.

```ts
interface MeetingSource {
  list(): Promise<{ meetings: MeetingHeader[]; complete: boolean }>;
  read(id: string): Promise<Meeting | null>; // null: the meeting is gone
  close(): Promise<void>;
}
```

It uses the MCP server bundled with Soufflé because the `souffle` command line cannot list or read meetings at v0.24.0. The interface lets another reader replace it without touching the note logic. There is no second source and no setting for it.

**Client.** A small client of our own, about 100 lines. The official MCP library would add 17 direct dependencies, among them a web server, for three request types on a pipe. All bundled code has to be reviewed and kept up to date.

**Start.** Start `Contents/MacOS/souffle-mcp` of `/Applications/Soufflé.app`, and if that file does not exist, the one of `~/Applications/Soufflé.app`. The plugin does not use the `fs` module: a failed start says enough. Absolute path, so the short PATH of a desktop app does not matter. `child_process.spawn`, no arguments, no shell, `cwd: "/"`. The environment holds `HOME` only. `SOUFFLE_DB` is never passed on, so the server opens the database of the installed app.

The client takes the functions that start the process as an argument. `src/main.ts` gives the one described here, and tests give their own. Production code has no option, variable or setting for another path or environment.

**Protocol.** One JSON object per line, one request at a time, increasing ids.

1. `initialize` with `protocolVersion: "2025-06-18"`, empty capabilities, client name and version. Accept the version the server returns.
2. Notification `notifications/initialized`.
3. `tools/list`, to check the two tools. `serverInfo` is no help: at v0.24.0 it names the server's library, `rmcp 2.2.0`.
4. `tools/call`. Read `result.structuredContent`. A tool failure is a normal result with `isError: true` and a text in `content[0].text`, not a JSON-RPC error.

Ignore notifications and unknown ids. Check the type of each field used and ignore unknown fields.

**List.** `list_meetings` with `limit: 200`, the maximum. The order is newest first and there is no cursor. While a page is full, ask again with `to` set to the `started_at` of its last entry, copied as received. `to` is inclusive, so remove duplicates by id. If a full page brings no new id, more than 200 meetings share one millisecond: set `to` to that millisecond, then one millisecond earlier each time a full page brings nothing new, go on, and return `complete: false`. The first step matters when the date has a fraction of a millisecond, which the server rounds: going back at once could hide an older meeting. A date later than `to` in an answer is an invalid answer, so a server that ignores `to` cannot make the loop endless. Then the result adds `Some meetings could not be listed because too many start at the same time.` Never send a date that was not checked: the server answers an invalid `to` with an empty list and no error.

**Read.** `get_meeting` with `include: ["transcript", "summary", "notes", "metadata"]`. The metadata holds the names of the participants, and also their e-mail addresses, which the plugin drops at once. Soufflé uses the address as the name of a calendar guest who has none, so words that look like an address are taken out of the names, and a guest with nothing else is left out. The compact transcript is not asked for. The list does not say when a meeting changed, so each meeting is read at each import. In a trial, 1,000 meetings of 200 segments took 5.6 s. If a meeting is being recorded, the server asks the running app to save its text first and waits up to 2 s per read.

**Output.** Decode with a streaming UTF-8 decoder (`setEncoding("utf8")`), because characters are split between pieces. Keep pieces in an array and join them at the line break. One answer can be very large: 16.8 MB in 257 pieces in a trial. Above 256 MB for one line, stop as an invalid answer. Read stderr, keep its last 4 KB in memory for the checks of section 6.

**Time.** 10 s for the start and `initialize`, 30 s for each other request (the server may wait 5 s for the database and 2 s for the app).

**End.** Always, in a `finally`: close stdin, on which the server exits by itself (4 ms in a trial). After 2 s send SIGTERM, after 2 more SIGKILL. On unload send SIGTERM at once. Handle `error` on the process and on stdin, since writing to a server that has already ended gives EPIPE.

## 8. Privacy

- Read: title, times, participants, notes, summary, decisions, action items and transcript of meetings. E-mail addresses of participants come in the same answer and are dropped: they are never written. All Markdown notes of the vault are read to find meeting ids, and nothing else is kept from them.
- **Dictations are never asked for.** The only tools called are `list_meetings` and `get_meeting`.
- Written: notes in the vault, and the state of section 3.2 on this Mac. `souffle_mac` is random.
- No network request, no telemetry, no account.
- Transcripts become ordinary notes. If the vault is synced or shared, they go with it. The README says so near the top.
- Never logged: titles, text, ids, note paths, server output. The console gets only the name of an unexpected error and the step where it happened.

## 9. Catalogue rules

Read on 31 December 2026 in the public repositories: [documentation](https://github.com/obsidianmd/obsidian-developer-docs) at commit `cf4de82`, [catalogue](https://github.com/obsidianmd/obsidian-releases), and [API types](https://github.com/obsidianmd/obsidian-api) 1.16.0.

| Rule | How it is met |
| --- | --- |
| [Policies](https://docs.obsidian.md/community-directory/developer-policies): no hidden code, no ads, no telemetry, no self-update | None. `main.js` is built from the public source and not minified. |
| Policies: tell in the README about access outside the vault | "What it runs and reads": starts Soufflé's server, which reads Soufflé's database. Says why. |
| Policies: network use, payment, account | README: none. |
| Policies: LICENSE, trademark | MIT, holder Damien Goehrig. README says the plugin is made by the author of Soufflé, not by Obsidian, and that the app is separate and has its own licence. |
| [Manifest](https://docs.obsidian.md/manifest): id in lowercase letters and hyphens, without "obsidian", not ending in "plugin"; unique name in basic Latin | `souffle`, `Souffle` (no accent) |
| [Requirements](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins): `isDesktopOnly` when Node is used | `true` |
| Requirements: right `minAppVersion` | `1.13.0`, needed for `getSettingDefinitions`. The rest needs 1.8.7 or less. |
| Requirements: short description, starts with an action, ends with a period, no special characters | `Import finished meetings from the Soufflé app for Mac as notes, and keep what you wrote in them.` The accent belongs to the name. If the review refuses it, use `Import finished meetings from your Mac as notes, and keep what you wrote in them.` |
| Requirements: no plugin id in command ids, no sample code, `fundingUrl` only for donations | Met. No `fundingUrl`. |
| [Guidelines](https://docs.obsidian.md/plugins/releasing/guidelines): `this.app`, no `innerHTML`, sentence case, no default hotkey, no useless logs, clean up on unload, `normalizePath` | Met. Build elements with `createEl` or text. |
| Guidelines: `Vault.process` rather than `Vault.modify` | Met |
| Guidelines: `Editor` for the active note, `processFrontMatter` for properties | Not followed, on purpose: see 5.5, and 5.6 (one property is changed, without touching the others). |
| [Submission](https://docs.obsidian.md/plugins/releasing/submit-plugin): README, LICENSE, manifest at the root; release tag equal to the version, with `main.js` and `manifest.json` | `.github/workflows/release.yml`: a tag runs the checks on a Mac, builds, attests where the files come from and makes a draft release. |
| [Review](https://docs.obsidian.md/community-directory/faq): runs the `build` script and the official ESLint rules | Script `build` is the production build; `npm run lint` uses `eslint-plugin-obsidianmd`. |

Complete `manifest.json` (`versions.json` is one line for each version):

```json
{
  "id": "souffle",
  "name": "Souffle",
  "version": "0.1.1",
  "minAppVersion": "1.13.0",
  "description": "Import finished meetings from the Soufflé app for Mac as notes, and keep what you wrote in them.",
  "author": "Damien Goehrig",
  "isDesktopOnly": true
}
```

README, in simple English: what it does; requirements (macOS, Obsidian 1.13, Soufflé 0.24.0 or later); install by hand; use; one folder for each Mac; what is kept and what is updated; what it runs and reads; privacy and synced vaults; known limits (5.5, white space); development; licence. "What is kept" tells the person to write outside the hidden marker lines, and that deleting a section with its markers removes it for good. The interface text in this file uses the accent in "Soufflé"; ids, properties and markers use `souffle`.

## 10. Architecture

Rule: nothing in `src/core` or `src/source` imports `obsidian`. The core works on two interfaces, `MeetingSource` and `VaultPort` (list, read, process, create, rename, create folder, exists, editor text of a path), plus a clock and a time zone given as arguments.

```text
manifest.json  versions.json  package.json  package-lock.json  .npmrc  tsconfig.json
esbuild.config.mjs  eslint.config.mjs  .gitignore  LICENSE  README.md
src/main.ts               plugin class, command, unload
src/obsidian/vault.ts     VaultPort on the Obsidian API
src/obsidian/state.ts     local storage of this computer
src/obsidian/ui.ts        folder dialog, progress, result, details
src/obsidian/settings.ts  settings tab
src/core/ports.ts         MeetingSource, VaultPort and the shapes they share
src/core/import.ts        course of an import, counts
src/core/messages.ts      texts of the result and of the errors
src/core/state.ts         shape of the state, id of a computer
src/core/identity.ts      scan and choice of the note
src/core/zones.ts         names of the zones, markers, fingerprints
src/core/merge.ts         merge
src/core/properties.ts    property with the participants
src/core/render.ts        meeting to zones, new note
src/core/filename.ts      file name, folder check
src/source/souffle.ts     MeetingSource, client, process
test/                     tests, fake server, memory vault, fixture database
```

`main.js` is built and ignored by git. No runtime dependency. Development dependencies, with a lockfile:

| Package | Why |
| --- | --- |
| `typescript` | Type check |
| `esbuild` | One `main.js`; `obsidian`, `electron` and Node modules stay external |
| `obsidian` 1.13.1 | Types only, at the minimum version so that newer calls fail the type check |
| `@types/node` | Types |
| `eslint`, `typescript-eslint`, `eslint-plugin-obsidianmd` | The checks of the catalogue review |

Tests run with `node --test` on the TypeScript files (Node 24 removes the types itself, so use only syntax it can erase) and use `node:sqlite`. Scripts: `build`, `lint`, `typecheck`, `test`. A test that takes more than 60 seconds fails, so a hang is a failure.

## 11. Tests

1. **Unit** (`merge`, `render`, `identity`, `filename`): each row of the tables of sections 4 and 5, with the fingerprints of 3.7.
2. **Random edits** (`merge.random`): fixed seed, at least 20,000 rounds. Take a new note, insert unique marks at random places, then delete, copy or move random lines that hold no mark, merge with a changed meeting. Every mark still in the note before the merge must be there after it. A prototype of section 5.4 passed 200,000 rounds.
3. **Import** (`import`): fake source and `VaultPort` in memory that counts writes, compares paths without case, and can change a file between read and process, hold unsaved editor text, or fail.
4. **Two devices** (`devices`): two states and two sources on one memory vault.
5. **Client** (`client`): fake server, a Node script started with `process.execPath`. It can answer in small pieces cut inside characters, send a very large line, send invalid JSON, stay silent, exit with code 1 and a message, ignore the end of stdin.
6. **Folder on disk** (`disk`): the same import on a `VaultPort` over a temporary folder, to check real bytes.
7. **Real server** (`server`): skipped when `/Applications/Soufflé.app/Contents/MacOS/souffle-mcp` is absent or the version in the app's `Info.plist` is below 0.24.0.
8. **Built plugin** (`plugin`): the bundle, run in a pretend Obsidian with the fake server of test 5. Command, folder dialog, settings, state, `Vault.process` when there is nothing to write, unsaved text, names without case, Stop, unload.

**Safety of test 7.** The server reads the person's real database when `SOUFFLE_DB` is not set. Only one test helper may start it. Before starting, the helper resolves real paths and throws unless `SOUFFLE_DB` is an existing file inside a folder that it made itself with `mkdtemp` in `os.tmpdir()`. It also sets `HOME` to that folder. The refusal has its own tests: value absent, empty, outside, and a link that leads outside. The folder is deleted at the end.

**Invented database.** Schema version 25, copied by hand from `app/src/db/schema.rs` and the migrations in `app/src/db/mod.rs` at `v0.24.0`, limited to what the server reads:

```sql
CREATE TABLE schema_version (version INTEGER NOT NULL);
INSERT INTO schema_version VALUES (25);
CREATE TABLE meetings (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT,
  duration_seconds REAL NOT NULL, transcription_profile TEXT NOT NULL,
  recording_sessions TEXT NOT NULL, summary TEXT,
  summary_is_stale INTEGER NOT NULL DEFAULT 0, summary_model TEXT,
  summary_generated_at TEXT, edited_transcript TEXT, notes TEXT, calendar_event_id TEXT,
  participants TEXT, structured_summary TEXT, system_audio TEXT, compact_transcript TEXT,
  compact_model TEXT, compact_rate REAL, compact_generated_at TEXT,
  compact_is_stale INTEGER NOT NULL DEFAULT 0, compact_source_sha256 TEXT,
  compact_generation_token TEXT);
CREATE TABLE segments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  text TEXT NOT NULL, start_time REAL NOT NULL, end_time REAL NOT NULL,
  is_final INTEGER NOT NULL DEFAULT 1, language TEXT, confidence REAL,
  sort_order INTEGER NOT NULL, speaker TEXT);
CREATE TABLE dictation_entries (id TEXT PRIMARY KEY, text TEXT NOT NULL, timestamp TEXT NOT NULL);
CREATE VIRTUAL TABLE text_search USING fts5(content, source_type, source_id);
```

Use `{}` and `[]` for the profile and the sessions, dates like `2026-12-30T13:05:00+00:00`, speakers `me`, `them` or NULL, and `{"decisions":["..."],"action_items":[{"text":"...","owner":null}],"open_questions":[]}` for the structured summary. The installed server is the judge of the version: if 25 is above what it reads, its list call fails with "newer than version", and the test must report that text. The same database with version 26 tests the "too new" case.

**Not testable automatically**: how Obsidian shows the note, its editor and dialogs, local storage, and the real database path. Manual trial, by a person, in a **new throwaway vault**:

- M1. Run `npm ci` and `npm run build`. Create a new vault. Copy `main.js` and `manifest.json` to `.obsidian/plugins/souffle/`. Turn on community plugins and Souffle.
- M2. Run "Import meetings". The dialog shows `Meetings`. Cancel: no folder appears. Run again and accept. Compare one note with its meeting in Soufflé. The markers are invisible in reading view. Escaped signs look normal, a `#word` in a transcript is not a tag, `%%` is not a comment.
- M3. Add a tag, a paragraph between two sections, tick an action item, correct a word of the transcript. Rename the meeting in Soufflé, add a participant and a note there. Import. The heading, the file name, the participants and the notes change, and everything else stays. A link to the note from another note still works.
- M4. Import again: the result says 0 new and 0 updated, and the modification times do not change.
- M5. Rename another meeting in Soufflé. Open its note, type without a pause and start the import from the command palette while typing. No typed letter is missing. Either the note is updated or it is reported. If it is reported, its file was not written by the import.
- M6. Delete a note, import: it stays out. Use "Deleted notes", import: it returns.
- M7. Start an import and select `Stop`. Start another and turn the plugin off. In Activity Monitor, no `souffle-mcp` started by Obsidian remains.
- M8. In the vault, no `data.json` exists in the plugin folder.
- M9. Close the vault, rename its folder, open it again. Look at the folder setting and note whether it survived. Import: no duplicate, whether or not the dialog came back.
- M10. Second Mac, or a copy of the vault folder opened as another vault on the same Mac. The folder setting is empty there. Import: the dialog proposes `Meetings 2`. On a second Mac, the notes of the first are unchanged. On the same Mac the ids are the same, so all meetings are "left alone".
- M11. Settings screen: texts of 3.4, the `Change` button with its dialog and `Save`, and the check of a folder that starts with a dot.

## 12. Acceptance criteria

| # | Criterion | Checked by |
| --- | --- | --- |
| A1 | Each finished meeting gives one note as in 3.7; an ongoing one gives none | import, server, M2 |
| A2 | More than 200 meetings are all imported once; a full page with one start time neither loops nor hides older meetings, and is reported | client, server |
| A3 | File names follow 3.6 (forbidden signs, length, accents, emoji, empty title, collision by case) | filename, import |
| A4 | Date and time are local at creation and do not change when the time zone does | render, import |
| A5 | Text outside the zones is identical byte for byte after an update | merge, merge.random, disk |
| A6 | A zone with an edit or an addition is never changed; other zones are updated; the kept section is reported when the source has changed, and not when it has not | merge, import, M3 |
| A7 | A tick survives an update; a ticked item that has gone from the source keeps the zone as it is | merge |
| A8 | Damaged, missing, doubled, nested or reordered markers never cause a loss; removed sections stay removed; damage is reported | merge, merge.random |
| A9 | A note renamed or moved by the person is updated in place and keeps its name; a name given by the plugin follows the title (3.6) and never replaces a file; a new folder setting moves nothing | import, devices |
| A10 | A deleted note does not come back until the person asks | import, M6 |
| A11 | Two notes with one id in the folder: neither is written, both are named. A copy outside the folder is ignored | import |
| A12 | An existing file at the target path is unchanged and the new note gets a number | import, disk |
| A13 | Properties other than `participants`, tags and invalid YAML are unchanged after an update; `participants` follows 5.6; and the note is still recognised | merge, identity |
| A14 | Markers, `---`, headings, fences, comments, links, images, tags, HTML and template signs from the source stay plain text, and the note is stable at the next import. Exception: a full address such as `https://example.com` may stay clickable. It loads nothing by itself | render, merge, M2 |
| A15 | A note with CRLF, trailing spaces or NFD text counts as unedited, and an update keeps CRLF | merge |
| A16 | With an unchanged source, no write function is called | import, M4 |
| A17 | A change between read and process is kept; a note with unsaved text is not written, and is reported | import, plugin, M5 |
| A18 | A meeting deleted in Soufflé, or a section emptied there, changes nothing in the note | import, merge |
| A19 | Import works and makes no duplicate without the metadata cache | import (the port has no cache) |
| A20 | With state lost and the same folder chosen, no duplicate appears and notes are updated | devices |
| A21 | Stop, unload or a server failure at any point leaves whole notes only, and the next import finishes the work without duplicates | import, plugin, client, M7 |
| A22 | A note with sync conflict markers is not written, and is reported | merge, import |
| A23 | The folder is asked before the first write on each computer; cancel writes nothing; no `data.json` is created | import, plugin, M2, M8, M10 |
| A24 | Two devices with different meetings and folders: an import on one leaves the notes of the other identical and does not count or report them | devices, M10 |
| A25 | Two devices, same folder, two ids, one file name: two files | devices |
| A26 | Two devices with a copied database: a note filed by one is neither changed nor doubled by the other when folders differ; if both filed it, each updates its own | devices |
| A27 | Each error of section 6 shows its text and leaves what the table says; one bad meeting does not stop the others | client, import, server |
| A28 | Large answers and answers in pieces are read; the server process has always ended after an import, a stop, a time out and an unload | client, plugin, server, M7 |
| A29 | Only `list_meetings` and `get_meeting` are called; the child gets `HOME` only; nothing personal is logged | client, import |
| A30 | A second import cannot start while one runs, dialog included | import |
| A31 | The test launcher refuses a database outside its temporary folder | server |
| A32 | `build`, `lint`, `typecheck` and `test` pass; `src/core` and `src/source` do not import `obsidian` | scripts |

## 13. Open questions

1. **Name.** Decided: `Souffle`, id `souffle`. It says which app the plugin needs, and leaves room for more than meetings. The id cannot change after publication.
2. **Open questions of a meeting.** Soufflé also holds the open questions found by the summary. Not included for now. To decide before publication, since zones added later need a rule for notes that already exist. Participants and notes were added after the first trial. The compact transcript was left out on purpose.
3. **Newer version of an edited section.** Recommended and chosen: report it, do not copy it into the note. To review after real use.
