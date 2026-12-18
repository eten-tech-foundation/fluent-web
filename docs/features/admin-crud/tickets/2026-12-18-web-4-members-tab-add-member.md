# WEB-4: Org Members tab — add a member (existing user or invite)

> GitHub: [fluent-web#695](https://github.com/eten-tech-foundation/fluent-web/issues/695)
> **Repo:** fluent-web. **Parent:** [Admin CRUD plan](https://github.com/eten-tech-foundation/fluent-web/blob/task/admin-crud-pages/docs/features/admin-crud/plan.md), ticket WEB-4.
> **Branch:** work on `task/admin-crud-pages` in fluent-web, or a branch cut from it, so `docs/features/admin-crud/` is available.
> **Blocked by:** none. No API change is needed.

## Problem

The Members tab on `/organizations/$orgId` only offers "Invite Org Manager" (`InviteOrgManagerModal`). Admins need to add anyone to an org, whether they're an existing Fluent user or a new one, as either Org Member or Org Manager.

## Facts

`POST /users/invite` already covers both cases:

- For an existing email, it writes the Org Member anchor and the requested role (both idempotent), sends a login-link email, and returns **200**.
- For a new email, it creates the account, sends a magic link, and returns **201**.
- Send `projectId: null`. Org Member with a `projectId` is a 403.

## Scope

- Replace "Invite Org Manager" with **Add Member**. The dialog offers:
  - search existing users (from `GET /users`), or enter a new email and name
  - an org role picker: Org Member (default) or Org Manager
- **Leave current members out of the search.** Re-adding one would send a pointless email, and adding a Manager as Org Member wouldn't demote them. Role changes belong to WEB-5.
- Word the toast from the status: 201 means invited, 200 means added. Refresh the members list.
- Keep the dialog in the URL (`?modal=add`), as today.

## Acceptance

- [ ] An existing non-member can be added with either role and shows up with that role.
- [ ] A new email creates an invited member.
- [ ] Current members never appear in the search.
- [ ] Tests cover both paths, the filter, and the role picker. Update or remove the `InviteOrgManagerModal` tests.
