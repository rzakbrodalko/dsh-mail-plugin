# Test coverage

Run everything with:

```bash
npm test
```

The suite has no runtime dependencies. `test/smoke.mjs` covers pure helpers, storage, MIME, and client contracts; `test/protocol.mjs` runs a fake IMAP/SMTP server and exercises the service, tool, and RPC paths.

## Feature matrix

| Feature | Automated coverage | Manual/UI check |
|---|---|---|
| Accounts, opaque ids, migration | account creation, switching, store isolation | account selector, add/delete |
| Review policy | review modes, trusted exact/domain matching, Bcc, no recipients | Settings labels and saved values |
| Attachment policy | always/trusted/exact matrix; auto-approved `mail_send`; pending `mail_send` rejection | Settings select persists; Review badge/reason |
| Outgoing attachments | copy, limits, hash, `multipart/mixed` | filenames and sizes in Review |
| Bcc | forced review, deduplication, absent `Bcc` header | Bcc field in Review |
| New threads (`mail_compose`) | no `In-Reply-To`/`References`, forced review, context metadata | New message detail and context |
| Review selection | per-account memory helpers (client contract) | switch account/session, reopen Review |
| History | archive/restore/remove, retention exemption, attachment cleanup | Archived history, Restore, Remove |
| Watcher | read/unread priority, 20-UID batch, baseline, target session | phone-read test, Settings toggle |
| Settings round-trip | every field saved through `settings/save` and read back from disk | save and reload Settings |
| Release/docs | package version appears in README/PUBLISHING and CHANGELOG | plugin detail page refresh |
| Client contracts | translation coverage, package registration, locale metadata | light/dark hover, panel layout |

## Rules

- Add a regression test for every bug that could send mail, change review policy, or lose a setting.
- Exercise the **tool** path (`mail_send`, `mail_reply`, `mail_compose`), not only internal service methods.
- Check persisted JSON when a setting is involved; a `status` field alone is not enough.
- Manual UI checks are required only for the screens changed in that release.
- Before publishing, run `npm test` and `npm pack --dry-run`.
