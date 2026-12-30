---
id: share-links
title: Sending files to people outside your organisation
category: Permissions
keywords: [share link, external, outside, guest, no account, link, expire, revoke, drop box, upload, recipient, code, otp, one-time code, zip, archive, contractor, client]
order: 4
related: [sharing, media-links, acl-basics, files]
---

The [Access tab](#sharing) shares with people who have an account here. This page
is the other case: sending something to a client, a contractor, or anyone else who
does not and will not have one.

You create a **share link**, send it to them yourself, and they open it in a
browser. They never get an account, and they never see anything except what you
shared.

## Before you start

Sharing outside the organisation is a permission your administrator grants
separately. If you do not see a **Share** tab in a file's details drawer, you do
not have it yet — ask an administrator to add you to the sharing group.

You also need to be able to read the thing you are sharing. A link can never give
anyone more access than you have yourself.

## What you can share

Open a file or folder's details drawer and choose the **Share** tab:

- **A single file.** They download that one file.
- **A folder's contents.** They download everything directly inside it, as one
  ZIP.
- **A folder and everything below it.** The same, including subfolders, with the
  folder structure preserved inside the ZIP.
- **A drop box.** The opposite direction: they send files *to* you, into a folder
  you choose. Nothing in that folder is visible to them.

For a video or audio file there is one more choice, **Let someone watch this**: they
play it in the browser instead of downloading it. See
[Sharing a video or recording](#media-links).

For the two folder shapes you are told the file count and roughly how big the ZIP
will be *before* you create the link — worth glancing at if you are about to send
it to someone on a phone.

## Creating the link

You will be asked for:

- **Who it is for** — one or more email addresses. Only these addresses can use
  the link, so it is not "anyone with the URL".
- **How long it lasts.** Choose a number of days, up to a maximum your
  administrator sets. If your administrator allows it, you can also choose
  **No expiry**: the link keeps working until you revoke it or its uses run
  out. It also stops working if you lose access to the file yourself, since
  the link only ever lets people do what you can do.
- **How many times it can be used.** A "use" is spent when someone enters
  their code and the link opens for them, whether or not they then download
  anything. It is one visit, not one file: downloading again within the same
  visit does not cost another. With **Limit downloads** ticked, the number
  must be a whole number from 1 to 100; anything else is marked on the form
  and the link is not created until you correct it. To let a download link be
  used any number of times, untick **Limit downloads**; it then works until it
  expires or you revoke it. (A drop box always has a file limit.)
- **A note** (optional) — a short description so you can recognise the link later.

### You send the link yourself

The system does not email the link. Copy it and send it however you normally talk
to that person.

This is deliberate: the message is more convincing coming from you, and you often
have context to add. It also means **the link is only as private as the way you
send it** — think about that if the contents are sensitive.

### Getting a link back

If you close the panel without copying the link, open the Share tab on the item
and choose **Show link** next to it (**Link & embed code** for a video). This
works only for you, the person who made the link; your administrator cannot see
it. It also works only while the link still works: an expired, used-up or
revoked link has nothing to show.

Links made before this was possible were stored in a way that cannot be read
back. For those, **Show link** offers to **make a new address**. The link keeps
its recipients, limits and history, but the old address, and any email or embed
that uses it, **stops working at once**. Send the new one to everyone who should
still have access.

## What the recipient sees

They open the link and are asked for their email address. If it is one of the
addresses you listed, they are emailed a **six-digit code**; they type it in and
the download appears.

A few things worth knowing, because recipients ask:

- The code expires after about **10 minutes**. They can request another, and the
  page tells them how long until they can.
- **Always use the code from the newest email.** Requesting a new one invalidates
  the previous one, which matters when the first email arrives late.
- After **5 wrong codes**, that email address is locked out of the link for
  about **15 minutes**. If the link sees **15 wrong codes**, or **3 addresses**
  locked out, within an hour, the whole link locks for about **15 minutes**, for
  everyone; you see it as **Locked**. Either way the page says so, so they can
  tell "wait a bit" from "this is broken".
- The page tells them nothing about your organisation, the folder it came from, or
  who else the link was sent to.

If someone reports that the code never arrives, check the address on the
**recipients** list first — a typo produces exactly the same screen as a working
address, on purpose.

## Keeping track

The **Share** tab on the item lists every link on it, and for each one: who it is
for, whether each person has used it, and when.

Your **Dashboard** has a **Sharing** panel with everything you currently have
open, and anything that needs you — a link that has stopped working, a code that
could not be sent, files that have arrived in a drop box. It is empty most days,
which is the point.

You will also see items in **Needs your attention** when a drop arrives, when
someone opens a link for the first time, and if someone appears to be guessing
codes against one of your links.

### Status badges

- **Active** — working normally.
- **Used up** — it hit the number of uses you set. Make a new link if that was
  premature.
- **Locked** — too many wrong codes recently. It unlocks itself; you do not need
  to do anything, but it is worth asking whether the recipient is actually stuck.
- **Not working** — the link cannot be used and it is not the recipient's fault.
  Almost always this means *you* lost access to the item, or it was moved to the
  bin, or the exact version you shared has since been cleaned up. The panel tells
  you which.

## Stopping a link

**Revoke** ends a link immediately, for everyone holding it.

You can also **remove one address** instead. That person loses access and the link
keeps working for everyone else — much better than revoking and re-issuing, which
invalidates the URL for people who already have it.

Be clear about what revoking does: **it stops future downloads. It does not
un-send anything already downloaded.** If something has been collected, revoking
is still worth doing, but treat the contents as out.

## Drop boxes

A drop box link lets someone send files *in*. Files land in the folder you chose,
owned by you, exactly as if you had put them there.

Files that arrived this way are marked in the file list with the **verified email
address** of whoever sent them. That marker comes from the record of the transfer
itself, not from anything editable on the file, and it survives the file being
moved or renamed.

If someone typed a name when sending, you will see it too — treat it as a claim,
not a fact. The email address beside it is the part that was actually checked.

## What is recorded

Everything: creating a link, adding or removing an address, every code request,
every failed code, every download, and every file dropped. Each entry names the
verified email address of the outside person involved.

Practically, that means **"who did we ever send this to, and did they open it?"**
has an answer, months later, without anyone having to have kept notes.

Administrators can additionally see every link in the organisation on
[Shared outside](#admin-shares), filter by creator or recipient, and revoke
them. They see where each shared item was when it was shared; opening the item
itself still needs their own permissions. They cannot create links on your
behalf or recover a link's URL.
