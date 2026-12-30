import { Loader2 } from 'lucide-react';

import { Button, type ButtonProps } from '@/components/ui/button';
import { cn } from '@/lib/ui/utils';

/**
 * A button that shows its request on the way. It is not `disabled` meanwhile, because the keyboard
 * would lose its place, so whoever uses it ignores the clicks that come before the answer.
 */
export function SendButton({
  isSending,
  className,
  children,
  ...props
}: ButtonProps & { isSending: boolean }): React.JSX.Element {
  return (
    <Button
      aria-disabled={isSending || undefined}
      className={cn(
        'relative aria-disabled:pointer-events-none aria-disabled:opacity-50',
        className
      )}
      type='button'
      {...props}
    >
      {/* Still there for screen readers, and for the button to keep its width. */}
      <span className={isSending ? 'opacity-0' : undefined}>{children}</span>
      {isSending && <Loader2 className='absolute animate-spin' />}
    </Button>
  );
}
