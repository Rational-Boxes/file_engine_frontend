---
id: admin-users
title: Managing users & access
category: Administration
keywords: [admin, administrator, tenant administration, users, invite, invitation, roles, groups, members, remove, administrators, erasure_admins, extraction_editors, share_external, two-factor, 2fa, policy, remember device, remembered devices, webdav, session, password, reset]
order: 1
related: [account-security, acl-basics, share-links, versions, prompt-sets, webdav]
---

This page is for the people who run a workspace: inviting colleagues, deciding
what they can do, and setting the workspace's sign-in rules. Everything here
happens on the **Tenant administration** page.

## Who can open it

**Tenant administration** appears in the top bar only for members of the
workspace's **administrators** role. Anyone else who follows a link to it is sent
back, and the server refuses their requests anyway.

The page has four tabs: **Users**, **Roles**, **Two-factor** and **WebDAV**.

## Roles are how access works

In FileEngine, being a member of a workspace *means* holding at least one of its
roles. There is no separate "member" switch: someone with a role here is in;
someone with none is out.

Roles do two jobs:

- **Grouping people for permissions.** A role you create (say, *engineering*)
  can be named in a file or folder's permissions — see
  [how permissions work](#acl-basics).
- **Turning features on.** A few roles have a special meaning:

| Role | What it gives its members |
|---|---|
| **administrators** | This page, every admin page, and full access to the workspace's files. It cannot be deleted. |
| **erasure_admins** | The only people who can destroy data: permanently erase a file or purge old versions (see [versions](#versions)). Being an administrator does **not** include this — you grant it by adding people, yourself included, to this role. |
| **extraction_editors** | Can build and change [prompt sets](#prompt-sets) without being an administrator. |
| **share_external** | Can send [share links to people outside the organisation](#share-links). Administrators can do this without being in the role. |

If your workspace has these roles, they are listed on the **Roles** tab.

## Inviting someone

On the **Users** tab, choose **Invite a user** and fill in:

- **Email address**
- **Display name**
- **Roles in this workspace** — tick at least one. If the workspace has no roles
  yet, create one on the **Roles** tab first.

Then choose **Send invitation**.

What happens next depends on whether that address already has a FileEngine
account — and on purpose, **the page never tells you which**. Whether someone
has an account elsewhere is their business, so you see the same result either
way:

- **New to FileEngine:** an account is created with no password, and they're
  emailed a **Set your password** link. It expires after a few days (72 hours
  unless your deployment has changed it). They open it, choose a password that
  meets the rules shown on screen, choose **Set password**, and can then sign in.
  If the password is rejected, the link still works — they can try again.
- **Already has an account:** they keep their existing password and are emailed
  a notice that they've been given access, with the roles you chose.

Either way, they appear on the roster straight away.

If an invitation expired or went astray, open the person and choose **Re-send
invite email**. That sends a fresh **Set your password** link.

It works only for someone in this workspace who has **not set a password
yet**. If they already have one, nothing is sent and the page says so: ask them
to use **Forgot password?** on the sign-in page, which emails the reset link to
them directly. Re-sends are also limited: if you try again too soon after the
last one, the page asks you to wait and try later.

## The roster

The **Users** tab lists everyone who has access to the workspace, with their
roles. Type in **Filter by name, email or role** to narrow it, and choose a name
or **Manage** to open that person.

A **deleted account** tag means a role still lists someone whose account no
longer exists. Only an administrator can clear it: open the **Roles** tab, pick
each role that entry holds, and **Remove** it.

## Changing someone's roles

Open the person. Under **Group membership**, tick the roles they should hold and
choose **Save membership** (or **Reset** to undo your ticks). A member must keep at
least one role — to take away all access, remove them instead.

The profile also shows **Other workspaces**: a *count* of other workspaces the
same account belongs to. You're never told which ones.

You can also work role-first on the **Roles** tab: create a role, choose it to see
its members, and **Add** or **Remove** people. To bring in someone new, use
**Invite a user** rather than typing their address here.

Deleting a role takes it away from everyone who holds it. Anyone for whom it was
their only role loses access to the workspace.

## Removing someone

Open the person and choose **Remove from workspace**, then confirm. This:

- takes away **every role** they hold here, so they lose all access to this
  workspace, and
- revokes their **WebDAV/MCP keys** for this workspace.

It does **not** delete their account, touch any other workspace they belong to,
or change their two-factor setup. It does forget any browsers they had
[remembered](#account-security) for two-factor in this workspace. Files they created stay where they are. You can
add them back later by inviting them again.

Prefer this over unticking roles one by one on the **Roles** tab: only **Remove
from workspace** also revokes their keys.

## Two-factor policy

The **Two-factor** tab sets the workspace's rules for
[two-factor authentication](#account-security):

- **Allowed methods** — which second steps members may use: **Authenticator app
  (TOTP)** and/or **Email one-time code**. You can only choose from what your
  deployment offers.
- **Require two-factor for all members** — members who haven't set it up are
  prompted to set up an authenticator on their next sign-in. If it shows
  *enforced deployment-wide*, it's already required and you can't turn it off.

- **Allow members to remember a device**: members may tick **Remember this
  device** when they enter their code. That browser then skips the second factor
  in this workspace for **Days before asking again** (14 unless you change it; your
  deployment sets the most you can choose, normally 30). The password is always
  asked. Anyone with a member's password *and* their remembered browser can sign
  in during that period, so choose a period that suits how your people work. It's
  off until you turn it on.

  Turning it **off** forgets every remembered device in this workspace at once.
  Shortening the period applies to devices already remembered.

Requiring it needs at least one allowed method. Choose **Save policy** to apply.

A person's profile shows how many **Remembered devices** they have in this
workspace, with **Forget all** to make every one of those browsers ask for the
second factor again. Use it if someone loses a laptop.

Two-factor belongs to the person's account, not to the workspace, so someone who
set it up for another workspace is already covered here.

## WebDAV session length

The **WebDAV** tab sets how long a WebDAV connection stays authorized after
someone signs in to the web app. Shorter means sign-in is re-checked sooner;
longer means fewer interruptions. This applies only where your deployment has
the WebDAV session check turned on.

Leave **Use the deployment default** ticked to follow your deployment's setting,
or untick it and enter a **Session lifetime (minutes)** within the range shown.
Choose **Save**; the page confirms the value now in effect.

## Passwords

You never see or set anyone's password. People choose their own — from their
invitation link, or later with **Forgot password?** on the sign-in page, which
emails them a reset link (valid for about two hours by default). See
[signing in & account security](#account-security).

## What this page can't do

- **Delete an account.** Accounts can span several workspaces, so deleting one is
  a job for whoever runs your FileEngine deployment.
- **Remove yourself**, or take away your own administrator role — ask another
  administrator.
- **Remove the last administrator.** A workspace always keeps at least one.
- **Turn off someone else's two-factor**, or read their recovery codes.
- **Manage FileEngine's background services.** They have their own accounts and
  a role for them; neither is shown here, so you don't have to look after them.
  You may still see that role listed, locked, in a file's permissions.
