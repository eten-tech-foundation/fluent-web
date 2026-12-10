import { useEffect, useRef, useState } from 'react';

import { useQuery } from '@tanstack/react-query';

import { config } from '@/lib/config';
import { Logger } from '@/lib/services/logger';
import { type ProjectItem } from '@/lib/types';

import {
  type RepeatedWordsRequest,
  type RepeatedWordsResponse,
  type VerseInput,
} from '../checks.types';

/**
 * A drafted verse to feed into the check. `verseNumber` is the canonical verse
 * number; `content` is what the translator currently sees (drafting state, not
 * a refetch — what they see is what gets checked, per §6.2).
 */
export interface CheckVerseInput {
  verseNumber: number;
  content: string;
}

/**
 * Build the verse identifier per **W4**: `"{bookCode} {chapter}:{verse}"` using
 * the **USFM book code** (e.g. `"JDG 4:3"`).
 *
 * Implementation note (W4 resolved): `ProjectItem.bookCode` carries the USFM
 * code, whereas `ProjectItem.book` is the human display name. The drafting
 * page's editor-state persistence happens to store the display name under a key
 * it (confusingly) also calls `bookCode`; we deliberately use the real USFM
 * `projectItem.bookCode` here so `snt_id` matches the smoke-test convention.
 */
export const buildSntId = (bookCode: string, chapterNumber: number, verseNumber: number): string =>
  `${bookCode} ${chapterNumber}:${verseNumber}`;

/**
 * Assemble the snake_case `RepeatedWordsRequest` from the project context and
 * the currently drafted verses. Only verses with non-empty content are sent.
 */
export const buildRepeatedWordsRequest = (
  projectItem: ProjectItem,
  verses: CheckVerseInput[]
): RepeatedWordsRequest => {
  const verseInputs: VerseInput[] = verses
    .filter(v => v.content.trim() !== '')
    .map(v => ({
      snt_id: buildSntId(projectItem.bookCode, projectItem.chapterNumber, v.verseNumber),
      text: v.content,
    }));

  // `lang_code` MUST be the ISO 639-3 code (e.g. "eng"): greek-room keys its
  // legitimate-duplicate whitelist on the code, so sending the display name
  // ("English") silently disables legitimate-duplicate suppression. `lang_name`
  // carries the human name. See phase-04 manual smoke (BUG #2, 2026-06-23).
  //
  // Defensive fallback: if the API omits the code (undefined) OR sends it empty
  // (fluent-api defaults a null ISO column to ""), send "<unknown>" rather than
  // an empty/undefined value. greek-room simply won't match any legitimate
  // whitelist for an unknown code (duplicates are still flagged) — a safe
  // degradation that keeps the check running instead of crashing.
  // The `?.` here is intentionally defensive against a RUNTIME value the TYPE
  // says can't happen: `targetLangCode` is typed non-optional, but the API
  // can still omit it. We keep the type non-optional (so genuinely missing
  // usages elsewhere stay caught) and guard only at this trust boundary, hence
  // the targeted disable of the "unnecessary optional chain" rule.
  // Trim ONCE and forward the trimmed value: greek-room keys its
  // legitimate-duplicate whitelist on the exact code, so a padded code
  // (" spa ") must be normalized to "spa" before it goes on the wire — testing
  // truthiness on a trimmed copy while forwarding the untrimmed original would
  // silently disable suppression (the BUG #2 failure mode).
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- defensive guard against an undefined runtime value the type does not model
  const trimmedCode = projectItem.targetLangCode?.trim();
  const langCode = trimmedCode ? trimmedCode : null;

  return {
    lang_code: langCode ?? '<unknown>',
    lang_name: projectItem.targetLanguage,
    // The milestone being checked. fluent-api resolves it to the owning project,
    // authorizes against that project, and fills fluent-ai's `project_id` /
    // `project_name` itself — we no longer send either (fluent-api#420).
    project_unit_id: projectItem.projectUnitId,
    verses: verseInputs,
  };
};

/** POST the request to the fluent-api proxy and return the full envelope (D9). */
export const postRepeatedWordsCheck = async (
  request: RepeatedWordsRequest
): Promise<RepeatedWordsResponse> => {
  const res = await fetch(`${config.api.url}/ai/tools/greek-room/repeated-words`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(request),
  });

  if (!res.ok) {
    // Include the HTTP status so a failed check is actionable in logs/telemetry
    // (e.g. fluent-api maps a fluent-ai failure/unreachable to 502) rather than
    // an opaque generic message (W5).
    throw new Error(`Failed to run repeated-words check (HTTP ${res.status})`);
  }

  return (await res.json()) as RepeatedWordsResponse;
};

/**
 * The wire envelope **hydrated** with a web-only, as-checked verse-text
 * snapshot (`snt_id → verseText`).
 *
 * The findings' offsets (`start_position`, `surf.length`) are relative to the
 * exact verse text sent in the check request — NOT the live drafting text,
 * which can drift between a save and the response landing. Capturing the
 * snapshot here (the one place that both builds the request and receives the
 * response) means it moves in lockstep with the findings: it changes only when
 * a new settled result arrives, never on keystrokes, and every future arrival
 * path (e.g. an async queued/running → poll flow) flows through the same
 * hydration.
 *
 * This is a **post-hydration, web-only** layer on top of the untouched
 * snake_case wire contract (`RepeatedWordsResponse` — fluent-ai pass-through,
 * fluent-api D8). It is deliberately NOT part of the protocol; do not fold it
 * into the wire types.
 */
export interface HydratedRepeatedWordsResponse extends RepeatedWordsResponse {
  /** As-checked verse text keyed by the same `buildSntId` the findings carry. */
  verseTextBySntId: ReadonlyMap<string, string>;
}

export interface UseRepeatedWordsCheckParams {
  projectItem: ProjectItem;
  /** All currently drafted verses of the chapter (content from drafting state). */
  verses: CheckVerseInput[];
  /**
   * Increments on every successful verse auto-save; part of the query key so
   * the check re-fires exactly on the auto-save event (W3, card #172).
   */
  saveCounter: number;
  /**
   * When false the query is disabled — read-only `/view` route, no verse has
   * content, or any other gating the caller wants to apply (W10).
   */
  enabled?: boolean;
}

/** Counts the visits to a chapter's drafting page, so no visit is served another's results. */
let checkVisits = 0;

/** What the last check to settle left, while it is still the one to show during the next. */
interface SettledCheck {
  saveCounter: number;
  /** Its result, or undefined when it failed. */
  data: HydratedRepeatedWordsResponse | undefined;
}

/**
 * Chapter-wide Repeated Word Check query (W3/W4/W10).
 *
 * Keyed on `(chapterAssignmentId, visit, generation, saveCounter)` so it
 * re-runs on each successful auto-save. `visit` is new on every mount of the
 * drafting page: `saveCounter` starts again at 0 on each visit, so without it
 * a visit within the cache's lifetime would be served the earlier visit's
 * results as current, and the editor would underline words of text they were
 * never checked against (#651). `generation` moves on whenever the check stops
 * running (every verse emptied), so a stopped check shows no findings, even
 * before the next auto-save, and a check that settles after the stop is never
 * shown. Consumes the full `ToolJobResponse` envelope and branches on
 * `status`:
 *  - `completed` ⇒ the synchronous case today; findings are in `result`.
 *  - `queued` / `running` ⇒ a future async tool; the shape is identical, so a
 *    `refetchInterval` can be added later without reshaping callers (D3/D9).
 *  - `failed` / `cancelled` ⇒ fluent-api surfaces these as HTTP 502 errors, so
 *    they arrive here as `query.isError` (handled by the panel's inline error,
 *    W9).
 *
 * Note on stale data: because the key includes `saveCounter`, each auto-save is
 * a NEW key. While its check runs, the result of the check that settled last
 * stays in `data` as placeholder data, so neither the panel nor the editor's
 * underlines (#651) blink out on every auto-save; the new result replaces it
 * when it settles. Only a success is kept that way: when the check that
 * settled last failed, or the check stopped running since (every verse
 * emptied), there is no placeholder, so findings the panel already dropped
 * never come back. A failed re-check leaves `data` `undefined`, not the prior
 * findings; the panel handles that purely via `isError`.
 *
 * Follows the fetch pattern in `features/bible/hooks/useBibleTarget.ts`.
 */
export const useRepeatedWordsCheck = ({
  projectItem,
  verses,
  saveCounter,
  enabled = true,
}: UseRepeatedWordsCheckParams) => {
  const hasContent = verses.some(v => v.content.trim() !== '');
  const running = enabled && hasContent;
  const [visit] = useState(() => (checkVisits += 1));
  const settledRef = useRef<SettledCheck | undefined>(undefined);
  // Bumped whenever the check stops running (every verse emptied, or the caller turned it off).
  // It is part of the query key: a stopped check then reads a key with nothing cached under it,
  // so the panel and the underlines show no findings until the check runs again, and a check
  // still in flight when it stopped settles under the old key, where nothing reads it. The ref
  // keeps that check out of the placeholder too (`settle` below).
  const generationRef = useRef(0);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    if (running) return;
    generationRef.current += 1;
    settledRef.current = undefined;
    setGeneration(generationRef.current);
  }, [running]);

  return useQuery<HydratedRepeatedWordsResponse>({
    queryKey: ['repeated-words', projectItem.chapterAssignmentId, visit, generation, saveCounter],
    queryFn: async () => {
      const generation = generationRef.current;
      // The placeholder follows the latest check to settle, of those run since the check last
      // started running.
      const settle = (data: HydratedRepeatedWordsResponse | undefined) => {
        const last = settledRef.current;
        if (generation !== generationRef.current || (last && last.saveCounter > saveCounter))
          return;
        settledRef.current = { saveCounter, data };
      };
      const request = buildRepeatedWordsRequest(projectItem, verses);
      // Snapshot the verses-as-checked, keyed exactly like the findings'
      // snt_id, so the card can window each finding against the text it was
      // actually checked against. Built from `request.verses` (the same
      // buildSntId keys + the same non-empty filter the wire request uses), so
      // keys match the findings byte-for-byte and the snapshot can never drift
      // from the offsets.
      const verseTextBySntId = new Map<string, string>(request.verses.map(v => [v.snt_id, v.text]));
      try {
        const response = await postRepeatedWordsCheck(request);
        // Hydrate: the findings and the snapshot they were computed against
        // travel together (see HydratedRepeatedWordsResponse).
        const hydrated = { ...response, verseTextBySntId };
        settle(hydrated);
        return hydrated;
      } catch (error) {
        settle(undefined);
        Logger.logException(error, { context: 'Repeated-words check failed' });
        throw error;
      }
    },
    enabled: running,
    // See the stale-data note above.
    placeholderData: running ? () => settledRef.current?.data : undefined,
    // No automatic retry: a failed check surfaces immediately as `isError` so
    // the panel can render its inline error line (W9).
    retry: false,
  });
};
