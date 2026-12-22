import type { CSSProperties } from 'react';

import { MessageSquarePlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

interface AddCommentButtonProps {
  onClick: () => void;
  testId: string;
  style?: CSSProperties;
  className?: string;
}

export function AddCommentButton({ onClick, testId, style, className }: AddCommentButtonProps) {
  const { t } = useTranslation();
  const label = t('comments.add', 'Add comment');

  return (
    <TooltipProvider delayDuration={250}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            aria-label={label}
            className={cn(
              'bg-background text-primary focus-visible:ring-ring inline-flex size-7.5 shrink-0 items-center justify-center rounded-full shadow-sm transition-opacity select-none focus-visible:ring-2 focus-visible:outline-none',
              className
            )}
            contentEditable={false}
            data-testid={testId}
            style={style}
            type='button'
            onClick={event => {
              event.stopPropagation();
              onClick();
            }}
            onMouseDown={event => {
              event.preventDefault();
              event.stopPropagation();
            }}
          >
            <span className='border-primary hover:bg-muted inline-flex size-6 items-center justify-center rounded-full border'>
              <MessageSquarePlus aria-hidden='true' className='size-3.5' />
            </span>
          </button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
