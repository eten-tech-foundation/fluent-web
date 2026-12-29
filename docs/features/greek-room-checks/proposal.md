# Greek Room checks in Fluent

Add Wildebeest checks for characters, scripts and punctuation to Fluent’s existing **Checks** tab. Use the same finding format for these checks and Repeated Words so translators can review what each check flagged, apply a suggested correction when available or ignore a finding.

## TL;DR

- Choose one layout for the **Checks** tab. **Layout A** groups findings by check type. **Layout B** groups the same findings by verse and is recommended because translators can review everything flagged in a verse before moving on. The choice is open.
- Check the current chapter on entry and after each successful auto-save. Saving never waits for checks.
- With no applicable saved results, opening **Checks** or completing a successful save starts the initial [project-wide rare-character scan](#project-wide-refresh), whichever comes first. Later scans follow the minimum interval or run when a translator selects **Refresh checks**. The next drafting session picks up an overdue refresh.
- Mark existing rare-character findings **Awaiting refresh** when their verses change. Below 50,000 characters, **Insufficient text** replaces older rare-character findings and the checks stay in the same order.
- `fluent-api` calls `fluent-ai` directly without a checks queue in either service. When all slots are busy, TanStack Query retries in the browser with exponential backoff.

## How the Checks tab could be organized

- **Layout A groups by check type.** Each check has its own expandable section, so a translator can review one kind of issue at a time. In Psalm 19, the lookalike letter and the misplaced space in verse 4 appear in separate sections. This extends the [current accordion](https://github.com/eten-tech-foundation/fluent-web/blob/f8e8e70/src/features/checks/components/ChecksPanel.tsx).
- **Layout B groups by verse.** Each expandable section holds the findings for one verse. The letter and spacing findings are together under **Verse 4**, so the translator can review them in context and continue through the chapter in reading order.

Both layouts offer the same checks and actions, with **Show Ignored** and **Undo Ignore** below active findings. The examples also show a saved rare-character finding marked **Awaiting refresh** after its verse changed, and how **Minimum severity** can hide lower-severity findings.

### Product decisions for this review

- **Choose the layout.** Should the tab group findings by verse as recommended, or by check type?
- Is **Awaiting refresh** the right label for a finding from an older version of a verse?
- Where should the **Minimum severity** slider go, and should Fluent remember the setting?
- Should **Undo Ignore** make a restored finding visible when it falls below the cutoff? Engineering should confirm how the interaction works before it is enabled.
- In what order should the checks be enabled in production?

The Psalm 19 mockups use Greek Room output. The mixed-script finding in verse 4 comes from the command-line tool. It illustrates the proposed display. In Fluent, Mixed Scripts stays unavailable until it passes the [Python integration checks](#verifying-the-python-integration).

<details>
<summary>Psalm 19 layout comparison (current panel, A by check type, B by verse)</summary>

**Current Checks tab in the Psalm 19 example.** The Repeated Words section shows “the the” in verse 1, with the pair underlined in the draft.

![Current Repeated Words panel with the repeated pair underlined in verse 1](./fluent-checks-before.png)

**Layout A groups by check type.** Verse 4 appears twice, once in the **Script** section and once in the **Punctuation** spacing section.

![Layout A groups findings by check, with separate sections for the script and comma spacing findings in verse 4](./fluent-checks-layout-a.png)

**Layout B groups by verse (recommended).** A single **Verse 4** heading contains both findings. The punctuation finding under **Verse 7** shows two correction choices.

![Layout B groups both findings under verse 4 and offers two punctuation fixes in verse 7](./fluent-checks-layout-b.png)

</details>

<details>
<summary>Ignored findings and minimum severity (features shared by both layouts)</summary>

These are separate examples using layout B. For new checks, **Ignore Everywhere** creates a personal rule for the current project. For Repeated Words, it applies across projects for that user.

**Show Ignored in layout B.** Below the active findings, verse 7 shows a match from a project ignore rule with **Undo Ignore** and **Stop ignoring in project**. The ignore in verse 11 applies only to that occurrence of the repeated pair.

![Show Ignored reveals a project rule in verse 7 and a single ignored pair in verse 11](./fluent-checks-ignored.png)

**Minimum severity at 0.6 in layout B.** The slider sits at the bottom. Verse 1’s repeated pair is hidden from the panel and loses its underline in the draft. Verse 4’s spacing finding stays visible.

![A minimum severity of 0.6 hides the repeated pair in verse 1 and retains the spacing issue in verse 4](./fluent-checks-severity.png)

</details>

Derive Wildebeest headings from `check`. When supplied, list `scripts` and emphasize the `minorityScriptSpan` in the excerpt. Each correction compares `orig` with a returned `substitute`. Display spaces as ␣ and show Unicode values for single-character substitutions so lookalikes are distinguishable. Check-specific names, explanations and advice would require separate review.

Show **Last corpus refresh** and **Refresh checks** when corpus checks are selected. Verse 10 illustrates a saved finding for “gøld” after the translator changed it to “gold”. Show the checked excerpt muted with **Awaiting refresh**, no underline, no active dot contribution and no correction. Keep findings visible for verses that still match. An edited verse with no previous finding gets no per-verse warning. Any new rare-character findings appear after the next scan.

**Minimum severity** at the bottom filters the panel, chapter dot and underlines together, without rerunning checks. Start at the deployment default or **All** if unset. A later project preference could override that default. A cutoff of 0.6 includes spacing at 0.6 and hides suspicious repeated pairs at 0.5. Correction confidence belongs to each option.

## Running the checks

The reference baseline is [Greek Room at `e277571`](https://github.com/BibleNLP/greek-room/tree/e277571/greekroom) (format `0.0.4`). When upgrading [fluent-ai’s locked dependency](https://github.com/eten-tech-foundation/fluent-ai/blob/42e90a2/uv.lock) from 0.0.20, pin the exact revision and test it through Python before enabling checks. Add a shared endpoint alongside the existing Repeated Words route so older clients keep working during migration.

| Scope | Input and timing | Proposed checks |
| --- | --- | --- |
| Passage | Current editor chapter on entry and after each successful auto-save | Owl Repeated Words, Wildebeest encoding, suspicious characters, mixed scripts, punctuation spacing, unexpected punctuation, clusters and unpaired delimiters |
| Corpus | Consistent snapshot of the saved translation when an automatic or manual refresh starts | Wildebeest rare characters |

Send ordered verse records with unique IDs. A chapter lets paired punctuation match across verses, though quotations spanning chapters can still be flagged.

1. `fluent-web` sends the project unit, selected check IDs and, for passage checks, the current verses. Skip empty drafts and read-only views.
2. `fluent-api` resolves the owning project and enforces [AI tools permission and project access](https://github.com/eten-tech-foundation/fluent-api/blob/12e71cd2/src/domains/ai-tools/ai-tools.route.ts) on requests and result reads. It validates selector scope and supplies project context, target language code and any saved corpus.
3. `fluent-api` calls `fluent-ai` directly for both scopes. Neither service queues checks. `fluent-ai` calls Owl’s `check_mcp` and Wildebeest’s `wb_check.check()` separately as selected. Keep Greek Room’s JSON-RPC internal and return validated findings inline in Fluent’s existing job envelope. Report failed calls separately so successful checks remain usable.

### When the service is busy

Limit concurrent checks in `fluent-ai` and reserve capacity for passage checks. Run each accepted batch in an isolated process. At the hard timeout, stop the process and wait for it to exit before releasing its slot.

When no slot is available, `fluent-ai` immediately returns HTTP `503` with `Retry-After`. `fluent-api` passes both through. For these refusals, TanStack Query in `fluent-web` doubles the delay between attempts up to a cap. Honor a longer `Retry-After` and add a small random delay to spread retries apart. Keep checks pending during retries, cancel superseded requests and show a refresh error when the retry limit is reached.

### Verifying the Python integration

Keep Unexpected Punctuation and Mixed Scripts unavailable in Fluent on the reference baseline. Enable each independently once its examples pass through `wb_check.check()` on the pinned revision.

**Unexpected Punctuation (`punctuation:unexpected`).** Run it alongside the punctuation cluster check on `Try | this,.`. Verify that Fluent receives both the `|` and `,.` findings. For `शब्द|`, verify the danda suggestion (`।`). Map `punctuation:repair:vertical line:danda` to the unexpected punctuation selector and preserve the full check ID.

**Mixed Scripts (`script`).** Use a fresh `TextCorpus` for each chapter so only that chapter determines the dominant script. In `Light аnd day`, verify the word span `[6,9)`, the `minorityScriptSpan` covering the Cyrillic “а” at `[6,7)` and the suggested replacement `and` with a Latin “a”.

**Repeated Words.** Treat a missing `result` as `[]` only for an otherwise valid, error-free Owl `0.0.4` response matching the request. Surface errors and malformed responses as failures.

**Rare Character.** Return **Insufficient text** when the batch’s `TextCorpus.total_char_count` is below 50,000. Reserve a clean result for completed analysis.

## Project-wide refresh

When a project has no applicable saved corpus results, the next opening of **Checks** or the next successful save triggers the initial scan, whichever happens first. This also applies to existing projects. Scan the saved translation and reuse the stored result across drafting sessions.

For later scans, the first save since the last snapshot makes a refresh pending. If the minimum interval since the last successful refresh has elapsed, the refresh is eligible at that save. Otherwise it becomes eligible when the interval ends. `fluent-web` adds a small project-specific delay to spread requests across projects. Further saves join the same refresh without moving the deadline. **Refresh checks** bypasses the interval and delay, subject to available capacity.

On opening or resuming the editor, `fluent-web` reads the last completion time and outstanding changes from `fluent-api`. If no editor is open when a refresh falls due, the next drafting session requests it immediately. Before starting, `fluent-api` rechecks whether an automatic refresh is due and allows only one refresh per project across tabs, users and API instances. If another translator already completed the same automatic refresh, return its results. Saves after capture remain pending for the next refresh.

Use a fresh [TextCorpus](https://github.com/BibleNLP/greek-room/blob/e277571/greekroom/README.md#L205-L216) per batch because checks mutate it. Publish the latest complete batch atomically in `fluent-api`, keyed by project, selector set and check version. Retain unfiltered findings, options, completion time and checked-text identities for every covered verse, including clean verses. Return only the requested chapter with checked excerpts in the refresh response.

Show pending, insufficient and error states distinctly. **Insufficient text** is a valid scan outcome. Store it and show it in place of any previous Rare Character findings, using the same display as when the first scan finds too little text. Keep the checks in the same order. On failure retain the previous batch and timestamp.

## Editing and ignores

Preserve [each finding’s](https://github.com/BibleNLP/greek-room/blob/e277571/greekroom/README.md#L124-L156) selector, specific `check`, `sntId`, `orig`, spans, severity, check metadata and every `actionMenu` substitute and confidence. Verse 7’s `,.` offers both `.` and `,`. An empty substitute deletes the span. Show no correction control when there are no options, as with the rare character in verse 10.

Extend the Chapter and Pericope overlay beyond word pairs. Convert Wildebeest’s half-open Unicode code-point spans to UTF-16 editor positions. Before applying a choice, verify editability, checked verse identity, bounds and exact original text. Reject ambiguous spans. Use normal editor undo and auto-save. Verse view uses the panel.

Owl uses offsets in lowercased text. In `İ the the!`, lowercasing expands `İ` by one code point. Applying `[3,10)` directly to the original text selects `he the!` even though it matches `orig`. Preserve Fluent’s [pair lookup](https://github.com/eten-tech-foundation/fluent-web/blob/f8e8e70/src/features/checks/highlight/repeated-pair.ts) using `repeatedWord` and the lowercased start offset. Underline only verified whole pairs, track them through edits and revalidate before removal. Keep all [right-click actions](https://github.com/eten-tech-foundation/fluent-web/issues/652).

### Ignore Everywhere

For all new checks, save a personal rule in the current project matching the full `check` ID and exact `orig` text. Preserve case, whitespace and Unicode sequences. In verse 4, ignoring `␣,` leaves plain commas and other checks untouched. Confirm the text, check and project before saving. Omit the action if either field is missing or empty, or the finding awaits refresh.

Keep [Repeated Words](https://github.com/eten-tech-foundation/fluent-web/blob/f8e8e70/src/features/checks/hooks/useResolvedFindings.ts) cross-project for that user, with its normalized pairs and verse/pair/ordinal keys. In both cases, occurrence overrides take precedence over broader rules and then the `legitimate` default. Under **Show Ignored**, **Undo Ignore** restores one match. Reapplying **Ignore Everywhere** clears that exception. **Stop ignoring in project** removes the broader rule for a new check. Apply changes immediately to cached findings.

Before first display, match the current chapter visit, selection, checked text and loaded suppression rules. Discard superseded passage replies. Reopening after auto-save must [never flash resolved findings](https://github.com/eten-tech-foundation/fluent-web/issues/278#issuecomment-5506769053) in the panel, dot or underlines.

## Configuration and release

`fluent-api` should give the editor a list of individual checks, including those turned off by default. For each check, the list should answer three questions.

- **What text does it need?** Specify either the current chapter (passage) or the whole saved translation (corpus).
- **Can Fluent run it?** The API rejects requests for unavailable checks, even if a tester tries to turn one on.
- **Is it on by default?** Each deployment has separate default lists for chapter checks and project-wide scans. Testers can try an available check before it is on by default.

Use individual check IDs in both the default lists and requests. For a chapter, the API can accept `GreekRoom:Wildebeest:character:suspicious` to check for suspicious characters. It must reject the broader ID `GreekRoom:Wildebeest:character` because that would also run **Rare Character**, which needs the whole project.

Keep the existing `repeatedWordCheck` feature flag for Repeated Words. Show the **Checks** tab whenever at least one check is enabled.

Fluent will initially specify how much text each check needs. Ask Greek Room to publish those requirements for each library version so Fluent can verify its list when upgrading.

Group checks by passage and corpus on [`/debug`](https://github.com/eten-tech-foundation/fluent-web/blob/f8e8e70/src/features/flags/FeatureFlagsDiagnostics.tsx). Reuse the **Published** and **Effective** columns and per-check radio groups with **Default (from API)**, **Force on** and **Force off**. Default clears one browser override. **Reset all to default** clears all overrides. Overrides affect only passage requests and manual refreshes. Automatic refreshes use deployment defaults. Keep preview batches separate from automatic results and timing.

**Dev and QA** should exercise every runnable selector through Fluent with known findings and clean input. Test cross-verse quotes, both sides of the rarity threshold, non-BMP and combining characters, zero/one/multiple fixes, deletion, undo, existing ignores and right-click behavior. Verify exact matching, user and project isolation, cancellation, occurrence exceptions and reapplication. Test chapter reopen, stale and overlapping responses, save bursts, manual refresh, timeout recovery, access denial and browser override isolation.

Test initial scans with **Checks** opened first and with a successful save first. Verify that overlapping requests from multiple translators start one scan and that the next session reuses the result. Test projects that start below 50,000 characters and projects that fall below the cutoff after reporting rare-character findings. Both should show **Insufficient text** in the same check order and clear any older rare-character findings. Verify that editing a verse with no prior rare-character finding shows no per-verse corpus warning and that any new rare-character findings appear after the next scan. Verify that reopening an overdue project triggers a refresh.

Force capacity refusals and verify `Retry-After`, exponential backoff, cancellation and retry exhaustion. Verify that failures preserve the last completed results and timestamp. Measure passage latency and full-project duration and resource use before tuning deadlines, intervals, stagger and concurrency.

Roll out tested selectors individually. Defer automatic corrections pending edit history and product review. Defer per-language settings until Wildebeest accepts them.
