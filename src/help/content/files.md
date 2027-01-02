---
id: files
title: Uploading & organizing files
category: Working with files
keywords: [files, upload, folder, browse, move, copy, rename, delete, undelete, trash, drag, drop, download, breadcrumbs, clipboard, thumbnail, preview, generate preview, icon, executable, archive, binary, zip, download folder, erase, erasure, permanent, large file, resume, interrupted, cancel upload, chunked]
order: 1
related: [versions, editing, sharing, folder-actions, search, acl-inheritance]
---

The **Files** tab is where you browse, upload, and organize everything you have
access to. This page covers moving around, getting files in, and keeping them tidy.
For what happens to the *contents* of a file over time, see
[version history](#versions); for who can see each item, see
[sharing files & setting permissions](#sharing).

## Getting around

- **Folders** open on **double-click** (or click the folder's name). A single click
  on a *file* opens its **details drawer** on the right.
- **Breadcrumbs** across the top show where you are — click any crumb to jump back
  up the tree.
- **Sort** by clicking a column header — **Name**, **Size**, **Created**,
  **Created by**, **Modified**, or **Modified by**. Click again to reverse it.
  Folders always sort ahead of files.
- **↻ Reload** re-reads the current folder, picking up changes made by other people,
  by sync, or over [WebDAV](#webdav).

## Who created and changed a file

The list shows a full provenance trail for every item:

- **Created** / **Created by** — when the file was first added, and by whom.
- **Modified** / **Modified by** — when its **most recent version** was written, and
  who wrote it.

These aren't guesses or file-access times: the dates are derived from the file's own
[version history](#versions), so **Modified** always reflects the moment the latest
version was actually saved and advances each time someone adds a new one. A dash
(**—**) means the value isn't known. The same **Created** and **Modified** dates also
appear on the **Info** tab of a file's details drawer.

## Uploading

There are two ways to add files:

- **Upload** button — pick one or more files.
- **Drag and drop** — drag files anywhere onto the window and drop them on the
  **Drop files to upload here** overlay.

An **Uploads** tray appears at the bottom-right while transfers are in progress,
showing each file's progress and letting you **Clear finished** when done. While a
file is uploading, **Cancel** next to it stops that file. A cancelled large file
leaves nothing behind; a small new file may be left as an empty entry you can delete.

### Large files

Files of 64 MB or more are sent in pieces, a few at a time. You don't have to do
anything differently, but it changes what happens when something goes wrong:

- **A dropped connection doesn't start the upload over.** A piece that fails is
  retried on its own, so a brief outage costs seconds, not the whole transfer.
- **Nothing appears in the folder until the whole file has arrived.** Nobody sees
  a half-uploaded file; it shows up complete, as one new file or one new version.
- **An upload interrupted by closing or reloading the page can be resumed.** The
  tray lists it under **Interrupted uploads**. To carry on, select **the same
  file** again into **the same folder**: only the pieces that never arrived are
  sent. (The browser can't reopen a file on its own, which is why you pick it
  again.) If you'd rather not finish it, choose **Discard**.
- Unfinished uploads are kept for a limited time (a day, unless your administrator
  has changed it), then discarded. **Signing out** discards yours on this browser
  straight away, so the next person to use it doesn't meet them.

Your administrator sets the largest file you can upload (16 GB unless they have
changed it) and may limit how many large uploads you have unfinished at once. If
the server is short of space, a large upload is refused before it starts rather
than failing part-way.

> **Uploading a file that already exists doesn't overwrite it.** If you upload a file
> whose name matches one already in the folder, FileEngine adds it as a **new
> version** of that file rather than replacing it or making a duplicate — nothing is
> ever lost. See [version history](#versions). (You upload individual files, not
> whole folders.)

## Creating a document here

**New document** makes an empty Word document, spreadsheet, presentation or
**text file** in the folder you are looking at, and opens it in the browser editor
straight away — no downloading a blank file, no uploading one back. Choose the
type, give it a name, and start typing; the first save writes it into the folder as
an ordinary file with [version history](#versions) like any other.

A text file opens in the built-in text editor rather than the document editor, and
is offered even where a deployment has no in-browser document editing at all.

If the name is already taken the new document gets a number — *Document (2).docx* —
rather than becoming a new version of the file that is already there.

The button appears only where you can write, and only when your deployment has
in-browser editing. See [editing documents](#editing).

## Organizing

- **New folder** creates a subfolder in the current location.
- **Rename** an item to change its name.
- **Move** a file by **Cut**ting it and then **Paste**ing it into the destination
  folder. **Copy** + **Paste** duplicates it instead. You can select several items
  with their checkboxes and act on them together from the selection bar
  (**{n} selected** → **Copy**, **Cut**, **Delete**, **Clear**).

Most of these actions also live on each row's **⋮** menu, and folder-changing actions
appear only where you have write access.

## Downloading a whole folder

**⬇ Download as ZIP** in the toolbar downloads the folder you are viewing, with
every subfolder and file inside it, as one `.zip` file. To download a different
folder, choose **Download as ZIP** from that folder's **⋮** menu.

- The folder structure is kept, empty folders included. Each file is the current
  version.
- The download starts straight away and your browser shows it like any other
  download. Large folders work, but they take as long as their size needs.
- Files are stored in the ZIP without compression. Most documents, drawings,
  images and videos are already compressed, so the ZIP is about the same size as
  the files in it.
- Only files you are allowed to open are included. If a file could not be added
  (for example, someone deleted it during the download), the ZIP contains a
  **`_download_report.txt`** that lists what is missing.
- If two items in a folder have the same name apart from upper/lower case, the
  second one gets a number, such as `notes (2).txt`, so neither overwrites the
  other when you unzip.
- To download only some items, tick two or more of them and choose
  **⬇ Download as ZIP** in the selection bar. The ZIP is named after the folder
  you are in, and a ticked folder brings everything inside it.
- Very large folders can be refused, with a message giving the limit. If several
  people are downloading big folders at once, you may be asked to try again in a
  moment.

## Previews, and files that don't have one

Files show a small thumbnail once a preview has been made; until then — and for
files that never get one — the icon says what kind of file it is: ⚙️ programs and
installers, 🗜️ archives, 💿 disk images, 🧩 compiled libraries, 🗄️ databases,
🔤 fonts, 🎵 audio, and so on.

Previews are made by your workspace's converters, and **which formats they cover
depends on what is installed**. Where a converter can handle a file that has no
preview yet, its row menu (⋮) offers **🖼 Generate preview**, and the preview window
offers the same button.

Programs, archives and other binary files can't be previewed — nothing in them is
meant to be looked at. Opening one (from the Dashboard, a search result, or the
Files browser) shows its type and a **⬇ Download** button instead. The same happens
if a conversion finishes without producing anything to show.

## Deleting is reversible

Deleting is a **soft delete** — the item is hidden, not destroyed. The confirmation
says as much: *"Deletes are soft — restore it with Undelete."* Toggle
**🗑 Show deleted** to reveal removed items, then **Undelete** to bring one back.

## Erasing permanently

Sometimes a file has to be truly destroyed, for example to meet a legal or
contractual request to remove someone's data. That is a separate, second step,
and only members of your workspace's **erasure_admins** group can take it.
Everyone else never sees the option.

1. Delete the item as usual.
2. Turn on **🗑 Show deleted**, open the deleted item's **⋮** menu, and choose
   **⚠ Erase permanently**. It is offered only on items that are already
   deleted, never on a live one.
3. Type the item's name exactly to confirm, then choose **Erase permanently**.

> **This cannot be undone.** Unlike a delete, there is no **Undelete** afterwards.
> Every version of the file is destroyed, along with everything made from it
> across the system: previews, extracted text, search results and comments.
> Erasing a folder erases everything inside it. A record that the item existed,
> and who erased it and when, is kept. Its contents are not, and by default
> neither is its name.

The item leaves the list straight away. A notice then says either that it **has
been erased**, or that it is **Erasing** with a number of services *still to
confirm* (for a folder, how many of its items every service has confirmed). The
second one means the item itself is already gone, but other parts of the system
have not yet confirmed that they have removed their copies, so FileEngine does
not yet call it erased.

The notice checks again every few seconds and changes to **has been erased**
once everything is confirmed. If that takes longer than about three minutes, it
stops checking and says the erasure continues in the background. Nothing more
is needed from you; the remaining services finish on their own.

## The file details drawer

Single-click a file to open its drawer, which has four tabs:

- **Info** — type, size, owner, and dates, plus quick actions: **🔗 Copy link**
  (a deep link you can share), **💬 Comments**, **⬇ Download original**, and — for
  editable documents — **✎ Edit in browser** (see [editing in your browser](#editing)).
- **Metadata** — descriptive key/value fields attached to the file. These are
  [searchable](#search); editors can add or remove them.
- **Versions** — the file's full history (see [version history](#versions)).
- **Access** — who can see and change the file (see [sharing](#sharing)).
