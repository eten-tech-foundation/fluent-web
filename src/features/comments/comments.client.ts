import { fetchOrNetworkError, parseErrorMessage, postJson } from '@/lib/api-utils';
import { config } from '@/lib/config';

import type {
  ChapterCommentsResponse,
  ChapterCommentSummaryResponse,
  CommentItem,
  CommentThread,
  CreateCommentThreadPayload,
} from './comments.types';

async function readResponse<T>(request: Promise<Response>, fallback: string): Promise<T> {
  const response = await request;
  if (!response.ok) return parseErrorMessage(response, fallback);
  return response.json() as Promise<T>;
}

function request(path: string, method: 'GET' | 'POST' | 'DELETE' = 'GET') {
  return fetchOrNetworkError(`${config.api.url}${path}`, { method, credentials: 'include' });
}

function chapterPath(assignmentId: number) {
  return `/chapter-assignments/${assignmentId}/comments`;
}

export function listChapterComments(assignmentId: number, stage?: string) {
  const query = stage ? `?${new URLSearchParams({ stage })}` : '';
  return readResponse<ChapterCommentsResponse>(
    request(chapterPath(assignmentId) + query),
    'Failed to load comments'
  );
}

export function getChapterCommentSummary(assignmentId: number) {
  return readResponse<ChapterCommentSummaryResponse>(
    request(`${chapterPath(assignmentId)}/summary`),
    'Failed to load comment summary'
  );
}

export function createCommentThread(assignmentId: number, payload: CreateCommentThreadPayload) {
  return readResponse<CommentThread>(
    postJson(config.api.url + chapterPath(assignmentId), payload),
    'Failed to post comment'
  );
}

export function replyToCommentThread(threadId: number, body: string) {
  return readResponse<CommentItem>(
    postJson(`${config.api.url}/comments/threads/${threadId}/replies`, { body }),
    'Failed to post reply'
  );
}

export function resolveCommentThread(threadId: number) {
  return readResponse<CommentThread>(
    request(`/comments/threads/${threadId}/resolve`, 'POST'),
    'Failed to resolve thread'
  );
}

export function reopenCommentThread(threadId: number) {
  return readResponse<CommentThread>(
    request(`/comments/threads/${threadId}/reopen`, 'POST'),
    'Failed to reopen thread'
  );
}

export function deleteCommentThread(threadId: number) {
  return readResponse<{ deleted: boolean; threadId: number }>(
    request(`/comments/threads/${threadId}`, 'DELETE'),
    'Failed to delete thread'
  );
}

export function deleteCommentItem(commentId: number) {
  return readResponse<{
    deleted: boolean;
    commentId: number;
    threadId: number;
    threadDeleted: boolean;
  }>(request(`/comments/${commentId}`, 'DELETE'), 'Failed to delete comment');
}
