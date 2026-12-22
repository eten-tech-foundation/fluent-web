import React from 'react';

import { useTranslation } from 'react-i18next';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

import type { CommentStageSummary } from '../comments.types';

interface StageSelectorProps {
  stages: CommentStageSummary[];
  selectedStageId: string;
  onChangeStage: (stageId: string) => void;
}

export const StageSelector: React.FC<StageSelectorProps> = ({
  stages,
  selectedStageId,
  onChangeStage,
}) => {
  const { t } = useTranslation();
  if (stages.length === 0) return null;

  return (
    <Select value={selectedStageId} onValueChange={onChangeStage}>
      <SelectTrigger
        aria-label={t('comments.stage', 'Workflow stage')}
        className='w-full rounded-sm px-2.5 font-semibold shadow-none'
        size='sm'
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent className='bg-background rounded-sm'>
        {stages.map(stage => (
          <SelectItem
            key={stage.id}
            className='focus:bg-muted data-[highlighted]:bg-muted py-2 font-medium'
            value={stage.id}
          >
            {stage.isCurrent
              ? t('comments.current', `${stage.label} (current)`, { stage: stage.label })
              : `${stage.label} (${stage.commentCount ?? stage.threadCount})`}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};
