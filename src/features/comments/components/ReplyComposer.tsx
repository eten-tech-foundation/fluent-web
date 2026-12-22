import React, { useEffect, useState } from 'react';

import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';

import { commentTextareaClass, useCommentTextarea } from './useCommentTextarea';

interface ReplyComposerProps {
  isPending?: boolean;
  onSubmit: (body: string) => Promise<void> | void;
  onCancel: () => void;
}

export const ReplyComposer: React.FC<ReplyComposerProps> = ({
  isPending = false,
  onSubmit,
  onCancel,
}) => {
  const [body, setBody] = useState('');
  const { t } = useTranslation();
  const textareaRef = useCommentTextarea(body);

  useEffect(() => {
    textareaRef.current?.focus();
  }, [textareaRef]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (body.trim().length === 0 || isPending) return;
    await onSubmit(body);
  };

  return (
    <form className='space-y-2' onSubmit={handleSubmit}>
      <textarea
        ref={textareaRef}
        aria-label={t('comments.reply', 'Reply')}
        className={commentTextareaClass}
        placeholder={t('comments.replyPlaceholder', 'Reply…')}
        readOnly={isPending}
        rows={1}
        value={body}
        onChange={e => setBody(e.target.value)}
      />
      <div className='flex flex-wrap gap-2'>
        <Button
          className='disabled:bg-border h-8 rounded-lg px-4 text-[13px] font-semibold disabled:opacity-100'
          disabled={body.trim().length === 0 || isPending}
          size='sm'
          type='submit'
        >
          {t('comments.reply', 'Reply')}
        </Button>
        <Button
          className='border-primary text-primary hover:text-primary h-8 rounded-lg border-2 px-4 text-[13px] font-semibold'
          disabled={isPending}
          size='sm'
          type='button'
          variant='outline'
          onClick={onCancel}
        >
          {t('cancel', 'Cancel')}
        </Button>
      </div>
    </form>
  );
};
