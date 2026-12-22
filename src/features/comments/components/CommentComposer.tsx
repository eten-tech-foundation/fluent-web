import { forwardRef, useId, useImperativeHandle, useRef } from 'react';

import { MessageSquare, MessageSquarePlus, MessagesSquare } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { type StoreApi, useStore } from 'zustand';

import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

import { commentTextareaClass, useCommentTextarea } from './useCommentTextarea';

import type { ComposerTargetSelection } from '../comments.types';
import type { TargetOption } from '../lib/comment-targets';

export interface CommentComposerHandle {
  focusComposer: () => void;
  focusTargetSelect: () => void;
}

interface CommentComposerProps {
  draftStore: StoreApi<string>;
  options: TargetOption[];
  isPericopeMode: boolean;
  target: ComposerTargetSelection;
  onChangeTarget: (next: ComposerTargetSelection) => void;
  isPending?: boolean;
  onSubmit: (draft: string, target: ComposerTargetSelection) => void;
}

export const CommentComposer = forwardRef<CommentComposerHandle, CommentComposerProps>(
  (
    { draftStore, options, isPericopeMode, target, onChangeTarget, isPending = false, onSubmit },
    ref
  ) => {
    const { t } = useTranslation();
    const draft = useStore(draftStore);
    const panelId = useId();
    const textareaRef = useCommentTextarea(draft);
    const targetSelectContainerRef = useRef<HTMLDivElement>(null);

    useImperativeHandle(ref, () => ({
      focusComposer: () => {
        textareaRef.current?.focus();
      },
      focusTargetSelect: () => {
        const trigger =
          targetSelectContainerRef.current?.querySelector<HTMLButtonElement>('[role="combobox"]');
        if (trigger) {
          trigger.focus();
        } else {
          textareaRef.current?.focus();
        }
      },
    }));

    const selectedValue =
      target?.kind === 'pericope'
        ? `pericope:${target.pericopeNumber}`
        : !isPericopeMode
          ? 'this_verse'
          : target
            ? `verse:${target.chapterNumber}:${target.verseNumber}`
            : '';
    const selected = options.find(option => option.value === selectedValue);
    const showTargetTabs = !isPericopeMode && options.length > 1;
    const changeTarget = (value: string) => {
      const choice = options.find(option => option.value === value);
      if (choice && !choice.disabledReason) onChangeTarget(choice.target);
    };
    const canSubmit = Boolean(draft.trim() && !isPending && selected && !selected.disabledReason);

    return (
      <form
        className='bg-background space-y-2 border-t p-3'
        onSubmit={event => {
          event.preventDefault();
          if (canSubmit && selected) onSubmit(draft, selected.target);
        }}
      >
        {showTargetTabs && (
          <Tabs value={selectedValue} onValueChange={changeTarget}>
            <TabsList
              aria-label={t('comments.target', 'Comment target')}
              className='w-full gap-0.5 rounded-sm group-data-[orientation=horizontal]/tabs:h-auto'
            >
              {options.map(option => {
                const Icon = option.target?.kind === 'pericope' ? MessagesSquare : MessageSquare;
                return (
                  <span
                    key={option.value}
                    className='flex min-w-0 flex-auto self-stretch'
                    title={option.disabledReason}
                  >
                    <TabsTrigger
                      aria-controls={panelId}
                      className='data-[state=active]:text-primary h-auto min-h-7.5 text-[13px] font-semibold whitespace-normal'
                      disabled={isPending || Boolean(option.disabledReason)}
                      id={`${panelId}-${option.value}`}
                      value={option.value}
                    >
                      <Icon aria-hidden='true' className='size-3.5' />
                      <span>{option.label}</span>
                    </TabsTrigger>
                  </span>
                );
              })}
            </TabsList>
          </Tabs>
        )}
        {isPericopeMode && (
          <div ref={targetSelectContainerRef}>
            <TooltipProvider delayDuration={200}>
              <Select
                disabled={isPending}
                value={selected?.value ?? ''}
                onValueChange={changeTarget}
              >
                <SelectTrigger
                  aria-label={t('comments.target', 'Comment target')}
                  className='w-full rounded-sm px-2.5 font-semibold shadow-none'
                  size='sm'
                >
                  <SelectValue
                    placeholder={
                      <>
                        <MessageSquarePlus aria-hidden='true' />
                        {t('comments.commentOn', 'Comment on…')}
                      </>
                    }
                  />
                </SelectTrigger>
                <SelectContent className='bg-background rounded-sm'>
                  {options.map(option => {
                    const Icon =
                      option.target?.kind === 'pericope' ? MessagesSquare : MessageSquare;
                    const item = (
                      <SelectItem
                        key={option.value}
                        className='focus:bg-muted data-[highlighted]:bg-muted py-2 font-medium'
                        disabled={Boolean(option.disabledReason)}
                        value={option.value}
                      >
                        <Icon aria-hidden='true' className='text-foreground size-3.5 shrink-0' />
                        <span>{option.label}</span>
                      </SelectItem>
                    );
                    if (!option.disabledReason) return item;
                    return (
                      <Tooltip key={option.value}>
                        <TooltipTrigger asChild>
                          <div>{item}</div>
                        </TooltipTrigger>
                        <TooltipContent>{option.disabledReason}</TooltipContent>
                      </Tooltip>
                    );
                  })}
                </SelectContent>
              </Select>
            </TooltipProvider>
          </div>
        )}
        <div
          aria-labelledby={showTargetTabs ? `${panelId}-${selectedValue}` : undefined}
          className='space-y-2'
          id={panelId}
          role={showTargetTabs ? 'tabpanel' : undefined}
        >
          <textarea
            ref={textareaRef}
            aria-label={t('comments.compose', 'Add a comment')}
            className={commentTextareaClass}
            placeholder={t('comments.placeholder', 'Add a comment…')}
            readOnly={isPending}
            rows={1}
            value={draft}
            onChange={e => draftStore.setState(e.target.value)}
          />

          <div className='flex justify-end'>
            <Button
              className='disabled:bg-border rounded-lg px-4 font-semibold disabled:opacity-100'
              disabled={!canSubmit}
              size='sm'
              type='submit'
            >
              {t('comments.post', 'Comment')}
            </Button>
          </div>
        </div>
      </form>
    );
  }
);

CommentComposer.displayName = 'CommentComposer';
