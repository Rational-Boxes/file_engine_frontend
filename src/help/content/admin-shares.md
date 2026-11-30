---
id: admin-shares
title: Overseeing external sharing
category: Administration
keywords: [shared outside, share links, external, oversight, revoke, revoke all, departed, leaver, contractor, domain, recipient, creator, drop box, video link, live, expired, locked, used up]
order: 3
related: [share-links, media-links, admin-security]
---

Members send files to people outside your organisation with
[share links](#share-links) and [video links](#media-links). **Shared outside**
is where you, as an administrator, see every one of those links in your tenant
and close the ones that should not be open.

It is meant as a working list, not a report: by default it shows only links
that can still be used, with the riskiest first.

## Opening it

Choose **Shared outside** in the top menu. It is shown only to administrators,
and only when your deployment runs the sharing service. If sharing is not
installed, the page says so rather than showing an empty list.

## Filtering the list

- **Creator** — the member who made the link. This matches the whole user name
  (capitals do not matter), not part of it. Clicking a name in the **Creator**
  column fills this in for you.
- **Recipient or domain** — any part of an outside address, so
  `@contractor.example` finds every link sent to anyone at that company. Only
  addresses still on a link count; one that was removed from it does not.
- **Folder** — a folder path such as `/projects/acme`, which matches that folder
  and everything below it. It goes by where the item was **when the link was
  made**, so something moved into the folder afterwards is not found.
- **Status** — see below.

Press Enter in a box, or choose **Apply**. **Clear** resets every filter.

### Status

**Status** starts at **Live only**: links that have not been revoked and have
not expired. That includes links that are locked or used up, because those can
still matter. Expired and revoked links are hidden until you ask for them.

The other choices show exactly one state each: **Active**, **Expired**,
**Revoked**, **Used up**, **Locked**, or **Everything**.

If more links match than the page can show, it says **Showing the first … —
there are more**. Narrow the filters until that message goes away before you
treat the list as complete.

## Reading the list

Links are ordered by risk, most exposed first. Video links that anyone with
the URL can watch come first, then video links that take any typed email
address, then everything else: links on folders near the top of the tree,
then links that more outside addresses can use, then links with more uses
left.

- **Resource** — the end of the item's path *at share time*. Hover to see the
  full path. Clicking it opens the item in the ordinary file browser, where
  your own permissions apply: this page never shows you file contents you
  could not otherwise open.
- **Kind** — **File**, **Folder**, **Drop box** (people send files in), or
  **Video** (a [video link](#media-links)). A video link's resource opens as
  the video file.
- **Creator** — who made the link.
- **Recipients** — how many outside addresses are currently on it. For a video
  link that does not check addresses it says who can get in instead:
  **Anyone with the link** (shown in red: anyone holding the URL can watch), or
  **Anyone with an email** (any address typed in is accepted, unchecked),
  with the number of addresses the creator expected, if any.
- **Status** — **Active**, **Expired**, **Revoked**, **Used up**, or
  **Locked** (too many wrong codes; it unlocks by itself).
- **Expires** — time left, or *never* for a **No expiry** link.
- **Uses** — uses so far, out of the limit if there is one.
- **Last activity** — when someone last opened it.

This list does not check whether the creator can still reach the item. A link
that shows *active* here can still be **Not working** on the member's own
**Share** tab, for example after they lost access or the item went to the bin.

## Revoking one link

Choose **Revoke** on the row, then **Confirm**. Only links that can still let
someone in have the button: not ones that are revoked, expired or used up. The
link stops working at once
for everyone holding it, including anyone part way through a visit or a
video. Nobody is emailed about it.

The link stays in the list as **Revoked**, with its recipients and history, so
the record of who it was sent to is kept.

## Revoking everything one person shared

When someone leaves, or a working relationship ends, filter by **Creator**. A
**Revoke all … live links from …** button appears, with the number of live
links that person has. Choose it, then **Yes, revoke**.

This ends **every live link that person created**, including any the other
filters are hiding, and the confirmation says how many of those there are. A
used-up link that has not expired counts as live and is revoked too. The button
does not appear when the person has no live links, or while **Status** is set to
**Revoked** or **Expired**. If it reports that nothing was revoked, their links
were already closed.

## What revoking does not do

Revoking stops future use. **It does not un-send anything already downloaded**,
and it cannot take back a video someone has already watched.

You can revoke, but you cannot create a link on a member's behalf, and you
cannot see or recover a link's URL. Nobody can: it is shown only once, to the
person who made it.

## What is recorded

Every revocation is written to the audit log as `share_link_revoke`, with you as
the actor. When you revoke someone else's link, the entry also names the person
who created it. See [Security & audit](#admin-security).
