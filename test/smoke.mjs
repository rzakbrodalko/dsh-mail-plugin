import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildMessage, parseMessage } from '../lib/mime.js'
import { MailStore, normalizeSettings, normalizeWatcher } from '../lib/store.js'
import { MailService, selectWatcherBatch } from '../lib/service.js'
import { htmlToText, parseAddressList } from '../lib/util.js'

// The browser bundle must register under its package name or DSH cannot load it.
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const clientSource = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const indexSource = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
assert.ok(clientSource.includes(`id: '${pkg.name}'`))
assert.ok(indexSource.includes("auth: 'required'"), 'review route must declare required authentication')
assert.equal(indexSource.includes('requestRejection'), false, 'requestRejection was removed in DSH 0.3')
assert.equal(normalizeWatcher({}).includeRead, true)
assert.equal(normalizeWatcher({ includeRead: false }).includeRead, false)
const batchUids = Array.from({ length: 25 }, (_, index) => index + 1)
const firstBatch = selectWatcherBatch([5], batchUids, 0)
assert.equal(firstBatch.length, 20)
assert.equal(firstBatch[0], 5)
assert.deepEqual(selectWatcherBatch([], batchUids, 20), [21, 22, 23, 24, 25])
assert.equal(normalizeSettings({ review: { attachmentPolicy: 'trusted' } }).review.attachmentPolicy, 'trusted')
assert.equal(normalizeSettings({ review: { attachmentPolicy: 'invalid' } }).review.attachmentPolicy, 'always')

// Enabling the watcher must not make Settings wait for an IMAP round-trip.
const latencyService = new MailService({}, {})
latencyService.store = { saveWatcher: async patch => patch }
latencyService.configureWatcher = () => {}
let backgroundTickStarted = false
latencyService.watchTick = () => {
  backgroundTickStarted = true
  return Promise.reject(new Error('background tick failure must not reject settings save'))
}
const latencyResult = await latencyService.saveWatcher({ enabled: true, intervalSeconds: 60, includeRead: true })
assert.equal(latencyResult.scheduled, true)
assert.equal(backgroundTickStarted, true)

// Release documentation must track the package version and ship the same files.
const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8')
const readmeZh = fs.readFileSync(new URL('../README.zh.md', import.meta.url), 'utf8')
const changelog = fs.readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')
const publishing = fs.readFileSync(new URL('../PUBLISHING.md', import.meta.url), 'utf8')
for (const document of [readme, readmeZh, publishing]) {
  assert.ok(document.includes(`dsh-mail-plugin@${pkg.version}`), `install version missing for ${pkg.version}`)
}
assert.ok(changelog.includes(`## [${pkg.version}]`), `changelog missing ${pkg.version}`)
for (const file of ['README.md', 'README.zh.md', 'LICENSE', 'CHANGELOG.md', 'SECURITY.md', 'SECURITY.zh.md', 'docs', 'locale/*.json']) {
  assert.ok(pkg.files.includes(file), `package files missing ${file}`)
}

// Every visible string routed through t() needs a Chinese entry.
const zhLiteral = /const ZH = (\{[\s\S]*?\n    \})\n    const EN =/.exec(clientSource)
assert.ok(zhLiteral, 'ZH dictionary not found')
const zh = Function(`return (${zhLiteral[1]})`)()
const usedKeys = [...clientSource.matchAll(/\bt\('([^']+)'\)/g)].map(match => match[1])
for (const key of usedKeys) {
  assert.ok(Object.hasOwn(zh, key), `missing Chinese translation: ${key}`)
}
const enMeta = JSON.parse(fs.readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8'))
const zhMeta = JSON.parse(fs.readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8'))
assert.equal(enMeta.meta.title, 'Agent mail review gate')
assert.match(enMeta.meta.description, /human review gate/i)
assert.equal(enMeta.meta.detail, 'docs/DETAIL.md')
assert.ok(fs.existsSync(new URL('../docs/DETAIL.md', import.meta.url)))
assert.equal(zhMeta.meta.title, 'Agent 邮件审核门')
assert.match(zhMeta.meta.description, /人工审核门/)
assert.equal(zhMeta.meta.detail, 'docs/DETAIL.zh.md')
assert.ok(fs.existsSync(new URL('../docs/DETAIL.zh.md', import.meta.url)))
assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-locale'))

// 1. Build and reparse a multipart/alternative message.
const built = buildMessage({
  from: { name: 'Zoë Sender', address: 'zoe@example.com' },
  to: [{ name: 'Jan', address: 'jan@partner.org' }],
  cc: [{ name: '', address: 'ops@example.com' }],
  bcc: [{ name: '', address: 'hidden@example.com' }],
  subject: 'Re: Ünicode ✓',
  html: '<h1>Hello</h1><p>This is <strong>bold</strong> &amp; bright.</p>',
  text: '',
  inReplyTo: '<old@example.com>',
  references: '<root@example.com> <old@example.com>',
})
assert.ok(built.raw.includes('multipart/alternative'))
assert.ok(built.raw.includes('\r\n'))
assert.ok(built.raw.includes('In-Reply-To: <old@example.com>'))
const parsedBack = parseMessage(Buffer.from(built.raw, 'utf8'))
assert.equal(parsedBack.subject, 'Re: Ünicode ✓')
assert.equal(parsedBack.from[0].address, 'zoe@example.com')
assert.equal(parsedBack.to[0].address, 'jan@partner.org')
assert.equal(parsedBack.cc[0].address, 'ops@example.com')
assert.match(parsedBack.html, /<strong>bold<\/strong>/)
assert.match(parsedBack.text, /Hello/)
assert.equal(parsedBack.messageId, built.messageId)

// 1b. Attachments produce multipart/mixed and survive the parser.
const attachmentBytes = Buffer.from('%PDF-1.7\nproposal\n', 'utf8')
assert.ok(!built.raw.includes('\nBcc:'), 'Bcc must not appear in message headers')
const withAttachment = buildMessage({
  from: { name: 'Zoë', address: 'zoe@example.com' },
  to: [{ name: 'Jan', address: 'jan@partner.org' }],
  subject: 'Proposal',
  html: '<p>See attached.</p>',
  attachments: [{ filename: 'proposal.pdf', contentType: 'application/pdf', content: attachmentBytes }],
})
assert.match(withAttachment.raw, /Content-Type: multipart\/mixed/)
assert.match(withAttachment.raw, /Content-Disposition: attachment; filename="proposal.pdf"/)
assert.match(withAttachment.raw, /filename\*=UTF-8''proposal\.pdf/)
const parsedAttachment = parseMessage(Buffer.from(withAttachment.raw, 'utf8'), { includeAttachmentContent: true })
assert.equal(parsedAttachment.attachments.length, 1)
assert.equal(parsedAttachment.attachments[0].filename, 'proposal.pdf')
assert.equal(parsedAttachment.attachments[0].contentType, 'application/pdf')
assert.deepEqual(parsedAttachment.attachments[0].content, attachmentBytes)
assert.match(parsedAttachment.html, /See attached/)

// 2. Parse a server-style multipart with quoted-printable and base64 parts.
const raw = [
  'From: =?UTF-8?B?Wm/Dqw==?= <zoe@example.com>',
  'To: jan@partner.org',
  'Subject: =?UTF-8?Q?Caf=C3=A9?=',
  'Date: Wed, 12 Nov 2026 10:00:00 +0000',
  'Message-ID: <server@example.com>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="outer"',
  '',
  '--outer',
  'Content-Type: multipart/alternative; boundary="inner"',
  '',
  '--inner',
  'Content-Type: text/plain; charset=utf-8',
  'Content-Transfer-Encoding: quoted-printable',
  '',
  'Caf=C3=A9 time',
  '--inner',
  'Content-Type: text/html; charset=utf-8',
  'Content-Transfer-Encoding: base64',
  '',
  Buffer.from('<p>Café time</p>', 'utf8').toString('base64'),
  '--inner--',
  '--outer',
  'Content-Type: application/octet-stream',
  'Content-Disposition: attachment; filename="note.bin"',
  'Content-Transfer-Encoding: base64',
  '',
  Buffer.from('binary').toString('base64'),
  '--outer--',
  '',
].join('\r\n')
const parsed = parseMessage(Buffer.from(raw, 'latin1'))
assert.equal(parsed.subject, 'Café')
assert.equal(parsed.from[0].name, 'Zoë')
assert.equal(parsed.text, 'Café time')
assert.match(parsed.html, /Café time/)
assert.equal(parsed.attachments.length, 1)
assert.equal(parsed.attachments[0].filename, 'note.bin')
const parsedContent = parseMessage(Buffer.from(raw, 'latin1'), { includeAttachmentContent: true })
assert.equal(parsedContent.attachments[0].content.toString(), 'binary')

// 3. Text conversion and address parsing.
assert.match(htmlToText('<p>Hi<br>there &amp; you</p>'), /Hi\nthere & you/)
assert.equal(parseAddressList('"A, B" <a@b.com>, c@d.com').length, 2)

// 4. Settings normalization and a durable draft.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mail-test-'))
const normalized = normalizeSettings({
  account: { address: 'a@b.com', imapHost: 'imap.b.com', smtpHost: 'smtp.b.com', imapPort: '993' },
  review: { mode: 'allowlist', trustedDomains: ['Example.com', 'example.com', 'test@Example.com', ''] },
})
assert.equal(normalized.review.trustedDomains.length, 2)
assert.ok(normalized.review.trustedDomains.includes('test@example.com'))
assert.equal(normalized.retention.sent, 100)
assert.equal(normalized.retention.rejected, 50)
assert.equal(normalized.account.username, 'a@b.com')

const store = new MailStore(directory)
await store.mutate(drafts => [{ id: 'd1', status: 'pending_review', subject: 'S', to: [], cc: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }])
const reloaded = new MailStore(directory)
assert.equal(reloaded.getDraft('d1').subject, 'S')

// 5. Review policy through the service (no credentials needed).
const service = new MailService({ get: () => undefined }, {})
service.store = store
await store.saveSettings(normalized)
assert.equal(service.reviewDecision([{ address: 'x@example.com' }]).required, false)
assert.equal(service.reviewDecision([{ address: 'x@sub.example.com' }]).required, false)
assert.equal(service.reviewDecision([{ address: 'test@example.com' }]).required, false)
assert.equal(service.reviewDecision([{ address: 'x@other.org' }]).required, true)
const contactView = match => service.contactView({
  id: 'trust-test', match, name: '', relationship: '', language: '', tone: '', notes: '',
  createdAt: '', updatedAt: '',
})
assert.equal(contactView('someone@example.com').trust, 'domain')
assert.equal(contactView('test@example.com').trust, 'address')
assert.equal(contactView('example.com').trust, 'domain')
assert.equal(contactView('sub.example.com').trust, 'domain')
assert.equal(contactView('other.org').trust, null)
store.getSettings().review.trustedDomains = ['boss@other.org']
assert.equal(contactView('boss@other.org').trust, 'address')
assert.equal(contactView('other.org').trust, null)
assert.equal(contactView('sub.other.org').trust, null)
assert.equal(service.reviewDecision([{ address: 'BOSS@other.org' }]).required, false)
assert.equal(service.reviewDecision([{ address: 'other@other.org' }]).required, true)
store.getSettings().review.mode = 'always'
assert.equal(service.reviewDecision([{ address: 'x@example.com' }]).required, true)
store.getSettings().review.mode = 'never'
assert.equal(service.reviewDecision([{ address: 'x@other.org' }]).required, false)
assert.equal(service.reviewDecision([{ address: 'x@other.org' }], true).required, true)
assert.equal(service.reviewDecision([{ address: 'x@other.org' }], true).reason, 'Attachments require review')
assert.equal(service.reviewDecision([{ address: 'x@example.com' }], false, true).required, true)
assert.equal(service.reviewDecision([{ address: 'x@example.com' }], false, true).reason, 'Bcc recipients require review')

// 5b. Outgoing files are copied into the plugin store and verified at load time.
const sourceAttachment = path.join(directory, 'source-proposal.pdf')
fs.writeFileSync(sourceAttachment, attachmentBytes)
const storedAttachments = await service.prepareOutgoingAttachments([sourceAttachment], 'd-attach')
assert.equal(storedAttachments.length, 1)
assert.equal(storedAttachments[0].filename, 'source-proposal.pdf')
assert.equal(storedAttachments[0].contentType, 'application/pdf')
assert.ok(storedAttachments[0].path.startsWith(path.join(store.directory, 'outgoing', 'd-attach')))
fs.rmSync(sourceAttachment)
const loadedAttachments = await service.loadOutgoingAttachments({ attachments: storedAttachments })
assert.equal(loadedAttachments.length, 1)
assert.deepEqual(loadedAttachments[0].content, attachmentBytes)

// 6. Contact profiles: exact address wins over domain and longest domain wins.
const domainContact = await service.saveContact({
  match: 'client.com',
  name: 'Client Corp',
  relationship: 'client organization',
  language: 'pl',
  tone: 'formal',
})
const exactContact = await service.saveContact({
  match: 'anna@client.com',
  name: 'Anna',
  relationship: 'client',
  language: 'pl',
  tone: 'concise',
  notes: 'CFO; confirm deadlines.',
})
assert.equal(service.resolveContact('anna@client.com').matchedBy, 'exact')
assert.equal(service.resolveContact('anna@client.com').contact.name, 'Anna')
assert.equal(service.resolveContact('other@client.com').matchedBy, 'domain')
assert.equal(service.resolveContact('anna@sub.client.com').matchedBy, 'domain')
assert.equal(service.resolveContact('anna@other.com'), null)
const updated = await service.saveContact({ id: exactContact.id, match: 'anna@client.com', name: 'Anna K.', relationship: 'client' })
assert.equal(updated.name, 'Anna K.')
await assert.rejects(() => service.saveContact({ match: 'not a domain' }), /Invalid contact domain/)
await assert.rejects(() => service.saveContact({ match: 'client.com' }), /already exists/)
await service.deleteContact(domainContact.id)
assert.deepEqual(service.listContactViews('anna').map(entry => entry.name), ['Anna K.'])
const rpcList = await service.handleRpc('contacts/list', { query: 'anna' })
assert.equal(rpcList.contacts.length, 1)
const rpcContact = await service.handleRpc('contacts/save', {
  match: 'rpc@client.com',
  name: 'RPC Contact',
  relationship: 'prospect',
})
assert.equal((await service.handleRpc('contacts/list')).contacts.length, 2)
await service.handleRpc('contacts/delete', { id: rpcContact.id })
assert.equal((await service.handleRpc('contacts/list')).contacts.length, 1)

const savedAttachments = await service.saveIncomingAttachments(99, [{
  filename: '../../evil.txt',
  contentType: 'text/plain',
  size: 5,
  content: Buffer.from('hello'),
}], '<test@example.com>')
assert.equal(savedAttachments[0].filename, 'evil.txt')
assert.equal(savedAttachments[0].skipped, false)
assert.equal(fs.readFileSync(savedAttachments[0].path, 'utf8'), 'hello')
assert.ok(savedAttachments[0].path.startsWith(directory))

// 9. Per-status retention keeps active drafts and caps sent/rejected history.
const retentionDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mail-retention-'))
const retentionSettings = normalizeSettings({
  ...normalized,
  retention: { sent: 1, rejected: 1 },
})
const retentionStore = new MailStore(retentionDirectory)
await retentionStore.saveSettings(retentionSettings)
const outgoing = path.join(retentionStore.directory, 'outgoing', 's1')
fs.mkdirSync(outgoing, { recursive: true })
fs.writeFileSync(path.join(outgoing, 'old.txt'), 'old')
const draftAt = (id, status, stamp) => ({
  id, status, subject: id, to: [], cc: [], createdAt: stamp, updatedAt: stamp,
})
await retentionStore.mutate(() => [
  draftAt('s1', 'sent', '2026-01-01T00:00:00.000Z'),
  draftAt('s2', 'sent', '2026-02-01T00:00:00.000Z'),
  draftAt('r1', 'rejected', '2026-01-01T00:00:00.000Z'),
  draftAt('r2', 'rejected', '2026-02-01T00:00:00.000Z'),
  draftAt('p1', 'pending_review', '2026-01-01T00:00:00.000Z'),
  { ...draftAt('a1', 'sent', '2025-01-01T00:00:00.000Z'), archivedAt: '2026-03-01T00:00:00.000Z' },
])
assert.deepEqual(retentionStore.listDrafts().map(draft => draft.id).sort(), ['a1', 'p1', 'r2', 's2'])
assert.equal(fs.existsSync(outgoing), false)
fs.rmSync(retentionDirectory, { recursive: true, force: true })

// 10. Legacy single-account data migrates into an opaque account without deleting originals.
const migrationDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mail-migration-'))
const legacyOutgoing = path.join(migrationDirectory, 'outgoing', 'legacy-draft')
fs.mkdirSync(legacyOutgoing, { recursive: true })
fs.writeFileSync(path.join(legacyOutgoing, 'contract.pdf'), 'legacy attachment')
fs.writeFileSync(path.join(migrationDirectory, 'settings.json'), JSON.stringify(normalized, null, 2))
fs.writeFileSync(path.join(migrationDirectory, 'drafts.json'), JSON.stringify({
  version: 1,
  drafts: [{
    id: 'legacy-draft',
    status: 'pending_review',
    subject: 'Legacy',
    to: [],
    cc: [],
    attachments: [{
      filename: 'contract.pdf',
      contentType: 'application/pdf',
      size: 17,
      path: path.join(legacyOutgoing, 'contract.pdf'),
      sha256: 'legacy',
    }],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }],
}, null, 2))
fs.writeFileSync(path.join(migrationDirectory, 'contacts.json'), JSON.stringify({
  version: 1,
  contacts: [{ id: 'legacy-contact', match: 'legacy@example.com', name: 'Legacy Contact' }],
}, null, 2))
fs.writeFileSync(path.join(migrationDirectory, 'watcher.json'), JSON.stringify({
  enabled: false,
  intervalSeconds: 60,
  lastUid: 42,
}, null, 2))

const migratedStore = new MailStore(migrationDirectory)
assert.match(migratedStore.getActiveAccountId(), /^acct-[a-f0-9]{12}$/)
assert.equal(migratedStore.resolveAccountId('default'), migratedStore.getActiveAccountId())
assert.equal(migratedStore.getSettings().account.address, 'a@b.com')
assert.equal(migratedStore.getDraft('legacy-draft').subject, 'Legacy')
assert.ok(migratedStore.getDraft('legacy-draft').attachments[0].path.startsWith(path.join(migratedStore.directory, 'outgoing')))
assert.equal(fs.readFileSync(migratedStore.getDraft('legacy-draft').attachments[0].path, 'utf8'), 'legacy attachment')
assert.equal(migratedStore.listContacts()[0].name, 'Legacy Contact')
assert.equal(migratedStore.getWatcher().lastUid, 42)
assert.ok(fs.existsSync(path.join(migrationDirectory, 'settings.json')))
assert.ok(fs.existsSync(path.join(migrationDirectory, 'outgoing', 'legacy-draft', 'contract.pdf')))
assert.equal(new MailStore(migrationDirectory).getAccounts().length, 1)
fs.rmSync(migrationDirectory, { recursive: true, force: true })

// 10b. A v2 registry that still contains the reserved "default" id is renamed once.
const legacyV2Directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mail-v2-default-'))
const legacyV2Account = path.join(legacyV2Directory, 'accounts', 'default')
fs.mkdirSync(legacyV2Account, { recursive: true })
fs.writeFileSync(path.join(legacyV2Account, 'settings.json'), JSON.stringify(normalized, null, 2))
fs.writeFileSync(path.join(legacyV2Directory, 'accounts.json'), JSON.stringify({
  version: 1,
  activeAccountId: 'default',
  accounts: [{ id: 'default', label: 'Migrated mailbox', createdAt: '2026-01-01T00:00:00.000Z' }],
}, null, 2))
const migratedV2 = new MailStore(legacyV2Directory)
assert.match(migratedV2.getActiveAccountId(), /^acct-[a-f0-9]{12}$/)
assert.equal(migratedV2.resolveAccountId('default'), migratedV2.getActiveAccountId())
assert.equal(migratedV2.getSettings().account.address, 'a@b.com')
assert.equal(migratedV2.credentialMigrations.length, 1)
assert.equal(migratedV2.credentialMigrations[0].from, 'mail-plugin/default')
assert.ok(migratedV2.credentialMigrations[0].to.startsWith('mail-plugin/acct-'))
assert.equal(JSON.parse(fs.readFileSync(path.join(legacyV2Directory, 'accounts.json'), 'utf8')).version, 2)
assert.equal(fs.existsSync(path.join(legacyV2Directory, 'accounts', 'default')), false)
fs.rmSync(legacyV2Directory, { recursive: true, force: true })

// 11. Multiple account directories and active-account switching.
const multiDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mail-accounts-'))
const multiStore = new MailStore(multiDirectory)
assert.equal(multiStore.credentialKey, `mail-plugin/${multiStore.getActiveAccountId()}`)
const homeAccount = await multiStore.createAccount('Home')
assert.match(homeAccount.id, /^acct-[a-f0-9]{12}$/)
assert.equal(multiStore.getAccounts().length, 2)
const homeStore = new MailStore(multiDirectory, homeAccount.id)
assert.equal(homeStore.credentialKey, `mail-plugin/${homeAccount.id}`)
assert.equal(homeStore.getSettings().account.name, 'Home')
assert.equal(homeStore.getSettings().account.address, '')
await multiStore.setActiveAccount(homeAccount.id)
assert.equal(new MailStore(multiDirectory).getActiveAccountId(), homeAccount.id)
const unicodeAccount = await multiStore.createAccount('Żółciński Sławuś')
assert.equal(unicodeAccount.label, 'Żółciński Sławuś')
assert.match(unicodeAccount.id, /^acct-[a-f0-9]{12}$/)
await multiStore.deleteAccount(unicodeAccount.id)
assert.equal(fs.existsSync(path.join(multiDirectory, 'accounts', unicodeAccount.id)), false)
assert.equal(multiStore.getAccounts().some(account => account.id === unicodeAccount.id), false)
await multiStore.deleteAccount(homeAccount.id)
await assert.rejects(() => multiStore.deleteAccount(multiStore.getActiveAccountId()), /At least one mail account/)
fs.rmSync(multiDirectory, { recursive: true, force: true })

// 12. Tools expose an optional account selector and resolve an account-scoped service.
const toolDefs = service.tools()
assert.equal(toolDefs.find(tool => tool.name === 'mail_list').parameters.properties.account.type, 'string')
assert.equal(toolDefs.find(tool => tool.name === 'mail_compose').parameters.required.includes('subject'), true)
const toolAccount = await service.store.createAccount('Tool account')
const toolService = service.forAccount(toolAccount.id)
assert.equal(toolService.store.getSettings().account.name, 'Tool account')
assert.equal(toolService.store.getActiveAccountId(), toolAccount.id)

// 13. Account session creation via the AgentFactory seam.
const sessionDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mail-session-'))
const liveAgents = new Map()
let createdSessionOptions
let createdVia = ''
const fakeCtx = {
  get(name) {
    if (name === 'agents') return {
      get: id => liveAgents.get(id),
      create: async options => {
        createdVia = 'agents'
        createdSessionOptions = options
        const handle = { agent: { id: options.sessionId }, dispose: async () => {} }
        liveAgents.set(options.sessionId, handle.agent)
        return handle
      },
    }
    if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'test-provider', model: 'test-model' }) }
    if (name === 'agentLoop') {
      return {
        createAgent: async (_ctx, options) => {
          createdVia = 'agentLoop'
          createdSessionOptions = options
          const handle = { agent: { id: options.sessionId }, dispose: async () => {} }
          liveAgents.set(options.sessionId, handle.agent)
          return handle
        },
      }
    }
    return undefined
  },
}
const sessionService = new MailService(fakeCtx, {})
sessionService.store = new MailStore(sessionDirectory)
const createdSession = await sessionService.ensureAccountSession(sessionService.store.getActiveAccountId())
assert.equal(createdSession.created, true)
assert.equal(createdVia, 'agents')
assert.equal(createdSessionOptions.agentOptions.provider, 'test-provider')
assert.equal(createdSessionOptions.agentOptions.model, 'test-model')
assert.equal(sessionService.store.getAccounts()[0].sessionId, createdSession.sessionId)
const existingSession = await sessionService.ensureAccountSession(sessionService.store.getActiveAccountId())
assert.equal(existingSession.created, false)
assert.equal(existingSession.sessionId, createdSession.sessionId)
fs.rmSync(sessionDirectory, { recursive: true, force: true })

// 14. DSH 0.4 workspaces expose their directory through the default environment.
const workspaceCtx = {
  get(name) {
    if (name !== 'workspaceRegistry') return undefined
    return {
      environments: { mainDirectory: id => id === 'env-1' ? '/home/rzakb/default-workspace' : undefined },
      list: () => [{ id: 'ws-1', title: 'Default', defaultEnvironmentId: 'env-1' }],
    }
  },
}
const workspaceService = new MailService(workspaceCtx, {})
assert.deepEqual(workspaceService.workspacesView(), {
  workspaces: [{ id: 'ws-1', path: '/home/rzakb/default-workspace', title: 'Default' }],
})
assert.equal(workspaceService.workspaceDirectory({ id: 'ws-1', defaultEnvironmentId: 'env-1' }), '/home/rzakb/default-workspace')
assert.equal(workspaceService.workspaceDirectory({ path: '/legacy/workspace' }), '/legacy/workspace')
assert.equal((await workspaceService.sessionWorkspace()).id, 'ws-1')

fs.rmSync(directory, { recursive: true, force: true })
console.log('All mail plugin smoke tests passed')
