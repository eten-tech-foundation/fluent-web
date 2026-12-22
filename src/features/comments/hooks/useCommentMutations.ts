import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { NetworkError, networkErrorKey } from '@/lib/api-utils';

import {
  createCommentThread,
  deleteCommentItem,
  deleteCommentThread,
  reopenCommentThread,
  replyToCommentThread,
  resolveCommentThread,
} from '../comments.client';

import { commentKeys } from './useCommentQueries';

import type { CreateCommentThreadPayload } from '../comments.types';

export function useCommentMutations(
  chapterAssignmentId: number,
  currentUserId: number | undefined,
  onThreadCreated: (body: string) => void
) {
  const queryClient = useQueryClient();

  const invalidateComments = async () => {
    await queryClient.invalidateQueries({ queryKey: commentKeys.all });
  };

  const { t } = useTranslation();
  // The owner of a cross-chapter target can differ from the open chapter.
  // Refresh both after writes and after stale-stage or permission conflicts.
  const options = {
    networkMode: 'always' as const,
    onSuccess: invalidateComments,
    onError: (error: Error) => {
      toast.error(t('comments.saveError', 'Could not save the comment change.'), {
        description: error instanceof NetworkError ? t(networkErrorKey()) : error.message,
      });
      void invalidateComments();
    },
  };

  // The panel can unmount while a post is in flight. Track it across tabs
  // and clear the saved draft in the mutation itself, even with no observers.
  const mutationKey = [...commentKeys.all, 'create', chapterAssignmentId, currentUserId];
  const isCreatingThread = useIsMutating({ mutationKey }) > 0;
  const createThread = useMutation({
    mutationKey,
    mutationFn: (payload: CreateCommentThreadPayload) =>
      createCommentThread(chapterAssignmentId, payload),
    ...options,
    onSuccess: async (_, payload) => {
      onThreadCreated(payload.body);
      await invalidateComments();
    },
  });

  const replyToThread = useMutation({
    mutationFn: ({ threadId, body }: { threadId: number; body: string }) =>
      replyToCommentThread(threadId, body),
    ...options,
  });

  const resolveThread = useMutation({
    mutationFn: (threadId: number) => resolveCommentThread(threadId),
    ...options,
  });

  const reopenThread = useMutation({
    mutationFn: (threadId: number) => reopenCommentThread(threadId),
    ...options,
  });

  const deleteThread = useMutation({
    mutationFn: (threadId: number) => deleteCommentThread(threadId),
    ...options,
  });

  const deleteComment = useMutation({
    mutationFn: (commentId: number) => deleteCommentItem(commentId),
    ...options,
  });

  return {
    createThread,
    isCreatingThread,
    replyToThread,
    resolveThread,
    reopenThread,
    deleteThread,
    deleteComment,
  };
}
