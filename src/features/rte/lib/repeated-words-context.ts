import { createContext } from 'react';

import type { RepeatedWordHighlight } from '@/features/checks/checks.types';

/** The fixes the editor's right-click menu offers (#652): the Checks panel's own actions. */
export interface RepeatedWordActions {
  /** "Ignore Here": ignore this occurrence. */
  ignoreHere: (occurrenceKey: string) => void;
  /** "Ignore Everywhere", once the translator has confirmed it: ignore the pair everywhere. */
  ignoreEverywhere: (repeatedWord: string) => void;
  /** Whether "Ignore Everywhere" is offered, as in the Checks panel (W8). */
  canIgnoreEverywhere: boolean;
}

/** What the drafting page tells its rich text editors about repeated words (#651). */
export interface RepeatedWordsContextValue {
  /** The chapter's flags, ignored ones included; the editors underline the active ones. */
  highlights: readonly RepeatedWordHighlight[];
  /** The right-click menu's fixes; without them, a right-click keeps the browser's menu. */
  actions?: RepeatedWordActions;
}

export const NO_REPEATED_WORDS: RepeatedWordsContextValue = { highlights: [] };

/**
 * Handed down through context rather than props: Chapter View and every pericope box mount an
 * editor several components below the page that runs the check.
 */
export const RepeatedWordsContext = createContext<RepeatedWordsContextValue>(NO_REPEATED_WORDS);
