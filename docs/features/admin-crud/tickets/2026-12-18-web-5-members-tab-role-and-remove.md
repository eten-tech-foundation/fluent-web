# WEB-5: Org Members tab — change org role and remove a member

> GitHub: [fluent-web#696](https://github.com/eten-tech-foundation/fluent-web/issues/696)
> **Repo:** fluent-web. **Parent:** [Admin CRUD plan](https://github.com/eten-tech-foundation/fluent-web/blob/task/admin-crud-pages/docs/features/admin-crud/plan.md), ticket WEB-5.
> **Branch:** work on `task/admin-crud-pages` in fluent-web, or a branch cut from it, so `docs/features/admin-crud/` is available.
> **Blocked by:** none. The endpoints already exist.

## Problem

The Members tab on `/organizations/$orgId` is read-only. Admins can't change a member's org role or remove them, and `/users` won't let them either, because a global Admin has no active org.

## Facts

- `PATCH /organizations/{orgId}/users/{userId}` with `{ roleName: "Org Manager" | "Org Member" }` promotes or demotes.
- `DELETE /organizations/{orgId}/users/{userId}` removes the member. It deletes all their grants in that org and clears them from the org's chapter assignments. Grants in other orgs are unaffected.

## Scope

- Give each member row an action menu with **Change role** and **Remove**. Reuse `useUpdateOrgUserRole` and `useRemoveOrgUser` with the page's `orgId`, not the active org.
- **Remove** confirmation (adapt `RemoveOrgUserDialog`):
  - always warn that the user is removed from every project in this org and unassigned from its chapters
  - if this is the user's **last** org (judge from their grants), add a second warning that they'll belong to no org. **Don't** deactivate them.
- Admins can't change or remove themselves (no Admin should hold an org grant, but guard against it anyway).

## Acceptance

- [ ] An Admin can promote and demote members, and the role column updates.
- [ ] Removing a member shows the cascade warning, plus the last-org warning when it applies, and afterwards the member is gone from the list.
- [ ] Tests cover both warnings and that the calls use the page's `orgId`.
- [ ] `docs/domain-rules.md` describes the Members tab actions.
