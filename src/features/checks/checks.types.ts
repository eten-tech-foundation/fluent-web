/**
 * Type definitions for the Checks feature (Repeated Word Check, cards #277/#278).
 *
 * This module deliberately mixes two naming conventions:
 *
 *  1. **Wire types** (the `*Request` / `*Response` / `*Finding` / envelope shapes)
 *     mirror the fluent-ai contract **verbatim in snake_case** (`lang_code`,
 *     `snt_id`, `repeated_word`, `start_position`, …). This is the same
 *     intentional, contained exception fluent-api made — see fluent-api decision
 *     **D8** and the proposal §6.1 note. Do **not** "normalize" these to
 *     camelCase: renaming silently breaks the verbatim pass-through contract with
 *     fluent-ai (the request body is forwarded unchanged through fluent-api).
 *     Approved in review:
 *     https://github.com/eten-tech-foundation/fluent-api/pull/173#discussion_r3343677813
 *
 *  2. **UI-derived types** (resolved findings, rules, cascade verdicts) use the
 *     repo's normal **camelCase** convention. The snake_case exception is scoped
 *     strictly to the wire types above.
 */

// ---------------------------------------------------------------------------
// Wire types — snake_case, mirroring fluent-api's AI-tools contract (D8).
// Mirror of fluent-api `src/domains/ai-tools/ai-tools.types.ts` and
// `src/lib/services/fluent-ai/fluent-ai.types.ts`. Responses are fluent-ai's
// envelope verbatim; the request is fluent-api's own (see RepeatedWordsRequest).
// ---------------------------------------------------------------------------

/** Job lifecycle status from the fluent-ai `ToolJobResponse` envelope. */
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

/** One verse sent for checking. `snt_id` is the verse identifier (see W4). */
export interface VerseInput {
  snt_id: string;
  text: string;
}

/**
 * Request body for `POST /ai/tools/greek-room/repeated-words` on fluent-api.
 * snake_case is intentional.
 *
 * Not forwarded verbatim (fluent-api D8, amended by fluent-api#420): fluent-api
 * resolves `project_unit_id` to its owning project, authorizes against it, and
 * builds fluent-ai's payload with that project's `project_id` / `project_name`.
 * `lang_code`, `lang_name` and `verses` pass through as sent.
 */
export interface RepeatedWordsRequest {
  lang_code: string;
  lang_name: string;
  /** The milestone's `project_units.id` — NOT a `projects.id`. */
  project_unit_id: number;
  verses: VerseInput[];
}

/** A single consecutive-repeated-word finding from Greek Room. */
export interface RepeatedWordsFinding {
  /** Verse identifier, e.g. `"JDG 4:3"` (USFM book code; see W4). */
  snt_id: string;
  /** The repeated pair, lowercased by Greek Room (no other normalization), e.g. `"the the"`. */
  repeated_word: string;
  /** The original surface text as it appeared (preserves casing); display only. */
  surf: string;
  /** Character offset of the finding within the verse text. */
  start_position: number;
  /** Greek Room's verdict: `true` ⇒ intentional/correct (machine "Default Ignore"). */
  legitimate: boolean;
  /** Upstream numeric severity (e.g. 0.1 legitimate, 0.5 suspicious). */
  severity: number;
}

export interface RepeatedWordsSummary {
  total_findings: number;
  legitimate_count: number;
  verse_count: number;
}

/** The `result` payload when `status === "completed"`. */
export interface RepeatedWordsResult {
  lang_code: string;
  provider: string;
  check: string;
  findings: RepeatedWordsFinding[];
  summary: RepeatedWordsSummary;
}

/** fluent-ai's error shape inside the envelope. */
export interface ToolJobError {
  code: string;
  message: string;
  details?: unknown;
}

/**
 * The full `ToolJobResponse` envelope, passed through fluent-api unchanged (D9).
 * The hook consumes the whole envelope and branches on `status`, so a future
 * async/polling tool (`status: "queued"`) drops in without reshaping the UI.
 */
export interface ToolJobResponse<TResult> {
  job_id: string;
  tool: string;
  status: JobStatus;
  result: TResult | null;
  error: ToolJobError | null;
  created_at: string;
  completed_at: string | null;
}

/** Convenience alias for the repeated-words envelope. */
export type RepeatedWordsResponse = ToolJobResponse<RepeatedWordsResult>;

// ---------------------------------------------------------------------------
// UI-derived types — camelCase (the repo's normal convention).
// ---------------------------------------------------------------------------

/**
 * A tri-state suppression rule (W5/W6). `'suppress'` hides a finding,
 * `'surface'` forces it active (per-occurrence undo of a global rule or of a
 * Greek Room `legitimate` verdict). Absence of a key = silent (no opinion).
 */
export type RuleVerdict = 'suppress' | 'surface';

/**
 * Occurrence-level rules (cascade layer 2), scoped to one chapter assignment.
 * Keyed by occurrence identity `"{snt_id}|{repeated_word}|{ordinal}"`.
 * Persisted in the editor-state JSONB blob (`checkOccurrenceRules`).
 */
export type OccurrenceRules = Record<string, RuleVerdict>;

/**
 * User-global word-pair rules (cascade layer 1), across all the user's projects.
 * Keyed by the NFC-normalized `repeated_word` pair (e.g. `"the the"`).
 * Persisted in `user_settings.checkIgnoredWordPairs`.
 */
export type GlobalRules = Record<string, RuleVerdict>;

/** Why a finding is currently inactive (drives the dimmed ignore-type label). */
export type InactiveReason =
  | 'occurrence' // user "Ignore Here"
  | 'global' // user "Ignore Everywhere"
  | 'legitimate'; // Greek Room "Default Ignore"

/**
 * A finding after the three-layer cascade has been applied (§6.4).
 * Carries the original wire finding plus the derived identity and verdict.
 */
export interface ResolvedFinding {
  /** The raw finding from Greek Room (snake_case wire shape preserved). */
  finding: RepeatedWordsFinding;
  /**
   * Index of this finding among same-`repeated_word` findings in the same
   * verse, ordered by `start_position` (the "x of n" ordinal, W4). Zero-based.
   */
  ordinal: number;
  /** Stable occurrence identity key: `"{snt_id}|{repeated_word}|{ordinal}"`. */
  occurrenceKey: string;
  /** Whether the finding is currently active (counts toward the dot). */
  isActive: boolean;
  /** Present only when `isActive === false`: which layer suppressed it. */
  inactiveReason?: InactiveReason;
}

/** Output of the cascade: findings split into active and inactive buckets. */
export interface ResolvedFindings {
  active: ResolvedFinding[];
  inactive: ResolvedFinding[];
}

/** A stretch of a verse's text, as UTF-16 offsets (`end` exclusive). */
export interface TextSpan {
  start: number;
  end: number;
}

/**
 * One flagged pair, found in the verse text it was checked against, for the rich text editor to
 * underline (#651). Inactive (ignored) occurrences are kept too, so the editor can follow their
 * words through edits and underline them again the moment "Undo Ignore" brings them back.
 */
export interface RepeatedWordHighlight {
  /** The occurrence identity from the cascade (`ResolvedFinding.occurrenceKey`). */
  occurrenceKey: string;
  verseNumber: number;
  /** The pair as Greek Room reports it, lowercased and nothing else (`"the the"`). */
  repeatedWord: string;
  /** The verse text as checked; `first` and `second` are offsets in it. */
  checkedText: string;
  /** The first word of the pair. */
  first: TextSpan;
  /** The second word, the one "Remove repeated word" deletes. */
  second: TextSpan;
  /** Whether the cascade still flags it; only active occurrences are underlined. */
  isActive: boolean;
}
