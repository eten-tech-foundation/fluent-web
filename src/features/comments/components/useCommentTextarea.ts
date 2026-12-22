import { useLayoutEffect, useRef } from 'react';

// Measure after text and width changes. CSS caps the height at six lines
// using the actual font metrics, even when the sidebar or text size changes.
export const commentTextareaClass =
  'border-border bg-background placeholder:text-muted-foreground focus:border-primary block w-full max-h-[calc(6lh+22px)] resize-none overflow-y-auto rounded-lg border-2 px-3 py-[9px] text-sm leading-5 transition-colors outline-none [scrollbar-width:thin]';

export function useCommentTextarea(value: string) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const input = ref.current;
    if (!input) return;
    let width = input.offsetWidth;
    const fit = () => {
      input.style.height = 'auto';
      input.style.height = `${input.scrollHeight + input.offsetHeight - input.clientHeight}px`;
    };
    fit();
    const observer = new ResizeObserver(() => {
      if (input.offsetWidth === width) return;
      width = input.offsetWidth;
      fit();
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [value]);
  return ref;
}
