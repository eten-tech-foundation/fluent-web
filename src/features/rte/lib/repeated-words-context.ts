import { createContext } from 'react';

import type { RepeatedWordHighlight } from '@/features/checks/checks.types';

/** What the drafting page tells its rich text editors about repeated words (#651). */
export interface RepeatedWordsContextValue {
  /** The chapter's flags, ignored ones included; the editors underline the active ones. */
  highlights: readonly RepeatedWordHighlight[];
}

export const NO_REPEATED_WORDS: RepeatedWordsContextValue = { highlights: [] };

/**
 * Handed down through context rather than props: Chapter View and every pericope box mount an
 * editor several components below the page that runs the check.
 */
export const RepeatedWordsContext = createContext<RepeatedWordsContextValue>(NO_REPEATED_WORDS);
