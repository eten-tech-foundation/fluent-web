# WEB-3: Make `/users` Org-Manager-only

> GitHub: [fluent-web#694](https://github.com/eten-tech-foundation/fluent-web/issues/694)
> **Repo:** fluent-web. **Parent:** [Admin CRUD plan](https://github.com/eten-tech-foundation/fluent-web/blob/task/admin-crud-pages/docs/features/admin-crud/plan.md), ticket WEB-3.
> **Branch:** work on `task/admin-crud-pages` in fluent-web, or a branch cut from it, so `docs/features/admin-crud/` is available.
> **Blocked by:** WEB-1, so Admins have `/admin/users` before this lands.

## Problem

`UsersWrapper` (`src/features/users/components/UsersWrapper.tsx`) serves two audiences. When `activeOrgId == null` (a global SuperAdmin), it shows every user with role changes and removals turned off. Now that Admins have `/admin/users`, that branch only adds complexity.

## Scope

- Remove the `activeOrgId == null` handling from `UsersWrapper`. The page always works on the active org.
- Send global Admins from `/users` to `/admin/users` (route guard), and make sure the menu shows them only the Admin item.
- Leave the Org Manager behaviour unchanged.

## Acceptance

- [ ] A global SuperAdmin opening `/users` lands on `/admin/users`.
- [ ] Every existing Org Manager `/users` test passes unchanged, and the Admin-branch tests are removed or moved.
- [ ] `docs/domain-rules.md` ("The Users page only manages org-level roles" and the route guard rules) is updated.
