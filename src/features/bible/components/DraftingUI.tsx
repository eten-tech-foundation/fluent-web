import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { useNavigate, useRouter } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useAiSuggestionToast } from '@/features/ai-translation/hooks/useAiSuggestionToast';
import {
  canonicalPassageBriefingSelection,
  nextPassageBriefingContext,
} from '@/features/assistant/assistant.navigation';
import { AssistantNavigationBridge } from '@/features/assistant/components/AssistantConversationProvider';
import { AssistantPanel } from '@/features/assistant/components/AssistantPanel';
import { useChapterAudio } from '@/features/audio/hooks/useChapterAudio';
import { useAiSuggestions, useTrackAiUsage } from '@/features/bible/hooks/useAiSuggestions';
import { useAddTranslatedVerse, useSubmitChapter } from '@/features/bible/hooks/useBibleTarget';
import { type SavePayload } from '@/features/bible/hooks/useBibleTextDebounce';
import { useChapterPresence } from '@/features/bible/hooks/useChapterPresence';
import { useChapterViewAvailability } from '@/features/bible/hooks/useChapterViewAvailability';
import { useDrafting } from '@/features/bible/hooks/useDrafting';
import { usePericope } from '@/features/bible/hooks/usePericope';
import { usePericopeContext } from '@/features/bible/hooks/usePericopeContext';
import {
  type LeftTab,
  useResourceState,
  useSaveResourceState,
} from '@/features/bible/hooks/useResourceStatePersistence';
import { pendingAiAutoFills, targetFor } from '@/features/bible/lib/ai-autofill';
import { pericopeSuggestionScope } from '@/features/bible/lib/ai-suggestion-scope';
import { orderedPericopeRefs } from '@/features/bible/lib/pericope-display';
import {
  canSetPericopeTitle,
  getPericopeTitle,
  withPericopeTitle,
} from '@/features/bible/lib/pericope-title';
import { formatVerseRef, parseVerseRef } from '@/features/bible/lib/verse-ref';
import { type OccurrenceRules } from '@/features/checks/checks.types';
import { ChecksPanel } from '@/features/checks/components/ChecksPanel';
import { useRepeatedWordHighlights } from '@/features/checks/hooks/useRepeatedWordHighlights';
import { useRepeatedWordsCheck } from '@/features/checks/hooks/useRepeatedWordsCheck';
import { useResolvedFindings } from '@/features/checks/hooks/useResolvedFindings';
import { useSuppressions } from '@/features/checks/hooks/useSuppressions';
import { CommentsPanel } from '@/features/comments/components/CommentsPanel';
import { StageAdvanceWarningDialog } from '@/features/comments/components/StageAdvanceWarningDialog';
import { useDraftingComments } from '@/features/comments/hooks/useDraftingComments';
import { useFeatureFlag, useFeatureFlags } from '@/features/flags';
import { useProjectWorkflow } from '@/features/projects/hooks/useProjectWorkflow';
import { type BibleVerse } from '@/features/resources/hooks/hooks';
import { useReferenceChapterTexts } from '@/features/resources/hooks/useReferenceChapterTexts';
import { isValidHeadingText } from '@/features/rte/lib/heading-markers';
import {
  NO_REPEATED_WORDS,
  RepeatedWordsContext,
  type RepeatedWordsContextValue,
} from '@/features/rte/lib/repeated-words-context';
import {
  RecordedNoticeDialog,
  ServerTtsEngine,
  type SourceAudioRow,
  useAudioEnabled,
  usePlaybackRegistry,
  useSourceTtsPlayback,
  useTtsKeyboardShortcuts,
} from '@/features/tts';
import { useProviderFacts } from '@/features/tts/resolver/providerFacts';
import { NetworkError, networkErrorKey } from '@/lib/api-utils';
import { getActiveGrants, isProjectManager } from '@/lib/grant-utils';
import { Logger } from '@/lib/services/logger';
import {
  ChapterAssignmentStatus,
  ChapterAssignmentStatusNextAction,
  type DraftingUIProps,
  type ResourceName,
  type Source,
  type VerseMarkers,
} from '@/lib/types';
import { useAppStore } from '@/store/store';

import { BibleTabList, type ResourceBibleTab, SOURCE_BIBLE_TAB_ID } from './BibleTabList';
import { DraftingGridPericope } from './DraftingGridPericope';
import { DraftingGridVerse, DraftingTargetColumn } from './DraftingGridVerse';
import { DraftingHeader } from './DraftingHeader';
import { DraftingResourceSidebar } from './DraftingResourceSidebar';
import { PericopeText } from './PericopeText';

const DraftingChapterView = lazy(() =>
  import('./DraftingChapterView').then(module => ({ default: module.DraftingChapterView }))
);

/**
 * Stable empty snapshot for renders before the first check result settles —
 * a module-level constant so the `ChecksPanel` prop reference doesn't change
 * (and re-render) on every DraftingUI render. FindingRow falls back to
 * `finding.surf` on a miss, so "empty" is always safe.
 */
const EMPTY_VERSE_TEXT_SNAPSHOT: ReadonlyMap<string, string> = new Map<string, string>();
const EMPTY_BIBLE_VERSES: BibleVerse[] = [];

const BIBLES_RESOURCE: ResourceName = { id: 'Bibles', name: 'Bibles' };

interface AudioChapterSnapshot {
  texts: ReadonlyMap<number, string>;
  loading: boolean;
  error: boolean;
}

interface AudioPanelDescriptor {
  role: 'projectSource' | 'referenceBible';
  referenceBibleId: string | null;
  languageCode: string;
  textBibleKey: string | null;
  selectedRecordingKey: string | null;
  selectionIdentity: readonly ['projectSource' | 'referenceBible', number | string | null];
  displayName: string;
  currentChapter: AudioChapterSnapshot;
  adjacentChapters: ReadonlyMap<number, AudioChapterSnapshot>;
}

const RESOURCE_NAMES: ResourceName[] = [
  { id: 'UWTranslationNotes', name: 'TN' },
  { id: 'Images', name: 'Images & Maps' },
  BIBLES_RESOURCE,
  { id: 'UWTranslationQuestions', name: 'TQ' },
  { id: 'UWTranslationWords', name: 'TW' },
  { id: 'TyndaleStudyNotes', name: 'OSN' },
];

export const DraftingUI: React.FC<DraftingUIProps> = ({
  projectItem,
  sourceVerses,
  targetVerses,
  userdetail,
  readOnly = false,
}) => {
  const { t } = useTranslation();
  const displayMode = useAppStore(state => state.displayMode);
  const roleChangeWarning = useAppStore(state => state.roleChangeWarning);
  const setDisplayMode = useAppStore(state => state.setDisplayMode);
  const [chapterPlayerMounted, setChapterPlayerMounted] = useState(false);
  const chapterSourceVerseRefs = useRef<Record<number, HTMLElement | null>>({});
  const chapterSourceViewportRef = useRef<HTMLDivElement | null>(null);

  const addVerseMutation = useAddTranslatedVerse();
  const submitChapterMutation = useSubmitChapter();
  const navigate = useNavigate();
  const router = useRouter();

  const [showResources, setShowResources] = useState(false);
  const [currentResource, setCurrentResource] = useState<ResourceName>(RESOURCE_NAMES[0]);
  const [currentLanguage, setCurrentLanguage] = useState('');

  // The source tab is permanent. Resources reuses the second tab, and keyed
  // content updates cannot restore a Bible that has been replaced (#471).
  const [activeBibleTabId, setActiveBibleTabId] = useState(SOURCE_BIBLE_TAB_ID);
  const [resourceBibleTab, setResourceBibleTab] = useState<ResourceBibleTab | null>(null);
  const [resourcePanelSelectedBibleId, setResourcePanelSelectedBibleId] = useState<string | null>(
    null
  );

  const activeResourceBibleTab =
    resourceBibleTab?.id === activeBibleTabId ? resourceBibleTab : undefined;
  const selectedPanel: 1 | 2 = activeResourceBibleTab ? 2 : 1;
  const bibleVerses = activeResourceBibleTab?.verses ?? EMPTY_BIBLE_VERSES;
  const bibleContentLoading = activeResourceBibleTab?.isLoading ?? false;
  const bibleContentError = activeResourceBibleTab?.isError ?? false;
  const referenceBibleId = activeResourceBibleTab?.id ?? null;

  const [activeLeftTab, setActiveLeftTab] = useState<LeftTab>('resources');
  const [isStageWarningOpen, setIsStageWarningOpen] = useState(false);
  const [checkingComments, setCheckingComments] = useState(false);

  // Occurrence-level suppression rules for the Repeated Word Check (cascade
  // layer 2). Held here so they ride the existing debounced editor-state save
  // — the single writer for the blob (§7.1).
  const [occurrenceRules, setOccurrenceRules] = useState<OccurrenceRules>({});
  // Increments on every successful verse auto-save; part of the check query key
  // so the check re-fires exactly on the auto-save event (W3, card #172).
  const [saveCounter, setSaveCounter] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const clearBibleRef = useRef<(() => void) | null>(null);

  const { data: savedResourceState, isFetched } = useResourceState(
    projectItem.chapterAssignmentId,
    !readOnly
  );
  const saveResourceStateMutation = useSaveResourceState();

  const isInitializedRef = useRef(false);
  const lastSavedStateRef = useRef<{
    bookCode: string;
    chapterNumber: number;
    verseNumber: number;
    activeResource: string;
    languageCode: string;
    tabStatus: boolean;
    activeLeftTab: LeftTab;
    checkOccurrenceRules: OccurrenceRules;
  } | null>(null);
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const clearCurrentProjectItem = useAppStore(state => state.clearCurrentProjectItem);
  const setPresenceWarning = useAppStore(state => state.setPresenceWarning);

  const isDraft = projectItem.chapterStatus === ChapterAssignmentStatus.DRAFT;
  const isComplete = projectItem.chapterStatus === ChapterAssignmentStatus.COMPLETE;

  const { workflowConfig, getStageLabel } = useProjectWorkflow(projectItem.projectId);

  const isPostPeer = useMemo(() => {
    if (!projectItem.chapterStatus) return false;
    const statusStr = String(projectItem.chapterStatus);
    if (workflowConfig.length > 0) {
      const peerIdx = workflowConfig.findIndex(s => s.id === ChapterAssignmentStatus.PEER_CHECK);
      const completeIdx = workflowConfig.findIndex(s => s.id === ChapterAssignmentStatus.COMPLETE);
      const currentIdx = workflowConfig.findIndex(
        s => s.id === statusStr || s.stageId?.toString() === statusStr
      );
      if (peerIdx !== -1 && completeIdx !== -1 && currentIdx !== -1) {
        return currentIdx > peerIdx && currentIdx < completeIdx;
      }
    }
    // If the status is a numeric stage ID that hasn't been resolved yet in workflowConfig,
    // do not enable presence prematurely (avoids false warnings for draft / peer check).
    if (/^\d+$/.test(statusStr)) {
      return false;
    }
    return (
      statusStr !== ChapterAssignmentStatus.NOT_STARTED &&
      statusStr !== ChapterAssignmentStatus.DRAFT &&
      statusStr !== ChapterAssignmentStatus.PEER_CHECK &&
      statusStr !== ChapterAssignmentStatus.COMPLETE
    );
  }, [workflowConfig, projectItem.chapterStatus]);

  // Fetch chapter audio to know whether to show the "View Audio" button.
  // The hook auto-refetches every 10 min so R2 pre-signed URLs stay fresh.
  const { data: chapterAudioData, isLoading: isAudioLoading } = useChapterAudio(projectItem);
  const hasAnyAudio = (chapterAudioData?.items.length ?? 0) > 0;
  const hasUnresolvedAudioConflict = chapterAudioData?.hasConflict ?? false;

  // Derive PM status using the same grant-utils pattern as MilestoneDetailWrapper.
  const isPM = isProjectManager(
    getActiveGrants(userdetail.grants, userdetail.lastActiveOrgId),
    projectItem.projectId
  );

  const { editorName } = useChapterPresence(
    projectItem.chapterAssignmentId,
    isPostPeer && !readOnly
  );

  useEffect(() => {
    setPresenceWarning(editorName);
    return () => setPresenceWarning(null);
  }, [editorName, setPresenceWarning]);

  const trackAiUsageMutation = useTrackAiUsage();
  const trackAiUsage = trackAiUsageMutation.mutate;

  // Only scripture actually filled from AI can be recorded as an accepted verse draft.
  const aiFilledVersesRef = useRef(new Set<string>());
  const aiUsageInFlightRef = useRef(new Set<string>());

  const saveVerse = useCallback(
    async (verse: number, payload: SavePayload) => {
      const sourceVerse = sourceVerses.find((v: Source) => v.verseNumber === verse);
      if (!sourceVerse) {
        Logger.warn(`Source verse ${verse} not found in sourceVerses.`);
        return;
      }
      // Marker offsets are positions in the exact string the caller measured, so that string has
      // to be what is stored: trimming underneath them shifts every nonzero offset and can leave
      // one past the end of the content. The textarea path carries no offsets and keeps its trim.
      const content = payload.markers === undefined ? payload.content.trim() : payload.content;

      try {
        await addVerseMutation.mutateAsync({
          verseData: {
            projectUnitId: projectItem.projectUnitId,
            content,
            bibleTextId: sourceVerse.id,
            assignedUserId: userdetail.id,
            // Only when the caller derived markers (the RTE): the API overwrites stored markers
            // with whatever the upsert says, and an omitted field nulls them (fluent-api#264).
            ...(payload.markers !== undefined ? { markers: payload.markers } : {}),
          },
        });
      } catch (err: unknown) {
        throw err;
      }

      const aiFillKey = `${projectItem.chapterAssignmentId}/${verse}`;
      if (!content.trim()) {
        aiFilledVersesRef.current.delete(aiFillKey);
      } else if (
        aiFilledVersesRef.current.has(aiFillKey) &&
        !aiUsageInFlightRef.current.has(aiFillKey)
      ) {
        aiUsageInFlightRef.current.add(aiFillKey);
        void trackAiUsageMutation
          .mutateAsync({
            bibleTextId: sourceVerse.id,
            projectUnitId: projectItem.projectUnitId,
            wasUsed: true,
          })
          .then(() => aiFilledVersesRef.current.delete(aiFillKey))
          .catch(() => {
            // The mutation logs the error; retain the marker so a later save can retry.
          })
          .finally(() => aiUsageInFlightRef.current.delete(aiFillKey));
      }

      // Bump on the successful auto-save event so the Repeated Word Check
      // re-fires (W3, card #172). `useAddTranslatedVerse` doesn't forward
      // mutate-time `onSuccess`, so we bump after the awaited resolve.
      setSaveCounter(c => c + 1);
    },
    [
      addVerseMutation,
      projectItem.projectUnitId,
      projectItem.chapterAssignmentId,
      sourceVerses,
      userdetail,
      trackAiUsageMutation,
    ]
  );

  const {
    verses,
    activeVerseId,
    revealedVerses,
    buttonTop,
    lastRevealedVerseHasContent,
    lastRevealedVerseNumber,
    targetScrollRef,
    textareaRefs,
    verseRefs,
    getSaveStatus,
    saveImmediately,
    handleTextChange,
    handleActiveVerseChange,
    moveToNextVerse,
    revealNextVerse,
    updateButtonPosition,
    resizeAndPosition,
  } = useDrafting({
    sourceVerses,
    targetVerses,
    readOnly,
    displayMode,
    onSave: saveVerse,
  });

  const chapterViewAvailable = useChapterViewAvailability({ projectItem, sourceVerses, verses });
  // Chapter uses a shared scroll container instead of the per-column verse layout (#397).
  const isChapterMode = displayMode === 'chapter' && chapterViewAvailable;

  // A saved preference cannot open an incomplete chapter. Local edits remain in useDrafting
  // when clearing a verse returns the translator to the verse surface.
  useLayoutEffect(() => {
    if (displayMode === 'chapter' && !chapterViewAvailable) {
      setDisplayMode('verse');
    }
  }, [displayMode, chapterViewAvailable, setDisplayMode]);

  const verseMapping = useMemo(() => {
    const mapping: Record<number, number> = {};
    sourceVerses.forEach((v: Source) => {
      mapping[v.id] = v.verseNumber;
    });
    return mapping;
  }, [sourceVerses]);

  // Feature gates are resolved before pericope loading so an open Assistant can request the
  // complete canonical group even while the drafting surface remains in verse mode.
  const checksEnabled = useFeatureFlag('repeatedWordCheck');
  const ttsEnabled = useAudioEnabled();
  const { features: featureFlags, overrides: flagOverrides } = useFeatureFlags();
  const commentsEnabled = Boolean(featureFlags.comments && projectItem.chapterAssignmentId);
  const assistantEnabled = featureFlags.assistant && !readOnly;
  const assistantForceOn = flagOverrides.assistant === true;
  const ttsShowServing = flagOverrides.sourceAudio === true;

  const {
    pericopes,
    fullPericopes,
    isPericopeMode,
    isPericopeLoading,
    isPericopeError,
    refetchPericopes,
    getPericopeStyle,
    currentPericopeGroup,
    globalNextUntouchedVerse,
    resourceVerseId,
    effectiveRevealedVerses,
    isNextButtonEnabled,
    handleNextClick,
    handleNextPericopeClick,
    caretRequest,
  } = usePericope({
    projectItem,
    sourceVerses,
    verses,
    activeVerseId,
    revealedVerses,
    lastRevealedVerseHasContent,
    displayMode,
    includeFullPericopes: displayMode === 'pericope' || assistantEnabled || commentsEnabled,
    getSaveStatus,
    saveImmediately,
    handleActiveVerseChange,
    revealNextVerse,
  });

  const aiScope = useMemo(
    () =>
      isPericopeMode && pericopes
        ? pericopeSuggestionScope(pericopes, activeVerseId, sourceVerses, targetVerses)
        : undefined,
    [isPericopeMode, pericopes, activeVerseId, sourceVerses, targetVerses]
  );

  // Remember translator-owned inputs even when they are intentionally cleared, so AI does not
  // immediately request and refill them while the translator is still working.
  const userTouchedVersesRef = useRef<Set<number>>(new Set());
  const touchedTitlesRef = useRef(new Set<number>());
  const manualAiEnable = useAppStore(state => state.manualAiEnable);
  const handledManualEnableRef = useRef(manualAiEnable?.revision);
  const isAiJustEnabled =
    manualAiEnable?.assignmentId === projectItem.chapterAssignmentId &&
    manualAiEnable.revision !== handledManualEnableRef.current;

  const {
    suggestions: aiSuggestions,
    headingSuggestions = {},
    isAiThresholdMet,
    suggestionStatus,
  } = useAiSuggestions(
    projectItem.projectUnitId,
    projectItem.bibleId,
    projectItem.bookCode,
    projectItem.chapterNumber,
    verseMapping,
    activeVerseId,
    projectItem.isAiEnabled && isDraft && !readOnly,
    {
      pericope: aiScope,
      canSuggest: isDraft && !readOnly && !(displayMode === 'pericope' && isPericopeLoading),
      titledVerseNumbers: verses
        .filter(
          verse => Boolean(getPericopeTitle(verse.markers)) || !canSetPericopeTitle(verse.markers)
        )
        .map(verse => verse.verseNumber),
      touchedTitleVerseNumbers: isAiJustEnabled ? [] : [...touchedTitlesRef.current],
      draftedVerseNumbers: verses
        .filter(verse => verse.content.trim())
        .map(verse => verse.verseNumber),
    }
  );

  const fireToast = useAiSuggestionToast();

  useEffect(() => {
    if (isAiThresholdMet && !projectItem.isAiEnabled && isDraft && !readOnly) {
      fireToast(projectItem.targetLanguage);
    }
  }, [
    isAiThresholdMet,
    fireToast,
    projectItem.targetLanguage,
    projectItem.isAiEnabled,
    isDraft,
    readOnly,
  ]);
  // Pericope mode handles missing resource content inside each group, so a crossing
  // group can still show its available neighboring chapter.
  const showResourceBiblePlaceholder =
    selectedPanel === 2 && !isPericopeMode && !bibleVerses.some(verse => verse.text.trim());
  const pericopeContext = usePericopeContext({
    projectItem,
    pericopes: fullPericopes,
    enabled: isPericopeMode,
  });

  // --- Repeated Word Check wiring (Phase 4, §6.2/§6.6, W3/W10/W11) ----------

  // The single writer for the occurrence-rule map: `useSuppressions` does the
  // read-modify-write and hands the next full map back here; updating state
  // makes it ride the existing debounced editor-state save (one writer, §7.1).
  const saveOccurrenceRules = useCallback((next: OccurrenceRules) => {
    setOccurrenceRules(next);
  }, []);

  const {
    occurrenceRules: liveOccurrenceRules,
    globalRules,
    globalIgnoresAvailable,
    settingsProbeResolved,
    ignoreHere,
    ignoreEverywhere,
    undoOccurrence,
    stopIgnoringEverywhere,
    // Gate the once-per-session `GET /self/settings` probe on the same feature
    // flag as the check query: when the Repeated Word Check is off (or still
    // loading / errored — fail-closed) the Checks UI is hidden, so there is no
    // reason to fetch user settings for it (W2, feature-flags proposal D5/D7).
  } = useSuppressions({ occurrenceRules, saveOccurrenceRules, enabled: checksEnabled });

  // What the translator currently sees is what gets checked (§6.2) — feed the
  // live drafting verses, not a refetch.
  const checkVerses = verses.map(v => ({ verseNumber: v.verseNumber, content: v.content }));
  const hasContent = checkVerses.some(v => v.content.trim() !== '');

  const checkQuery = useRepeatedWordsCheck({
    projectItem,
    verses: checkVerses,
    saveCounter,
    // Wait for the settings probe so the first render is cascade-correct, and
    // never run in read-only `/view` or when the chapter is empty (W10/§9.1).
    // Also gate on the feature flag: when the Repeated Word Check is off (or
    // still loading / errored — fail-closed) we suppress the query entirely so
    // no known-failing POST to /ai/tools/... fires in environments where
    // fluent-ai isn't wired (feature-flags proposal D5/D7).
    enabled: checksEnabled && !readOnly && hasContent && settingsProbeResolved,
  });

  const resolved = useResolvedFindings({
    findings: checkQuery.data?.result?.findings ?? [],
    occurrenceRules: liveOccurrenceRules,
    globalRules,
  });

  // As-checked verse-text snapshot, hydrated onto the settled check result by
  // useRepeatedWordsCheck (NOT derived from live `verses` — the findings'
  // offsets are relative to the text as it was checked, so the two must travel
  // together and update only when a new result arrives). `checkQuery.data` is
  // referentially stable per settled result, so this reference only changes
  // when new findings do.
  const verseTextBySntId = checkQuery.data?.verseTextBySntId ?? EMPTY_VERSE_TEXT_SNAPSHOT;

  // The same findings and cascade as the panel, as words for the rich text editors to underline
  // (#651). Read-only views never run the check, so they have nothing to underline.
  const repeatedWordHighlights = useRepeatedWordHighlights(
    resolved,
    verseTextBySntId,
    projectItem.bookCode,
    projectItem.chapterNumber
  );
  // Their right-click menu offers the panel's own fixes (#652).
  const repeatedWords = useMemo<RepeatedWordsContextValue>(
    () =>
      checksEnabled && !readOnly
        ? {
            highlights: repeatedWordHighlights,
            actions: {
              ignoreHere,
              ignoreEverywhere,
              canIgnoreEverywhere: globalIgnoresAvailable,
            },
          }
        : NO_REPEATED_WORDS,
    [
      checksEnabled,
      readOnly,
      repeatedWordHighlights,
      ignoreHere,
      ignoreEverywhere,
      globalIgnoresAvailable,
    ]
  );

  // Active-finding count drives both notification dots; computed once here and
  // threaded to the tab and the closed-panel toggle button (S5, §6.4). When the
  // Checks feature is disabled it is forced to 0 so neither dot can flash while
  // the flag is resolving (the query is already suppressed above; this guards
  // the count explicitly).
  const activeFindingsCount = checksEnabled ? resolved.active.length : 0;

  // When the Checks tab is hidden (feature off), a persisted `activeLeftTab ===
  // 'checks'` must not strand the panel on an empty/absent tab — fall back to
  // Resources for rendering. The persisted value itself is left untouched, so
  // if the feature is later enabled the translator's last tab is restored.
  const effectiveActiveLeftTab: LeftTab =
    (activeLeftTab === 'checks' && (!checksEnabled || readOnly)) ||
    (activeLeftTab === 'comments' && !commentsEnabled) ||
    (activeLeftTab === 'assistant' && !assistantEnabled)
      ? 'resources'
      : activeLeftTab;
  const rawAssistantContext = useMemo(
    () => ({
      projectId: projectItem.projectId,
      bookCode: projectItem.bookCode,
      chapter: projectItem.chapterNumber,
      activeVerse: activeVerseId,
    }),
    [projectItem.projectId, projectItem.bookCode, projectItem.chapterNumber, activeVerseId]
  );
  const assistantContextReady = fullPericopes !== undefined && !isPericopeLoading;
  const assistantSelection = useMemo(
    () =>
      assistantContextReady
        ? canonicalPassageBriefingSelection(rawAssistantContext, fullPericopes, projectItem.book)
        : null,
    [assistantContextReady, rawAssistantContext, fullPericopes, projectItem.book]
  );
  const nextAssistantContext = useMemo(
    () =>
      assistantSelection
        ? nextPassageBriefingContext(assistantSelection.context, fullPericopes)
        : null,
    [assistantSelection, fullPericopes]
  );

  const {
    panelProps,
    commentSummary,
    refreshSummary,
    pericopeStartComments,
    pericopeOpenCounts,
    externalVerseSelection,
    handleTabChange,
    handleOpenVerseComments,
    handleOpenPericopeComments,
    handleOpenPericopeVerseBadge,
    handleReviewWarningComments,
  } = useDraftingComments({
    projectItem,
    currentUserId: userdetail.id,
    commentsEnabled,
    showResources,
    effectiveActiveLeftTab,
    setActiveLeftTab,
    setShowResources,
    activeVerseId,
    handleActiveVerseChange,
    pericopeList: fullPericopes ?? pericopes,
    isPericopeLoading,
    displayMode: isPericopeMode ? 'pericope' : isChapterMode ? 'chapter' : 'verse',
  });
  const canAddComment = commentSummary?.canComment === true;
  const commentCountsByVerse = commentSummary?.byVerse;
  const adjacentVerseCounts = commentSummary?.byAdjacentVerse;

  const handleBack = useCallback(() => {
    clearCurrentProjectItem();

    if (window.history.length <= 2) {
      void navigate({ to: '/' });
      return;
    }

    router.history.back();
  }, [clearCurrentProjectItem, navigate, router]);

  // Initialize assignment-local resource state. The keyed draft flushes pending verse saves
  // before unmounting; its replacement starts with the next assignment's content.
  useEffect(() => {
    setActiveBibleTabId(SOURCE_BIBLE_TAB_ID);
    setResourceBibleTab(null);
    setResourcePanelSelectedBibleId(null);
    setCurrentResource(RESOURCE_NAMES[0]);
    setCurrentLanguage('');
    setShowResources(false);
    setActiveLeftTab('resources');
    setIsStageWarningOpen(false);
    setOccurrenceRules({});
    isInitializedRef.current = false;
    lastSavedStateRef.current = null;
    userTouchedVersesRef.current.clear();
    touchedTitlesRef.current.clear();
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
  }, [projectItem.chapterAssignmentId]);

  // Initialize resource state from saved data
  useEffect(() => {
    if (readOnly) {
      if (isInitializedRef.current) return;
      setCurrentLanguage(projectItem.sourceLangCode);
      isInitializedRef.current = true;
      return;
    }
    if (!isFetched || isInitializedRef.current) return;

    if (savedResourceState) {
      const { languageCode, tabStatus, activeLeftTab: savedTab } = savedResourceState;
      const savedOccurrenceRules = savedResourceState.checkOccurrenceRules ?? {};

      if (activeLeftTab !== 'comments' && typeof tabStatus === 'boolean') {
        setShowResources(tabStatus);
      }

      if (
        activeLeftTab !== 'comments' &&
        (savedTab === 'resources' ||
          savedTab === 'checks' ||
          savedTab === 'comments' ||
          savedTab === 'assistant')
      ) {
        setActiveLeftTab(savedTab);
      }

      setOccurrenceRules(savedOccurrenceRules);

      setCurrentLanguage(languageCode || projectItem.sourceLangCode);

      lastSavedStateRef.current = {
        bookCode: projectItem.book,
        chapterNumber: projectItem.chapterNumber,
        verseNumber: activeVerseId,
        activeResource: RESOURCE_NAMES[0].id,
        languageCode: languageCode || projectItem.sourceLangCode,
        tabStatus: typeof tabStatus === 'boolean' ? tabStatus : false,
        activeLeftTab:
          savedTab === 'checks' || savedTab === 'comments' || savedTab === 'assistant'
            ? savedTab
            : 'resources',
        checkOccurrenceRules: savedOccurrenceRules,
      };
    } else {
      setCurrentLanguage(projectItem.sourceLangCode);

      lastSavedStateRef.current = {
        bookCode: projectItem.book,
        chapterNumber: projectItem.chapterNumber,
        verseNumber: activeVerseId,
        activeResource: RESOURCE_NAMES[0].id,
        languageCode: projectItem.sourceLangCode,
        tabStatus: false,
        activeLeftTab: 'resources',
        checkOccurrenceRules: {},
      };
    }

    isInitializedRef.current = true;
  }, [
    readOnly,
    isFetched,
    activeLeftTab,
    savedResourceState,
    projectItem.chapterAssignmentId,
    projectItem.sourceLangCode,
    projectItem.book,
    projectItem.chapterNumber,
    activeVerseId,
  ]);

  // Save resource state with debouncing
  useEffect(() => {
    if (readOnly || !isInitializedRef.current) return;

    const currentState = {
      bookCode: projectItem.book,
      chapterNumber: projectItem.chapterNumber,
      verseNumber: activeVerseId,
      activeResource: currentResource.id,
      languageCode: currentLanguage || projectItem.sourceLangCode,
      tabStatus: showResources,
      activeLeftTab,
      checkOccurrenceRules: occurrenceRules,
    };

    if (lastSavedStateRef.current) {
      const hasChanged =
        lastSavedStateRef.current.bookCode !== currentState.bookCode ||
        lastSavedStateRef.current.chapterNumber !== currentState.chapterNumber ||
        lastSavedStateRef.current.verseNumber !== currentState.verseNumber ||
        lastSavedStateRef.current.activeResource !== currentState.activeResource ||
        lastSavedStateRef.current.languageCode !== currentState.languageCode ||
        lastSavedStateRef.current.tabStatus !== currentState.tabStatus ||
        lastSavedStateRef.current.activeLeftTab !== currentState.activeLeftTab ||
        // Occurrence rules are replaced by-reference on every write (the hook
        // returns a fresh map), so an identity check is sufficient and cheap.
        lastSavedStateRef.current.checkOccurrenceRules !== currentState.checkOccurrenceRules;

      if (!hasChanged) return;
    }

    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    saveTimeoutRef.current = setTimeout(() => {
      saveResourceStateMutation.mutate({
        chapterAssignmentId: projectItem.chapterAssignmentId,
        resourceState: { resources: currentState },
      });
      lastSavedStateRef.current = currentState;
    }, 500);

    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
    };
  }, [
    readOnly,
    currentResource.id,
    currentLanguage,
    showResources,
    activeLeftTab,
    occurrenceRules,
    activeVerseId,
    projectItem.chapterAssignmentId,
    projectItem.book,
    projectItem.chapterNumber,
    projectItem.sourceLangCode,
    saveResourceStateMutation,
  ]);

  useEffect(() => {
    const handle = requestAnimationFrame(() => {
      updateButtonPosition();
    });
    return () => cancelAnimationFrame(handle);
  }, [selectedPanel, bibleContentLoading, bibleVerses.length, updateButtonPosition]);

  const totalSourceVerses = sourceVerses.length;
  const versesWithText = verses.filter(v => v.content.trim() !== '').length;
  const progressPercentage = (versesWithText / totalSourceVerses) * 100;
  // Block submission only if there are known unresolved audio conflicts in this chapter (spec #383).
  // Deliberately does not block on audio query errors/loading so written text submission is not
  // held hostage if the audio service is unavailable or in error.
  const isTranslationComplete = versesWithText === totalSourceVerses && !hasUnresolvedAudioConflict;

  const isAnythingSaving = !readOnly && verses.some(v => getSaveStatus(v.verseNumber).showLoader);
  const hasAnyError = !readOnly && verses.some(v => getSaveStatus(v.verseNumber).hasRetryScheduled);

  let buttonText =
    ChapterAssignmentStatusNextAction[projectItem.chapterStatus as ChapterAssignmentStatus];

  if (workflowConfig.length > 0) {
    const currentIndex = workflowConfig.findIndex(
      step =>
        step.id === projectItem.chapterStatus ||
        step.stageId?.toString() === projectItem.chapterStatus
    );
    if (currentIndex !== -1 && currentIndex < workflowConfig.length - 1) {
      const nextStep = workflowConfig[currentIndex + 1];
      if (nextStep.id === 'complete') {
        buttonText = t('markAsComplete', 'Mark as Complete');
      } else {
        const nextLabel = nextStep.label
          ? getStageLabel(nextStep.id, nextStep.label)
          : getStageLabel(nextStep.id);
        buttonText = t('sendToStage', 'Send to {{stage}}', { stage: nextLabel });
      }
    }
  }

  const currentStageName =
    commentSummary?.currentStage.label ?? getStageLabel(String(projectItem.chapterStatus));

  const performSubmit = useCallback(async () => {
    if (!isTranslationComplete) return;

    try {
      const savePromises = verses
        .filter(verse => getSaveStatus(verse.verseNumber).hasUnsavedChanges)
        .map(verse =>
          saveImmediately(verse.verseNumber, { content: verse.content, markers: verse.markers })
        );

      await Promise.all(savePromises);

      await submitChapterMutation.mutateAsync({
        chapterAssignmentId: projectItem.chapterAssignmentId,
      });
      clearCurrentProjectItem();
      router.history.back();
    } catch {
      // Permission errors (403/401/404) are handled centrally
      // by useBibleTarget.ts mutation onError handlers.
    }
  }, [
    isTranslationComplete,
    verses,
    getSaveStatus,
    saveImmediately,
    submitChapterMutation,
    projectItem.chapterAssignmentId,
    clearCurrentProjectItem,
    router,
  ]);

  const handleSubmit = useCallback(async () => {
    if (readOnly || !isTranslationComplete || checkingComments || submitChapterMutation.isPending)
      return;
    setCheckingComments(true);
    try {
      if (commentsEnabled) {
        const { data, error } = await refreshSummary();
        if (error || !data) {
          toast.error(
            error instanceof NetworkError
              ? t(networkErrorKey())
              : t('comments.warningError', 'Could not check for open comments. Please try again.')
          );
          return;
        }
        if (data.openThreadCount > 0) {
          setIsStageWarningOpen(true);
          return;
        }
      }
      await performSubmit();
    } finally {
      setCheckingComments(false);
    }
  }, [
    readOnly,
    isTranslationComplete,
    checkingComments,
    submitChapterMutation.isPending,
    commentsEnabled,
    refreshSummary,
    performSubmit,
    t,
  ]);

  const handleAdvanceAnyway = useCallback(async () => {
    setIsStageWarningOpen(false);
    await performSubmit();
  }, [performSubmit]);

  const handleTextChangeWithTracking = useCallback(
    (verseNumber: number, text: string, markers?: VerseMarkers | null) => {
      userTouchedVersesRef.current.add(verseNumber);
      handleTextChange(verseNumber, text, markers);
    },
    [handleTextChange]
  );

  const handleTitleChange = useCallback(
    (verseNumber: number, title: string) => {
      touchedTitlesRef.current.add(verseNumber);
      if (title.trim() && !isValidHeadingText(title)) return;
      const target = verses.find(verse => verse.verseNumber === verseNumber);
      if (!target || readOnly || (title.trim() && !canSetPericopeTitle(target.markers))) return;
      handleTextChange(verseNumber, target.content, withPericopeTitle(target.markers, title));
    },
    [verses, readOnly, handleTextChange]
  );

  useEffect(() => {
    const justEnabled = isAiJustEnabled;
    handledManualEnableRef.current = manualAiEnable?.revision;
    if (!projectItem.isAiEnabled || !isDraft || readOnly) return;

    // An explicit opt-in is a new request for every empty input. While AI stays
    // on, clearing a verse still leaves it alone so the drafter can type.
    if (justEnabled) {
      verses.forEach(verse => {
        if (!verse.content.trim()) userTouchedVersesRef.current.delete(verse.verseNumber);
        if (!getPericopeTitle(verse.markers)) touchedTitlesRef.current.delete(verse.verseNumber);
      });
    }

    // Both pericope surfaces display the whole group, independent of cursor focus.
    const candidateVerseNumbers = currentPericopeGroup
      ? sourceVerses
          .filter(source =>
            currentPericopeGroup.verses.some(
              verse =>
                verse.chapterNumber === projectItem.chapterNumber &&
                verse.verseNumber === source.verseNumber
            )
          )
          .map(verse => verse.verseNumber)
      : [activeVerseId];

    const fills = pendingAiAutoFills({
      candidateVerseNumbers,
      verses,
      suggestions: aiSuggestions,
      touchedVerseNumbers: userTouchedVersesRef.current,
    });
    const firstSource = sourceVerses.find(verse => verse.verseNumber === candidateVerseNumbers[0]);
    const firstTarget = firstSource ? targetFor(firstSource.verseNumber, verses) : undefined;
    const heading = currentPericopeGroup && headingSuggestions[currentPericopeGroup.pericopeNumber];
    const titleFill =
      currentPericopeGroup?.pericopeTitle?.trim() &&
      firstTarget &&
      firstSource &&
      !getPericopeTitle(firstTarget.markers) &&
      canSetPericopeTitle(firstTarget.markers) &&
      !touchedTitlesRef.current.has(firstTarget.verseNumber) &&
      heading?.bibleTextId === firstSource.id &&
      isValidHeadingText(heading.suggestedText)
        ? {
            verseNumber: firstTarget.verseNumber,
            markers: withPericopeTitle(firstTarget.markers, heading.suggestedText),
          }
        : undefined;
    if (titleFill) touchedTitlesRef.current.add(titleFill.verseNumber);

    fills.forEach(fill => {
      aiFilledVersesRef.current.add(`${projectItem.chapterAssignmentId}/${fill.verseNumber}`);
      userTouchedVersesRef.current.add(fill.verseNumber);
      // The verse's own markers ride along: a fill that dropped them would null the paragraph
      // structure of a verse the translator laid out and left empty (#400 review).
      handleTextChange(
        fill.verseNumber,
        fill.text,
        titleFill?.verseNumber === fill.verseNumber ? titleFill.markers : fill.markers
      );
      const source = sourceVerses.find(verse => verse.verseNumber === fill.verseNumber);
      if (source) {
        trackAiUsage({
          bibleTextId: source.id,
          projectUnitId: projectItem.projectUnitId,
          wasUsed: false,
        });
      }
    });
    if (titleFill && firstTarget && firstSource && currentPericopeGroup) {
      if (!fills.some(fill => fill.verseNumber === titleFill.verseNumber)) {
        handleTextChange(titleFill.verseNumber, firstTarget.content, titleFill.markers);
      }
      trackAiUsage({
        bibleTextId: firstSource.id,
        projectUnitId: projectItem.projectUnitId,
        pericopeNumber: currentPericopeGroup.pericopeNumber,
        wasUsed: false,
      });
    }
  }, [
    activeVerseId,
    headingSuggestions,
    currentPericopeGroup,
    aiSuggestions,
    verses,
    handleTextChange,
    projectItem.isAiEnabled,
    isAiJustEnabled,
    manualAiEnable,
    projectItem.projectUnitId,
    projectItem.chapterAssignmentId,
    projectItem.chapterNumber,
    sourceVerses,
    trackAiUsage,
    isDraft,
    readOnly,
  ]);

  // Recalculate floating button position when AI suggestions load or fail (which changes row height)
  useEffect(() => {
    updateButtonPosition();
  }, [suggestionStatus, aiSuggestions, updateButtonPosition]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        moveToNextVerse();
      }
    },
    [moveToNextVerse]
  );

  const handleBibleSelect = useCallback(
    (bible: { id: string; label: string; language: string }) => {
      setResourcePanelSelectedBibleId(bible.id);
      setResourceBibleTab(current => {
        if (current?.id !== bible.id)
          return { ...bible, verses: [], isLoading: true, isError: false };
        if (current.label === bible.label && current.language === bible.language) return current;
        return { ...current, ...bible };
      });
      setActiveBibleTabId(bible.id);
    },
    []
  );

  const handleBibleTabSelect = useCallback(
    (tabId: string) => {
      setActiveBibleTabId(tabId);
      if (tabId === SOURCE_BIBLE_TAB_ID) return;

      setResourcePanelSelectedBibleId(tabId);
      const tab = resourceBibleTab?.id === tabId ? resourceBibleTab : null;
      if (tab) setCurrentLanguage(tab.language);
      if (tab?.isLoading) {
        setCurrentResource(BIBLES_RESOURCE);
        setActiveLeftTab('resources');
        setShowResources(true);
      }
    },
    [resourceBibleTab]
  );

  const updateResourceBibleTab = useCallback(
    (
      bibleId: string,
      changes: Partial<Pick<ResourceBibleTab, 'verses' | 'isLoading' | 'isError'>>
    ) =>
      setResourceBibleTab(current =>
        current?.id === bibleId ? { ...current, ...changes } : current
      ),
    []
  );

  const handleBibleVersesChange = useCallback(
    (bibleId: string, verses: BibleVerse[]) => updateResourceBibleTab(bibleId, { verses }),
    [updateResourceBibleTab]
  );

  const handleBibleLoadingChange = useCallback(
    (bibleId: string, isLoading: boolean) => updateResourceBibleTab(bibleId, { isLoading }),
    [updateResourceBibleTab]
  );

  const handleBibleErrorChange = useCallback(
    (bibleId: string, isError: boolean) => updateResourceBibleTab(bibleId, { isError }),
    [updateResourceBibleTab]
  );

  const toggleResources = useCallback(() => {
    setShowResources(prev => !prev);
  }, []);

  const handleBibleTabClose = useCallback(
    (bibleId: string) => {
      setResourceBibleTab(current => (current?.id === bibleId ? null : current));
      setActiveBibleTabId(currentId => (currentId === bibleId ? SOURCE_BIBLE_TAB_ID : currentId));

      if (resourcePanelSelectedBibleId === bibleId) {
        clearBibleRef.current?.();
        setResourcePanelSelectedBibleId(null);
      }
    },
    [resourcePanelSelectedBibleId]
  );

  // O(1) verse lookup for the bible panel left column
  const bibleVerseMap = useMemo<Map<number, string>>(() => {
    const map = new Map<number, string>();
    bibleVerses.forEach(v => map.set(v.verseNumber, v.text));
    return map;
  }, [bibleVerses]);

  // ─── Source-Text TTS (source-tts §5.1/§5.3) ────────────────────────────────
  //
  // T17: BOTH source panels are listenable, and each is read in ITS OWN
  // language. Panel 1 is the project's source text, so it carries
  // `sourceLangCode`; panel 2 is whichever reference Bible the user opened, so
  // it carries that Bible's language as reported by the resource panel. Using
  // the project's source code for someone else's Bible would ask the engine to
  // read, say, Hindi text as Greek. A panel-2 row with no verse simply has no
  // text, which is what makes its controls disabled (§5.1) — the row is not
  // silently skipped-over-and-clickable.
  const visibleAudioRefs = isPericopeMode
    ? [
        ...new Map(
          (fullPericopes ?? pericopes ?? [])
            .filter(group =>
              group.verses.some(ref => ref.chapterNumber === projectItem.chapterNumber)
            )
            .flatMap(orderedPericopeRefs)
            .map(ref => [formatVerseRef(ref), ref])
        ).values(),
      ]
    : sourceVerses.map(row => ({
        chapterNumber: projectItem.chapterNumber,
        verseNumber: row.verseNumber,
      }));
  const adjacentChapters = [...new Set(visibleAudioRefs.map(ref => ref.chapterNumber))].filter(
    chapter => chapter !== projectItem.chapterNumber
  );
  const referenceContext = useReferenceChapterTexts(
    referenceBibleId,
    projectItem.bookCode,
    adjacentChapters
  );
  const providerFacts = useProviderFacts(projectItem.projectId);
  // Current-chapter refs preserve the existing host API; adjacent refs are chapter-qualified,
  // and page identity scopes both. Equal verse numbers can never collide.
  const ttsVerseRefFor = useCallback(
    (verse: number, chapter = projectItem.chapterNumber) =>
      formatVerseRef({ chapterNumber: chapter, verseNumber: verse }, projectItem.chapterNumber),
    [projectItem.chapterNumber]
  );

  // One current-render descriptor keeps panel-dependent audio facts together. It is deliberately
  // plain data: callbacks consume the hook's freshness guards instead of closing over this object.
  const audioPanel: AudioPanelDescriptor =
    selectedPanel === 1
      ? {
          role: 'projectSource',
          referenceBibleId: null,
          languageCode: projectItem.sourceLangCode,
          textBibleKey: projectItem.textBibleKey ?? null,
          selectedRecordingKey: projectItem.selectedRecordingKey ?? null,
          selectionIdentity: ['projectSource', projectItem.bibleId],
          displayName: projectItem.bibleName,
          currentChapter: {
            texts: new Map(sourceVerses.map(row => [row.verseNumber, row.text])),
            loading: false,
            error: false,
          },
          adjacentChapters: new Map(
            adjacentChapters.flatMap(chapter => {
              const context = pericopeContext.chapters.get(chapter);
              return context
                ? [
                    [
                      chapter,
                      {
                        texts: new Map(
                          context.sourceVerses.map(row => [row.verseNumber, row.text])
                        ),
                        loading: context.sourceIsLoading,
                        error: context.sourceIsError,
                      },
                    ] as const,
                  ]
                : [];
            })
          ),
        }
      : {
          role: 'referenceBible',
          referenceBibleId,
          languageCode: activeResourceBibleTab?.language ?? '',
          textBibleKey: referenceBibleId,
          selectedRecordingKey: null,
          selectionIdentity: ['referenceBible', referenceBibleId],
          displayName: activeResourceBibleTab?.label ?? '',
          currentChapter: {
            texts: bibleVerseMap,
            loading: bibleContentLoading,
            error: bibleContentError,
          },
          adjacentChapters: referenceContext,
        };

  const audioRowDrafts: SourceAudioRow[] = visibleAudioRefs.map(ref => {
    const current = ref.chapterNumber === projectItem.chapterNumber;
    const chapter = current
      ? audioPanel.currentChapter
      : audioPanel.adjacentChapters.get(ref.chapterNumber);
    const text = chapter?.texts.get(ref.verseNumber);
    return {
      verseRef: ttsVerseRefFor(ref.verseNumber, ref.chapterNumber),
      verseNumber: ref.verseNumber,
      chapterNumber: ref.chapterNumber,
      text: chapter?.error ? undefined : text,
      unavailable: !current && (!chapter || chapter.error || !text?.trim()),
      loading: chapter?.loading,
      langCode: audioPanel.languageCode,
      audioSource: audioPanel.role,
    };
  });

  // Stabilize by row content, rather than render-local arrays/maps, so unrelated drafting renders
  // cannot mint new playback input identity or reset a queue that still describes the same text.
  const audioRowsJson = JSON.stringify(audioRowDrafts);
  const ttsRows = useMemo(() => JSON.parse(audioRowsJson) as SourceAudioRow[], [audioRowsJson]);
  const chapterVerseRefs = useMemo(
    () =>
      ttsRows
        .filter(row => row.chapterNumber === projectItem.chapterNumber)
        .map(row => row.verseRef),
    [projectItem.chapterNumber, ttsRows]
  );

  // A single engine for the page: a thin seam over the API route (§6.1), no
  // per-verse state, so it must not be rebuilt on every render.
  const ttsEngine = useMemo(() => new ServerTtsEngine(), []);

  // Playback highlight geometry: the row elements the grid already registers,
  // measured against the target column's scroll container.
  const getTtsRowElement = useCallback(
    (verseRef: string) => {
      const parsed = parseVerseRef(verseRef, projectItem.chapterNumber);
      if (!parsed) return undefined;
      const { chapterNumber, verseNumber } = parsed;
      if (isChapterMode) return chapterSourceVerseRefs.current[verseNumber] ?? undefined;
      if (chapterNumber === projectItem.chapterNumber) return verseRefs.current[verseNumber];
      const group = fullPericopes?.find(group =>
        group.verses.some(
          ref => ref.chapterNumber === chapterNumber && ref.verseNumber === verseNumber
        )
      );
      const current = group?.verses.find(ref => ref.chapterNumber === projectItem.chapterNumber);
      return current ? verseRefs.current[current.verseNumber] : undefined;
    },
    [verseRefs, projectItem.chapterNumber, fullPericopes, isChapterMode]
  );
  const getTtsViewport = useCallback(
    () => (isChapterMode ? chapterSourceViewportRef.current : targetScrollRef.current),
    [isChapterMode, targetScrollRef]
  );

  const tts = useSourceTtsPlayback({
    engine: ttsEngine,
    rows: ttsRows,
    referenceBibleId: audioPanel.referenceBibleId,
    textBibleName: audioPanel.displayName,
    facts: providerFacts,
    // Assignment status is bootstrap metadata. Provider facts above remain authoritative and
    // missing identity/facts never turn this status into permission to synthesize.
    sourceLicence: { status: projectItem.ttsLicenseStatus },
    sourceChapter: {
      projectId: projectItem.projectId,
      bibleId: projectItem.bibleId,
      bookCode: projectItem.bookCode,
      chapter: projectItem.chapterNumber,
      languageCode: audioPanel.languageCode,
      role: audioPanel.role,
      textBibleKey: audioPanel.textBibleKey,
      selectedRecordingKey: audioPanel.selectedRecordingKey,
    },
    getRowElement: getTtsRowElement,
    getViewport: getTtsViewport,
    // Page-lifetime playback state is dropped on this key: the drafting route
    // swaps chapters without unmounting. Read-only `/view` uses the same guard.
    pageKey: String(projectItem.chapterAssignmentId),
    // The hook cannot be skipped when the flag is off (React forbids a
    // conditional hook call), so the gate is passed in. This is the MERGED
    // flag, so a local force-on keeps playback enabled (O3/O4).
    enabled: ttsEnabled,
  });

  const playbackRegistry = usePlaybackRegistry();
  const audioSurface = isChapterMode ? 'chapter' : isPericopeMode ? 'pericope' : 'verse';
  const previousAudioSurface = useRef(audioSurface);
  useLayoutEffect(() => {
    if (previousAudioSurface.current === audioSurface) return;
    previousAudioSurface.current = audioSurface;
    // A view change can replace every visible control while a run is sounding.
    // Pause it before paint so the new surface never describes audible playback as idle.
    playbackRegistry.silenceAll();
  }, [audioSurface, playbackRegistry]);
  // Selection identity only: it does not choose the recording provider. Keep
  // pageKey independent so switching back resumes and chapter continuation survives.
  const sourceSelectionKey = JSON.stringify(audioPanel.selectionIdentity);
  const previousSourceSelection = useRef(sourceSelectionKey);
  useEffect(() => {
    if (previousSourceSelection.current === sourceSelectionKey) return;
    previousSourceSelection.current = sourceSelectionKey;
    // The active run owns its captured OLD key, even though the new rows rendered.
    playbackRegistry.silenceAll();
  }, [playbackRegistry, sourceSelectionKey]);

  // Row identity for the queue is the verse number as a string; the grid asks
  // for it rather than assuming a format (T3).

  // Use the same source-row membership as the visible pericope controls.
  const ttsKeyboardGroups = isChapterMode
    ? [chapterVerseRefs]
    : isPericopeMode
      ? (pericopes ?? []).map(group => {
          const full =
            fullPericopes?.find(candidate => candidate.pericopeNumber === group.pericopeNumber) ??
            group;
          return orderedPericopeRefs(full).map(ref =>
            ttsVerseRefFor(ref.verseNumber, ref.chapterNumber)
          );
        })
      : null;
  const ttsCaretRef = ttsVerseRefFor(activeVerseId);
  const ttsCaretGroup = ttsKeyboardGroups?.find(refs => refs.includes(ttsCaretRef)) ?? [];

  // Audio shortcuts are mounted HERE, and only here,
  // because the caret belongs to drafting, not the queue. Verse mode acts on
  // that verse; pericope mode acts on its visible player, using the existing
  // scrub seek for a fresh/different caret verse and resuming its saved position.
  //
  // The lazy chapter chunk may still be loading: shortcuts become live only
  // after its visible player mounts.
  // Pause is app-wide, including while a clip is still loading.
  useTtsKeyboardShortcuts({
    enabled: ttsEnabled && (!isChapterMode || chapterPlayerMounted),
    onPlay: () =>
      ttsKeyboardGroups
        ? tts.playGroupAtVerse(ttsCaretGroup, ttsCaretRef)
        : tts.playVerse(ttsCaretRef),
    onPlayFromHere: () =>
      ttsKeyboardGroups
        ? tts.playFromGroups(ttsKeyboardGroups, ttsCaretRef)
        : tts.playFromVerse(ttsCaretRef),
    onPause: playbackRegistry.silenceAll,
    onRestart: () => {
      if (playbackRegistry.restartLive()) return;
      if (ttsKeyboardGroups) tts.restartGroup(ttsCaretGroup);
      else tts.restartVerse(ttsCaretRef);
    },
  });

  // G3a: pericope mode's own props. A different shape from the verse grid's on
  // purpose — that surface has no per-row control and no "play from here", so
  // handing it the row API would advertise behaviour it does not offer.
  // Undefined when the flag is off, exactly like the verse-mode props.
  const ttsPericopeGridProps = useMemo(
    () =>
      ttsEnabled
        ? {
            status: tts.status,
            groupView: tts.groupView,
            restartGroup: tts.restartGroup,
            seekGroup: tts.seekGroup,
            showRecordedNotice: tts.showRecordedNotice,
            activeVerseRef: tts.activeVerseRef,
            isGroupSpeaking: tts.isGroupSpeaking,
            playGroup: tts.playGroup,
            playFromGroup: tts.playFromGroup,
            pause: tts.pause,
            stop: tts.stop,
            verseRefFor: ttsVerseRefFor,
            servingFor: ttsShowServing ? tts.servingFor : undefined,
          }
        : undefined,
    [
      ttsEnabled,
      tts.status,
      tts.groupView,
      tts.restartGroup,
      tts.seekGroup,
      tts.showRecordedNotice,
      tts.activeVerseRef,
      tts.isGroupSpeaking,
      ttsShowServing,
      tts.servingFor,
      tts.playGroup,
      tts.playFromGroup,
      tts.pause,
      tts.stop,
      ttsVerseRefFor,
    ]
  );

  // Undefined when the flag is off — the grid then renders exactly as before.
  const ttsGridProps = useMemo(
    () =>
      ttsEnabled
        ? {
            activeVerseRef: tts.activeVerseRef,
            status: tts.status,
            aiMarkedKeys: tts.aiMarkedKeys,
            verseKey: tts.verseKey,
            playVerse: tts.playVerse,
            restartVerse: tts.restartVerse,
            verseRefFor: ttsVerseRefFor,
            servingFor: ttsShowServing ? tts.servingFor : undefined,
          }
        : undefined,
    [
      ttsEnabled,
      tts.activeVerseRef,
      tts.status,
      tts.aiMarkedKeys,
      tts.verseKey,
      tts.playVerse,
      tts.restartVerse,
      ttsVerseRefFor,
      ttsShowServing,
      tts.servingFor,
    ]
  );

  const renderPanelTwoPlaceholder = useCallback(
    (middleContent: React.ReactNode, isCenter = true) => {
      return (
        <div
          className='grid h-full items-start py-4'
          style={{ gridTemplateColumns: '2rem 1fr 1fr' }}
        >
          <div className='w-8' />
          <div className={`flex h-full justify-center px-6 ${isCenter ? 'items-center' : ''}`}>
            <div
              className={`bg-muted flex h-full w-full justify-center rounded-lg border-2 ${isCenter ? 'items-center' : 'pt-10'}`}
            >
              {middleContent}
            </div>
          </div>
          <div className='flex flex-col'>
            {sourceVerses.map(verse => (
              <div
                key={verse.verseNumber}
                ref={el => {
                  verseRefs.current[verse.verseNumber] = el;
                }}
                className='py-4'
              >
                <DraftingTargetColumn
                  activeVerseId={activeVerseId}
                  aiSuggestions={aiSuggestions}
                  canAddComment={canAddComment}
                  effectiveRevealedVerses={effectiveRevealedVerses}
                  handleActiveVerseChange={handleActiveVerseChange}
                  handleKeyDown={handleKeyDown}
                  handleTextChange={handleTextChangeWithTracking}
                  isAiActive={!!(projectItem.isAiEnabled && isDraft)}
                  isAiThresholdMet={isAiThresholdMet ?? false}
                  pericopeStartComment={pericopeStartComments.get(verse.verseNumber)}
                  readOnly={readOnly}
                  suggestionStatus={suggestionStatus}
                  textareaRefs={textareaRefs}
                  verseCommentCount={commentCountsByVerse?.[String(verse.verseNumber)]}
                  verseNumber={verse.verseNumber}
                  verses={verses}
                  onOpenVerseComments={commentsEnabled ? handleOpenVerseComments : undefined}
                />
              </div>
            ))}
          </div>
        </div>
      );
    },
    [
      sourceVerses,
      projectItem,
      activeVerseId,
      handleActiveVerseChange,
      handleKeyDown,
      handleTextChangeWithTracking,
      isDraft,
      readOnly,
      textareaRefs,
      verses,
      aiSuggestions,
      effectiveRevealedVerses,
      isAiThresholdMet,
      suggestionStatus,
      verseRefs,
      canAddComment,
      commentCountsByVerse,
      pericopeStartComments,
      commentsEnabled,
      handleOpenVerseComments,
    ]
  );

  return (
    <div className='flex h-full flex-col overflow-hidden'>
      <AssistantNavigationBridge
        navigation={{
          context: assistantSelection?.context ?? rawAssistantContext,
          ready: assistantEnabled && assistantContextReady,
          passageChapters: assistantContextReady
            ? [
                ...new Set(
                  fullPericopes
                    .find(group =>
                      group.verses.some(
                        verse =>
                          verse.chapterNumber === projectItem.chapterNumber &&
                          verse.verseNumber === activeVerseId
                      )
                    )
                    ?.verses.map(verse => verse.chapterNumber) ?? [projectItem.chapterNumber]
                ),
              ]
            : undefined,
          intent: `${projectItem.projectId}:${projectItem.chapterAssignmentId}`,
        }}
      />
      <RecordedNoticeDialog notice={tts.recordedNoticeDialog} onClose={tts.closeRecordedNotice} />
      <StageAdvanceWarningDialog
        isSubmitting={submitChapterMutation.isPending}
        open={isStageWarningOpen}
        openCount={commentSummary?.openThreadCount ?? 0}
        stageName={currentStageName}
        onAdvanceAnyway={() => void handleAdvanceAnyway()}
        onClose={() => setIsStageWarningOpen(false)}
        onReviewComments={() => {
          setIsStageWarningOpen(false);
          handleReviewWarningComments();
        }}
      />
      <DraftingHeader
        activeFindingsCount={activeFindingsCount}
        buttonText={buttonText}
        hasAnyAudio={hasAnyAudio}
        hasAnyError={hasAnyError}
        isAnythingSaving={isAnythingSaving}
        isAudioLoading={isAudioLoading}
        isComplete={isComplete}
        isDraft={isDraft}
        isPM={isPM}
        isSubmitting={checkingComments || submitChapterMutation.isPending}
        isTranslationComplete={isTranslationComplete}
        progressPercentage={progressPercentage}
        projectItem={projectItem}
        readOnly={readOnly}
        showPanelToggle={!readOnly || commentsEnabled}
        showResources={showResources}
        onBack={handleBack}
        onSubmit={handleSubmit}
        onToggleResources={toggleResources}
      />

      <div ref={containerRef} className='flex h-full overflow-hidden'>
        {showResources && (isInitializedRef.current || effectiveActiveLeftTab === 'comments') && (
          <DraftingResourceSidebar
            key={projectItem.chapterAssignmentId}
            activeFindingsCount={activeFindingsCount}
            activeLeftTab={effectiveActiveLeftTab}
            assistantContent={
              <AssistantPanel
                context={assistantSelection?.context ?? rawAssistantContext}
                contextError={isPericopeError}
                contextReady={assistantContextReady}
                localForceOn={assistantForceOn}
                nextContext={nextAssistantContext}
                reference={assistantSelection?.reference ?? null}
                onRetryContext={() => {
                  void refetchPericopes();
                }}
              />
            }
            checksContent={
              <ChecksPanel
                globalIgnoresAvailable={globalIgnoresAvailable}
                isError={checkQuery.isError}
                resolved={resolved}
                verseTextBySntId={verseTextBySntId}
                onIgnoreEverywhere={ignoreEverywhere}
                onIgnoreHere={ignoreHere}
                onStopIgnoringEverywhere={stopIgnoringEverywhere}
                onUndo={undoOccurrence}
              />
            }
            clearBibleRef={clearBibleRef}
            commentsContent={commentsEnabled ? <CommentsPanel {...panelProps} /> : undefined}
            containerRef={containerRef}
            currentLanguage={currentLanguage}
            currentResource={currentResource}
            openThreadCount={commentSummary?.openThreadCount ?? 0}
            projectItem={projectItem}
            resourceNames={RESOURCE_NAMES}
            resourceVerseId={resourceVerseId}
            selectedBibleId={resourcePanelSelectedBibleId}
            setCurrentLanguage={setCurrentLanguage}
            setCurrentResource={setCurrentResource}
            showAssistantTab={assistantEnabled}
            showChecksTab={checksEnabled && !readOnly}
            onBibleErrorChange={handleBibleErrorChange}
            onBibleLoadingChange={handleBibleLoadingChange}
            onBibleSelect={handleBibleSelect}
            onBibleVersesChange={handleBibleVersesChange}
            onTabChange={handleTabChange}
          />
        )}

        <div className='w-full flex-1 overflow-hidden'>
          {isChapterMode ? (
            <Suspense
              fallback={
                <div
                  className='flex h-full items-center justify-center'
                  data-testid='chapter-view-loading'
                >
                  <Loader2 className='text-muted-foreground h-8 w-8 animate-spin' />
                </div>
              }
            >
              <RepeatedWordsContext.Provider value={repeatedWords}>
                <DraftingChapterView
                  activeAudioVerseRef={ttsEnabled ? tts.activeVerseRef : null}
                  activeBibleTabId={activeBibleTabId}
                  bibleContentError={bibleContentError}
                  bibleContentLoading={bibleContentLoading}
                  bibleVerseMap={bibleVerseMap}
                  canAddComment={canAddComment}
                  chapterVerseRefs={chapterVerseRefs}
                  commentCountsByVerse={commentCountsByVerse}
                  externalVerseSelection={externalVerseSelection}
                  handleActiveVerseChange={handleActiveVerseChange}
                  handleTextChange={handleTextChangeWithTracking}
                  outlined={showResources}
                  pericopeStartComments={pericopeStartComments}
                  playback={ttsPericopeGridProps}
                  projectItem={projectItem}
                  readOnly={readOnly}
                  resourceBibleTab={resourceBibleTab}
                  selectedPanel={selectedPanel}
                  sourceVerseRefs={chapterSourceVerseRefs}
                  sourceVerses={sourceVerses}
                  sourceViewportRef={chapterSourceViewportRef}
                  verses={verses}
                  onBibleTabClose={handleBibleTabClose}
                  onBibleTabSelect={handleBibleTabSelect}
                  onOpenVerseComments={commentsEnabled ? handleOpenVerseComments : undefined}
                  onPlayerMounted={setChapterPlayerMounted}
                />
              </RepeatedWordsContext.Provider>
            </Suspense>
          ) : (
            <div
              className={`${showResources ? 'ml-0' : 'ml-2'} grid h-full w-full content-start`}
              style={{
                gridTemplateColumns: isPericopeMode ? '1fr 1fr' : '2rem 1fr 1fr',
                gridTemplateRows: 'auto 1fr',
                scrollbarGutter: 'stable',
              }}
            >
              {!isPericopeMode && <div className='bg-background sticky top-0 z-10 w-8 px-4 py-3' />}
              <div className='bg-background sticky top-0 z-10 min-w-0 px-6 py-3'>
                <BibleTabList
                  activeTabId={activeBibleTabId}
                  resourceTab={resourceBibleTab}
                  sourceLabel={projectItem.bibleName}
                  onClose={handleBibleTabClose}
                  onSelect={handleBibleTabSelect}
                />
              </div>

              <div className='bg-background sticky top-0 z-10 px-6 py-3'>
                <h3 className='dark:text-foreground text-2xl font-bold text-slate-800'>
                  {projectItem.targetLanguage}
                </h3>
              </div>

              <div
                className={`col-span-full flex flex-col overflow-hidden ${showResources ? 'h-full rounded-md border' : ''}`}
              >
                <div
                  ref={targetScrollRef}
                  className='relative flex h-full flex-col overflow-y-auto'
                  style={{ scrollbarGutter: 'stable' }}
                  onScroll={() => !readOnly && updateButtonPosition()}
                >
                  {displayMode === 'pericope' && (isPericopeError || pericopeContext.isError) && (
                    <div className='flex items-center gap-3 px-6 py-3 text-sm' role='alert'>
                      <span>
                        {t('pericopeContextLoadError', 'Could not load the complete pericope.')}
                      </span>
                      <Button
                        size='sm'
                        variant='outline'
                        onClick={() => {
                          if (isPericopeError) void refetchPericopes();
                          if (pericopeContext.isError) void pericopeContext.refetch();
                        }}
                      >
                        {t('retry', 'Retry')}
                      </Button>
                    </div>
                  )}
                  {isPericopeMode && pericopeContext.isLoading && (
                    <p className='text-muted-foreground px-6 py-2 text-sm' role='status'>
                      {t('pericopeContextLoading', 'Loading the rest of the pericope...')}
                    </p>
                  )}
                  {showResourceBiblePlaceholder &&
                    bibleContentLoading &&
                    renderPanelTwoPlaceholder(
                      <Loader2 className='text-muted-foreground h-6 w-6 animate-spin' />,
                      true
                    )}

                  {showResourceBiblePlaceholder &&
                    !bibleContentLoading &&
                    renderPanelTwoPlaceholder(
                      <PericopeText className='px-6 text-center' isError={bibleContentError} />,
                      false
                    )}

                  {!showResourceBiblePlaceholder && (
                    <>
                      {displayMode === 'pericope' && isPericopeLoading ? (
                        <div className='flex h-full items-center justify-center py-12'>
                          <Loader2 className='text-muted-foreground h-8 w-8 animate-spin' />
                        </div>
                      ) : isPericopeMode && pericopes ? (
                        <RepeatedWordsContext.Provider value={repeatedWords}>
                          <DraftingGridPericope
                            activeVerseId={activeVerseId}
                            adjacentVerseCounts={adjacentVerseCounts}
                            aiSuggestions={aiSuggestions}
                            bibleContentError={bibleContentError}
                            bibleContentLoading={bibleContentLoading}
                            bibleVerseMap={bibleVerseMap}
                            canCommentOnChapter={chapter =>
                              chapter === projectItem.chapterNumber
                                ? canAddComment
                                : commentSummary?.adjacentChapterCommentability[chapter] === true
                            }
                            caretRequest={caretRequest}
                            commentCountsByVerse={commentCountsByVerse}
                            contextChapters={pericopeContext.chapters}
                            fullPericopes={fullPericopes}
                            globalNextUntouchedVerse={globalNextUntouchedVerse}
                            handleActiveVerseChange={handleActiveVerseChange}
                            handleKeyDown={handleKeyDown}
                            handleNextClick={handleNextClick}
                            handleNextPericopeClick={handleNextPericopeClick}
                            handleTextChange={handleTextChangeWithTracking}
                            handleTitleChange={handleTitleChange}
                            isAiActive={!!(projectItem.isAiEnabled && isDraft)}
                            isAiThresholdMet={isAiThresholdMet ?? false}
                            isTranslationComplete={isTranslationComplete}
                            pericopeOpenCounts={pericopeOpenCounts}
                            pericopes={pericopes}
                            projectItem={projectItem}
                            readOnly={readOnly}
                            resourceBibleId={activeResourceBibleTab?.id}
                            selectedPanel={selectedPanel}
                            sourceVerses={sourceVerses}
                            suggestionStatus={suggestionStatus}
                            textareaRefs={textareaRefs}
                            tts={ttsPericopeGridProps}
                            verseRefs={verseRefs}
                            verses={verses}
                            onOpenPericopeComments={
                              commentsEnabled ? handleOpenPericopeComments : undefined
                            }
                            onOpenPericopeVerseBadge={
                              commentsEnabled ? handleOpenPericopeVerseBadge : undefined
                            }
                          />
                        </RepeatedWordsContext.Provider>
                      ) : (
                        <DraftingGridVerse
                          activeVerseId={activeVerseId}
                          aiSuggestions={aiSuggestions}
                          bibleContentError={bibleContentError}
                          bibleContentLoading={bibleContentLoading}
                          bibleVerseMap={bibleVerseMap}
                          canAddComment={canAddComment}
                          commentCountsByVerse={commentCountsByVerse}
                          effectiveRevealedVerses={effectiveRevealedVerses}
                          getPericopeStyle={getPericopeStyle}
                          handleActiveVerseChange={handleActiveVerseChange}
                          handleKeyDown={handleKeyDown}
                          handleTextChange={handleTextChangeWithTracking}
                          isAiActive={!!(projectItem.isAiEnabled && isDraft)}
                          isAiThresholdMet={isAiThresholdMet ?? false}
                          pericopeStartComments={pericopeStartComments}
                          readOnly={readOnly}
                          selectedPanel={selectedPanel}
                          sourceVerses={sourceVerses}
                          suggestionStatus={suggestionStatus}
                          textareaRefs={textareaRefs}
                          tts={ttsGridProps}
                          verseRefs={verseRefs}
                          verses={verses}
                          onLayoutChange={resizeAndPosition}
                          onOpenVerseComments={
                            commentsEnabled ? handleOpenVerseComments : undefined
                          }
                        />
                      )}
                    </>
                  )}

                  {!readOnly &&
                    !isPericopeMode &&
                    !isPericopeLoading &&
                    lastRevealedVerseNumber < totalSourceVerses && (
                      <div className='absolute right-4 z-10' style={{ top: buttonTop }}>
                        <TooltipProvider delayDuration={300}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                className={`bg-primary flex items-center gap-2 px-6 py-2 font-medium shadow-lg transition-all ${
                                  isNextButtonEnabled && !roleChangeWarning
                                    ? 'hover:bg-primary-hover cursor-pointer text-white'
                                    : 'cursor-not-allowed bg-gray-300 text-gray-500'
                                }`}
                                disabled={!isNextButtonEnabled || roleChangeWarning}
                                onClick={handleNextClick}
                              >
                                {t('nextVerse', 'Next Verse')}
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent
                              align='center'
                              className='bg-popover text-popover-foreground border-border rounded-md border px-4 py-2.5 text-sm font-semibold whitespace-nowrap shadow-lg'
                              side='top'
                              sideOffset={8}
                            >
                              <div className='flex items-center gap-2'>
                                <span>{t('nextVerse', 'Next Verse')}</span>
                                <span className='bg-muted text-muted-foreground flex h-5 items-center rounded border px-1.5 font-mono text-[10px]'>
                                  Enter ↵
                                </span>
                              </div>
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      </div>
                    )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
