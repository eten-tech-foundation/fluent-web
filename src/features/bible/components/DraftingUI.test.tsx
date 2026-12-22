import { type ComponentProps, type ReactNode, useState } from 'react';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render as renderUi, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { DisplayModeToggle } from '@/components/DisplayModeToggle';
import { DraftingUI } from '@/features/bible/components/DraftingUI';
import type { AiHeadingSuggestion } from '@/features/bible/hooks/useAiSuggestions';
import type { SavePayload } from '@/features/bible/hooks/useBibleTextDebounce';
import type * as ResourcePanelModule from '@/features/resources/components/ResourcePanel';
import { PlaybackRegistryProvider } from '@/features/tts';
import { config } from '@/lib/config';
import {
  ChapterAssignmentStatus,
  type ProjectItem,
  type Source,
  type TargetVerse,
  type User,
  type UserDetail,
  type VerseMarkers,
} from '@/lib/types';
import { useAppStore } from '@/store/store';
import {
  BIBLE_UNAVAILABLE_MESSAGE,
  initDraftingTestI18n,
  NO_CONTENT_MESSAGE,
} from '@/test/drafting-i18n';
import { server } from '@/test/msw/server';
import { createTestQueryClient } from '@/test/render';

import type * as ReactRouter from '@tanstack/react-router';
import type * as ReactI18next from 'react-i18next';

function TestProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createTestQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <PlaybackRegistryProvider>{children}</PlaybackRegistryProvider>
    </QueryClientProvider>
  );
}

const render = (ui: ReactNode) => renderUi(ui, { wrapper: TestProviders });

// Mock TanStack Router
const { mockNavigate, mockBack, mockUseLocation } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockBack: vi.fn(),
  mockUseLocation: vi.fn().mockReturnValue({ pathname: '/test', search: {} }),
}));

vi.mock('@tanstack/react-router', async importOriginal => {
  const actual = await importOriginal<typeof ReactRouter>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return
    useLocation: () => mockUseLocation(),
    useRouter: () => ({
      history: {
        back: mockBack,
      },
    }),
  };
});

// i18n is mocked so accessible names are the inline defaults with interpolated tokens. The
// empty-passage message is the exception: it is asserted against the shipped English text (#471).
// Partial so initDraftingTestI18n still finds initReactI18next.
vi.mock('react-i18next', async importOriginal => {
  const { default: enCommon } = await import('../../../../public/locales/en/common.json');
  return {
    ...(await importOriginal<typeof ReactI18next>()),
    useTranslation: () => ({
      t: (
        key: string,
        defaultOrOptions?: string | Record<string, unknown>,
        maybeOptions?: Record<string, unknown>
      ) => {
        if (key === 'noContentAvailable') return enCommon.noContentAvailable;
        const opts = (typeof defaultOrOptions === 'object' ? defaultOrOptions : maybeOptions) ?? {};
        const template =
          typeof defaultOrOptions === 'string'
            ? defaultOrOptions
            : typeof opts.defaultValue === 'string'
              ? opts.defaultValue
              : key;
        return template.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(opts[name] ?? ''));
      },
      i18n: { language: 'en', changeLanguage: vi.fn() },
    }),
  };
});

// Mock hooks
const mockUseAddTranslatedVerse = vi.fn();
const mockUseSubmitChapter = vi.fn();
const mockUseChapterPresence = vi.fn();
const mockUseResourceState = vi.fn();
const mockUseSaveResourceState = vi.fn();
const mockUseDrafting = vi.fn();
const mockUsePericope = vi.fn();
const mockUsePericopeContext = vi.fn();
const mockUseChapterAudio = vi.fn().mockReturnValue({
  data: undefined,
  isLoading: false,
  error: null,
});

vi.mock('@/features/audio/hooks/useChapterAudio', () => ({
  useChapterAudio: (...args: unknown[]) => mockUseChapterAudio(...args) as unknown,
}));

vi.mock('@/features/bible/hooks/useBibleTarget', () => ({
  useAddTranslatedVerse: () => mockUseAddTranslatedVerse() as unknown,
  useSubmitChapter: () => mockUseSubmitChapter() as unknown,
}));

vi.mock('@/features/bible/hooks/useChapterPresence', () => ({
  useChapterPresence: (...args: unknown[]) => mockUseChapterPresence(...args) as unknown,
}));

vi.mock('@/features/bible/hooks/useResourceStatePersistence', () => ({
  useResourceState: () => mockUseResourceState() as unknown,
  useSaveResourceState: () => mockUseSaveResourceState() as unknown,
}));

vi.mock('@/features/bible/hooks/useDrafting', () => ({
  useDrafting: (props: unknown) => mockUseDrafting(props) as unknown,
}));

const mockUseAiSuggestions = vi.fn((..._args: unknown[]) => ({
  suggestions: {} as Record<number, string>,
  headingSuggestions: {} as Record<string, AiHeadingSuggestion>,
  isAiThresholdMet: false,
  suggestionStatus: 'idle',
}));
const mockTrackAiUsage = vi.fn();
const mockTrackAiUsageAsync = vi.fn<(payload: unknown) => Promise<void>>();

vi.mock('@/features/bible/hooks/useAiSuggestions', () => ({
  useAiSuggestions: (...args: unknown[]) => mockUseAiSuggestions(...args),
  useTrackAiUsage: () => ({
    mutate: mockTrackAiUsage,
    mutateAsync: mockTrackAiUsageAsync,
    isPending: false,
  }),
}));

// The rich text surface is covered in `PericopeRteGroup.test.tsx`; standing it in here keeps the
// ~180 KB editor out of this suite while still exercising the flag's branch.
vi.mock('@/features/bible/components/PericopeRteGroup', () => ({
  PericopeRteGroup: () => <div data-testid='pericope-rte-group' />,
}));

/**
 * The chapter view travels as its own chunk, and what the pane shows while it is in flight is the
 * point of the suite at the bottom of this file. The mocked module resolves only when a test lets
 * it, which is the slow connection the fallback exists for.
 */
const chapterChunk = vi.hoisted(() => {
  let arrive = () => {};
  const onTheWire = new Promise<void>(resolve => {
    arrive = resolve;
  });
  return { onTheWire, deliver: () => arrive() };
});

vi.mock('@/features/bible/components/DraftingChapterView', async () => {
  await chapterChunk.onTheWire;
  return { DraftingChapterView: () => <div data-testid='chapter-view' /> };
});

vi.mock('@/features/bible/hooks/usePericope', () => ({
  usePericope: (props: unknown) => mockUsePericope(props) as unknown,
}));

// These tests isolate drafting behavior with chapter-local fixtures. Cross-chapter loading
// and saving use the real hooks in CrossChapterDrafting.test.tsx.
vi.mock('@/features/bible/hooks/usePericopeContext', () => ({
  usePericopeContext: () => mockUsePericopeContext() as unknown,
}));

// Mock the Repeated Word Check hooks (Phase 4). These wrap TanStack Query /
// fetch; this suite exercises drafting/pericope/resource behavior, not the
// check itself (which is unit-tested in `useRepeatedWordsCheck.test.ts` and the
// checks-feature component tests). Mocking them keeps DraftingUI renderable
// without a QueryClientProvider and with no network I/O.
vi.mock('@/features/checks/hooks/useSuppressions', () => ({
  useSuppressions: () => ({
    occurrenceRules: {},
    globalRules: {},
    globalIgnoresAvailable: false,
    settingsProbeResolved: true,
    ignoreHere: vi.fn(),
    ignoreEverywhere: vi.fn(),
    undoOccurrence: vi.fn(),
    stopIgnoringEverywhere: vi.fn(),
  }),
}));

vi.mock('@/features/checks/hooks/useRepeatedWordsCheck', () => ({
  useRepeatedWordsCheck: () => ({ data: undefined, isError: false }),
}));

vi.mock('@/features/checks/hooks/useResolvedFindings', () => ({
  useResolvedFindings: () => ({ active: [], inactive: [] }),
}));

// Mock the feature-flags selector. The Repeated Word Check tab/query are gated
// on `useFeatureFlag('repeatedWordCheck')` (feature-flags proposal D5–D7); this
// hook wraps TanStack Query / fetch, so mocking it keeps DraftingUI renderable
// with no network I/O. Default: feature ON, so the existing tests exercise the
// full Checks surface; individual tests flip `mockFeatureFlag` to false to
// assert the hidden state.
const mockFeatureFlag = vi.fn<(name: string) => boolean>(() => true);
const mockAssistantPanel = vi.hoisted(() => vi.fn());

vi.mock('@/features/flags', () => ({
  useFeatureFlag: (name: string) => mockFeatureFlag(name) as unknown,
  // DraftingUI reads the source-TTS flag through `useFeatureFlags` so that it
  // can take the raw override from the same call — `flagOverrides.ts` permits
  // exactly one override read site. No override here: the verification tint
  // stays off and the playback wash is the ordinary one.
  useFeatureFlags: () => ({
    features: {
      sourceAudio: mockFeatureFlag('sourceAudio'),
      repeatedWordCheck: true,
      assistant: mockFeatureFlag('assistant'),
      comments: mockFeatureFlag('comments'),
    },
    overrides: {},
  }),
}));

vi.mock('@/features/assistant/components/AssistantPanel', () => ({
  AssistantPanel: (props: {
    context: { chapter: number; activeVerse: number };
    reference: string | null;
  }) => {
    mockAssistantPanel(props);
    return (
      <div data-testid='mock-assistant-panel'>
        <span data-testid='mock-assistant-context'>
          {props.context.chapter}:{props.context.activeVerse}
        </span>
        <span data-testid='mock-assistant-reference'>{props.reference}</span>
      </div>
    );
  },
}));

const resourcePanelMode = vi.hoisted(() => ({ real: false }));

// Most drafting tests isolate resources. Regression tests below use the real
// panel and hooks with only the remote API responses intercepted.
vi.mock('@/features/resources/components/ResourcePanel', async importOriginal => {
  const actual = await importOriginal<typeof ResourcePanelModule>();
  return {
    ResourcePanel: (props: ComponentProps<typeof actual.ResourcePanel>) => {
      if (resourcePanelMode.real) return <actual.ResourcePanel {...props} />;
      const {
        activeVerseId,
        initialResource,
        selectedBibleId,
        onBibleErrorChange,
        onBibleLoadingChange,
        onBibleSelect,
        onBibleVersesChange,
        onResourceChange,
      } = props;
      const handleSelectBible = () => {
        onBibleSelect?.({ id: 'aq-alternative', label: 'Alternative Bible', language: 'eng' });
        onBibleLoadingChange?.('aq-alternative', false);
        onBibleVersesChange?.('aq-alternative', [
          { verseNumber: 1, text: 'Alternative verse 1 text' },
          { verseNumber: 2, text: 'Alternative verse 2 text' },
        ]);
      };
      const handleSelectSecondBible = () => {
        onBibleSelect?.({ id: 'yv-second', label: 'Second Bible', language: 'eng' });
        onBibleLoadingChange?.('yv-second', false);
        onBibleVersesChange?.('yv-second', [
          { verseNumber: 1, text: 'Second Bible verse 1 text' },
          { verseNumber: 2, text: 'Second Bible verse 2 text' },
        ]);
      };
      // A Bible with nothing for this passage: panel 2 is selected but has no verses, which is what
      // puts the drafting page on its panel-two placeholder.
      const handleSelectEmptyBible = () => {
        onBibleSelect?.({ id: 'aq-empty', label: 'Empty Bible', language: 'eng' });
        onBibleLoadingChange?.('aq-empty', false);
        onBibleVersesChange?.('aq-empty', []);
      };
      const handleSelectLoadingBible = () => {
        onBibleSelect?.({ id: 'aq-loading', label: 'Loading Bible', language: 'eng' });
      };
      // Verse 2 is missing, so its row shows whichever state the request is in.
      const handleSelectPartialBible = () => {
        onBibleSelect?.({ id: 'aq-partial', label: 'Partial Bible', language: 'eng' });
        onBibleLoadingChange?.('aq-partial', false);
        onBibleVersesChange?.('aq-partial', [{ verseNumber: 1, text: 'Partial verse 1 text' }]);
      };
      return (
        <div data-testid='mock-resource-panel'>
          <span>Mock Resource Panel - Active Verse {activeVerseId}</span>
          <span data-testid='mock-selected-bible'>{selectedBibleId ?? 'none'}</span>
          <span data-testid='mock-current-resource'>{initialResource?.id ?? 'none'}</span>
          <button onClick={handleSelectBible}>Select Alternative Bible</button>
          <button
            onClick={() =>
              onBibleSelect?.({ id: 'aq-alternative', label: 'Alternative Bible', language: 'eng' })
            }
          >
            Reselect Alternative Bible
          </button>
          <button onClick={handleSelectSecondBible}>Select Second Bible</button>
          <button onClick={handleSelectEmptyBible}>Select Empty Bible</button>
          <button onClick={handleSelectLoadingBible}>Select Loading Bible</button>
          <button onClick={handleSelectPartialBible}>Select Partial Bible</button>
          <button onClick={() => onBibleLoadingChange?.('aq-partial', true)}>
            Refetch Partial Bible
          </button>
          <button onClick={() => onBibleErrorChange?.('aq-partial', true)}>
            Fail Partial Bible
          </button>
          <button
            onClick={() => {
              onBibleVersesChange?.('aq-loading', [
                { verseNumber: 1, text: 'Replaced Bible response' },
              ]);
              onBibleLoadingChange?.('aq-loading', false);
              onBibleErrorChange?.('aq-loading', true);
            }}
          >
            Finish Replaced Bible Request
          </button>
          <button onClick={() => onResourceChange?.({ id: 'UWTranslationNotes', name: 'TN' })}>
            Select Notes Resource
          </button>
        </div>
      );
    },
  };
});

const mockProjectItem: ProjectItem = {
  chapterAssignmentId: 1,
  projectId: 100,
  projectName: 'Spanish Project',
  projectUnitId: 10,
  bibleId: 1,
  bibleName: 'WEB',
  targetLanguage: 'Spanish',
  targetLangCode: 'spa',
  bookId: 1,
  book: 'Genesis',
  chapterStatus: ChapterAssignmentStatus.DRAFT,
  chapterNumber: 1,
  totalVerses: 2,
  completedVerses: 0,
  submittedTime: null,
  bookCode: 'GEN',
  sourceLangCode: 'eng',
};

const mockSourceVerses: Source[] = [
  { id: 101, verseNumber: 1, text: 'In the beginning God created the heaven and the earth.' },
  { id: 102, verseNumber: 2, text: 'And the earth was without form, and void.' },
];

const mockTargetVerses: TargetVerse[] = [
  { verseNumber: 1, content: 'En el principio creó Dios los cielos y la tierra.' },
  { verseNumber: 2, content: '' },
];

const defaultDraftingHookResult = (overrides = {}) => ({
  verses: mockTargetVerses,
  activeVerseId: 1,
  revealedVerses: new Set([1]),
  buttonTop: 150,
  lastRevealedVerseHasContent: true,
  lastRevealedVerseNumber: 1,
  targetScrollRef: { current: null },
  textareaRefs: { current: {} },
  verseRefs: { current: {} },
  getSaveStatus: vi.fn(() => ({
    showLoader: false,
    hasRetryScheduled: false,
    hasUnsavedChanges: false,
  })),
  saveImmediately: vi.fn(),
  handleTextChange: vi.fn(),
  handleActiveVerseChange: vi.fn(),
  moveToNextVerse: vi.fn(),
  revealNextVerse: vi.fn(),
  updateButtonPosition: vi.fn(),
  resizeAndPosition: vi.fn(),
  ...overrides,
});

const defaultPericopeHookResult = (overrides = {}) => ({
  pericopes: [
    {
      pericopeNumber: '1',
      pericopeTitle: 'Creation',
      verses: [
        { chapterNumber: 1, verseNumber: 1 },
        { chapterNumber: 1, verseNumber: 2 },
      ],
    },
  ],
  fullPericopes: [
    {
      pericopeNumber: '1',
      pericopeTitle: 'Creation',
      verses: [
        { chapterNumber: 1, verseNumber: 1 },
        { chapterNumber: 1, verseNumber: 2 },
      ],
    },
  ],
  isPericopeMode: false,
  isPericopeLoading: false,
  getPericopeStyle: vi.fn(() => 'border-border'),
  currentPericopeGroup: null,
  globalNextUntouchedVerse: null,
  resourceVerseId: 1,
  effectiveRevealedVerses: new Set([1]),
  isNextButtonEnabled: true,
  handleNextClick: vi.fn(),
  handleNextPericopeClick: vi.fn(),
  ...overrides,
});

describe('DraftingUI', () => {
  beforeAll(initDraftingTestI18n);

  beforeEach(() => {
    vi.clearAllMocks();
    mockTrackAiUsageAsync.mockReset().mockResolvedValue(undefined);
    resourcePanelMode.real = false;

    // Default: Repeated Word Check feature ON (see mock definition above).
    mockFeatureFlag.mockImplementation(name => name !== 'assistant');

    mockUseAddTranslatedVerse.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    });

    mockUseSubmitChapter.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    });

    mockUseChapterPresence.mockReturnValue({
      editorName: null,
    });

    mockUseResourceState.mockReturnValue({
      data: null,
      isFetched: true,
    });

    mockUseSaveResourceState.mockReturnValue({
      mutate: vi.fn(),
    });

    // Default to Verse Mode
    useAppStore.setState({
      displayMode: 'verse',
      manualAiEnable: null,
      userdetail: {
        id: 1,
        username: 'testuser',
        activeRoleName: 'Project Translator',
      } as unknown as UserDetail,
    });

    mockUseDrafting.mockReturnValue(defaultDraftingHookResult());
    mockUsePericope.mockReturnValue(defaultPericopeHookResult());
    mockUsePericopeContext.mockReturnValue({
      chapters: new Map(),
      isLoading: false,
      isError: false,
    });
    mockUseAiSuggestions.mockReturnValue({
      suggestions: {},
      headingSuggestions: {},
      isAiThresholdMet: false,
      suggestionStatus: 'idle',
    });
  });

  describe('with the real resource panel', () => {
    let queryClient: QueryClient;

    beforeEach(() => {
      resourcePanelMode.real = true;
      queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      server.use(
        http.get(`${config.api.url}/aquifer/languages`, () =>
          HttpResponse.json([
            {
              id: 1,
              code: 'eng',
              localizedDisplay: 'English',
              englishDisplay: 'English',
              scriptDirection: 'LTR',
            },
            {
              id: 2,
              code: 'spa',
              localizedDisplay: 'Spanish',
              englishDisplay: 'Spanish',
              scriptDirection: 'LTR',
            },
          ])
        ),
        http.get(`${config.api.url}/aquifer/resources/collections/:resource`, () =>
          HttpResponse.json({
            availableLanguages: [
              { languageId: 1, languageCode: 'eng', displayName: 'English', resourceItemCount: 1 },
            ],
          })
        ),
        http.get(`${config.api.url}/aquifer/resources/search`, () =>
          HttpResponse.json({ items: [] })
        ),
        http.get(`${config.api.url}/aquifer/bibles`, ({ request }) => {
          const spanish = new URL(request.url).searchParams.get('languageCode') === 'spa';
          return HttpResponse.json([
            {
              id: spanish ? 2 : 1,
              name: spanish ? 'Spanish Bible' : 'English Bible',
              abbreviation: spanish ? 'SPA' : 'ENG',
            },
          ]);
        }),
        http.get(`${config.api.url}/youversion/bibles`, () => HttpResponse.json([])),
        http.get(`${config.api.url}/aquifer/bibles/:id/texts`, ({ params }) =>
          HttpResponse.json({
            chapters: [
              {
                number: 1,
                verses: [{ number: 1, text: `Bible ${String(params.id)} verse content` }],
              },
            ],
          })
        )
      );
    });

    afterEach(() => queryClient.clear());

    const openResources = async () => {
      const user = userEvent.setup();
      render(
        <QueryClientProvider client={queryClient}>
          <DraftingUI
            projectItem={mockProjectItem}
            sourceVerses={mockSourceVerses}
            targetVerses={mockTargetVerses}
            userdetail={{ id: 1 } as unknown as User}
          />
        </QueryClientProvider>
      );
      await user.click(screen.getByRole('button', { name: 'Show Resources', pressed: false }));
      await user.click(await screen.findByRole('button', { name: 'Bibles' }));
      return user;
    };

    const selectLanguage = async (user: ReturnType<typeof userEvent.setup>, language: string) => {
      await user.click(await screen.findByRole('combobox'));
      await user.click(screen.getByRole('button', { name: language }));
    };

    it.each([500, 503])('shows Aquifer HTTP %s as an error in verse mode', async status => {
      server.use(
        http.get(
          `${config.api.url}/aquifer/bibles/1/texts`,
          () => new HttpResponse(null, { status })
        )
      );
      const user = await openResources();
      await selectLanguage(user, 'English');
      await user.click(await screen.findByText('ENG — English Bible'));

      expect(await screen.findByText(BIBLE_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
      expect(screen.queryByText(NO_CONTENT_MESSAGE)).not.toBeInTheDocument();
      await user.click(screen.getByRole('tab', { name: 'WEB' }));
      expect(
        screen.getByText('In the beginning God created the heaven and the earth.')
      ).toBeInTheDocument();
      expect(screen.queryByText(BIBLE_UNAVAILABLE_MESSAGE)).not.toBeInTheDocument();
    });

    it('keeps Aquifer 404 unavailable rather than showing a server error', async () => {
      server.use(
        http.get(
          `${config.api.url}/aquifer/bibles/1/texts`,
          () => new HttpResponse(null, { status: 404 })
        )
      );
      const user = await openResources();
      await selectLanguage(user, 'English');
      await user.click(await screen.findByText('ENG — English Bible'));

      expect(await screen.findByText(NO_CONTENT_MESSAGE)).toBeInTheDocument();
      expect(screen.queryByText(BIBLE_UNAVAILABLE_MESSAGE)).not.toBeInTheDocument();
    });

    it.each([undefined, '', '   '])(
      'shows the missing-content message for an unavailable verse (%s)',
      async missingText => {
        server.use(
          http.get(`${config.api.url}/aquifer/bibles/1/texts`, () =>
            HttpResponse.json({
              chapters: [
                {
                  number: 1,
                  verses: [
                    { number: 1, text: 'Available resource verse' },
                    ...(missingText === undefined ? [] : [{ number: 2, text: missingText }]),
                  ],
                },
              ],
            })
          )
        );
        const user = await openResources();
        await selectLanguage(user, 'English');
        await user.click(await screen.findByText('ENG — English Bible'));

        expect(await screen.findByText('Available resource verse')).toBeInTheDocument();
        expect(screen.getByText(NO_CONTENT_MESSAGE)).toBeInTheDocument();
        expect(screen.queryByText(mockSourceVerses[1].text)).not.toBeInTheDocument();
      }
    );

    it('keeps cached Aquifer text and reports missing verses as an error after a failed refetch', async () => {
      const user = await openResources();
      await selectLanguage(user, 'English');
      await user.click(await screen.findByText('ENG — English Bible'));
      expect(await screen.findByText('Bible 1 verse content')).toBeInTheDocument();
      server.use(
        http.get(
          `${config.api.url}/aquifer/bibles/1/texts`,
          () => new HttpResponse(null, { status: 503 })
        )
      );

      await act(async () => {
        await queryClient.invalidateQueries({ queryKey: ['aquifer-bible-text'] });
      });
      expect(queryClient.getQueriesData({ queryKey: ['aquifer-bible-text'] })).not.toHaveLength(0);
      expect(queryClient.getQueryState(['aquifer-bible-text', 1, 'GEN', 1])?.status).toBe('error');
      // Verse 2 is not in the cached text, so its row reports the failed request.
      expect(await screen.findByText(BIBLE_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
      expect(screen.getByText('Bible 1 verse content')).toBeInTheDocument();
      expect(screen.queryByText(NO_CONTENT_MESSAGE)).not.toBeInTheDocument();
    });

    it.each(['unavailable', 'loading'] as const)(
      'keeps neighboring reference verses visible when the current Bible chapter is %s',
      async currentState => {
        useAppStore.setState({ displayMode: 'pericope' });
        const localGroup = defaultPericopeHookResult().pericopes[0];
        mockUsePericope.mockReturnValue(
          defaultPericopeHookResult({
            isPericopeMode: true,
            fullPericopes: [
              {
                ...localGroup,
                verses: [...localGroup.verses, { chapterNumber: 2, verseNumber: 1 }],
              },
            ],
          })
        );
        mockUsePericopeContext.mockReturnValue({
          chapters: new Map([
            [
              2,
              {
                sourceVerses: [
                  { id: 201, verseNumber: 1, text: 'Project source neighboring verse' },
                ],
                targetVerses: [{ verseNumber: 1, content: 'Saved neighboring translation' }],
              },
            ],
          ]),
          isLoading: false,
          isError: false,
        });
        let releaseText = () => {};
        const pendingText = new Promise<void>(resolve => {
          releaseText = resolve;
        });
        server.use(
          http.get(`${config.api.url}/aquifer/bibles/1/texts`, async ({ request }) => {
            const params = new URL(request.url).searchParams;
            const chapter = Number(params.get('startChapter'));
            if (params.get('bookCode') !== 'GEN' || params.get('endChapter') !== String(chapter)) {
              return new HttpResponse(null, { status: 400 });
            }
            if (chapter === 1) {
              if (currentState === 'unavailable') return new HttpResponse(null, { status: 404 });
              await pendingText;
            }
            return HttpResponse.json({
              bibleId: 1,
              bibleName: 'English Bible',
              bibleAbbreviation: 'ENG',
              bookName: 'Genesis',
              bookCode: 'GEN',
              chapters: [
                {
                  number: chapter,
                  verses: [
                    {
                      number: 1,
                      text:
                        chapter === 2
                          ? 'Selected reference neighboring verse'
                          : 'Selected reference current verse',
                    },
                  ],
                },
              ],
            });
          })
        );

        try {
          const user = await openResources();
          await selectLanguage(user, 'English');
          await user.click(await screen.findByText('ENG — English Bible'));

          await screen.findByText('Selected reference neighboring verse');
          const referenceGroup = screen.getByRole('button', {
            name: /Selected reference neighboring verse/,
          });
          // Plain verse numbers (1:1, 1:2, then 2:1) with a divider where the chapter changes.
          expect(within(referenceGroup).getAllByText('1')).toHaveLength(2);
          expect(within(referenceGroup).getByText('2')).toBeInTheDocument();
          expect(within(referenceGroup).getByText('Chapter 2')).toBeInTheDocument();
          expect(
            within(referenceGroup).getAllByText(
              currentState === 'loading' ? /loading/i : NO_CONTENT_MESSAGE
            )
          ).toHaveLength(2);
          expect(screen.queryByText('Project source neighboring verse')).not.toBeInTheDocument();
          expect(screen.queryByText(mockSourceVerses[0].text)).not.toBeInTheDocument();
          expect(screen.getByText('Saved neighboring translation')).toBeInTheDocument();
          expect(screen.getAllByRole('textbox', { name: /Translation for verse/ })).toHaveLength(2);

          if (currentState === 'loading') {
            releaseText();
            await screen.findByText('Selected reference current verse');
            expect(screen.getByText('Selected reference neighboring verse')).toBeInTheDocument();
          }
        } finally {
          releaseText();
        }
      }
    );
    it('keeps the source and current Bible when resources are hidden and shown', async () => {
      const user = await openResources();
      await selectLanguage(user, 'English');
      await user.click(await screen.findByText('ENG — English Bible'));
      expect(await screen.findByText('Bible 1 verse content')).toBeInTheDocument();
      await selectLanguage(user, 'Spanish');
      await user.click(await screen.findByText('SPA — Spanish Bible'));
      expect(await screen.findByText('Bible 2 verse content')).toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: 'ENG' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Hide Resources', pressed: true }));
      expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'SPA' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByText('Bible 2 verse content')).toBeInTheDocument();
      await user.click(screen.getByRole('tab', { name: 'WEB' }));
      expect(screen.getByText(mockSourceVerses[0].text)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Show Resources', pressed: false }));
      expect(await screen.findByRole('combobox')).toHaveTextContent('Spanish');
      await user.click(screen.getByRole('tab', { name: 'SPA' }));
      expect(screen.getByText('Bible 2 verse content')).toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: 'ENG' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Close SPA' }));
      expect(screen.getByRole('tab', { name: 'WEB' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByText(mockSourceVerses[0].text)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Hide Resources', pressed: true }));
      await user.click(screen.getByRole('button', { name: 'Show Resources', pressed: false }));
      expect(screen.queryByRole('tab', { name: 'SPA' })).not.toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: 'ENG' })).not.toBeInTheDocument();

      await selectLanguage(user, 'English');
      await user.click(await screen.findByText('ENG — English Bible'));
      expect(await screen.findByText('Bible 1 verse content')).toBeInTheDocument();
      expect(
        within(screen.getByRole('tablist', { name: 'Bible versions' })).getAllByRole('tab')
      ).toHaveLength(2);
    });

    it('restores cached content when the same Bible is closed and reopened', async () => {
      const user = await openResources();
      await selectLanguage(user, 'English');
      await user.click(await screen.findByText('ENG — English Bible'));
      expect(await screen.findByText('Bible 1 verse content')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Close ENG' }));
      expect(screen.queryByRole('tab', { name: 'ENG' })).not.toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'WEB' })).toHaveAttribute('aria-selected', 'true');
      await user.click(screen.getByText('ENG — English Bible'));

      expect(await screen.findByText('Bible 1 verse content')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'ENG' })).toHaveAttribute('aria-selected', 'true');
      // Only verse 2, which the fixture omits, is unavailable.
      expect(screen.getAllByText(NO_CONTENT_MESSAGE)).toHaveLength(1);
    });

    it.each(['success', 'error'] as const)(
      'keeps the replacement Bible after the previous request finishes with %s',
      async result => {
        let releaseText = () => {};
        const pendingText = new Promise<void>(resolve => {
          releaseText = resolve;
        });
        let requested = false;
        server.use(
          http.get(`${config.api.url}/aquifer/bibles/2/texts`, async () => {
            requested = true;
            await pendingText;
            if (result === 'error') return new HttpResponse(null, { status: 503 });
            return HttpResponse.json({
              chapters: [{ number: 1, verses: [{ number: 1, text: 'Replaced Spanish content' }] }],
            });
          })
        );
        try {
          const user = await openResources();
          await selectLanguage(user, 'English');
          await user.click(await screen.findByText('ENG — English Bible'));
          expect(await screen.findByText('Bible 1 verse content')).toBeInTheDocument();
          await selectLanguage(user, 'Spanish');
          await user.click(await screen.findByText('SPA — Spanish Bible'));
          await waitFor(() => expect(requested).toBe(true));
          await selectLanguage(user, 'English');
          await user.click(await screen.findByText('ENG — English Bible'));
          expect(await screen.findByText('Bible 1 verse content')).toBeInTheDocument();

          releaseText();
          await waitFor(() => {
            expect(queryClient.getQueryState(['aquifer-bible-text', 2, 'GEN', 1])?.status).toBe(
              result
            );
          });
          expect(screen.getByRole('tab', { name: 'ENG' })).toHaveAttribute('aria-selected', 'true');
          expect(screen.queryByRole('tab', { name: 'SPA' })).not.toBeInTheDocument();
          expect(screen.getByText('Bible 1 verse content')).toBeInTheDocument();
          expect(screen.queryByText('Replaced Spanish content')).not.toBeInTheDocument();
          expect(screen.queryByText(BIBLE_UNAVAILABLE_MESSAGE)).not.toBeInTheDocument();
        } finally {
          releaseText();
        }
      }
    );

    it.each(['resources', 'checks', 'hidden'])(
      'finishes an interrupted Bible request after changing language through %s',
      async panel => {
        let releaseText = () => {};
        const pendingText = new Promise<void>(resolve => {
          releaseText = resolve;
        });
        let requested = false;
        server.use(
          http.get(`${config.api.url}/aquifer/bibles/2/texts`, async () => {
            requested = true;
            await pendingText;
            return HttpResponse.json({
              chapters: [{ number: 1, verses: [{ number: 1, text: 'Spanish request completed' }] }],
            });
          })
        );
        const user = await openResources();
        await selectLanguage(user, 'Spanish');
        await user.click(await screen.findByText('SPA — Spanish Bible'));
        await waitFor(() => expect(requested).toBe(true));
        if (panel === 'resources') {
          await selectLanguage(user, 'English');
          await screen.findByText('ENG — English Bible');
        }
        await user.click(screen.getByRole('button', { name: 'TN' }));
        await selectLanguage(user, 'English');
        if (panel === 'checks') {
          await user.click(screen.getByRole('tab', { name: 'Checks' }));
        } else if (panel === 'hidden') {
          await user.click(screen.getByRole('button', { name: 'Hide Resources', pressed: true }));
        }
        if (panel !== 'resources') expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

        await user.click(screen.getByRole('tab', { name: 'SPA' }));
        expect(await screen.findByRole('combobox')).toHaveTextContent('Spanish');
        releaseText();
        expect(await screen.findByText('Spanish request completed')).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: 'SPA' })).toHaveAttribute('aria-selected', 'true');
      }
    );

    it.each([
      ['the Bible tab', 'success'],
      ['the Bible tab', 'error'],
      ['the Resources button', 'success'],
      ['the Resources button', 'error'],
    ] as const)(
      'recovers a request that finished while Resources was hidden through %s (%s)',
      async (path, result) => {
        let releaseText = () => {};
        const pendingText = new Promise<void>(resolve => {
          releaseText = resolve;
        });
        let requested = false;
        server.use(
          http.get(`${config.api.url}/aquifer/bibles/1/texts`, async () => {
            requested = true;
            await pendingText;
            if (result === 'error') return new HttpResponse(null, { status: 503 });
            return HttpResponse.json({
              chapters: [
                {
                  number: 1,
                  verses: [
                    { number: 1, text: 'Hidden request completed' },
                    { number: 2, text: 'Hidden request verse 2' },
                  ],
                },
              ],
            });
          })
        );
        try {
          const user = await openResources();
          await selectLanguage(user, 'English');
          await user.click(await screen.findByText('ENG — English Bible'));
          await waitFor(() => expect(requested).toBe(true));
          await user.click(screen.getByRole('button', { name: 'Hide Resources', pressed: true }));
          expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

          releaseText();
          await waitFor(() => {
            expect(queryClient.getQueryState(['aquifer-bible-text', 1, 'GEN', 1])?.status).toBe(
              result
            );
          });
          // The unmounted panel cannot publish the response until it is shown again.
          expect(screen.queryByText('Hidden request completed')).not.toBeInTheDocument();
          expect(screen.queryByText(BIBLE_UNAVAILABLE_MESSAGE)).not.toBeInTheDocument();

          if (path === 'the Bible tab') {
            await user.click(screen.getByRole('tab', { name: 'ENG' }));
          } else {
            await user.click(
              screen.getByRole('button', { name: 'Show Resources', pressed: false })
            );
          }

          expect(await screen.findByRole('combobox')).toHaveTextContent('English');
          if (result === 'success') {
            expect(await screen.findByText('Hidden request completed')).toBeInTheDocument();
          } else {
            expect(await screen.findByText(BIBLE_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
          }
          expect(screen.queryByText(NO_CONTENT_MESSAGE)).not.toBeInTheDocument();
          expect(screen.getByRole('tab', { name: 'ENG' })).toHaveAttribute('aria-selected', 'true');
        } finally {
          releaseText();
        }
      }
    );
  });

  it('renders correctly in Verse Mode', () => {
    render(
      <DraftingUI
        projectItem={mockProjectItem}
        sourceVerses={mockSourceVerses}
        targetVerses={mockTargetVerses}
        userdetail={{ id: 1 } as unknown as User}
      />
    );

    // Header info
    expect(screen.getByText('Genesis 1')).toBeInTheDocument();
    expect(screen.getByText('Spanish')).toBeInTheDocument();

    // Source texts in the grid
    expect(
      screen.getByText('In the beginning God created the heaven and the earth.')
    ).toBeInTheDocument();
    expect(screen.getByText('And the earth was without form, and void.')).toBeInTheDocument();

    // Target input fields (verse 1 should show its content)
    expect(
      screen.getByDisplayValue('En el principio creó Dios los cielos y la tierra.')
    ).toBeInTheDocument();
  });

  it('calls handleTextChange when typing in verse textarea', async () => {
    const user = userEvent.setup();
    const handleTextChangeMock = vi.fn();
    mockUseDrafting.mockReturnValue(
      defaultDraftingHookResult({
        handleTextChange: handleTextChangeMock,
      })
    );

    render(
      <DraftingUI
        projectItem={mockProjectItem}
        sourceVerses={mockSourceVerses}
        targetVerses={mockTargetVerses}
        userdetail={{ id: 1 } as unknown as User}
      />
    );

    const textarea = screen.getByLabelText('Translation for verse 1');
    await user.type(textarea, ' New text');

    // The tracking wrapper always forwards a markers slot; the textarea derives none.
    expect(handleTextChangeMock).toHaveBeenCalledWith(1, expect.any(String), undefined);
  });

  it('retries both failed requests from the pericope error banner', async () => {
    const user = userEvent.setup();
    const refetchPericopes = vi.fn();
    const refetchContext = vi.fn();
    useAppStore.setState({ displayMode: 'pericope' });
    mockUsePericope.mockReturnValue(
      defaultPericopeHookResult({ isPericopeMode: true, isPericopeError: true, refetchPericopes })
    );
    mockUsePericopeContext.mockReturnValue({
      chapters: new Map(),
      isLoading: false,
      isError: true,
      refetch: refetchContext,
    });
    render(
      <DraftingUI
        projectItem={mockProjectItem}
        sourceVerses={mockSourceVerses}
        targetVerses={mockTargetVerses}
        userdetail={{ id: 1 } as unknown as User}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refetchPericopes).toHaveBeenCalledOnce();
    expect(refetchContext).toHaveBeenCalledOnce();
  });

  it('renders in Pericope Mode when enabled', () => {
    // Set displayMode to pericope in store and hook
    useAppStore.setState({ displayMode: 'pericope' });
    mockUsePericope.mockReturnValue(
      defaultPericopeHookResult({
        isPericopeMode: true,
      })
    );

    render(
      <DraftingUI
        projectItem={mockProjectItem}
        sourceVerses={mockSourceVerses}
        targetVerses={mockTargetVerses}
        userdetail={{ id: 1 } as unknown as User}
      />
    );

    // Should display the Pericope Header
    expect(screen.getAllByText('1:1-2')).toHaveLength(2);
    expect(
      screen.getByText('In the beginning God created the heaven and the earth.')
    ).toBeInTheDocument();
  });

  it('toggles the resources panel and interacts with the mocked ResourcePanel', async () => {
    const user = userEvent.setup();

    render(
      <DraftingUI
        projectItem={mockProjectItem}
        sourceVerses={mockSourceVerses}
        targetVerses={mockTargetVerses}
        userdetail={{ id: 1 } as unknown as User}
      />
    );

    // Resources should be hidden initially
    expect(screen.queryByTestId('mock-resource-panel')).not.toBeInTheDocument();

    // Toggle resources on
    const toggleButton = screen.getByRole('button', { pressed: false });
    await user.click(toggleButton);

    // Verify sidebar is rendered
    expect(screen.getByTestId('mock-resource-panel')).toBeInTheDocument();

    // Click inside the mocked ResourcePanel to set the Bible tab name and select it
    const selectBibleBtn = screen.getByRole('button', { name: 'Select Alternative Bible' });
    await user.click(selectBibleBtn);

    // The name "Alternative Bible" should appear as a tab
    expect(screen.getByRole('tab', { name: 'Alternative Bible' })).toBeInTheDocument();

    // Check if the loaded alternative verses are rendered in place of the source verses
    expect(screen.getByText('Alternative verse 1 text')).toBeInTheDocument();
    expect(screen.getByText('Alternative verse 2 text')).toBeInTheDocument();

    // Close the alternative tab
    // (X is lucide icon next to tab)
    await user.click(screen.getByRole('button', { name: 'Close Alternative Bible' }));
    expect(screen.queryByRole('tab', { name: 'Alternative Bible' })).not.toBeInTheDocument();
  });

  it('clears resource Bibles and pending resource persistence when assignments change', async () => {
    const user = userEvent.setup();
    const persist = vi.fn();
    mockUseSaveResourceState.mockReturnValue({ mutate: persist });
    const props = {
      projectItem: mockProjectItem,
      sourceVerses: mockSourceVerses,
      targetVerses: mockTargetVerses,
      userdetail: { id: 1 } as unknown as User,
    };
    const { rerender } = render(<DraftingUI {...props} />);
    await user.click(screen.getByRole('button', { pressed: false }));
    await user.click(screen.getByRole('button', { name: 'Select Alternative Bible' }));
    expect(screen.getByText('Alternative verse 1 text')).toBeInTheDocument();

    rerender(
      <DraftingUI
        {...props}
        projectItem={{ ...mockProjectItem, chapterAssignmentId: 2, bookCode: 'MRK' }}
      />
    );
    expect(screen.queryByText('Alternative verse 1 text')).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Alternative Bible' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'WEB' })).toHaveAttribute('aria-selected', 'true');
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 600));
    });
    expect(
      persist.mock.calls.every(
        ([payload]) =>
          (payload as { resourceState: { resources: { tabStatus: boolean } } }).resourceState
            .resources.tabStatus === false
      )
    ).toBe(true);
    await user.click(screen.getByRole('button', { pressed: false }));
    expect(screen.getByTestId('mock-selected-bible')).toHaveTextContent('none');
  });

  it.each(['verse', 'pericope'] as const)(
    'reuses the second Bible tab through repeated selections in %s mode',
    async mode => {
      const user = userEvent.setup();
      useAppStore.setState({ displayMode: mode });
      mockUsePericope.mockReturnValue(
        defaultPericopeHookResult({ isPericopeMode: mode === 'pericope' })
      );

      render(
        <DraftingUI
          projectItem={mockProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as unknown as User}
        />
      );

      await user.click(screen.getByRole('button', { pressed: false }));
      await user.click(screen.getByRole('button', { name: 'Select Alternative Bible' }));
      expect(screen.getByText('Alternative verse 1 text')).toBeInTheDocument();

      for (const [label, content] of [
        ['Second Bible', 'Second Bible verse 1 text'],
        ['Alternative Bible', 'Alternative verse 1 text'],
        ['Second Bible', 'Second Bible verse 1 text'],
      ]) {
        await user.click(screen.getByRole('button', { name: `Select ${label}` }));
        const tabs = within(screen.getByRole('tablist', { name: 'Bible versions' }));
        expect(tabs.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['WEB', label]);
        expect(tabs.getByRole('tab', { name: label })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText(content)).toBeInTheDocument();
      }
      expect(screen.getByTestId('mock-selected-bible')).toHaveTextContent('yv-second');
      expect(screen.queryByRole('button', { name: 'Close WEB' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: 'WEB' }));
      expect(
        screen.getByText('In the beginning God created the heaven and the earth.')
      ).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Second Bible' })).toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: 'Alternative Bible' })).not.toBeInTheDocument();
      await user.click(screen.getByRole('tab', { name: 'Second Bible' }));
      expect(screen.getByText('Second Bible verse 1 text')).toBeInTheDocument();
    }
  );

  it('preserves loaded content when the same resource Bible is selected again', async () => {
    const user = userEvent.setup();
    render(
      <DraftingUI
        projectItem={mockProjectItem}
        sourceVerses={mockSourceVerses}
        targetVerses={mockTargetVerses}
        userdetail={{ id: 1 } as unknown as User}
      />
    );
    await user.click(screen.getByRole('button', { pressed: false }));
    await user.click(screen.getByRole('button', { name: 'Select Alternative Bible' }));
    await user.click(screen.getByRole('tab', { name: 'WEB' }));
    await user.click(screen.getByRole('button', { name: 'Reselect Alternative Bible' }));

    expect(screen.getByText('Alternative verse 1 text')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Alternative Bible' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(
      within(screen.getByRole('tablist', { name: 'Bible versions' })).getAllByRole('tab')
    ).toHaveLength(2);
  });

  it('ignores late content, loading, and error updates from a replaced Bible', async () => {
    const user = userEvent.setup();
    render(
      <DraftingUI
        projectItem={mockProjectItem}
        sourceVerses={mockSourceVerses}
        targetVerses={mockTargetVerses}
        userdetail={{ id: 1 } as unknown as User}
      />
    );
    await user.click(screen.getByRole('button', { pressed: false }));
    await user.click(screen.getByRole('button', { name: 'Select Loading Bible' }));
    await user.click(screen.getByRole('button', { name: 'Select Empty Bible' }));
    await user.click(screen.getByRole('button', { name: 'Finish Replaced Bible Request' }));

    expect(screen.getByText(NO_CONTENT_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText('Replaced Bible response')).not.toBeInTheDocument();
    expect(screen.queryByText(BIBLE_UNAVAILABLE_MESSAGE)).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Loading Bible' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Empty Bible' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByTestId('mock-selected-bible')).toHaveTextContent('aq-empty');
  });

  it.each([
    ['loading', 'Refetch Partial Bible', 'Loading...'],
    ['error', 'Fail Partial Bible', BIBLE_UNAVAILABLE_MESSAGE],
  ])(
    'shows %s instead of missing content for an unavailable verse in verse mode',
    async (_state, action, message) => {
      const user = userEvent.setup();
      render(
        <DraftingUI
          projectItem={mockProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as unknown as User}
        />
      );
      await user.click(screen.getByRole('button', { pressed: false }));
      await user.click(screen.getByRole('button', { name: 'Select Partial Bible' }));
      expect(screen.getByText('Partial verse 1 text')).toBeInTheDocument();
      expect(screen.getByText(NO_CONTENT_MESSAGE)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: action }));

      expect(screen.getByText('Partial verse 1 text')).toBeInTheDocument();
      expect(screen.getByText(message)).toBeInTheDocument();
      expect(screen.queryByText(NO_CONTENT_MESSAGE)).not.toBeInTheDocument();
    }
  );

  it('returns to Resources and Bibles when an interrupted tab is reactivated', async () => {
    const user = userEvent.setup();

    render(
      <DraftingUI
        projectItem={mockProjectItem}
        sourceVerses={mockSourceVerses}
        targetVerses={mockTargetVerses}
        userdetail={{ id: 1 } as unknown as User}
      />
    );

    await user.click(screen.getByRole('button', { pressed: false }));
    await user.click(screen.getByRole('button', { name: 'Select Loading Bible' }));
    await user.click(screen.getByRole('button', { name: 'Select Notes Resource' }));
    await user.click(screen.getByRole('tab', { name: 'Checks' }));
    expect(screen.queryByTestId('mock-resource-panel')).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Loading Bible' }));

    expect(screen.getByRole('tab', { name: 'Resources' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('mock-current-resource')).toHaveTextContent('Bibles');
    expect(screen.getByTestId('mock-selected-bible')).toHaveTextContent('aq-loading');
  });

  it('renders a vertical divider between the tabs on the Source side when the second tab is open', async () => {
    const user = userEvent.setup();

    render(
      <DraftingUI
        projectItem={mockProjectItem}
        sourceVerses={mockSourceVerses}
        targetVerses={mockTargetVerses}
        userdetail={{ id: 1 } as unknown as User}
      />
    );

    // Open resource sidebar
    const toggleButton = screen.getByRole('button', { pressed: false });
    await user.click(toggleButton);

    // Select alternative bible
    const selectBibleBtn = screen.getByRole('button', { name: 'Select Alternative Bible' });
    await user.click(selectBibleBtn);

    // Verify the primary tab and alternative tab are both rendered
    expect(screen.getByRole('tab', { name: 'WEB' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Alternative Bible' })).toBeInTheDocument();

    // Verify the divider is rendered between them
    expect(screen.getByText('|')).toBeInTheDocument();
  });

  it('triggers submit workflow when translation is complete and submit button is clicked', async () => {
    const user = userEvent.setup();
    const mutateAsyncMock = vi.fn();
    mockUseSubmitChapter.mockReturnValue({
      mutateAsync: mutateAsyncMock,
      isPending: false,
    });

    // Make translation complete: 2 out of 2 verses completed
    const completedVerses = [
      { verseNumber: 1, content: 'complete verse 1' },
      { verseNumber: 2, content: 'complete verse 2' },
    ];
    mockUseDrafting.mockReturnValue(
      defaultDraftingHookResult({
        verses: completedVerses,
      })
    );

    render(
      <DraftingUI
        projectItem={mockProjectItem}
        sourceVerses={mockSourceVerses}
        targetVerses={completedVerses}
        userdetail={{ id: 1 } as unknown as User}
      />
    );

    // Find submit button in header (which is labeled with "Send to Peer Check")
    const submitBtn = screen.getByRole('button', { name: 'Send to Peer Check' });
    expect(submitBtn).toBeEnabled();

    await user.click(submitBtn);

    expect(mutateAsyncMock).toHaveBeenCalledWith({
      chapterAssignmentId: mockProjectItem.chapterAssignmentId,
    });
  });

  it('shows Next Verse button if enabled and triggers handleNextClick', async () => {
    const user = userEvent.setup();
    const handleNextClickMock = vi.fn();
    mockUsePericope.mockReturnValue(
      defaultPericopeHookResult({
        isNextButtonEnabled: true,
        handleNextClick: handleNextClickMock,
        effectiveRevealedVerses: new Set([1]), // effective revealed < total (2)
      })
    );

    render(
      <DraftingUI
        projectItem={mockProjectItem}
        sourceVerses={mockSourceVerses}
        targetVerses={mockTargetVerses}
        userdetail={{ id: 1 } as unknown as User}
      />
    );

    const nextBtn = screen.getByRole('button', { name: 'Next Verse' });
    expect(nextBtn).toBeEnabled();

    await user.click(nextBtn);

    expect(handleNextClickMock).toHaveBeenCalled();
  });

  // --- Repeated Word Check feature flag (feature-flags proposal D5–D7) -------
  describe('AI suggestion auto-population', () => {
    const EMPTY_PERICOPE: TargetVerse[] = [
      { verseNumber: 1, content: '' },
      { verseNumber: 2, content: '' },
    ];

    const CURRENT_GROUP = {
      pericopeNumber: '1',
      pericopeTitle: 'Creation',
      verses: [
        { chapterNumber: 1, verseNumber: 1 },
        { chapterNumber: 1, verseNumber: 2 },
      ],
    };

    let handleTextChange: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      handleTextChange = vi.fn();
      mockUseDrafting.mockReturnValue(
        defaultDraftingHookResult({ verses: EMPTY_PERICOPE, handleTextChange })
      );
      mockUsePericope.mockReturnValue(
        defaultPericopeHookResult({ isPericopeMode: true, currentPericopeGroup: CURRENT_GROUP })
      );
      mockUseAiSuggestions.mockReturnValue({
        suggestions: { 1: 'Suggestion for 1', 2: 'Suggestion for 2' },
        headingSuggestions: {},
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });
      useAppStore.setState({ displayMode: 'pericope' });
    });

    afterEach(() => {
      config.features.rtePericope = false;
    });

    const renderWithAi = () =>
      render(
        <DraftingUI
          projectItem={{ ...mockProjectItem, isAiEnabled: true }}
          sourceVerses={mockSourceVerses}
          targetVerses={EMPTY_PERICOPE}
          userdetail={{ id: 1 } as unknown as User}
        />
      );

    it('populates every verse of the pericope in the rich text surface', () => {
      config.features.rtePericope = true;

      renderWithAi();

      // Verse 2 is not the active verse, but the whole pericope is on screen, so it fills too.
      // Neither verse has markers stored, so neither fill claims an opinion about them.
      expect(handleTextChange).toHaveBeenCalledWith(1, 'Suggestion for 1', undefined);
      expect(handleTextChange).toHaveBeenCalledWith(2, 'Suggestion for 2', undefined);
    });

    it('populates every verse on the pericope textarea path too', () => {
      config.features.rtePericope = false;

      renderWithAi();

      expect(handleTextChange).toHaveBeenCalledWith(1, 'Suggestion for 1', undefined);
      expect(handleTextChange).toHaveBeenCalledWith(2, 'Suggestion for 2', undefined);
    });

    it('logs every displayed suggestion immediately, without waiting for focus or save', () => {
      config.features.rtePericope = true;
      renderWithAi();

      expect(mockTrackAiUsage.mock.calls).toEqual(
        mockSourceVerses.map(verse => [
          {
            bibleTextId: verse.id,
            projectUnitId: mockProjectItem.projectUnitId,
            wasUsed: false,
          },
        ])
      );
    });

    it('does not fill or log saved verses', () => {
      mockUseDrafting.mockReturnValue(
        defaultDraftingHookResult({
          verses: [{ verseNumber: 1, content: 'My translation' }, EMPTY_PERICOPE[1]],
          handleTextChange,
        })
      );
      renderWithAi();

      expect(handleTextChange).toHaveBeenCalledTimes(1);
      expect(handleTextChange).toHaveBeenCalledWith(2, 'Suggestion for 2', undefined);
      expect(mockTrackAiUsage).toHaveBeenCalledTimes(1);
      expect(mockTrackAiUsage).toHaveBeenCalledWith({
        bibleTextId: mockSourceVerses[1].id,
        projectUnitId: mockProjectItem.projectUnitId,
        wasUsed: false,
      });
    });

    const titleSuggestion = { pericopeNumber: '1', bibleTextId: 101, suggestedText: 'La creación' };

    it('fills a verse and title without a saved first-verse translation row', () => {
      mockUseDrafting.mockReturnValue(
        defaultDraftingHookResult({
          verses: [{ verseNumber: 2, content: 'Human translation' }],
          handleTextChange,
        })
      );
      mockUseAiSuggestions.mockReturnValue({
        suggestions: { 1: 'Verse one', 2: 'Verse two' },
        headingSuggestions: { '1': titleSuggestion },
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });
      renderWithAi();
      expect(handleTextChange).toHaveBeenCalledExactlyOnceWith(1, 'Verse one', {
        headings: [{ marker: 's1', text: 'La creación' }],
      });
      expect(mockTrackAiUsage).toHaveBeenCalledWith({
        bibleTextId: 101,
        projectUnitId: 10,
        pericopeNumber: '1',
        wasUsed: false,
      });
    });

    it('fills a title arriving before scripture without a saved first-verse translation row', () => {
      mockUseDrafting.mockReturnValue(
        defaultDraftingHookResult({
          verses: [{ verseNumber: 2, content: 'Human translation' }],
          handleTextChange,
        })
      );
      mockUseAiSuggestions.mockReturnValue({
        suggestions: {},
        headingSuggestions: { '1': titleSuggestion },
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });
      renderWithAi();
      expect(handleTextChange).toHaveBeenCalledExactlyOnceWith(1, '', {
        headings: [{ marker: 's1', text: 'La creación' }],
      });
    });

    it('fills title and first verse in one save without putting title words in scripture', () => {
      mockUseAiSuggestions.mockReturnValue({
        suggestions: { 1: 'Verse one', 2: 'Verse two' },
        headingSuggestions: { '1': titleSuggestion },
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });
      renderWithAi();
      expect(handleTextChange).toHaveBeenCalledWith(1, 'Verse one', {
        headings: [{ marker: 's1', text: 'La creación' }],
      });
      expect(handleTextChange.mock.calls.filter(([number]) => number === 1)).toHaveLength(1);
      expect(mockTrackAiUsage).toHaveBeenCalledWith({
        bibleTextId: 101,
        projectUnitId: 10,
        pericopeNumber: '1',
        wasUsed: false,
      });
    });

    it('preserves an authored title when an AI heading arrives', () => {
      const verses = [
        {
          verseNumber: 1,
          content: '',
          markers: { headings: [{ marker: 's1', text: 'My title' }] },
        },
        EMPTY_PERICOPE[1],
      ];
      mockUseDrafting.mockReturnValue(defaultDraftingHookResult({ verses, handleTextChange }));
      mockUseAiSuggestions.mockReturnValue({
        suggestions: { 1: 'Verse one' },
        headingSuggestions: { '1': titleSuggestion },
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });
      renderWithAi();
      expect(handleTextChange).toHaveBeenCalledWith(1, 'Verse one', verses[0].markers);
      expect(
        mockTrackAiUsage.mock.calls.some(
          ([payload]) => (payload as { pericopeNumber?: string }).pericopeNumber
        )
      ).toBe(false);
      expect(screen.getByLabelText('Section title')).toHaveValue('My title');
    });

    it('fills a title without replacing a first reference or subsection heading', () => {
      const bodyHeadings = [
        { marker: 'r', text: 'See John 1' },
        { marker: 's2', text: 'A subsection' },
      ];
      mockUseDrafting.mockReturnValue(
        defaultDraftingHookResult({
          verses: [
            { verseNumber: 1, content: '', markers: { headings: bodyHeadings } },
            EMPTY_PERICOPE[1],
          ],
          handleTextChange,
        })
      );
      mockUseAiSuggestions.mockReturnValue({
        suggestions: { 1: 'Verse one' },
        headingSuggestions: { '1': titleSuggestion },
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });
      renderWithAi();

      expect(handleTextChange).toHaveBeenCalledWith(1, 'Verse one', {
        headings: [{ marker: 's1', text: 'La creación' }, ...bodyHeadings],
      });
      const options = mockUseAiSuggestions.mock.calls.at(-1)?.[7] as {
        titledVerseNumbers: number[];
      };
      expect(options.titledVerseNumbers).not.toContain(1);
    });

    it('keeps four body headings without requesting or filling a fifth heading', () => {
      const headings = [
        { marker: 'r', text: 'See John 1' },
        { marker: 's2', text: 'A subsection' },
        { marker: 's3', text: 'Another subsection' },
        { marker: 's4', text: 'One more subsection' },
      ];
      mockUseDrafting.mockReturnValue(
        defaultDraftingHookResult({
          verses: [{ verseNumber: 1, content: '', markers: { headings } }, EMPTY_PERICOPE[1]],
          handleTextChange,
        })
      );
      mockUseAiSuggestions.mockReturnValue({
        suggestions: { 1: 'Verse one' },
        headingSuggestions: { '1': titleSuggestion },
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });
      renderWithAi();

      expect(handleTextChange).toHaveBeenCalledWith(1, 'Verse one', { headings });
      expect(mockTrackAiUsage).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText('Section title')).toHaveAttribute('readonly');
      expect(
        screen.getByText('Keep at most four headings before a verse to save your changes.')
      ).toBeInTheDocument();
      const options = mockUseAiSuggestions.mock.calls.at(-1)?.[7] as {
        titledVerseNumbers: number[];
      };
      expect(options.titledVerseNumbers).toContain(1);
    });

    it('clears only the section title and keeps other headings when typing a replacement', async () => {
      const bodyHeadings = [
        { marker: 'r', text: 'See John 1' },
        { marker: 's2', text: 'A subsection' },
      ];
      mockUseDrafting.mockReturnValue(
        defaultDraftingHookResult({
          verses: [
            {
              verseNumber: 1,
              content: 'Saved scripture',
              markers: {
                headings: [bodyHeadings[0], { marker: 's1', text: 'Old title' }, bodyHeadings[1]],
              },
            },
            EMPTY_PERICOPE[1],
          ],
          handleTextChange,
        })
      );
      mockUseAiSuggestions.mockReturnValue({
        suggestions: {},
        headingSuggestions: {},
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });
      const { rerender } = renderWithAi();
      const user = userEvent.setup();
      expect(screen.getByLabelText('Section title')).toHaveValue('Old title');
      await user.clear(screen.getByLabelText('Section title'));
      expect(handleTextChange).toHaveBeenLastCalledWith(1, 'Saved scripture', {
        headings: bodyHeadings,
      });

      const cleared = [
        { verseNumber: 1, content: 'Saved scripture', markers: { headings: bodyHeadings } },
        EMPTY_PERICOPE[1],
      ];
      mockUseDrafting.mockReturnValue(
        defaultDraftingHookResult({ verses: cleared, handleTextChange })
      );
      rerender(
        <DraftingUI
          projectItem={{ ...mockProjectItem, isAiEnabled: true }}
          sourceVerses={mockSourceVerses}
          targetVerses={cleared}
          userdetail={{ id: 1 } as unknown as User}
        />
      );
      expect(screen.getByLabelText('Section title')).toHaveValue('');
      await user.type(screen.getByLabelText('Section title'), 'New title');
      expect(handleTextChange).toHaveBeenLastCalledWith(1, 'Saved scripture', {
        headings: [{ marker: 's1', text: 'New title' }, ...bodyHeadings],
      });
    });

    it.each([undefined, [{ marker: 'p', offset: 0 }]])(
      'saves a cleared final title with valid markers while preserving paragraphs %j',
      async paragraphs => {
        const authored: TargetVerse[] = [
          {
            verseNumber: 1,
            content: 'My scripture',
            markers: {
              headings: [{ marker: 's1', text: 'My title' }],
              ...(paragraphs ? { paragraphs } : {}),
            },
          },
          { verseNumber: 2, content: 'My other verse' },
        ];
        mockUseDrafting.mockReturnValue(
          defaultDraftingHookResult({ verses: authored, handleTextChange })
        );
        const mutateAsync = vi.fn().mockResolvedValue(undefined);
        mockUseAddTranslatedVerse.mockReturnValue({ mutateAsync, isPending: false });
        renderWithAi();
        await userEvent.setup().clear(screen.getByLabelText('Section title'));
        const expectedMarkers = paragraphs ? { paragraphs } : null;
        expect(handleTextChange).toHaveBeenLastCalledWith(1, 'My scripture', expectedMarkers);
        const { onSave } = mockUseDrafting.mock.calls.at(-1)?.[0] as {
          onSave: (verse: number, payload: SavePayload) => Promise<void>;
        };
        await onSave(1, { content: 'My scripture', markers: expectedMarkers });
        expect(mutateAsync).toHaveBeenCalledWith({
          verseData: expect.objectContaining({
            content: 'My scripture',
            markers: expectedMarkers,
          }) as unknown,
        });
      }
    );

    it('preserves saved verse content without accepting an AI verse for a title-only fill', async () => {
      mockUseDrafting.mockReturnValue(
        defaultDraftingHookResult({
          verses: [{ verseNumber: 1, content: 'Saved scripture' }, EMPTY_PERICOPE[1]],
          handleTextChange,
        })
      );
      mockUseAiSuggestions.mockReturnValue({
        suggestions: {},
        headingSuggestions: { '1': titleSuggestion },
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });
      renderWithAi();
      expect(handleTextChange).toHaveBeenCalledWith(1, 'Saved scripture', {
        headings: [{ marker: 's1', text: 'La creación' }],
      });
      expect(mockTrackAiUsage).toHaveBeenCalledTimes(1);
      const { onSave } = mockUseDrafting.mock.calls[0][0] as {
        onSave: (verse: number, payload: SavePayload) => Promise<void>;
      };
      await onSave(1, {
        content: 'Saved scripture',
        markers: {
          headings: [{ marker: 's1', text: 'La creación' }],
        },
      });
      expect(mockTrackAiUsage).toHaveBeenCalledTimes(1);
      expect(mockTrackAiUsage).toHaveBeenCalledWith({
        bibleTextId: 101,
        projectUnitId: 10,
        pericopeNumber: '1',
        wasUsed: false,
      });
    });

    it('accepts a verse suggestion only after its filled scripture is saved', async () => {
      renderWithAi();
      mockTrackAiUsage.mockClear();
      const { onSave } = mockUseDrafting.mock.calls[0][0] as {
        onSave: (verse: number, payload: SavePayload) => Promise<void>;
      };
      await onSave(1, { content: 'Suggestion for 1' });
      expect(mockTrackAiUsageAsync).toHaveBeenCalledWith({
        bibleTextId: 101,
        projectUnitId: 10,
        wasUsed: true,
      });
    });

    it('fills reused verse numbers and the title after changing assignments', () => {
      mockUseAiSuggestions.mockReturnValue({
        suggestions: { 1: 'First assignment verse', 2: 'Second verse' },
        headingSuggestions: { '1': titleSuggestion },
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });
      const { rerender } = renderWithAi();
      handleTextChange.mockClear();
      mockTrackAiUsage.mockClear();
      mockUseAiSuggestions.mockReturnValue({
        suggestions: { 1: 'New assignment verse', 2: 'New second verse' },
        headingSuggestions: { '1': { ...titleSuggestion, suggestedText: 'New title' } },
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });

      rerender(
        <DraftingUI
          projectItem={{ ...mockProjectItem, chapterAssignmentId: 2, isAiEnabled: true }}
          sourceVerses={mockSourceVerses}
          targetVerses={EMPTY_PERICOPE}
          userdetail={{ id: 1 } as unknown as User}
        />
      );

      expect(handleTextChange).toHaveBeenCalledWith(1, 'New assignment verse', {
        headings: [{ marker: 's1', text: 'New title' }],
      });
      expect(handleTextChange).toHaveBeenCalledWith(2, 'New second verse', undefined);
      expect(mockTrackAiUsage).toHaveBeenCalledTimes(3);
    });

    const acceptedUsageCalls = () =>
      [...mockTrackAiUsage.mock.calls, ...mockTrackAiUsageAsync.mock.calls].filter(
        ([payload]) => (payload as { wasUsed: boolean }).wasUsed
      );

    it('tracks accepted usage once across concurrent and later saves', async () => {
      let finishTracking = () => {};
      mockTrackAiUsageAsync.mockReturnValueOnce(
        new Promise<void>(resolve => {
          finishTracking = resolve;
        })
      );
      renderWithAi();
      const { onSave } = mockUseDrafting.mock.calls[0][0] as {
        onSave: (verse: number, payload: SavePayload) => Promise<void>;
      };

      await act(async () => {
        await Promise.all([
          onSave(1, { content: 'Suggestion for 1' }),
          onSave(1, { content: 'Edited suggestion' }),
        ]);
      });
      expect(acceptedUsageCalls()).toHaveLength(1);
      await act(async () => finishTracking());
      await act(async () => onSave(1, { content: 'Another edit' }));
      expect(acceptedUsageCalls()).toHaveLength(1);
    });

    it('retries accepted usage on a later save after tracking fails', async () => {
      mockTrackAiUsageAsync.mockRejectedValueOnce(new Error('Tracking unavailable'));
      renderWithAi();
      const { onSave } = mockUseDrafting.mock.calls[0][0] as {
        onSave: (verse: number, payload: SavePayload) => Promise<void>;
      };

      await act(async () => onSave(1, { content: 'Suggestion for 1' }));
      expect(acceptedUsageCalls()).toHaveLength(1);
      await act(async () => onSave(1, { content: 'Edited suggestion' }));
      expect(acceptedUsageCalls()).toHaveLength(2);
      await act(async () => onSave(1, { content: 'Another edit' }));
      expect(acceptedUsageCalls()).toHaveLength(2);
    });

    it('does not accept later human text after clearing an AI-filled verse', async () => {
      renderWithAi();
      const { onSave } = mockUseDrafting.mock.calls[0][0] as {
        onSave: (verse: number, payload: SavePayload) => Promise<void>;
      };

      await act(async () => onSave(1, { content: '   ' }));
      await act(async () => onSave(1, { content: 'Written from scratch' }));

      expect(acceptedUsageCalls()).toHaveLength(0);
    });

    it('retains AI provenance when saving a cleared verse fails', async () => {
      const saveError = new Error('Save unavailable');
      mockUseAddTranslatedVerse.mockReturnValue({
        mutateAsync: vi.fn().mockRejectedValueOnce(saveError).mockResolvedValue(undefined),
        isPending: false,
      });
      renderWithAi();
      const { onSave } = mockUseDrafting.mock.calls[0][0] as {
        onSave: (verse: number, payload: SavePayload) => Promise<void>;
      };

      await act(async () => {
        await expect(onSave(1, { content: '' })).rejects.toThrow(saveError);
      });
      await act(async () => onSave(1, { content: 'Restored suggestion' }));

      expect(acceptedUsageCalls()).toHaveLength(1);
    });

    it('tracks an accepted suggestion when AI is disabled before the save', async () => {
      const { rerender } = renderWithAi();
      mockUseAiSuggestions.mockReturnValue({
        suggestions: {},
        headingSuggestions: {},
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });
      rerender(
        <DraftingUI
          projectItem={{ ...mockProjectItem, isAiEnabled: false }}
          sourceVerses={mockSourceVerses}
          targetVerses={EMPTY_PERICOPE}
          userdetail={{ id: 1 } as unknown as User}
        />
      );
      const { onSave } = mockUseDrafting.mock.calls.at(-1)?.[0] as {
        onSave: (verse: number, payload: SavePayload) => Promise<void>;
      };

      await act(async () => onSave(1, { content: 'Edited suggestion' }));
      expect(acceptedUsageCalls()).toEqual([
        [
          {
            bibleTextId: 101,
            projectUnitId: 10,
            wasUsed: true,
          },
        ],
      ]);
    });

    it('keeps accepted AI verse usage scoped to the assignment that filled it', async () => {
      const { rerender } = renderWithAi();
      const saved = mockSourceVerses.map(verse => ({
        verseNumber: verse.verseNumber,
        content: 'Human scripture',
      }));
      mockUseDrafting.mockReturnValue(
        defaultDraftingHookResult({ verses: saved, handleTextChange })
      );
      mockUseAiSuggestions.mockReturnValue({
        suggestions: {},
        headingSuggestions: {},
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });
      rerender(
        <DraftingUI
          projectItem={{ ...mockProjectItem, chapterAssignmentId: 2, isAiEnabled: true }}
          sourceVerses={mockSourceVerses}
          targetVerses={saved}
          userdetail={{ id: 1 } as unknown as User}
        />
      );
      mockTrackAiUsage.mockClear();
      const { onSave } = mockUseDrafting.mock.calls.at(-1)?.[0] as {
        onSave: (verse: number, payload: SavePayload) => Promise<void>;
      };
      await onSave(1, {
        content: 'Human scripture',
        markers: { headings: [{ marker: 's1', text: 'Title' }] },
      });
      expect(mockTrackAiUsage).not.toHaveBeenCalled();
      expect(mockTrackAiUsageAsync).not.toHaveBeenCalled();
    });

    it('matches AI fill candidates by chapter as well as verse number', () => {
      mockUsePericope.mockReturnValue(
        defaultPericopeHookResult({
          isPericopeMode: true,
          currentPericopeGroup: {
            ...CURRENT_GROUP,
            verses: [
              { chapterNumber: 1, verseNumber: 2 },
              { chapterNumber: 2, verseNumber: 1 },
            ],
          },
        })
      );
      renderWithAi();
      expect(handleTextChange).toHaveBeenCalledTimes(1);
      expect(handleTextChange).toHaveBeenCalledWith(2, 'Suggestion for 2', undefined);
      expect(mockTrackAiUsage).toHaveBeenCalledTimes(1);
      expect(mockTrackAiUsage).toHaveBeenCalledWith({
        bibleTextId: 102,
        projectUnitId: 10,
        wasUsed: false,
      });
    });

    it('updates title eligibility when saved target verses arrive', () => {
      const projectItem = { ...mockProjectItem, isAiEnabled: true };
      const { rerender } = render(
        <DraftingUI
          projectItem={projectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={[]}
          userdetail={{ id: 1 } as unknown as User}
        />
      );
      const options = () =>
        mockUseAiSuggestions.mock.calls.at(-1)?.[7] as {
          pericope: { titleVerseNumbers: Record<string, number> };
        };
      expect(options().pericope.titleVerseNumbers).toEqual({ '1': 1 });
      rerender(
        <DraftingUI
          projectItem={projectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockSourceVerses.map(verse => ({
            verseNumber: verse.verseNumber,
            content: 'Saved text',
          }))}
          userdetail={{ id: 1 } as unknown as User}
        />
      );
      expect(options().pericope.titleVerseNumbers).toEqual({});
    });

    it('does not suggest or render a title for a group without a source title', () => {
      const group = { ...CURRENT_GROUP, pericopeTitle: null };
      mockUsePericope.mockReturnValue(
        defaultPericopeHookResult({
          isPericopeMode: true,
          currentPericopeGroup: group,
          pericopes: [group],
        })
      );
      mockUseAiSuggestions.mockReturnValue({
        suggestions: {},
        headingSuggestions: { '1': titleSuggestion },
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });
      renderWithAi();
      expect(handleTextChange).not.toHaveBeenCalled();
      expect(mockTrackAiUsage).not.toHaveBeenCalled();
      expect(screen.queryByLabelText('Section title')).not.toBeInTheDocument();
      expect(
        within(screen.getByTestId('pericope-source-column')).queryByRole('heading', { level: 5 })
      ).not.toBeInTheDocument();
    });

    it.each([true, false])(
      'shows the source title above the source text the Section title translates (rte %s)',
      rte => {
        config.features.rtePericope = rte;
        renderWithAi();
        const source = screen.getByTestId('pericope-source-column');
        const title = within(source).getByRole('heading', { level: 5, name: 'Creation' });
        // Above the first verse, inside the same box.
        expect(
          title.compareDocumentPosition(within(source).getByText(mockSourceVerses[0].text)) &
            Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
      }
    );

    it('preserves a title being typed while a suggestion is in flight', async () => {
      mockUseAiSuggestions.mockReturnValue({
        suggestions: {},
        headingSuggestions: {},
        isAiThresholdMet: true,
        suggestionStatus: 'generating',
      });
      const view = renderWithAi();
      await userEvent.setup().type(screen.getByLabelText('Section title'), 'My title');
      handleTextChange.mockClear();
      mockUseAiSuggestions.mockReturnValue({
        suggestions: {},
        headingSuggestions: { '1': titleSuggestion },
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });
      view.rerender(
        <DraftingUI
          projectItem={{ ...mockProjectItem, isAiEnabled: true }}
          sourceVerses={mockSourceVerses}
          targetVerses={EMPTY_PERICOPE}
          userdetail={{ id: 1 } as User}
        />
      );
      expect(handleTextChange).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Section title')).toHaveValue('My title');
    });

    it('keeps a manually cleared title settled for suggestion requests', async () => {
      const titledVerses: TargetVerse[] = [
        {
          verseNumber: 1,
          content: '',
          markers: { headings: [{ marker: 's1', text: 'My title' }] },
        },
        EMPTY_PERICOPE[1],
      ];
      mockUseDrafting.mockReturnValue(
        defaultDraftingHookResult({ verses: titledVerses, handleTextChange })
      );
      mockUseAiSuggestions.mockReturnValue({
        suggestions: {},
        headingSuggestions: {},
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });
      const view = renderWithAi();

      await userEvent.setup().clear(screen.getByLabelText('Section title'));
      mockUseDrafting.mockReturnValue(
        defaultDraftingHookResult({ verses: EMPTY_PERICOPE, handleTextChange })
      );
      view.rerender(
        <DraftingUI
          projectItem={{ ...mockProjectItem, isAiEnabled: true }}
          sourceVerses={mockSourceVerses}
          targetVerses={EMPTY_PERICOPE}
          userdetail={{ id: 1 } as User}
        />
      );

      const options = mockUseAiSuggestions.mock.calls.at(-1)?.[7] as {
        touchedTitleVerseNumbers?: number[];
      };
      expect(options.touchedTitleVerseNumbers).toContain(1);
    });

    it('preserves cleared verses and titles when failed opt-out restores AI without manual opt-in', async () => {
      const authored: TargetVerse[] = [
        {
          verseNumber: 1,
          content: 'My draft',
          markers: { headings: [{ marker: 's1', text: 'My title' }] },
        },
        { verseNumber: 2, content: 'Keep my text' },
      ];
      mockUseDrafting.mockReturnValue(
        defaultDraftingHookResult({ verses: authored, handleTextChange })
      );
      mockUseAiSuggestions.mockReturnValue({
        suggestions: { 1: 'Suggestion for 1', 2: 'Suggestion for 2' },
        headingSuggestions: { '1': titleSuggestion },
        isAiThresholdMet: true,
        suggestionStatus: 'idle',
      });
      const view = renderWithAi();
      const user = userEvent.setup();
      await user.clear(screen.getByLabelText('Translation for verse 1'));
      await user.clear(screen.getByLabelText('Section title'));
      const cleared: TargetVerse[] = [EMPTY_PERICOPE[0], authored[1]];
      mockUseDrafting.mockReturnValue(
        defaultDraftingHookResult({ verses: cleared, handleTextChange })
      );
      const rerenderWithAi = (isAiEnabled: boolean) =>
        view.rerender(
          <DraftingUI
            projectItem={{ ...mockProjectItem, isAiEnabled }}
            sourceVerses={mockSourceVerses}
            targetVerses={cleared}
            userdetail={{ id: 1 } as User}
          />
        );
      rerenderWithAi(false);
      handleTextChange.mockClear();
      mockTrackAiUsage.mockClear();
      rerenderWithAi(true);
      expect(handleTextChange).not.toHaveBeenCalled();
      expect(mockTrackAiUsage).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Translation for verse 1')).toHaveValue('');
      expect(screen.getByLabelText('Section title')).toHaveValue('');
      expect(screen.getByLabelText('Translation for verse 2')).toHaveValue('Keep my text');
      const options = mockUseAiSuggestions.mock.calls.at(-1)?.[7] as {
        touchedTitleVerseNumbers: number[];
      };
      expect(options.touchedTitleVerseNumbers).toContain(1);

      // Only a confirmed manual enable releases these empty inputs. Authored scripture stays intact.
      act(() =>
        useAppStore.setState({
          manualAiEnable: { assignmentId: mockProjectItem.chapterAssignmentId, revision: 1 },
        })
      );
      expect(handleTextChange).toHaveBeenCalledTimes(1);
      expect(handleTextChange).toHaveBeenCalledWith(1, 'Suggestion for 1', {
        headings: [{ marker: 's1', text: 'La creación' }],
      });
    });

    it('keeps the stored paragraph of a verse it fills all the way into the request', async () => {
      config.features.rtePericope = true;
      const mutateAsyncMock = vi.fn().mockResolvedValue(undefined);
      mockUseAddTranslatedVerse.mockReturnValue({ mutateAsync: mutateAsyncMock, isPending: false });

      // The translator laid the pericope out before drafting it and left verse 2 empty, so verse 2
      // opens a paragraph that holds nothing yet.
      const opensParagraph: VerseMarkers = { paragraphs: [{ marker: 'p', offset: 0 }] };
      const laidOut: TargetVerse[] = [
        { verseNumber: 1, content: 'Ya traducido.' },
        { verseNumber: 2, content: '', markers: opensParagraph },
      ];
      mockUseDrafting.mockReturnValue(
        defaultDraftingHookResult({ verses: laidOut, handleTextChange })
      );

      render(
        <DraftingUI
          projectItem={{ ...mockProjectItem, isAiEnabled: true }}
          sourceVerses={mockSourceVerses}
          targetVerses={laidOut}
          userdetail={{ id: 1 } as unknown as User}
        />
      );

      // Whatever the auto-fill handed the drafting hook is what the hook debounces into a save, so
      // the two halves compose into the trip the suggestion really makes.
      const fills = handleTextChange.mock.calls as Array<
        [number, string, VerseMarkers | undefined]
      >;
      const [, filledText, filledMarkers] = fills.find(([verseNumber]) => verseNumber === 2) ?? [];
      expect(filledText).toBe('Suggestion for 2');

      const { onSave } = mockUseDrafting.mock.calls[0][0] as {
        onSave: (
          verse: number,
          payload: { content: string; markers?: VerseMarkers | null }
        ) => Promise<void>;
      };
      await onSave(2, { content: filledText ?? '', markers: filledMarkers });

      // Omitting the field would null the stored paragraph server side (fluent-api#264): the
      // editor would keep showing it and the structure would be gone on the next reload.
      expect(mutateAsyncMock).toHaveBeenCalledWith({
        verseData: expect.objectContaining({
          content: 'Suggestion for 2',
          markers: opensParagraph,
        }) as unknown,
      });
    });
  });

  describe('panel two placeholder', () => {
    afterEach(() => {
      config.features.rtePericope = false;
    });

    const renderInPericopeMode = async (user: ReturnType<typeof userEvent.setup>) => {
      mockUsePericope.mockReturnValue(defaultPericopeHookResult({ isPericopeMode: true }));
      useAppStore.setState({ displayMode: 'pericope' });

      render(
        <DraftingUI
          projectItem={mockProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as unknown as User}
        />
      );

      await user.click(screen.getByRole('button', { pressed: false }));
      await user.click(screen.getByRole('button', { name: 'Select Empty Bible' }));

      // The placeholder has taken the grid's place: its message replaces the source column.
      expect(
        screen.queryByText('In the beginning God created the heaven and the earth.')
      ).not.toBeInTheDocument();
    };

    it('keeps the rich text editor when the resource panel has nothing to show', async () => {
      const user = userEvent.setup();
      config.features.rtePericope = true;

      await renderInPericopeMode(user);

      expect(screen.getByTestId('pericope-rte-group')).toBeInTheDocument();
      expect(screen.queryByLabelText('Translation for verse 1')).not.toBeInTheDocument();
    });

    it('keeps the textareas there without the flag', async () => {
      const user = userEvent.setup();
      config.features.rtePericope = false;

      await renderInPericopeMode(user);

      expect(screen.getByLabelText('Translation for verse 1')).toBeInTheDocument();
      expect(screen.queryByTestId('pericope-rte-group')).not.toBeInTheDocument();
    });
  });

  describe('Repeated Word Check feature flag', () => {
    const openResourcePanel = async (user: ReturnType<typeof userEvent.setup>) => {
      const toggleButton = screen.getByRole('button', { pressed: false });
      await user.click(toggleButton);
    };

    it('shows the Checks tab when the feature is enabled', async () => {
      const user = userEvent.setup();
      mockFeatureFlag.mockReturnValue(true);

      render(
        <DraftingUI
          projectItem={mockProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as unknown as User}
        />
      );

      await openResourcePanel(user);

      expect(screen.getByRole('tab', { name: 'Resources' })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Checks' })).toBeInTheDocument();
    });

    it('hides the Checks tab (feature looks unimplemented) when the feature is disabled', async () => {
      const user = userEvent.setup();
      mockFeatureFlag.mockReturnValue(false);

      render(
        <DraftingUI
          projectItem={mockProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as unknown as User}
        />
      );

      await openResourcePanel(user);

      // Resources tab remains; the Checks tab is gone entirely.
      expect(screen.getByRole('tab', { name: 'Resources' })).toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: 'Checks' })).not.toBeInTheDocument();
    });

    it('only queries the flag for the repeatedWordCheck feature', () => {
      render(
        <DraftingUI
          projectItem={mockProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as unknown as User}
        />
      );

      expect(mockFeatureFlag).toHaveBeenCalledWith('repeatedWordCheck');
    });
  });

  describe('Assistant feature flag and saved tab', () => {
    it.each([true, false])(
      'shows Assistant when translation AI is enabled=%s',
      async isAiEnabled => {
        const user = userEvent.setup();
        mockFeatureFlag.mockImplementation(name => name !== 'sourceAudio');
        render(
          <DraftingUI
            projectItem={{ ...mockProjectItem, isAiEnabled }}
            sourceVerses={mockSourceVerses}
            targetVerses={mockTargetVerses}
            userdetail={{ id: 1 } as unknown as User}
          />
        );

        await user.click(screen.getByRole('button', { pressed: false }));
        expect(screen.getAllByRole('tab').slice(0, 3)).toEqual([
          screen.getByRole('tab', { name: 'AI Assistant' }),
          screen.getByRole('tab', { name: 'Resources' }),
          screen.getByRole('tab', { name: /Checks/ }),
        ]);
      }
    );

    it.each(['verse', 'pericope'] as const)(
      'shows the complete cross-chapter canonical reference in %s mode',
      async displayMode => {
        const user = userEvent.setup();
        mockFeatureFlag.mockImplementation(name => name !== 'sourceAudio');
        useAppStore.setState({ displayMode });
        mockUseDrafting.mockReturnValue(defaultDraftingHookResult({ activeVerseId: 2 }));
        mockUsePericope.mockReturnValue(
          defaultPericopeHookResult({
            isPericopeMode: displayMode === 'pericope',
            fullPericopes: [
              {
                pericopeNumber: 'crossing',
                pericopeTitle: null,
                verses: [
                  { chapterNumber: 1, verseNumber: 2 },
                  { chapterNumber: 2, verseNumber: 1 },
                ],
              },
            ],
          })
        );
        render(
          <DraftingUI
            projectItem={mockProjectItem}
            sourceVerses={mockSourceVerses}
            targetVerses={mockTargetVerses}
            userdetail={{ id: 1 } as unknown as User}
          />
        );

        await user.click(screen.getByRole('button', { pressed: false }));
        await user.click(screen.getByRole('tab', { name: 'AI Assistant' }));
        expect(screen.getByTestId('mock-assistant-reference')).toHaveTextContent('Genesis 1:2–2:1');
        expect(screen.getByTestId('mock-assistant-context')).toHaveTextContent('1:2');
        expect(mockUsePericope).toHaveBeenLastCalledWith(
          expect.objectContaining({ includeFullPericopes: true })
        );
      }
    );

    it('keeps one canonical Assistant identity while the active verse moves inside its pericope', async () => {
      const user = userEvent.setup();
      mockFeatureFlag.mockImplementation(name => name !== 'sourceAudio');
      const props = {
        projectItem: mockProjectItem,
        sourceVerses: mockSourceVerses,
        targetVerses: mockTargetVerses,
        userdetail: { id: 1 } as unknown as User,
      };
      const view = render(<DraftingUI {...props} />);
      await user.click(screen.getByRole('button', { pressed: false }));
      await user.click(screen.getByRole('tab', { name: 'AI Assistant' }));
      expect(screen.getByTestId('mock-assistant-context')).toHaveTextContent('1:1');

      mockUseDrafting.mockReturnValue(defaultDraftingHookResult({ activeVerseId: 2 }));
      view.rerender(<DraftingUI {...props} />);
      expect(screen.getByTestId('mock-assistant-context')).toHaveTextContent('1:1');
      expect(screen.getByTestId('mock-assistant-reference')).toHaveTextContent('Genesis 1:1-2');
    });

    it('falls back to Resources when saved state names a disabled Assistant tab', async () => {
      mockUseResourceState.mockReturnValue({
        data: {
          activeResource: 'ult',
          languageCode: 'eng',
          tabStatus: true,
          activeLeftTab: 'assistant',
        },
        isFetched: true,
      });
      render(
        <DraftingUI
          projectItem={mockProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as unknown as User}
        />
      );

      expect(await screen.findByRole('tab', { name: 'Resources' })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      expect(screen.queryByRole('tab', { name: 'AI Assistant' })).not.toBeInTheDocument();
    });

    it('resets an open Assistant tab with assignment-local panel state', async () => {
      const user = userEvent.setup();
      mockFeatureFlag.mockImplementation(name => name !== 'sourceAudio');
      const props = {
        projectItem: mockProjectItem,
        sourceVerses: mockSourceVerses,
        targetVerses: mockTargetVerses,
        userdetail: { id: 1 } as unknown as User,
      };
      const view = render(<DraftingUI {...props} />);
      await user.click(screen.getByRole('button', { pressed: false }));
      await user.click(screen.getByRole('tab', { name: 'AI Assistant' }));
      expect(screen.getByTestId('mock-assistant-panel')).toBeInTheDocument();

      view.rerender(
        <DraftingUI
          {...props}
          projectItem={{ ...mockProjectItem, chapterAssignmentId: 2, bookCode: 'MRK' }}
        />
      );
      await user.click(screen.getByRole('button', { pressed: false }));
      expect(screen.getByRole('tab', { name: 'Resources' })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      expect(screen.queryByTestId('mock-assistant-panel')).not.toBeInTheDocument();
    });
  });

  describe('verse save payload', () => {
    it('maps markers into the upsert, omitting the field when the caller derived none', async () => {
      const mutateAsyncMock = vi.fn().mockResolvedValue(undefined);
      mockUseAddTranslatedVerse.mockReturnValue({ mutateAsync: mutateAsyncMock, isPending: false });

      render(
        <DraftingUI
          projectItem={mockProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as unknown as User}
        />
      );

      const { onSave } = mockUseDrafting.mock.calls[0][0] as {
        onSave: (
          verse: number,
          payload: { content: string; markers?: VerseMarkers | null }
        ) => Promise<void>;
      };
      const split: VerseMarkers = {
        paragraphs: [
          { marker: 'p', offset: 0 },
          { marker: 'p', offset: 12 },
        ],
      };

      // The RTE path: markers ride along, and the content goes through as given.
      await onSave(1, { content: 'Starts here and continues.', markers: split });
      expect(mutateAsyncMock).toHaveBeenCalledWith({
        verseData: expect.objectContaining({
          content: 'Starts here and continues.',
          markers: split,
        }) as unknown,
      });

      // The textarea path: no opinion on markers, so the field stays out of the request body.
      await onSave(1, { content: 'Plain textarea text.' });
      const lastCall = mutateAsyncMock.mock.calls.at(-1)?.[0] as {
        verseData: Record<string, unknown>;
      };
      expect('markers' in lastCall.verseData).toBe(false);
    });

    it('sends content the marker offsets were measured against, unmodified', async () => {
      const mutateAsyncMock = vi.fn().mockResolvedValue(undefined);
      mockUseAddTranslatedVerse.mockReturnValue({ mutateAsync: mutateAsyncMock, isPending: false });

      render(
        <DraftingUI
          projectItem={mockProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as unknown as User}
        />
      );

      const { onSave } = mockUseDrafting.mock.calls[0][0] as {
        onSave: (
          verse: number,
          payload: { content: string; markers?: VerseMarkers | null }
        ) => Promise<void>;
      };

      // Offsets are positions in the string the caller measured. Trimming that string underneath
      // them shifts every nonzero offset and can push one past the end of what is stored, so a
      // reload would restore paragraph breaks in the wrong places.
      const padded = '  Starts here and continues.  ';
      const markers: VerseMarkers = {
        paragraphs: [
          { marker: 'p', offset: 0 },
          { marker: 'p', offset: padded.length - 4 },
        ],
      };

      await onSave(1, { content: padded, markers });

      expect(mutateAsyncMock).toHaveBeenCalledWith({
        verseData: expect.objectContaining({ content: padded, markers }) as unknown,
      });
    });

    it('still trims on the textarea path, which carries no offsets', async () => {
      const mutateAsyncMock = vi.fn().mockResolvedValue(undefined);
      mockUseAddTranslatedVerse.mockReturnValue({ mutateAsync: mutateAsyncMock, isPending: false });

      render(
        <DraftingUI
          projectItem={mockProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as unknown as User}
        />
      );

      const { onSave } = mockUseDrafting.mock.calls[0][0] as {
        onSave: (
          verse: number,
          payload: { content: string; markers?: VerseMarkers | null }
        ) => Promise<void>;
      };

      await onSave(1, { content: '  Plain textarea text.  ' });

      expect(mutateAsyncMock).toHaveBeenCalledWith({
        verseData: expect.objectContaining({ content: 'Plain textarea text.' }) as unknown,
      });
    });
  });

  describe('chapter mode', () => {
    afterEach(() => {
      config.features.rtePericope = false;
    });

    it('returns a saved Chapter preference to Verse for incomplete content', () => {
      config.features.rtePericope = true;
      useAppStore.setState({ displayMode: 'chapter', currentProjectItem: mockProjectItem });
      render(
        <>
          <DraftingUI
            projectItem={mockProjectItem}
            sourceVerses={mockSourceVerses}
            targetVerses={mockTargetVerses}
            userdetail={{ id: 1 } as User}
          />
          <DisplayModeToggle />
        </>
      );
      expect(useAppStore.getState().displayMode).toBe('verse');
      expect(screen.getByRole('radio', { name: 'Chapter' })).toHaveAttribute(
        'aria-disabled',
        'true'
      );
      expect(screen.getByLabelText('Translation for verse 1')).toHaveValue(
        mockTargetVerses[0].content
      );
      expect(screen.queryByTestId('chapter-view-loading')).not.toBeInTheDocument();
      expect(screen.queryByTestId('chapter-view')).not.toBeInTheDocument();
    });

    it('holds the pane open while the chapter chunk is still on the wire', async () => {
      const complete = mockTargetVerses.map(verse => ({ ...verse, content: 'Translated text' }));
      mockUseDrafting.mockReturnValue(defaultDraftingHookResult({ verses: complete }));
      config.features.rtePericope = true;
      useAppStore.setState({ displayMode: 'chapter' });

      render(
        <DraftingUI
          projectItem={mockProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as unknown as User}
        />
      );

      // An empty fallback leaves a blank pane, which reads as a chapter with nothing in it rather
      // than as one still arriving.
      expect(screen.getByTestId('chapter-view-loading')).toBeInTheDocument();

      chapterChunk.deliver();

      expect(await screen.findByTestId('chapter-view')).toBeInTheDocument();
      expect(screen.queryByTestId('chapter-view-loading')).not.toBeInTheDocument();
    });

    it('uses live edits for Chapter and preserves them when clearing a verse disables it', async () => {
      config.features.rtePericope = true;
      const complete = mockTargetVerses.map(verse => ({ ...verse, content: 'Local translation' }));
      mockUseDrafting.mockReturnValue(defaultDraftingHookResult({ verses: complete }));
      useAppStore.setState({ displayMode: 'chapter', currentProjectItem: mockProjectItem });
      chapterChunk.deliver();
      const ui = () => (
        <>
          <DraftingUI
            projectItem={mockProjectItem}
            sourceVerses={mockSourceVerses}
            targetVerses={mockTargetVerses}
            userdetail={{ id: 1 } as User}
          />
          <DisplayModeToggle />
        </>
      );
      const { rerender } = render(ui());
      expect(await screen.findByTestId('chapter-view')).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Chapter' })).not.toHaveAttribute('aria-disabled');
      const edited = [complete[0], { ...complete[1], content: '' }];
      mockUseDrafting.mockReturnValue(defaultDraftingHookResult({ verses: edited }));
      rerender(ui());
      expect(useAppStore.getState().displayMode).toBe('verse');
      expect(screen.getByRole('radio', { name: 'Chapter' })).toHaveAttribute(
        'aria-disabled',
        'true'
      );
      expect(screen.queryByTestId('chapter-view')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Translation for verse 1')).toHaveValue('Local translation');
    });
  });

  describe('chapter presence with dynamic workflow stages', () => {
    it('activates presence for custom post-peer workflow stages', () => {
      const customProjectItem = {
        ...mockProjectItem,
        chapterStatus: 'custom_audio_check',
      };

      render(
        <DraftingUI
          projectItem={customProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as User}
        />
      );

      expect(mockUseChapterPresence).toHaveBeenCalledWith(
        customProjectItem.chapterAssignmentId,
        true
      );
    });

    it('does not activate presence for draft or complete stages', () => {
      const draftProjectItem = {
        ...mockProjectItem,
        chapterStatus: ChapterAssignmentStatus.DRAFT,
      };

      render(
        <DraftingUI
          projectItem={draftProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as User}
        />
      );

      expect(mockUseChapterPresence).toHaveBeenCalledWith(
        draftProjectItem.chapterAssignmentId,
        false
      );
    });

    it('does not activate presence when readOnly is true', () => {
      const customProjectItem = {
        ...mockProjectItem,
        chapterStatus: 'custom_audio_check',
      };

      render(
        <DraftingUI
          projectItem={customProjectItem}
          readOnly={true}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as User}
        />
      );

      expect(mockUseChapterPresence).toHaveBeenCalledWith(
        customProjectItem.chapterAssignmentId,
        false
      );
    });

    it('does not activate presence for unresolved numeric stage IDs before workflow loads', () => {
      const numericProjectItem = {
        ...mockProjectItem,
        chapterStatus: '2',
      };

      render(
        <DraftingUI
          projectItem={numericProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as User}
        />
      );

      expect(mockUseChapterPresence).toHaveBeenCalledWith(
        numericProjectItem.chapterAssignmentId,
        false
      );
    });
  });

  describe('comments integration (WCC-4 / WCC-5 / WCC-8)', () => {
    it('keeps resources and comment requests off in read-only mode with the flag disabled', async () => {
      const read = vi.fn();
      mockFeatureFlag.mockReturnValue(false);
      server.use(
        http.get(`${config.api.url}/chapter-assignments/1/comments/summary`, () => {
          read();
          return HttpResponse.json({});
        })
      );
      render(
        <DraftingUI
          readOnly
          projectItem={mockProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as unknown as User}
        />
      );
      expect(screen.queryByRole('button', { name: 'Show Resources' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('verse-1-add-comment')).not.toBeInTheDocument();
      expect(read).not.toHaveBeenCalled();
    });

    it('opens a focused composer in read-only mode without exposing the submit control', async () => {
      const user = userEvent.setup();
      useAppStore.setState({ displayMode: 'verse' });
      mockUseDrafting.mockReturnValue(defaultDraftingHookResult({ activeVerseId: 1 }));
      render(
        <DraftingUI
          readOnly
          projectItem={mockProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as unknown as User}
        />
      );
      expect(screen.queryByRole('button', { name: /Send to/i })).not.toBeInTheDocument();
      await user.click(await screen.findByTestId('verse-1-add-comment'));
      const composer = await screen.findByPlaceholderText('Add a comment…');
      await waitFor(() => expect(composer).toHaveFocus());
      await user.type(composer, 'Observer feedback');
      expect(screen.getByRole('button', { name: 'Comment' })).toBeEnabled();
    });

    it.each(['Review comments', 'Advance anyway'])(
      'checks open threads before advancing and handles %s',
      async action => {
        const submit = vi.fn().mockResolvedValue(undefined);
        mockUseSubmitChapter.mockReturnValue({ mutateAsync: submit, isPending: false });
        const user = userEvent.setup();
        server.use(
          http.get(`${config.api.url}/chapter-assignments/1/comments/summary`, () =>
            HttpResponse.json({
              chapterAssignmentId: 1,
              projectUnitId: 10,
              bookId: 1,
              bookName: 'Genesis',
              chapterNumber: 1,
              currentStage: { id: 'draft', label: 'Draft' },
              openThreadCount: 3,
              byVerse: { '1': 3 },
              byAdjacentVerse: {},
              byPericope: {},
              canComment: false,
              adjacentChapterCommentability: {},
            })
          ),
          http.get(`${config.api.url}/chapter-assignments/1/comments`, () =>
            HttpResponse.json({
              chapterAssignmentId: 1,
              projectUnitId: 10,
              bookId: 1,
              bookName: 'Genesis',
              bookCode: 'GEN',
              chapterNumber: 1,
              currentStage: { id: 'draft', label: 'Draft' },
              selectedStage: { id: 'draft', label: 'Draft', isCurrent: true },
              canComment: false,
              openThreadCount: 3,
              stages: [
                {
                  id: 'draft',
                  label: 'Draft',
                  position: 0,
                  isCurrent: true,
                  threadCount: 3,
                  openThreadCount: 3,
                },
              ],
              threads: [],
              adjacentThreads: [],
              chapterCommentability: { '1': false },
            })
          )
        );

        mockUseDrafting.mockReturnValue(
          defaultDraftingHookResult({
            verses: mockSourceVerses.map(v => ({
              verseNumber: v.verseNumber,
              content: `Translated ${v.verseNumber}`,
              bibleTextId: v.id,
            })),
          })
        );

        render(
          <DraftingUI
            projectItem={mockProjectItem}
            sourceVerses={mockSourceVerses}
            targetVerses={mockTargetVerses}
            userdetail={{ id: 1 } as unknown as User}
          />
        );

        await screen.findByRole('button', { name: 'Comments on verse 1' });
        expect(screen.queryByTestId('verse-1-add-comment')).not.toBeInTheDocument();
        const submitBtn = screen.getByRole('button', { name: /Send to/i });
        await user.click(submitBtn);

        expect(await screen.findByText('Open comments')).toBeInTheDocument();
        expect(
          screen.getByText(/This chapter has 3 open comments\. They will stay with Draft/)
        ).toBeInTheDocument();

        expect(submit).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: action }));
        if (action === 'Advance anyway') {
          await waitFor(() => expect(submit).toHaveBeenCalledOnce());
          return;
        }
        expect(submit).not.toHaveBeenCalled();
        expect(await screen.findByRole('tab', { name: /Comments/ })).toHaveAttribute(
          'aria-selected',
          'true'
        );
        expect(await screen.findByRole('button', { name: 'Whole chapter' })).toHaveAttribute(
          'aria-pressed',
          'true'
        );
      }
    );

    it('preserves open Comments tab and unposted composer draft when switching display modes', async () => {
      const user = userEvent.setup();
      useAppStore.setState({ displayMode: 'verse' });
      mockUseDrafting.mockReturnValue(defaultDraftingHookResult({ activeVerseId: 1 }));

      const props = {
        projectItem: mockProjectItem,
        sourceVerses: mockSourceVerses,
        targetVerses: mockTargetVerses,
        userdetail: { id: 1 } as unknown as User,
      };
      const view = render(<DraftingUI {...props} />);

      await user.click(screen.getByRole('button', { pressed: false }));
      await user.click(await screen.findByRole('tab', { name: /Comments/ }));

      const composer = await screen.findByPlaceholderText('Add a comment…');
      await user.click(composer);
      const rendersBeforeTyping = mockUseDrafting.mock.calls.length;
      await user.keyboard('Draft kept across switch');
      expect(mockUseDrafting).toHaveBeenCalledTimes(rendersBeforeTyping);

      await user.click(screen.getByRole('tab', { name: /Resources/ }));
      await user.click(screen.getByRole('tab', { name: /Comments/ }));
      expect(await screen.findByPlaceholderText('Add a comment…')).toHaveValue(
        'Draft kept across switch'
      );

      useAppStore.setState({ displayMode: 'pericope' });
      view.rerender(<DraftingUI {...props} />);

      expect(screen.getByRole('tab', { name: /Comments/ })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      expect(screen.getByPlaceholderText('Add a comment…')).toHaveValue('Draft kept across switch');
    });

    it('focuses composer when clicking Add comment while Comments tab is already open', async () => {
      const user = userEvent.setup();
      useAppStore.setState({ displayMode: 'verse' });
      mockUseDrafting.mockReturnValue(defaultDraftingHookResult({ activeVerseId: 1 }));

      render(
        <DraftingUI
          projectItem={mockProjectItem}
          sourceVerses={mockSourceVerses}
          targetVerses={mockTargetVerses}
          userdetail={{ id: 1 } as unknown as User}
        />
      );

      await user.click(screen.getByRole('button', { pressed: false }));
      await user.click(await screen.findByRole('tab', { name: /Comments/ }));
      const composer = await screen.findByPlaceholderText('Add a comment…');
      expect(composer).not.toHaveFocus();

      const addCommentBtn = screen.getByTestId('verse-1-add-comment');
      await user.click(addCommentBtn);

      await waitFor(() => expect(composer).toHaveFocus());
    });
  });
});

vi.mock('@/features/tts/resolver/providerFacts', () => ({ useProviderFacts: () => undefined }));
vi.mock('@/features/resources/hooks/useReferenceChapterTexts', () => ({
  useReferenceChapterTexts: () => new Map(),
}));

vi.mock('@/features/assistant/components/AssistantConversationProvider', () => ({
  AssistantNavigationBridge: () => null,
}));
