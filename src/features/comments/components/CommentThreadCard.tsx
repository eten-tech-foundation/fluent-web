import React, { useEffect, useRef } from 'react';

import { CheckCheck, MessageSquare, MessagesSquare, Reply, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { formatShortDate } from '../lib/format-comment';

import { CommentItem } from './CommentItem';
import { ReplyComposer } from './ReplyComposer';

import type { CommentThread } from '../comments.types';

const threadActionClass =
  'text-primary hover:bg-accent hover:text-primary -ml-2 h-7 gap-1 px-2 text-[13px] font-semibold [&_svg]:size-3.5';

interface CommentThreadCardProps {
  thread: CommentThread;
  isReplying: boolean;
  isPendingReply?: boolean;
  highlighted?: boolean;
  targetLabel?: string;
  startedInLabel?: string;
  onStartReply: () => void;
  onCancelReply: () => void;
  onSubmitReply: (body: string) => Promise<void> | void;
  onResolve: () => void;
  onReopen: () => void;
  onRequestDeleteComment: (commentId: number) => void;
  onRequestDeleteThread: () => void;
}

export const CommentThreadCard: React.FC<CommentThreadCardProps> = ({
  thread,
  isReplying,
  isPendingReply = false,
  highlighted = false,
  targetLabel,
  startedInLabel,
  onStartReply,
  onCancelReply,
  onSubmitReply,
  onResolve,
  onReopen,
  onRequestDeleteComment,
  onRequestDeleteThread,
}) => {
  const { t, i18n } = useTranslation();
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (highlighted) {
      cardRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [highlighted]);

  const showResolveButton = !thread.isReadOnly && thread.status === 'open' && thread.canResolve;
  const showReopenButton = !thread.isReadOnly && thread.status === 'resolved' && thread.canReopen;
  const resolver = thread.resolvedBy?.displayName ?? t('comments.unknown', 'Unknown');
  const TargetIcon = thread.targetType === 'pericope' ? MessagesSquare : MessageSquare;

  return (
    <div
      ref={cardRef}
      className={cn(
        'space-y-2 rounded-lg border px-3 py-2.5 transition-shadow',
        thread.status === 'resolved' ? 'bg-muted' : 'bg-background',
        highlighted && 'ring-primary/50 ring-2'
      )}
      data-thread-id={thread.id}
    >
      {(targetLabel ?? startedInLabel) && (
        <div className='text-muted-foreground flex items-center justify-between gap-2 border-b pb-1.5 text-xs'>
          {targetLabel && (
            <span className='inline-flex items-center gap-1 font-medium'>
              <TargetIcon aria-hidden='true' className='h-3.5 w-3.5 shrink-0' />
              <span>{targetLabel}</span>
            </span>
          )}
          {startedInLabel && <span className='italic'>{startedInLabel}</span>}
        </div>
      )}

      {thread.status === 'left_open' && (
        <div>
          <span className='border-border bg-muted text-muted-foreground inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium'>
            {t('comments.leftOpen', 'Left open')}
          </span>
        </div>
      )}

      {thread.status === 'resolved' && thread.resolvedAt && (
        <div className='text-xs'>
          <span className='text-success inline-flex items-center gap-1.5 font-semibold'>
            <CheckCheck aria-hidden='true' className='h-3.5 w-3.5 shrink-0' />
            <span>
              {t('comments.resolvedBy', `Resolved by ${resolver}`, { name: resolver })},{' '}
              {formatShortDate(thread.resolvedAt, i18n.language)}
            </span>
          </span>
        </div>
      )}

      <CommentItem
        canDeleteThread={!thread.isReadOnly && thread.canDeleteThread}
        comment={thread.topLevelComment}
        isTopLevel={true}
        readOnly={thread.isReadOnly}
        showResolveButton={showResolveButton}
        onRequestDeleteComment={() => onRequestDeleteComment(thread.topLevelComment.id)}
        onRequestDeleteThread={onRequestDeleteThread}
        onResolve={onResolve}
      />

      {!thread.isReadOnly && thread.status === 'open' && thread.canReply && !isReplying && (
        <Button
          className={threadActionClass}
          size='sm'
          type='button'
          variant='ghost'
          onClick={onStartReply}
        >
          <Reply aria-hidden='true' />
          {t('comments.reply', 'Reply')}
        </Button>
      )}

      {thread.replies.length > 0 && (
        <div className='ml-3 space-y-2 border-l-2 pl-3'>
          {thread.replies.map(reply => (
            <CommentItem
              key={reply.id}
              comment={reply}
              isTopLevel={false}
              readOnly={thread.isReadOnly}
              onRequestDeleteComment={() => onRequestDeleteComment(reply.id)}
            />
          ))}
        </div>
      )}

      {!thread.isReadOnly && thread.status === 'open' && thread.canReply && isReplying && (
        <div className='ml-3 border-l-2 pl-3'>
          <ReplyComposer
            isPending={isPendingReply}
            onCancel={onCancelReply}
            onSubmit={onSubmitReply}
          />
        </div>
      )}
      {showReopenButton && (
        <Button
          className={threadActionClass}
          size='sm'
          type='button'
          variant='ghost'
          onClick={onReopen}
        >
          <RotateCcw aria-hidden='true' />
          {t('comments.reopen', 'Reopen')}
        </Button>
      )}
    </div>
  );
};
