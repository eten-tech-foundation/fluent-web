import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { EllipsisVertical, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ViewPageHeader } from '@/features/projects/components/ViewPageHeader';
import { useProjectBooks } from '@/features/projects/hooks/useProjectUnitBooks';
import { useProjectUsers } from '@/features/projects/hooks/useProjectUsers';
import { isPostPeerStage } from '@/features/projects/hooks/useProjectWorkflow';
import { useAssignChapters, useChapterAssignments } from '@/hooks/useChapterAssignment';
import { getLastActivityDisplay } from '@/lib/formatters';
import {
  getActiveRoleGrants,
  isObserverForProjectGrant,
  isProjectManager,
  isManager as isRoleManager,
} from '@/lib/grant-utils';
import { Logger } from '@/lib/services/logger';
import {
  ChapterAssignmentStatus,
  ROLES,
  type ChapterAssignmentProgress,
  type ChapterAssignmentStatus as ChapterAssignmentStatusType,
  type ChapterStatusCounts,
  type ProjectItem,
  type WorkflowStep,
} from '@/lib/types';
import { useAppStore } from '@/store/store';

import { AssignUsersDialog } from './AssignUsersDialog';
import { CardProgressBar } from './CardProgressBar';
import { ChapterAssignmentsTable } from './ChapterAssignmentsTable';
import { ManageMilestoneBooksDialog } from './ManageMilestoneBooksDialog';
import { TruncatedCardText, TruncatedMilestoneText } from './TruncatedText';

interface MilestoneDetailPageProps {
  projectId?: number | null;
  milestoneId?: number | null;
  milestoneName?: string;
  projectTitle: string;
  projectTargetLanguageName: string;
  projectSource: string;
  projectSourceBibleId: number;
  projectWorkflowConfig: WorkflowStep[];
  onBack?: () => void;
  onExport?: () => void;
  onEditMetadata?: () => void;
  /** The ⋮ button that opens the milestone actions menu. */
  menuButtonRef?: React.Ref<HTMLButtonElement>;
  /** Puts focus back on the ⋮ button when a dialog opened from the menu closes (#542). */
  onMenuDialogCloseAutoFocus?: (event: Event) => void;
  milestoneUpdatedAt?: string;
  isManager?: boolean;
}

export const MilestoneDetailPage: React.FC<MilestoneDetailPageProps> = ({
  projectId,
  milestoneId,
  milestoneName,
  projectTitle,
  projectTargetLanguageName,
  projectSource,
  projectSourceBibleId,
  projectWorkflowConfig,
  onBack,
  onExport,
  onEditMetadata,
  menuButtonRef,
  onMenuDialogCloseAutoFocus,
  milestoneUpdatedAt,
  isManager: isManagerProp,
}) => {
  const { t } = useTranslation();
  const { userdetail } = useAppStore();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [selectedBook, setSelectedBook] = useState<string>('all');
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isManageBooksOpen, setIsManageBooksOpen] = useState(false);
  const [selectedDrafter, setSelectedDrafter] = useState<string>('');
  const [selectedPeerChecker, setSelectedPeerChecker] = useState<string>('');
  const [selectedAssignments, setSelectedAssignments] = useState<number[]>([]);
  const [selectedAssignmentsStatuses, setSelectedAssignmentsStatuses] = useState<string[]>([]);
  const [isRefreshingAfterAssignment, setIsRefreshingAfterAssignment] = useState(false);

  const {
    data: chapterAssignments,
    isLoading: assignmentsLoading,
    isFetching: assignmentsFetching,
  } = useChapterAssignments(projectId ? projectId.toString() : '');

  const { data: allBooks, isLoading: booksLoading } = useProjectBooks(
    projectId ? projectId.toString() : ''
  );

  const milestoneFilteredAssignments = useMemo(() => {
    if (!chapterAssignments) return [];
    if (milestoneId) {
      return chapterAssignments.filter(a => a.projectUnitId === milestoneId);
    }
    return chapterAssignments;
  }, [chapterAssignments, milestoneId]);

  const milestoneBooks = useMemo(() => {
    if (!allBooks) return [];
    if (milestoneId) {
      const validBookIds = new Set(milestoneFilteredAssignments.map(a => a.bookId));
      return allBooks.filter(b => validBookIds.has(b.bookId));
    }
    return allBooks;
  }, [allBooks, milestoneFilteredAssignments, milestoneId]);

  const computedChapterStatusCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const a of milestoneFilteredAssignments) {
      counts[a.status] = (counts[a.status] || 0) + 1;
    }
    return counts as ChapterStatusCounts;
  }, [milestoneFilteredAssignments]);

  const activeRoleGrants = getActiveRoleGrants(userdetail);

  const isManager = useMemo(() => {
    if (isManagerProp !== undefined) return isManagerProp;
    return isRoleManager(activeRoleGrants) && isProjectManager(activeRoleGrants, projectId);
  }, [isManagerProp, activeRoleGrants, projectId]);

  const { data: projectUsers, isLoading: projectUsersLoading } = useProjectUsers(projectId ?? 0, {
    enabled: isManager && !!projectId,
  });

  const projectTranslators = useMemo(() => {
    if (!projectUsers) return [];
    return projectUsers.filter(
      pu => pu.roleName === ROLES.PROJECT_TRANSLATOR && pu.userId.toString() !== selectedPeerChecker
    );
  }, [projectUsers, selectedPeerChecker]);

  const availablePeerCheckers = useMemo(() => {
    if (!projectUsers) return [];
    return projectUsers.filter(
      pu => pu.roleName === ROLES.PROJECT_TRANSLATOR && pu.userId.toString() !== selectedDrafter
    );
  }, [projectUsers, selectedDrafter]);

  const getSelectedUserFullName = useCallback(
    (userId: string) => {
      if (!userId || !projectUsers) return '';
      const pu = projectUsers.find(p => p.userId.toString() === userId);
      return pu?.displayName ?? '';
    },
    [projectUsers]
  );

  const detailsCardRef = useRef<HTMLDivElement>(null);

  const assignChapterMutation = useAssignChapters(
    projectId ? projectId.toString() : '0',
    getSelectedUserFullName(selectedDrafter),
    getSelectedUserFullName(selectedPeerChecker)
  );

  const filteredAssignments = useMemo(() => {
    if (!selectedBook || selectedBook === 'all') return milestoneFilteredAssignments;

    const selectedBookData = milestoneBooks.find(book => book.bookId.toString() === selectedBook);
    if (!selectedBookData) return milestoneFilteredAssignments;

    return milestoneFilteredAssignments.filter(
      assignment => assignment.bookNameEng === selectedBookData.engDisplayName
    );
  }, [milestoneFilteredAssignments, selectedBook, milestoneBooks]);

  const handleChapterRowClick = useCallback(
    (assignment: ChapterAssignmentProgress) => {
      if (!userdetail) return;

      const status = assignment.status as ChapterAssignmentStatusType;
      const isAssignedDrafter = assignment.assignedUser?.id === userdetail.id;
      const isAssignedPeerChecker = assignment.peerChecker?.id === userdetail.id;

      const isPostPeer = isPostPeerStage(status, projectWorkflowConfig);

      // Check if user is in Observer mode (either active role or project-scoped grant)
      const isObserver = isObserverForProjectGrant(userdetail, projectId);

      const canEdit =
        !isObserver &&
        ((isAssignedDrafter && status === ChapterAssignmentStatus.DRAFT) ||
          (isAssignedPeerChecker && status === ChapterAssignmentStatus.PEER_CHECK) ||
          isPostPeer);

      const route = canEdit
        ? '/translation/$bookId/$chapterNumber'
        : '/view/$bookId/$chapterNumber';

      const projectItem: ProjectItem = {
        chapterAssignmentId: assignment.assignmentId,
        projectId: projectId ?? 0,
        projectName: projectTitle,
        projectUnitId: assignment.projectUnitId,
        bibleId: assignment.bibleId,
        bibleName: projectSource,
        // The drafting page's audio fence reads these on the PM navigation path.
        ttsLicenseStatus: assignment.ttsLicenseStatus,
        textBibleKey: assignment.textBibleKey,
        selectedRecordingKey: assignment.selectedRecordingKey,
        targetLanguage: projectTargetLanguageName,
        // ISO 639-3 code for the repeated-words check's `lang_code` (BUG #3):
        // the progress endpoint now surfaces this so the PM path no longer
        // sends "<unknown>".
        targetLangCode: assignment.targetLangCode,
        bookId: assignment.bookId,
        book: assignment.bookNameEng,
        chapterStatus: assignment.status,
        chapterNumber: assignment.chapterNumber,
        totalVerses: assignment.totalVerses,
        completedVerses: assignment.completedVerses,
        submittedTime: assignment.submittedTime ? assignment.submittedTime.toString() : null,
        bookCode: assignment.bookCode,
        sourceLangCode: assignment.sourceLangCode,
      };

      void navigate({
        to: route,
        params: {
          bookId: assignment.bookId.toString(),
          chapterNumber: assignment.chapterNumber.toString(),
        },
        search: { t: Date.now().toString() },
        state: { projectItem },
      });
    },
    [
      userdetail,
      projectId,
      projectTitle,
      projectSource,
      projectTargetLanguageName,
      projectWorkflowConfig,
      navigate,
    ]
  );

  const handleAddBook = useCallback(() => {
    if (selectedAssignments.length > 0) {
      const firstSelectedAssignment = milestoneFilteredAssignments.find(
        assignment => assignment.assignmentId === selectedAssignments[0]
      );

      const statuses = milestoneFilteredAssignments
        .filter(assignment => selectedAssignments.includes(assignment.assignmentId))
        .map(assignment => assignment.status);

      setSelectedAssignmentsStatuses(statuses);

      if (firstSelectedAssignment) {
        const drafterUser = projectUsers?.find(
          pu => pu.displayName === firstSelectedAssignment.assignedUser?.displayName
        );
        const peerCheckerUser = projectUsers?.find(
          pu => pu.displayName === firstSelectedAssignment.peerChecker?.displayName
        );

        setSelectedDrafter(drafterUser ? drafterUser.userId.toString() : '');
        setSelectedPeerChecker(peerCheckerUser ? peerCheckerUser.userId.toString() : '');
      }

      setIsDialogOpen(true);
    }
  }, [selectedAssignments, milestoneFilteredAssignments, projectUsers]);

  const handleAssignUser = useCallback(async () => {
    const drafterId = selectedDrafter === '' ? null : parseInt(selectedDrafter);
    const peerCheckerId = selectedPeerChecker === '' ? null : parseInt(selectedPeerChecker);
    const isUnassigning = drafterId === null && peerCheckerId === null;
    const canProceed =
      (drafterId !== null || isUnassigning) && selectedAssignments.length > 0 && projectId;

    if (!canProceed) return;

    try {
      await assignChapterMutation.mutateAsync({
        projectId: projectId.toString(),
        assignments: selectedAssignments.map(id => ({
          chapterAssignmentId: id,
          drafterId,
          peerCheckerId,
        })),
      });

      setIsRefreshingAfterAssignment(true);
      setSelectedDrafter('');
      await queryClient.invalidateQueries({
        queryKey: ['chapterAssignments', projectId ? projectId.toString() : '0'],
      });
      setIsDialogOpen(false);
      setSelectedAssignments([]);
      toast.success(t('assignmentUpdatedSuccess'));
    } catch (error) {
      Logger.logException(error);
      toast.error(t('assignmentUpdateFailed'));
    }
  }, [
    selectedDrafter,
    selectedPeerChecker,
    selectedAssignments,
    projectId,
    assignChapterMutation,
    queryClient,
    t,
  ]);

  useEffect(() => {
    if (isRefreshingAfterAssignment && !assignmentsFetching) {
      setIsRefreshingAfterAssignment(false);
    }
  }, [isRefreshingAfterAssignment, assignmentsFetching]);

  const handleCheckboxChange = useCallback((assignmentId: number, checked: boolean) => {
    setSelectedAssignments(prev => {
      if (checked) {
        return prev.includes(assignmentId) ? prev : [...prev, assignmentId];
      } else {
        return prev.filter(id => id !== assignmentId);
      }
    });
  }, []);

  const handleSelectAllChange = useCallback((assignmentIds: number[], checked: boolean) => {
    setSelectedAssignments(prev => {
      if (!checked) {
        const cleared = new Set(assignmentIds);
        return prev.filter(id => !cleared.has(id));
      }
      const selected = new Set(prev);
      return [...prev, ...assignmentIds.filter(id => !selected.has(id))];
    });
  }, []);

  // Each book starts with no chapters selected, so Assign never reaches a chapter the table no
  // longer shows (#658).
  const handleBookChange = useCallback((book: string) => {
    setSelectedBook(book);
    setSelectedAssignments([]);
  }, []);

  if (!projectId) {
    return (
      <div className='flex h-full items-center justify-center'>
        <span>{t('projectNotFound')}</span>
      </div>
    );
  }

  const displayTitle = milestoneName ?? projectTitle;
  const headerTitle = `${projectTargetLanguageName} - ${displayTitle}`;
  const isLoadingData = assignmentsLoading || assignChapterMutation.isPending;
  const isDisabled = booksLoading || !milestoneBooks.length || !milestoneFilteredAssignments.length;

  return (
    <div className='mx-auto flex h-full min-w-[730px] flex-col'>
      <ViewPageHeader
        rightContent={
          // All the milestone actions live in this menu (#542). Managers of the project also get
          // Edit Book Metadata and Manage Books; everyone who can open the page can export.
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={menuButtonRef}
                aria-label={t('moreMilestoneActionsAriaLabel')}
                className='text-primary hover px-2'
                size='sm'
                variant='outline'
              >
                <EllipsisVertical className='h-4 w-4' />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end'>
              {isManager && (
                <>
                  <DropdownMenuItem disabled={isDisabled} onSelect={onEditMetadata}>
                    {t('editBookMetadata')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setIsManageBooksOpen(true)}>
                    {t('manageBooks')}
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuItem disabled={isDisabled} onSelect={onExport}>
                {t('exportMilestone')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
        title={headerTitle}
        onBack={onBack}
      />

      <div className='flex flex-1 flex-col gap-4 overflow-hidden lg:flex-row lg:gap-6'>
        {/* Meta + Users Pane - side by side below 1024px, stacked column at 1024px+ */}
        <div className='flex shrink-0 flex-row gap-4 lg:w-1/4 lg:flex-col lg:overflow-y-auto'>
          {/* Project Details Card */}
          <Card ref={detailsCardRef} className='h-fit flex-1 lg:flex-none'>
            <CardContent className='space-y-4 py-4'>
              <div className='grid grid-cols-2 gap-2'>
                <label className='text-base font-bold'>{t('project')}</label>
                <TruncatedCardText text={projectTitle} />

                <label className='text-base font-bold'>{t('milestoneColumnMilestone')}</label>
                <TruncatedMilestoneText
                  className='block max-w-full truncate text-base font-medium text-gray-600 dark:text-gray-400'
                  text={milestoneName ?? ''}
                />
                <label className='text-base font-bold'>{t('milestoneBooksLabel')}</label>
                <p className='text-base font-medium text-gray-600 dark:text-gray-400'>
                  {milestoneBooks.length > 0 && (
                    <span className='text-base font-medium text-gray-600 dark:text-gray-400'>
                      {(() => {
                        const bookNames = milestoneBooks
                          .map(book => book.engDisplayName)
                          .filter(Boolean);
                        if (bookNames.length <= 4) return bookNames.join(', ');
                        return `${bookNames.slice(0, 4).join(', ')} ...`;
                      })()}
                    </span>
                  )}
                </p>
                <label className='text-base font-bold'>{t('sourceBible')}</label>
                <p className='text-base font-medium text-gray-600 dark:text-gray-400'>
                  {projectSource}
                </p>
                <label className='text-base font-bold'>{t('lastActivity')}</label>
                <p className='text-base font-medium text-gray-600 dark:text-gray-400'>
                  {getLastActivityDisplay(milestoneUpdatedAt)}
                </p>
              </div>

              <div>
                <div className='mt-2'>
                  <CardProgressBar
                    chapterStatusCounts={computedChapterStatusCounts}
                    workflowConfig={projectWorkflowConfig}
                  />
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Table Section */}
        <div className='flex min-h-0 w-full flex-1 flex-col lg:w-3/4 lg:grow'>
          <div className='shrink-0 pb-4 pl-[3px]'>
            <div className='flex items-center gap-3'>
              <Select value={selectedBook} onValueChange={handleBookChange}>
                <SelectTrigger className='my-0.5 w-[200px] lg:w-[250px]'>
                  <SelectValue
                    placeholder={booksLoading ? t('loadingBooks') : t('bookSelectPlaceholder')}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>{t('allBooksOption')}</SelectItem>
                  {milestoneBooks.map(book => (
                    <SelectItem key={book.bookId} value={book.bookId.toString()}>
                      {book.engDisplayName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {isManager && (
                <Button
                  className='flex items-center gap-2'
                  disabled={
                    selectedAssignments.length === 0 ||
                    booksLoading ||
                    isLoadingData ||
                    (projectUsers?.filter(pu => pu.roleName === ROLES.PROJECT_TRANSLATOR).length ??
                      0) < 2
                  }
                  size='sm'
                  onClick={handleAddBook}
                >
                  {assignChapterMutation.isPending && (
                    <Loader2 className='mr-2 h-4 w-4 animate-spin' />
                  )}
                  {t('assign')}
                </Button>
              )}
            </div>
          </div>

          <ChapterAssignmentsTable
            assignments={filteredAssignments}
            isLoading={assignmentsLoading}
            isManager={isManager}
            isRowActionsDisabled={isLoadingData}
            projectId={projectId}
            selectedAssignments={selectedAssignments}
            selectedBook={selectedBook}
            onCheckboxChange={handleCheckboxChange}
            onRowClick={handleChapterRowClick}
            onSelectAllChange={handleSelectAllChange}
          />
        </div>
      </div>

      <AssignUsersDialog
        allProjectUsers={projectUsers ?? []}
        availablePeerCheckers={availablePeerCheckers}
        isAssigning={assignChapterMutation.isPending}
        isOpen={isDialogOpen}
        projectId={projectId}
        projectUsers={projectTranslators}
        selectedAssignmentsStatuses={selectedAssignmentsStatuses}
        selectedDrafter={selectedDrafter}
        selectedPeerChecker={selectedPeerChecker}
        usersLoading={projectUsersLoading}
        onAssign={handleAssignUser}
        onClose={() => setIsDialogOpen(false)}
        onDrafterChange={setSelectedDrafter}
        onPeerCheckerChange={setSelectedPeerChecker}
      />
      {isManageBooksOpen && milestoneId && projectId && (
        <ManageMilestoneBooksDialog
          isOpen={isManageBooksOpen}
          milestoneId={milestoneId}
          projectId={Number(projectId)}
          sourceBibleId={projectSourceBibleId}
          onClose={() => setIsManageBooksOpen(false)}
          onCloseAutoFocus={onMenuDialogCloseAutoFocus}
        />
      )}
    </div>
  );
};
