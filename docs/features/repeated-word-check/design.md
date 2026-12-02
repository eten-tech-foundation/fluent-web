# Repeated words in the rich text editor

Status: built for [#651](https://github.com/eten-tech-foundation/fluent-web/issues/651).
[`highlight-in-verse-suggestion.md`](highlight-in-verse-suggestion.md) weighed this against the
plain textarea; the rich text editor in Pericope View and Chapter View settled it. Verse View
still uses a textarea and shows no underlines.

## What the translator sees

Each active repeated-word flag gets a wavy underline, 2px thick in `--warning` (`#e48f06`), under
both words of the pair. Ignored occurrences have none. The underlines come from the same check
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
  active verse outline is drawn. Nothing reaches USJ, the saved verse rows, the USFM export or the
  undo history, and the pointer goes through the layer to the text. The layer reads the flags from
  context itself, so a new check redraws it without re-rendering the editor.
- `RepeatedWordTracker` (`src/features/rte/lib/`) follows each flag's words through every change
  the editor commits (`handleUsjChange` and every reload call `track`, which never throws, so it
  can't hold up a save). Each change is a character diff (`textChanges`), and so is the step from
  the checked text to the current text when a result lands, after a remount or on a switch between
  views, so edits made in several places stay apart. Text typed before a word moves it, text typed
  after it doesn't, and an edit inside it changes it. A word that grew at an edge by what was
  typed is followed whole; a word deleted, replaced, split or joined to its neighbour (taking in
  text that was already there) ends the flag. Every span is one whole word as Greek Room splits
  words, and `placed()` drops a pair that isn't, so an underline never covers a space or another
  word. When a verse reads as checked again (an undo, say), the flags take the check's own
  offsets again. Past 200 inserted and deleted characters between two versions of a verse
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
