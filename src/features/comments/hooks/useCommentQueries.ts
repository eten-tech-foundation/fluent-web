import { useQuery } from '@tanstack/react-query';

import { getChapterCommentSummary, listChapterComments } from '../comments.client';

export const commentKeys = {
  all: ['comments'] as const,
  summary: (chapterAssignmentId?: number) => ['comments', 'summary', chapterAssignmentId] as const,
  list: (chapterAssignmentId?: number, stage?: string) =>
    ['comments', 'list', chapterAssignmentId, stage ?? 'current'] as const,
};

export function useCommentSummary(chapterAssignmentId: number, enabled = true, viewerId?: number) {
  return useQuery({
    networkMode: 'always',
    retry: false,
    queryKey: [...commentKeys.summary(chapterAssignmentId), viewerId],
    queryFn: () => getChapterCommentSummary(chapterAssignmentId),
    enabled: Boolean(chapterAssignmentId) && enabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}

export function useChapterComments(
  chapterAssignmentId: number,
  stage?: string,
  enabled = true,
  viewerId?: number
) {
  return useQuery({
    networkMode: 'always',
    retry: false,
    queryKey: [...commentKeys.list(chapterAssignmentId, stage), viewerId],
    queryFn: () => listChapterComments(chapterAssignmentId, stage),
    enabled: Boolean(chapterAssignmentId) && enabled,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });
}
