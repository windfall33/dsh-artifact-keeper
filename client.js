/* global window, document, fetch */
/**
 * Artifact Keeper browser half.
 *
 * One Settings section and one compact composer entry open the same categorized
 * dashboard: scratch/cache, projects, conversations, global caches, recycle bin.
 * All data comes from same-origin `/artifact-keeper/*` Host routes.
 */
window.__ModuleLoader__.load({
  id: 'dsh-artifact-keeper',
  factory(require) {
    const React = require('react')
    let ReactDOM
    try {
      ReactDOM = require('react-dom')
    } catch {
      ReactDOM = undefined
    }
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React
    const NS = 'dsh-artifact-keeper'
    const API = '/artifact-keeper'

    const DICTIONARIES = {
      en: {
        nav: 'Artifact keeper',
        title: 'Artifact keeper',
        subtitle: 'Review and clean scratch files, old projects, conversations and caches. Nothing is deleted until you select it.',
        workspace: 'Workspace',
        loading: 'Loading…',
        retry: 'Retry',
        loadFailed: 'Load failed: {error}',
        actionFailed: 'Operation failed: {error}',
        close: 'Close',
        quickTitle: 'Artifact keeper: review and clean files',
        quickShort: 'Files',
        safetyNote: 'Scratch cleanup only scans configured scratch roots and cache names. Whole projects, conversations and global caches are listed in their own tabs and are only moved after you select and confirm. Project/session/cache recycle-bin batches are never auto-purged. This plugin never clears RAM or kills processes.',
        tabScratch: 'Scratch & cache',
        tabProjects: 'Projects',
        tabSessions: 'Conversations',
        tabCaches: 'Global caches',
        tabTrash: 'Recycle bin',
        rescan: 'Rescan',
        scanning: 'Scanning…',
        autoOn: 'Auto cleanup on',
        autoOff: 'Auto cleanup off',
        policy: 'Grace {h}h · Recycle bin kept {d} days',
        statTotal: 'Scratch & cache',
        statCleanable: 'Cleanable',
        statProtected: 'Protected',
        statTotalSub: '{n} items · {files} files',
        statCleanableSub: '{n} items · no protection flags',
        statProtectedSub: '{n} in grace period',
        hint: 'Cleanup first moves items into the workspace recycle bin (.artifact-keeper). Disk space is reclaimed only after you empty the bin or the retention period expires.',
        filterAll: 'All',
        filterCleanable: 'Cleanable',
        filterProtected: 'Protected',
        filterYoung: 'In grace',
        selectSafe: 'Select auto-eligible',
        clearSelection: 'Clear',
        includeYoung: 'Allow items within the grace period',
        cleanSelected: 'Move selected to bin',
        selectedCount: '{n} selected · {size}',
        pin: 'Pin',
        unpin: 'Unpin',
        kindScratch: 'scratch',
        kindCache: 'cache',
        typeDirectory: 'folder',
        typeFile: 'file',
        tagYoung: 'in grace',
        tagEligible: 'cleanable',
        tagProtected: 'protected',
        tagArchived: 'archived',
        showArchived: 'Show archived',
        pinnedReason: 'pinned: {path}',
        patternReason: 'rule: {pattern}',
        profileDepReason: 'profile dependency: {name}',
        packageRefReason: 'package reference: {name}',
        deliverableReason: 'session deliverable',
        gitReason: 'contains .git repository',
        linkReason: 'symlink or junction',
        unreadableReason: 'unreadable or changing',
        ageJustNow: '<1h',
        ageHours: '{h}h',
        ageDays: '{d}d',
        empty: 'No scratch files or caches found in this workspace.',
        emptyFilter: 'Nothing matches this filter.',
        truncated: 'Showing the first {shown} of {total} items; largest first.',
        warnings: 'Scan notes: {text}',
        confirmClean: 'Move the selected {n} item(s) ({size}) into the workspace recycle bin?\n\nThey disappear from their current paths and can be restored from the bin. This scratch bin auto-purges after its retention period.\n\nContinue?',
        cleanedNotice: 'Moved {n} item(s) / {size} into the recycle bin. Open the Recycle bin tab to restore them, or empty it to reclaim disk space.',
        skippedNotice: '{n} item(s) were skipped.',
        cleanFailed: 'Nothing was cleaned. {detail}',
        pinnedNotice: 'Pinned. Future cleanups will skip this path.',
        unpinnedNotice: 'Pin removed.',
        catProjectsHint: 'Each row is one whole top-level folder in the workspace, including its node_modules and .git. Descriptions come from its README, package.json, or its contents. Moving a project puts the entire folder into the catalog recycle bin; it is never auto-purged.',
        catSessionsHint: 'Shows the same user conversations as the DSH sidebar for the selected workspace (system mnemon sessions and projection-only leftovers are hidden). Archived state follows the DSH sidebar live: archived rows are hidden by default and marked when you turn on Show archived. Each row includes its child subagent logs and projection cache. Live/current conversations are protected. Deleting or restoring a conversation also refreshes the DSH session list; shared attachments are not deleted.',
        catCachesHint: 'Global caches are not tied to one workspace. Each row explains what it is used for. Rows marked protected (shared attachments) cannot be selected. Cleanup moves the cache into the catalog recycle bin; empty the bin to reclaim disk space.',
        catTrashHint: 'This bin combines the workspace scratch/cache bin and the project/conversation/global-cache bin. Scratch batches expire automatically after their retention period; project/session/cache batches are kept until you permanently delete them.',
        catalogRefresh: 'Refresh list',
        catalogLoading: 'Building list…',
        catalogEmpty: 'Nothing to list in this category yet.',
        catalogEmptyFilter: 'Nothing matches this filter.',
        archivedHiddenHint: 'All conversations here are archived. Turn on Show archived to view them.',
        catalogTotalSub: '{n} rows',
        catalogCleanableSub: '{n} selectable',
        catalogProtectedSub: '{n} protected',
        moveToTrash: 'Move selected to bin',
        confirmProject: 'Move the selected {n} project folder(s) ({size}) into the catalog recycle bin?\n\nThe whole folders leave their current locations, including source code, node_modules, .git and outputs. You can restore them from the Recycle bin tab. Project batches are never auto-purged.\n\nContinue?',
        confirmSession: 'Move the selected {n} conversation(s) ({size}, including subagent logs and projection cache) into the catalog recycle bin?\n\nLive conversations are refused. Restore is available in the Recycle bin tab. Refresh the page or restart DSH to refresh the sidebar; shared attachments are not touched.\n\nContinue?',
        confirmCache: 'Move the selected {n} global cache item(s) ({size}) into the catalog recycle bin?\n\nRebuildable caches will regenerate when needed; files currently in use may be skipped. Shared attachments are protected and will not be moved. Empty the recycle bin to reclaim disk space.\n\nContinue?',
        catalogMoved: 'Moved {n} item(s) / {size} into the catalog recycle bin (batch {batchId}). They are kept until you empty the Recycle bin tab.',
        catalogMovedSome: '{m} item(s) were skipped.',
        catalogCleanFailed: 'Nothing was cleaned. {detail}',
        catalogReasonLive: 'in use by a live conversation',
        catalogReasonAttachments: 'shared user attachments · protected, not a cache',
        sessionSubagents: '{n} subagent log(s)',
        trashTitle: 'Recycle bin',
        trashEmpty: 'The recycle bin is empty.',
        trashMeta: '{n} row(s) · {size} · deleted {deleted} · {expiry}',
        trashExpiresOn: 'expires {date}',
        trashExpired: 'expired',
        trashNoAutoPurge: 'kept until manually emptied; never auto-purged',
        trashUnreadable: 'Manifest unreadable; only permanent deletion is available.',
        restore: 'Restore',
        deleteForever: 'Delete forever',
        purgeAll: 'Empty recycle bin',
        confirmPurgeBatch: 'Permanently delete batch {id} ({size})? This cannot be undone.',
        confirmPurgeAll: 'Permanently delete all {n} batch(es) in the recycle bin ({size})? This cannot be undone.',
        purgedNotice: 'Permanently deleted {n} batch(es), freed {size}.',
        restoredNotice: 'Restored {n} entry/entries.',
        restoredPartial: 'Restored {n} entry/entries; {m} could not be restored: {detail}',
        trashStoreWorkspace: 'Scratch & cache bin',
        trashStoreCatalog: 'Project/conversation/cache bin',
        trashCategoryScratch: 'scratch & cache',
        trashCategoryProjects: 'project',
        trashCategorySessions: 'conversation',
        trashCategoryCaches: 'global cache',
        trashCategoryMixed: 'mixed categories',
        trashCategoryUnknown: 'unknown source',
        trashContains: 'Contains: {names}',
      },
      zh: {
        nav: '产出管家',
        title: '产出管家',
        subtitle: '分类盘点临时文件、旧项目、旧会话和缓存；只有你勾选并确认后才会移动。',
        workspace: '工作区',
        loading: '加载中…',
        retry: '重试',
        loadFailed: '加载失败：{error}',
        actionFailed: '操作失败：{error}',
        close: '关闭',
        quickTitle: '产出管家：分类盘点与清理',
        quickShort: '产出',
        safetyNote: '临时与缓存只扫描配置的临时目录和缓存目录；项目、会话、全局缓存分别列在各自分类里，选中并确认后才会移入回收站。项目/会话/全局缓存回收站不会自动彻底删除。本插件不会清理内存或结束进程。',
        tabScratch: '临时与缓存',
        tabProjects: '项目',
        tabSessions: '会话',
        tabCaches: '全局缓存',
        tabTrash: '回收站',
        rescan: '重新扫描',
        scanning: '正在扫描…',
        autoOn: '自动清理已开启',
        autoOff: '自动清理关闭',
        policy: '宽限期 {h} 小时 · 回收站保留 {d} 天',
        statTotal: '临时与缓存',
        statCleanable: '可清理',
        statProtected: '受保护',
        statTotalSub: '{n} 项 · {files} 个文件',
        statCleanableSub: '{n} 项 · 无保护标记',
        statProtectedSub: '宽限期内 {n} 项',
        hint: '清理会先把项目移入工作区内的 .artifact-keeper 回收站；清空回收站或到期后，磁盘空间才会真正释放。',
        filterAll: '全部',
        filterCleanable: '可清理',
        filterProtected: '受保护',
        filterYoung: '宽限期',
        selectSafe: '选择可自动清理项',
        clearSelection: '清空选择',
        includeYoung: '允许清理宽限期内的项',
        cleanSelected: '清理所选',
        selectedCount: '已选 {n} 项 · {size}',
        pin: '保护',
        unpin: '取消保护',
        kindScratch: '临时',
        kindCache: '缓存',
        typeDirectory: '目录',
        typeFile: '文件',
        tagYoung: '宽限期',
        tagEligible: '可清理',
        tagProtected: '受保护',
        tagArchived: '已归档',
        showArchived: '显示已归档',
        pinnedReason: '已固定：{path}',
        patternReason: '保护规则：{pattern}',
        profileDepReason: '配置依赖：{name}',
        packageRefReason: '项目依赖：{name}',
        deliverableReason: '会话交付物',
        gitReason: '含 .git 仓库',
        linkReason: '符号链接或联接点',
        unreadableReason: '无法读取或正在变化',
        ageJustNow: '不到 1 小时',
        ageHours: '{h} 小时',
        ageDays: '{d} 天',
        empty: '当前工作区没有可扫描的临时文件或缓存。',
        emptyFilter: '当前筛选条件下没有项目。',
        truncated: '仅显示前 {shown} 项，共 {total} 项；占用较大的排在前面。',
        warnings: '扫描提示：{text}',
        confirmClean: '将选中的 {n} 项（{size}）移入工作区临时回收站？\n\n它们会从原位置消失，可在回收站标签还原；临时回收站到期后会自动清空。\n\n继续吗？',
        cleanedNotice: '已移入回收站 {n} 项 / {size}。到「回收站」标签可还原，清空回收站或到期后释放磁盘。',
        skippedNotice: '另有 {n} 项被跳过。',
        cleanFailed: '没有清理任何项目。{detail}',
        pinnedNotice: '已保护该路径，后续清理会跳过它。',
        unpinnedNotice: '已取消保护。',
        catProjectsHint: '每行是工作区里的一个顶层项目目录，大小包含 node_modules 和 .git。说明来自 README、package.json 或目录内容，方便回忆它是什么。清理会把整个目录移入项目/会话/缓存回收站，永不自动彻底删除。',
        catSessionsHint: '只列当前所选工作区的用户会话，与 DSH 侧栏对齐；隐藏 mnemon 自动任务会话和只剩投影缓存的残留。归档状态实时跟随侧栏：默认隐藏已归档，勾选「显示已归档」后列出并标出。每个会话包含它的子代理日志与投影缓存。正在使用或当前会话受保护。删除或还原会话会自动刷新 DSH 左侧会话列表；共享附件不会被删除。',
        catCachesHint: '全局缓存不属于单个工作区，每行都写明它是什么、做什么用。标为受保护的共享附件不可选。清理只是移入独立回收站，要释放磁盘需要到回收站手动清空；会话投影缓存可重建，但会让标题和预览暂时重新生成。',
        catTrashHint: '这里合并两类回收站：临时与缓存回收站到期自动清空；项目/会话/全局缓存回收站长期保留，不会自动删除。',
        catalogRefresh: '重新盘点',
        catalogLoading: '正在盘点…',
        catalogEmpty: '当前分类没有可列出的项目。',
        catalogEmptyFilter: '当前筛选条件下没有项目。',
        archivedHiddenHint: '这里的会话都已归档；勾选「显示已归档」后查看或清理。',
        catalogTotalSub: '共 {n} 行',
        catalogCleanableSub: '{n} 项可选',
        catalogProtectedSub: '{n} 项受保护',
        moveToTrash: '移入回收站',
        confirmProject: '将选中的 {n} 个项目目录（{size}）整体移入项目/会话/缓存回收站？\n\n源码、node_modules、.git 和产物都会一起离开原位置，可在「回收站」标签还原。项目批次不会被自动彻底删除。\n\n继续吗？',
        confirmSession: '将选中的 {n} 个会话（{size}，含子代理日志与投影缓存）移入独立回收站？\n\n正在使用的会话会被拒绝。可在「回收站」标签还原；清理后请刷新页面或重启 DSH 让左侧列表更新；共享附件不会动。\n\n继续吗？',
        confirmCache: '将选中的 {n} 个全局缓存项（{size}）移入独立回收站？\n\n可重建缓存会在需要时重新生成；被占用的文件可能跳过。共享附件受保护，不会移动。要释放磁盘需到回收站手动清空。\n\n继续吗？',
        catalogMoved: '已移入独立回收站：{n} 项 / {size}（批次 {batchId}）。不会自动彻底删除，请到「回收站」标签还原或手动清空。',
        catalogMovedSome: '另有 {m} 项被跳过。',
        catalogCleanFailed: '没有清理任何项目。{detail}',
        catalogReasonLive: '正在被存活会话使用',
        catalogReasonAttachments: '会话共享附件 · 受保护，不是缓存',
        sessionSubagents: '{n} 个子代理日志',
        trashTitle: '回收站',
        trashEmpty: '回收站是空的。',
        trashMeta: '{n} 项 · {size} · 删除于 {deleted} · {expiry}',
        trashExpiresOn: '到期 {date}',
        trashExpired: '已到期',
        trashNoAutoPurge: '长期保留，不自动删除',
        trashUnreadable: '清单不可读，仅可彻底删除。',
        restore: '还原',
        deleteForever: '彻底删除',
        purgeAll: '清空回收站',
        confirmPurgeBatch: '将彻底删除批次 {id}（{size}），无法还原。继续吗？',
        confirmPurgeAll: '将彻底删除回收站里全部 {n} 批（{size}），无法还原。继续吗？',
        purgedNotice: '已彻底删除 {n} 批，释放 {size}。',
        restoredNotice: '已还原 {n} 个文件/目录项。',
        restoredPartial: '已还原 {n} 项；{m} 项未能还原：{detail}',
        trashStoreWorkspace: '临时与缓存回收站',
        trashStoreCatalog: '项目/会话/缓存回收站',
        trashCategoryScratch: '临时与缓存',
        trashCategoryProjects: '项目',
        trashCategorySessions: '会话',
        trashCategoryCaches: '全局缓存',
        trashCategoryMixed: '混合分类',
        trashCategoryUnknown: '未知来源',
        trashContains: '包含：{names}',
      },
    }

    const CSS = `
.ak-root { width:100%; max-width:1060px; margin:0 auto; color:var(--dsw-alias-label-primary); font-size:13px; line-height:1.5; }
.ak-root * { box-sizing:border-box; }
.ak-head { display:flex; justify-content:space-between; align-items:flex-start; gap:14px; flex-wrap:wrap; margin-bottom:8px; }
.ak-title { font-size:20px; line-height:1.3; font-weight:600; margin:0 0 4px; }
.ak-sub { margin:0; color:var(--dsw-alias-label-secondary); font-size:13px; }
.ak-controls { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.ak-select, .ak-btn { font:inherit; color:inherit; background:var(--dsw-alias-bg-layer-1); border:1px solid var(--dsw-alias-border-l1); border-radius:8px; min-height:32px; padding:5px 10px; }
.ak-select { max-width:min(380px,68vw); }
.ak-btn { cursor:pointer; display:inline-flex; align-items:center; justify-content:center; gap:6px; white-space:nowrap; }
.ak-btn:hover:not(:disabled) { background:var(--dsw-alias-bg-layer-2); }
.ak-btn:disabled, .ak-linkbtn:disabled { opacity:.45; cursor:not-allowed; }
.ak-btn-primary { border-color:var(--dsw-alias-brand-primary); color:var(--dsw-alias-brand-primary); font-weight:600; }
.ak-btn-danger { border-color:var(--dsw-alias-state-error-primary); color:var(--dsw-alias-state-error-primary); }
.ak-btn-small { min-height:26px; padding:2px 8px; font-size:12px; border-radius:6px; }
.ak-linkbtn { border:0; background:transparent; padding:0; color:var(--dsw-alias-brand-primary); font:inherit; font-size:12px; cursor:pointer; }
.ak-linkbtn:hover:not(:disabled) { text-decoration:underline; }
.ak-tabs { display:flex; flex-wrap:wrap; gap:2px; border-bottom:1px solid var(--dsw-alias-border-l1); margin:12px 0 12px; }
.ak-tab { border:0; border-bottom:2px solid transparent; background:transparent; color:var(--dsw-alias-label-secondary); font:inherit; font-size:13px; padding:7px 12px 8px; cursor:pointer; border-radius:8px 8px 0 0; }
.ak-tab:hover { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-layer-2); }
.ak-tab-active { color:var(--dsw-alias-brand-primary); border-bottom-color:var(--dsw-alias-brand-primary); font-weight:600; }
.ak-badges { display:flex; gap:6px; flex-wrap:wrap; margin-bottom:12px; }
.ak-badge { display:inline-flex; align-items:center; gap:5px; border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); border-radius:999px; padding:2px 9px; font-size:12px; }
.ak-badge-on { color:var(--dsw-alias-state-success-primary); border-color:var(--dsw-alias-state-success-primary); }
.ak-stats { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; margin-bottom:12px; }
.ak-stats-3 { grid-template-columns:repeat(3,minmax(0,1fr)); }
.ak-stat { background:var(--dsw-alias-bg-layer-1); border:1px solid var(--dsw-alias-border-l1); border-radius:12px; padding:11px 12px; min-width:0; }
.ak-stat-label { font-size:12px; color:var(--dsw-alias-label-secondary); }
.ak-stat-value { font-size:22px; line-height:1.3; font-weight:600; margin:2px 0; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.ak-stat-sub { font-size:12px; color:var(--dsw-alias-label-secondary); overflow-wrap:anywhere; }
.ak-hint { background:var(--dsw-alias-bg-layer-2); border:1px solid var(--dsw-alias-border-l1); border-radius:10px; padding:8px 12px; margin-bottom:12px; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:1.6; }
.ak-toolbar { display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px; }
.ak-filters { display:inline-flex; flex-wrap:wrap; gap:2px; padding:2px; background:var(--dsw-alias-bg-layer-2); border-radius:9px; }
.ak-filter { border:0; background:transparent; color:var(--dsw-alias-label-secondary); border-radius:7px; padding:4px 9px; font:inherit; font-size:12px; cursor:pointer; }
.ak-filter-active { background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); }
.ak-actions { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
.ak-checklabel { display:inline-flex; align-items:center; gap:5px; color:var(--dsw-alias-label-secondary); font-size:12px; cursor:pointer; }
.ak-selectionbar { display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; padding:7px 10px; border:1px solid var(--dsw-alias-border-l1); border-radius:9px; background:var(--dsw-alias-bg-layer-2); margin-bottom:8px; font-size:12px; color:var(--dsw-alias-label-secondary); }
.ak-notice { border:1px solid var(--dsw-alias-border-l1); border-radius:9px; background:var(--dsw-alias-bg-layer-2); padding:8px 11px; margin-bottom:10px; overflow-wrap:anywhere; }
.ak-notice-error { border-color:var(--dsw-alias-state-error-primary); color:var(--dsw-alias-state-error-primary); }
.ak-list { border:1px solid var(--dsw-alias-border-l1); border-radius:12px; background:var(--dsw-alias-bg-layer-1); overflow:hidden; }
.ak-row { display:flex; align-items:flex-start; gap:10px; padding:10px 12px; border-bottom:1px solid var(--dsw-alias-border-l1); }
.ak-row:last-child { border-bottom:0; }
.ak-row-disabled { opacity:.68; }
.ak-check { width:15px; height:15px; margin:3px 0 0; flex:0 0 auto; accent-color:var(--dsw-alias-brand-primary); }
.ak-rowmain { flex:1 1 auto; min-width:0; }
.ak-itemtitle { margin:0 0 2px; font-size:14px; line-height:1.4; font-weight:600; color:var(--dsw-alias-label-primary); overflow-wrap:anywhere; }
.ak-desc { margin:0 0 5px; color:var(--dsw-alias-label-secondary); font-size:12.5px; line-height:1.55; overflow-wrap:anywhere; }
.ak-path { font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:12px; overflow-wrap:anywhere; }
.ak-subline { margin-top:3px; color:var(--dsw-alias-label-secondary); font-size:12px; overflow-wrap:anywhere; }
.ak-meta { display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-top:4px; font-size:12px; color:var(--dsw-alias-label-secondary); }
.ak-chip { display:inline-flex; align-items:center; max-width:100%; border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-secondary); border-radius:6px; padding:1px 6px; font-size:11px; overflow-wrap:anywhere; }
.ak-chip-ok { color:var(--dsw-alias-state-success-primary); border-color:var(--dsw-alias-state-success-primary); }
.ak-chip-warn { color:var(--dsw-alias-state-warn-primary); border-color:var(--dsw-alias-state-warn-primary); }
.ak-size { flex:0 0 auto; padding-top:1px; font-size:12px; color:var(--dsw-alias-label-secondary); white-space:nowrap; font-variant-numeric:tabular-nums; }
.ak-rowaction { flex:0 0 auto; padding-top:2px; }
.ak-empty { border:1px dashed var(--dsw-alias-border-l2); border-radius:12px; padding:20px 14px; text-align:center; color:var(--dsw-alias-label-secondary); }
.ak-muted { color:var(--dsw-alias-label-secondary); }
.ak-trashrow { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; padding:10px 12px; border-bottom:1px solid var(--dsw-alias-border-l1); }
.ak-trashrow:last-child { border-bottom:0; }
.ak-batchinfo { flex:1 1 280px; min-width:0; }
.ak-batchid { font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:12px; overflow-wrap:anywhere; display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
.ak-batchmeta { font-size:12px; color:var(--dsw-alias-label-secondary); margin-top:3px; overflow-wrap:anywhere; }
.ak-batchactions { display:flex; gap:6px; flex-wrap:wrap; }
.ak-safety { margin-top:16px; padding-top:10px; border-top:1px solid var(--dsw-alias-border-l1); color:var(--dsw-alias-label-secondary); font-size:12px; line-height:1.65; }
.ak-quick { display:inline-flex; align-items:center; gap:4px; height:28px; padding:0 8px; border:1px solid var(--dsw-alias-border-l1); border-radius:8px; background:transparent; color:var(--dsw-alias-label-secondary); font:inherit; font-size:12px; cursor:pointer; }
.ak-quick:hover { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); }
.ak-overlay { position:fixed; inset:0; z-index:10000; display:flex; align-items:center; justify-content:center; padding:20px; background:color-mix(in srgb, var(--dsw-alias-label-primary) 38%, transparent); }
.ak-modal { position:relative; width:min(1080px,100%); max-height:min(90vh,940px); overflow:auto; background:var(--dsw-alias-bg-overlay); color:var(--dsw-alias-label-primary); border:1px solid var(--dsw-alias-border-l2); border-radius:16px; box-shadow:0 18px 56px color-mix(in srgb, var(--dsw-alias-label-primary) 26%, transparent); padding:18px 18px 16px; }
.ak-modal .ak-root { max-width:none; margin:0; }
.ak-modal-close { position:absolute; top:10px; right:12px; z-index:2; width:28px; height:28px; border:1px solid var(--dsw-alias-border-l1); border-radius:8px; background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); font:inherit; font-size:18px; line-height:1; cursor:pointer; }
.ak-modal-close:hover { background:var(--dsw-alias-bg-layer-2); }
@media (max-width:760px) {
  .ak-stats { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .ak-stats-3 { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .ak-overlay { padding:10px; }
  .ak-modal { padding:16px 12px 12px; max-height:92vh; }
}
@media (max-width:460px) {
  .ak-stats, .ak-stats-3 { grid-template-columns:1fr; }
  .ak-row { flex-wrap:wrap; }
  .ak-size { margin-left:25px; }
}
`

    function interpolate(template, vars) {
      return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => (
        vars && Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match
      ))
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

    async function api(path, options) {
      const init = { cache: 'no-store' }
      if (options && typeof options === 'object') {
        for (const [key, value] of Object.entries(options)) init[key] = value
      }
      if (init.body !== undefined && typeof init.body !== 'string') {
        init.body = JSON.stringify(init.body)
        init.headers = { ...(init.headers || {}), 'Content-Type': 'application/json' }
      }
      let response
      try {
        response = await fetch(API + path, init)
      } catch (error) {
        throw new Error(error && error.message ? error.message : 'network error')
      }
      let data
      try {
        data = await response.json()
      } catch {
        throw new Error('HTTP ' + response.status)
      }
      if (!response.ok) throw new Error(data && data.error ? data.error : 'HTTP ' + response.status)
      return data
    }

    function formatAge(hours, t) {
      if (!Number.isFinite(hours) || hours < 1) return t('ageJustNow')
      if (hours < 24) return interpolate(t('ageHours'), { h: Math.round(hours) })
      const days = hours / 24
      return interpolate(t('ageDays'), { d: days >= 10 ? Math.round(days) : Math.round(days * 10) / 10 })
    }

    function formatDate(ms) {
      if (!Number.isFinite(ms) || ms <= 0) return '—'
      try {
        return new Date(ms).toLocaleString()
      } catch {
        return String(ms)
      }
    }

    function reasonLabel(reason, t) {
      if (reason.startsWith('pinned:')) return interpolate(t('pinnedReason'), { path: reason.slice(7) })
      if (reason.startsWith('pattern:')) return interpolate(t('patternReason'), { pattern: reason.slice(8) })
      if (reason.startsWith('profile-dependency:')) return interpolate(t('profileDepReason'), { name: reason.slice(19) })
      if (reason.startsWith('package-reference:')) return interpolate(t('packageRefReason'), { name: reason.slice(18) })
      if (reason === 'session-deliverable') return t('deliverableReason')
      if (reason === 'git-repository') return t('gitReason')
      if (reason === 'symlink-or-junction') return t('linkReason')
      if (reason === 'unreadable-or-changing') return t('unreadableReason')
      return reason
    }

    function catalogReasonLabel(reason, t) {
      if (reason === 'live-session') return t('catalogReasonLive')
      if (reason === 'user-attachments') return t('catalogReasonAttachments')
      if (reason === 'unreadable-or-changing') return t('unreadableReason')
      return reason
    }

    function StatCards({ cards, three }) {
      return h('div', { className: 'ak-stats' + (three ? ' ak-stats-3' : '') },
        cards.map((card) => h('div', { className: 'ak-stat', key: card.label },
          h('div', { className: 'ak-stat-label' }, card.label),
          h('div', { className: 'ak-stat-value' }, card.value),
          h('div', { className: 'ak-stat-sub' }, card.sub),
        )),
      )
    }

    function ScratchPanel({ t, workspace, sessionId }) {
      const [scan, setScan] = useState(null)
      const [loading, setLoading] = useState(Boolean(workspace))
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [filter, setFilter] = useState('all')
      const [selected, setSelected] = useState(() => new Set())
      const [includeYoung, setIncludeYoung] = useState(false)
      const requestRef = useRef(0)

      const loadScan = useCallback(async () => {
        if (!workspace) {
          setScan(null)
          setLoading(false)
          return
        }
        const seq = ++requestRef.current
        setLoading(true)
        setError('')
        try {
          const first = await api('/scan', { method: 'POST', body: { workspace, limit: 200 } })
          const byId = new Map()
          for (const item of Array.isArray(first.items) ? first.items : []) byId.set(item.id, item)
          let next = first.nextOffset
          let pages = 1
          while (Number.isFinite(next) && pages < 25 && seq === requestRef.current) {
            const page = await api('/scan', { method: 'POST', body: { workspace, limit: 200, offset: next } })
            for (const item of Array.isArray(page.items) ? page.items : []) if (!byId.has(item.id)) byId.set(item.id, item)
            next = page.nextOffset
            pages += 1
          }
          if (seq !== requestRef.current) return
          const items = [...byId.values()]
          setScan({
            ...first,
            items,
            returnedItems: items.length,
            truncatedItems: Math.max(0, (first.summary?.itemCount ?? items.length) - items.length),
          })
          setSelected(new Set())
        } catch (failure) {
          if (seq === requestRef.current) setError(interpolate(t('loadFailed'), { error: failure?.message || String(failure) }))
        } finally {
          if (seq === requestRef.current) setLoading(false)
        }
      }, [workspace, t])

      useEffect(() => {
        setNotice('')
        setFilter('all')
        setIncludeYoung(false)
        void loadScan()
        return () => { requestRef.current += 1 }
      }, [loadScan])

      const items = Array.isArray(scan?.items) ? scan.items : []
      const summary = scan?.summary
      const policy = scan?.policy
      const busyOrLoading = Boolean(busy) || loading
      const selectedItems = useMemo(() => items.filter((item) => selected.has(item.id)), [items, selected])
      const visibleItems = useMemo(() => {
        if (filter === 'cleanable') return items.filter((item) => item.eligible)
        if (filter === 'protected') return items.filter((item) => item.protectedReasons.length > 0)
        if (filter === 'young') return items.filter((item) => item.young)
        return items
      }, [items, filter])
      const selectedBytes = selectedItems.reduce((sum, item) => sum + item.bytes, 0)
      const canSelect = (item) => item.eligible && (!item.young || includeYoung)
      const toggleItem = (item) => {
        if (!canSelect(item)) return
        setSelected((previous) => {
          const next = new Set(previous)
          if (next.has(item.id)) next.delete(item.id)
          else next.add(item.id)
          return next
        })
      }
      const toggleIncludeYoung = () => {
        const next = !includeYoung
        setIncludeYoung(next)
        if (!next) {
          setSelected((previous) => {
            const kept = new Set()
            for (const item of items) if (previous.has(item.id) && !item.young) kept.add(item.id)
            return kept
          })
        }
      }
      const rescan = () => {
        setNotice('')
        void loadScan()
      }
      const cleanSelected = async () => {
        if (selectedItems.length === 0 || busy) return
        if (!window.confirm(interpolate(t('confirmClean'), { n: selectedItems.length, size: formatBytes(selectedBytes) }))) return
        setBusy('clean')
        setNotice('')
        setError('')
        try {
          const result = await api('/clean', {
            method: 'POST',
            body: { workspace, item_ids: selectedItems.map((item) => item.id), include_young: includeYoung, confirm: true },
          })
          if (result.ok) {
            let text = interpolate(t('cleanedNotice'), { n: result.quarantinedItems, size: formatBytes(result.quarantinedBytes) })
            if (Array.isArray(result.errors) && result.errors.length > 0) text += ' ' + interpolate(t('skippedNotice'), { n: result.errors.length })
            setNotice(text)
            await loadScan()
          } else {
            const detail = (result.errors || []).slice(0, 4).map((entry) => `${entry.relPath || entry.id}: ${entry.reason}`).join('; ')
            setError(interpolate(t('cleanFailed'), { detail }))
          }
        } catch (failure) {
          setError(interpolate(t('actionFailed'), { error: failure?.message || String(failure) }))
        } finally {
          setBusy('')
        }
      }
      const togglePin = async (item) => {
        if (busy) return
        const unpin = item.canUnprotect
        setBusy('pin:' + item.id)
        setNotice('')
        setError('')
        try {
          await api('/protect', { method: 'POST', body: { workspace, path: unpin ? item.pinnedBy : item.relPath, protected: !unpin } })
          setNotice(t(unpin ? 'unpinnedNotice' : 'pinnedNotice'))
          await loadScan()
        } catch (failure) {
          setError(interpolate(t('actionFailed'), { error: failure?.message || String(failure) }))
        } finally {
          setBusy('')
        }
      }

      const filterButton = (key, labelKey) => h('button', {
        key,
        type: 'button',
        className: 'ak-filter' + (filter === key ? ' ak-filter-active' : ''),
        onClick: () => setFilter(key),
      }, t(labelKey))

      const renderRow = (item) => {
        const protectedItem = item.protectedReasons.length > 0
        const selectable = canSelect(item)
        const rowDisabled = protectedItem || (item.young && !includeYoung)
        const meta = [
          h('span', { className: 'ak-chip', key: 'kind' }, t(item.kind === 'cache' ? 'kindCache' : 'kindScratch')),
          h('span', { className: 'ak-chip', key: 'type' }, t(item.itemType === 'directory' ? 'typeDirectory' : 'typeFile')),
          h('span', { className: 'ak-chip', key: 'age' }, formatAge(item.ageHours, t)),
        ]
        if (protectedItem) meta.push(h('span', { className: 'ak-chip ak-chip-warn', key: 'protected' }, t('tagProtected')))
        else if (item.young) meta.push(h('span', { className: 'ak-chip ak-chip-warn', key: 'young' }, t('tagYoung')))
        else meta.push(h('span', { className: 'ak-chip ak-chip-ok', key: 'ok' }, t('tagEligible')))
        for (const reason of item.protectedReasons) meta.push(h('span', { className: 'ak-chip ak-chip-warn', key: 'reason:' + reason }, reasonLabel(reason, t)))
        return h('div', { className: 'ak-row' + (rowDisabled ? ' ak-row-disabled' : ''), key: item.id },
          h('input', {
            type: 'checkbox', className: 'ak-check', checked: selected.has(item.id),
            disabled: !selectable || busyOrLoading, onChange: () => toggleItem(item),
            'aria-label': item.relPath,
          }),
          h('div', { className: 'ak-rowmain' },
            h('div', { className: 'ak-path' }, item.relPath),
            h('div', { className: 'ak-meta' }, meta),
          ),
          h('div', { className: 'ak-size' }, formatBytes(item.bytes)),
          h('div', { className: 'ak-rowaction' },
            item.canUnprotect
              ? h('button', { type: 'button', className: 'ak-linkbtn', disabled: busyOrLoading, onClick: () => { void togglePin(item) } }, t('unpin'))
              : (!protectedItem && h('button', { type: 'button', className: 'ak-linkbtn', disabled: busyOrLoading, onClick: () => { void togglePin(item) } }, t('pin'))),
          ),
        )
      }

      if (!workspace) return h('div', { className: 'ak-empty' }, t('empty'))
      return h(React.Fragment, null,
        policy && h('div', { className: 'ak-badges' },
          h('span', { className: 'ak-badge' + (policy.autoClean ? ' ak-badge-on' : '') }, t(policy.autoClean ? 'autoOn' : 'autoOff')),
          h('span', { className: 'ak-badge' }, interpolate(t('policy'), { h: policy.minAgeHours, d: policy.trashRetentionDays })),
        ),
        h('div', { className: 'ak-hint' }, t('hint')),
        error && h('div', { className: 'ak-notice ak-notice-error', role: 'alert' }, error),
        notice && h('div', { className: 'ak-notice', role: 'status' }, notice),
        scan?.warnings?.length > 0 && h('div', { className: 'ak-notice' }, interpolate(t('warnings'), { text: scan.warnings.join('; ') })),
        summary && h(StatCards, {
          three: true,
          cards: [
            { label: t('statTotal'), value: formatBytes(summary.totalBytes), sub: interpolate(t('statTotalSub'), { n: summary.itemCount, files: summary.totalFiles }) },
            { label: t('statCleanable'), value: formatBytes(summary.eligibleBytes), sub: interpolate(t('statCleanableSub'), { n: summary.eligibleCount }) },
            { label: t('statProtected'), value: String(summary.protectedCount), sub: interpolate(t('statProtectedSub'), { n: summary.youngCount }) },
          ],
        }),
        h('div', { className: 'ak-toolbar' },
          h('div', { className: 'ak-filters' },
            filterButton('all', 'filterAll'), filterButton('cleanable', 'filterCleanable'),
            filterButton('protected', 'filterProtected'), filterButton('young', 'filterYoung'),
          ),
          h('div', { className: 'ak-actions' },
            h('button', { type: 'button', className: 'ak-btn ak-btn-small', disabled: busyOrLoading, onClick: rescan }, loading ? t('scanning') : t('rescan')),
            h('button', { type: 'button', className: 'ak-btn ak-btn-small', disabled: busyOrLoading || items.length === 0, onClick: () => setSelected(new Set(items.filter((item) => item.autoEligible).map((item) => item.id))) }, t('selectSafe')),
            h('button', { type: 'button', className: 'ak-btn ak-btn-small', disabled: busyOrLoading || selected.size === 0, onClick: () => setSelected(new Set()) }, t('clearSelection')),
          ),
        ),
        h('div', { className: 'ak-selectionbar' },
          h('label', { className: 'ak-checklabel' },
            h('input', { type: 'checkbox', className: 'ak-check', checked: includeYoung, disabled: busyOrLoading, onChange: toggleIncludeYoung }),
            t('includeYoung'),
          ),
          h('div', { className: 'ak-actions' },
            h('span', null, interpolate(t('selectedCount'), { n: selectedItems.length, size: formatBytes(selectedBytes) })),
            h('button', {
              type: 'button', className: 'ak-btn ak-btn-small ak-btn-primary',
              disabled: busyOrLoading || selectedItems.length === 0,
              onClick: () => { void cleanSelected() },
            }, busy === 'clean' ? t('loading') : t('cleanSelected')),
          ),
        ),
        loading && !scan
          ? h('div', { className: 'ak-empty' }, t('loading'))
          : visibleItems.length === 0
            ? h('div', { className: 'ak-empty' }, items.length === 0 ? t('empty') : t('emptyFilter'))
            : h('div', { className: 'ak-list' }, visibleItems.map(renderRow)),
        scan && scan.truncatedItems > 0 && h('div', { className: 'ak-muted', style: { marginTop: '6px', fontSize: '12px' } },
          interpolate(t('truncated'), { shown: scan.returnedItems, total: summary.itemCount })),
      )
    }

    function CatalogPanel({ t, category, workspace, sessionId, services }) {
      const [inventory, setInventory] = useState(null)
      const [loading, setLoading] = useState(true)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [filter, setFilter] = useState('all')
      const [selected, setSelected] = useState(() => new Set())
      const [archivedIds, setArchivedIds] = useState(null)
      const [showArchived, setShowArchived] = useState(false)
      const requestRef = useRef(0)

      const load = useCallback(async () => {
        const seq = ++requestRef.current
        setLoading(true)
        setError('')
        try {
          const data = await api('/catalog/inventory', {
            method: 'POST',
            body: {
              category,
              workspace: category === 'projects' || category === 'sessions' ? workspace : undefined,
              session_id: sessionId,
            },
          })
          if (seq !== requestRef.current) return
          setInventory(data)
          setSelected(new Set())
        } catch (failure) {
          if (seq === requestRef.current) setError(interpolate(t('loadFailed'), { error: failure?.message || String(failure) }))
        } finally {
          if (seq === requestRef.current) setLoading(false)
        }
      }, [category, workspace, sessionId, t])

      useEffect(() => {
        setNotice('')
        setFilter('all')
        void load()
        return () => { requestRef.current += 1 }
      }, [load])

      useEffect(() => {
        if (category !== 'sessions') {
          setArchivedIds(null)
          return undefined
        }
        const sync = () => {
          const next = services?.getArchivedSessionIds?.()
          setArchivedIds(next instanceof Set ? next : null)
        }
        sync()
        const dispose = services?.subscribeWorkspaces?.(sync)
        return () => {
          if (typeof dispose === 'function') dispose()
        }
      }, [category, services])

      useEffect(() => {
        if (category === 'sessions') void services?.refreshSessions?.()
      }, [category, workspace, services])

      const items = Array.isArray(inventory?.items) ? inventory.items : []
      const summary = inventory?.summary
      const busyOrLoading = busy || loading
      const selectedItems = useMemo(() => items.filter((item) => selected.has(item.id)), [items, selected])
      const itemIsArchived = (item) => category === 'sessions' && (archivedIds !== null ? archivedIds.has(item.sessionId) : item.archived === true)
      const visibleItems = useMemo(() => {
        let base = items
        if (category === 'sessions' && !showArchived) {
          base = base.filter((item) => !(archivedIds !== null ? archivedIds.has(item.sessionId) : item.archived === true))
        }
        if (filter === 'cleanable') return base.filter((item) => item.protectedReasons.length === 0 && item.entriesCount > 0)
        if (filter === 'protected') return base.filter((item) => item.protectedReasons.length > 0)
        return base
      }, [items, filter, category, showArchived, archivedIds])
      const selectedBytes = selectedItems.reduce((sum, item) => sum + item.bytes, 0)
      const selectable = (item) => item.protectedReasons.length === 0 && item.entriesCount > 0
      const toggleShowArchived = () => {
        const next = !showArchived
        setShowArchived(next)
        if (!next) {
          setSelected((previous) => {
            const kept = new Set()
            for (const item of items) {
              if (!previous.has(item.id)) continue
              const archived = archivedIds !== null ? archivedIds.has(item.sessionId) : item.archived === true
              if (!archived) kept.add(item.id)
            }
            return kept
          })
        }
      }
      const toggleItem = (item) => {
        if (!selectable(item) || busyOrLoading) return
        setSelected((previous) => {
          const next = new Set(previous)
          if (next.has(item.id)) next.delete(item.id)
          else next.add(item.id)
          return next
        })
      }
      const hintKey = category === 'projects' ? 'catProjectsHint' : category === 'sessions' ? 'catSessionsHint' : 'catCachesHint'
      const confirmKey = category === 'projects' ? 'confirmProject' : category === 'sessions' ? 'confirmSession' : 'confirmCache'

      const cleanSelected = async () => {
        if (selectedItems.length === 0 || busy) return
        const size = formatBytes(selectedBytes)
        if (!window.confirm(interpolate(t(confirmKey), { n: selectedItems.length, size }))) return
        setBusy(true)
        setNotice('')
        setError('')
        try {
          const result = await api('/catalog/clean', {
            method: 'POST',
            body: {
              category,
              workspace: category === 'projects' || category === 'sessions' ? workspace : undefined,
              item_ids: selectedItems.map((item) => item.id),
              session_id: sessionId,
              confirm: true,
            },
          })
          if (result.ok) {
            let text = interpolate(t('catalogMoved'), { n: result.quarantinedItems, size: formatBytes(result.quarantinedBytes), batchId: result.batchId })
            if (Array.isArray(result.errors) && result.errors.length > 0) text += ' ' + interpolate(t('catalogMovedSome'), { m: result.errors.length })
            setNotice(text)
            await load()
            if (category === 'sessions' || category === 'caches') {
              try {
                await services?.refreshSessions?.()
              } catch {
                // The plugin list is already refreshed; DSH sidebar refresh is best-effort.
              }
            }
          } else {
            const detail = (result.errors || []).slice(0, 4).map((entry) => `${entry.title || entry.id}: ${entry.reason}`).join('; ')
            setError(interpolate(t('catalogCleanFailed'), { detail }))
          }
        } catch (failure) {
          setError(interpolate(t('actionFailed'), { error: failure?.message || String(failure) }))
        } finally {
          setBusy(false)
        }
      }

      const filterButton = (key, labelKey) => h('button', {
        key, type: 'button', className: 'ak-filter' + (filter === key ? ' ak-filter-active' : ''), onClick: () => setFilter(key),
      }, t(labelKey))

      const renderRow = (item) => {
        const protectedItem = item.protectedReasons.length > 0
        const hasEntries = item.entriesCount > 0
        const rowDisabled = protectedItem || !hasEntries
        const meta = [
          h('span', { className: 'ak-chip', key: 'type' }, item.typeLabel || category),
          h('span', { className: 'ak-chip', key: 'updated' }, formatDate(item.updatedAt)),
        ]
        if (category === 'sessions' && Number.isFinite(item.meta?.subagentCount)) {
          meta.push(h('span', { className: 'ak-chip', key: 'subagents' }, interpolate(t('sessionSubagents'), { n: item.meta.subagentCount })))
        }
        if (itemIsArchived(item)) meta.push(h('span', { className: 'ak-chip', key: 'archived' }, t('tagArchived')))
        if (protectedItem) meta.push(h('span', { className: 'ak-chip ak-chip-warn', key: 'protected' }, t('tagProtected')))
        for (const reason of item.protectedReasons) {
          meta.push(h('span', { className: 'ak-chip ak-chip-warn', key: 'reason:' + reason }, catalogReasonLabel(reason, t)))
        }
        if (!hasEntries && !protectedItem) meta.push(h('span', { className: 'ak-chip ak-chip-warn', key: 'empty' }, t('unreadableReason')))
        return h('div', { className: 'ak-row' + (rowDisabled ? ' ak-row-disabled' : ''), key: item.id },
          h('input', {
            type: 'checkbox', className: 'ak-check', checked: selected.has(item.id),
            disabled: !selectable(item) || busyOrLoading, onChange: () => toggleItem(item),
            'aria-label': item.title,
          }),
          h('div', { className: 'ak-rowmain' },
            h('div', { className: 'ak-itemtitle' }, item.title),
            h('p', { className: 'ak-desc' }, item.description),
            h('div', { className: 'ak-subline' }, item.pathLabel),
            h('div', { className: 'ak-meta' }, meta),
          ),
          h('div', { className: 'ak-size' }, formatBytes(item.bytes)),
        )
      }

      return h(React.Fragment, null,
        h('div', { className: 'ak-hint' }, t(hintKey)),
        error && h('div', { className: 'ak-notice ak-notice-error', role: 'alert' }, error),
        notice && h('div', { className: 'ak-notice', role: 'status' }, notice),
        summary && h(StatCards, {
          three: true,
          cards: [
            { label: t('statTotal'), value: formatBytes(summary.totalBytes), sub: interpolate(t('catalogTotalSub'), { n: summary.itemCount }) },
            { label: t('statCleanable'), value: formatBytes(summary.cleanableBytes), sub: interpolate(t('catalogCleanableSub'), { n: summary.cleanableCount }) },
            { label: t('statProtected'), value: String(summary.protectedCount), sub: interpolate(t('catalogProtectedSub'), { n: summary.protectedCount }) },
          ],
        }),
        h('div', { className: 'ak-toolbar' },
          h('div', { className: 'ak-filters' },
            filterButton('all', 'filterAll'), filterButton('cleanable', 'filterCleanable'), filterButton('protected', 'filterProtected'),
            category === 'sessions' && h('label', { className: 'ak-checklabel', style: { marginLeft: '6px' } },
              h('input', {
                type: 'checkbox', className: 'ak-check', checked: showArchived,
                disabled: busyOrLoading, onChange: toggleShowArchived,
              }),
              t('showArchived'),
            ),
          ),
          h('div', { className: 'ak-actions' },
            h('button', { type: 'button', className: 'ak-btn ak-btn-small', disabled: busyOrLoading, onClick: () => { void load() } }, loading ? t('catalogLoading') : t('catalogRefresh')),
            h('button', { type: 'button', className: 'ak-btn ak-btn-small', disabled: busyOrLoading || selected.size === 0, onClick: () => setSelected(new Set()) }, t('clearSelection')),
          ),
        ),
        h('div', { className: 'ak-selectionbar' },
          h('span', null, interpolate(t('selectedCount'), { n: selectedItems.length, size: formatBytes(selectedBytes) })),
          h('div', { className: 'ak-actions' },
            h('button', {
              type: 'button', className: 'ak-btn ak-btn-small ak-btn-primary',
              disabled: busyOrLoading || selectedItems.length === 0,
              onClick: () => { void cleanSelected() },
            }, busy ? t('loading') : t('moveToTrash')),
          ),
        ),
        loading && !inventory
          ? h('div', { className: 'ak-empty' }, t('catalogLoading'))
          : visibleItems.length === 0
            ? h('div', { className: 'ak-empty' }, items.length === 0
                ? t('catalogEmpty')
                : category === 'sessions' && !showArchived && items.every((item) => itemIsArchived(item))
                  ? t('archivedHiddenHint')
                  : t('catalogEmptyFilter'))
            : h('div', { className: 'ak-list' }, visibleItems.map(renderRow)),
      )
    }

    function TrashPanel({ t, workspace, sessionId, services }) {
      const [batches, setBatches] = useState([])
      const [loading, setLoading] = useState(true)
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const requestRef = useRef(0)

      const load = useCallback(async () => {
        const seq = ++requestRef.current
        setLoading(true)
        setError('')
        try {
          const localPromise = workspace && typeof workspace === 'string'
            ? api('/trash?workspace=' + encodeURIComponent(workspace))
            : Promise.resolve({ trash: [] })
          const [localData, catalogData] = await Promise.all([localPromise, api('/catalog/trash')])
          if (seq !== requestRef.current) return
          const local = (Array.isArray(localData?.trash) ? localData.trash : []).map((batch) => ({ ...batch, store: 'workspace', categories: ['scratch'] }))
          const catalog = (Array.isArray(catalogData?.trash) ? catalogData.trash : []).map((batch) => ({ ...batch, store: 'catalog' }))
          setBatches([...local, ...catalog].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)))
        } catch (failure) {
          if (seq === requestRef.current) setError(interpolate(t('loadFailed'), { error: failure?.message || String(failure) }))
        } finally {
          if (seq === requestRef.current) setLoading(false)
        }
      }, [workspace, t])

      useEffect(() => {
        setNotice('')
        void load()
        return () => { requestRef.current += 1 }
      }, [load])

      const busyOrLoading = Boolean(busy) || loading

      const categoryLabel = (key) => {
        if (key === 'projects') return t('trashCategoryProjects')
        if (key === 'sessions') return t('trashCategorySessions')
        if (key === 'caches') return t('trashCategoryCaches')
        if (key === 'scratch') return t('trashCategoryScratch')
        if (key === 'unknown') return t('trashCategoryUnknown')
        return key
      }
      const batchCategories = (batch) => {
        if (batch.store === 'workspace') return t('trashCategoryScratch')
        const list = Array.isArray(batch.categories) && batch.categories.length > 0 ? batch.categories : [batch.category]
        if (list.length <= 1) return categoryLabel(list[0] || 'unknown')
        return t('trashCategoryMixed') + ' · ' + list.map(categoryLabel).join(' / ')
      }
      const batchNames = (batch) => {
        const names = (Array.isArray(batch.items) ? batch.items : []).slice(0, 3).map((item) => item.title || item.relPath || item.id).filter(Boolean)
        return names.join('、')
      }

      const restoreBatch = async (batch) => {
        if (busy) return
        setBusy('restore:' + batch.batchId)
        setNotice('')
        let nextNotice = ''
        let nextError = ''
        try {
          const result = batch.store === 'catalog'
            ? await api('/catalog/restore', { method: 'POST', body: { batch_id: batch.batchId } })
            : await api('/restore', { method: 'POST', body: { workspace, batch_id: batch.batchId } })
          if (result.conflicts && result.conflicts.length > 0) {
            const detail = result.conflicts.slice(0, 4).map((entry) => `${entry.title || entry.relPath || '?'} (${entry.reason})`).join('; ')
            nextError = interpolate(t('restoredPartial'), { n: (result.restored || []).length, m: result.conflicts.length, detail })
          } else {
            nextNotice = interpolate(t('restoredNotice'), { n: (result.restored || []).length })
          }
        } catch (failure) {
          nextError = interpolate(t('actionFailed'), { error: failure?.message || String(failure) })
        }
        await load()
        if (batch.store === 'catalog') {
          try {
            await services?.refreshSessions?.()
          } catch {
            // Restoring files already succeeded; the sidebar refresh is best-effort.
          }
        }
        if (nextNotice) setNotice(nextNotice)
        if (nextError) setError(nextError)
        setBusy('')
      }

      const purgeBatch = async (batch) => {
        if (busy) return
        if (!window.confirm(interpolate(t('confirmPurgeBatch'), { id: batch.batchId, size: formatBytes(batch.bytes) }))) return
        setBusy('purge:' + batch.batchId)
        setNotice('')
        let nextNotice = ''
        let nextError = ''
        try {
          const result = batch.store === 'catalog'
            ? await api('/catalog/purge', { method: 'POST', body: { batch_id: batch.batchId, confirm: true } })
            : await api('/purge', { method: 'POST', body: { workspace, batch_id: batch.batchId, confirm: true } })
          nextNotice = interpolate(t('purgedNotice'), { n: result.removedBatches, size: formatBytes(result.reclaimedBytes) })
        } catch (failure) {
          nextError = interpolate(t('actionFailed'), { error: failure?.message || String(failure) })
        }
        await load()
        if (batch.store === 'catalog') {
          try {
            await services?.refreshSessions?.()
          } catch {
            // The batch is already purged; the sidebar refresh is best-effort.
          }
        }
        if (nextNotice) setNotice(nextNotice)
        if (nextError) setError(nextError)
        setBusy('')
      }

      const purgeAll = async () => {
        if (busy || batches.length === 0) return
        const totalBytes = batches.reduce((sum, batch) => sum + (Number.isFinite(batch.bytes) ? batch.bytes : 0), 0)
        if (!window.confirm(interpolate(t('confirmPurgeAll'), { n: batches.length, size: formatBytes(totalBytes) }))) return
        setBusy('purge-all')
        setNotice('')
        let nextNotice = ''
        let nextError = ''
        try {
          const requests = []
          if (workspace) requests.push(api('/purge', { method: 'POST', body: { workspace, all: true, confirm: true } }))
          requests.push(api('/catalog/purge', { method: 'POST', body: { all: true, confirm: true } }))
          const results = await Promise.allSettled(requests)
          let removed = 0
          let bytes = 0
          const failures = []
          for (const result of results) {
            if (result.status === 'fulfilled') {
              removed += result.value.removedBatches || 0
              bytes += result.value.reclaimedBytes || 0
            } else {
              failures.push(result.reason?.message || String(result.reason))
            }
          }
          if (removed > 0) nextNotice = interpolate(t('purgedNotice'), { n: removed, size: formatBytes(bytes) })
          if (failures.length > 0) nextError = interpolate(t('actionFailed'), { error: failures.join('; ') })
        } catch (failure) {
          nextError = interpolate(t('actionFailed'), { error: failure?.message || String(failure) })
        }
        await load()
        try {
          await services?.refreshSessions?.()
        } catch {
          // The purge result is already known; the sidebar refresh is best-effort.
        }
        if (nextNotice) setNotice(nextNotice)
        if (nextError) setError(nextError)
        setBusy('')
      }

      const renderBatch = (batch) => {
        const expiry = batch.store === 'catalog' || batch.autoPurge === false
          ? t('trashNoAutoPurge')
          : batch.expired
            ? t('trashExpired')
            : interpolate(t('trashExpiresOn'), { date: new Date(batch.expiresAt).toLocaleDateString() })
        const meta = batch.unreadable
          ? t('trashUnreadable')
          : interpolate(t('trashMeta'), {
              n: batch.itemCount,
              size: formatBytes(batch.bytes),
              deleted: new Date(batch.createdAt).toLocaleString(),
              expiry,
            })
        const names = batchNames(batch)
        return h('div', { className: 'ak-trashrow', key: batch.store + ':' + batch.batchId },
          h('div', { className: 'ak-batchinfo' },
            h('div', { className: 'ak-batchid' },
              h('span', null, batch.batchId),
              h('span', { className: 'ak-chip' }, batch.store === 'workspace' ? t('trashStoreWorkspace') : t('trashStoreCatalog')),
              h('span', { className: 'ak-chip' }, batchCategories(batch)),
            ),
            h('div', { className: 'ak-batchmeta' }, meta),
            names && h('div', { className: 'ak-batchmeta' }, interpolate(t('trashContains'), { names })),
          ),
          h('div', { className: 'ak-batchactions' },
            h('button', {
              type: 'button', className: 'ak-btn ak-btn-small', disabled: busyOrLoading || batch.unreadable,
              onClick: () => { void restoreBatch(batch) },
            }, t('restore')),
            h('button', {
              type: 'button', className: 'ak-btn ak-btn-small ak-btn-danger', disabled: busyOrLoading,
              onClick: () => { void purgeBatch(batch) },
            }, t('deleteForever')),
          ),
        )
      }

      return h(React.Fragment, null,
        h('div', { className: 'ak-hint' }, t('catTrashHint')),
        error && h('div', { className: 'ak-notice ak-notice-error', role: 'alert' }, error),
        notice && h('div', { className: 'ak-notice', role: 'status' }, notice),
        h('div', { className: 'ak-toolbar' },
          h('div', { className: 'ak-actions' },
            h('button', { type: 'button', className: 'ak-btn ak-btn-small', disabled: busyOrLoading, onClick: () => { void load() } }, loading ? t('loading') : t('catalogRefresh')),
          ),
          h('div', { className: 'ak-actions' },
            h('button', {
              type: 'button', className: 'ak-btn ak-btn-small ak-btn-danger', disabled: busyOrLoading || batches.length === 0,
              onClick: () => { void purgeAll() },
            }, busy === 'purge-all' ? t('loading') : t('purgeAll')),
          ),
        ),
        loading && batches.length === 0
          ? h('div', { className: 'ak-empty' }, t('loading'))
          : batches.length === 0
            ? h('div', { className: 'ak-empty' }, t('trashEmpty'))
            : h('div', { className: 'ak-list' }, batches.map(renderBatch)),
      )
    }

    function App({ t, sessionId, compact, services }) {
      const [category, setCategory] = useState('scratch')
      const [workspaces, setWorkspaces] = useState([])
      const [workspace, setWorkspace] = useState('')
      const [loadingWorkspaces, setLoadingWorkspaces] = useState(true)
      const [error, setError] = useState('')
      const requestRef = useRef(0)

      const loadWorkspaces = useCallback(async () => {
        const seq = ++requestRef.current
        setLoadingWorkspaces(true)
        setError('')
        try {
          const suffix = sessionId ? '?sessionId=' + encodeURIComponent(sessionId) : ''
          const data = await api('/workspaces' + suffix)
          if (seq !== requestRef.current) return
          const list = Array.isArray(data.workspaces) ? data.workspaces : []
          setWorkspaces(list)
          setWorkspace(data.current || list[0]?.path || '')
        } catch (failure) {
          if (seq === requestRef.current) setError(interpolate(t('loadFailed'), { error: failure?.message || String(failure) }))
        } finally {
          if (seq === requestRef.current) setLoadingWorkspaces(false)
        }
      }, [sessionId, t])

      useEffect(() => {
        void loadWorkspaces()
        return () => { requestRef.current += 1 }
      }, [loadWorkspaces])

      const tabs = [
        ['scratch', 'tabScratch'],
        ['projects', 'tabProjects'],
        ['sessions', 'tabSessions'],
        ['caches', 'tabCaches'],
        ['trash', 'tabTrash'],
      ]

      let body
      if (loadingWorkspaces) {
        body = h('div', { className: 'ak-empty' }, t('loading'))
      } else if (category === 'scratch') {
        body = h(ScratchPanel, { key: 'scratch:' + workspace, t, workspace, sessionId })
      } else if (category === 'projects') {
        body = !workspace
          ? h('div', { className: 'ak-empty' }, t('empty'))
          : h(CatalogPanel, { key: 'projects:' + workspace, t, category: 'projects', workspace, sessionId, services })
      } else if (category === 'sessions') {
        body = h(CatalogPanel, { key: 'sessions:' + workspace, t, category: 'sessions', workspace, sessionId, services })
      } else if (category === 'caches') {
        body = h(CatalogPanel, { key: 'caches:' + workspace, t, category: 'caches', workspace, sessionId, services })
      } else {
        body = h(TrashPanel, { key: 'trash:' + workspace, t, workspace, sessionId, services })
      }

      return h('div', { className: 'ak-root' },
        h('style', null, CSS),
        h('div', { className: 'ak-head' },
          h('div', null,
            h('h2', { className: 'ak-title' }, t('title')),
            h('p', { className: 'ak-sub' }, t('subtitle')),
          ),
          h('div', { className: 'ak-controls' },
            workspaces.length > 0 && h('select', {
              className: 'ak-select', value: workspace, disabled: loadingWorkspaces,
              onChange: (event) => setWorkspace(event.target.value),
              title: t('workspace'), 'aria-label': t('workspace'),
            }, workspaces.map((entry) => h('option', { value: entry.path, key: entry.path }, `${entry.title} — ${entry.path}`))),
          ),
        ),
        h('div', { className: 'ak-tabs', role: 'tablist' },
          tabs.map(([key, labelKey]) => h('button', {
            key, type: 'button', role: 'tab', 'aria-selected': category === key,
            className: 'ak-tab' + (category === key ? ' ak-tab-active' : ''),
            onClick: () => setCategory(key),
          }, t(labelKey))),
        ),
        error && h('div', { className: 'ak-notice ak-notice-error', role: 'alert' },
          error,
          h('button', { type: 'button', className: 'ak-linkbtn', style: { marginLeft: '8px' }, onClick: () => { void loadWorkspaces() } }, t('retry')),
        ),
        body,
        h('div', { className: 'ak-safety' }, t('safetyNote')),
      )
    }

    function Modal({ t, onClose, children }) {
      const [host, setHost] = useState(null)
      useEffect(() => {
        const element = document.createElement('div')
        element.className = 'ak-modal-host'
        document.body.appendChild(element)
        setHost(element)
        const previousFocus = document.activeElement
        const previousOverflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => {
          element.remove()
          document.body.style.overflow = previousOverflow
          if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus()
        }
      }, [])
      useEffect(() => {
        if (!host) return undefined
        const onKeyDown = (event) => {
          if (event.key === 'Escape') onClose()
        }
        window.addEventListener('keydown', onKeyDown)
        const closeButton = host.querySelector('[data-ak-close]')
        closeButton?.focus?.()
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [host, onClose])
      if (!host) return null
      const overlay = h('div', {
        className: 'ak-overlay',
        onMouseDown: (event) => { if (event.target === event.currentTarget) onClose() },
      },
        h('div', {
          className: 'ak-modal',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': t('title'),
        },
          h('button', {
            type: 'button',
            className: 'ak-modal-close',
            'data-ak-close': true,
            onClick: onClose,
            'aria-label': t('close'),
            title: t('close'),
          }, '×'),
          h('div', { className: 'ak-modal-body' }, children),
        ),
      )
      return ReactDOM && typeof ReactDOM.createPortal === 'function'
        ? ReactDOM.createPortal(overlay, host)
        : overlay
    }

    const BroomIcon = (props) => h('svg', {
      width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true', ...props,
    },
      h('path', { d: 'M14.5 3.5l6 6', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' }),
      h('path', { d: 'M13 7l4 4-5.2 5.2-2.4-2.4z', fill: 'currentColor', fillOpacity: 0.16, stroke: 'currentColor', strokeWidth: 1.7, strokeLinejoin: 'round' }),
      h('path', { d: 'M10.4 14.8L6 19.2M9.2 13.6L4.8 18M12.2 15.6l-3.4 4.2', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' }),
      h('path', { d: 'M19 3.5v2M21.5 6h-2M19 8.5v-2', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
    )

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), 'dsh-artifact-keeper: dictionaries')

        const services = {
          refreshSessions: async () => {
            const svc = ctx.get('sessions')
            if (typeof svc?.refresh === 'function') await svc.refresh()
          },
          getArchivedSessionIds: () => {
            try {
              const list = ctx.get('workspaces')?.list
              const snapshot = list?.getSnapshot?.()
              if (!snapshot || !Array.isArray(snapshot.archivedSessionIds)) return undefined
              return new Set(snapshot.archivedSessionIds)
            } catch {
              return undefined
            }
          },
          subscribeWorkspaces: (listener) => {
            try {
              const list = ctx.get('workspaces')?.list
              if (typeof list?.subscribe === 'function') return list.subscribe(listener)
            } catch {
              // Fall back to the host-provided archived flag when the client store is unavailable.
            }
            return () => {}
          },
        }

        const SettingsPage = () => h(App, { t, sessionId: null, services })
        const QuickEntry = (props) => {
          const [open, setOpen] = useState(false)
          const close = useCallback(() => setOpen(false), [])
          return h(React.Fragment, null,
            h('style', null, CSS),
            h('button', {
              type: 'button',
              className: 'ak-quick',
              onClick: () => setOpen(true),
              title: t('quickTitle'),
              'aria-label': t('quickTitle'),
            }, h(BroomIcon), h('span', null, t('quickShort'))),
            open && h(Modal, { t, onClose: close }, h(App, { t, sessionId: props.sessionId, compact: true, services })),
          )
        }

        ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id: 'artifact-keeper', order: 65, label: () => t('nav'), locale: NS },
          SettingsPage,
        ))
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register(
          { name: 'conversation.input.left', id: 'artifact-keeper-quick', order: 20, label: () => t('nav'), locale: NS },
          QuickEntry,
        ))
      },
    }
  },
})
