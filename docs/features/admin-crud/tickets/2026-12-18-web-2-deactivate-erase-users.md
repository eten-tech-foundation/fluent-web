# WEB-2: Deactivate and erase users on `/admin/users`

> GitHub: [fluent-web#693](https://github.com/eten-tech-foundation/fluent-web/issues/693)
> **Repo:** fluent-web. **Parent:** [Admin CRUD plan](https://github.com/eten-tech-foundation/fluent-web/blob/task/admin-crud-pages/docs/features/admin-crud/plan.md), ticket WEB-2.
> **Branch:** work on `task/admin-crud-pages` in fluent-web, or a branch cut from it, so `docs/features/admin-crud/` is available.
> **Blocked by:** WEB-1, and fluent-api API-2 (the deactivate endpoint, plus hard delete limited to invited users).

## Problem

Admins need a way to "delete" users. Users who accepted an invite are **deactivated**: their record and history stay, they can't sign in, and they lose all grants. Only users who never accepted (status `invited`) can be **erased**.

## Scope

- Give each row an action menu:
  - **Deactivate**, for status `verified`
  - **Erase**, for status `invited` only
  - neither for `inactive` users or for yourself
- Deactivate opens a confirmation dialog listing the user's orgs. It warns that they'll be removed from every org and project and unassigned from their chapters. Then it calls the API-2 deactivate endpoint.
- Erase opens a confirmation dialog and calls `DELETE /users/{id}`. If the API answers 409, show its message.
- Show the user's status in the table, and refresh the list after either action.

## Acceptance

- [ ] Each action appears only for the statuses above, and never on your own row.
- [ ] After deactivation the user shows as inactive and has no orgs.
- [ ] Erasing an invited user removes the row.
- [ ] Tests cover which actions are visible, both dialogs, and the 409 path.
