export type CommentAuthorRole = 'translator' | 'peer_checker' | 'project_manager' | 'observer';

export type CommentMediaType = 'text' | 'audio';

export type CommentTargetType = 'verse' | 'pericope';

export type CommentThreadStatus = 'open' | 'resolved' | 'left_open';

export type CommentScope = 'verse' | 'chapter';

export interface CommentAuthor {
  id: number;
  displayName: string;
  role: CommentAuthorRole;
  roleLabel: string;
}

export interface CommentAudio {
  contentType: string | null;
  sizeBytes: number | null;
  durationSeconds: number | null;
  downloadUrl: string | null;
}

export interface CommentItem {
  id: number;
  threadId: number;
  isTopLevel: boolean;
  author: CommentAuthor;
  mediaType: CommentMediaType;
  body: string | null;
  audio: CommentAudio | null;
  createdAt: string;
  canDelete: boolean;
  deleteDisabledReason: string | null;
}

export interface CommentThread {
  id: number;
  projectUnitId: number;
  chapterAssignmentId: number;
  workflowStage: string;
  targetType: CommentTargetType;
  bibleTextId: number | null;
  bookId: number;
  bookName: string;
  bookCode: string;
  pericopeNumber: string | null;
  startChapterNumber: number;
  startVerseNumber: number;
  endChapterNumber: number;
  endVerseNumber: number;
  status: CommentThreadStatus;
  resolvedAt: string | null;
  resolvedBy: { id: number; displayName: string } | null;
  createdAt: string;
  isReadOnly: boolean;
  startedInChapterNumber: number | null;
  startedInBookName: string | null;
  canReply: boolean;
  canResolve: boolean;
  canReopen: boolean;
  canDeleteThread: boolean;
  topLevelComment: CommentItem;
  replies: CommentItem[];
}

export interface CommentStageSummary {
  id: string;
  label: string;
  position: number;
  isCurrent: boolean;
  threadCount: number;
  commentCount?: number;
  openThreadCount: number;
}

export interface PericopeSummaryCount {
  openThreadCount: number;
  isOwnedByCurrentChapter: boolean;
  startChapterNumber: number;
}

export interface ChapterCommentSummaryResponse {
  chapterAssignmentId: number;
  projectUnitId: number;
  bookId: number;
  bookName: string;
  chapterNumber: number;
  currentStage: { id: string; label: string };
  openThreadCount: number;
  byVerse: Partial<Record<string, number>>;
  byAdjacentVerse: Partial<Record<string, number>>;
  byPericope: Partial<Record<string, PericopeSummaryCount>>;
  canComment: boolean;
  adjacentChapterCommentability: Record<string, boolean>;
}

export interface ChapterCommentsResponse {
  chapterAssignmentId: number;
  projectUnitId: number;
  bookId: number;
  bookName: string;
  bookCode: string;
  chapterNumber: number;
  currentStage: { id: string; label: string };
  selectedStage: { id: string; label: string; isCurrent: boolean };
  canComment: boolean;
  openThreadCount: number;
  stages: CommentStageSummary[];
  threads: CommentThread[];
  adjacentThreads: CommentThread[];
  chapterStages?: Record<string, string>;
  chapterCommentability: Record<string, boolean>;
}

export interface CreateCommentThreadPayload {
  targetType: CommentTargetType;
  verseNumber?: number;
  targetChapterNumber?: number;
  expectedStage?: string;
  pericopeNumber?: string;
  body: string;
}

export interface CommentChapterFilter {
  status: 'open' | 'resolved';
  mine: boolean;
}

export type ComposerTargetSelection =
  | { kind: 'verse'; chapterNumber: number; verseNumber: number }
  | { kind: 'pericope'; pericopeNumber: string }
  | null;

export interface PericopeBadgeInfo {
  pericopeNumber: string;
  count: number;
  tooltip: string;
}

export interface ActivePericopeTargetInfo {
  pericopeNumber: string;
  verses: Array<{ chapterNumber: number; verseNumber: number }>;
}
