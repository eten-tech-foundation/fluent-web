import React, { useLayoutEffect, useRef, useState } from 'react';

import { Check, EllipsisVertical, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import AudioPlayer from '@/features/audio/components/AudioPlayer';
import { cn } from '@/lib/utils';

import { CommentHeader } from './CommentHeader';

import type { CommentItem as CommentItemType } from '../comments.types';

interface CommentItemProps {
  comment: CommentItemType;
  readOnly?: boolean;
  isTopLevel?: boolean;
  showResolveButton?: boolean;
  canDeleteThread?: boolean;
  onResolve?: () => void;
  onRequestDeleteComment?: () => void;
  onRequestDeleteThread?: () => void;
}

export const CommentItem: React.FC<CommentItemProps> = ({
  comment,
  isTopLevel = false,
  readOnly = false,
  showResolveButton = false,
  canDeleteThread = false,
  onResolve,
  onRequestDeleteComment,
  onRequestDeleteThread,
}) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [domClamped, setDomClamped] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  const rawBody = comment.body ?? '';
  const explicitLines = rawBody.split('\n');
  const hasMoreThanFiveExplicitLines = explicitLines.length > 5;
  const displayBody =
    !expanded && hasMoreThanFiveExplicitLines ? explicitLines.slice(0, 5).join('\n') : rawBody;

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el || expanded) return;
    const measure = () => setDomClamped(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [rawBody, expanded]);

  const showDeleteCommentOption = comment.canDelete || comment.deleteDisabledReason !== null;
  const showMenu = !readOnly && ((isTopLevel && canDeleteThread) || showDeleteCommentOption);

  return (
    <div className='group/comment space-y-1'>
      <CommentHeader comment={comment}>
        {(showResolveButton || showMenu) && (
          <div className='ml-auto flex items-center gap-1'>
            {showResolveButton && onResolve && (
              <TooltipProvider delayDuration={250}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label={t('comments.resolve', 'Resolve')}
                      className='text-success hover:bg-accent hover:text-success size-7 p-0'
                      size='sm'
                      type='button'
                      variant='ghost'
                      onClick={onResolve}
                    >
                      <Check className='h-3.5 w-3.5' />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t('comments.resolve', 'Resolve')}</TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}

            {showMenu && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    aria-label={t('comments.actions', 'Comment actions')}
                    className='text-muted-foreground size-7 p-0 opacity-0 transition-opacity group-hover/comment:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100'
                    size='sm'
                    type='button'
                    variant='ghost'
                  >
                    <EllipsisVertical className='h-3.5 w-3.5' />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align='end'>
                  {isTopLevel && canDeleteThread && onRequestDeleteThread && (
                    <DropdownMenuItem
                      className='text-destructive focus:text-destructive'
                      onSelect={onRequestDeleteThread}
                    >
                      <Trash2 className='size-3.5' />
                      <span>{t('comments.deleteThread', 'Delete thread')}</span>
                    </DropdownMenuItem>
                  )}

                  {showDeleteCommentOption &&
                    (comment.canDelete ? (
                      <DropdownMenuItem
                        className='text-destructive focus:text-destructive'
                        onSelect={onRequestDeleteComment}
                      >
                        <Trash2 className='size-3.5' />
                        <span>{t('comments.deleteComment', 'Delete comment')}</span>
                      </DropdownMenuItem>
                    ) : (
                      <TooltipProvider delayDuration={200}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className='block cursor-not-allowed'>
                              <DropdownMenuItem disabled>
                                <Trash2 className='size-3.5' />
                                <span>{t('comments.deleteComment', 'Delete comment')}</span>
                              </DropdownMenuItem>
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>
                            {t('comments.cannotDelete', "Comments with replies can't be deleted.")}
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        )}
      </CommentHeader>

      {comment.mediaType === 'audio' ? (
        <div className='pt-0.5'>
          {comment.audio?.downloadUrl ? (
            <AudioPlayer
              initialDuration={comment.audio.durationSeconds}
              src={comment.audio.downloadUrl}
            />
          ) : (
            <span className='text-muted-foreground text-xs italic'>
              {t('comments.audioMissing', 'Audio comment unavailable')}
            </span>
          )}
        </div>
      ) : (
        <div className='space-y-1'>
          <div
            ref={bodyRef}
            className={cn(
              'text-foreground text-sm leading-normal break-words whitespace-pre-wrap',
              !expanded && 'line-clamp-5'
            )}
          >
            {displayBody}
          </div>
          {(hasMoreThanFiveExplicitLines || domClamped || expanded) && (
            <button
              aria-expanded={expanded}
              className='text-primary text-[13px] font-semibold hover:underline'
              type='button'
              onClick={() => setExpanded(prev => !prev)}
            >
              {expanded ? t('comments.less', 'Show less') : t('comments.more', 'Show more')}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
