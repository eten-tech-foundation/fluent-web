import React from 'react';

import { MessageSquare, MessagesSquare } from 'lucide-react';

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import { formatCommentBadgeCount } from '../lib/format-comment';

interface CommentIndicatorBadgeProps {
  variant?: 'verse' | 'pericope';
  count: number;
  tooltip?: string;
  ariaLabel?: string;
  compact?: boolean;
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  className?: string;
}

export const CommentIndicatorBadge: React.FC<CommentIndicatorBadgeProps> = ({
  variant = 'verse',
  count,
  tooltip,
  ariaLabel,
  compact = false,
  onClick,
  className,
}) => {
  if (count <= 0) return null;

  const isPericope = variant === 'pericope';
  const Icon = isPericope ? MessagesSquare : MessageSquare;

  const button = (
    <button
      aria-label={ariaLabel ?? tooltip ?? `${count} open comments`}
      className={cn(
        'focus-visible:ring-ring text-primary inline-flex items-center gap-1 rounded-full font-bold transition-colors select-none focus:outline-none focus-visible:ring-2',
        compact ? 'h-4.5 px-1.5 text-[11px] leading-none' : 'h-7 px-2 text-[13px]',
        isPericope
          ? 'inset-ring-primary bg-background hover:bg-accent inset-ring-[1.5px]'
          : 'bg-accent hover:bg-popover',
        className
      )}
      contentEditable={false}
      data-comment-badge={variant}
      type='button'
      onClick={e => {
        e.stopPropagation();
        onClick?.(e);
      }}
      onMouseDown={e => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <Icon aria-hidden='true' className={compact ? 'h-3 w-3 shrink-0' : 'h-3.5 w-3.5 shrink-0'} />
      <span>{formatCommentBadgeCount(count)}</span>
    </button>
  );

  if (!tooltip) {
    return button;
  }

  return (
    <TooltipProvider delayDuration={250}>
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent>{tooltip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};
