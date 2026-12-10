import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
} from 'react';

import { toast } from 'sonner';

import type { RepeatedWordHighlight } from '@/features/checks/checks.types';
import { RepeatedWordMenu } from '@/features/checks/components/RepeatedWordMenu';
import { Logger } from '@/lib/services/logger';

import { EDITABLE_EDITOR_SELECTOR } from '../lib/editor-dom';
import {
  planRemoval,
  removeRepeatedWord,
  selectionWithinPair,
  type RepeatedWordMenuOpener,
} from '../lib/repeated-word-fixes';
import { repeatedWordAt } from '../lib/repeated-word-layout';
import { sameCheck, type RepeatedWordTracker } from '../lib/repeated-word-tracker';
import { RepeatedWordsContext } from '../lib/repeated-words-context';

import type { EditorRef } from '@eten-tech-foundation/platform-editor';

/**
 * A pause this long between wheel or touch events ends a scroll gesture. Trackpad momentum and a
 * swipe send one every frame or so for as long as they last.
 */
const GESTURE_PAUSE_MS = 150;

interface Opening {
  /** Every opening mounts a new menu, so it shows at its own pointer and acts on its own pair. */
  id: number;
  at: { x: number; y: number };
  /** When the right-click came, on the clock of `Event.timeStamp`. */
  openedAt: number;
  /** The flag it was opened on. */
  highlight: RepeatedWordHighlight;
  canRemove: boolean;
  /** The flags as they were then: when they change, the menu closes. */
  highlights: readonly RepeatedWordHighlight[];
}

interface Props {
  /** The editor's wrapper; the menu opens for right-clicks in its text. */
  containerRef: RefObject<HTMLElement | null>;
  editorRef: RefObject<EditorRef | null>;
  tracker: RepeatedWordTracker;
  readOnly: boolean;
  /** Set to the menu's opener, which the editor's `onContextMenuCapture` asks first. */
  openerRef: MutableRefObject<RepeatedWordMenuOpener | null>;
  /**
   * Runs something that may focus the editor as code, not as the translator: giving focus back,
   * and the removal, during which the editor focuses itself to show the caret.
   */
  withProgrammaticFocus: <T>(action: () => T) => T;
  /** Told when the menu opens, and when it and its dialog are both closed again. */
  onOpenChange?: (open: boolean) => void;
}

/**
 * The right-click menu on a flagged repeated word (#652), for one editor. On an underlined word,
 * with nothing selected or the selection on the pair, it opens at the pointer; anywhere else the
 * browser's menu stays. Its fixes act on the flag it was opened on, and only while that flag is
 * still one of the active flags as it was: the menu closes when the flags change (a check landing
 * while it is open) and when the text under it scrolls. It is rendered beside the editor's
 * wrapper, so its keys and clicks never reach the editor's handlers.
 */
export function RepeatedWordContextMenu({
  containerRef,
  editorRef,
  tracker,
  readOnly,
  openerRef,
  withProgrammaticFocus,
  onOpenChange,
}: Props) {
  const { highlights, actions } = useContext(RepeatedWordsContext);
  const [opening, setOpening] = useState<Opening | null>(null);
  const [open, setOpen] = useState(false);
  const openingsRef = useRef(0);

  const editorRoot = useCallback(
    () => containerRef.current?.querySelector<HTMLElement>(EDITABLE_EDITOR_SELECTOR) ?? null,
    [containerRef]
  );

  const openMenu = useCallback<RepeatedWordMenuOpener>(
    event => {
      const root = editorRoot();
      const editor = editorRef.current;
      if (readOnly || !actions || !root || !editor) return false;
      if (!(event.target instanceof Node) || !root.contains(event.target)) return false;
      const hit = repeatedWordAt(root, tracker, event.clientX, event.clientY);
      if (!hit || !selectionWithinPair(hit.found, document.getSelection())) return false;
      const { highlight } = hit.found;
      const canRemove =
        planRemoval(root, editor.getUsj(), tracker, highlight, { whenMenuOpens: true }) !== null;
      event.preventDefault();
      event.stopPropagation();
      openingsRef.current += 1;
      onOpenChange?.(true);
      setOpening({
        id: openingsRef.current,
        at: { x: event.clientX, y: event.clientY },
        openedAt: event.timeStamp,
        highlight,
        canRemove,
        highlights,
      });
      setOpen(true);
      return true;
    },
    [actions, editorRef, editorRoot, highlights, onOpenChange, readOnly, tracker]
  );

  useLayoutEffect(() => {
    openerRef.current = openMenu;
    return () => {
      openerRef.current = null;
    };
  }, [openerRef, openMenu]);

  // A check landed, or an occurrence was ignored in the panel: the flag it was opened on may be
  // gone or somewhere else now.
  useEffect(() => {
    if (open && opening && opening.highlights !== highlights) setOpen(false);
  }, [highlights, open, opening]);

  // When the translator's latest wheel or touch gesture began, on the clock of `Event.timeStamp`.
  const gestureRef = useRef({ startedAt: -Infinity, lastAt: -Infinity });
  useEffect(() => {
    const track = (event: Event) => {
      const gesture = gestureRef.current;
      if (event.timeStamp - gesture.lastAt > GESTURE_PAUSE_MS) gesture.startedAt = event.timeStamp;
      gesture.lastAt = event.timeStamp;
    };
    const options = { capture: true, passive: true };
    window.addEventListener('wheel', track, options);
    window.addEventListener('touchmove', track, options);
    return () => {
      window.removeEventListener('wheel', track, options);
      window.removeEventListener('touchmove', track, options);
    };
  }, []);

  // Like the editor's own menu, it closes when the translator scrolls the text under it away from
  // it: with a wheel or touch gesture begun after the right-click. A scroll already running then
  // goes on for a few frames and leaves it open: the app bringing up a box the click made active
  // (`scrollVerseToTop`), a smooth wheel scroll, trackpad momentum.
  useEffect(() => {
    if (!open || !opening) return;
    const { openedAt } = opening;
    const close = (event: Event) => {
      if (gestureRef.current.startedAt < openedAt) return;
      const root = editorRoot();
      const scrolled = event.target;
      if (scrolled === document || (scrolled instanceof Node && root && scrolled.contains(root))) {
        setOpen(false);
      }
    };
    window.addEventListener('scroll', close, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', close, { capture: true });
  }, [editorRoot, open, opening]);

  /** The flag the menu was opened on, while it is still an active flag from the same check. */
  const currentTarget = useCallback((): RepeatedWordHighlight | null => {
    if (!opening) return null;
    const placed = tracker
      .placed()
      .find(candidate => candidate.highlight.occurrenceKey === opening.highlight.occurrenceKey);
    return placed && sameCheck(placed.highlight, opening.highlight) ? placed.highlight : null;
  }, [opening, tracker]);

  const handleRemove = useCallback(() => {
    const root = editorRoot();
    const editor = editorRef.current;
    const target = currentTarget();
    const removed = withProgrammaticFocus(() => {
      try {
        return !!root && !!editor && !!target && removeRepeatedWord(editor, root, tracker, target);
      } catch (error) {
        Logger.logException(error, { context: 'Remove repeated word failed' });
        return false;
      }
    });
    if (!removed) toast.error('Could not remove the repeated word. Edit it in the text instead.');
  }, [currentTarget, editorRef, editorRoot, tracker, withProgrammaticFocus]);

  if (!actions || !opening) return null;
  const id = opening.id;
  const isCurrent = () => id === openingsRef.current;
  return (
    <RepeatedWordMenu
      key={id}
      at={opening.at}
      canIgnoreEverywhere={actions.canIgnoreEverywhere}
      canRemove={opening.canRemove}
      open={open}
      // A menu closing as a new one opens doesn't take the focus back, and isn't the last word.
      returnFocus={() => {
        if (isCurrent()) withProgrammaticFocus(() => editorRoot()?.focus({ preventScroll: true }));
      }}
      onClose={() => {
        if (isCurrent()) setOpen(false);
      }}
      // A rule for the word pair, not for this occurrence: it still holds if a check moved the
      // flag while the dialog was open.
      onIgnoreEverywhere={() => actions.ignoreEverywhere(opening.highlight.repeatedWord)}
      onIgnoreHere={() => {
        const target = currentTarget();
        if (target) actions.ignoreHere(target.occurrenceKey);
      }}
      onRemove={handleRemove}
      onSettled={() => {
        if (isCurrent()) onOpenChange?.(false);
      }}
    />
  );
}
