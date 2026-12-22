import { http, HttpResponse } from 'msw';

import { config } from '@/lib/config';

const authUrl = config.api.auth_url;

/**
 * Default request handlers. Kept intentionally small — most tests register
 * their own handlers with `server.use(...)`. The defaults just keep the app
 * from exploding on the common session probe.
 */
export const handlers = [
  // better-auth session check defaults to "not signed in".
  http.get(`${authUrl}/get-session`, () => HttpResponse.json(null)),
  http.get(`${config.api.url}/verse-audio`, () =>
    HttpResponse.json({ items: [], hasConflict: false })
  ),
  http.get(`${config.api.url}/chapter-assignments/:id/comments/summary`, ({ params }) =>
    HttpResponse.json({
      chapterAssignmentId: Number(params.id) || 1,
      projectUnitId: 1,
      bookId: 1,
      bookName: 'Genesis',
      chapterNumber: 1,
      currentStage: { id: 'peer_check', label: 'Peer Check' },
      openThreadCount: 0,
      byVerse: {},
      byAdjacentVerse: {},
      byPericope: {},
      canComment: true,
      adjacentChapterCommentability: {},
    })
  ),
  http.get(`${config.api.url}/chapter-assignments/:id/comments`, ({ params }) =>
    HttpResponse.json({
      chapterAssignmentId: Number(params.id) || 1,
      projectUnitId: 1,
      bookId: 1,
      bookName: 'Genesis',
      bookCode: 'GEN',
      chapterNumber: 1,
      currentStage: { id: 'peer_check', label: 'Peer Check' },
      selectedStage: { id: 'peer_check', label: 'Peer Check', isCurrent: true },
      canComment: true,
      openThreadCount: 0,
      stages: [
        {
          id: 'peer_check',
          label: 'Peer Check',
          position: 0,
          isCurrent: true,
          threadCount: 0,
          openThreadCount: 0,
        },
      ],
      threads: [],
      adjacentThreads: [],
      chapterCommentability: { '1': true },
    })
  ),
];
