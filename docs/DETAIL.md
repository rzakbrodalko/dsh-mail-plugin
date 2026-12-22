# Mail

English | [中文](DETAIL.zh.md)

Read one or more mailboxes over IMAP and send reviewed, multipart HTML replies from a DeepSeek Harness session. The plugin adds a **Mail** entry to the left sidebar and eleven tools the model can call.

## What it does

- **Read mail** — `mail_list` lists recent messages from a folder with sender, subject, date, unread state, a short preview, and UIDs. `mail_read` returns the decoded plain-text body, headers, attachment metadata or saved attachment paths, and optionally the HTML body. Set `saveAttachments` to save decoded files under `$DSH_HOME/mail-plugin/accounts/<id>/attachments` with safe names and size limits. Messages stay untouched unless `markSeen` is set.
- **Outgoing attachments** — `mail_reply` accepts absolute paths in `attachments`; the service copies each file under `$DSH_HOME/mail-plugin/accounts/<id>/outgoing/<draft-id>`, records its hash, and applies the account attachment policy. The default policy requires review; trusted and exact-trusted policies can allow automatic sending to verified recipients. `mail_send` re-verifies the copies and builds a `multipart/mixed` message.
- **New messages** — `mail_compose` creates a draft with no `In-Reply-To` or `References`, requires a subject and at least one recipient, and always forces review. An optional `contextUid` fetches a source message for review-only context; it never becomes a threading header.
- **Draft replies** — `mail_reply` fetches the source message, addresses the reply to its sender (or `Reply-To`), sets `In-Reply-To`/`References` for threading, and stores an HTML body plus a generated plain-text alternative. The sent message is `multipart/alternative`, or `multipart/mixed` when attachments are present.
- **Review before sending** — a draft to an untrusted recipient waits in the **Mail → Review** panel. The user can compare it with the original message, edit in the visual editor or subject, and choose **Approve & send**, **Save changes**, or **Reject**. A draft with Bcc always waits for review; Bcc recipients are editable in the panel, hidden from other recipients, and never written to message headers. The selected draft is remembered per account and restored when the panel is reopened; background refreshes do not replace it. The HTML source is available under **Advanced: HTML source** when exact markup matters. A pending draft is released only by user approval; a draft auto-approved by policy can be sent by the model. The sidebar icon shows a warning dot while a draft awaits review.
- **Conversational revisions** — below the editor, the user can ask the model for changes such as “be more specific” or “add an example.” The plugin sends the request to the owning chat session; the model reads the current draft with `mail_draft_get`, replaces it with `mail_draft_update`, and cannot send it.
- **Conversation context** — in **Mail → Review**, expand **Conversation** to load the thread around a reply's source message. Messages are matched by `Message-ID`, `In-Reply-To`, and `References` from the source folder and Sent; when a server rejects header search, the plugin falls back to a bounded scan of recent message headers. The list shows compact summaries, while clicking an entry loads its full plain text. The message list and source-text preview are vertically resizable. The complete source message is loaded on demand, not stored in `drafts.json`; thread summaries and loaded bodies are cached in memory for five minutes, reply drafts prefetch their thread, and selecting a draft warms its conversation before **Conversation** is opened. `mail_thread` exposes the same context to the model as compact summaries.
- **Sent history and reuse** — **Recently sent** rows open a read-only detail view. **Make a draft again** creates a new pending-review draft with copied subject, body, recipients, and attachments; threading headers are cleared.
- **Draft history retention** — Settings → **Draft history** caps sent and rejected drafts (`0` = keep all). Pending, approved, and failed drafts are never removed automatically; removed drafts also lose their outgoing attachment directory.
- **History actions** — sent and rejected entries can be archived locally, restored, or removed. Archived entries are hidden from active history and exempt from retention; **Remove** deletes only the local draft and its outgoing attachment copy, never the server copy.
- **Approved drafts** — a draft whose policy needs no review appears as **Ready** under Review, so the user can still send it if the model did not.
- **Background watcher** — when enabled, the plugin polls the inbox every 30–300 seconds while DSH is running. Every UID above the saved position is considered; unread messages are listed first, followed by already-read messages. Each pass handles at most 20 UIDs, and a larger backlog continues on later passes. The session bound to the account is woken, and the model reads, drafts replies, and sends only when the review policy allows it. Other drafts wait in **Review**. Messages from the mailbox itself, messages marked `Auto-Submitted`, and read messages carrying `\Answered` are ignored to prevent reply loops. The **Process read mail too** setting turns the read-mail behavior off, leaving only unread messages.
- **Trusted recipients** — in **Mail → Settings → Review policy**, choose:
  - *Review all, except trusted recipients* (default) — ordinary drafts whose recipients are all covered by the list are approved automatically; Bcc and attachment rules below still apply. Each list entry is either a **domain** (`example.com`, which also covers its subdomains) or an **exact address** (`test@example.com`, which covers only that mailbox).
  - *Always review* — every draft waits.
  - *Never review* — ordinary drafts are approved automatically; Bcc, new messages, and attachments under the attachment policy can still require review.
- **Attachment policy** — **Always require review** (default), **Allow when every recipient is trusted**, or **Allow only for exact trusted recipients**. The trusted mode accepts domains and exact addresses; the exact mode requires full addresses. Bcc and new messages always require review.
- **Contact profiles** — in **Mail → Contacts**, describe who an address or domain is: name, relationship, language, tone, and notes. Exact addresses win over domains, and domain entries cover subdomains. A green badge marks exact addresses and a blue badge marks domains. Profiles only guide language and tone; they never change trust or review authorization. `mail_list`, `mail_read`, and `mail_reply` include the applicable profile, and `mail_contacts` can look one up.
- **Send** — `mail_send` delivers an approved draft over SMTP and appends a copy to the configured Sent folder when the server permits it. It refuses drafts that are still awaiting review or were rejected.

## Account contexts and migration

The 1.8 storage layout gives each mailbox its own peer account directory:

```text
$DSH_HOME/mail-plugin/
  accounts.json
  accounts/
    acct-7f3a9c2e1b4d/
      settings.json
      drafts.json
      contacts.json
      watcher.json
      attachments/
      outgoing/
```

`accounts.json` records account ids, labels, the active account, compatibility aliases, and the credential migrations still pending. Account ids are opaque (`acct-<12 hex>`), generated independently of the user-visible label, so diacritics, spaces, e-mail addresses, and renames never touch directory names. A store instance is bound to one account, so settings, review policy, contacts, drafts, attachments, and watcher state are account-local. The account selector combines each account label with its configured mailbox address, so accounts with identical labels remain distinguishable.

There is no special runtime account. A fresh install creates one ordinary opaque account; **Add account** creates another one. Every account can be renamed or deleted through the same paths, with one common rule: at least one account must remain.

### One-way migration

On first start without `accounts.json`, legacy v1 data is copied into a new opaque account:

- settings, drafts, contacts, and watcher state are copied;
- `outgoing/` and `attachments/` are copied;
- draft attachment paths are rewritten to the account directory;
- the legacy `default` id becomes a compatibility alias for the new id;
- the old `mail-plugin/default` credential is moved to `mail-plugin/<new-id>`;
- the legacy files and directories remain untouched as a backup;
- `migratedFrom: "v1"` is recorded in `accounts.json`.

A registry that still contains the old `default` or another pre-opaque id is renamed once. Its directory is moved, draft paths are rewritten, and the old id is kept in `aliases` so tools using `account: "default"` keep working. The alias is compatibility data, not an account.

Migration is idempotent and one-way. A 1.7.x plugin cannot read the v2 layout; the legacy root files are the downgrade backup.

When the user chooses **Account session**, the plugin shows a Workspace picker, creates a DSH session in the selected Workspace with the default model or resumes the recorded session, and stores its id on the account. The picker preselects the account's recorded Workspace, then `default-workspace`, then the first registered Workspace. Mail tools resolve an explicit `account` first, then the calling session's bound account, then the active account. The watcher prefers the live bound session over the generic watcher target.

**Delete account** removes the account directory, deletes its `mail-plugin/<id>` credential, and archives the bound DSH session when one exists. The only restriction is that the last remaining account cannot be deleted. Edits made inside an already-archived session are retained by DSH, not by the mail account.

Compatibility: the header account selector switches the active account. Settings, contacts, drafts, Review, and the active watcher status follow that context. Tools accept an optional `account` id and otherwise resolve the calling session's bound account, then the active account. Enabled account watchers are polled by one timer. Per-thread session routing is follow-up work.

Downgrade caveat: after the v2 layout has been written, a 1.7.x plugin reads the legacy files, which are not updated by 1.8. New changes made in 1.8 are not visible after a downgrade.

## Configure the mailbox


Open **Mail → Settings** in the left sidebar and fill in:

- Email address and optional display name.
- IMAP host, port, and security (`TLS` on 993, `STARTTLS` on 143, or `None`).
- SMTP host, port, and security (`TLS` on 465, `STARTTLS` on 587, or `None`).
- Username when it differs from the address.
- Mailbox password. It is stored as a credential record in the DSH credential store, never in plugin configuration or a session event.
- Inbox and Sent folder names.

**Test connection** checks both servers without sending mail. Settings can be saved before the test passes.

To enable automatic replies, open **Mail → Settings → Automatic replies**, tick **Check the inbox in the background**, choose an interval, and save. Enabling records the current mailbox position; only newer mail is processed. **Process read mail too** is enabled by default: every UID above the saved position is considered, with unread messages listed first; each pass is capped at 20 UIDs. Disable that setting to process only unread mail. **Check now** runs one pass immediately. The watcher wakes the session bound to the account; if that session is unavailable, the status line reports it and the next pass retries.

## Review workflow

1. Ask the model to read the inbox, for example: *“Read my latest three emails and summarize them.”*
2. Ask for a reply: *“Reply to the second one in HTML, thank them and confirm the meeting.”*
3. The model calls `mail_reply`. The result states whether review is required.
4. For a draft that requires review, open **Mail → Review**, inspect the rendered message, edit if needed, then **Approve & send**. The model can then confirm the send, or the panel sends directly during approval.
5. When the policy allows automatic approval and no Bcc, attachment-policy, or new-message rule forces review, the draft is approved automatically; the model sends it with `mail_send`.

The model can check status with `mail_drafts`, `mail_contacts`, and `mail_status`. It cannot approve a draft: approval is a user action in the panel.

## Limitations

- Multiple mail accounts are supported; each account has isolated settings, drafts, contacts, attachments, and watcher state.
- Incoming attachments can be saved and inspected; outgoing attachments are supported for reply and new-message drafts, with a 10 MiB per-file and 25 MiB total limit. Attachments require review by default; the per-account attachment policy can relax that only for trusted or exact-trusted recipients. Bcc and new messages always require review.
- Plain-text extraction is heuristic; complex HTML mail may lose formatting in the text alternative.
- The IMAP client implements the common IMAP4rev1 subset (LOGIN/SASL PLAIN, SELECT, UID SEARCH, UID FETCH, UID STORE, APPEND). Unusual server extensions or OAuth-only providers are not supported; use an app password where the provider requires one.
- The Sent-folder copy is best effort. A missing Sent mailbox produces a warning but does not undo a successful send.
- Drafts and settings live under `$DSH_HOME/mail-plugin/accounts/<id>/`; the password lives in the credential store. Removing the plugin leaves both behind.
- The visual editor sanitizes draft markup before display: scripts, iframes, event handlers, unsafe URLs, and non-HTTPS image sources are removed. HTTPS draft images are loaded in the editor for preview with `referrerpolicy="no-referrer"`; the image host still sees the preview request.
- The background watcher is near-real-time polling, not IMAP IDLE, and runs only while DSH is open with the account's bound session available to wake.
- A watcher pass advances past every new UID once it has queued that session, so a model failure after queueing is not retried automatically; the message stays in the mailbox for a manual retry.
- The panel's visible copy is available in English and Simplified Chinese; other languages fall back to English.
