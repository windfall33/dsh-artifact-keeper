/**
 * DSH Host plugin for Artifact Keeper.
 *
 * Registers the `artifact_keeper` tool, the `/artifacts` command, the
 * same-origin dashboard API, and the low-frequency trash maintenance timers.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import z from '@deepseek-ai/schemastery'
import {
  CATALOG_CATEGORIES,
  buildCatalogInventory,
  cleanCatalog,
  listCatalogTrash,
  purgeCatalogTrash,
  restoreCatalogBatch,
} from './lib/catalog.js'
import {
  DEFAULT_CACHE_DIR_NAMES,
  DEFAULT_SCRATCH_ROOTS,
  autoCleanWorkspace,
  cleanWorkspace,
  listTrash,
  normalizeConfig,
  protectPath,
  purgeTrash,
  restoreBatch,
  scanWorkspace,
  unprotectPath,
} from './lib/engine.js'

export const name = 'artifact-keeper'
export const inject = ['tools', 'commands']
export const VERSION = '0.2.1'

export const Config = z.object({
  enabled: z.boolean().default(true),
  scratchRoots: z.array(z.string()).default([...DEFAULT_SCRATCH_ROOTS]),
  cacheDirNames: z.array(z.string()).default([...DEFAULT_CACHE_DIR_NAMES]),
  protectedPaths: z.array(z.string()).default([]),
  minAgeHours: z.number().min(0).default(72),
  autoClean: z.boolean().default(false),
  trashRetentionDays: z.number().min(0.01).default(7),
  autoPurgeTrash: z.boolean().default(true),
  maxItemsReturned: z.number().min(1).max(2000).default(200),
  includeDependencyDirs: z.boolean().default(false),
})

const ROUTE_PREFIX = '/artifact-keeper'
const IS_WIN = process.platform === 'win32'

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function pathKey(value) {
  const resolved = path.resolve(value)
  return IS_WIN ? resolved.toLowerCase() : resolved
}

function log(ctx, level, message) {
  try {
    const sink = ctx.logger?.[level]
    if (typeof sink === 'function') sink.call(ctx.logger, `artifact-keeper: ${message}`)
  } catch {
    // Logging must never break a scan or cleanup.
  }
}

function stripLinkTarget(raw) {
  let target = String(raw).trim()
  if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1)
  target = target.trim()
  if (target === '' || target.startsWith('#') || target.startsWith('//')) return ''
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^[a-z]:[\\/]/i.test(target)) return ''
  target = target.split('#')[0].split('?')[0]
  try {
    target = decodeURIComponent(target)
  } catch {
    // Keep the undecoded target.
  }
  return target.trim()
}

function extractDeliverablePaths(text, cwd, add) {
  if (typeof text !== 'string' || text === '') return
  const patterns = [
    /\]\(\s*<([^>\n]+)>\s*\)/g,
    /\]\(\s*([^)\s<][^)\n]*?)(?:\s+["'][^"'\n]*["'])?\s*\)/g,
  ]
  for (const pattern of patterns) {
    let match
    while ((match = pattern.exec(text)) !== null) {
      const cleaned = stripLinkTarget(match[1])
      if (cleaned === '') continue
      const target = /^[A-Za-z]:[\\/]/.test(cleaned) || path.isAbsolute(cleaned)
        ? path.resolve(cleaned)
        : path.resolve(cwd, cleaned)
      add(target, 'session-deliverable')
    }
  }
  const bareDrivePath = /[A-Za-z]:[\\/][^\s)\]>"'<>|]+/g
  let bare
  while ((bare = bareDrivePath.exec(text)) !== null) {
    const cleaned = bare[0].replace(/[.,;:!?，。；：！？]+$/u, '')
    if (cleaned.length > 3) add(path.resolve(cleaned), 'session-deliverable')
  }
}

function textBlocks(value, out) {
  if (typeof value === 'string') {
    out.push(value)
    return
  }
  if (Array.isArray(value)) {
    for (const entry of value) textBlocks(entry, out)
    return
  }
  if (value && typeof value === 'object') {
    if (value.type === 'text' && typeof value.text === 'string') out.push(value.text)
    else if (Array.isArray(value.content)) textBlocks(value.content, out)
  }
}

/**
 * Paths that live Sessions presented or linked as deliverables. These are
 * intentionally conservative: over-protecting an intermediate preview is
 * harmless, deleting a delivered file is not.
 */
function collectSessionProtections(ctx) {
  const map = new Map()
  const agents = ctx.get('agents')
  const workingDirectory = ctx.get('workingDirectory')
  let live = []
  try {
    live = agents?.list?.() ?? []
  } catch {
    live = []
  }
  const add = (value, reason) => {
    if (typeof value !== 'string' || value.trim() === '') return
    const abs = path.resolve(value)
    const key = pathKey(abs)
    if (!map.has(key)) map.set(key, { path: abs, reason })
  }
  for (const agent of live) {
    try {
      const session = agent?.session
      if (!session || typeof session.snapshotEvents !== 'function') continue
      let cwd
      try {
        cwd = workingDirectory?.get?.(session)
      } catch {
        cwd = undefined
      }
      if (typeof cwd !== 'string' || cwd === '') cwd = session.header?.cwd ?? session.cwd
      if (typeof cwd !== 'string' || cwd === '') continue
      const events = session.snapshotEvents()
      for (const event of events) {
        if (!event || typeof event !== 'object') continue
        const data = event.data
        if (event.type === 'deliverables/presented' && Array.isArray(data?.files)) {
          for (const file of data.files) {
            if (typeof file?.path === 'string') add(path.resolve(cwd, file.path), 'session-deliverable')
          }
        } else if (event.type === 'tool/call' && data?.name === 'present' && typeof data.arguments === 'string') {
          try {
            const args = JSON.parse(data.arguments)
            if (Array.isArray(args?.files)) {
              for (const file of args.files) {
                if (typeof file?.path === 'string') add(path.resolve(cwd, file.path), 'session-deliverable')
              }
            }
          } catch {
            // Ignore an incomplete or malformed historical call argument.
          }
        } else if (event.type === 'assistant/message') {
          const texts = []
          textBlocks(data?.message?.content, texts)
          for (const text of texts) extractDeliverablePaths(text, cwd, add)
        }
      }
    } catch {
      // A malformed or disposing session must not block cleanup for other sessions.
    }
  }
  return [...map.values()]
}

function agentWorkspace(ctx, agent) {
  const workingDirectory = ctx.get('workingDirectory')
  try {
    const cwd = workingDirectory?.get?.(agent?.session)
    if (typeof cwd === 'string' && cwd !== '') return path.resolve(cwd)
  } catch {
    // Fall through to the session header and default directory.
  }
  const headerCwd = agent?.session?.header?.cwd
  if (typeof headerCwd === 'string' && headerCwd !== '') return path.resolve(headerCwd)
  const fallback = workingDirectory?.defaultDirectory
  if (typeof fallback === 'string' && fallback !== '') return path.resolve(fallback)
  return process.cwd()
}

function catalogHome() {
  if (typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME !== '') return path.resolve(process.env.DSH_HOME)
  if (typeof process.env.DSH_PROFILE_DIR === 'string' && process.env.DSH_PROFILE_DIR !== '') {
    return path.resolve(process.env.DSH_PROFILE_DIR, '..', '..')
  }
  return undefined
}

function catalogEnvironment(ctx, workspace, sessionId) {
  const home = catalogHome()
  if (!home) throw new Error('DSH_HOME is unavailable; catalog management needs the DSH home directory')
  const live = new Set()
  for (const agent of ctx.get('agents')?.list?.() ?? []) {
    const id = agent?.id ?? agent?.session?.id
    if (typeof id === 'string' && id !== '') live.add(id)
  }
  for (const session of ctx.get('sessions')?.list?.() ?? []) {
    if (typeof session?.id === 'string' && session.id !== '') live.add(session.id)
  }
  if (typeof sessionId === 'string' && sessionId !== '') live.add(sessionId)
  let archivedSessionIds = []
  try {
    const archived = ctx.get('workspaceRegistry')?.archivedSessionIds
    if (Array.isArray(archived)) archivedSessionIds = archived.filter((id) => typeof id === 'string' && id !== '')
  } catch {
    archivedSessionIds = []
  }
  return {
    workspace: typeof workspace === 'string' && workspace !== '' ? path.resolve(workspace) : undefined,
    dshHome: home,
    appDataDir: path.join(path.dirname(home), 'appdata', 'userdata'),
    liveSessionIds: [...live],
    currentSessionId: typeof sessionId === 'string' && sessionId !== '' ? sessionId : undefined,
    archivedSessionIds,
  }
}

async function describeWorkspaces(ctx) {
  const map = new Map()
  const order = []
  const defaultDir = ctx.get('workingDirectory')?.defaultDirectory
  const defaultKey = typeof defaultDir === 'string' && defaultDir !== '' ? pathKey(defaultDir) : undefined
  const add = (rawPath, title) => {
    if (typeof rawPath !== 'string' || rawPath.trim() === '') return
    const resolved = path.resolve(rawPath)
    const key = pathKey(resolved)
    if (map.has(key)) {
      if (title && !map.get(key).title) map.get(key).title = title
      return
    }
    const entry = { path: resolved, title: title || path.basename(resolved) || resolved, key }
    map.set(key, entry)
    order.push(entry)
  }
  try {
    for (const workspace of ctx.get('workspaceRegistry')?.list?.() ?? []) add(workspace.path, workspace.title)
  } catch {
    // The optional registry may still be starting; live/default directories still work.
  }
  add(defaultDir)
  for (const agent of ctx.get('agents')?.list?.() ?? []) {
    try {
      add(agentWorkspace(ctx, agent))
    } catch {
      // Ignore an agent that is being disposed.
    }
  }
  const out = []
  const seen = new Set()
  for (const entry of order) {
    try {
      const real = await fs.realpath(entry.path)
      const stat = await fs.stat(real)
      if (!stat.isDirectory()) continue
      const key = pathKey(real)
      if (seen.has(key)) continue
      seen.add(key)
      out.push({
        path: real,
        title: entry.title,
        isDefault: defaultKey !== undefined && pathKey(real) === defaultKey,
      })
    } catch {
      // Skip workspaces whose directories are currently unavailable.
    }
  }
  return out
}

async function resolveCurrentWorkspace(ctx, workspaces, sessionId) {
  if (typeof sessionId === 'string' && sessionId !== '') {
    try {
      const session = ctx.get('sessions')?.get?.(sessionId)
      if (session) {
        const cwd = ctx.get('workingDirectory')?.get?.(session)
        if (typeof cwd === 'string' && cwd !== '') {
          const real = await fs.realpath(cwd)
          const found = workspaces.find((entry) => pathKey(entry.path) === pathKey(real))
          if (found) return found.path
        }
      }
    } catch {
      // Fall back to the default workspace.
    }
  }
  return (workspaces.find((entry) => entry.isDefault) ?? workspaces[0])?.path
}

function createOperations(ctx, cfg) {
  const profileDir = process.env.DSH_PROFILE_DIR
  const protectionOptions = () => ({ profileDir, extraProtections: collectSessionProtections(ctx) })
  const policy = () => ({
    autoClean: cfg.autoClean,
    autoPurgeTrash: cfg.autoPurgeTrash,
    minAgeHours: cfg.minAgeHours,
    trashRetentionDays: cfg.trashRetentionDays,
    scratchRoots: cfg.scratchRoots,
    cacheDirNames: cfg.cacheDirNames,
    protectedPaths: cfg.protectedPaths,
  })
  const scan = async (workspace, options = {}) => scanWorkspace(workspace, cfg, { ...protectionOptions(), ...options })
  const compactScan = (result, limit, offset = 0) => {
    const pageSize = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : cfg.maxItemsReturned, cfg.maxItemsReturned))
    const start = Number.isSafeInteger(offset) && offset > 0 ? offset : 0
    const items = result.items.slice(start, start + pageSize).map((item) => ({
      id: item.id,
      relPath: item.relPath,
      name: item.name,
      kind: item.kind,
      itemType: item.itemType,
      bytes: item.bytes,
      fileCount: item.fileCount,
      ageHours: item.ageHours,
      young: item.young,
      protectedReasons: item.protectedReasons,
      pinnedBy: item.pinnedBy,
      canUnprotect: item.canUnprotect,
      eligible: item.eligible,
      autoEligible: item.autoEligible,
    }))
    return {
      ok: true,
      workspace: result.workspace,
      scannedAt: result.scannedAt,
      policy: policy(),
      summary: result.summary,
      items,
      offset: start,
      returnedItems: items.length,
      truncatedItems: Math.max(0, result.items.length - start - items.length),
      nextOffset: start + items.length < result.items.length ? start + items.length : null,
      keep: result.keep,
      warnings: result.warnings,
    }
  }
  const clean = async (workspace, request = {}) => cleanWorkspace(workspace, request, cfg, protectionOptions())
  const trash = async (workspace) => {
    const listed = await listTrash(workspace, cfg)
    const summary = {
      batchCount: listed.trash.length,
      itemCount: listed.trash.reduce((sum, batch) => sum + batch.itemCount, 0),
      bytes: listed.trash.reduce((sum, batch) => sum + batch.bytes, 0),
    }
    return { ok: true, workspace: listed.workspace, policy: policy(), summary, trash: listed.trash }
  }
  const purge = async (workspace, request = {}) => {
    const result = await purgeTrash(workspace, request, cfg)
    return { ...result, policy: policy() }
  }
  const restore = async (workspace, batchId) => restoreBatch(workspace, batchId)
  const protect = async (workspace, relPath, shouldProtect) => (shouldProtect
    ? protectPath(workspace, relPath)
    : unprotectPath(workspace, relPath))
  const listWorkspaces = async (sessionId) => {
    const workspaces = await describeWorkspaces(ctx)
    const current = await resolveCurrentWorkspace(ctx, workspaces, sessionId)
    return {
      ok: true,
      current: current ?? null,
      workspaces: workspaces.map((entry) => ({ ...entry, current: entry.path === current })),
    }
  }
  const resolveAllowedWorkspace = async (input) => {
    if (typeof input !== 'string' || input.trim() === '') throw new ApiError(400, 'workspace is required')
    let real
    try {
      real = await fs.realpath(path.resolve(input))
    } catch {
      throw new ApiError(400, 'workspace does not exist')
    }
    const allowed = await describeWorkspaces(ctx)
    const found = allowed.find((entry) => pathKey(entry.path) === pathKey(real))
    if (!found) throw new ApiError(403, 'workspace is not managed by this DSH profile')
    return found.path
  }
  const resolveCatalogWorkspace = async (category, input) => {
    if (category === 'projects') return resolveAllowedWorkspace(input)
    if (category === 'sessions') return typeof input === 'string' && input !== '' ? resolveAllowedWorkspace(input) : undefined
    if (CATALOG_CATEGORIES.includes(category)) return undefined
    throw new ApiError(400, `unknown catalog category: ${String(category)}`)
  }
  const catalogInventory = async (category, input, sessionId) => {
    const workspace = await resolveCatalogWorkspace(category, input)
    return buildCatalogInventory(category, catalogEnvironment(ctx, workspace, sessionId))
  }
  const catalogClean = async (category, input, itemIds, sessionId) => {
    const workspace = await resolveCatalogWorkspace(category, input)
    return cleanCatalog(category, { confirm: true, itemIds }, catalogEnvironment(ctx, workspace, sessionId))
  }
  const catalogTrash = async () => {
    const home = catalogHome()
    if (!home) throw new Error('DSH_HOME is unavailable; catalog management needs the DSH home directory')
    return listCatalogTrash(home)
  }
  const catalogRestore = async (batchId) => {
    const home = catalogHome()
    if (!home) throw new Error('DSH_HOME is unavailable; catalog management needs the DSH home directory')
    return restoreCatalogBatch(home, batchId)
  }
  const catalogPurge = async (request) => {
    const home = catalogHome()
    if (!home) throw new Error('DSH_HOME is unavailable; catalog management needs the DSH home directory')
    return purgeCatalogTrash(home, request)
  }
  return {
    policy,
    scan,
    compactScan,
    clean,
    trash,
    purge,
    restore,
    protect,
    listWorkspaces,
    resolveAllowedWorkspace,
    catalogInventory,
    catalogClean,
    catalogTrash,
    catalogRestore,
    catalogPurge,
  }
}

class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function buildTool(ctx, ops) {
  const parameterSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
      action: {
        type: 'string',
        enum: ['scan', 'clean', 'purge_trash', 'restore', 'protect', 'unprotect'],
        description: 'scan (read-only inventory), clean (move scanned items to recycle bin), purge_trash (permanently free disk), restore (recover a batch), protect/unprotect (pin a path).',
      },
      item_ids: {
        type: 'array',
        items: { type: 'string' },
        description: 'For clean: item ids returned by a fresh scan. Protected or, unless include_young is true, young items are refused.',
      },
      include_young: {
        type: 'boolean',
        description: 'For clean: also allow items newer than the configured grace period.',
      },
      batch_id: {
        type: 'string',
        description: 'For restore or purge_trash: recycle-bin batch id.',
      },
      all: {
        type: 'boolean',
        description: 'For purge_trash: permanently delete every batch instead of only expired batches.',
      },
      confirm: {
        type: 'boolean',
        description: 'Must be true for clean and purge_trash; confirms moving files to trash or permanently deleting trash.',
      },
      path: {
        type: 'string',
        description: 'For protect/unprotect: workspace-relative path to pin or unpin.',
      },
      max_items: {
        type: 'number',
        description: 'For scan: page size, capped by plugin configuration (default 30).',
      },
      offset: {
        type: 'number',
        description: 'For scan: zero-based row offset for the next page (use nextOffset from the previous result).',
      },
    },
    required: ['action'],
  }
  const description = 'Manage temporary files and caches produced in this session workspace. '
    + 'Only configured scratch roots and known cache directories are candidates. '
    + 'Deliverables referenced by live sessions, workspace/profile package file references, pinned paths, .git repositories, symlinks and unreadable items are protected. '
    + 'clean requires confirm=true and moves chosen scanned items to the workspace recycle bin; it reports quarantinedBytes, not freed disk. '
    + 'purge_trash (confirm=true; batch_id or all, otherwise only expired batches) or automatic expiry frees disk. '
    + 'Use scan first; clean only what the user asked to remove. Does not kill processes or clear RAM.'
  return {
    name: 'artifact_keeper',
    description,
    parameters: parameterSchema,
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(rawArgs, exec) {
      const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {}
      if (!exec?.agent) return { ok: false, error: 'artifact_keeper requires an agent session workspace' }
      const workspace = agentWorkspace(ctx, exec.agent)
      try {
        switch (args.action) {
          case 'scan': {
            const result = await ops.scan(workspace)
            const limit = Number.isFinite(args.max_items) ? Math.max(1, Math.floor(args.max_items)) : 30
            const offset = Number.isFinite(args.offset) ? Math.max(0, Math.floor(args.offset)) : 0
            return ops.compactScan(result, limit, offset)
          }
          case 'clean': {
            if (args.confirm !== true) return { ok: false, error: 'confirm=true is required to move items to the recycle bin' }
            return await ops.clean(workspace, {
              confirm: true,
              itemIds: Array.isArray(args.item_ids) ? args.item_ids : [],
              includeYoung: args.include_young === true,
            })
          }
          case 'purge_trash': {
            if (args.confirm !== true) return { ok: false, error: 'confirm=true is required to permanently delete trash' }
            const request = { confirm: true }
            if (typeof args.batch_id === 'string' && args.batch_id !== '') request.batchIds = [args.batch_id]
            else if (args.all === true) request.all = true
            return await ops.purge(workspace, request)
          }
          case 'restore': {
            if (typeof args.batch_id !== 'string' || args.batch_id === '') return { ok: false, error: 'batch_id is required' }
            return await ops.restore(workspace, args.batch_id)
          }
          case 'protect': {
            if (typeof args.path !== 'string' || args.path === '') return { ok: false, error: 'path is required' }
            return await ops.protect(workspace, args.path, true)
          }
          case 'unprotect': {
            if (typeof args.path !== 'string' || args.path === '') return { ok: false, error: 'path is required' }
            return await ops.protect(workspace, args.path, false)
          }
          default:
            return { ok: false, error: `unknown action: ${String(args.action)}` }
        }
      } catch (error) {
        return { ok: false, error: errorMessage(error) }
      }
    },
  }
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`
}

function reasonText(reason) {
  if (reason.startsWith('pinned:')) return `已固定(${reason.slice(7)})`
  if (reason.startsWith('pattern:')) return `匹配保护规则 ${reason.slice(8)}`
  if (reason.startsWith('profile-dependency:')) return `配置依赖 ${reason.slice(19)}`
  if (reason.startsWith('package-reference:')) return `项目依赖 ${reason.slice(18)}`
  if (reason === 'session-deliverable') return '会话交付物'
  if (reason === 'git-repository') return '含 .git 仓库'
  if (reason === 'symlink-or-junction') return '符号链接/联接点'
  if (reason === 'unreadable-or-changing') return '无法读取或正在变化'
  return reason
}

function itemStatus(item) {
  if (item.protectedReasons.length > 0) return '受保护：' + item.protectedReasons.map(reasonText).join('；')
  if (item.young) return '宽限期内'
  return '可清理'
}

function scanText(result, limit = 10) {
  const { summary, policy } = result
  const lines = []
  lines.push(`产出管家 · ${result.workspace}`)
  lines.push(`候选 ${summary.itemCount} 项 / ${formatBytes(summary.totalBytes)}；可清理 ${summary.eligibleCount} 项 / ${formatBytes(summary.eligibleBytes)}；受保护 ${summary.protectedCount} 项；宽限期内 ${summary.youngCount} 项`)
  lines.push(`回收站 ${summary.trash.batchCount} 批 / ${formatBytes(summary.trash.bytes)}；自动清理${policy.autoClean ? '已开启' : '关闭'}；宽限 ${policy.minAgeHours} 小时；回收站保留 ${policy.trashRetentionDays} 天`)
  const rows = result.items.slice(0, limit)
  if (rows.length > 0) {
    lines.push('候选项：')
    for (const item of rows) {
      lines.push(`- [${item.id}] ${item.relPath} · ${formatBytes(item.bytes)} · ${item.ageHours}小时 · ${itemStatus(item)}`)
    }
    if (result.items.length > rows.length) lines.push(`（仅显示前 ${rows.length} 项；完整列表见 设置 → 产出管家）`)
  } else {
    lines.push('当前没有可扫描的临时文件或缓存。')
  }
  if (result.warnings?.length) lines.push('扫描提示：' + result.warnings.join('；'))
  return lines.join('\n')
}

function buildCommand(ctx, ops) {
  const USAGE = [
    '用法：/artifacts [scan|clean <id...> [--young]|trash|restore <批次>|purge <批次|--all|--expired>|protect <路径>|unprotect <路径>]',
    '不带参数等同 scan；clean 将选中项移入工作区 .artifact-keeper 回收站，purge 才真正释放磁盘。',
  ].join('\n')
  return {
    name: 'artifacts',
    description: '扫描、清理、还原或清空产出管家管理的临时文件与缓存',
    input: { hint: '[scan|clean|trash|restore|purge|protect|unprotect]' },
    async handler(invocation) {
      const workspace = agentWorkspace(ctx, invocation.agent)
      const tokens = invocation.rawInput.trim().split(/\s+/u).filter(Boolean)
      const verb = tokens[0] ?? 'scan'
      try {
        if (verb === 'help' || verb === '-h' || verb === '--help') return { kind: 'success', text: USAGE }
        if (verb === 'scan') {
          if (tokens.length > 1) return { kind: 'error', text: USAGE }
          const result = ops.compactScan(await ops.scan(workspace), 12)
          return { kind: 'success', text: scanText(result, 12) }
        }
        if (verb === 'clean') {
          const includeYoung = tokens.includes('--young')
          const ids = tokens.slice(1).filter((token) => !token.startsWith('--'))
          if (ids.length === 0 || tokens.slice(1).some((token) => token.startsWith('--') && token !== '--young')) {
            return { kind: 'error', text: '用法：/artifacts clean <id...> [--young]\n' + USAGE }
          }
          const result = await ops.clean(workspace, { confirm: true, itemIds: ids, includeYoung })
          if (!result.ok && result.moved.length === 0) {
            const reasons = result.errors.slice(0, 5).map((entry) => `${entry.relPath ?? entry.id}：${entry.reason}`).join('；')
            return { kind: 'error', text: `没有清理任何项目。${reasons ? '原因：' + reasons : ''}` }
          }
          const lines = [
            `已移入回收站：${result.quarantinedItems} 项 / ${formatBytes(result.quarantinedBytes)}（批次 ${result.batchId}）`,
            `尚未释放磁盘；可用 /artifacts purge ${result.batchId} 彻底删除，或等待 ${ops.policy().trashRetentionDays} 天后自动清空。`,
          ]
          if (result.errors.length > 0) {
            lines.push('未处理：' + result.errors.slice(0, 5).map((entry) => `${entry.relPath ?? entry.id}（${entry.reason}）`).join('；'))
          }
          return { kind: 'success', text: lines.join('\n') }
        }
        if (verb === 'trash') {
          if (tokens.length > 1) return { kind: 'error', text: USAGE }
          const result = await ops.trash(workspace)
          if (result.trash.length === 0) return { kind: 'success', text: '回收站是空的。' }
          const lines = [`回收站：${result.summary.batchCount} 批 / ${formatBytes(result.summary.bytes)}`]
          for (const batch of result.trash) {
            lines.push(`- ${batch.batchId} · ${batch.itemCount} 项 · ${formatBytes(batch.bytes)} · 删除于 ${batch.createdAt} · 到期 ${batch.expiresAt}${batch.expired ? '（已到期）' : ''}`)
          }
          return { kind: 'success', text: lines.join('\n') }
        }
        if (verb === 'restore') {
          if (tokens.length !== 2) return { kind: 'error', text: USAGE }
          const result = await ops.restore(workspace, tokens[1])
          const lines = [`已从批次 ${tokens[1]} 还原 ${result.restored.length} 项。`]
          if (result.conflicts.length > 0) {
            lines.push('未还原：' + result.conflicts.slice(0, 5).map((entry) => `${entry.relPath ?? '?'}（${entry.reason}）`).join('；'))
          }
          return { kind: result.conflicts.length === 0 ? 'success' : 'error', text: lines.join('\n') }
        }
        if (verb === 'purge') {
          if (tokens.length !== 2) return { kind: 'error', text: USAGE }
          const request = { confirm: true }
          const arg = tokens[1]
          if (arg === '--all') request.all = true
          else if (arg === '--expired') request.olderThanDays = ops.policy().trashRetentionDays
          else request.batchIds = [arg]
          const result = await ops.purge(workspace, request)
          return { kind: 'success', text: `已彻底删除 ${result.removedBatches} 个回收站批次，释放 ${formatBytes(result.reclaimedBytes)}。` }
        }
        if (verb === 'protect' || verb === 'unprotect') {
          if (tokens.length !== 2) return { kind: 'error', text: USAGE }
          const result = await ops.protect(workspace, tokens[1], verb === 'protect')
          return { kind: 'success', text: verb === 'protect' ? `已保护：${tokens[1]}` : `已取消保护：${tokens[1]}` }
        }
        return { kind: 'error', text: USAGE }
      } catch (error) {
        return { kind: 'error', text: errorMessage(error) }
      }
    },
  }
}

const MAX_BODY_BYTES = 64 * 1024

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let tooLarge = false
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        tooLarge = true
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (tooLarge) {
        reject(new ApiError(413, 'request body too large'))
        return
      }
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (text === '') {
        resolve({})
        return
      }
      try {
        const parsed = JSON.parse(text)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('body must be a JSON object')
        resolve(parsed)
      } catch (error) {
        reject(new ApiError(400, 'invalid JSON body: ' + errorMessage(error)))
      }
    })
    req.on('error', (error) => reject(error))
  })
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}

function createRouteHandler(ops) {
  return async (req, res) => {
    try {
      const method = req.method || 'GET'
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const action = url.pathname.slice(ROUTE_PREFIX.length).replace(/^\/+|\/+$/g, '')
      if (action === '' || action === 'ping') {
        if (method !== 'GET') throw new ApiError(405, 'method not allowed')
        sendJson(res, 200, { ok: true, name: 'dsh-artifact-keeper', version: VERSION, policy: ops.policy() })
        return
      }
      if (action === 'workspaces') {
        if (method !== 'GET') throw new ApiError(405, 'method not allowed')
        sendJson(res, 200, await ops.listWorkspaces(url.searchParams.get('sessionId') || undefined))
        return
      }
      if (action === 'trash') {
        if (method !== 'GET') throw new ApiError(405, 'method not allowed')
        const workspace = await ops.resolveAllowedWorkspace(url.searchParams.get('workspace') || undefined)
        sendJson(res, 200, await ops.trash(workspace))
        return
      }
      if (action === 'catalog/trash') {
        if (method !== 'GET') throw new ApiError(405, 'method not allowed')
        sendJson(res, 200, { ok: true, store: 'catalog', trash: await ops.catalogTrash() })
        return
      }
      if (method !== 'POST') throw new ApiError(405, 'method not allowed')
      const body = await readJsonBody(req)
      if (action === 'catalog/inventory') {
        if (!CATALOG_CATEGORIES.includes(body.category)) throw new ApiError(400, `unknown catalog category: ${String(body.category)}`)
        sendJson(res, 200, await ops.catalogInventory(body.category, body.workspace, body.session_id))
        return
      }
      if (action === 'catalog/clean') {
        if (body.confirm !== true) throw new ApiError(400, 'confirm: true is required')
        if (!CATALOG_CATEGORIES.includes(body.category)) throw new ApiError(400, `unknown catalog category: ${String(body.category)}`)
        if (!Array.isArray(body.item_ids) || body.item_ids.length === 0) throw new ApiError(400, 'item_ids must contain at least one selected item')
        sendJson(res, 200, await ops.catalogClean(body.category, body.workspace, body.item_ids, body.session_id))
        return
      }
      if (action === 'catalog/restore') {
        if (typeof body.batch_id !== 'string' || body.batch_id === '') throw new ApiError(400, 'batch_id is required')
        sendJson(res, 200, await ops.catalogRestore(body.batch_id))
        return
      }
      if (action === 'catalog/purge') {
        if (body.confirm !== true) throw new ApiError(400, 'confirm: true is required to permanently delete catalog trash')
        const request = { confirm: true }
        if (Array.isArray(body.batch_ids) && body.batch_ids.length > 0) request.batchIds = body.batch_ids
        else if (typeof body.batch_id === 'string' && body.batch_id !== '') request.batchIds = [body.batch_id]
        else if (body.all === true) request.all = true
        sendJson(res, 200, await ops.catalogPurge(request))
        return
      }
      if (action === 'scan') {
        const workspace = await ops.resolveAllowedWorkspace(body.workspace ?? url.searchParams.get('workspace'))
        const limit = Number.isFinite(body.limit) ? Math.floor(body.limit) : undefined
        const offset = Number.isFinite(body.offset) ? Math.floor(body.offset) : 0
        sendJson(res, 200, ops.compactScan(await ops.scan(workspace), limit, offset))
        return
      }
      if (action === 'clean') {
        const workspace = await ops.resolveAllowedWorkspace(body.workspace)
        sendJson(res, 200, await ops.clean(workspace, {
          confirm: body.confirm === true,
          itemIds: Array.isArray(body.item_ids) ? body.item_ids : [],
          includeYoung: body.include_young === true,
        }))
        return
      }
      if (action === 'restore') {
        const workspace = await ops.resolveAllowedWorkspace(body.workspace)
        sendJson(res, 200, await ops.restore(workspace, body.batch_id))
        return
      }
      if (action === 'purge') {
        const workspace = await ops.resolveAllowedWorkspace(body.workspace)
        const request = { confirm: body.confirm === true }
        if (Array.isArray(body.batch_ids) && body.batch_ids.length > 0) request.batchIds = body.batch_ids
        else if (typeof body.batch_id === 'string' && body.batch_id !== '') request.batchIds = [body.batch_id]
        else if (body.all === true) request.all = true
        else if (body.expired === true) request.olderThanDays = ops.policy().trashRetentionDays
        else request.olderThanDays = ops.policy().trashRetentionDays
        sendJson(res, 200, await ops.purge(workspace, request))
        return
      }
      if (action === 'protect') {
        const workspace = await ops.resolveAllowedWorkspace(body.workspace)
        if (typeof body.path !== 'string' || body.path === '') throw new ApiError(400, 'path is required')
        sendJson(res, 200, await ops.protect(workspace, body.path, body.protected !== false))
        return
      }
      throw new ApiError(404, 'not found')
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 500
      sendJson(res, status, { ok: false, error: errorMessage(error) })
    }
  }
}

/**
 * Mount the plugin. Configuration is validated before any registration.
 */
export async function apply(ctx, config = {}) {
  const cfg = normalizeConfig(config)
  if (!cfg.enabled) {
    log(ctx, 'info', 'disabled by config')
    return
  }
  const ops = createOperations(ctx, cfg)

  const tool = buildTool(ctx, ops)
  ctx.effect(() => ctx.tools.register(tool), 'artifact-keeper: tool')

  const command = buildCommand(ctx, ops)
  ctx.effect(() => ctx.commands.register(command), 'artifact-keeper: command')

  try {
    ctx.inject(['webServer'], (child) => {
      try {
        child.effect(
          () => child.webServer.register({
            kind: 'prefix',
            path: ROUTE_PREFIX,
            handler: createRouteHandler(ops),
          }),
          'artifact-keeper: http route',
        )
      } catch (error) {
        log(ctx, 'warn', `dashboard route unavailable: ${errorMessage(error)}`)
      }
    })
  } catch (error) {
    log(ctx, 'warn', `dashboard route unavailable: ${errorMessage(error)}`)
  }

  if (cfg.autoClean || cfg.autoPurgeTrash) {
    ctx.effect(() => {
      let stopped = false
      const maintenance = async () => {
        if (stopped) return
        let workspaces = []
        try {
          workspaces = await describeWorkspaces(ctx)
        } catch (error) {
          log(ctx, 'warn', `maintenance workspace discovery failed: ${errorMessage(error)}`)
          return
        }
        for (const workspace of workspaces) {
          if (stopped) return
          try {
            if (cfg.autoPurgeTrash) {
              const purged = await ops.purge(workspace.path, { confirm: true, olderThanDays: cfg.trashRetentionDays })
              if (purged.removedBatches > 0) log(ctx, 'info', `auto-purged ${purged.removedBatches} trash batch(es) in ${workspace.path}`)
            }
            if (cfg.autoClean) {
              const result = await autoCleanWorkspace(workspace.path, cfg, {
                profileDir: process.env.DSH_PROFILE_DIR,
                extraProtections: collectSessionProtections(ctx),
              })
              if (result.quarantinedItems > 0) log(ctx, 'info', `auto-cleaned ${result.quarantinedItems} item(s) in ${workspace.path}`)
            }
          } catch (error) {
            log(ctx, 'warn', `maintenance failed in ${workspace.path}: ${errorMessage(error)}`)
          }
        }
      }
      const initial = setTimeout(() => { void maintenance() }, 8000)
      const interval = setInterval(() => { void maintenance() }, 60 * 60 * 1000)
      initial.unref?.()
      interval.unref?.()
      return () => {
        stopped = true
        clearTimeout(initial)
        clearInterval(interval)
      }
    }, 'artifact-keeper: maintenance')
  }

  log(ctx, 'info', `loaded v${VERSION}`)
}
