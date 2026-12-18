# API-2: Deactivate a user; allow hard delete only for never-accepted invites

> GitHub: [fluent-api#543](https://github.com/eten-tech-foundation/fluent-api/issues/543)
> **Repo:** fluent-api. **Parent:** [Admin CRUD plan](https://github.com/eten-tech-foundation/fluent-web/blob/task/admin-crud-pages/docs/features/admin-crud/plan.md), ticket API-2.
> **Branch:** work on `task/admin-crud-pages` in fluent-api, or a branch cut from it. It holds the glossary terms this feature uses (`CONTEXT.md`: **Deactivated User**).
> **Blocks:** WEB-2 (deactivate and erase on `/admin/users`).

## Problem

`DELETE /users/{id}` hard-deletes any user (`users.repository.ts` `remove`), and rows that reference users cascade away with it. That destroys the work history of anyone who has accepted an invite. The decision is that "delete" means **deactivate**, and only a user who never accepted their invite (status `invited`) may be erased.

## Facts

- `user_status` is already `invited | verified | inactive`, and `authenticateUser` (`src/middlewares/role-auth.ts`) already returns 403 for `inactive` users.
- `removeOrgUser` (`src/domains/organizations/users/org-users.repository.ts`) already removes a user from one org: it clears their drafter and peer-checker slots on that org's chapter assignments and deletes their grants there.

## Scope

- Add a deactivate endpoint, e.g. `POST /users/{id}/deactivate`, for Admins only. In one transaction:
  - set `status = 'inactive'`
  - for every org the user belongs to, apply what `removeOrgUser` does
  - delete their remaining grants
  - end their sessions, so an open session stops working right away
- Refuse to deactivate yourself (400).
- Restrict `DELETE /users/{id}` to users whose status is `invited`. Any other status gets 409 with a message that points to deactivation. Check that the better-auth rows (`auth_user`, `auth_account`, sessions) for an invited user are removed as well, and don't leave orphans.

## Out of scope

- Reactivating a user (a follow-up).

## Acceptance

- [ ] Deactivating a verified user leaves the `users` row in place with status `inactive`, removes all their grants, clears them from chapter assignments, and makes their next request return 403.
- [ ] `DELETE /users/{id}` on a verified or inactive user returns 409 and changes nothing.
- [ ] `DELETE /users/{id}` on an invited user removes the user and their auth rows.
- [ ] Only an Admin can deactivate, and nobody can deactivate themselves.
- [ ] Tests cover each case above. `CONTEXT.md` and `docs/permissions.md` match the new behaviour.
