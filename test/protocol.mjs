import assert from 'node:assert/strict'
import net from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ImapClient } from '../lib/imap.js'
import { SmtpClient } from '../lib/smtp.js'
import { MailStore } from '../lib/store.js'
import { MailService } from '../lib/service.js'

/** Fail on any undefined member, which the tool output contract rejects. */
function assertNoUndefined(value, path = 'value') {
  if (value === undefined) throw new Error(`${path} is undefined`)
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoUndefined(item, `${path}[${index}]`))
  } else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) assertNoUndefined(item, `${path}.${key}`)
  }
}

const SAMPLE = [
  'From: Alice <alice@partner.org>',
  'To: me@example.com',
  'Subject: Quarterly plan',
  'Date: Wed, 12 Nov 2026 09:30:00 +0000',
  'Message-ID: <source@partner.org>',
  'References: <root@partner.org>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="outer"',
  '',
  '--outer',
  'Content-Type: multipart/alternative; boundary="b"',
  '',
  '--b',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Could you confirm the plan?',
  '--b',
  'Content-Type: text/html; charset=utf-8',
  '',
  '<p>Could you <strong>confirm</strong> the plan?</p>',
  '--b--',
  '--outer',
  'Content-Type: text/plain; name="plan.txt"',
  'Content-Disposition: attachment; filename="plan.txt"',
  'Content-Transfer-Encoding: base64',
  '',
  Buffer.from('plan contents').toString('base64'),
  '--outer--',
  '',
].join('\r\n')

/** Minimal IMAP server for the client's command subset. */
function startImap() {
  const server = net.createServer(socket => {
    socket.setEncoding('utf8')
    let buffer = ''
    let awaitingAuth = false
    let append = null
    socket.write('* OK mock IMAP ready\r\n')
    socket.on('data', chunk => {
      buffer += chunk
      for (;;) {
        if (append !== null) {
          if (buffer.length < append.length + 2) return
          buffer = buffer.slice(append.length + 2)
          socket.write(`${append.tag} OK appended\r\n`)
          append = null
          continue
        }
        if (awaitingAuth) {
          const end = buffer.indexOf('\r\n')
          if (end < 0) return
          buffer = buffer.slice(end + 2)
          awaitingAuth = false
          socket.write('M1 OK authenticated\r\n')
          continue
        }
        const end = buffer.indexOf('\r\n')
        if (end < 0) return
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        const [tag, ...rest] = line.split(' ')
        const command = rest.join(' ').toUpperCase()
        if (command.startsWith('AUTHENTICATE')) {
          socket.write('+ \r\n')
          awaitingAuth = true
        } else if (command.startsWith('SELECT')) {
          socket.write('* 2 EXISTS\r\n')
          socket.write(`${tag} OK [READ-WRITE] selected\r\n`)
        } else if (command.startsWith('STATUS')) {
          socket.write('* STATUS INBOX (MESSAGES 2 UIDNEXT 13)\r\n')
          socket.write(`${tag} OK status done\r\n`)
        } else if (command.startsWith('UID SEARCH')) {
          socket.write(command.includes('UNSEEN') ? '* SEARCH 12\r\n' : '* SEARCH 12 11\r\n')
          socket.write(`${tag} OK search done\r\n`)
        } else if (command.startsWith('UID FETCH 12,11')) {
          for (const uid of [12, 11]) {
            const flags = uid === 11 ? '\\Seen' : ''
            socket.write(`* ${uid} FETCH (UID ${uid} FLAGS (${flags}) INTERNALDATE "12-Nov-2026 09:30:00 +0000" BODY[]<0> {${Buffer.byteLength(SAMPLE)}}\r\n`)
            socket.write(SAMPLE)
            socket.write(')\r\n')
          }
          socket.write(`${tag} OK fetch done\r\n`)
        } else if (command.startsWith('UID FETCH 12')) {
          socket.write(`* 2 FETCH (UID 12 FLAGS (\\Seen) BODY[] {${Buffer.byteLength(SAMPLE)}}\r\n`)
          socket.write(SAMPLE)
          socket.write(')\r\n')
          socket.write(`${tag} OK fetch done\r\n`)
        } else if (command.startsWith('UID STORE')) {
          socket.write(`${tag} OK stored\r\n`)
        } else if (command.startsWith('APPEND')) {
          const match = /\{(\d+)\}$/.exec(command)
          append = { length: match ? Number(match[1]) : 0, tag }
          socket.write('+ go ahead\r\n')
        } else if (command.startsWith('LOGOUT')) {
          socket.write('* BYE\r\n')
          socket.write(`${tag} OK bye\r\n`)
        } else {
          socket.write(`${tag} BAD unknown\r\n`)
        }
      }
    })
  })
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })))
}

/** Minimal SMTP server that accepts one transaction. */
function startSmtp() {
  const captured = []
  const server = net.createServer(socket => {
    socket.setEncoding('utf8')
    let buffer = ''
    let dataMode = false
    let data = ''
    socket.write('220 mock SMTP\r\n')
    socket.on('data', chunk => {
      buffer += chunk
      for (;;) {
        if (dataMode) {
          const end = buffer.indexOf('\r\n.\r\n')
          if (end < 0) return
          data += buffer.slice(0, end)
          buffer = buffer.slice(end + 5)
          captured.push(data)
          data = ''
          dataMode = false
          socket.write('250 queued\r\n')
          continue
        }
        const end = buffer.indexOf('\r\n')
        if (end < 0) return
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        const upper = line.toUpperCase()
        if (upper.startsWith('EHLO')) socket.write('250-mock\r\n250-AUTH PLAIN LOGIN\r\n250 OK\r\n')
        else if (upper.startsWith('AUTH PLAIN')) socket.write('235 authenticated\r\n')
        else if (upper.startsWith('MAIL FROM')) socket.write('250 ok\r\n')
        else if (upper.startsWith('RCPT TO')) socket.write('250 ok\r\n')
        else if (upper === 'DATA') { dataMode = true; socket.write('354 send data\r\n') }
        else if (upper === 'QUIT') { socket.write('221 bye\r\n'); socket.end() }
        else socket.write('250 ok\r\n')
      }
    })
  })
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, captured })))
}

const imap = await startImap()
const smtp = await startSmtp()
try {
  // Direct IMAP client.
  const client = await ImapClient.connect({
    host: '127.0.0.1', port: imap.port, security: 'none',
    username: 'me@example.com', password: 'secret', folder: 'INBOX',
  })
  await client.select('INBOX')
  assert.equal(await client.uidNext('INBOX'), 13)
  assert.deepEqual(await client.search({ sinceDays: 30 }), [12, 11])
  const summaries = await client.fetchSummaries([12, 11])
  assert.equal(summaries.length, 2)
  assert.equal(summaries[0].subject, 'Quarterly plan')
  const full = await client.fetchMessage(12)
  assert.match(full.text, /confirm the plan/)
  assert.match(full.html, /<strong>confirm<\/strong>/)
  assert.match(full.references, /root@partner.org/)
  await client.logout()

  // Direct SMTP client.
  const smtpClient = await SmtpClient.connect({
    host: '127.0.0.1', port: smtp.port, security: 'none',
    username: 'me@example.com', password: 'secret',
  })
  const raw = 'From: me@example.com\r\nTo: alice@partner.org\r\nSubject: Test\r\n\r\n.line one\r\nbody\r\n'
  await smtpClient.send('me@example.com', ['alice@partner.org'], raw)
  await smtpClient.quit()
  assert.equal(smtp.captured.length, 1)
  assert.match(smtp.captured[0], /^\.\.line one/m)

  // Full service: list, read, draft, review decision.
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mail-proto-'))
  const store = new MailStore(directory)
  await store.saveSettings({
    account: {
      address: 'me@example.com', name: 'Me', username: 'me@example.com',
      imapHost: '127.0.0.1', imapPort: imap.port, imapSecurity: 'none',
      smtpHost: '127.0.0.1', smtpPort: smtp.port, smtpSecurity: 'none',
      folder: 'INBOX', sentFolder: 'Sent',
    },
    review: { mode: 'allowlist', trustedDomains: ['example.com'] },
  })
  const fakeCtx = {
    get(name) {
      if (name === 'credentials') {
        return {
          async readRecord() { return { kind: 'grant', payload: { password: 'secret' } } },
          async modifyRecord() {},
          async deleteRecord() {},
        }
      }
      return undefined
    },
  }
  const service = new MailService(fakeCtx, {})
  service.store = store
  const initialPing = await service.handleRpc('status')
  assert.equal(initialPing.configured, true)
  const tested = await service.handleRpc('settings/test', {
    account: { ...store.getSettings().account },
    password: '',
  })
  assert.equal(tested.imap.ok, true)
  assert.equal(tested.smtp.ok, true)
  const saved = await service.handleRpc('settings/save', {
    account: { ...store.getSettings().account },
    review: { mode: 'always', trustedDomains: ['partner.org'] },
    password: '',
  })
  assert.equal(saved.review.mode, 'always')
  assert.deepEqual(saved.review.trustedDomains, ['partner.org'])

  // Attachment review policy: trusted accepts domains, exact requires full addresses.
  const policyService = new MailService({}, {})
  const decideAttachments = (policy, addresses, mode = 'allowlist', hasBcc = false) => {
    policyService.store = {
      getSettings: () => ({
        review: {
          mode,
          attachmentPolicy: policy,
          trustedDomains: ['client.com', 'boss@client.com'],
        },
      }),
    }
    return policyService.reviewDecision(addresses, true, hasBcc)
  }
  assert.equal(decideAttachments('trusted', [{ address: 'a@client.com' }, { address: 'boss@client.com' }]).required, false)
  const exactDenied = decideAttachments('exact', [{ address: 'a@client.com' }, { address: 'boss@client.com' }])
  assert.equal(exactDenied.required, true)
  assert.match(exactDenied.reason, /a@client\.com/)
  assert.equal(decideAttachments('exact', [{ address: 'boss@client.com' }]).required, false)
  assert.equal(decideAttachments('trusted', [{ address: 'outsider@other.com' }]).required, true)
  assert.equal(decideAttachments('trusted', [{ address: 'boss@client.com' }], 'allowlist', true).required, true)
  assert.equal(decideAttachments('trusted', [{ address: 'boss@client.com' }], 'always').required, true)

  // Watcher: a new unseen UID wakes the recorded root session exactly once.
  const notified = []
  const fakeAgent = {
    session: { id: 'session-1' },
    status: 'idle',
    followup(message) { notified.push(message) },
    steer(message) { notified.push(message) },
  }
  const watchCtx = {
    get(name) {
      if (name === 'credentials') return fakeCtx.get('credentials')
      if (name === 'agents') {
        return {
          get: id => (id === 'session-1' ? fakeAgent : undefined),
          list: () => [fakeAgent],
        }
      }
      return undefined
    },
  }
  const watcher = new MailService(watchCtx, {})
  watcher.store = store
  await store.saveWatcher({ enabled: true, lastUid: 11 })
  const pass = await watcher.pollMailbox()
  assert.equal(pass.new, 1)
  assert.deepEqual(pass.uids, [12])
  assert.match(notified[0].content[0].text, /UIDs: 12/)
  assert.equal(store.getWatcher().lastUid, 12)
  assert.equal(store.getWatcher().targetSessionId, 'session-1')
  await store.saveWatcher({ enabled: false })

  await store.saveWatcher({ enabled: true, lastUid: 10, includeRead: true })
  const priority = await watcher.pollMailbox()
  assert.equal(priority.new, 2)
  assert.deepEqual(priority.uids, [12, 11])
  assert.match(notified.at(-1).content[0].text, /Unread UIDs: 12/)
  assert.match(notified.at(-1).content[0].text, /Other new UIDs: 11/)
  await store.saveWatcher({ enabled: true, lastUid: 10, includeRead: false })
  const unreadOnly = await watcher.pollMailbox()
  assert.equal(unreadOnly.new, 1)
  assert.deepEqual(unreadOnly.uids, [12])
  await store.saveWatcher({ enabled: false })

  await watcher.saveWatcher({ enabled: false, intervalSeconds: 60, includeRead: false })
  assert.equal(store.getWatcher().includeRead, false)
  await watcher.saveWatcher({ enabled: false, intervalSeconds: 60, includeRead: true })
  assert.equal(store.getWatcher().includeRead, true)

  await service.saveContact({
    match: 'partner.org',
    name: 'Partner Org',
    relationship: 'client',
    language: 'en',
    tone: 'formal',
  })
  const listed = await service.listMessages({ limit: 2 })
  assert.equal(listed.messages.length, 2)
  assert.equal(listed.messages[0].from, 'Alice <alice@partner.org>')
  assert.equal(listed.messages[0].contact.name, 'Partner Org')
  const read = await service.readMessage({ uid: 12 })
  assert.match(read.text, /confirm the plan/)
  assert.equal(read.contact.relationship, 'client')
  const savedRead = await service.readMessage({ uid: 12, saveAttachments: true })
  assert.equal(savedRead.attachments.length, 1)
  assert.equal(savedRead.attachments[0].filename, 'plan.txt')
  assert.equal(savedRead.attachments[0].skipped, false)
  assert.equal(fs.readFileSync(savedRead.attachments[0].path, 'utf8'), 'plan contents')
  const reply = await service.createReply({
    uid: 12,
    html: '<p>Confirmed, thank you.</p>',
    text: 'Confirmed, thank you.',
  })
  assert.equal(reply.reviewRequired, true)
  assert.equal(reply.status, 'pending_review')
  assert.equal(service.draftDetail(reply.draftId).approval, null)
  assert.equal(reply.contact.name, 'Partner Org')
  assert.equal(reply.recipientContacts[0].address, 'alice@partner.org')
  assert.equal(reply.recipientContacts[0].contact.relationship, 'client')

  const thread = await service.readThread(12)
  assert.equal(thread.rootId, '<root@partner.org>')
  assert.equal(thread.source.text.includes('confirm the plan'), true)
  assert.equal(thread.messages.some(message => message.isSource && message.uid === 12), true)
  assert.equal(await service.readThread(12), thread)
  const draftThread = await service.handleRpc('draft/thread', { id: reply.draftId })
  assert.equal(draftThread.source.text.includes('confirm the plan'), true)
  assert.equal(draftThread.thread.messages.some(message => message.isSource), true)
  const threadMessage = await service.handleRpc('thread/message', { folder: 'INBOX', uid: 12 })
  assert.equal(threadMessage.text.includes('confirm the plan'), true)
  assert.equal(await service.handleRpc('thread/message', { folder: 'INBOX', uid: 12 }), threadMessage)
  const threadTool = service.tools().find(tool => tool.name === 'mail_thread')
  const toolThread = await threadTool.execute(
    { uid: 12 },
    { agent: undefined, signal: new AbortController().signal },
  )
  assert.equal(toolThread.rootId, '<root@partner.org>')
  assert.ok(toolThread.source.preview.length > 0)

  await store.mutate(drafts => drafts.map(entry =>
    entry.id === reply.draftId ? { ...entry, ownerSessionId: 'session-1' } : entry))
  const revisionRequest = await watcher.requestRevision(reply.draftId, 'Add an example.')
  assert.equal(revisionRequest.revision.status, 'requested')
  assert.match(notified.at(-1).content[0].text, /Add an example\./)
  assert.deepEqual(notified.at(-1).source, { kind: 'user' })
  const revised = await watcher.updateDraftContent({
    draftId: reply.draftId,
    html: '<p>Confirmed with an example.</p>',
  })
  assert.equal(revised.html, '<p>Confirmed with an example.</p>')
  assert.equal(revised.revision.status, 'ready')
  assert.equal(revised.revision.count, 1)
  assert.equal(store.getDraft(reply.draftId).status, 'pending_review')

  const pendingList = await service.handleRpc('drafts/list')
  assert.equal(pendingList.pending.length, 1)
  assert.ok(Array.isArray(pendingList.approved))
  assert.ok(Array.isArray(pendingList.rejected))
  const edited = await service.handleRpc('draft/update', {
    id: reply.draftId,
    html: '<p>Confirmed and updated.</p>',
    subject: 'Re: Quarterly plan (updated)',
  })
  assert.equal(edited.subject, 'Re: Quarterly plan (updated)')
  assert.match(edited.html, /updated/)
  assert.equal(service.store.getDraft(reply.draftId).sourceSubject, 'Quarterly plan')
  await assert.rejects(() => service.sendDraftById(reply.draftId), /needs the user’s review/)
  const approved = await service.approveDraft(reply.draftId)
  assertNoUndefined(approved)
  assert.equal(smtp.captured.length, 2)
  assert.match(smtp.captured[1], /multipart\/alternative/)
  assert.match(smtp.captured[1], /In-Reply-To: <source@partner.org>/)
  const sent = service.store.getDraft(reply.draftId)
  assert.equal(sent.status, 'sent')
  assertNoUndefined(await service.status())
  assertNoUndefined(service.draftSummaries())

  // Attachments force review even for a trusted recipient and travel as multipart/mixed.
  const attachmentPath = path.join(directory, 'attachment.txt')
  fs.writeFileSync(attachmentPath, 'hello attachment\n')
  const attachmentReply = await service.createReply({
    uid: 12,
    html: '<p>With attachment.</p>',
    attachments: [attachmentPath],
  })
  assert.equal(attachmentReply.reviewRequired, true)
  assert.equal(attachmentReply.attachments.length, 1)
  assert.equal(attachmentReply.attachments[0].filename, 'attachment.txt')
  assert.equal(service.store.getDraft(attachmentReply.draftId).status, 'pending_review')
  const attachmentApproved = await service.approveDraft(attachmentReply.draftId)
  assert.equal(attachmentApproved.sent, true)
  assert.equal(smtp.captured.length, 3)
  assert.match(smtp.captured[2], /multipart\/mixed/)
  assert.match(smtp.captured[2], /Content-Disposition: attachment; filename="attachment.txt"/)
  assert.match(smtp.captured[2], /aGVsbG8gYXR0YWNobWVudAo=/)

  // Reusing a sent draft creates a new pending review draft and copies its attachment.
  const reused = await service.reuseSentDraft(attachmentReply.draftId)
  assert.notEqual(reused.id, attachmentReply.draftId)
  assert.equal(reused.status, 'pending_review')
  assert.equal(reused.inReplyTo, null)
  assert.equal(reused.attachments.length, 1)
  assert.equal(reused.attachments[0].filename, 'attachment.txt')
  assert.match(reused.html, /With attachment/)
  assert.equal(reused.sentAt, null)
  await service.rejectDraft(reused.id)

  // Bcc is hidden, forces review, and is absent from message headers.
  const bccReply = await service.createReply({
    uid: 12,
    html: '<p>Hidden copy.</p>',
    bcc: ['hidden@partner.org'],
  })
  assert.equal(bccReply.reviewRequired, true)
  assert.equal(bccReply.reviewReason, 'Bcc recipients require review')
  assert.deepEqual(bccReply.bcc, ['hidden@partner.org'])
  const bccDetail = service.draftDetail(bccReply.draftId)
  assert.deepEqual(bccDetail.bcc.map(entry => entry.address), ['hidden@partner.org'])
  assert.equal(bccDetail.to.some(entry => entry.address === 'hidden@partner.org'), false)
  assert.equal(bccDetail.cc.some(entry => entry.address === 'hidden@partner.org'), false)
  const bccSent = await service.approveDraft(bccReply.draftId)
  assert.equal(bccSent.sent, true)
  assert.doesNotMatch(smtp.captured.at(-1), /^Bcc:/m)

  // A review draft can promote its source sender to an exact contact profile.
  const sourceContact = await service.addDraftSenderContact(bccReply.draftId)
  assert.equal(sourceContact.match, 'alice@partner.org')
  assert.equal(sourceContact.name, 'Alice')
  assert.equal(service.draftDetail(bccReply.draftId).sourceContactExact, true)
  assert.equal((await service.addDraftSenderContact(bccReply.draftId)).id, sourceContact.id)

  // A new message creates its own thread and always waits for review.
  const newThread = await service.createNewThread({
    to: ['bob@partner.org'],
    cc: ['ops@partner.org'],
    subject: 'Separate topic',
    html: '<p>A separate message.</p>',
    contextUid: 12,
  })
  assert.equal(newThread.kind, 'new')
  assert.equal(newThread.status, 'pending_review')
  assert.equal(newThread.reviewRequired, true)
  assert.equal(newThread.reviewReason, 'New messages require review')
  assert.equal(newThread.context.subject, 'Quarterly plan')
  const newDetail = service.draftDetail(newThread.draftId)
  assert.equal(newDetail.kind, 'new')
  assert.equal(newDetail.inReplyTo, null)
  assert.equal(newDetail.references, '')
  assert.equal(newDetail.sourceUid, null)
  await service.rejectDraft(newThread.draftId)
  const sentNewThread = await service.createNewThread({
    to: ['bob@partner.org'],
    subject: 'Fresh conversation',
    html: '<p>No thread references.</p>',
  })
  const approvedNewThread = await service.approveDraft(sentNewThread.draftId)
  assert.equal(approvedNewThread.sent, true)
  const newRaw = smtp.captured.at(-1)
  assert.doesNotMatch(newRaw, /^In-Reply-To:/m)
  assert.doesNotMatch(newRaw, /^References:/m)

  // Sent history can be archived, restored, and removed locally.
  const archived = await service.archiveDraft(bccReply.draftId)
  assert.ok(archived.archivedAt)
  const archivedList = await service.handleRpc('drafts/list')
  assert.equal(archivedList.recent.some(entry => entry.id === bccReply.draftId), false)
  assert.equal(archivedList.archivedSent.some(entry => entry.id === bccReply.draftId), true)
  const restored = await service.restoreDraft(bccReply.draftId)
  assert.equal(restored.archivedAt, null)
  await service.archiveDraft(bccReply.draftId)
  await service.removeHistoryDraft(bccReply.draftId)
  assert.equal(service.store.getDraft(bccReply.draftId), undefined)

  // An auto-approved attachment may be sent without a second review gate.
  const originalPolicy = store.getSettings()
  await store.saveSettings({
    ...originalPolicy,
    review: {
      ...originalPolicy.review,
      mode: 'allowlist',
      attachmentPolicy: 'trusted',
      trustedDomains: ['partner.org'],
    },
  })
  const autoAttachment = await service.createReply({
    uid: 12,
    html: '<p>Auto-approved attachment.</p>',
    attachments: [attachmentPath],
  })
  assert.equal(autoAttachment.reviewRequired, false)
  assert.equal(service.store.getDraft(autoAttachment.draftId).approval, 'auto')
  const sendTool = service.tools().find(tool => tool.name === 'mail_send')
  const toolSent = await sendTool.execute(
    { draftId: autoAttachment.draftId },
    { agent: undefined, signal: new AbortController().signal },
  )
  assert.equal(toolSent.sent, true)
  assert.match(smtp.captured.at(-1), /Content-Type: multipart\/mixed/)
  const pendingAttachment = await service.createReply({
    uid: 12,
    to: ['outsider@other.org'],
    html: '<p>Untrusted attachment.</p>',
    attachments: [attachmentPath],
  })
  assert.equal(pendingAttachment.reviewRequired, true)
  await assert.rejects(
    () => sendTool.execute(
      { draftId: pendingAttachment.draftId },
      { agent: undefined, signal: new AbortController().signal },
    ),
    /needs the user’s review/,
  )
  await service.rejectDraft(pendingAttachment.draftId)
  await store.saveSettings(originalPolicy)

  // Settings round-trip: every browser field must survive service save and status read.
  const originalWatcher = store.getWatcher()
  const savedSettings = await service.handleRpc('settings/save', {
    account: originalPolicy.account,
    review: {
      mode: 'allowlist',
      attachmentPolicy: 'exact',
      trustedDomains: ['partner.org'],
    },
    retention: { sent: 7, rejected: 3 },
    watcher: { enabled: false, intervalSeconds: 120, includeRead: false },
    password: '',
  })
  assert.equal(savedSettings.review.attachmentPolicy, 'exact')
  assert.deepEqual(savedSettings.retention, { sent: 7, rejected: 3 })
  assert.equal(savedSettings.watcher.includeRead, false)
  const diskSettings = JSON.parse(fs.readFileSync(path.join(store.directory, 'settings.json'), 'utf8'))
  assert.equal(diskSettings.review.attachmentPolicy, 'exact')
  assert.deepEqual(diskSettings.retention, { sent: 7, rejected: 3 })
  const diskWatcher = JSON.parse(fs.readFileSync(path.join(store.directory, 'watcher.json'), 'utf8'))
  assert.equal(diskWatcher.includeRead, false)
  await store.saveSettings(originalPolicy)
  await store.saveWatcher(originalWatcher)

  // Account creation and switching rebind the account-scoped store.
  const accountDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mail-accounts-protocol-'))
  const accountService = new MailService({ get: () => undefined }, {})
  accountService.store = new MailStore(accountDirectory)
  const createdAccount = await accountService.createAccount('Home')
  assert.match(createdAccount.accountId, /^acct-[a-f0-9]{12}$/)
  assert.equal(createdAccount.account.name, 'Home')
  assert.equal(createdAccount.accounts.length, 2)
  assert.equal(typeof createdAccount.accounts[0].address, 'string')
  const firstAccountId = createdAccount.accounts[0].id
  const switchedStatus = await accountService.switchAccount(firstAccountId)
  assert.equal(switchedStatus.accountId, firstAccountId)
  assert.equal(switchedStatus.accounts.length, 2)
  fs.rmSync(accountDirectory, { recursive: true, force: true })

  fs.rmSync(directory, { recursive: true, force: true })
  console.log('IMAP/SMTP integration tests passed')
} finally {
  imap.server.close()
  smtp.server.close()
}
