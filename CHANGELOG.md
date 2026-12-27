# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- **Review readability**: the draft detail now opens with a clear "Awaiting your review" callout and a message explaining that the agent cannot send it before approval.
- Sent and rejected messages use a clean read-only view without disabled editor controls; pending drafts keep the full visual editor.
- The review list names the queue "Drafts awaiting review", shows pending counts, groups history by date, collapses Sent/Rejected/Archived by default, and limits each history section to five visible rows with Show all. History section chevrons sit left of the name, are larger, and align with the section text.
- Message metadata is laid out as readable From/To/In reply to/Sent rows, the original message gets its own callout, and UID details are tucked under "Message details".
- Pending drafts edit the subject in place in the title and keep Bcc in the same header block as To and Cc; attachments follow the header fields.
- Account management moved from the header into an Account menu. Review actions sit in a sticky action bar that closes at the bottom edge of the detail pane; Save changes appears only for a dirty draft, and destructive history actions are more subdued while keeping their red outline.
- Contact confirmation and error banners now span the full width of the contact editor instead of inheriting the page-level alert margins.
- The Add sender to Contacts action uses quiet secondary styling while keeping the standard button height, font, and hit area.
- README (English and Chinese) now embeds the review-gate and contact-profile screenshots. The refreshed review-gate screenshot has addresses and workspace names blurred while keeping the demonstration message visible.

## [1.14.2] - 2026-12-27

### Changed

- The plugin display title is now **Agent mail review gate**, and the description leads with the human review gate for agent email. The sidebar label remains **Mail**.
- Updated English and Chinese plugin metadata and the npm package description to explain the review gate more clearly.

## [1.14.1] - 2026-12-27

### Fixed

- DSH `0.4.0-rc.1` compatibility: the plugin now declares `^0.4.0-rc.1` in `engines.dsh`.
- Workspace directories are read through `workspace.defaultEnvironmentId` and `environments.mainDirectory()` on DSH 0.4, with the previous `workspace.path` fallback retained for DSH 0.3.
- Agent sessions created without the Session Controller now use `agents.create()` on DSH 0.4, with the legacy `agentLoop` fallback retained for older releases.

## [1.14.0] - 2026-12-22

### Added

- **Conversation context in Review**: expand **Conversation** on a reply draft to load thread messages by `Message-ID`, `In-Reply-To`, and `References` from the source folder and Sent, with full plain-text display on demand and no persistence of message bodies in drafts.
- **`mail_thread` tool** returns compact thread summaries to the agent without changing review or trust rules.

### Changed

- Conversation loading uses smaller previews, fewer IMAP header searches, and an in-memory cache for five minutes.
- Reply drafts prefetch their conversation after creation, and selecting a draft warms it before **Conversation** opens.
- The message list and source-text preview have vertical resize handles.
- The review and conversation UI uses a restrained brand accent and semantic status colors.
- The account selector shows each mailbox address beside its label, so accounts with identical labels remain distinguishable.
- When a server does not support header search, thread resolution falls back to a bounded scan of recent headers.

### Fixed

- Rejected history no longer attempts to load a Conversation for a deleted or moved source message; sent drafts with a missing source show a neutral unavailable note instead of an error with Retry.
- Selecting a thread message highlights it immediately while its body loads.

## [1.13.3] - 2026-12-14

### Fixed

- **DSH 0.3 compatibility**: the review panel route now uses WebServer authentication (`auth: 'required'`) instead of the removed `connection.requestRejection()` call. This fixes `Mail request failed (400)` and the stuck “Loading mailbox…” state after upgrading DSH.
- The declared DSH compatibility range now includes `^0.3.0-rc.2`.

## [1.13.2] - 2026-12-12

### Fixed

- Saving settings no longer waits for the watcher's immediate IMAP poll. Enabling the watcher still starts a background check, and **Check now** remains explicitly awaited.

## [1.13.1] - 2026-12-12

### Fixed

- A draft with attachments that was auto-approved by the attachment policy can now be sent by `mail_send`. The old send-time guard incorrectly required `approval: "user"` even when `mail_reply` had already returned `reviewRequired: false`.

## [1.13.0] - 2026-12-12

### Added

- **Attachment review policy** with three per-account modes: **Always require review** (default), **Allow when every recipient is trusted**, and **Allow only for exact trusted recipients**. Bcc and new messages always require review; trusted-domain matching is accepted only in the trusted mode.

## [1.12.1] - 2026-12-12

### Fixed

- **Process read mail too** now persists when disabled. `MailService.saveWatcher()` forwards `includeRead` to the account store instead of dropping it and falling back to the default `true`.

## [1.12.0] - 2026-12-11

### Changed

- **Watcher read-mail handling**: every UID above the saved position is considered, with unread messages listed first. The new **Process read mail too** setting (enabled by default) can restore the previous unread-only behavior. Read messages with `\Answered` are skipped, and the watcher no longer applies a seven-day search window. Each pass is capped at 20 UIDs so a large backlog is processed in further passes.

## [1.11.0] - 2026-12-09

### Added

- **New messages** via `mail_compose`. Creates a draft with no `In-Reply-To` or `References` headers, optionally shows a source message as review-only context, and always requires user review.
- **History actions** for sent and rejected drafts: archive locally, restore archived history, or permanently remove the local draft and its attachment copy. Archived drafts are exempt from retention until removed.

### Changed

- Header actions and history actions use the same visible button styling; hover states now have consistent contrast in light and dark themes.

## [1.10.1] - 2026-12-07

### Fixed

- The `/mail-rpc` router now accepts hyphenated endpoint names. The **Add sender to Contacts** action (`draft/sender-contact`) no longer returns 404 after the UI sends the request.

## [1.10.0] - 2026-12-07

### Added

- **Add sender to Contacts** from the review panel. The action creates an exact address profile prefilled with the source sender's display name; it never changes the review policy or trusted recipients.
- **Review selection memory**: the selected draft is remembered per account and restored when returning to the Mail panel. Background polling never replaces the user's selection.

## [1.9.0] - 2026-12-07

### Added

- **Bcc recipients** on `mail_reply` and in the review editor. Bcc is hidden from message headers and from every other recipient, always forces user review, and is removed from `To`/`Cc` duplicates.

### Fixed

- The Review panel keeps the draft selected by the user when the background list refresh runs. Polling no longer jumps to the newest draft.

## [1.8.0] - 2026-12-06

### Added

- **Account registry and per-account storage**: `accounts.json` plus `accounts/<id>/` for settings, drafts, contacts, watcher state, attachments, and outgoing files.
- **Opaque account ids**: every account uses an `acct-<12 hex>` id generated with `crypto.randomUUID`; directory names never derive from labels, diacritics, or e-mail addresses.
- One-way migration of the legacy single-account layout into an opaque account. The old `default` id becomes a compatibility alias; legacy files remain as a backup; draft attachment paths and the `mail-plugin/default` credential are migrated.

### Changed

- All accounts are peers and use `mail-plugin/<id>` credentials. **Delete account** removes any account except the last remaining one.
- The header account selector switches the active context, and **Add account** creates an empty account. **Account session** creates or resumes a DSH session bound to the account in the selected Workspace; tools resolve an explicit `account` first, then the calling session's account, then the active account. The watcher wakes the bound session when it is live.

## [1.7.1] - 2026-12-01

### Fixed

- Pending review drafts with attachments could fail `mail_draft_get` / `mail_draft_update` because optional detail fields were `undefined`. Draft detail now normalizes those fields to `null`, so the review draft can be read and revised again.

## [1.7.0] - 2026-11-22

### Added

- **Clickable Recently sent** history in the Review panel. A sent draft opens in a read-only detail view with its sent time and attachments.
- **Make a draft again** on a sent draft: creates a fresh review draft with the same subject, body, recipients, and copied attachments. Threading and send metadata are cleared; the new draft always waits for review.
- **Draft retention settings** in Settings: keep the newest N sent drafts and N rejected drafts. `0` means keep all.
- Pending, approved, and failed drafts are never removed by retention.
- Removed sent/rejected drafts also lose their stored outgoing attachment directory.

### Changed

- Recently sent now exposes up to 20 entries, and rejected rows are clickable for read-only inspection too.

## [1.6.0] - 2026-11-22

### Added

- **Trust badges in Contacts** — each contact now shows whether it is covered by the trusted-recipient list.
- **Trusted** — the profile is an exact address that is itself trusted.
- **Trusted domain** — the profile is covered by a trusted domain entry; its badge is blue so it does not read as inactive.
- Type badges are now outline-only: exact address uses the success green, domain uses the warning amber. Trust badges stay filled, so authorization is visually stronger than scope.
- The contact profile header groups the trust badge next to the heading; the address/domain type badge remains on the contact list only, because the Match field already shows the type.
- Trust status refreshes when the Contacts tab is opened, so changes in Settings are reflected without a restart.

### Notes

- An exact trusted address does not mark a domain-wide contact as trusted; a domain contact needs a trusted domain rule.
- Badges are informational and never change the trusted list or review policy.

## [1.5.1] - 2026-11-22

### Fixed

- The visual editor now keeps **HTTPS image URLs** in drafts instead of stripping `src` and showing a broken-image placeholder. Remote images load for preview with `referrerpolicy="no-referrer"` and `loading="lazy"`; non-HTTPS and unsafe image sources are still removed.

## [1.5.0] - 2026-11-19

### Added

- **Outgoing attachments** for `mail_reply`: pass absolute paths, and the plugin copies the files into `$DSH_HOME/mail-plugin/outgoing/<draft-id>/` with sanitized names, owner-only permissions, and SHA-256 hashes.
- `mail_send` now verifies the stored attachment copies and sends `multipart/mixed` messages with base64-encoded attachments.
- The review panel lists attachment filenames and sizes.
- Limits: 10 MiB per file, 25 MiB total, at most 10 files.

### Security

- Any draft with an attachment **always requires review**, even for trusted recipients and even when the review policy is **Never**.
- Attachment copies are re-verified at send time; a changed or missing file aborts the send.

## [1.4.0] - 2026-11-17

### Added

- **Conversational draft revisions** in the review panel: describe a change, and the model revises the current draft.
- Quick revision actions: more specific, add an example, shorter, more formal, warmer.
- `mail_draft_get` and `mail_draft_update` tools for model-driven revisions.
- Revision requests are queued to the session that owns the draft and never send the draft.
- Revision status, last request, and errors are visible in the panel.
- Revision requests use step steering so a busy session handles them instead of leaving them queued for a later turn; stale requests time out after two minutes and can be retried.
- A revision request only applies the panel’s editor snapshot when it matches both the draft’s current `updatedAt` and the exact HTML the editor started from; stale or one-step-behind panel state can no longer overwrite a newer revision.
- Revision polling starts only after the server accepts the request, so the previous “ready” state cannot trigger a false “Draft revised” and skip the new revision.

### Changed

- Unsaved visual/source edits are included in the revision request, so the model rewrites the current content rather than a stale saved draft.

## [1.3.0] - 2026-11-17

### Added

- A **visual editor** in the review panel with bold, italic, underline, headings, lists, quotes, links, clear formatting, undo, and redo.
- Paste sanitizing that strips scripts, event handlers, unsafe URLs, and unsupported markup.
- The HTML source editor is now optional and collapsed under **Advanced: HTML source**.
- The separate Preview mode was removed; the visual editor is the single review surface.
- Browser spellcheck underlines are disabled in the visual editor to avoid marking non-English replies.
- H2, H3, and Quote act as toggles back to a normal paragraph; Clear formatting resets inline styles, links, lists, and block formatting.
- Quote wraps a paragraph or an entire list once and removes nested quote wrappers in one click.
- Quoting and Clear formatting preserve the caret by mapping it through the document text offsets.

## [1.2.0] - 2026-11-14

### Added

- **Contact profiles** for addresses and domains: name, relationship, preferred language, tone, and free-form notes.
- A **Contacts** tab in the Mail panel with search, create, edit, and delete.
- Distinct contact-type badges: green dot for exact addresses, blue dot for domains.
- Contact matching with exact-address precedence and longest-domain fallback; domains cover subdomains.
- `mail_contacts` lookup tool.
- Contact enrichment in `mail_list`, `mail_read`, and `mail_reply` so the agent can adapt language and tone.
- **Incoming attachment saving**: `mail_read` with `saveAttachments: true` writes decoded files under `$DSH_HOME/mail-plugin/attachments` with sanitized names, owner-only permissions, a 10 MiB per-file limit, and a 25 MiB per-message limit.
- Contacts are stored locally in `$DSH_HOME/mail-plugin/contacts.json`; they never affect trust or review authorization.

## [1.1.0] - 2026-11-13

### Added

- Simplified Chinese panel localization following the DSH active locale, with English fallback.
- Chinese README, security summary, plugin detail page, and plugin-manager metadata (`locale/zh.json`).
- Gitee mirroring guide (`GITEE.md`) and a Chinese bug-report issue template.
- Chinese npm keywords for discovery.

### Changed

- The review preview, settings, notices, empty states, and action labels now come from one locale dictionary; unsupported locales fall back to English.

## [1.0.1] - 2026-11-13

### Fixed

- The browser bundle registered itself under the old development package id (`@local/dsh-mail`), so DSH never materialized it under the published name and the Mail sidebar entry was missing. The module id now matches `dsh-mail-plugin`.

## [1.0.0] - 2026-11-12

### Added

- `Mail` sidebar panel with Review and Settings tabs.
- IMAP reading: `mail_list`, `mail_read`, folder selection, unread search, Seen marking.
- Multipart/alternative HTML reply drafts: `mail_reply`, with generated plain-text alternative and threading headers.
- SMTP submission: `mail_send`, with best-effort Sent-folder append.
- Draft review gate with user-only approval; the agent cannot approve.
- Trusted-recipient policy supporting exact addresses and domains (including subdomains).
- Background watcher with configurable polling, baseline UID, deduplication, and loop guards.
- Password storage in the DSH credential store; settings and drafts under `$DSH_HOME/mail-plugin`.
- Sandboxed HTML preview with restrictive CSP.
- English display metadata, icon, detail document, and packaging metadata.
- Tests for MIME, settings, review policy, mock IMAP/SMTP, drafts, sending, and the watcher.
