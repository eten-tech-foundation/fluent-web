# Greek Room checks in Fluent

Add Wildebeest to the existing **Checks** tab and move Repeated Words to the same finding format. Translators can review a chapter in reading order, choose a suggested correction or ignore a finding. Passage checks follow drafting. Checks that need the whole saved translation run separately so a project scan never holds up a save.

## What translators see

**Recommend layout B, grouped by verse.** In Psalm 19:4 the translator can review a lookalike letter and a misplaced space together. Layout A extends the [current accordion](https://github.com/eten-tech-foundation/fluent-web/blob/f8e8e70/src/features/checks/components/ChecksPanel.tsx) for translators who prefer reviewing one check at a time. Both keep **Show Ignored** and **Undo Ignore** below active findings.

<details>
<summary>Compare fixture mockups of Psalm 19 — current panel, layout A and layout B</summary>

![Current Repeated Words panel with the repeated pair underlined in verse 1](./fluent-checks-before.png)

![Layout A groups findings by check, with separate sections for the script and comma spacing findings in verse 4](./fluent-checks-layout-a.png)

![Layout B groups both findings under verse 4 and offers two punctuation fixes in verse 7](./fluent-checks-layout-b.png)

</details>

<details>
<summary>Fixture mockups — ignored findings and minimum severity</summary>

![Show Ignored reveals a project rule in verse 7 and a single ignored pair in verse 11](./fluent-checks-ignored.png)

![A minimum severity of 0.6 hides the repeated pair in verse 1 and retains the spacing issue in verse 4](./fluent-checks-severity.png)

</details>

The mockups use Greek Room output, including a script finding the CLI returns and the Python call misses at this revision. Derive Wildebeest headings from `check`. When supplied, list `scripts` and emphasize the `minorityScriptSpan` in the excerpt. Each correction compares `orig` with a returned `substitute`. Display spaces as ␣ and show Unicode values for single-character substitutions so lookalikes are distinguishable. Check-specific names, explanations and advice would require separate review.

Show **Last corpus refresh** and **Refresh checks** when corpus checks are selected. Verse 10 illustrates a saved finding for “gøld” after the translator changed it to “gold”. Show the checked excerpt muted with **Awaiting refresh**, no underline, no active dot contribution and no correction. Keep matching verses visible. Flag changed coverage even when the old verse had zero findings.

**Minimum severity** at the bottom filters the panel, chapter dot and underlines together, without rerunning checks. Start at the deployment default or **All** if unset. A later project preference could override that default. A cutoff of 0.6 includes spacing at 0.6 and hides suspicious repeated pairs at 0.5. Correction confidence belongs to each option.

## Running the checks

Pin and test [Greek Room at `e277571`](https://github.com/BibleNLP/greek-room/tree/e277571/greekroom) (format `0.0.4`). This upgrades [fluent-ai’s locked dependency](https://github.com/eten-tech-foundation/fluent-ai/blob/42e90a2/uv.lock) from 0.0.20. Add a shared endpoint alongside the existing Repeated Words route so older clients keep working during migration.

| Scope | Input and timing | Proposed checks |
| --- | --- | --- |
| Passage | Current editor chapter on entry and after each successful auto-save | Owl Repeated Words, Wildebeest encoding, suspicious characters, punctuation spacing, clusters and unpaired delimiters |
| Corpus | Consistent project-wide capture of saved translations at job start, scheduled or manual | Wildebeest rare characters |

Send ordered verse records with unique IDs. A chapter lets paired punctuation match across verses, though quotations spanning chapters can still be flagged.

1. `fluent-web` sends the project unit, selected check IDs and, for passage checks, the current verses. Skip empty drafts and read-only views.
2. `fluent-api` resolves the owning project and enforces [AI tools permission and project access](https://github.com/eten-tech-foundation/fluent-api/blob/12e71cd2/src/domains/ai-tools/ai-tools.route.ts) on requests and result reads. It validates selector scope and supplies project context, target language code and any saved corpus.
3. `fluent-ai` calls Owl’s `check_mcp` and Wildebeest’s `wb_check.check()` separately as selected. Keep Greek Room’s JSON-RPC internal and return validated findings in Fluent’s job envelope. Enforce a hard worker timeout. Report failed calls separately so successful checks remain usable.

### Handling the pinned version

**Owl [omits `result`](https://github.com/BibleNLP/greek-room/blob/e277571/greekroom/greekroom/owl/repeated_words.py#L218-L231) on clean input.** Normalize that omission to `[]` only for an otherwise valid, error-free Owl `0.0.4` response matching the request. Surface errors and malformed responses as failures.

**Unexpected Punctuation is blocked.** At this revision, `Try | this` [aborts the entire Wildebeest call](https://github.com/BibleNLP/greek-room/blob/e277571/greekroom/greekroom/wildebeest/wb_analysis.py#L1325-L1332). Keep `punctuation:unexpected` unavailable until that case runs safely alongside other checks and `शब्द|` returns its danda suggestion. Explicitly map the latter’s `punctuation:repair:vertical line:danda` finding to the unexpected punctuation selector, preserving the full check ID.

**Mixed Scripts is blocked.** On identical input, `gr-wb-check` flags Cyrillic “а” in “аnd”. The [Python path](https://github.com/BibleNLP/greek-room/blob/e277571/greekroom/greekroom/wildebeest/wb_analysis.py#L2339-L2344) skips the [script count aggregation](https://github.com/BibleNLP/greek-room/blob/e277571/greekroom/greekroom/wildebeest/wb_analysis.py#L2407-L2415) used by the CLI. Keep `script` unavailable until a tested Python integration returns the expected span and replacement.

**Rare Character needs 50,000 characters.** Below that [threshold](https://github.com/BibleNLP/greek-room/blob/e277571/greekroom/greekroom/wildebeest/wb_analysis.py#L1352-L1374), Greek Room silently returns no findings. Check the batch’s `TextCorpus.total_char_count` and explicitly return **Insufficient text**. Reserve a clean result for completed analysis.

## Project-wide refresh

`fluent-api` schedules one pending run per project at the later of the save time and last successful completion plus a minimum interval. Add a small project-specific delay. Subsequent saves join without pushing the deadline back. **Refresh checks** bypasses the interval and delay, subject to shared worker capacity. Serialize runs per project and schedule another run for saves after capture.

Use a fresh [TextCorpus](https://github.com/BibleNLP/greek-room/blob/e277571/greekroom/README.md#L205-L216) per batch because checks mutate it. Publish the latest complete batch atomically in `fluent-api`, keyed by project, selector set and check version. Retain unfiltered findings, options, completion time and checked-text identities for every covered verse, including clean verses. Return only the requested chapter with checked excerpts. Poll for completion while drafting. Show pending, insufficient and error states distinctly. On failure retain the previous batch and timestamp.

## Editing and ignores

Preserve [each finding’s](https://github.com/BibleNLP/greek-room/blob/e277571/greekroom/README.md#L124-L156) selector, specific `check`, `sntId`, `orig`, spans, severity, check metadata and every `actionMenu` substitute and confidence. Verse 7’s `,.` offers both `.` and `,`. An empty substitute deletes the span. Show no correction control when there are no options, as with the rare character in verse 10.

Extend the [Chapter and Pericope overlay](https://github.com/eten-tech-foundation/fluent-web/pull/654) beyond word pairs. Convert Wildebeest’s half-open Unicode code-point spans to UTF-16 editor positions. Before applying a choice, verify editability, checked verse identity, bounds and exact original text. Reject ambiguous spans. Use normal editor undo and auto-save. Verse view uses the panel.

Owl [counts offsets after lowercasing](https://github.com/BibleNLP/greek-room/blob/e277571/greekroom/greekroom/owl/repeated_words.py#L117-L127). For `İ the the!`, its span `[3,10)` matches `orig` exactly but selects `he the!`. Preserve Fluent’s [pair lookup](https://github.com/eten-tech-foundation/fluent-web/blob/f8e8e70/src/features/checks/highlight/repeated-pair.ts) using `repeatedWord` and the lowercased start offset. Underline only verified whole pairs, track them through edits and revalidate before removal. Keep all [right-click actions](https://github.com/eten-tech-foundation/fluent-web/issues/652).

### Ignore Everywhere

For all new checks, save a personal rule in the current project matching the full `check` ID and exact `orig` text. Preserve case, whitespace and Unicode sequences. In verse 4, ignoring `␣,` leaves plain commas and other checks untouched. Confirm the text, check and project before saving. Omit the action if either field is missing or empty, or the finding awaits refresh.

Keep [Repeated Words](https://github.com/eten-tech-foundation/fluent-web/blob/f8e8e70/src/features/checks/hooks/useResolvedFindings.ts) cross-project for that user, with its normalized pairs and verse/pair/ordinal keys. In both cases, occurrence overrides take precedence over broader rules and then the `legitimate` default. Under **Show Ignored**, **Undo Ignore** restores one match. Reapplying **Ignore Everywhere** clears that exception. **Stop ignoring in project** removes the broader rule for a new check. Apply changes immediately to cached findings.

Before first display, match the current chapter visit, selection, checked text and loaded suppression rules. Discard superseded passage replies. Reopening after auto-save must [never flash resolved findings](https://github.com/eten-tech-foundation/fluent-web/issues/278#issuecomment-5506769053) in the panel, dot or underlines.

## Configuration and release

Publish a catalogue of [executable selectors](https://github.com/BibleNLP/greek-room/blob/e277571/greekroom/greekroom/wildebeest/wb_analysis.py#L1419-L1438) with scope, availability and separate passage and corpus deployment defaults. Reject broad parent IDs and unavailable checks. Keep the existing `repeatedWordCheck` feature flag for Repeated Words. Show **Checks** when any check is enabled. Ask Greek Room for versioned scope metadata to validate this mapping.

Group checks by passage and corpus on [`/debug`](https://github.com/eten-tech-foundation/fluent-web/blob/f8e8e70/src/features/flags/FeatureFlagsDiagnostics.tsx). Reuse the **Published** and **Effective** columns and per-check radio groups with **Default (from API)**, **Force on** and **Force off**. Default clears one browser override. **Reset all to default** clears all overrides. Overrides affect only passage requests and manual refreshes. Automatic jobs use deployment defaults. Keep preview batches separate from scheduled results and timing.

**Dev and QA** should exercise every runnable selector through Fluent with known findings and clean input. Test cross-verse quotes, both sides of the rarity threshold, non-BMP and combining characters, zero/one/multiple fixes, deletion, undo, existing ignores and right-click behavior. Verify exact matching, user and project isolation, cancellation, occurrence exceptions and reapplication. Test chapter reopen, stale and overlapping responses, save bursts, manual refresh, timeout recovery, access denial and browser override isolation. Measure passage latency and full-project duration and resource use before tuning deadlines, intervals, stagger and concurrency.

**Product decisions** include layout, pending treatment, slider placement and persistence, whether Undo Ignore bypasses the cutoff, and production enablement order. Roll out tested selectors individually. Defer automatic corrections pending edit history and product review. Defer per-language settings until Wildebeest accepts them.
