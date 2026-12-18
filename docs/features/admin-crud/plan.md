# Admin CRUD — users, orgs and membership

Decided in a grilling session on 2026-12-18. Work for fluent-web happens on the
`task/admin-crud-pages` branch, or a branch cut from it. Work for fluent-api happens
on `task/admin-crud-pages` in fluent-api, which also holds the glossary terms below.

## Goal

An **Admin** must be able to:

- create, read, update and delete users and orgs
- add users to an org and remove them from it
- set a user's org role
- add a user to a project or remove them from it, and set their project role

This plan covers which of these need UI, and the API changes the UI depends on.

## Terms (fluent-api `CONTEXT.md`)

- **Admin**: any role whose grant is global, not tied to one org. SuperAdmin is the
  only one today. An Org Manager is not an Admin.
- **Org Membership**: the org-scoped Org Member anchor grant. Everyone who takes part
  in an org in any capacity holds one. Removing it takes the user off all of that
  org's projects and chapter assignments (`removeOrgUser` already does this).
- **Org Role**: Org Member or Org Manager. A **Project Role** is one of Project
  Manager, Project Translator or Project Observer, and a user holds at most one per
  project.
- **Deactivated User**: can't sign in and holds no grants, but their record and
  history are kept. Only a user who never accepted their invite may be erased.

## Decisions

1. **Separate `/admin/users` page.** It has its own route guard (`canManageOrgs`),
   wrapper and hooks. `/users` goes back to being for Org Managers only. The two pages
   share only display components (the users table and the profile fields from
   `UserModal`), which get their actions as props and never check the viewer's role.
   - **Why:** the `activeOrgId == null` branch in `UsersWrapper` already mixes two
     audiences, and adding more Admin abilities would multiply those branches. The
     API is still the security boundary (`GET /users` limits results by the caller's
     grants, and every write is checked on the server).
2. **Org membership is managed on the org page's Members tab.** Admins can add a
   member (an existing user, or an invite by email, with either org role), change the
   org role, and remove the member.
3. **Adding an existing user to an org needs no new API.** `POST /users/invite`
   already handles an existing account: it writes the Org Member anchor and the
   requested role (both idempotent via `onConflictDoNothing`), sends a login-link
   email, and returns 200. A new account returns 201.
   - The UI must leave current members out of the picker. Otherwise re-adding one
     sends a pointless email, and inviting a Manager as "Org Member" doesn't demote
     them.
4. **Removing a member warns about the cascade.** A second warning shows when it's
   the user's last org. The user isn't deactivated automatically, because a single-user
   workflow (working in your own org) isn't specified yet and admins would never hear
   about the problems that causes.
5. **Every non-Admin user created from `/admin/users` must be given an org.**
6. **"Delete user" means deactivate.** A hard delete is allowed only for a user whose
   status is `invited` (never accepted). Today `DELETE /users/:id` hard-deletes anyone.
7. **Editing an org is a dialog on the org page.** Orgs have only a `name` today, so
   this is a rename.
8. **Project membership needs no new UI.** Admins already get to Project Detail →
   Manage Users from Org → Projects tab (#566).
9. **Org delete becomes archive, and it's deprioritized.** It isn't ticketed here.
10. **Granting or revoking Admin roles stays out of the UI.**

## Which abilities need UI

- **Users (create, read, update, delete):** new `/admin/users` page (WEB-1, WEB-2)
- **Orgs, create and read:** already exist (`/organizations`, `/organizations/$orgId`)
- **Org update:** Edit dialog on the org page (WEB-6, blocked by API-1)
- **Org delete:** deferred (archive)
- **Add a user to an org:** Members tab (WEB-4), using `/users/invite`
- **Remove a user from an org, set their org role:** Members tab (WEB-5)
- **Project membership and role:** already exist (Project Detail → Manage Users)

## Tickets

- API-1 ([fluent-api#542](https://github.com/eten-tech-foundation/fluent-api/issues/542)): `PATCH /organizations/{orgId}` to rename an org
- API-2 ([fluent-api#543](https://github.com/eten-tech-foundation/fluent-api/issues/543)): deactivate a user, and limit hard delete to never-accepted invites
- WEB-1 ([#692](https://github.com/eten-tech-foundation/fluent-web/issues/692)): `/admin/users` page with list, create and edit profile, plus the shared
  display components
- WEB-2 ([#693](https://github.com/eten-tech-foundation/fluent-web/issues/693)): deactivate and erase on `/admin/users` (blocked by API-2)
- WEB-3 ([#694](https://github.com/eten-tech-foundation/fluent-web/issues/694)): make `/users` Org-Manager-only (blocked by WEB-1)
- WEB-4 ([#695](https://github.com/eten-tech-foundation/fluent-web/issues/695)): Members tab, add a member (existing user or invite, either role)
- WEB-5 ([#696](https://github.com/eten-tech-foundation/fluent-web/issues/696)): Members tab, change org role and remove, with warnings
- WEB-6 ([#697](https://github.com/eten-tech-foundation/fluent-web/issues/697)): Edit Organization dialog (blocked by API-1)

The ticket files are in `tickets/`. Each one links its GitHub issue.

## Follow-ups (not ticketed)

- Archive an org
- Reactivate a deactivated user
- Admin user-detail page listing every org and project a user is in, with roles
- Granting Admin roles in the UI
- Single-user / own-org workflow (it would decide what happens to users with no org)
- Update `docs/domain-rules.md` (the Users page and route guard rules) in the PRs
  that change the code
