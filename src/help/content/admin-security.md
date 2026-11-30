---
id: admin-security
title: Security & audit
category: Administration
keywords: [security, audit, audit log, history, who did what, events, live activity, incidents, rules, alert, brute force, login failure, denied, export, ndjson, chain, retention, archive, compliance]
order: 2
related: [admin-shares, share-links, account-security]
---

The **Security** page is your tenant's record of who did what, and the rules that
watch that record for trouble. Choose **Security** in the top menu. It is shown
only to administrators, and only when your deployment runs the audit service.

You see your own tenant only. The page has three tabs: **Audit**, **Security**
and **Events**.

## What gets recorded

Each entry is one action, put in one of six categories:

- **access** — reading files and folders.
- **mutate** — changing them: writing, moving, deleting.
- **permission** — granting and removing access, including revoking
  [share links](#share-links).
- **user** — managing people and roles: creating and inviting users, removing
  them from the tenant, profile changes, and role changes.
- **auth** — signing in, including failed attempts.
- **admin** — administrative actions, including use of this page.

Each entry also records an **outcome**: *ok*, *denied* (refused for lack of
permission) or *error*.

Grants, removals of access and permanent deletions are recorded in the same step
as the change itself, so they cannot happen without an entry.

**Looking at the log is recorded too.** Each search, export and rule change
appears as an *admin* entry under your name. Watching the **Events** tab is
recorded as well, but as one entry rather than one per refresh (see **Events**
below).

File and folder **names** are deliberately not kept in the log, only their
identifiers. That way a name never outlives the file it belonged to. The page
looks the names up as you view it, using your own permissions, and shows each
one in **target** with its identifier underneath. An item you cannot open, or
that has since been erased, shows **(no longer available)**.

## Audit

The **Audit log** lists entries newest first, 50 to a page. Use **← prev** and
**next →** to move between pages.

### Searching

Fill in any of the boxes, then choose **Search** (or press Enter):

- **actor** — the user name of whoever acted.
- **any category** / **any outcome** — pick one from the list.
- **action** — the action's name, such as `login_failure` or `share_link_revoke`.
- **target uid** — the identifier of the file, folder, role or person acted on.
- **from address** — the network address the request came from, such as
  `203.0.113.9`.
- **from** / **to** — a time range, in your own time zone. **to** includes the
  whole minute you pick: a range ending at 10:30 includes entries up to
  10:30:59.

The text boxes must match exactly. Part of a name, or a different spelling,
finds nothing. When unsure of the exact form, open an entry that has it and copy
it from there.

**Denied only** shows only refused actions, which is usually the quickest way to
spot someone trying things they should not. Choose it again to turn it off.
**Reset** clears every filter.

### Reading an entry

The columns are **time**, **category**, **action**, **outcome**, **actor**,
**target** and **from** (the address or connection it came in through). Denied
and failed entries are tinted red.

Click a row to see more: the person's roles at that moment, the interface they
came in through (such as `rest` for the web app, or `webdav`), and any details specific to the action.

### Exporting

**Export NDJSON** downloads every entry that matches your current filters, not
just the page on screen. The file has one entry per line, for compliance
requests or other tools.

### Chain verified

Each entry is linked to the one before it, so altering or removing an entry
breaks the chain. The badge beside the heading checks this when you open the
tab:

- **✓ chain verified** — the record is intact.
- **✕ chain broken at seq …** — something changed the record outside the
  system, at that point. Report it to whoever runs your deployment.

Choose **re-verify** to check again.

## Security

### Incidents

An incident is raised when a rule (below) fires. Each shows the **rule**, its
**severity**, the **actor** involved, the **count** of matching actions, the
**action** taken, and its **status**.

- Click the actor (or address) to jump to the **Audit** tab, already filtered to
  the activity behind the incident: by the person, or by the address for a rule
  that counts per address, over the rule's time window up to when it fired.
- Choose **ack** once you have looked into an open incident. It then shows as
  *acknowledged*.

Incidents are not emailed to you. Check this tab regularly.

### Rules

A rule counts matching actions and fires when there are too many in a short
time. For example: five failed sign-ins for one person within five minutes.

A set of built-in rules is always present. They watch for:

- repeated sign-in failures for one person, or from one address;
- several failures followed by a success (a likely correct guess);
- a burst of reads (possible bulk copying);
- a burst of deletions;
- a share link locked after repeated wrong codes;
- many share-link refusals from one address (someone hunting for links).

Each rule's line shows its severity, its response, and an **on** box. Untick
**on** to switch a rule off. A rule that is off stays in the list, greyed and
marked **(off)**, and does nothing until you tick **on** again.

### Making or changing a rule

Choose **New rule**, or **Edit** on an existing one. The form asks for:

- **id** and **description** — a short name, and what the rule is for.
- **category**, **action**, **outcome** — which entries count, as on the Audit
  tab. Leave **action** empty, or **outcome** on *any*, to count every action or
  outcome in the category.
- **group by** — what to count per: each **actor**, each **source_addr** (each
  address), or the whole **tenant**.
- **window (s)** and **threshold** — how many matches, within how many seconds,
  set it off. Both must be whole numbers of at least 1; the form will not save
  or validate a rule with either left empty.
- **then action** — optional. It turns the rule into a sequence: the rule fires
  only when this action follows the threshold being reached. The built-in
  "failures then a success" rule works this way. Leave it empty for an ordinary
  counting rule.
- **severity** — *info*, *warn*, *serious* or *critical*.
- **response** — what happens when it fires (see below).
- **dry-run** — record what *would* happen without doing it.

**Raw DSL** shows the same rule as text, for settings the form does not offer.

A rule saved from the form with a field left on *any* used to be stored in a way
that never matched, so it never fired. Such rules are now repaired and work as
written, which means they may start raising incidents they would always have
raised.

Once a rule fires, it stays quiet for that same person or address for a few
minutes (five by default), so one attack produces one incident rather than
hundreds.

**Always choose Validate against history before saving.** It replays the most
recent entries (up to 5,000), in time order, through the rule and tells you how
often it *would have fired*. A sequence rule is replayed with both of its
steps, so "failures then a success" is counted properly. A count of 0 on
activity you know happened means the rule will not catch it. A very large count
means it will bury you in incidents. It checks exactly the rule you are about to
save.

**Delete** removes a rule you added. A built-in rule you have changed shows
**Reset to built-in** instead, which throws your changes away and puts the
original back. A built-in rule you never changed has neither button; switch it
off instead.

### Responses

- **flag** — records an incident.
- **alert** — records an incident marked as an alert.
- **auto_disable** — removes the person from this workspace. It is offered only
  on deployments that enforce it. When it fires it:
  - takes away **every role** they hold here, as **Remove from workspace** does
    ([managing users & access](#admin-users));
  - ends their **sessions everywhere** within seconds — every signed-in browser,
    app and refresh token for this workspace stops working;
  - revokes their **WebDAV, MCP and API keys** for this workspace.

  It does not delete their account or touch any other workspace they belong to.

  A rule can only use auto_disable when **group by** is *actor* (so the person
  removed is the one the rule counted). It cannot be used on failed sign-ins
  (category *auth* with outcome *denied* or *any*): the person counted there is
  the one being attacked, and removing them would hand an attacker a way to lock
  anyone out. Try the rule with **dry-run** first.

  The incident's **action** says what happened:
  - *Removed from workspace* — done. The **roles removed** are listed under it.
  - *Not removed (refused: …)* — the system refused: *last_administrator* (they
    are the workspace's only administrator) or *service_principal* (a service
    account, which is never removed this way).
  - *Not removed (the removal failed)* — the request did not complete. Remove
    them by hand if the incident calls for it.
  - *Not removed (auto_disable is not enforced on this deployment)* — nothing
    was changed. An auto_disable rule shows **not enforced** in the list.
  - *Would remove (dry run)* — what would have happened; nothing was changed.

  **To undo it:** re-invite the person (**Invite a user**), then re-grant the
  roles listed as *roles removed* on the incident. They sign in again and make
  new WebDAV, MCP or API keys; the old ones stay revoked.

The built-in rules only flag or alert.

## Events

**Live activity** shows the latest 30 entries for your whole tenant, refreshed
every five seconds. It is useful while you are watching something happen, such
as a sign-in problem a colleague is reporting. Choose **Pause** to hold the list
still, and **Resume** to carry on.

This page reads the log every five seconds. Those reads are recorded, but not
one by one: the first is recorded as usual, and the refreshes in the following
ten minutes are combined into a single *audit_read* entry that says how many
there were. Entries for reading the log are left out of this feed, so it shows
other activity rather than its own; they still appear on the **Audit** tab.
Searches and exports are always recorded individually.

## How far back you can look

The database keeps at least the **two most recent complete calendar months**,
plus the current month so far. On the first of each month, anything older is
moved into an encrypted monthly archive and removed from the database.

So:

- This page, its search and **Export NDJSON** only reach roughly the last two
  to three months.
- Older history is **not lost**. It sits in the archive, which the page cannot
  search. If you need it, for example for an investigation or a legal request,
  ask whoever runs your deployment to retrieve it for the dates you need.
- **Validate against history** can only replay entries still in the database.
- If you know you will need a period's history, export it while it is still
  here.
