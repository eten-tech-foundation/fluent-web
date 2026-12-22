import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';

import { useTranslation } from 'react-i18next';

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

import { formatCommentTimestamp, formatFullCommentDateTime } from '../lib/format-comment';

import type { CommentItem } from '../comments.types';

const CommentTimeContext = createContext<Date | null>(null);

// One timer for the visible list, including replies and chapter previews.
export function CommentClock({ children }: { children: ReactNode }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return <CommentTimeContext.Provider value={now}>{children}</CommentTimeContext.Provider>;
}

interface CommentHeaderProps {
  comment: CommentItem;
  children?: ReactNode;
}

export function CommentHeader({ comment, children }: CommentHeaderProps) {
  const { t, i18n } = useTranslation();
  const { author, createdAt } = comment;
  const now = useContext(CommentTimeContext) ?? new Date();
  return (
    <div className='text-muted-foreground flex min-h-7 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs'>
      <span className='text-foreground text-sm font-bold'>{author.displayName}</span>
      <span>{t(`comments.${author.role}`, author.roleLabel)}</span>
      <TooltipProvider delayDuration={250}>
        <Tooltip>
          <TooltipTrigger asChild>
            <time className='cursor-default' dateTime={createdAt}>
              {formatCommentTimestamp(createdAt, now, t, i18n.language)}
            </time>
          </TooltipTrigger>
          <TooltipContent>{formatFullCommentDateTime(createdAt, i18n.language)}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      {children}
    </div>
  );
}
