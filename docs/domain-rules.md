# Domain rules and review checks

These are the rules the current code and tests rely on. Each one names the code that holds it and
a test that pins it, so a change can be checked against it. If a change has to break a rule, say
so in the PR and update this file in the same PR.

Two of them look like bugs but are intentional: role checks in the browser only shape the UI (see
[Permissions](#permissions)), and when two people edit the same chapter the last save wins (see
[Saving](#saving)).

## Permissions

[fluent-api](https://github.com/eten-tech-foundation/fluent-api) decides what a user may do. The browser uses roles only to choose what to show, so a
check here never replaces one in the API.

- Role checks compare the names in `ROLES` (`src/lib/types.ts`) through the helpers in
  `src/lib/grant-utils.ts`, such as `getActiveGrants`, `getActiveRoleGrants`, `hasGrantForProject`,
  `isProjectManager` and `canViewUsers`. Role lists hard-coded there, like
  `ALLOW_PROJECT_MANAGER_TO_CREATE_PROJECT`, have to match what fluent-api allows. Tests:
  `src/lib/grant-utils.test.ts` › "is false for an org-scoped grant even when the role name is
  SuperAdmin"; `src/components/header/MainMenu.test.tsx` › "shows no Users item for a project-scoped
  Project Manager".
- Role checks look only at the grants for the role the user has selected (`userdetail.activeRoleName`),
  through `getActiveRoleGrants` in `src/lib/grant-utils.ts`. A user who is a Project Translator on
  one project and a Project Manager on another sees manager controls only while Project Manager is
  selected. A global SuperAdmin is the exception on the Project and Milestone Detail pages (next
  rules): their global grant has no organization, so no role of theirs is ever selected for it.
- The Projects list (`/projects`, `ProjectsWrapper` in `src/features/projects/components/index.tsx`)
  opens for managers, Project Translators and Project Observers; anyone else is sent to `/`.
  Managers get `GET /projects`, narrowed to the projects a Project Manager manages; translators and
  observers get `GET /users/:id/projects` (`useProjectsByRole`). The menu item follows the same
  rule. Tests: `src/components/header/MainMenu.test.tsx` › "shows Projects item for a Project
  Translator" and "shows Projects item for a Project Observer". No test covers the redirect.
- On the Project and Milestone Detail pages, Add Milestone, Manage Users, Assign and the chapter
  checkboxes show only for a manager of that project or a global SuperAdmin, who gets them on every
  organization's projects whatever role is selected, as an Org Manager of that organization does
  (`canManageProject`, #566). Manage Workflow, in the project's overflow menu, stays with Project
  Managers (`isProjectManagerOnly`), so neither an Org Manager nor a SuperAdmin sees it. The
  Milestone Detail overflow menu shows to anyone who can open the page: Edit Book Metadata and
  Manage Books follow the `canManageProject` rule above, and Export Milestone is there for everyone
  (#542). Tests: `src/lib/grant-utils.test.ts` › "gives a global Super Admin the controls on any
  project with no role selected (#566)";
  `src/features/projects/components/ProjectDetailWrapper.test.tsx` › "gives a Super Admin the Org
  Manager controls on the project";
  `src/features/projects/components/MilestoneDetailWrapper.superAdmin.test.tsx` › "gives a Super
  Admin the Org Manager controls: Assign and the chapter checkboxes";
  `src/features/projects/components/MilestoneDetailWrapper.test.tsx` › "shows a Project Translator
  the menu with only Export Milestone" and "shows only Export Milestone to a Project Manager of
  another project"; `src/features/projects/components/ChapterAssignmentsTable.test.tsx` › "hides
  row selection checkboxes and select column when isManager is false, and keeps drafter/checker
  text" and "shows no select all checkbox to someone who is not a manager".
- A SuperAdmin reaches an organization's members and projects only from its page
  (`/organizations/$orgId`), on the Members and Projects tabs; the main menu has no Projects item
  for them. The Projects tab keeps the organization's projects out of `GET /projects`, which
  returns every organization's projects to a global SuperAdmin (`useOrganizationProjects`). The tab
  is in the URL (`?tab=projects`), and Back from a project takes a SuperAdmin there. The project
  team (`AssignProjectUsers`) lists and invites the users of the project's organization, not the
  active one, which a SuperAdmin doesn't have. Tests:
  `src/features/organizations/components/OrganizationDetailWrapper.test.tsx` › "lists the
  organization projects on the Projects tab with the /projects columns, and no Create Project, sort
  or filter"; `src/features/projects/components/ProjectDetailWrapper.test.tsx` › "takes a Super
  Admin back to the Projects tab of the project organization";
  `src/features/projects/components/AssignProjectUser.test.tsx` › "offers only users of the project
  organization" and "invites into the project organization and names it in the invitation".
- Whoever manages a project (`canManageProject`) adds people without an email address in the Invite
  by Link tab of the project team, as a Project Translator or a Project Observer
  (`ACCESS_USER_ROLES` in `src/features/projects/hooks/useAccessUsers.ts`). These Project-Level
  Users never manage a project. fluent-api answers 409 to a name that another Project-Level User of
  the project has. A member with an account can still have the same name, so tell people apart by id,
  never by name. Whoever has their Access Link can sign in as them, so the link only exists while
  the dialog shows it: it never goes to an address, the browser's storage or a log. Tests:
  `src/features/projects/components/AssignProjectUsers.inviteByLink.test.tsx` › "comes after the two
  other tabs and asks only for a name and a role", "shows a repeated name next to the field" and
  "opens on the tabs again after %s"; `src/features/projects/hooks/useAccessUsers.test.tsx` ›
  "forgets the link when the screen closes";
  `src/features/projects/components/MilestoneDetailPage.selectAll.test.tsx` › "keeps the people of a
  chapter when others in the project have the same names".
- The badge of a Project-Level User on the project team opens their Access Link (#664). There the
  manager sees and copies the link, changes the name, replaces the link (Regenerate), takes the
  access away (Revoke) and gives it back with a new link (Restore). fluent-api records each read of
  the link as someone seeing it, so the window reads it once each time it opens, and not again when
  the manager comes back to the browser tab. The link leaves the screen as soon as Regenerate or
  Revoke is confirmed, because it may be dead from then on. When an action fails, fluent-api may
  have done it anyway and only the answer got lost. The window then reads the link again and goes by
  what it finds, so a lost answer doesn't leave the old link on the screen, and the window only says
  that an access is gone when it is. Tests: `src/features/projects/hooks/useAccessUsers.test.tsx` ›
  "reads the link once after it %s, whatever brings the manager back", "reads the link again before
  it says that %s failed" and "does not bring the old link back when an older read answers after a
  %s that %s"; `src/features/projects/components/AssignProjectUsers.accessLink.test.tsx` › "asks for
  the link on each opening, and never shows the one of someone else", "says what happened when no
  answer came" and "takes the link off the screen while it is on its way to %s".
- Someone whose access was revoked (`status: 'inactive'`) stays on the project team, and their role
  can't change until the access is back. Nobody with an Access Link can be removed from the project
  or become a Project Manager. fluent-api answers 409 to all three, so the team offers none of them.
  Tests: `src/features/projects/components/AssignProjectUsers.accessLink.test.tsx` › "offers $name
  the roles $roles", "shows the role of a revoked person as text" and "offers to remove an account,
  and nobody who signs in with a link".
- The project team is in order of display name. fluent-api sorts it by username, which for a
  Project-Level User is a random code. Test: `src/features/projects/hooks/useProjectUsers.test.tsx`
  › "sorts the team by the name on the screen, with numbers in order".
- Opening a chapter from Milestone Detail goes to the editable `/translation` route when the user
  is its drafter in Draft, its peer checker in Peer Check, or the chapter is past peer check
  (`isPostPeerStage` in `src/features/projects/hooks/useProjectWorkflow.ts`);
  otherwise it goes to `/view` (`MilestoneDetailPage.tsx`). Past peer check, any project member
  with `content:update` may edit, as [fluent-api](https://github.com/eten-tech-foundation/fluent-api/blob/2db5db7de52017ae7300895ac9cc1609ab11710a/src/domains/chapter-assignments/chapter-assignments.policy.ts#L53-L85)'s
  `ChapterAssignmentPolicy.edit` allows. Observers stay read-only on either route: an Observer
  arriving on `/translation` is reconciled to `/view` (`DraftingPage.tsx`). Tests:
  `src/features/projects/components/MilestoneDetailPage.audio.test.tsx`;
  `src/features/bible/components/DraftingPage.test.tsx`.
- Three routes have guards: `/users` checks `context.auth.canViewUsers` and `/organizations`
  checks `context.auth.canManageOrgs` (global SuperAdmin), both from
  `src/features/root/AppRouter.tsx`; `/audio/$bookId/$chapterNumber` redirects anyone who isn't a
  Project Manager on the project (the route loader, spec #383), and the drafting header's View
  Audio button only shows for PMs. Tests: `src/features/auth/route-guards.test.ts` › "redirects
  when user cannot view users"; `src/features/bible/components/DraftingHeader.test.tsx` ›
  "renders View Audio button when user is PM and audio exists". No test covers the audio route
  redirect itself.
- Part of chapter assignment is only checked in the browser. [fluent-api](https://github.com/eten-tech-foundation/fluent-api/blob/ce8cade6530329535b7ce4a1b248a66ac20b07d7/src/domains/projects/chapter-assignments/project-chapter-assignments.route.ts#L231-L298)'s `assign-selected`
  checks the permission, project access, org membership and that the drafter and peer
  checker are different people. It doesn't check that both are Project Translators or that the
  chapter's status still allows the change. `src/features/projects/components/AssignUsersDialog.tsx`
  locks the drafter from peer check on and the peer checker from community review on, and
  `src/features/projects/components/MilestoneDetailPage.tsx` only enables Assign when the project
  has at least two translators. Tests for the locks:
  `src/features/projects/components/MilestoneDetailPage.selectAll.test.tsx` › "includes a chapter
  already in Peer Check, and the Assign dialog locks its pickers as for one checked by hand" and
  the same case for Community Review. No test covers the two-translator rule.
- Changing the Book filter on Milestone Detail clears the chapter selection, and the header
  checkbox selects or clears only the chapters the table shows, so Assign never reaches a chapter
  the filter hides (#658, `MilestoneDetailPage.tsx` and `ChapterAssignmentsTable.tsx`). Tests:
  `src/features/projects/components/MilestoneDetailPage.selectAll.test.tsx` › "leaves no chapter
  selected when the Book filter changes, so Assign cannot reach a hidden chapter" and "selects all
  150 Psalms and nothing from another book with Psalms chosen in the Book filter".
- The Users page only manages org-level roles. A role change goes to
  `PATCH /organizations/:orgId/users/:userId`, a profile change to `PATCH /users/:id`, and nobody
  can change their own role. Tests: `src/features/users/components/UsersWrapper.test.tsx` ›
  "PATCHes the org-users role endpoint (not /users/:id) when only the role changes";
  `src/components/UserModal.test.tsx` › "disables the role dropdown for the current user (D2
  self-change)".
- Pages that need a session go under `src/routes/_authenticated/`. A `beforeLoad` does nothing
  while `context.auth.isLoading` is true, and every `returnTo` goes through `resolveReturnTo`
  (`src/features/auth/return-to.ts`), which only allows same-origin paths and never the login page.
  Tests: `src/features/auth/route-guards.test.ts` › "falls back to the app home for non-internal
  returnTo targets" and "never redirects back into the login page itself";
  `src/features/auth/LoginPage.test.tsx` › "ignores non-internal returnTo targets after sign-in".
- The session cookie is the only credential. API calls send `credentials: 'include'` and no keys
  or tokens, because every `VITE_*` value ends up in the bundle. Aquifer and YouVersion data comes
  through fluent-api's [`/aquifer`](https://github.com/eten-tech-foundation/fluent-api/tree/ce8cade6530329535b7ce4a1b248a66ac20b07d7/src/domains/aquifer-resources) and [`/youversion`](https://github.com/eten-tech-foundation/fluent-api/tree/ce8cade6530329535b7ce4a1b248a66ac20b07d7/src/domains/youversion) proxies. Tests:
  `src/features/resources/hooks/useYouVersion.test.ts` › "routes fetchYouVersionBibles through
  fluent-api proxy with credentials and no client API key header";
  `src/features/resources/hooks/useAquiferResources.test.ts` › "routes fetchAllLanguages through
  fluent-api with credentials".
- `useAppStore` (`src/store/store.ts`) persists `userdetail`, grants included, to localStorage,
  and logout doesn't clear it. Don't add anything sensitive to `partialize`. No test covers this.
- The CSP lives in `staticwebapp.config.json`. `connect-src` accepts any `https:` origin, but a
  new script, style, font or frame source needs an edit there. `pnpm build` rewrites the script
  hash from the inline script in `index.html` (`scripts/generate-csp.ts`), so commit the config
  when you change that script.

## Scripture text

The rich text editor only mounts when `config.features.rtePericope` is on (see
[Feature flags](#feature-flags)). The dev deploy turns it on and QA and production leave it off.

- `pericopeVersesToUsj` and `usjToPericopeVerses` in `src/features/rte/lib/pericope-usj.ts` must
  round-trip verse rows unchanged. Paragraph and poetry offsets point into the exact string that
  is saved, so a change to trimming or joining moves breaks around on reload and in the USFM
  export. Tests: `src/features/rte/lib/pericope-usj.test.ts` › "round-trips text and markers
  through the editor shape unchanged".
- Offsets increase through a verse's paragraphs, except one pair: a `p` at offset 0 right before
  the verse's own line at offset 0, an empty `\p` then `\q1 \v 3` (a paragraph that starts with a
  Poetry line, #530). Paragraph on a Poetry line of any level writes it
  (`paragraphBeforePoetryLine` in `src/features/rte/lib/structural-edits.ts`), and the save path
  (`usjToPericopeVerses`) keeps an empty `p` right before a line that starts with a verse number
  as that pair. fluent-api#473 accepts it, exports it and imports it, and has to ship first. Tests:
  `src/features/rte/lib/pericope-usj.test.ts` › "saves the empty p ahead of the line, and reloads
  the same"; `src/features/rte/lib/structural-edits.test.tsx` › "puts an empty p before a verse
  that starts its Poetry line, in one undo step".
- Trim only the space USJ keeps before the next verse marker. Don't normalize text inside a verse.
  Tests: `src/features/rte/lib/pericope-usj.test.ts` › "drops the structural space USJ carries
  before the next verse marker".
- A verse number always starts its verse's text, because that is the only shape a verse row can
  store. So a paragraph break never lands between a number and its text
  (`src/features/rte/lib/verse-numbers.ts`): a break typed right after a number goes in front of
  it, with Shift or Alt held too, and Enter or Insert paragraph in a heading opens an empty
  paragraph under the last heading instead. Words typed in a line no verse owns yet, under a
  heading or above the first verse, bring the next verse's number to the start of that line
  first, and `usjToPericopeVerses` saves such words as the start of the next verse rather than
  dropping them. A typed letter (with Alt or AltGr too, which Windows reports as Ctrl+Alt, and
  one outside the BMP such as an Adlam letter) or a pasted line comes in with the number in one
  undo step. For an IME composition or a paste of several lines, the spaces that hold the caret
  after the number until words arrive are replaced by them, never left inside the verse.
  Backspace right after the number a line begins with can't delete the number, so it joins the
  line to the one above, as it does in front of the number; under a heading or the chapter number
  it stays blocked. Tests:
  `src/features/rte/hooks/useVerseNumberKeys.test.tsx` › "reaches the editor with the caret at
  the line start", "brings the verse number in with the
  first letter", "brings the number in with a letter typed with %s, in one undo step", "brings
  the number in with a letter outside the BMP typed %s, in one undo step", "brings the number in
  with a pasted line, in one undo step", "leaves no caret host behind once a paste of several
  lines lands" and "moves the number down with its text on %s too";
  `src/features/rte/lib/pericope-usj.test.ts` › "starts the next verse with words typed in a new
  paragraph under a heading".
- Pericope View builds one document per pericope, but it must not add structure the chapter
  doesn't have. When a pericope's first verse opens no paragraph of its own, it continues the one
  the chapter has open there (`paragraphOpenBefore`, passed as `continuedParagraph`), so a Poetry
  line stays Poetry across the boxes, and editing that verse doesn't save a new paragraph. When
  the pericope before changes that paragraph, the open pericope follows it, once the translator
  isn't working in it. Tests:
  `src/features/rte/lib/pericope-usj.test.ts` › "does not save the continued paragraph as a break
  before the first verse"; `src/features/bible/components/PericopeRteGroup.test.tsx` › "tells the
  editor which paragraph the pericope continues"; `src/features/rte/components/PericopeEditor.test.tsx`
  › "shows the new paragraph and saves the first verse as continuing it" and "waits until the
  translator leaves the box before rebuilding it".
- A verse saves as plain text plus `markers.paragraphs` and `markers.headings`. Words inside
  character markers become plain verse text, and footnotes stay out of it. Tests:
  `src/features/rte/lib/pericope-usj.test.ts` › "leaves a footnote out of the verse row".
- `changedVerses` reports a verse the translator emptied as `{ text: '', markers: null }` instead
  of dropping it, and sends the full markers when only the markers changed (see the markers rule
  under [Saving](#saving)). Tests: `src/features/rte/lib/pericope-usj.test.ts` › "reports a verse
  emptied by the translator, rather than dropping it" and "reports a markers-only change so a new
  paragraph reaches the server".
- Headings follow fluent-api's [`verseMarkersSchema`](https://github.com/eten-tech-foundation/fluent-api/blob/ce8cade6530329535b7ce4a1b248a66ac20b07d7/src/db/schema.ts#L478): at most 4 per verse, 1 to 300 characters,
  no backslash or line break. `HEADING_MARKERS` in `src/features/rte/lib/heading-markers.ts`
  mirrors the API's `USFM_HEADING_MARKERS`, so change both repos together. While a heading is
  invalid the editor shows an error and doesn't save. Tests:
  `src/features/rte/components/ChapterEditor.test.tsx` › "keeps invalid heading edits visible and
  resumes saving after correction".
- A heading's words never fold into scripture, so a heading comes out whole: Remove heading in
  Chapter View's bar takes its words and line in one undo step, and once its words are deleted,
  Backspace or Delete takes the empty line, right under the chapter number too, leaving the caret
  at the start of the verse text below. Backspace at a heading's start and Delete at its end stay
  blocked, and Paragraph stays off in a heading. Tests:
  `src/features/rte/components/StructuralHistory.test.tsx` › "removes a heading from the bar in
  one undo step and saves every state"; `src/features/rte/lib/format-heading.test.tsx` ›
  "removes the heading %s is in, words and line, and leaves scripture alone";
  `src/features/rte/hooks/useEmptyHeadingKeys.test.tsx`.
- The editor is uncontrolled. Don't feed new verses into it on every render. `ChapterEditor` and
  `PericopeEditor` reload it through `loadIntoEditor` only when the chapter or pericope changes,
  when an AI suggestion fills a verse the editor holds empty, after a structural rewrite, or when
  the pericope before changes the paragraph a pericope's first verse continues. That last reload
  waits until focus leaves the box, because a reload resets the caret and the undo history.
  Tests: `src/features/rte/components/ChapterEditor.test.tsx` › "does not report the editor mount
  echo as a change" and "does not write an AI suggestion away on the next edit".
- In Pericope View the active verse follows the caret inside the active pericope, so the resource
  panel shows the verse being drafted, as it does in Chapter View. `PericopeEditor` reads the
  verse off the DOM selection: Editorial's scripture reference plugin reports caret moves only
  when it also gets `scrRef`, and then it moves the caret to that verse whenever a document loads,
  once per pericope box and again on every AI fill. With a selection it is the verse the selection
  starts in, as in Chapter View, where Editorial reads the anchor, so a drag or Shift+arrow into
  later verses leaves the active verse where it began. A caret move doesn't scroll the page. A
  click makes another pericope the active one (#479), and so does focus brought in with Tab, which
  has no drag under it. Tests: `src/features/rte/components/PericopeEditor.caret.test.tsx` ›
  "reports each verse the caret moves into", "reports the verse a selection starts in, as Chapter
  View does" and "reports the verse the caret lands in when Tab brings focus in";
  `src/features/bible/components/PericopeRteGroup.test.tsx` › "makes that verse the active one
  without scrolling the page", "leaves a pericope that is not the active one to the click (#479)"
  and "makes the pericope active, as a click does".
- The pericope box outlines the verse the caret is in, as Chapter View does, so a click shows
  which verse it picked and not only which pericope (#648). The outline
  (`src/features/rte/components/ActiveVerseOutline.tsx`) is drawn beside the editor's content and
  never reaches USJ; a read-only box draws none. The caret right after a verse number is in that
  verse, even an empty one whose number sits right before the next: typing goes there, and
  Editorial's scripture reference says so too. Tests:
  `src/features/rte/lib/active-verse.test.ts` › "gives the point right after an empty verse number
  to that verse, not the next one"; `src/features/rte/components/PericopeEditor.caret.test.tsx` ›
  "outlines an empty verse whose number the caret follows, not the next number" and "outlines
  nothing in a read-only box".
- Repeated-word underlines (#651) are drawn in a layer beside the editor's content
  (`src/features/rte/components/RepeatedWordUnderlines.tsx`), never as Editorial annotations, so
  they never reach USJ, a saved verse, the USFM export or the undo history. Each flag's words are
  followed through every change the editor commits with a character diff
  (`RepeatedWordTracker`), so typing elsewhere in the verse never moves an underline onto a
  neighbouring word, and an underline only ever covers one whole word: a word that can't be
  followed exactly drops the flag until the next check. Following the words never throws, so it
  can't hold up a save. `readVerseTexts` reads a verse off the DOM as the save path gets it from
  the editor's USJ export (single spaces between character markers included; text of markers
  the editor doesn't know is the one exception, carried like an edit). Only active
  occurrences are underlined. Tests: `src/features/rte/components/RepeatedWordUnderlines.test.tsx`
  › "underlines both words of each active flag, outside the editable text", "keeps each underline
  on its words while the translator types before them" and "never holds up the save when
  following the flags fails"; `src/features/rte/lib/repeated-word-tracker.test.ts` › "places
  a check that lands after edits on both sides of the pair on the words alone";
  `src/features/rte/lib/verse-text-dom.test.tsx` › "keeps the single spaces between character
  markers that the saved text keeps".
- A right-click on an underlined word opens the repeated-word menu (#652) only when nothing is
  selected or the selection is on one or both words of that pair (a selection of only the space
  or punctuation between them takes in neither word); anywhere else the event is left alone, so
  the browser's own menu, with Copy and Paste, still shows, as it does if the menu fails to open.
  Remove repeated word deletes through `applyUpdate` with a local delta at offsets read off USJ
  (`usjVerseTexts`) and checked against the DOM, so it is one undo step and saves like any edit.
  It puts the caret where the word starts before the delta, and deletes nothing if the editor
  doesn't put it there; after the delta it checks the caret again, since at the start of a line
  the delta can leave it at the top of the document (it does in jsdom; Chromium and Firefox kept
  it on the line). So nothing stays selected and the next key
  lands where the word was, never in the next word or before the chapter number. It scrolls
  nothing, and in Pericope View it doesn't make the box active. It never merges paragraphs or
  touches a verse number or a note, and it deletes nothing unless both words are still whole
  and the same. After the delta it compares the document with the plan (this verse's text and
  paragraph markers, the other verses, how many paragraphs and markers there are); a change
  that differs is taken back with one undo, which stays on the redo stack. The menu closes when
  the translator scrolls the text under it, not for a scroll already running at the
  right-click. Tests: `src/features/rte/components/RepeatedWordContextMenu.test.tsx` › "leaves
  the browser menu alone off the flagged words and for a selection past the pair", "leaves the
  browser menu alone for a selection of only the space between the words", "Remove
  repeated word deletes the second word and its space in one undo step", "leaves the caret
  where the word was, so the next letter goes there" and "stays open through a scroll already
  running when it opened, and closes on a new one";
  `src/features/rte/lib/repeated-word-fixes.test.tsx` › "deletes nothing when letters were
  typed against the second word since the check", "leaves the caret at the start of the line
  when the word it removes started the line", "deletes nothing when the editor cannot put the
  caret where the word starts" and "takes back a delta that merges two lines, though the words
  read as planned".
- Some code works around bugs in Editorial 0.8.15. Keep it, and check it in a real browser when
  you upgrade `@eten-tech-foundation/platform-editor`: undo and redo shortcuts
  (`src/features/rte/lib/history-shortcuts.ts`), copy and paste
  (`src/features/rte/lib/editor-shortcuts.ts`, `src/features/rte/lib/editor-clipboard.ts`),
  heading level changes and removal, since a delta can't remove an empty paragraph
  (`src/features/rte/lib/format-heading.ts`), formatting a single verse
  inside a longer block (`src/features/rte/lib/scoped-block-format.ts`), the space a new
  paragraph would start with, which Editorial drops so a later merge glues two words together
  (`afterWordSpace` in `src/features/rte/lib/verse-numbers.ts`), and the invisible caret host
  Editorial keeps after a lone verse number, which getUsj leaves out but deltas count
  (`src/features/rte/hooks/useVerseNumberKeys.ts`). Tests:
  `src/features/rte/lib/history-shortcuts.test.tsx`,
  `src/features/rte/lib/clipboard-shortcuts.test.tsx`,
  `src/features/rte/lib/format-heading.test.tsx`,
  `src/features/rte/lib/scoped-block-format.test.ts` and
  `src/features/rte/hooks/useVerseNumberKeys.test.tsx`.
- USFM import creates one milestone in an existing project, from the Import tab of Add Milestone.
  [fluent-api](https://github.com/eten-tech-foundation/fluent-api) decides which book each file
  is and whether it can be imported, so the upload check and the import can't disagree. Only
  `.usfm` and `.sfm` files are taken: anything else is refused before it is read, so it never
  reaches the API. Each file is checked when it is added, in a request of its own, and refused on
  its own: not USFM, no book, a book already listed, a book the project holds in any milestone
  (removed ones too, since an import never merges) or a book its Source Bible lacks. A check that
  fails refuses only its own file. The web side is
  `src/features/projects/hooks/useUsfmMilestoneFiles.ts` (the list, one error per refused file,
  two adds of one book at once) and `src/features/projects/lib/usfm-import.ts` (file types, the
  check request and Bible order). Tests:
  `src/features/projects/components/UsfmMilestoneImportTab.test.tsx` › "refuses each bad file in
  its own box and keeps the good ones", "refuses anything but .usfm and .sfm files before reading
  or sending them", "checks each file in its own request, so a failed check refuses only that
  file" and "refuses the later of two files for one book added at the same time".
- Speech is synthesized only for a Bible whose `ttsLicenseStatus` is `allowed`. `forbidden`,
  `unknown` and a missing status all bar it, and `licenceBar` in
  `src/features/tts/resolver/licenceFence.ts` is the one place that reads the status. A barred
  Bible still plays its recording. Tests:
  `src/features/tts/hooks/useSourceTtsPlayback.licence.test.ts` › "never synthesizes a barred
  Bible, and says why instead of failing silently" and "refuses synthesis when no licence reached
  the page at all".

## Saving

The drafting page saves one verse at a time with `POST /translated-verses`
(`src/features/bible/hooks/useBibleTarget.ts`), through the queue in
`src/features/bible/hooks/useBibleTextDebounce.ts`.

- A verse saves 2 seconds after the last change. Changing verse, Next, Next Pericope and Submit
  save right away through `saveImmediately`, and Submit stops if a save fails. Leaving the page
  doesn't save: unmount clears the timers and there is no `beforeunload` handler. A new way out of
  the page has to save pending verses first. Changing verse saves the payload the queue already
  holds (`flushSave`), never one rebuilt from React state: joining two lines in the editor changes
  a verse and moves the cursor out of it in one update, before the edit has rendered, and the
  state from before it would overwrite the edit. Tests:
  `src/features/bible/hooks/usePericope.test.ts`
  › "flushes a verse edited earlier in the pericope, not only the active one";
  `src/features/bible/hooks/useDrafting.test.ts` › "flushes the stored markers when the active
  verse changes, not a wipe" and "flushes an edit made in the same update that moves the active
  verse".
- A failed save retries after 10 seconds with the latest text, and keeps retrying while the page
  is open. A 401, 403 or 404 sets `roleChangeWarning` instead: queued debounce and retry saves are
  cancelled (a save already in flight still completes), new ones are skipped and the header shows
  a banner. Tests:
  `src/features/bible/hooks/useBibleTextDebounce.test.ts` › "cancels pending saves and skips new
  saves when a 403 permission error occurs" and "retries a failed save with its markers intact".
- A save sends plain text and optional `markers`, never USJ. [fluent-api](https://github.com/eten-tech-foundation/fluent-api) replaces the stored
  markers with what the request carries and clears them when the field is missing, so every save
  path has to decide which markers to send. A textarea edit keeps the verse's headings and drops
  its paragraph offsets (`handleTextChange` in `src/features/bible/hooks/useDrafting.ts`). Tests:
  `src/features/bible/components/DraftingUI.test.tsx` › "maps markers into the upsert, omitting the
  field when the caller derived none"; `src/features/bible/hooks/useDrafting.test.ts` › "preserves
  standalone headings when editing verse text in the textarea".
- The page is read only on the `/view` route or for a project Observer
  (`src/features/bible/components/DraftingPage.tsx`). Chapter status doesn't lock the editor, so a
  new write has to check `readOnly`. Tests: `src/features/bible/hooks/useSyncGlobalAiSetting.test.ts`
  › "AI does not auto-enable on read-only /view/...".
- Saves carry no version, so when two people edit the same chapter the last save wins.
  `useChapterPresence` only warns the second editor, and only while the chapter is in a stage
  after peer check and before complete in the project's workflow, custom stages included
  (`isPostPeerStage` in `src/features/projects/hooks/useProjectWorkflow.ts`). If the workflow config is not
  yet loaded, unrecognised named statuses fall back to active under the domain rule that all custom
  stages are post-peer. Presence is off in read-only views (`/view` route, project Observer), so
  those users neither register as an editor nor see the warning. Tests:
  `src/features/bible/components/DraftingUI.test.tsx` › "chapter presence with dynamic workflow
  stages" › "activates presence for custom post-peer workflow stages", "does not activate presence
  for draft or complete stages", "does not activate presence when readOnly is true", "does not
  activate presence for unresolved numeric stage IDs before workflow loads".
- Status changes happen in [fluent-api](https://github.com/eten-tech-foundation/fluent-api). The page only calls `PATCH /chapter-assignments/:id/submit`.
  Tests: `src/features/bible/components/DraftingUI.test.tsx` › "triggers submit workflow when
  translation is complete and submit button is clicked".
- A pericope that crosses into the next or previous chapter shows the other chapter's verses read
  only. Only verses of the current chapter are saved. Tests:
  `src/features/bible/components/CrossChapterPericope.test.tsx` › "keeps neighboring draft text
  read-only and sends changes only for the current chapter".
- The drafting route reads the assignment from navigation state (`projectItem`), not from the URL.
  `src/features/bible/TranslationLoader.ts` falls back to the stored `currentProjectItem` and
  otherwise redirects home. Tests: `src/features/bible/TranslationLoader.test.ts` › "redirects to
  the dashboard when no project item can be resolved".
- The book metadata dialog (`src/features/projects/components/EditBookMetadataDialog.tsx`)
  saves each changed field on blur, sends an empty value as `null`, waits for the previous save of
  the same book, and saves what's pending when it closes or unmounts. Its inputs show only the
  stored `\toc1`, `\toc2` and `\toc3` values: the running header and book title (`\h`, `\mt`) are
  never shown or used to pre-fill one. Tests:
  `src/features/projects/components/EditBookMetadataDialog.test.tsx` › "waits for an in-flight
  save before sending the next one for the same field" and "expands several books at once and
  shows the TOC values as stored".
- Word pairs a translator ignores everywhere in the repeated word check are saved with a
  full-replace `PUT /self/settings`. `src/features/checks/hooks/useSuppressions.ts` applies the
  change right away, sends the writes one at a time and rolls back on failure. Pairs ignored for
  one occurrence go through the chapter's editor state, which has a single writer. Tests:
  `src/features/checks/hooks/useSuppressions.test.ts` › "CR-15 follow-up: serializes overlapping
  global writes so PUTs reach the server in UI-action order".

## Async updates

- `useDrafting` seeds its `verses` once per assignment, and a refetch must not overwrite them while
  the page is open. Saves invalidate `['verse-text', { projectUnitId }]` so the next load is fresh.
  Tests: `src/features/bible/hooks/usePericopeContext.test.tsx` › "refreshes invalidated
  translations before initializing an assignment after a save".
- Query keys are inline arrays, so an invalidation has to match the root and the id type.
  `chapterAssignments`, `projectDetails` and `milestones` use a string project id while
  `projectUsers` uses a number, and `chapter-assignments` is a different key from
  `chapterAssignments`. No test catches a mismatch.
- Fetchers don't send the active organization, and switching organization only invalidates
  `['projects']`, `['user-projects']`, `['userChapterAssignments']` and `['users']`
  (`src/features/header/components/OrgSwitcher.tsx`). A new query whose data depends on the
  organization needs the org id in its key. No test covers this.
- Assigning chapters updates `['chapterAssignments', projectId]` right away and rolls back on
  error (`src/hooks/useChapterAssignment.ts`). Removing a project member or making them an
  Observer rewrites the cached assignments the way [fluent-api](https://github.com/eten-tech-foundation/fluent-api) does: their drafter slot clears in
  not started and draft, their peer checker slot also in peer check
  (`src/features/projects/hooks/useProjectUsers.ts`). If the API rule changes, change this too.
  Tests: `src/features/projects/components/AssignProjectUser.test.tsx` › "renders extended warning
  banner copy when member has active assignments".
- The repeated word check reruns after every successful save, because a counter that goes up
  after each save is part of its query key. It doesn't poll. While the new check runs, the panel
  and the editor's underlines keep the result of the check that settled last, only when it
  succeeded and the check kept running since (a failed check, or every verse emptied, leaves
  nothing to keep). The key also holds a number for each visit to the page, so a visit never
  gets an earlier visit's cached results, and a number that moves on whenever the check stops
  (every verse emptied), so a stopped check shows no findings, even before the next save, and a
  check that settles after the stop is never shown. The request and response types in
  `src/features/checks/checks.types.ts` are snake_case to match the AI-tools wire contract
  (the response is [fluent-ai](https://github.com/eten-tech-foundation/fluent-ai)'s envelope
  as-is), so don't rename them. The request sends the milestone's `project_unit_id`, not a project id: fluent-api works
  out the project and fills in fluent-ai's `project_id`/`project_name`
  ([fluent-api#420](https://github.com/eten-tech-foundation/fluent-api/issues/420)). Tests:
  `src/features/checks/hooks/useRepeatedWordsCheck.test.ts` › "re-runs the check when saveCounter
  changes", "keeps the last findings while the check after an auto-save runs (#651)", "does not
  bring back findings from before a failed check while the next one runs", "shows no findings
  once every verse is emptied, before the next auto-save", "never shows a check that settles
  after every verse was emptied", "never serves the results of an earlier visit to a new visit
  of the chapter" and "sends the project unit id, never the project id (#420 regression)".
- AI suggestions run only when AI is on, the chapter is in Draft and the page isn't read only. The
  page queues work (`queue-next` or `queue-pericopes`), then polls every 5 seconds, once for a verse
  and up to 12 times for a pericope (`src/features/bible/hooks/useAiSuggestions.ts`). Tests:
  `src/features/bible/hooks/useAiSuggestions.test.tsx` › "ignores a queue response from the
  previous assignment".
- A suggestion fills only a verse that is empty and that the translator hasn't touched
  (`src/features/bible/lib/ai-autofill.ts`), and then saves like typed text. Tests:
  `src/features/bible/components/DraftingUI.test.tsx` › "preserves a title being typed while a
  suggestion is in flight" and "does not accept later human text after clearing an AI-filled
  verse".
- A request that gets no answer says why in words, never with the browser's own text ("Failed to
  fetch" in Chromium, "NetworkError when attempting to fetch resource." in Firefox).
  `fetchOrNetworkError` in `src/lib/api-utils.ts` turns that failure into a `NetworkError`, and
  `networkErrorKey` picks the message: `errorNoInternet` while the browser is offline
  (`navigator.onLine`), `errorServerUnreachable` otherwise. Export Milestone, the book metadata
  dialog and Manage Books use them (#542). React Query holds a request while the browser is
  offline, so the export, the metadata saves and Manage Books' moves and removals set
  `networkMode: 'always'`: they go out anyway and fail at once with that message. A failed save
  keeps the edit in its field, and a failed move or removal leaves the book where it was, with a
  toast that names the book and gives the message. The book lists of both dialogs keep the default:
  offline they show `errorNoInternet` instead of saying there are no books, and they load once the
  connection is back. Tests: `src/lib/api-utils.test.ts` › "blames the connection when the browser
  is offline (#542)"; `src/features/projects/components/ExportProjectDialog.test.tsx` › "says there
  is no internet when it fails offline, instead of waiting or the browser error";
  `src/features/projects/components/EditBookMetadataDialog.test.tsx` › "says there is no internet
  when a save fails offline, and keeps the edit (#542)" and "says there is no internet rather than
  no books when it opens offline, and lists them once back (#542)";
  `src/features/projects/components/ManageMilestoneBooksDialog.network.test.tsx` › "says there is
  no internet rather than no books when it opens offline, and lists them once back" and "says there
  is no internet when a move fails offline, instead of spinning until the connection is back".

## Feature flags

- Runtime flags come from fluent-api's [`GET /config/features`](https://github.com/eten-tech-foundation/fluent-api/blob/ce8cade6530329535b7ce4a1b248a66ac20b07d7/src/routes/config.route.ts) and fail closed: a flag reads as
  off while loading, on error, or when the API doesn't list it. A new flag goes in `FeatureName`
  and `failClosedFeatures` (`src/features/flags/flags.types.ts`), matching fluent-api's [`FLAGS`](https://github.com/eten-tech-foundation/fluent-api/blob/ce8cade6530329535b7ce4a1b248a66ac20b07d7/src/lib/features.ts#L78).
  Use `useFeatureFlag` or `FeatureGate`, and also put the flag in the query's `enabled`, because
  `FeatureGate` only hides rendering. Tests: `src/features/flags/useFeatureFlags.test.tsx` › "fails
  closed (all flags off) when the endpoint errors".
- The `/debug` page can force a flag on or off in this browser. Overrides live in localStorage,
  never reach the API and work in every environment, production included. Only `useFeatureFlags`
  reads them (`src/features/flags/flagOverrides.ts`), and they reach queries as well as rendering,
  so the API still has to enforce whatever a flag guards. Tests:
  `src/features/flags/useFeatureFlags.test.tsx` › "reaches side effects, not just render: a gated
  query actually fires (O3)".
- Audio controls read `useAudioEnabled` (`src/features/tts/settings/useAudioEnabled.ts`), which
  combines the `sourceAudio` flag with the Hide Audio setting. A new audio control uses it instead
  of reading the flag. Tests: `src/features/bible/components/DraftingUI.ttsFlag.test.tsx` › "keeps
  the controls hidden when the API publishes the flag off".
- Build-time flags (`VITE_RTE_PERICOPE`, `VITE_USFM_IMPORT`) are read through
  `config.features` in `src/lib/config.ts`. Vite inlines them, so each deploy is its own build
  (`.github/workflows/deploy.yml`). Tests pin them off in `vite.config.ts`, and a suite that needs
  one turns it on through `config.features`, not through the env.

## Retractable Assistant answers

`briefing_replace` and `turn_replace` atomically replace only the current assistant answer
with full `markdown` and its next sequence plus an optional clean-lineage receipt. An empty replacement retracts
provisional output. Earlier exchanges, the question and the composer draft remain unchanged.
Operation/attempt fencing and interruption preserve the exact visible snapshot. Typed
questions and suggested actions may both interrupt the initial briefing as soon as an authorized
snapshot with continuation metadata exists, including a signed partial prefix while it streams. Submission pins that snapshot and fences later
briefing replacements/completion; typed admission clears its draft, while suggested admission
preserves the composer draft. Briefings without continuation metadata cannot authorize either submission origin; private snapshots with metadata may continue privately.
Tests: `assistant.integrity.test.ts`, `assistant.turn.client.test.ts` and
`assistant.conversation.test.ts`.

The browser accepts answers up to the API's configurable emergency maximum of 32 MiB, with
an approximate 256 MiB retained-content safeguard (content bytes plus per-event estimates, excluding actor receipts and transport envelopes); there is no answer character cap. The API defaults to
8 MiB current answer and 64 MiB retained normalized stream, including discarded text. Frame
and duration limits remain independent. `response_safety_limit` preserves partial output and
shows localized incomplete-answer and deployment-administrator guidance, separate from input
or context-size errors.

Assistant append byte accounting scans only deltas, correcting split surrogate pairs; replacement
recomputes size once. Receipts are opaque in Web; API requires the current incremental digest and
clean-lineage markers. Legacy receipts cannot authorize shared publication. The shared emitted SSE-frame ceiling is 202,375,168 bytes:
6 × the 32 MiB answer maximum for worst-case JSON escaping, plus 1 MiB for bounded metadata,
receipts and the SSE envelope. It includes the terminating separator. The upstream BT frame
ceiling (up to 8 MiB) is independent. HTTP JSON remains capped at 1 MiB. Fragment parsing scans
only new chunks and assembles each complete frame once. Portable fixture `frame-v1.json` and
`assistant.frame.test.ts` pin the contract; `assistant.work.test.ts` measures linear scanning for
8 MiB briefing and follow-up streams without retaining all snapshots.

Assistant sharing follows authenticated clean history. Normal Web sends `dont_cache: true` for typed
input, retries and later buttons after typed/private ancestry. Private delivery and private cache hits
provide no further shareable proof. API trusts false for the current question only with valid clean
history; it deliberately does not parse output to prove a button click. Private history remains usable
without historical receipt/catalog reconstruction. Cache identity is the exact provider input, output
compatibility and epoch, independent of endpoint/artifact kind.

Successor warming is one step per foreground/navigation activation. Arriving at a warmed pericope may
warm its successor; background completion alone never recursively walks onward. Empty append deltas
are skipped; state-changing replacements (including empty retractions) remain ordered and retained.

## Focus

- The three dialogs of the milestone ⋮ menu (Edit Book Metadata, Manage Books, Export Milestone)
  put focus back on the ⋮ button when they close (`focusMenuButton` in
  `src/features/projects/components/MilestoneDetailWrapper.tsx`, #542). Radix gives focus back to a
  dialog's own `DialogTrigger`, and these dialogs open from code (a URL param or component state),
  so they have none: without `onCloseAutoFocus` focus falls to the page. The Access Link window does
  the same for the badge that opened it (`onClosed` in
  `src/features/projects/components/AssignProjectUsers.tsx`, #664). Other dialogs that open from
  code don't do it yet. Tests:
  `src/features/projects/components/MilestoneDetailWrapper.test.tsx` › "puts focus back on the ⋮
  button when Export Milestone, picked with the keyboard, closes with Escape" (the same for Edit
  Book Metadata and Manage Books) and "puts focus on the ⋮ button when the export dialog of a
  ?modal=export link closes". That file mocks Manage Books, so
  `src/features/projects/components/ManageMilestoneBooksDialog.test.tsx` › "hands its
  onCloseAutoFocus to the dialog, so the caller decides where focus goes on close" renders the real
  dialog. `src/features/projects/components/AssignProjectUsers.accessLink.test.tsx` › "gives the
  focus back to the badge after %s".
