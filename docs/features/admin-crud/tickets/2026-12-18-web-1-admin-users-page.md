# WEB-1: `/admin/users` page — list, create and edit users

> GitHub: [fluent-web#692](https://github.com/eten-tech-foundation/fluent-web/issues/692)
> **Repo:** fluent-web. **Parent:** [Admin CRUD plan](https://github.com/eten-tech-foundation/fluent-web/blob/task/admin-crud-pages/docs/features/admin-crud/plan.md), ticket WEB-1.
> **Branch:** work on `task/admin-crud-pages` in fluent-web, or a branch cut from it, so `docs/features/admin-crud/` is available.
> **Blocks:** WEB-2, WEB-3.

## Problem

Admins manage users on `/users`, which was built for Org Managers. `UsersWrapper` handles Admins through an `activeOrgId == null` branch, and in that branch role changes and removals are turned off. Adding more Admin abilities there would make the page hard to follow. Admins get their own page instead, and the two pages share only display components.

## Scope

- Add the route `src/routes/_authenticated/admin/users/index.tsx`, guarded by `context.auth.canManageOrgs` the same way `/organizations` is. Give it its own wrapper and hooks under `src/features/admin-users/`.
- Add an "Users" item to the Admin main menu that links here.
- **List:** every user from `GET /users` (already unscoped for a global SuperAdmin). Columns: name, email, status, and **Orgs**, where each org name links to `/organizations/$orgId?tab=members`.
- **Create:** a dialog with name, email, **org (required)** and org role. It calls `POST /users/invite` with `orgId`, `roleName` and `projectId: null`. Treat 201 as a new account and 200 as an existing account added to the org, and word the toast to match.
- **Edit profile:** reuse `UserModal`'s profile fields and call `PATCH /users/{id}`. There's no role editing here, since org roles are changed on the org page.
- **Shared components:** split the users table (`ListUsers`) and the `UserModal` profile fields so that actions and columns come in as props. Neither may read `userdetail` or check roles. `/users` keeps working on the same components.

## Out of scope

- Deactivate and erase (WEB-2), and changes to `/users` (WEB-3).

## Acceptance

- [ ] A global SuperAdmin sees every user on `/admin/users`. An Org Manager trying to open it is redirected.
- [ ] Create requires an org. A new email produces an invited user; an existing email adds that user to the org.
- [ ] Editing a profile updates name and email.
- [ ] Route-guard, wrapper and shared-component tests are in place, and `/users` tests still pass.
- [ ] `docs/domain-rules.md` and `docs/code-map.md` describe the new route.
