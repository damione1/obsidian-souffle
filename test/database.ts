import { DatabaseSync } from "node:sqlite";
import type { Meeting } from "../src/core/ports.ts";

/** Schema version 25 of Soufflé, limited to what its server reads. */
const SCHEMA = `
CREATE TABLE schema_version (version INTEGER NOT NULL);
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
`;

export interface Row {
  id: string;
  title: string;
  startedAt: string;
  ongoing?: boolean;
  summary?: string;
  structured?: Pick<Meeting, "decisions"> & { action_items: { text: string; owner: string | null }[]; open_questions: string[] };
  notes?: string;
  participants?: { name: string; email: string | null; is_organizer: boolean }[];
  segments?: { text: string; speaker: "me" | "them" | null }[];
}

export function createDatabase(path: string, rows: Row[], version = 25): void {
  const database = new DatabaseSync(path);
  database.exec(SCHEMA);
  database.prepare("INSERT INTO schema_version VALUES (?)").run(version);
  const meeting = database.prepare(`INSERT INTO meetings
    (id, title, started_at, ended_at, duration_seconds, transcription_profile, recording_sessions, summary, structured_summary, notes, participants)
    VALUES (?, ?, ?, ?, 60, '{}', '[]', ?, ?, ?, ?)`);
  const segment = database.prepare("INSERT INTO segments (meeting_id, text, start_time, end_time, sort_order, speaker) VALUES (?, ?, ?, ?, ?, ?)");
  database.exec("BEGIN");
  for (const row of rows) {
    const structured = row.structured ? JSON.stringify(row.structured) : null;
    meeting.run(row.id, row.title, row.startedAt, row.ongoing ? null : row.startedAt, row.summary ?? null, structured, row.notes ?? null, row.participants ? JSON.stringify(row.participants) : null);
    for (const [index, { text, speaker }] of (row.segments ?? []).entries()) {
      segment.run(row.id, text, index * 10, index * 10 + 5, index, speaker);
    }
  }
  database.prepare("INSERT INTO dictation_entries VALUES ('d1', 'invented dictation', '2026-12-30T10:00:00+00:00')").run();
  database.exec("COMMIT");
  database.close();
}

export function changeDatabase(path: string, sql: string): void {
  const database = new DatabaseSync(path);
  database.exec(sql);
  database.close();
}
