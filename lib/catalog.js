/**
 * Catalog inventory and cleanup for things outside the normal scratch scan:
 * whole workspace projects, saved DSH conversations, and DSH/global app caches.
 *
 * Inventory is read-only. Cleanup is user-selected and moves entries into the
 * catalog recycle bin under DSH_HOME/.artifact-keeper/trash; nothing here is
 * ever auto-cleaned or auto-purged.
 */
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

export const CATALOG_CATEGORIES = ['projects', 'sessions', 'caches']
export const CATALOG_STATE_DIR = '.artifact-keeper'
export const CATALOG_TRASH_DIR = 'trash'
const BATCH_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/
const IS_WIN = process.platform === 'win32'
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.avif'])
const DOC_EXT = new Set(['.docx', '.xlsx', '.pptx', '.pdf', '.doc', '.xls', '.ppt', '.odt', '.csv', '.md', '.txt'])

function missing(error) {
  return error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
}

function keyOf(value) {
  const resolved = path.resolve(value)
  return IS_WIN ? resolved.toLowerCase() : resolved
}

function isInside(root, target) {
  const rel = path.relative(root, target)
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)
}

function isInsideOrEqual(root, target) {
  return path.resolve(root) === path.resolve(target) || isInside(root, target)
}

function itemId(category, key) {
  return createHash('sha1').update(`${category}:${key}`).digest('hex').slice(0, 12)
}

function stripInline(value) {
  return String(value)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function clip(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text
}

async function readTextLimited(file, maxBytes = 96 * 1024) {
  try {
    const handle = await fs.open(file, 'r')
    try {
      const buffer = Buffer.alloc(maxBytes)
      const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0)
      return buffer.subarray(0, bytesRead).toString('utf8')
    } finally {
      await handle.close()
    }
  } catch {
    return undefined
  }
}

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch {
    return undefined
  }
}

async function atomicWrite(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temp = path.join(path.dirname(file), `.tmp-${process.pid}-${randomBytes(4).toString('hex')}`)
  await fs.writeFile(temp, text, 'utf8')
  try {
    await fs.rename(temp, file)
  } catch (error) {
    await fs.rm(temp, { force: true })
    if (error.code === 'EEXIST' || error.code === 'EPERM') {
      await fs.rm(file, { force: true })
      await fs.rename(temp, file)
      return
    }
    throw error
  }
}

async function movePath(src, dst) {
  await fs.mkdir(path.dirname(dst), { recursive: true })
  try {
    await fs.rename(src, dst)
  } catch (error) {
    if (error.code !== 'EXDEV') throw error
    await fs.cp(src, dst, { recursive: true, verbatimSymlinks: true, force: false, errorOnExist: true })
    await fs.rm(src, { recursive: true, force: true })
  }
}

function makeBatchId(now) {
  const stamp = new Date(now).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  return `${stamp}-${randomBytes(3).toString('hex')}`
}

function trashRoot(dshHome) {
  return path.join(dshHome, CATALOG_STATE_DIR, CATALOG_TRASH_DIR)
}

async function inspectTree(rootAbs, options = {}) {
  const stats = {
    bytes: 0,
    fileCount: 0,
    dirCount: 0,
    newestAnyMs: 0,
    newestContentMs: 0,
    imageCount: 0,
    docCount: 0,
    incomplete: false,
  }
  let base
  try {
    base = await fs.lstat(rootAbs)
  } catch {
    return undefined
  }
  if (!base.isDirectory() || base.isSymbolicLink()) {
    stats.bytes = base.size
    stats.fileCount = 1
    stats.newestAnyMs = base.mtimeMs
    stats.newestContentMs = base.mtimeMs
    return stats
  }
  stats.newestAnyMs = base.mtimeMs
  stats.newestContentMs = base.mtimeMs
  const stack = [{ abs: rootAbs, generated: false }]
  while (stack.length > 0) {
    const current = stack.pop()
    let entries
    try {
      entries = await fs.readdir(current.abs, { withFileTypes: true })
    } catch {
      stats.incomplete = true
      continue
    }
    for (const entry of entries) {
      const childAbs = path.join(current.abs, entry.name)
      const generated = current.generated || entry.name === 'node_modules' || entry.name === '.git'
      let stat
      try {
        stat = await fs.lstat(childAbs)
      } catch {
        stats.incomplete = true
        continue
      }
      if (stat.mtimeMs > stats.newestAnyMs) stats.newestAnyMs = stat.mtimeMs
      if (stat.isSymbolicLink()) {
        stats.fileCount += 1
        stats.bytes += stat.size
        continue
      }
      if (stat.isDirectory()) {
        stats.dirCount += 1
        stack.push({ abs: childAbs, generated })
        continue
      }
      stats.fileCount += 1
      stats.bytes += stat.size
      if (!generated) {
        if (stat.mtimeMs > stats.newestContentMs) stats.newestContentMs = stat.mtimeMs
        const ext = path.extname(entry.name).toLowerCase()
        if (IMAGE_EXT.has(ext)) stats.imageCount += 1
        if (DOC_EXT.has(ext)) stats.docCount += 1
      }
      if (options.stopAtMs !== undefined && stats.bytes >= options.stopAtMs) {
        stats.incomplete = true
        return stats
      }
    }
  }
  return stats
}

function extractReadmeInfo(text) {
  let title = ''
  const paragraphs = []
  let current = []
  let fence = false
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.startsWith('```')) {
      fence = !fence
      continue
    }
    if (fence) continue
    if (title === '') {
      const heading = /^#\s+(.+?)\s*#*$/.exec(line)
      if (heading) {
        const candidate = stripInline(heading[1])
        if (candidate) {
          title = candidate
          continue
        }
      }
    }
    if (line === '') {
      if (current.length > 0) {
        const paragraph = stripInline(current.join(' '))
        if (paragraph.length >= 16 && !paragraph.startsWith('![')) paragraphs.push(paragraph)
        current = []
      }
      if (paragraphs.length >= 2) break
      continue
    }
    if (/^(?:!\[|\[!\[|<|\||>|```|[-*+]\s|\d+\.\s|#{1,6}\s)/.test(line)) {
      if (current.length > 0) {
        const paragraph = stripInline(current.join(' '))
        if (paragraph.length >= 16) paragraphs.push(paragraph)
        current = []
      }
      continue
    }
    current.push(line)
    const len = current.join(' ').length
    if (len > 360 && current.length >= 2) {
      const paragraph = stripInline(current.join(' '))
      if (paragraph.length >= 16) paragraphs.push(paragraph)
      current = []
    }
  }
  if (current.length > 0) {
    const paragraph = stripInline(current.join(' '))
    if (paragraph.length >= 16) paragraphs.push(paragraph)
  }
  return { title, summary: paragraphs.join(' ') }
}

async function describeProject(workspace, name) {
  const abs = path.join(workspace, name)
  const entries = await fs.readdir(abs, { withFileTypes: true }).catch(() => [])
  const topNames = entries.map((entry) => entry.name)
  const topLower = new Map(topNames.map((entry) => [entry.toLowerCase(), entry]))
  const hasGodot = topLower.has('project.godot')
  let packageJson
  if (topLower.has('package.json')) packageJson = await readJson(path.join(abs, 'package.json'))
  let readmeInfo
  const readmeName = ['README.md', 'readme.md', 'README.zh.md', 'README.en.md', 'README'].find((candidate) => topLower.has(candidate.toLowerCase()) && topNames.includes(candidate))
    ?? topNames.find((candidate) => /^readme/i.test(candidate))
  if (readmeName) {
    const text = await readTextLimited(path.join(abs, readmeName))
    if (text) readmeInfo = extractReadmeInfo(text)
  }
  const stats = (await inspectTree(abs)) ?? { bytes: 0, fileCount: 0, dirCount: 0, newestAnyMs: 0, newestContentMs: 0, imageCount: 0, docCount: 0, incomplete: true }
  let title = readmeInfo?.title || ''
  let summary = readmeInfo?.summary || ''
  const description = typeof packageJson?.description === 'string' ? clip(stripInline(packageJson.description), 260) : ''
  if (description && !summary.toLowerCase().includes(description.toLowerCase())) summary = summary ? `${summary} ${description}` : description
  if (!title) {
    if (typeof packageJson?.name === 'string' && packageJson.name.trim() !== '') title = packageJson.name.trim()
    else title = name
  }
  if (!summary) {
    const docs = topNames.filter((entry) => /\.(md|markdown|txt|docx?|xlsx?|pptx?|pdf)$/i.test(entry)).slice(0, 4)
    if (docs.length > 0) {
      summary = `文档资料：${docs.join('、')}${stats.docCount > docs.length ? ` 等 ${stats.docCount} 个文档` : ''}。`
    } else if (stats.imageCount > 0) {
      summary = `图片产出目录：${stats.imageCount} 张图片（共 ${stats.fileCount} 个文件），无说明文档；顶层：${topNames.slice(0, 6).join('、')}。`
    } else {
      summary = `目录顶层：${topNames.slice(0, 8).join('、') || '（空目录）'}。`
    }
  }
  summary = clip(summary, 260)
  let typeLabel = '项目目录'
  if (hasGodot) typeLabel = 'Godot 游戏'
  else if (topLower.has('pubspec.yaml')) typeLabel = 'Flutter 应用'
  else if (packageJson && typeof packageJson === 'object') {
    const deps = { ...(packageJson.dependencies || {}), ...(packageJson.devDependencies || {}) }
    if (Object.prototype.hasOwnProperty.call(deps, 'three')) typeLabel = 'Three.js 网页'
    else if (Object.prototype.hasOwnProperty.call(deps, 'vite') || Object.prototype.hasOwnProperty.call(deps, 'react') || Object.prototype.hasOwnProperty.call(deps, 'vue')) typeLabel = '网页 / 前端项目'
    else typeLabel = 'Node 项目'
  } else if (stats.imageCount > 0 && stats.imageCount >= Math.max(4, stats.fileCount * 0.5)) typeLabel = '图片产出'
  else if (stats.docCount >= 3 && stats.docCount >= stats.fileCount * 0.15) typeLabel = '文档 / 资料'
  else if (topLower.has('scripts') || topLower.has('prompts') || topLower.has('agents')) typeLabel = '工作流 / 脚本'
  const updatedAt = stats.newestContentMs || stats.newestAnyMs || Date.now()
  return {
    title: clip(title, 90),
    description: summary || '目录内没有可读说明。',
    typeLabel,
    bytes: stats.bytes,
    fileCount: stats.fileCount,
    updatedAt,
    incomplete: stats.incomplete,
    topEntries: topNames.slice(0, 8),
  }
}

const PROJECT_EXCLUDE = new Set(['node_modules', 'dsh-artifact-keeper'])

async function inventoryProjects(env) {
  const workspace = path.resolve(env.workspace)
  let stat
  try {
    stat = await fs.stat(workspace)
  } catch {
    throw new Error('workspace does not exist')
  }
  if (!stat.isDirectory()) throw new Error('workspace must be a directory')
  const entries = await fs.readdir(workspace, { withFileTypes: true })
  const items = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue
    if (entry.name.startsWith('.') || PROJECT_EXCLUDE.has(entry.name)) continue
    if (['tmp', 'scratch', '_scratch'].includes(entry.name)) continue
    const abs = path.join(workspace, entry.name)
    const info = await describeProject(workspace, entry.name)
    items.push({
      id: itemId('projects', entry.name),
      category: 'projects',
      title: info.title,
      description: info.description,
      typeLabel: info.typeLabel,
      pathLabel: `${entry.name}/`,
      relPath: entry.name,
      bytes: info.bytes,
      fileCount: info.fileCount,
      updatedAt: info.updatedAt,
      createdAt: info.updatedAt,
      protectedReasons: info.incomplete ? ['unreadable-or-changing'] : [],
      meta: { folder: entry.name, topEntries: info.topEntries, workspaceRoot: workspace },
      entries: [{ originalPath: abs, baseRoot: workspace, relPath: entry.name, itemType: 'directory', bytes: info.bytes, fileCount: info.fileCount }],
    })
  }
  items.sort((a, b) => b.bytes - a.bytes || String(a.relPath).localeCompare(String(b.relPath)))
  return items
}

function cleanPrompt(value) {
  return stripInline(value).replace(/^[-*+]\s+/, '').trim()
}

function previewPrompt(value, max = 180) {
  const plain = cleanPrompt(value)
  return clip(plain, max)
}

function catalogueRecord(id, raw, cachePath) {
  const rows = raw?.record?.rows || {}
  const identity = raw?.record?.identity || {}
  const metadata = rows.sessionListMetadata?.val || {}
  const titleInput = rows.titleInput?.val || {}
  const turns = Array.isArray(rows.turnOutline?.val?.turns) ? rows.turnOutline.val.turns : []
  const subIdentity = rows.subagent?.val?.identity
  const catalogValues = rows.subagentCatalog?.val?.head?.values
  const children = Array.isArray(catalogValues) ? catalogValues.map((entry) => entry?.childId).filter((entry) => typeof entry === 'string' && entry !== '') : []
  const firstTurn = turns[0]
  const lastTurn = turns[turns.length - 1]
  const firstPrompt = titleInput.first?.text || firstTurn?.prompt || ''
  const latestPrompt = lastTurn?.prompt || firstPrompt
  return {
    id,
    cachePath,
    title: typeof rows.title?.val === 'string' ? cleanPrompt(rows.title.val) : '',
    firstPrompt: previewPrompt(firstPrompt, 180),
    latestPrompt: previewPrompt(latestPrompt, 180),
    latestResponse: previewPrompt(lastTurn?.response || '', 140),
    createdAt: Number.isFinite(identity.createdAt) ? identity.createdAt : 0,
    lastPromptAt: Number.isFinite(metadata.lastPromptAt) ? metadata.lastPromptAt : 0,
    cwd: typeof identity.cwd === 'string' ? identity.cwd : '',
    isSubagent: Boolean(subIdentity),
    subagentLabel: typeof subIdentity?.label === 'string' ? subIdentity.label : '',
    children,
  }
}

async function mapLimit(values, limit, worker) {
  const output = new Array(values.length)
  let cursor = 0
  async function run() {
    while (cursor < values.length) {
      const index = cursor
      cursor += 1
      output[index] = await worker(values[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, () => run()))
  return output
}

async function scanSessionLogDir(abs) {
  const stats = await inspectTree(abs, { stopAtMs: 512 * 1024 * 1024 })
  if (!stats) return undefined
  return { abs, bytes: stats.bytes, fileCount: stats.fileCount, mtimeMs: stats.newestAnyMs || Date.now() }
}

async function inventorySessions(env) {
  const dshHome = path.resolve(env.dshHome)
  const sessionsRoot = path.join(dshHome, 'sessions')
  const projectionRoot = path.join(dshHome, 'storages', 'session_projcache', 'sessions')
  const records = new Map()
  const projectionFiles = await fs.readdir(projectionRoot).catch(() => [])
  await mapLimit(projectionFiles.filter((name) => name.endsWith('.json')), 12, async (name) => {
    const id = name.slice(0, -5)
    const abs = path.join(projectionRoot, name)
    const raw = await readJson(abs)
    if (!raw) return
    const cacheStat = await fs.stat(abs).catch(() => undefined)
    records.set(id, { ...catalogueRecord(id, raw, abs), cacheBytes: cacheStat?.size ?? 0 })
  })

  const logMap = new Map()
  let projectDirs = []
  try {
    projectDirs = (await fs.readdir(sessionsRoot, { withFileTypes: true })).filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
  } catch {
    projectDirs = []
  }
  for (const project of projectDirs) {
    const projectAbs = path.join(sessionsRoot, project.name)
    const sessionDirs = await fs.readdir(projectAbs, { withFileTypes: true }).catch(() => [])
    for (const entry of sessionDirs) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      const dirAbs = path.join(projectAbs, entry.name)
      const info = await scanSessionLogDir(dirAbs)
      if (info) logMap.set(entry.name, { ...info, relPath: path.posix.join('sessions', project.name, entry.name) })
    }
  }

  const childrenByParent = new Map()
  const parentOf = new Map()
  for (const record of records.values()) {
    for (const childId of record.children) {
      if (!childrenByParent.has(record.id)) childrenByParent.set(record.id, new Set())
      childrenByParent.get(record.id).add(childId)
      parentOf.set(childId, record.id)
    }
  }
  const descendantsOf = (rootId) => {
    const seen = new Set([rootId])
    const queue = [rootId]
    while (queue.length > 0) {
      const id = queue.shift()
      for (const childId of childrenByParent.get(id) ?? []) {
        if (seen.has(childId)) continue
        seen.add(childId)
        queue.push(childId)
      }
    }
    seen.delete(rootId)
    return seen
  }

  const live = new Set(Array.isArray(env.liveSessionIds) ? env.liveSessionIds : [])
  if (typeof env.currentSessionId === 'string' && env.currentSessionId !== '') live.add(env.currentSessionId)
  const archived = new Set(Array.isArray(env.archivedSessionIds) ? env.archivedSessionIds : [])
  const workspaceFilter = typeof env.workspace === 'string' && env.workspace !== '' ? keyOf(env.workspace) : undefined
  const matchesWorkspace = (id) => {
    if (workspaceFilter === undefined) return true
    const cwd = records.get(id)?.cwd
    return typeof cwd === 'string' && cwd !== '' && keyOf(cwd) === workspaceFilter
  }

  function buildEntries(ids) {
    const entries = []
    const seenPaths = new Set()
    for (const id of ids) {
      const log = logMap.get(id)
      if (log && !seenPaths.has(keyOf(log.abs))) {
        seenPaths.add(keyOf(log.abs))
        entries.push({
          originalPath: log.abs,
          baseRoot: dshHome,
          relPath: log.relPath,
          itemType: 'directory',
          bytes: log.bytes,
          fileCount: log.fileCount,
        })
      }
      const record = records.get(id)
      if (record?.cachePath) {
        const key = keyOf(record.cachePath)
        if (!seenPaths.has(key)) {
          seenPaths.add(key)
          entries.push({
            originalPath: record.cachePath,
            baseRoot: dshHome,
            relPath: path.posix.join('storages', 'session_projcache', 'sessions', path.basename(record.cachePath)),
            itemType: 'file',
            bytes: record.cacheBytes,
            fileCount: 1,
          })
        }
      }
    }
    return entries
  }

  const items = []
  const covered = new Set()
  const excludedRoots = []
  const mainRecords = [...records.values()].filter((record) => !record.isSubagent)
  for (const record of mainRecords) {
    const descendants = descendantsOf(record.id)
    const coveredIds = [record.id, ...descendants]
    if (record.id.startsWith('mnemon-')) {
      excludedRoots.push(record.id)
      for (const id of coveredIds) covered.add(id)
      continue
    }
    // A projection without a session log is not a conversation in the DSH
    // sidebar; leave it to the "会话投影缓存" global cache item instead.
    if (!logMap.has(record.id)) {
      covered.add(record.id)
      continue
    }
    for (const id of coveredIds) covered.add(id)
    if (!matchesWorkspace(record.id)) continue
    const entries = buildEntries(coveredIds)
    if (entries.length === 0) continue
    const logIds = coveredIds.filter((id) => logMap.has(id))
    const protectedReasons = []
    if (coveredIds.some((id) => live.has(id))) protectedReasons.push('live-session')
    const bytes = entries.reduce((sum, entry) => sum + entry.bytes, 0)
    const childRecords = descendants.size
    const childLogs = Math.max(0, logIds.length - (logMap.has(record.id) ? 1 : 0))
    const title = clip(record.title || record.firstPrompt || '未命名会话', 70)
    const updatedAt = Math.max(record.lastPromptAt || 0, record.createdAt || 0, ...logIds.map((id) => logMap.get(id)?.mtimeMs || 0))
    const workspaceTitle = record.cwd ? path.basename(record.cwd) || record.cwd : ''
    const descriptionParts = []
    if (record.firstPrompt) descriptionParts.push(`首次提问：${record.firstPrompt}`)
    else descriptionParts.push('没有可读的首次提问，可能是空会话或仅含子任务。')
    if (record.latestPrompt && record.latestPrompt !== record.firstPrompt) descriptionParts.push(`最近：${record.latestPrompt}`)
    items.push({
      id: itemId('sessions', record.id),
      category: 'sessions',
      title,
      description: clip(descriptionParts.join(' '), 320),
      typeLabel: logIds.length === 0 ? '仅剩投影缓存' : '会话',
      pathLabel: `会话 · ${record.id}${workspaceTitle ? ` · ${workspaceTitle}` : ''}`,
      sessionId: record.id,
      archived: archived.has(record.id),
      bytes,
      fileCount: entries.reduce((sum, entry) => sum + (entry.fileCount || 0), 0),
      updatedAt,
      createdAt: record.createdAt || updatedAt,
      protectedReasons,
      meta: {
        firstPrompt: record.firstPrompt,
        latestPrompt: record.latestPrompt,
        subagentCount: childRecords,
        subagentLogCount: childLogs,
        logCount: logIds.length,
        workspace: workspaceTitle,
        archived: archived.has(record.id),
      },
      entries,
    })
  }

  const exclusions = new Set()
  for (const rootId of excludedRoots) {
    exclusions.add(rootId)
    for (const id of descendantsOf(rootId)) exclusions.add(id)
  }
  const orphanIds = new Set()
  for (const id of records.keys()) if (!covered.has(id) && !exclusions.has(id) && !id.startsWith('mnemon-') && matchesWorkspace(id)) orphanIds.add(id)
  for (const id of logMap.keys()) if (!covered.has(id) && !exclusions.has(id) && !id.startsWith('mnemon-') && matchesWorkspace(id)) orphanIds.add(id)
  const orphanEntries = buildEntries([...orphanIds])
  if (orphanEntries.length > 0) {
    const orphanLogs = [...orphanIds].filter((id) => logMap.has(id)).length
    const orphanProtected = [...orphanIds].some((id) => live.has(id)) ? ['live-session'] : []
    items.push({
      id: itemId('sessions', 'orphan-subagents'),
      category: 'sessions',
      title: `未归属会话日志（${orphanLogs || orphanIds.size} 个）`,
      description: '旧版子代理、自动任务或找不到父会话的残留日志与投影缓存；不在左侧用户会话列表中单独显示。',
      typeLabel: '孤立日志组',
      pathLabel: 'DSH sessions · 未归属子代理/历史残留',
      bytes: orphanEntries.reduce((sum, entry) => sum + entry.bytes, 0),
      fileCount: orphanEntries.reduce((sum, entry) => sum + (entry.fileCount || 0), 0),
      updatedAt: Math.max(...[...orphanIds].map((id) => Math.max(logMap.get(id)?.mtimeMs || 0, records.get(id)?.lastPromptAt || 0, 0)), 0) || Date.now(),
      createdAt: 0,
      archived: false,
      protectedReasons: orphanProtected,
      meta: { orphanCount: orphanIds.size, orphanLogs, subagentCount: orphanIds.size, subagentLogCount: orphanLogs, logCount: orphanLogs },
      entries: orphanEntries,
    })
  }
  items.sort((a, b) => b.bytes - a.bytes || b.updatedAt - a.updatedAt)
  return items
}

async function describeCachePaths(env, spec, pathSpecs) {
  const entries = []
  let bytes = 0
  let files = 0
  let newest = 0
  let incomplete = false
  for (const specEntry of pathSpecs) {
    const abs = specEntry.abs
    const stat = await inspectTree(abs)
    if (!stat || stat.bytes === 0 && stat.fileCount === 0 && stat.dirCount === 0) continue
    bytes += stat.bytes
    files += stat.fileCount
    newest = Math.max(newest, stat.newestAnyMs || 0)
    if (stat.incomplete) incomplete = true
    entries.push({
      originalPath: abs,
      baseRoot: specEntry.baseRoot,
      relPath: specEntry.relPath,
      itemType: stat.dirCount > 0 || stat.fileCount > 1 ? 'directory' : 'file',
      bytes: stat.bytes,
      fileCount: stat.fileCount,
    })
  }
  if (entries.length === 0) return undefined
  const reasons = [...(spec.protectedReasons || [])]
  if (incomplete && reasons.length === 0) reasons.push('unreadable-or-changing')
  return {
    id: itemId('caches', spec.key),
    category: 'caches',
    key: spec.key,
    title: spec.title,
    description: spec.description,
    typeLabel: spec.typeLabel || '可重建缓存',
    pathLabel: spec.pathLabel || entries.map((entry) => entry.relPath).join('、'),
    bytes,
    fileCount: files,
    updatedAt: newest || Date.now(),
    createdAt: newest || Date.now(),
    protectedReasons: reasons,
    meta: { cacheKey: spec.key, partLabels: spec.partLabels || [] },
    entries,
  }
}

async function inventoryCaches(env) {
  const dshHome = path.resolve(env.dshHome)
  const appDataDir = env.appDataDir ? path.resolve(env.appDataDir) : path.join(path.dirname(dshHome), 'appdata', 'userdata')
  const existsDir = async (abs) => {
    try {
      const stat = await fs.stat(abs)
      return stat.isDirectory()
    } catch {
      return false
    }
  }
  const items = []
  const specs = []
  const specifiedUnderCache = new Set()

  specs.push({
    key: 'attachment-cache',
    title: '图片附件派生缓存',
    description: '会话显示与模型请求使用的缩放/编码图片缓存，可按原始附件重新生成。',
    typeLabel: '可重建缓存',
    pathSpecs: [{ abs: path.join(dshHome, 'cache', 'attachments'), baseRoot: dshHome, relPath: 'cache/attachments' }],
  })
  specifiedUnderCache.add('attachments')
  specs.push({
    key: 'theme-cache',
    title: 'Claude 风格主题缓存',
    description: '界面主题资源缓存，可按需要重建。',
    typeLabel: '可重建缓存',
    pathSpecs: [{ abs: path.join(dshHome, 'cache', 'dsh-claude-style'), baseRoot: dshHome, relPath: 'cache/dsh-claude-style' }],
  })
  specifiedUnderCache.add('dsh-claude-style')
  // Unknown sibling entries in DSH_HOME/cache are still derived caches; label them generically.
  for (const entry of await fs.readdir(path.join(dshHome, 'cache'), { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || specifiedUnderCache.has(entry.name)) continue
    specs.push({
      key: `cache-${entry.name}`,
      title: `DSH 缓存：${entry.name}`,
      description: `位于 DSH_HOME/cache/${entry.name} 的缓存目录，可重建；删除后对应功能会自动重新生成。`,
      typeLabel: '可重建缓存',
      pathSpecs: [{ abs: path.join(dshHome, 'cache', entry.name), baseRoot: dshHome, relPath: `cache/${entry.name}` }],
    })
  }
  specs.push({
    key: 'ops-shells',
    title: 'dsh-ops 持久终端会话快照',
    description: 'dsh-ops 保存的持久 PowerShell/Bash 会话记录与输出日志。清理后旧终端的回看输出会丢失，不影响项目文件。',
    typeLabel: '终端会话缓存',
    pathSpecs: [{ abs: path.join(dshHome, 'dsh-ops', 'shells'), baseRoot: dshHome, relPath: 'dsh-ops/shells' }],
  })
  specs.push({
    key: 'session-projcache',
    title: '会话投影缓存（标题/预览/统计）',
    description: '从会话日志派生的标题、轮次摘要、统计和预览缓存；可重建，不会删除会话日志本身。',
    typeLabel: '可重建缓存',
    pathSpecs: [{ abs: path.join(dshHome, 'storages', 'session_projcache'), baseRoot: dshHome, relPath: 'storages/session_projcache' }],
  })
  const appCacheNames = ['Cache', 'Code Cache', 'GPUCache', 'GrShaderCache', 'ShaderCache', 'DawnGraphiteCache', 'DawnWebGPUCache']
  const appCachePaths = []
  for (const name of appCacheNames) {
    const abs = path.join(appDataDir, name)
    if (await existsDir(abs)) appCachePaths.push({ abs, baseRoot: appDataDir, relPath: name })
  }
  if (appCachePaths.length > 0) {
    specs.push({
      key: 'desktop-app-caches',
      title: '桌面应用渲染与网络缓存',
      description: 'Electron 的 HTTP 缓存、代码缓存、GPU/着色器缓存。应用会自动重建；运行中部分文件可能被占用，清理后可能需要刷新或重启。',
      typeLabel: '应用缓存',
      pathLabel: 'appdata/userdata/{Cache, Code Cache, GPU*Cache, Shader*Cache}',
      pathSpecs: appCachePaths,
    })
  }
  specs.push({
    key: 'user-attachments',
    title: '会话共享附件（不是缓存，受保护）',
    description: '上传和会话引用的原始图片/文件，不会自动重建。整批删除会让旧会话里的图片打不开，所以这里只展示、不可勾选；清理旧会话也不会自动删除它。',
    typeLabel: '受保护附件',
    pathSpecs: [{ abs: path.join(dshHome, 'attachments'), baseRoot: dshHome, relPath: 'attachments' }],
    protectedReasons: ['user-attachments'],
  })
  for (const spec of specs) {
    if (spec.pathSpecs.length === 0) continue
    const item = await describeCachePaths(env, spec, spec.pathSpecs)
    if (item) items.push(item)
  }
  items.sort((a, b) => {
    const aProtected = a.protectedReasons.length > 0 ? 1 : 0
    const bProtected = b.protectedReasons.length > 0 ? 1 : 0
    return aProtected - bProtected || b.bytes - a.bytes
  })
  return items
}

function assertCategory(category) {
  if (!CATALOG_CATEGORIES.includes(category)) throw new Error(`unknown catalog category: ${String(category)}`)
}

function assertEnv(env) {
  if (!env || typeof env.dshHome !== 'string' || env.dshHome === '') throw new Error('dshHome is required')
  if (!path.isAbsolute(env.dshHome)) throw new Error('dshHome must be absolute')
}

async function inventoryInternal(category, env) {
  assertCategory(category)
  assertEnv(env)
  if (category === 'projects') {
    if (typeof env.workspace !== 'string' || env.workspace === '') throw new Error('workspace is required for projects')
    return inventoryProjects(env)
  }
  if (category === 'sessions') return inventorySessions(env)
  return inventoryCaches(env)
}

function publicItem(item) {
  const { entries, ...rest } = item
  return { ...rest, entriesCount: entries.length }
}

/** Read-only categorized inventory. */
export async function buildCatalogInventory(category, env) {
  const items = await inventoryInternal(category, env)
  const publicItems = items.map(publicItem)
  return {
    ok: true,
    category,
    generatedAt: new Date().toISOString(),
    summary: {
      itemCount: publicItems.length,
      cleanableCount: publicItems.filter((item) => item.protectedReasons.length === 0 && item.entriesCount > 0).length,
      protectedCount: publicItems.filter((item) => item.protectedReasons.length > 0).length,
      totalBytes: publicItems.reduce((sum, item) => sum + item.bytes, 0),
      cleanableBytes: publicItems.reduce((sum, item) => sum + (item.protectedReasons.length === 0 ? item.bytes : 0), 0),
    },
    items: publicItems,
  }
}

function allowedRoots(env) {
  const roots = []
  for (const value of [env.workspace, env.dshHome, env.appDataDir, env.appDataDir ? undefined : path.join(path.dirname(path.resolve(env.dshHome)), 'appdata', 'userdata')]) {
    if (typeof value === 'string' && value !== '') roots.push(path.resolve(value))
  }
  return [...new Set(roots)]
}

function validateEntryForClean(entry, roots) {
  if (!entry || typeof entry.originalPath !== 'string') throw new Error('invalid inventory entry')
  const original = path.resolve(entry.originalPath)
  if (!roots.some((root) => isInside(root, original))) throw new Error('entry is outside managed roots')
  if (path.parse(original).root === original) throw new Error('refusing to move a filesystem root')
  if (typeof entry.baseRoot !== 'string' || !isInside(path.resolve(entry.baseRoot), original)) throw new Error('entry is outside its recorded root')
  return original
}

/** Move user-selected catalog items into DSH_HOME/.artifact-keeper/trash. */
export async function cleanCatalog(category, request = {}, env = {}) {
  assertCategory(category)
  assertEnv(env)
  if (request.confirm !== true) throw new Error('confirm: true is required')
  const ids = Array.isArray(request.itemIds)
    ? [...new Set(request.itemIds.filter((id) => typeof id === 'string' && id !== ''))]
    : []
  if (ids.length === 0) throw new Error('itemIds must contain at least one selected item id')
  const now = Number.isFinite(env.now) ? env.now : Date.now()
  const allItems = await inventoryInternal(category, env)
  const byId = new Map(allItems.map((item) => [item.id, item]))
  const selected = []
  const errors = []
  for (const id of ids) {
    const item = byId.get(id)
    if (!item) {
      errors.push({ id, title: '', reason: 'not-found-or-no-longer-listed' })
      continue
    }
    if (item.protectedReasons.length > 0) {
      errors.push({ id, title: item.title, reason: 'protected:' + item.protectedReasons.join(',') })
      continue
    }
    if (!Array.isArray(item.entries) || item.entries.length === 0) {
      errors.push({ id, title: item.title, reason: 'nothing-to-move' })
      continue
    }
    selected.push(item)
  }
  if (selected.length === 0) {
    return { ok: false, category, batchId: null, store: 'catalog', moved: [], errors, quarantinedBytes: 0, quarantinedItems: 0, reclaimedBytes: 0 }
  }
  const roots = allowedRoots(env)
  const batchId = makeBatchId(now)
  const batchDir = path.join(trashRoot(path.resolve(env.dshHome)), batchId)
  await fs.mkdir(path.join(batchDir, 'payload'), { recursive: true })
  const manifest = {
    version: 1,
    batchId,
    store: 'catalog',
    createdAt: now,
    complete: false,
    autoPurge: false,
    categories: [...new Set(selected.map((item) => item.category))],
    items: [],
    entries: [],
  }
  await atomicWrite(path.join(batchDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  const moved = []
  const movedItemIds = new Set()
  let entryIndex = 0
  for (const item of selected) {
    let itemBytes = 0
    let itemMoved = false
    for (const entry of item.entries) {
      if (request.signal?.aborted) {
        errors.push({ id: item.id, title: item.title, reason: 'aborted' })
        break
      }
      let original
      try {
        original = validateEntryForClean(entry, roots)
      } catch (error) {
        errors.push({ id: item.id, title: item.title, reason: error.message })
        continue
      }
      const payloadRel = `payload/${String(entryIndex).padStart(3, '0')}`
      const payloadAbs = path.join(batchDir, ...payloadRel.split('/'))
      try {
        await movePath(original, payloadAbs)
      } catch (error) {
        errors.push({ id: item.id, title: item.title, reason: `move-failed:${error.code || error.message}` })
        continue
      }
      entryIndex += 1
      itemMoved = true
      itemBytes += Number.isFinite(entry.bytes) ? entry.bytes : 0
      manifest.entries.push({
        originalPath: original,
        baseRoot: path.resolve(entry.baseRoot),
        relPath: entry.relPath,
        itemType: entry.itemType,
        bytes: entry.bytes,
        fileCount: entry.fileCount,
        category: item.category,
        itemId: item.id,
        itemTitle: item.title,
        label: item.title,
        payload: payloadRel,
      })
      await atomicWrite(path.join(batchDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n').catch(() => {})
    }
    if (itemMoved) {
      movedItemIds.add(item.id)
      moved.push({ id: item.id, title: item.title, bytes: itemBytes, category: item.category })
    }
  }
  manifest.items = moved
  manifest.complete = true
  await atomicWrite(path.join(batchDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  if (movedItemIds.size === 0) {
    await fs.rm(batchDir, { recursive: true, force: true })
    return { ok: false, category, batchId: null, store: 'catalog', moved: [], errors, quarantinedBytes: 0, quarantinedItems: 0, reclaimedBytes: 0 }
  }
  return {
    ok: true,
    category,
    batchId,
    store: 'catalog',
    moved,
    errors,
    quarantinedBytes: moved.reduce((sum, item) => sum + item.bytes, 0),
    quarantinedItems: moved.length,
    reclaimedBytes: 0,
    autoPurge: false,
  }
}

export async function listCatalogTrash(dshHome) {
  if (typeof dshHome !== 'string' || dshHome === '') throw new Error('dshHome is required')
  const root = trashRoot(path.resolve(dshHome))
  let entries
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch (error) {
    if (missing(error)) return []
    throw error
  }
  const batches = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !BATCH_ID_RE.test(entry.name)) continue
    const dir = path.join(root, entry.name)
    let manifest
    try {
      manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'))
    } catch {
      const stat = await fs.stat(dir).catch(() => undefined)
      const bytes = await inspectTree(dir).then((value) => value?.bytes ?? 0).catch(() => 0)
      batches.push({
        batchId: entry.name,
        store: 'catalog',
        category: 'unknown',
        createdAt: stat?.mtimeMs || 0,
        expiresAt: null,
        expired: false,
        autoPurge: false,
        complete: false,
        unreadable: true,
        bytes,
        itemCount: 0,
        items: [],
      })
      continue
    }
    const rawEntries = Array.isArray(manifest.entries) ? manifest.entries : []
    const rawItems = Array.isArray(manifest.items) && manifest.items.length > 0
      ? manifest.items
      : rawEntries.map((entry) => ({ id: entry.itemId, title: entry.label || entry.itemTitle || entry.relPath, category: entry.category, bytes: entry.bytes }))
    const categories = Array.isArray(manifest.categories) && manifest.categories.length > 0
      ? manifest.categories
      : [...new Set(rawEntries.map((entry) => entry.category).filter(Boolean))]
    batches.push({
      batchId: entry.name,
      store: 'catalog',
      category: categories.length === 1 ? categories[0] : categories.join(','),
      categories,
      createdAt: Number.isFinite(manifest.createdAt) ? manifest.createdAt : 0,
      expiresAt: null,
      expired: false,
      autoPurge: false,
      complete: manifest.complete === true,
      unreadable: false,
      bytes: rawItems.reduce((sum, item) => sum + (Number.isFinite(item.bytes) ? item.bytes : 0), 0),
      itemCount: rawItems.length,
      items: rawItems.map((item) => ({
        id: item.id,
        title: item.title,
        category: item.category,
        bytes: item.bytes,
      })),
      entryCount: rawEntries.length,
    })
  }
  batches.sort((a, b) => b.createdAt - a.createdAt)
  return batches
}

/** Restore one catalog batch without overwriting existing paths. */
export async function restoreCatalogBatch(dshHome, batchId, options = {}) {
  if (typeof dshHome !== 'string' || dshHome === '') throw new Error('dshHome is required')
  if (typeof batchId !== 'string' || !BATCH_ID_RE.test(batchId)) throw new Error('invalid batchId')
  const realHome = await fs.realpath(dshHome)
  const batchDir = path.join(trashRoot(realHome), batchId)
  const manifestFile = path.join(batchDir, 'manifest.json')
  let manifest
  try {
    manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'))
  } catch {
    return { ok: false, batchId, restored: [], conflicts: [{ relPath: null, reason: 'manifest-unreadable' }] }
  }
  const entries = Array.isArray(manifest.entries) ? manifest.entries : []
  const restored = []
  const conflicts = []
  const remaining = []
  for (const entry of entries) {
    if (options.signal?.aborted) {
      remaining.push(entry)
      continue
    }
    const original = typeof entry.originalPath === 'string' ? path.resolve(entry.originalPath) : ''
    const baseRoot = typeof entry.baseRoot === 'string' ? path.resolve(entry.baseRoot) : ''
    const payload = path.join(batchDir, ...String(entry.payload || '').split('/'))
    if (original === '' || baseRoot === '' || path.parse(original).root === original || !isInside(baseRoot, original) || !isInside(batchDir, payload)) {
      conflicts.push({ relPath: entry.relPath || null, title: entry.label || null, reason: 'path-validation-failed' })
      remaining.push(entry)
      continue
    }
    const payloadStat = await fs.lstat(payload).catch(() => undefined)
    if (!payloadStat) {
      conflicts.push({ relPath: entry.relPath || null, title: entry.label || null, reason: 'payload-missing' })
      continue
    }
    const exists = await fs.lstat(original).catch(() => undefined)
    if (exists) {
      conflicts.push({ relPath: entry.relPath || null, title: entry.label || null, reason: 'target-exists' })
      remaining.push(entry)
      continue
    }
    try {
      await fs.mkdir(path.dirname(original), { recursive: true })
      await movePath(payload, original)
      restored.push({ relPath: entry.relPath || original, title: entry.label || '', category: entry.category || '', bytes: entry.bytes || 0 })
    } catch (error) {
      conflicts.push({ relPath: entry.relPath || null, title: entry.label || null, reason: `restore-failed:${error.code || error.message}` })
      remaining.push(entry)
    }
  }
  if (remaining.length === 0) {
    await fs.rm(batchDir, { recursive: true, force: true })
  } else {
    manifest.entries = remaining
    const remainingIds = new Set(remaining.map((entry) => entry.itemId))
    manifest.items = (Array.isArray(manifest.items) ? manifest.items : []).filter((item) => remainingIds.has(item.id))
    await atomicWrite(manifestFile, JSON.stringify(manifest, null, 2) + '\n')
  }
  return { ok: restored.length > 0 && conflicts.length === 0, batchId, restored, conflicts }
}

/**
 * Permanently remove catalog recycle-bin batches. Catalog cleanup is never
 * automatic; the user must click empty / delete forever and confirm.
 */
export async function purgeCatalogTrash(dshHome, request = {}) {
  if (typeof dshHome !== 'string' || dshHome === '') throw new Error('dshHome is required')
  if (request.confirm !== true) throw new Error('confirm: true is required to permanently delete catalog trash')
  const root = trashRoot(path.resolve(dshHome))
  const batches = await listCatalogTrash(dshHome)
  const wantedIds = Array.isArray(request.batchIds)
    ? [...new Set(request.batchIds.filter((id) => typeof id === 'string' && id !== ''))]
    : []
  let selected
  if (wantedIds.length > 0) selected = batches.filter((batch) => wantedIds.includes(batch.batchId))
  else if (request.all === true) selected = batches
  else selected = []
  if (wantedIds.length > 0 && selected.length !== wantedIds.length) {
    const found = new Set(selected.map((batch) => batch.batchId))
    const missingIds = wantedIds.filter((id) => !found.has(id))
    throw new Error('unknown batchId: ' + missingIds.join(', '))
  }
  const removed = []
  for (const batch of selected) {
    if (!BATCH_ID_RE.test(batch.batchId)) continue
    const dir = path.join(root, batch.batchId)
    if (!isInside(root, dir)) continue
    await fs.rm(dir, { recursive: true, force: true })
    removed.push({ batchId: batch.batchId, bytes: batch.bytes, itemCount: batch.itemCount })
  }
  return {
    ok: true,
    removed,
    removedBatches: removed.length,
    reclaimedBytes: removed.reduce((sum, batch) => sum + batch.bytes, 0),
  }
}
