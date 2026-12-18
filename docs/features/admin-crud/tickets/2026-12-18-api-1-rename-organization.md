# API-1: Rename an organization (`PATCH /organizations/{orgId}`)

> GitHub: [fluent-api#542](https://github.com/eten-tech-foundation/fluent-api/issues/542)
> **Repo:** fluent-api. **Parent:** [Admin CRUD plan](https://github.com/eten-tech-foundation/fluent-web/blob/task/admin-crud-pages/docs/features/admin-crud/plan.md), ticket API-1.
> **Branch:** work on `task/admin-crud-pages` in fluent-api, or a branch cut from it. It holds the glossary terms this feature uses (`CONTEXT.md`: Admin, Org Membership, Org Role, Deactivated User).
> **Blocks:** WEB-6 (Edit Organization dialog).

## Problem

An Admin can create and view orgs but can't change one. `organizations` has a single editable field, `name` (unique, up to 100 characters), and there's no update endpoint.

## Scope

- Add `PATCH /organizations/{orgId}` with body `{ name }`, in `src/domains/organizations/organizations.route.ts`, following the existing create route.
- Only Admins may call it. Add an `ORG_UPDATE` permission granted to SuperAdmin only, mirroring `ORG_CREATE`, and seed it in `src/db/seeds/rbac.ts`.
- Responses: 200 with the updated org; 404 for an unknown org; 409 for a duplicate name; 422 for a validation error.
- Trim the name. A name that's blank after trimming is a 422.

## Out of scope

- Archiving or deleting orgs (deprioritized).

## Acceptance

- [ ] A SuperAdmin can rename an org, and `GET /organizations/{orgId}` returns the new name.
- [ ] An Org Manager of that org gets 403.
- [ ] A duplicate name returns 409 and changes nothing.
- [ ] Route tests cover 200, 403, 404, 409 and 422. `docs/permissions.md` lists `ORG_UPDATE`.
