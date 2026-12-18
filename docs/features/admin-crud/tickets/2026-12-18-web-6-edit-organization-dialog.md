# WEB-6: Edit Organization dialog (rename)

> GitHub: [fluent-web#697](https://github.com/eten-tech-foundation/fluent-web/issues/697)
> **Repo:** fluent-web. **Parent:** [Admin CRUD plan](https://github.com/eten-tech-foundation/fluent-web/blob/task/admin-crud-pages/docs/features/admin-crud/plan.md), ticket WEB-6.
> **Branch:** work on `task/admin-crud-pages` in fluent-web, or a branch cut from it, so `docs/features/admin-crud/` is available.
> **Blocked by:** fluent-api API-1 (`PATCH /organizations/{orgId}`).

## Problem

Admins can't change an org once it's created. An org's only editable field is its name.

## Scope

- Add an **Edit** action to the `/organizations/$orgId` header that opens a dialog (`?modal=edit`) with the name prefilled. Mirror `CreateOrganizationModal`.
- Call `PATCH /organizations/{orgId}`. Show a 409 as an inline "name already in use" error. On success, refresh both the org detail and the org list.
- Visible to Admins only (the page is already guarded by `canManageOrgs`).

## Acceptance

- [ ] Renaming updates the page header and `/organizations`.
- [ ] A duplicate name shows an inline error and changes nothing.
- [ ] Tests cover success, the 409 path, and a blank-name validation error.
