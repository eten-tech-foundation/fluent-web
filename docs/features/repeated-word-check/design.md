# Repeated words in the rich text editor

Status: built for [#651](https://github.com/eten-tech-foundation/fluent-web/issues/651), and the
right-click menu for [#652](https://github.com/eten-tech-foundation/fluent-web/issues/652).
[`highlight-in-verse-suggestion.md`](highlight-in-verse-suggestion.md) weighed this against the
plain textarea; the rich text editor in Pericope View and Chapter View settled it. Verse View
still uses a textarea and shows no underlines.

## What the translator sees

Each active repeated-word flag gets a wavy underline, 2px thick in `--warning` (`#e48f06`), under
both words of the pair. Ignored occurrences have none. The wave sits just under the baseline, the
way Google Docs draws its spelling underline, so it stays clear of the line below in every script
(QA found it touching the next line of Kannada in Firefox). The underlines come from the same check
result and the same suppression cascade as the Checks panel, so they change when the panel does:
on each auto-save, and at once when an occurrence is ignored or "Undo Ignore" brings it back.

While the check after an auto-save runs, the panel and the underlines keep the result of the check
that settled last (placeholder data in `useRepeatedWordsCheck`). Only a success is kept: after a
failed check, or once the check stopped running because every verse was emptied, there is nothing
to keep, so findings the panel already dropped never come back. Each visit to a chapter has its
own results (a `visit` in the query key), so coming back within the cache's lifetime never shows
the earlier visit's findings as current. A `generation` in the key moves on whenever the check
stops running, so once every verse is emptied the panel and the underlines show nothing at once,
not only after the next auto-save, and a check that was still running then settles under a key
nothing reads.

An underline stays on its words while the translator types elsewhere in the verse. When the words
themselves are edited so they no longer repeat, the underline stays on them, and only them, until
the next auto-save's check drops the flag. A word edited at its edge ("the" typed into "then") is
underlined whole; a word that can't be followed exactly drops the flag until the next check.

## How it is built

- `useRepeatedWordHighlights` (`src/features/checks/hooks/`) turns each finding, active or
  ignored, into its two words in the verse text it was checked against. `locateRepeatedPair`
  works the pair out the way Greek Room does (`owl/repeated_words.py`,
  `check_for_repeated_words_in_line`): words are letters with their combining marks, joined
  inside a word only by an ASCII apostrophe, a ZWNJ or a ZWJ (a hyphen, a digit or `’` ends a
  word); two words in a row are a pair when they read the same lowercased, with no other Unicode
  normalization, and only separators and punctuation stand between them. Greek Room counts
  `start_position` in code points of the lowercased verse, which can be longer than the verse
  ("İ" lowercases to two code points), so a finding is the pair that starts there with that
  `repeated_word`. A finding that matches no pair gets no underline rather than a guess.
  `DraftingUI` hands the list to the editors through `RepeatedWordsContext`.
- Platform-editor 0.8.15 can mark text with `setAnnotation`, but every annotation update is a
  Lexical update that lands in the undo history, and annotations set before the first load are
  lost. scripture-editors fixed both
  ([#531](https://github.com/eten-tech-foundation/scripture-editors/pull/531),
  [#553](https://github.com/eten-tech-foundation/scripture-editors/pull/553)), but no
  platform-editor release has them yet. So the editor's document is never touched:
  `RepeatedWordUnderlines` draws SVG waves in a layer beside the editor's content, the way the
  active verse outline is drawn. Each wave hangs 1px under the baseline, found as the top of the
  word's client rect plus the ascent of its element's font (`fontBoundingBoxAscent` from an
  `OffscreenCanvas`). That holds in Chromium and Firefox for every script; the bottom of the rect
  does not, since Firefox grows it to fit a fallback font's descent. Nothing reaches USJ, the saved verse rows, the USFM export or the
  undo history, and the pointer goes through the layer to the text. The layer reads the flags from
  context itself, so a new check redraws it without re-rendering the editor.
- `RepeatedWordTracker` (`src/features/rte/lib/`) follows each flag's words through every change
  the editor commits (`handleUsjChange` and every reload call `track`, which never throws, so it
  can't hold up a save). Each change is a character diff (`textChanges`), and so is the step from
  the checked text to the current text when a result lands, after a remount or on a switch between
  views, so edits made in several places stay apart. Text typed before a word moves it, text typed
  after it doesn't, and an edit inside it changes it. A word that grew at an edge by what was
  typed is followed whole; a word deleted, replaced, split or joined to its neighbour (taking in
  text that was already there) ends the flag. So does the same text typed or deleted next to a
  word when that leaves which word is which unknown ("the " pasted before "the the"): such an
  edit reads the same anywhere along the same text, so the tracker moves it as early and as late
  as it can without cutting into a word, and both must carry the words to the same place. Every
  span is one whole word as Greek Room splits
  words, and `placed()` drops a pair that isn't, so an underline never covers a space or another
  word. When a verse reads as checked again (an undo, say), the flags take the check's own
  offsets again, unless an edit known exactly (Remove repeated word) took it there. Past 200
  inserted and deleted characters between two versions of a verse
  (`MAX_EDIT_DISTANCE`, a pasted rewrite, say) the diff stops looking for separate changes and
  takes everything from the first change to the last as one, so the flags in that stretch drop
  until the next check.
- `readVerseTexts` reads each verse's text off the editor's DOM as the save path gets it:
  platform-editor's USJ export (`editor-usj.adaptor.ts`) keeps a lone space and leaves out caret
  hosts (zero-width spaces), the NBSP of an empty character marker, attribute text and the NBSP
  that starts a character marker's text; `usjToPericopeVerses` reads only the editor's own
  paragraphs, trims each verse's words per paragraph and joins them with one space, leaves heading
  text out but reads a verse nested in a heading, parses verse numbers with `parseInt` (`3-4` is
  verse 3) and leaves notes out. `src/features/rte/lib/verse-text-dom.test.tsx` checks it against
  the USJ `onUsjChange` delivers after a real edit. One exception: markers the editor doesn't
  know (`\ref`, say) are hidden `unknown` elements whose type the DOM doesn't keep, so their
  text is left out, while the save path keeps it unless the type is one it leaves out. The
  difference is carried like any other change: underlines around it shift or drop, never land
  on other words. The DOM can be a step ahead of the committed
  document (a composition, say), so the words are carried across that step with the same diff. The
  layer redraws on DOM mutations, resizes and font loads, and reads the DOM's text again only when
  that text changed.
- `repeatedWordAt` finds the flag and the word under a pointer from the same ranges, for the
  right-click menu in #652. A word box that holds the point wins; the strip under a word, where its
  underline is drawn, counts only when the point is on no text, so a word on the next line is
  never taken for the one above it.

## Right-click menu

Built for [#652](https://github.com/eten-tech-foundation/fluent-web/issues/652). Left click
places the caret, so the fixes are on the right button.

- A right-click on an underlined word opens the app's dropdown menu at the pointer
  (`RepeatedWordMenu`, `src/features/checks/components/`), when nothing is selected or the
  selection is on one or both words of that pair (whitespace at its edges doesn't count, so the
  second word selected by a double-click qualifies; Firefox can hold a selection in several
  ranges, and every one must be on the pair). Anywhere else, with a selection reaching past the
  pair, or with one of only what stands between the words (a space, a comma), which takes in
  neither word, the event is left alone and the browser shows its own menu, Copy and Paste
  included; so does any error while the menu opens. `RepeatedWordContextMenu` (`src/features/rte/components/`) decides,
  with `repeatedWordAt` and `selectionWithinPair`, and mounts a new menu for every opening, so
  a right-click on another flag while one is open shows it there.
- The menu offers Remove repeated word, Ignore Here and Ignore Everywhere, the last one only when
  the Checks panel offers it. It closes on a choice, on Escape, on a click outside it, when the
  translator scrolls the text under it (a wheel or touch gesture begun after the right-click; a
  scroll already running then, such as the app bringing up a box the click made active, a smooth
  wheel scroll or trackpad momentum, leaves it open), and when the flags change (a check
  landing while it is open), so it never acts on a flag that has moved; every fix first checks
  that the flag is still one of the active flags from the same check. Only the primary button chooses an item, so letting go of
  the right button over the menu (macOS and Linux open it as the button goes down) chooses
  nothing.
- Ignore Here and Ignore Everywhere call the panel's own actions (`useSuppressions`), and
  Ignore Everywhere asks first with the panel's dialog (`IgnoreEverywhereDialog`). The cascade
  changes at once, so the underlines do too. The dialog has no trigger of its own, so each opener
  says where focus goes when it closes: back into the text from the menu, back to the row's
  Ignore Everywhere button in the panel.
- What the menu runs focuses the editor the way code does: giving focus back as it closes, and
  Remove, during which the editor focuses itself to show the caret it moved (Firefox does it
  every time). In Pericope View that focus doesn't make the box the active one and the page
  doesn't scroll, so Remove in a box below the active one leaves both boxes as they were.
  Opening the menu isn't leaving the box either, so a rebuild waiting for the translator to
  leave it keeps waiting (and the undo history stays), and one that comes up while the menu is
  open waits as well.
- Remove repeated word deletes the second word and the space before it; when the word starts a
  paragraph, the word and the space after it, so no paragraph is merged. It is offered only when
  both words are still whole words reading the same (lowercased, as Greek Room compares them)
  with only whitespace between them, and when the stretch is one run of the document's
  characters in one paragraph: a word alone on its line (deleting it would leave an empty
  line), a note between the words (on the same line, or ending the line before the one the
  second word starts), or letters typed against a word disable it.
  `removeRepeatedWord` (`src/features/rte/lib/repeated-word-fixes.ts`) deletes through
  `applyUpdate` with a local delta, the way the editor's paragraph edits do
  (`structural-edits.ts`): one undo step, reported through `onUsjChange` and saved like any
  edit. The offsets come from USJ (`usjVerseTexts`, which reads each verse exactly as
  `usjToPericopeVerses` does and keeps each character's delta offset and USJ point) and must
  match the same point counted on the DOM the way `applyUpdate` walks the document; when they
  disagree (text the export leaves out, such as an NBSP starting a character marker, sitting
  before the word) the item is disabled rather than risking other text.
- Before the delta the caret goes where the deleted stretch starts (`setSelection` with that
  USJ point). The editor keeps its selection through a delta by offset, so a caret the
  right-click left inside the word, or the word a double-click selected, would otherwise end up
  in the next word once the text before it got shorter, and the next key would land there or
  replace part of it. `setSelection` does nothing with a point the editor can't map, so the
  caret is read back first, and when it isn't there nothing is deleted. After the delta it is
  checked again: at the start of a line the delta can leave the editor's selection at the top
  of the document (it does in jsdom; Chromium and Firefox kept it on the line), so it goes back
  to where the word was, read off the document as it is now. Neither move scrolls anything: where the page and the
  boxes around the editor were scrolled is put back. After Remove nothing is selected and the
  caret sits where the word was; if it can't be put there, the removal is taken back.
- After the delta, or an error in it, the document is compared with the plan: this verse's text
  and paragraph markers, every other verse's saved row, and how many paragraphs, verse numbers,
  notes and other markers it holds. When they differ and the text changed, one undo takes the
  change back; either way the translator is told with a toast that the word couldn't be
  removed. Should that undo take back something else instead (the editor never recorded the
  change), redo puts it back, and the document is checked against the one before the delta
  each time. Undo and redo commit later, so the document is read after a flush. That undo
  leaves the change on the editor's redo stack, since Editorial 0.8.15 has no way to clear it,
  so Ctrl+Y would bring it back. The tracker follows the deletion exactly, so the pair's
  underline goes at once, and in "the the the" no underline is left on the words that remain
  until the next check flags them.
