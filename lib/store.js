/** Durable JSON storage for mailbox settings and reply drafts. */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'

const SECURITY = new Set(['tls', 'starttls', 'none'])
const REVIEW_MODES = new Set(['always', 'allowlist', 'never'])
const ATTACHMENT_POLICIES = new Set(['always', 'trusted', 'exact'])
const ACCOUNTS_VERSION = 2
const ACCOUNT_ID_PATTERN = /^acct-[a-f0-9]{12}$/

/** Generate a stable, opaque account id that never derives from user text. */
function newAccountId() {
  return `acct-${randomUUID().replace(/-/g, '').slice(0, 12)}`
}

/** Credential-store key for one account. Both segments must stay slash-free. */
export function credentialKeyFor(accountId) {
  return `mail-plugin/${accountId}`
}

/** Default settings used before the user configures a mailbox. */
export function defaultSettings() {
  return {
    version: 1,
    account: {
      address: '',
      name: '',
      username: '',
      imapHost: '',
      imapPort: 993,
      imapSecurity: 'tls',
      smtpHost: '',
      smtpPort: 465,
      smtpSecurity: 'tls',
      folder: 'INBOX',
      sentFolder: 'Sent',
    },
    review: {
      mode: 'allowlist',
      attachmentPolicy: 'always',
      trustedDomains: [],
    },
    retention: {
      sent: 100,
      rejected: 50,
    },
    updatedAt: null,
  }
}

function cleanText(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback
}

/** Normalize one trusted entry: a domain or an exact mailbox address. */
export function normalizeTrustEntry(value) {
  let text = cleanText(value).toLowerCase()
  if (text.startsWith('mailto:')) text = text.slice('mailto:'.length)
  if (text.startsWith('@')) text = text.slice(1)
  return text
}

function cleanPort(value, fallback) {
  const port = Number(value)
  return Number.isInteger(port) && port > 0 && port < 65_536 ? port : fallback
}

function cleanSecurity(value, fallback) {
  return SECURITY.has(value) ? value : fallback
}

function cleanRetention(value, fallback) {
  const count = Number(value)
  return Number.isInteger(count) && count >= 0 && count <= 1_000 ? count : fallback
}

/** Validate and normalize a settings document. */
export function normalizeSettings(input) {
  const base = defaultSettings()
  const account = input?.account ?? {}
  const review = input?.review ?? {}
  const retention = input?.retention ?? {}
  const address = cleanText(account.address)
  const username = cleanText(account.username) || address
  const domains = Array.isArray(review.trustedDomains)
    ? review.trustedDomains.map(domain => normalizeTrustEntry(domain)).filter(Boolean)
    : []
  return {
    version: 1,
    account: {
      address,
      name: cleanText(account.name),
      username,
      imapHost: cleanText(account.imapHost),
      imapPort: cleanPort(account.imapPort, base.account.imapPort),
      imapSecurity: cleanSecurity(account.imapSecurity, base.account.imapSecurity),
      smtpHost: cleanText(account.smtpHost),
      smtpPort: cleanPort(account.smtpPort, base.account.smtpPort),
      smtpSecurity: cleanSecurity(account.smtpSecurity, base.account.smtpSecurity),
      folder: cleanText(account.folder) || base.account.folder,
      sentFolder: cleanText(account.sentFolder) || base.account.sentFolder,
    },
    review: {
      mode: REVIEW_MODES.has(review.mode) ? review.mode : base.review.mode,
      attachmentPolicy: ATTACHMENT_POLICIES.has(review.attachmentPolicy)
        ? review.attachmentPolicy
        : base.review.attachmentPolicy,
      trustedDomains: [...new Set(domains)],
    },
    retention: {
      sent: cleanRetention(retention.sent, base.retention.sent),
      rejected: cleanRetention(retention.rejected, base.retention.rejected),
    },
    updatedAt: typeof input?.updatedAt === 'string' ? input.updatedAt : null,
  }
}

/** Default background-watcher state. */
export function defaultWatcher() {
  return {
    enabled: false,
    intervalSeconds: 60,
    includeRead: true,
    lastUid: null,
    lastCheckAt: null,
    lastError: null,
    targetSessionId: null,
  }
}

/** Validate and normalize watcher state. */
export function normalizeWatcher(input) {
  const base = defaultWatcher()
  const interval = Number(input?.intervalSeconds)
  return {
    enabled: input?.enabled === true,
    intervalSeconds: Number.isInteger(interval) && interval >= 30 && interval <= 3_600
      ? interval
      : base.intervalSeconds,
    includeRead: input?.includeRead !== false,
    lastUid: Number.isInteger(input?.lastUid) && input.lastUid >= 0 ? input.lastUid : null,
    lastCheckAt: typeof input?.lastCheckAt === 'string' ? input.lastCheckAt : null,
    lastError: typeof input?.lastError === 'string' ? input.lastError : null,
    targetSessionId: typeof input?.targetSessionId === 'string' ? input.targetSessionId : null,
  }
}

/** Default contact profile store. */
export function defaultContacts() {
  return { version: 1, contacts: [] }
}

/** Normalize one contact profile. */
export function normalizeContact(input) {
  const match = normalizeTrustEntry(input?.match)
  const now = new Date().toISOString()
  return {
    id: typeof input?.id === 'string' && input.id !== '' ? input.id : newContactId(),
    match,
    name: cleanText(input?.name).slice(0, 120),
    relationship: cleanText(input?.relationship).slice(0, 80),
    language: cleanText(input?.language).toLowerCase().slice(0, 24),
    tone: cleanText(input?.tone).slice(0, 240),
    notes: cleanText(input?.notes).slice(0, 2_000),
    createdAt: typeof input?.createdAt === 'string' ? input.createdAt : now,
    updatedAt: typeof input?.updatedAt === 'string' ? input.updatedAt : now,
  }
}

/** Parse and normalize a contacts document. */
export function normalizeContacts(input) {
  const list = Array.isArray(input?.contacts) ? input.contacts : []
  return list
    .filter(entry => typeof entry?.id === 'string' && normalizeTrustEntry(entry?.match) !== '')
    .map(entry => normalizeContact(entry))
}

/** Resolve the plugin data directory under the DSH home. */
export function dataDirectory() {
  const home = process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh')
  return path.join(home, 'mail-plugin')
}

async function atomicWrite(file, value) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  await fs.promises.writeFile(temporary, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600 })
  await fs.promises.rename(temporary, file)
  try {
    await fs.promises.chmod(file, 0o600)
  } catch {
    // Windows may ignore POSIX modes.
  }
}

function atomicWriteSync(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(temporary, file)
  try {
    fs.chmodSync(file, 0o600)
  } catch {
    // Windows may ignore POSIX modes.
  }
}

function readJsonSync(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}

function accountLabel(settingsFile, fallback = 'Default') {
  const settings = readJsonSync(settingsFile)
  const account = settings?.account
  if (account === undefined || account === null) return fallback
  return cleanText(account.name) || cleanText(account.address) || fallback
}

/** One store instance shared by tools and the review UI. */
export class MailStore {
  constructor(directory = dataDirectory(), accountId = undefined) {
    this.rootDirectory = path.resolve(directory)
    this.accountsFile = path.join(this.rootDirectory, 'accounts.json')
    const bootstrap = this.bootstrapAccounts()
    this.accounts = bootstrap.accounts
    this.aliases = bootstrap.aliases
    this.credentialMigrations = bootstrap.credentialMigrations
    this.activeAccountId = bootstrap.activeAccountId
    this.migratedFrom = bootstrap.migratedFrom ?? null
    this.migratedAt = bootstrap.migratedAt ?? null
    const selected = this.resolveAccountId(accountId ?? bootstrap.activeAccountId)
    this.account = this.accounts.find(account => account.id === selected)
    if (this.account === undefined) throw new Error(`Mail account not found: ${selected}`)
    this.activeAccountId = this.account.id
    this.accountDirectory = path.join(this.rootDirectory, 'accounts', this.account.id)
    this.directory = this.accountDirectory
    this.credentialKey = credentialKeyFor(this.account.id)
    this.settingsFile = path.join(this.directory, 'settings.json')
    this.draftsFile = path.join(this.directory, 'drafts.json')
    this.watcherFile = path.join(this.directory, 'watcher.json')
    this.contactsFile = path.join(this.directory, 'contacts.json')
    this.settings = this.readSettings()
    this.drafts = this.readDrafts()
    this.watcher = this.readWatcher()
    this.contacts = this.readContacts()
    this.writeChain = Promise.resolve()
  }

  /** Resolve a compatibility alias to the canonical opaque account id. */
  resolveAccountId(id) {
    if (typeof id !== 'string') return id
    return this.aliases?.[id] ?? id
  }

  /** Generate an account id not used by the registry or on disk. */
  uniqueAccountId() {
    let id
    do {
      id = newAccountId()
    } while ((this.accounts ?? []).some(account => account.id === id)
      || fs.existsSync(path.join(this.rootDirectory, 'accounts', id)))
    return id
  }

  /**
   * Load the account registry, or migrate the legacy single-account layout.
   * v1 and v2 accounts without an opaque id are renamed once; old ids remain
   * as aliases, never as special accounts.
   * @returns {{accounts:Array, aliases:Object, activeAccountId:string, credentialMigrations:Array, migratedFrom:string|null, migratedAt:string|null}} registry facts.
   */
  bootstrapAccounts() {
    const existing = readJsonSync(this.accountsFile)
    if (Array.isArray(existing?.accounts) && existing.accounts.length > 0) {
      const accounts = existing.accounts
        .filter(account => typeof account?.id === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(account.id))
        .map(account => ({
          id: account.id,
          label: cleanText(account.label) || account.id,
          createdAt: typeof account.createdAt === 'string' ? account.createdAt : new Date().toISOString(),
          updatedAt: typeof account.updatedAt === 'string' ? account.updatedAt : null,
          sessionId: typeof account.sessionId === 'string' && account.sessionId !== '' ? account.sessionId : null,
          workspaceId: typeof account.workspaceId === 'string' && account.workspaceId !== '' ? account.workspaceId : null,
          sessionTitle: typeof account.sessionTitle === 'string' && account.sessionTitle !== '' ? account.sessionTitle : null,
        }))
      if (accounts.length > 0) {
        const aliases = {}
        if (existing.aliases !== undefined && existing.aliases !== null && typeof existing.aliases === 'object') {
          for (const [from, to] of Object.entries(existing.aliases)) {
            if (typeof from === 'string' && typeof to === 'string') aliases[from] = to
          }
        }
        const credentialMigrations = existing.credentialMigrations === undefined
          ? Object.entries(aliases).map(([from, to]) => ({ from: credentialKeyFor(from), to: credentialKeyFor(to) }))
          : existing.credentialMigrations.filter(entry => typeof entry?.from === 'string' && typeof entry?.to === 'string')
        let renamed = false
        for (const account of accounts) {
          if (ACCOUNT_ID_PATTERN.test(account.id)) continue
          const oldId = account.id
          const newId = this.uniqueFor(accounts, aliases)
          const oldDirectory = path.join(this.rootDirectory, 'accounts', oldId)
          const newDirectory = path.join(this.rootDirectory, 'accounts', newId)
          if (fs.existsSync(oldDirectory) && !fs.existsSync(newDirectory)) {
            fs.renameSync(oldDirectory, newDirectory)
          } else {
            fs.mkdirSync(newDirectory, { recursive: true, mode: 0o700 })
          }
          this.remapDraftPrefix(newDirectory, oldDirectory)
          account.id = newId
          aliases[oldId] = newId
          credentialMigrations.push({ from: credentialKeyFor(oldId), to: credentialKeyFor(newId) })
          renamed = true
        }
        for (const account of accounts) {
          fs.mkdirSync(path.join(this.rootDirectory, 'accounts', account.id), { recursive: true, mode: 0o700 })
        }
        this.accounts = accounts
        this.aliases = aliases
        const activeAccountId = this.resolveAlias(existing.activeAccountId, aliases, accounts)
        const changed = renamed || existing.version !== ACCOUNTS_VERSION
          || existing.credentialMigrations === undefined
        if (changed) {
          atomicWriteSync(this.accountsFile, {
            version: ACCOUNTS_VERSION,
            activeAccountId,
            accounts,
            aliases,
            credentialMigrations,
            migratedFrom: existing.migratedFrom ?? (renamed ? 'v1' : null),
            migratedAt: renamed ? new Date().toISOString() : (existing.migratedAt ?? null),
          })
        }
        return {
          accounts,
          aliases,
          activeAccountId,
          credentialMigrations,
          migratedFrom: existing.migratedFrom ?? (renamed ? 'v1' : null),
          migratedAt: existing.migratedAt ?? (renamed ? new Date().toISOString() : null),
        }
      }
    }

    const legacyFiles = ['settings.json', 'drafts.json', 'contacts.json', 'watcher.json']
      .filter(name => fs.existsSync(path.join(this.rootDirectory, name)))
    const legacyDirectories = ['outgoing', 'attachments']
      .filter(name => fs.existsSync(path.join(this.rootDirectory, name)))
    const hasLegacy = legacyFiles.length > 0 || legacyDirectories.length > 0
    const now = new Date().toISOString()
    const accountId = this.uniqueAccountId()
    const accountDirectory = path.join(this.rootDirectory, 'accounts', accountId)
    fs.mkdirSync(accountDirectory, { recursive: true, mode: 0o700 })

    for (const name of legacyFiles) {
      const source = path.join(this.rootDirectory, name)
      const target = path.join(accountDirectory, name)
      if (!fs.existsSync(target)) fs.copyFileSync(source, target)
    }
    for (const name of legacyDirectories) {
      const source = path.join(this.rootDirectory, name)
      const target = path.join(accountDirectory, name)
      if (!fs.existsSync(target)) fs.cpSync(source, target, { recursive: true })
    }
    this.remapLegacyDrafts(accountDirectory)

    const account = {
      id: accountId,
      label: accountLabel(path.join(this.rootDirectory, 'settings.json'), 'Mail account'),
      createdAt: now,
      updatedAt: now,
      sessionId: null,
      workspaceId: null,
      sessionTitle: null,
    }
    const registry = {
      version: ACCOUNTS_VERSION,
      activeAccountId: accountId,
      accounts: [account],
      aliases: hasLegacy ? { default: accountId } : {},
      credentialMigrations: hasLegacy ? [{ from: 'mail-plugin/default', to: credentialKeyFor(accountId) }] : [],
      migratedFrom: hasLegacy ? 'v1' : null,
      migratedAt: hasLegacy ? now : null,
    }
    atomicWriteSync(this.accountsFile, registry)
    this.accounts = [account]
    this.aliases = registry.aliases
    return {
      accounts: [account],
      aliases: registry.aliases,
      activeAccountId: accountId,
      credentialMigrations: registry.credentialMigrations,
      migratedFrom: registry.migratedFrom,
      migratedAt: registry.migratedAt,
    }
  }

  /** Pick a fresh account id without colliding with the in-progress rename. */
  uniqueFor(accounts, aliases) {
    let id
    do {
      id = newAccountId()
    } while (accounts.some(account => account.id === id)
      || Object.prototype.hasOwnProperty.call(aliases, id)
      || fs.existsSync(path.join(this.rootDirectory, 'accounts', id)))
    return id
  }

  /** Resolve an active id through aliases, falling back to the first account. */
  resolveAlias(id, aliases, accounts) {
    const resolved = aliases?.[id] ?? id
    return accounts.some(account => account.id === resolved) ? resolved : accounts[0].id
  }

  /** Rewrite copied drafts so legacy attachment paths point into the account directory. */
  remapLegacyDrafts(accountDirectory) {
    this.remapDraftPrefix(
      accountDirectory,
      path.join(this.rootDirectory, 'outgoing'),
      path.join(accountDirectory, 'outgoing'),
    )
  }

  /** Rewrite draft attachment paths from one account-directory prefix to another. */
  remapDraftPrefix(accountDirectory, oldPrefix, newPrefix = accountDirectory) {
    const draftsFile = path.join(accountDirectory, 'drafts.json')
    const parsed = readJsonSync(draftsFile)
    if (!Array.isArray(parsed?.drafts)) return
    const drafts = parsed.drafts.map(draft => {
      if (!Array.isArray(draft.attachments)) return draft
      return {
        ...draft,
        attachments: draft.attachments.map(attachment => {
          if (typeof attachment?.path !== 'string') return attachment
          const relative = path.relative(oldPrefix, attachment.path)
          if (relative.startsWith('..') || path.isAbsolute(relative)) return attachment
          return { ...attachment, path: path.join(newPrefix, relative) }
        }),
      }
    })
    atomicWriteSync(draftsFile, { version: 1, drafts })
  }

  /** Account descriptors for the current store. */
  getAccounts() {
    return this.accounts.map(account => ({ ...account }))
  }

  /** Compatibility aliases from pre-opaque ids to canonical account ids. */
  getAliases() {
    return { ...this.aliases }
  }

  /** Active account id for this store instance. */
  getActiveAccountId() {
    return this.activeAccountId
  }

  /** Persist the account registry with the current account list. */
  async persistAccounts(activeAccountId = this.activeAccountId) {
    await atomicWrite(this.accountsFile, {
      version: ACCOUNTS_VERSION,
      activeAccountId,
      accounts: this.accounts,
      aliases: this.aliases,
      credentialMigrations: this.credentialMigrations,
      migratedFrom: this.migratedFrom ?? null,
      migratedAt: this.migratedAt ?? null,
    })
  }

  /** Select an existing account and persist it as active. */
  async setActiveAccount(id) {
    const resolved = this.resolveAccountId(id)
    if (!this.accounts.some(account => account.id === resolved)) throw new Error(`Mail account not found: ${id}`)
    await this.persistAccounts(resolved)
    this.activeAccountId = resolved
    return { ...this.accounts.find(account => account.id === resolved) }
  }

  /** Bind or clear the default DSH session for one account. */
  async setAccountSession(id, sessionId) {
    const resolved = this.resolveAccountId(id)
    const account = this.accounts.find(entry => entry.id === resolved)
    if (account === undefined) throw new Error(`Mail account not found: ${id}`)
    const now = new Date().toISOString()
    this.accounts = this.accounts.map(entry => entry.id === resolved
      ? { ...entry, sessionId: typeof sessionId === 'string' && sessionId !== '' ? sessionId : null, updatedAt: now }
      : entry)
    await this.persistAccounts()
    return { ...this.accounts.find(entry => entry.id === resolved) }
  }

  /** Bind the Workspace used when creating this account's session. */
  async setAccountWorkspace(id, workspaceId) {
    const resolved = this.resolveAccountId(id)
    const account = this.accounts.find(entry => entry.id === resolved)
    if (account === undefined) throw new Error(`Mail account not found: ${id}`)
    const now = new Date().toISOString()
    this.accounts = this.accounts.map(entry => entry.id === resolved
      ? { ...entry, workspaceId: typeof workspaceId === 'string' && workspaceId !== '' ? workspaceId : null, updatedAt: now }
      : entry)
    await this.persistAccounts()
    return { ...this.accounts.find(entry => entry.id === resolved) }
  }

  /** Remember the title assigned to the account session. */
  async setAccountSessionTitle(id, title) {
    const resolved = this.resolveAccountId(id)
    const account = this.accounts.find(entry => entry.id === resolved)
    if (account === undefined) throw new Error(`Mail account not found: ${id}`)
    this.accounts = this.accounts.map(entry => entry.id === resolved
      ? { ...entry, sessionTitle: typeof title === 'string' && title !== '' ? title : null }
      : entry)
    await this.persistAccounts()
    return { ...this.accounts.find(entry => entry.id === resolved) }
  }

  /** Delete an account and its account-scoped data directory. */
  async deleteAccount(id) {
    const resolved = this.resolveAccountId(id)
    if (!this.accounts.some(account => account.id === resolved)) throw new Error(`Mail account not found: ${id}`)
    if (this.accounts.length <= 1) throw new Error('At least one mail account must remain')
    const remaining = this.accounts.filter(entry => entry.id !== resolved)
    const nextActive = this.activeAccountId === resolved ? remaining[0].id : this.activeAccountId
    this.accounts = remaining
    this.activeAccountId = nextActive
    await this.persistAccounts(nextActive)
    fs.rmSync(path.join(this.rootDirectory, 'accounts', resolved), { recursive: true, force: true })
    return { deleted: true, id: resolved, activeAccountId: nextActive }
  }

  /** Create an empty account directory and return its descriptor. */
  async createAccount(label) {
    const desired = cleanText(label) || 'New account'
    const id = this.uniqueAccountId()
    const now = new Date().toISOString()
    const account = { id, label: desired, createdAt: now, updatedAt: now, sessionId: null, workspaceId: null, sessionTitle: null }
    const directory = path.join(this.rootDirectory, 'accounts', id)
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
    const settings = defaultSettings()
    settings.account.name = desired
    await atomicWrite(path.join(directory, 'settings.json'), settings)
    this.accounts = [...this.accounts, account]
    await this.persistAccounts()
    return { ...account }
  }

  readSettings() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8'))
      return normalizeSettings(parsed)
    } catch {
      return defaultSettings()
    }
  }

  readDrafts() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.draftsFile, 'utf8'))
      const list = Array.isArray(parsed?.drafts) ? parsed.drafts : []
      return list.filter(draft => typeof draft?.id === 'string')
    } catch {
      return []
    }
  }

  readWatcher() {
    try {
      return normalizeWatcher(JSON.parse(fs.readFileSync(this.watcherFile, 'utf8')))
    } catch {
      return defaultWatcher()
    }
  }

  readContacts() {
    try {
      return normalizeContacts(JSON.parse(fs.readFileSync(this.contactsFile, 'utf8')))
    } catch {
      return []
    }
  }

  /** All contact profiles, sorted by name and match. */
  listContacts() {
    return [...this.contacts].sort((left, right) =>
      (left.name || left.match).localeCompare(right.name || right.match, undefined, { sensitivity: 'base' }))
  }

  /** Resolve one contact profile by id. */
  getContact(id) {
    return this.contacts.find(contact => contact.id === id)
  }

  /**
   * Serialize one contact mutation and persist the result.
   * @param {(contacts:Array) => Array} mutate - pure transformation.
   * @returns {Promise<void>} resolution after durability.
   */
  mutateContacts(mutate) {
    const operation = this.writeChain.then(async () => {
      const next = mutate([...this.contacts])
      const trimmed = this.trimContacts(next)
      await atomicWrite(this.contactsFile, { version: 1, contacts: trimmed })
      this.contacts = trimmed
    })
    this.writeChain = operation.catch(() => {})
    return operation
  }

  /** Bound the contact store while preserving every entry up to 500. */
  trimContacts(contacts) {
    return contacts.slice(0, 500)
  }

  /** Current watcher configuration and last-run facts. */
  getWatcher() {
    return this.watcher
  }

  /** Persist a watcher-state patch. */
  async saveWatcher(patch) {
    const next = normalizeWatcher({ ...this.watcher, ...patch })
    await atomicWrite(this.watcherFile, next)
    this.watcher = next
    return next
  }

  /** Current settings snapshot. */
  getSettings() {
    return this.settings
  }

  /** Replace settings and persist them. */
  async saveSettings(input) {
    const next = normalizeSettings({ ...input, updatedAt: new Date().toISOString() })
    await atomicWrite(this.settingsFile, next)
    this.settings = next
    return next
  }

  /** All drafts, newest first. */
  listDrafts() {
    return [...this.drafts].sort((left, right) =>
      String(right.updatedAt ?? right.createdAt ?? '').localeCompare(String(left.updatedAt ?? left.createdAt ?? '')))
  }

  /** Resolve one draft. */
  getDraft(id) {
    return this.drafts.find(draft => draft.id === id)
  }

  /**
   * Serialize one draft mutation and persist the result.
   * @param {(drafts:Array) => Array} mutate - pure transformation.
   * @returns {Promise<void>} resolution after durability.
   */
  mutate(mutate) {
    const operation = this.writeChain.then(async () => {
      const next = mutate([...this.drafts])
      const trimmed = this.trim(next)
      await atomicWrite(this.draftsFile, { version: 1, drafts: trimmed })
      this.drafts = trimmed
    })
    this.writeChain = operation.catch(() => {})
    return operation
  }

  /**
   * Keep active drafts, and cap sent/rejected history according to settings.
   * Removed drafts also lose their outgoing attachment directory.
   */
  trim(drafts) {
    const sorted = drafts.sort((left, right) =>
      String(right.updatedAt ?? right.createdAt ?? '').localeCompare(String(left.updatedAt ?? left.createdAt ?? '')))
    const active = sorted.filter(draft => draft.status !== 'sent' && draft.status !== 'rejected')
    const archived = sorted.filter(draft =>
      (draft.status === 'sent' || draft.status === 'rejected') && draft.archivedAt)
    const sent = sorted.filter(draft => draft.status === 'sent' && !draft.archivedAt)
    const rejected = sorted.filter(draft => draft.status === 'rejected' && !draft.archivedAt)
    const cap = value => (Number.isInteger(value) && value > 0 ? value : 0)
    const limit = (list, count) => count > 0 ? list.slice(0, count) : list
    const kept = [
      ...active,
      ...archived,
      ...limit(sent, cap(this.settings.retention?.sent ?? 100)),
      ...limit(rejected, cap(this.settings.retention?.rejected ?? 50)),
    ]
    const keptIds = new Set(kept.map(draft => draft.id))
    for (const draft of sorted) {
      if (keptIds.has(draft.id)) continue
      try {
        fs.rmSync(path.join(this.directory, 'outgoing', draft.id), { recursive: true, force: true })
      } catch {
        // Retention must not fail the draft write because a stale directory is locked.
      }
    }
    return kept.sort((left, right) =>
      String(right.updatedAt ?? right.createdAt ?? '').localeCompare(String(left.updatedAt ?? left.createdAt ?? '')))
  }
}

/** Create a time-ordered draft id. */
export function newDraftId() {
  return `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/** Create a time-ordered contact id. */
export function newContactId() {
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}
