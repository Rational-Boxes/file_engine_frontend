---
id: admin-system
title: The System page
category: Administration
keywords: [system, system configuration, admin, administrator, tenant admin, storage, storage used, bin, previews, integrations, mcp, tools, embedding, classifier set, sorter, prompt set, email templates, invitation, access granted, sign-in code, share link code, notification template, placeholders]
order: 4
related: [folder-actions, prompt-sets, ai-research, account-security, share-links]
---

**System** in the top bar opens the **System configuration** page: the
workspace-wide settings that are not about any one folder or file. Each area is a
tab along the top.

## Who sees it

Tenant administrators see every tab. Members of the **extraction_editors** role
who are not administrators see only **Prompt sets**. Prompt sets also needs the
AI chat to be set up on your deployment; without it, that tab is not offered to
anyone. Everyone else does not see **System** at all.

## Storage

**Storage used by this workspace** shows how much your workspace holds, in
three parts:

- **Active**: your files as they are now, with every earlier version.
- **In the bin**: deleted files, including everything inside a deleted folder.
  These can still be restored, so they still take space.
- **Previews & renditions**: the previews, page images and markup FileEngine
  makes from your files.

Each part gives the size, the number of files and the number of versions, and
**Total** adds them up. Every version counts at its full size, the same way your
usage is measured for billing. The figures are measured every few minutes; the
line under them says when they were last measured, and **Refresh** fetches the
latest measurement. There is no "available" figure, because workspaces have no
fixed limit.

Copying files between the server and the object store happens on its own, so
there is nothing to start by hand.

## Integrations

Here you connect outside **MCP servers**, so that the AI chat can use their
tools (for example, looking up a support ticket). See
[AI research](#ai-research) for the chat itself.

- **Add integration** asks for a **Name**, the **Server URL**, the
  **Transport** and how to sign in to it (**Authentication**: none, a bearer
  token, a custom header, or OAuth 2.0). The address must be `https` and on the
  public internet.
- **Test connection** checks that the server answers and lists its tools.
  Tick **Allowed tools** to offer only some of them; with none ticked, all are
  offered.
- **Restrict to roles** limits who may use it. With no roles ticked,
  everyone in the workspace can.
- **Enabled** puts the tools into the chat. A new integration starts switched
  off. The **on** switch in the list turns one on or off without editing it.

Things worth knowing:

- Tools run with the integration's stored credentials, on behalf of whoever is
  chatting. By adding a server you vouch for it.
- Even so, the chat asks the person for approval before every tool call. If
  they decline, or don't answer, the tool does not run.
- Secrets are never shown again after you save them. When editing, leave the
  secret blank to keep the stored one.
- **Forward the signed-in user's identity** sends the server the person's user
  id and workspace, so it can decide per person. No roles, tokens or file
  permissions are sent.
- **Delete** removes the integration and its tools from the chat.

## Embedding

This tab shows whether an outside application has been allowed to sign people
in to FileEngine from inside its own product. It is **read-only**: whoever runs
your deployment sets it up. You can see whether it is **enabled**, whether its
**Public key** has been imported, which addresses it may connect from (**IP
allow-list**), and whether it may use **Service tokens**. **No embedding
integration is configured on this deployment** is the usual state.

## Classifier sets

A classifier set is what the **Sort automatically** and **Extract values**
folder actions use to decide what a document is (see
[folder actions](#folder-actions)). Each **Classification** (for example
*Invoices*) has a list of terms. When a document's text contains a term, that
term's **weight** is added to the classification's score.

- **term** may use wildcards: `*` for any run of characters, `?` for one
  character, `#` for one digit.
- **distance** allows small misspellings: 0 means an exact match, 1 allows one
  letter to differ, and so on.
- **weight** is how much a match adds to the score.

Scores have no upper limit, so there is no "right" number in general. Use **Test
& calibrate**: paste **Sample text** or **Choose file…**, then **Run test**, to
see the real scores, and set each folder's thresholds from those. The test uses
the **saved** set, so save your edits first.

**⬇** exports a set as a YAML file, and **⬆ Import YAML** reads one back in. A
set marked **managed** was put there by another system, and your edits may be
overwritten the next time that system updates it.

If someone else saved the set after you opened it, **Save** does not overwrite
their changes. The page says *Someone else saved this set since you opened it.
Reload to see their changes.* and keeps your edits on screen. Select the set again
to load their version, then make your changes again.

> **Renaming a classification breaks the folders that use it.** Folder actions
> refer to a classification by its name. Renaming one (or removing it and adding
> it back under another name) stops it matching every **Sort automatically**
> route and every **Extract values** "prompt set per classification" row that uses
> the old name. Nothing reports an error: files are simply left unsorted, or
> nothing is extracted. After a rename, open each of those folder actions and
> choose the new name. Renaming the *set* itself is safe.

## Prompt sets

A prompt set lists the values to pull out of a kind of document, such as a fire
rating or a certificate's expiry date, and FileEngine reports where in the
document each one came from. Building, testing and publishing them is covered in
[extraction prompt sets](#prompt-sets).

## Email templates

This tab has two parts: **Account** and **Event notifications**. They use
different placeholder styles, so take care when moving text between them.

### Account

These are the emails FileEngine sends about people's accounts. Each one has a
tab:

| Tab | Sent when |
| --- | --- |
| **Invitation** | You create a new user, or send an invitation again |
| **Access granted** | An existing person is given access to your workspace or a new role in it |
| **Sign-in code** | Someone chooses the email option at the two-factor step of sign-in ([account security](#account-security)) |
| **Share link code** | Someone outside your organisation needs a one-time code to open a [share link](#share-links) |

A dot (•) on a tab means you have changed that email. Edit the **Subject** and
**Body (HTML)**, then **Save**. **Revert to default** throws your version away
and goes back to the built-in one. The password-reset email is not on this tab
and cannot be changed here.

Placeholders use **double** braces, like `{{tenant}}`. Each email accepts only
its own set, listed under the editor as **This email accepts**, and **Save**
refuses any other placeholder:

| Email | Placeholders it accepts |
| --- | --- |
| Invitation | `{{display_name}}` `{{email}}` `{{tenant}}` `{{invite_link}}` `{{expires}}` `{{inviter}}` `{{roles}}` |
| Access granted | `{{display_name}}` `{{email}}` `{{tenant}}` `{{app_link}}` `{{inviter}}` `{{roles}}` |
| Sign-in code | `{{display_name}}` `{{email}}` `{{code}}` `{{expires}}` |
| Share link code | `{{email}}` `{{code}}` `{{expires}}` `{{sender}}` `{{sent_at}}` |

Keep the link or code placeholder in its email. Without `{{invite_link}}` the
new person has no way to set a password, and without `{{code}}` the code emails
are useless.

**Preview** shows your unsaved edits filled in with made-up sample details,
including a sample code, sender and time. **Send test to me** emails what is on
screen, unsaved edits included, to your own address, with `[test]` at the start
of the subject. It checks the placeholders first, as **Save** does.

### Event notifications

These are the emails sent by the **Notify someone** folder action and by the
email step of **Act on extracted values** ([folder actions](#folder-actions)).
Each template is something a folder action can pick by name. A folder action
that names no template, or names one that has since been deleted, sends a short
built-in message instead.

**➕ New template** asks for a name. Then fill in the **Subject**, **Body (plain
text)** and **Body (HTML)**, and **Save**. If you leave both bodies empty, a
one-line message is sent. 🗑 deletes a template. As with classifier sets, a
template marked **managed** may be overwritten by the system that created it.

Placeholders here use **single** braces:

- `{actor}`: the person who did it;
- `{event}`: what happened, as a short code such as `file.created`;
- `{name}`: the file's name;
- `{file_uid}`, `{version}` and `{folder_uid}`: identifiers;
- `{tenant}`: your workspace;
- `{link}`: a link that opens the file in FileEngine.

When **Act on extracted values** sends the email, the extracted values are also
available by field name, for example `{fire_rating}`. A placeholder with nothing
to fill it is left in the email as typed, so check the spelling.
