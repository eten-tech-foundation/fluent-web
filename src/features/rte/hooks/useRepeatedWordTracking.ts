import { useCallback, useState } from 'react';

import { Logger } from '@/lib/services/logger';

import { RepeatedWordTracker, type DocumentVerse } from '../lib/repeated-word-tracker';

/**
 * The tracker following one editor's repeated-word flags through its edits (#651). The editor
 * calls `track` with its verses after every change it commits and after every reload,
 * synchronously, so the underlines are placed for the text the DOM is about to show. `track` sits
 * in the save path, so it never throws: should following the text ever fail, the underlines are
 * dropped until the next check rather than the edit being lost.
 */
export function useRepeatedWordTracking(initialVerses: readonly DocumentVerse[]) {
  const [tracker] = useState(() => new RepeatedWordTracker(initialVerses));

  const track = useCallback(
    (verses: readonly DocumentVerse[]) => {
      try {
        tracker.setDocument(verses);
      } catch (error) {
        tracker.clear();
        Logger.logException(error, { context: 'Following repeated-word flags failed' });
      }
    },
    [tracker]
  );

  return { tracker, track };
}
