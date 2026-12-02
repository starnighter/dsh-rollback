/**
 * Browser half: the per-turn rollback action, its confirmation dialog, the
 * in-place rewind request, and the banner/mask that hides rolled-back turns.
 * Host work is reached through authenticated rollback routes; this bundle
 * imports only React.
 */
window.__ModuleLoader__.load({
  id: '@starnighter/dsh-rollback',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'rollback'

    const ROUTES = {
      plan: 'api/rollback.plan',
      rewind: 'api/rollback.rewind',
      marker: 'api/rollback.marker',
    }

    const ZH = {
      'action.label': '回退到本轮对话发起前',
      'action.tooltip': '回退到本轮对话发起前',
      'dialog.title': '回退到本轮对话发起前',
      'dialog.reference': '第 {turn} 轮 · {time}',
      'dialog.prompt': '本轮提问',
      'dialog.warning': '本轮及之后的对话会从视图中隐藏，并从模型上下文中移除；工作区文件将恢复到本轮开始前。消息仍保留在会话日志中，可以随时切换显示。自本轮开始以来的所有文件改动（包括你手动做的修改）都会丢失。',
      'dialog.files': '将变化的文件（{count}）',
      'dialog.fileSummary': '恢复 {restore} · 删除 {delete}',
      'dialog.filesEmpty': '这一轮回退不会改变任何文件。',
      'dialog.more': '未显示：{count} 个文件',
      'dialog.keep': '保持原会话：不会新建会话，也不会归档原会话。',
      'dialog.cancel': '取消',
      'dialog.confirm': '确认回退',
      'dialog.close': '关闭',
      'dialog.retry': '重试',
      'dialog.loading': '正在检查回退点…',
      'dialog.applyingRestore': '正在恢复文件并回退模型上下文…',
      
      'dialog.applyingHint': '请勿关闭页面或切换会话。',
      'change.restore': '恢复',
      'change.delete': '删除',
      'warning.noGit': '未检测到 Git 仓库：只恢复文件工具直接改过的文件，shell 命令的改动不会回退。',
      'warning.outsideScope': '仅回退会话工作目录内的 Git 文件；仓库其他位置的改动不会回退。',
      'warning.ignoredFiles': '被 Git 忽略的文件如果只被 shell 命令修改，不会回退。',
      'warning.submodules': '子模块或嵌套仓库内部的改动不会回退。',
      'warning.oversized': '超过快照大小上限、无法恢复的文件：{count} 个。',
      'warning.captureFailed': '未能抓取快照、无法恢复的文件：{count} 个。',
      'warning.otherWriters': '同一目录下还有其他运行中的会话；回退可能影响它们持有的文件状态。',
      'warning.snapshotFailed': 'Git 快照不可用：只恢复文件工具抓到的文件，其他改动不会回退。',
      'warning.noFileSnapshot': '这一轮没有文件快照：只回退对话上下文，工作区文件不会被修改。如果本轮改过文件，这些改动不会被恢复。',
      'toast.rewound': '已回退到第 {turn} 轮之前；后续对话已隐藏。',
      'toast.partial': '已回退，但有 {count} 个文件未能恢复。',
      'error.noCheckpoint': '这一轮没有可用的回退快照（可能早于插件安装，或没有可捕获的文件）。',
      'error.sessionBusy': '当前会话仍在运行，请等待完成或停止后再回退。',
      'error.noWorkspace': '这个会话没有工作目录，无法回退文件。',
      'error.subagentSession': '子智能体会话不支持回退。',
      'error.messageNotFound': '找不到这条助手消息，可能已被压缩或替换。',
      'error.sessionNotFound': '会话不存在或尚未持久化。',
      'error.noBoundary': '找不到本轮开始前的上下文边界。',
      'error.snapshotFailed': '无法读取当前工作区快照，请稍后重试。',
      'error.restoreFailed': '文件恢复失败。',
      'error.restoreRecovered': '回退失败，但工作区已自动恢复到回退前状态。',
      'error.contextFailed': '文件已恢复，但模型上下文回退失败；文件已自动还原。',
      'error.recoveryFailed': '文件恢复失败，且自动恢复未完成。请检查工作区文件。',
      'error.stalePlan': '这一轮的快照已变化，请重新点击回退。',
      'error.busy': '已有回退操作正在进行，请稍候。',
      'error.workspaceUnavailable': '当前工作区不支持文件恢复。',
      'error.storageUnavailable': '回退快照存储不可用。',
      'error.serviceUnavailable': '回退服务不可用，请刷新页面后重试。',
      'error.network': '网络请求失败，请检查连接后重试。',
      'marker.hidden': '已回退到第 {from} 轮之前；第 {range} 轮已隐藏，模型上下文也已回退。',
      'marker.revealed': '正在显示已回退的对话（第 {range} 轮）；这些消息不会进入模型上下文。',
      'marker.show': '显示被回退的对话',
      'marker.hide': '再次隐藏',
      'error.generic': '回退失败，请稍后重试。',
    }

    const EN = {
      'action.label': 'Roll back to before this turn',
      'action.tooltip': 'Roll back to before this turn',
      'dialog.title': 'Roll back to before this turn',
      'dialog.reference': 'Turn {turn} · {time}',
      'dialog.prompt': 'This turn’s prompt',
      'dialog.warning': 'This turn and everything after it will be hidden from the view and removed from the model context, and workspace files will be restored to their state before the turn. The messages remain in the session log and can be shown again. Every file change since then, including your own edits, will be lost.',
      'dialog.files': 'Files that will change ({count})',
      'dialog.fileSummary': 'Restore {restore} · Delete {delete}',
      'dialog.filesEmpty': 'This rollback will not change any file.',
      'dialog.more': 'Not shown: {count}',
      'dialog.keep': 'The same conversation stays in place: no new session and no archive.',
      'dialog.cancel': 'Cancel',
      'dialog.confirm': 'Roll back',
      'dialog.close': 'Close',
      'dialog.retry': 'Retry',
      'dialog.loading': 'Checking the rollback point…',
      'dialog.applyingRestore': 'Restoring files and rewinding the model context…',
      
      'dialog.applyingHint': 'Keep this page open until it finishes.',
      'change.restore': 'Restore',
      'change.delete': 'Delete',
      'warning.noGit': 'No Git repository was found. Only files changed directly by file tools are restored; shell-only edits are not rolled back.',
      'warning.outsideScope': 'Only Git files inside the session working directory are restored; changes elsewhere in the repository are not.',
      'warning.ignoredFiles': 'Git-ignored files changed only by shell commands are not restored.',
      'warning.submodules': 'Changes inside submodules or nested repositories are not restored.',
      'warning.oversized': 'Files over the capture limit that cannot be restored: {count}.',
      'warning.captureFailed': 'Files that could not be captured: {count}.',
      'warning.otherWriters': 'Another running session shares this directory; rolling back may affect its file state.',
      'warning.snapshotFailed': 'The Git snapshot is unavailable. Only captured file-tool edits are restored; other changes are not rolled back.',
      'warning.noFileSnapshot': 'No file snapshot was recorded for this turn: only the conversation context is rolled back, and workspace files are left unchanged. File changes made in this turn, if any, are not restored.',
      'toast.rewound': 'Rolled back to before turn {turn}; later messages are hidden.',
      'toast.partial': 'Rolled back, but {count} files could not be restored.',
      'error.noCheckpoint': 'No rollback snapshot is available for this turn (it may predate the plugin, or have no capturable files).',
      'error.sessionBusy': 'The session is still running. Wait for it to finish or stop it first.',
      'error.noWorkspace': 'This session has no working directory, so files cannot be restored.',
      'error.subagentSession': 'Subagent sessions do not support rollback.',
      'error.messageNotFound': 'The assistant message was not found; it may have been compacted or replaced.',
      'error.sessionNotFound': 'The session does not exist or is not persisted yet.',
      'error.noBoundary': 'No context boundary could be found before this turn.',
      'error.snapshotFailed': 'The current workspace snapshot could not be read. Try again shortly.',
      'error.restoreFailed': 'Restoring files failed.',
      'error.restoreRecovered': 'Rollback failed, but the workspace was automatically restored to its state before the attempt.',
      'error.contextFailed': 'Files were restored, but the model context could not be rewound; the files were restored again.',
      'error.recoveryFailed': 'Restoring files failed and automatic recovery did not finish. Check the workspace files.',
      'error.stalePlan': 'The snapshot for this turn changed. Select rollback again.',
      'error.busy': 'Another rollback is already running for this session.',
      'error.workspaceUnavailable': 'This workspace does not support file restoration.',
      'error.storageUnavailable': 'Rollback snapshot storage is unavailable.',
      'error.serviceUnavailable': 'The rollback service is unavailable. Refresh the page and try again.',
      'error.network': 'The network request failed. Check the connection and try again.',
      'marker.hidden': 'Rolled back to before turn {from}; hidden turns: {range}. The model context is rewound.',
      'marker.revealed': 'Showing rolled-back messages ({range}); they do not enter the model context.',
      'marker.show': 'Show rolled-back messages',
      'marker.hide': 'Hide again',
      'error.generic': 'Rollback failed. Try again.',
    }

    const ERROR_KEYS = {
      'no-checkpoint': 'error.noCheckpoint',
      'session-busy': 'error.sessionBusy',
      'no-workspace': 'error.noWorkspace',
      'subagent-session': 'error.subagentSession',
      'message-not-found': 'error.messageNotFound',
      'session-not-found': 'error.sessionNotFound',
      'no-boundary': 'error.noBoundary',
      'snapshot-failed': 'error.snapshotFailed',
      'restore-failed': 'error.restoreFailed',
      'context-failed': 'error.contextFailed',
      'recovery-failed': 'error.recoveryFailed',
      'stale-plan': 'error.stalePlan',
      'busy': 'error.busy',

      'workspace-unavailable': 'error.workspaceUnavailable',
      'storage-unavailable': 'error.storageUnavailable',
      'service-unavailable': 'error.serviceUnavailable',
      'network': 'error.network',
    }

    const WARNING_KEYS = {
      'no-git': 'warning.noGit',
      'outside-scope': 'warning.outsideScope',
      'ignored-files': 'warning.ignoredFiles',
      'submodules': 'warning.submodules',
      'oversized': 'warning.oversized',
      'capture-failed': 'warning.captureFailed',
      'other-writers': 'warning.otherWriters',
      'snapshot-failed': 'warning.snapshotFailed',
      'no-file-snapshot': 'warning.noFileSnapshot',
    }

    const CHANGE_KEYS = {
      restore: 'change.restore',
      delete: 'change.delete',
    }

    const CSS = `
.dsh-rb-action-wrap { position: relative; display: inline-flex; align-items: center; }
.dsh-rb-action {
  width: calc(28px + var(--dsh-content-font-delta, 0px));
  height: calc(28px + var(--dsh-content-font-delta, 0px));
  padding: 6px; border: 0; border-radius: var(--dsw-radius-sm);
  display: inline-flex; align-items: center; justify-content: center;
  background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer;
  font: inherit;
}
.dsh-rb-action svg {
  width: calc(17px + var(--dsh-content-font-delta, 0px));
  height: calc(17px + var(--dsh-content-font-delta, 0px));
}
.dsh-rb-action:hover {
  background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary);
}
.dsh-rb-action:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px;
}
.dsh-rb-backdrop {
  position: fixed; inset: 0; z-index: 2147483000; display: flex; pointer-events: auto;
  align-items: center; justify-content: center; padding: 24px;
  background: var(--dsw-alias-bg-mask-3);
}
.dsh-rb-dialog {
  width: min(560px, 100%); max-height: min(82vh, 720px); overflow: auto;
  background: var(--dsw-alias-bg-overlay); color: var(--dsw-alias-label-primary);
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 14px;
  box-shadow: 0 18px 60px color-mix(in srgb, var(--dsw-alias-bg-mask-3) 72%, transparent);
  padding: 20px; font-size: 14px; line-height: 1.6; box-sizing: border-box;
  display: flex; flex-direction: column; overflow: hidden;
}
.dsh-rb-dialog:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-rb-dialog *, .dsh-rb-dialog *::before, .dsh-rb-dialog *::after { box-sizing: border-box; }
.dsh-rb-head { display: flex; gap: 12px; align-items: flex-start; }
.dsh-rb-icon {
  flex: none; width: 32px; height: 32px; border-radius: 9px;
  display: flex; align-items: center; justify-content: center;
  color: var(--dsw-alias-state-warn-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);
}
.dsh-rb-headtext { min-width: 0; flex: 1; }
.dsh-rb-title { margin: 0; font-size: 16px; line-height: 24px; font-weight: 600; }
.dsh-rb-reference { margin: 2px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.dsh-rb-close {
  flex: none; width: 26px; height: 26px; border: 0; border-radius: 6px; padding: 0;
  background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer;
  font-size: 18px; line-height: 1;
}
.dsh-rb-close:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.dsh-rb-body {
  margin-top: 14px; display: flex; flex-direction: column; gap: 12px;
  min-height: 0; overflow: auto;
}
.dsh-rb-prompt {
  border-left: 3px solid var(--dsw-alias-border-l2); padding: 2px 0 2px 10px;
  color: var(--dsw-alias-label-secondary); font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere;
  max-height: 72px; overflow: auto;
}
.dsh-rb-prompt:focus-visible, .dsh-rb-files:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px;
}
.dsh-rb-warning {
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, var(--dsw-alias-border-l1));
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, var(--dsw-alias-bg-overlay));
  border-radius: 9px; padding: 10px 12px; font-size: 13px; line-height: 1.55;
}
.dsh-rb-files-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 13px; font-weight: 600; }
.dsh-rb-files-count { color: var(--dsw-alias-label-secondary); font-weight: 400; font-size: 12px; }
.dsh-rb-files {
  margin-top: 6px; max-height: 224px; overflow: auto;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px;
}
.dsh-rb-file { display: flex; align-items: center; gap: 10px; padding: 6px 10px; min-width: 0; }
.dsh-rb-file + .dsh-rb-file { border-top: 1px solid var(--dsw-alias-border-l1); }
.dsh-rb-path {
  flex: 1; min-width: 0; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px; line-height: 18px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.dsh-rb-change { flex: none; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dsh-rb-change[data-change="restore"] { color: var(--dsw-alias-label-primary); }
.dsh-rb-change[data-change="delete"] { color: var(--dsw-alias-label-secondary); }
.dsh-rb-more { padding: 6px 10px; color: var(--dsw-alias-label-secondary); font-size: 12px; border-top: 1px solid var(--dsw-alias-border-l1); }
.dsh-rb-empty { padding: 12px; color: var(--dsw-alias-label-secondary); font-size: 13px; }
.dsh-rb-warnings { display: flex; flex-direction: column; gap: 4px; }
.dsh-rb-warning-item { display: flex; gap: 7px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.55; }
.dsh-rb-dot { flex: none; width: 5px; height: 5px; margin-top: 8px; border-radius: 50%; background: var(--dsw-alias-state-warn-primary); }
.dsh-rb-archive { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dsh-rb-footer { margin-top: 18px; display: flex; justify-content: flex-end; gap: 8px; }
.dsh-rb-button {
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 7px 14px;
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 13px; line-height: 18px; cursor: pointer;
}
.dsh-rb-button:hover { border-color: var(--dsw-alias-border-l2); }
.dsh-rb-button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dsh-rb-button[data-primary] {
  background: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-label-primary);
  color: var(--dsw-alias-bg-overlay);
}
.dsh-rb-button[disabled] { opacity: .55; cursor: default; }
.dsh-rb-status { display: flex; align-items: center; gap: 10px; color: var(--dsw-alias-label-secondary); font-size: 13px; }
.dsh-rb-spinner {
  width: 16px; height: 16px; border-radius: 50%; flex: none;
  border: 2px solid color-mix(in srgb, var(--dsw-alias-label-secondary) 30%, transparent);
  border-top-color: var(--dsw-alias-label-primary);
  animation: dsh-rb-spin .8s linear infinite;
}
.dsh-rb-hint { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dsh-rb-tooltip {
  position: fixed; z-index: 2147483001; pointer-events: none; box-sizing: border-box;
  padding: 5px 8px; border-radius: 6px; text-align: center;
  background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-overlay);
  box-shadow: 0 6px 18px color-mix(in srgb, var(--dsw-alias-bg-mask-3) 55%, transparent);
  font-size: 12px; line-height: 16px; white-space: normal; overflow-wrap: anywhere;
}
.dsh-rb-banner {
  display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 10px;
  max-width: min(680px, calc(100vw - 32px)); margin: 0 auto 8px; padding: 7px 12px;
  box-sizing: border-box; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary);
  font-size: 12px; line-height: 18px;
}
.dsh-rb-banner-text { min-width: 0; }
.dsh-rb-banner-action {
  border: 0; background: transparent; padding: 0; cursor: pointer;
  color: var(--dsw-alias-brand-primary); font: inherit;
}
.dsh-rb-banner-action:hover { text-decoration: underline; }
.dsh-rb-banner-action:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; border-radius: 3px;
}
.dsh-rb-toast-wrap { position: fixed; inset: auto 0 24px 0; z-index: 2147483000; display: flex; justify-content: center; pointer-events: none; }
.dsh-rb-toast {
  pointer-events: auto; max-width: min(560px, calc(100vw - 48px));
  display: flex; align-items: center; gap: 10px;
  padding: 9px 14px; border-radius: 10px;
  background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-overlay);
  box-shadow: 0 10px 34px color-mix(in srgb, var(--dsw-alias-bg-mask-3) 76%, transparent);
  font-size: 13px; line-height: 18px;
}
.dsh-rb-toast button {
  border: 0; background: transparent; color: inherit; cursor: pointer; padding: 0;
  font-size: 16px; line-height: 1; opacity: .7;
}
@keyframes dsh-rb-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .dsh-rb-spinner { animation: none; }
}
`

    /** Small immutable observable store the slot kit binds into a React hook. */
    function createStore(initial) {
      let value = initial
      const listeners = new Set()
      return {
        getSnapshot: () => value,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        set(next) {
          value = next
          for (const listener of listeners) listener()
        },
      }
    }

    /** Errors for which reopening the plan is a meaningful next action. */
    const RETRYABLE_CODES = new Set([
      'session-busy', 'snapshot-failed', 'restore-failed', 'context-failed', 'stale-plan', 'busy',
      'service-unavailable', 'network', 'internal',
    ])

    /** Whether the dialog should offer Retry for one stable failure code. */
    function isRetryable(code) {
      return typeof code === 'string' && RETRYABLE_CODES.has(code)
    }

    /** One request failure that carries a stable code. */
    class ClientError extends Error {
      constructor(code, message) {
        super(message)
        this.name = 'ClientError'
        this.code = code
      }
    }

    /** Build a localized error message for one dialog failure state. */
    function errorText(t, state) {
      if (state.code === 'restore-failed' && state.recovered === true) return t('error.restoreRecovered')
      const key = ERROR_KEYS[state.code]
      return t(key ?? 'error.generic')
    }

    /** Build the localized warning list for one plan. */
    function warningTexts(t, plan) {
      const seen = new Set()
      const texts = []
      for (const code of plan.warnings ?? []) {
        if (seen.has(code)) continue
        seen.add(code)
        const key = WARNING_KEYS[code]
        if (key === undefined) continue
        if (code === 'oversized') texts.push(t(key, { count: plan.oversized ?? 0 }))
        else if (code === 'capture-failed') texts.push(t(key, { count: plan.captureErrorCount ?? 0 }))
        else texts.push(t(key))
      }
      return texts
    }

    /** Send one rollback request and decode the JSON answer. */
    async function request(path, options = {}) {
      const query = options.query === undefined ? '' : `?${new URLSearchParams(options.query)}`
      let response
      try {
        response = await fetch(`${ROUTES[path]}${query}`, {
          method: options.method ?? 'GET',
          credentials: 'same-origin',
          headers: options.body === undefined ? undefined : { 'content-type': 'application/json' },
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
          signal: options.signal,
        })
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        throw new ClientError('network', error instanceof Error ? error.message : String(error))
      }
      let data
      try {
        data = await response.json()
      } catch {
        throw new ClientError('service-unavailable', `HTTP ${response.status}`)
      }
      if (!response.ok && data?.ok !== false) {
        throw new ClientError('service-unavailable', `HTTP ${response.status}`)
      }
      return data
    }

    /** Per-surface state machine shared by the action and the dialog. */
    /** One frame-wide tooltip shown through the overlay slot, clear of the composer. */
    const tipStore = createStore(null)

    /** Show one tooltip anchored to an action button's viewport rect. */
    function showTip(text, element) {
      if (typeof window === 'undefined' || element === null || element === undefined) return
      if (typeof element.getBoundingClientRect !== 'function') return
      const rect = element.getBoundingClientRect()
      tipStore.set({
        text,
        rect: {
          left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
          width: rect.width, height: rect.height,
        },
      })
    }

    /** Dismiss the frame-wide tooltip. */
    function hideTip() {
      if (tipStore.getSnapshot() !== null) tipStore.set(null)
    }

    /** Fixed viewport coordinates for one action tooltip. */
    function tooltipPosition(tip) {
      if (typeof window === 'undefined' || tip?.rect === undefined) return { display: 'none' }
      const rect = tip.rect
      const margin = 8
      const width = Math.min(320, window.innerWidth - 16)
      const half = width / 2
      const center = rect.left + rect.width / 2
      const left = Math.min(Math.max(center, margin + half), window.innerWidth - margin - half)
      const below = rect.bottom + 6
      const top = below + 36 <= window.innerHeight ? below : Math.max(margin, rect.top - 42)
      return {
        left: `${left}px`,
        top: `${top}px`,
        maxWidth: `${width}px`,
        transform: 'translateX(-50%)',
      }
    }

    /** Per-Session marker state: the range hidden from the transcript and whether it is revealed. */
    const markerStates = new Map()

    /** One session's marker store, created on first use. */
    function markerState(sessionId) {
      let store = markerStates.get(sessionId)
      if (store === undefined) {
        store = createStore({ status: 'idle', markers: [], revealed: false })
        markerStates.set(sessionId, store)
      }
      return store
    }

    /** Per-surface state machine shared by the action, dialog, and marker banner. */
    class Controller {
      constructor(archiveSession) {
        this.archiveSession = archiveSession
        this.state = createStore({ phase: 'idle' })
        this.generation = 0
        this.abort = null
        this.toastTimer = null
        this.returnFocus = null
        this.markerTokens = new Map()
      }

      /** Publish a new immutable state. */
      set(next) {
        this.state.set(next)
      }

      /** Open the plan flow for one finalized assistant message. */
      open(sessionId, messageId) {
        if (this.state.getSnapshot().phase === 'applying') return
        if (this.returnFocus === null && typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
          this.returnFocus = document.activeElement
        }
        this.generation += 1
        const generation = this.generation
        this.abort?.abort()
        this.abort = new AbortController()
        this.set({ phase: 'loading', sessionId, messageId })
        void this.loadPlan(sessionId, messageId, generation)
      }

      /** Fetch the read-only plan and move to confirm or error. */
      async loadPlan(sessionId, messageId, generation) {
        try {
          const plan = await request('plan', {
            query: { sessionId, messageId },
            signal: this.abort.signal,
          })
          if (generation !== this.generation) return
          if (plan?.ok) this.set({ phase: 'confirm', sessionId, messageId, plan })
          else this.set({
            phase: 'error', sessionId, messageId,
            code: plan?.code ?? 'service-unavailable',
            message: plan?.message ?? '',
            retryable: isRetryable(plan?.code),
          })
        } catch (error) {
          if (generation !== this.generation || error?.name === 'AbortError') return
          this.set({
            phase: 'error', sessionId, messageId,
            code: error instanceof ClientError ? error.code : 'service-unavailable',
            message: error instanceof Error ? error.message : String(error),
            retryable: isRetryable(error instanceof ClientError ? error.code : 'service-unavailable'),
          })
        }
      }

      /** Restore files and rewind the model context in the same Session. */
      async confirm() {
        const snapshot = this.state.getSnapshot()
        if (snapshot.phase !== 'confirm') return
        const generation = this.generation
        const { sessionId, messageId, plan } = snapshot
        this.set({ phase: 'applying', sessionId, messageId, plan, step: 'rewind' })
        let restored
        try {
          restored = await request('rewind', {
            method: 'POST',
            body: { sessionId, messageId, turn: plan.turn, confirm: true },
            signal: AbortSignal.timeout(300_000),
          })
        } catch (error) {
          if (generation !== this.generation) return
          this.set({
            phase: 'error', sessionId, messageId,
            code: error instanceof ClientError ? error.code : 'service-unavailable',
            message: error instanceof Error ? error.message : String(error),
            retryable: isRetryable(error instanceof ClientError ? error.code : 'service-unavailable'),
          })
          return
        }
        if (generation !== this.generation) return
        if (!restored?.ok) {
          this.set({
            phase: 'error', sessionId, messageId,
            code: restored?.code ?? 'restore-failed',
            message: restored?.message ?? '',
            recovered: restored?.recovered === true,
            retryable: isRetryable(restored?.code),
          })
          return
        }

        const marker = restored.marker ?? (restored.markerSeq === null || restored.markerSeq === undefined
          ? null
          : {
            version: restored.version ?? null,
            fromTurn: restored.fromTurn ?? plan.turn,
            throughTurn: restored.throughTurn ?? plan.turn,
            markerTurn: restored.markerTurn ?? null,
            markerSeq: restored.markerSeq,
          })
        this.applyMarker(sessionId, marker)
        this.returnFocus = null
        const skipped = Number.isSafeInteger(restored.skipped) ? restored.skipped : 0
        let toast = {
          key: skipped > 0 ? 'toast.partial' : 'toast.rewound',
          turn: plan.turn,
          count: skipped,
        }
        if (restored.firstTurn === true) {
          try {
            await this.archiveSession(sessionId)
            toast = { key: 'toast.firstTurnArchived' }
          } catch {
            toast = { key: 'toast.firstTurnArchiveFailed', turn: plan.turn }
          }
        }
        this.set({ phase: 'done', sessionId, toast })
        this.scheduleDismiss(generation)
      }

      /** Load the persisted marker for a Session once. */
      async loadMarker(sessionId) {
        const store = markerState(sessionId)
        if (store.getSnapshot().status !== 'idle') return
        const token = (this.markerTokens.get(sessionId) ?? 0) + 1
        this.markerTokens.set(sessionId, token)
        store.set({ status: 'loading', markers: [], revealed: false })
        try {
          const result = await request('marker', { query: { sessionId } })
          if (this.markerTokens.get(sessionId) !== token) return
          const markers = Array.isArray(result?.markers)
            ? result.markers
            : result?.marker === null || result?.marker === undefined ? [] : [result.marker]
          store.set({ status: 'ready', markers, revealed: false })
        } catch {
          if (this.markerTokens.get(sessionId) !== token) return
          store.set({ status: 'error', markers: [], revealed: false })
        }
      }

      /** Publish the marker produced by a successful rewind. */
      applyMarker(sessionId, marker) {
        this.markerTokens.set(sessionId, (this.markerTokens.get(sessionId) ?? 0) + 1)
        const store = markerState(sessionId)
        if (marker === null || marker === undefined) return
        const current = store.getSnapshot()
        const markers = [
          ...(Array.isArray(current.markers) ? current.markers : [])
            .filter(existing => existing.markerSeq !== marker.markerSeq),
          marker,
        ].sort((left, right) => (left.markerSeq ?? 0) - (right.markerSeq ?? 0))
        store.set({ status: 'ready', markers, revealed: false })
      }

      /** Toggle whether the rolled-back transcript is visible. */
      toggleMarker(sessionId) {
        const store = markerState(sessionId)
        const snapshot = store.getSnapshot()
        if (!Array.isArray(snapshot.markers) || snapshot.markers.length === 0) return
        store.set({ ...snapshot, revealed: !snapshot.revealed })
      }

      /** Close the current dialog, aborting a pending read. */
      cancel() {
        const phase = this.state.getSnapshot().phase
        if (phase === 'applying') return
        const returnFocus = this.returnFocus
        this.returnFocus = null
        if (returnFocus !== null && returnFocus.isConnected) {
          try { returnFocus.focus() } catch { /* focus is best-effort */ }
        }
        this.generation += 1
        this.abort?.abort()
        this.abort = null
        if (this.toastTimer !== null) {
          clearTimeout(this.toastTimer)
          this.toastTimer = null
        }
        this.set({ phase: 'idle' })
      }

      /** Retry the last failed plan. */
      retry() {
        const snapshot = this.state.getSnapshot()
        if (snapshot.phase !== 'error' || snapshot.retryable === false) return
        this.open(snapshot.sessionId, snapshot.messageId)
      }

      /** Dismiss a success toast after a short hold. */
      scheduleDismiss(generation) {
        if (this.toastTimer !== null) clearTimeout(this.toastTimer)
        this.toastTimer = setTimeout(() => {
          this.toastTimer = null
          if (generation !== this.generation) return
          if (this.state.getSnapshot().phase === 'done') this.set({ phase: 'idle' })
        }, 4200)
      }

      /** Release every timer and pending request. */
      dispose() {
        this.generation += 1
        this.abort?.abort()
        this.abort = null
        if (this.toastTimer !== null) {
          clearTimeout(this.toastTimer)
          this.toastTimer = null
        }
      }
    }

    /** One assistant-action cell: a host-sized trigger with an overlay tooltip. */
    function RollbackAction(props) {
      const { messageId, open, showTip, hideTip, useAccess, t } = props
      const allowed = typeof useAccess === 'function' ? useAccess('session/fork') : false
      if (!allowed) return null
      const label = t('action.tooltip')
      return h('span', { className: 'dsh-rb-action-wrap' },
        h('button', {
          type: 'button',
          className: 'dsh-rb-action',
          'aria-label': t('action.label'),
          'aria-haspopup': 'dialog',
          onMouseEnter: (event) => showTip(label, event.currentTarget),
          onMouseLeave: hideTip,
          onFocus: (event) => showTip(label, event.currentTarget),
          onBlur: hideTip,
          onClick: () => { hideTip(); open(messageId) },
        },
        h('svg', {
          viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true,
          fill: 'none', stroke: 'currentColor', strokeWidth: 1.5,
          strokeLinecap: 'round', strokeLinejoin: 'round',
        },
        h('path', { d: 'M6.5 3.5 3.5 6.5l3 3' }),
        h('path', { d: 'M3.8 6.5h5.2a3.7 3.7 0 0 1 0 7.4H7' }))))
    }

    /** Frame banner and transcript mask for every persisted rollback marker. */
    function RollbackMarkerBanner({ useMarker, useChat, toggle, t }) {
      const state = useMarker(value => value)
      const navItems = useChat(snapshot => snapshot.navigation.items())
      const markers = Array.isArray(state.markers) && state.markers.length > 0
        ? state.markers
        : []
      if (markers.length === 0) return null
      const latest = markers[markers.length - 1]
      const hidden = state.revealed !== true

      const hiddenTurns = new Set()
      for (const marker of markers) {
        const first = Number.isSafeInteger(marker.fromTurn) ? marker.fromTurn : 1
        const last = Number.isSafeInteger(marker.throughTurn) ? marker.throughTurn : first
        const bounded = Math.min(last, first + 4000)
        for (let turn = Math.max(1, first); turn <= bounded; turn += 1) hiddenTurns.add(turn)
      }
      // A v2 marker lives in its own empty turn. Remove that turn's rail tick
      // until a real prompt reuses the same number after the rollback.
      const railHidden = new Set(hiddenTurns)
      for (const marker of markers) {
        if (marker.version !== 2 || !Number.isSafeInteger(marker.markerTurn)) continue
        if (!navItems.some(item => item.turn === marker.markerTurn && item.prompt !== '')) {
          railHidden.add(marker.markerTurn)
        }
      }

      let css = ''
      if (hidden && hiddenTurns.size > 0) {
        const rules = []
        for (const turn of hiddenTurns) rules.push(`[data-chat-turn="${turn}"]{display:none!important}`)
        let maxTurn = Number.isSafeInteger(navItems.at(-1)?.turn) ? navItems.at(-1).turn : 0
        for (const marker of markers) {
          if (Number.isSafeInteger(marker.throughTurn)) maxTurn = Math.max(maxTurn, marker.throughTurn)
          if (Number.isSafeInteger(marker.markerTurn)) maxTurn = Math.max(maxTurn, marker.markerTurn)
        }
        maxTurn = Math.min(maxTurn, 4000)
        if (maxTurn > 0) {
          let hiddenBefore = 0
          let visibleCount = 0
          for (let index = 0; index < maxTurn; index += 1) {
            const turn = index + 1
            if (railHidden.has(turn)) {
              rules.push(`[data-conversation-scroll] button[data-index="${index}"]{display:none!important}`)
              hiddenBefore += 1
            } else {
              const top = 1 + (index - hiddenBefore) * 10
              rules.push(`[data-conversation-scroll] button[data-index="${index}"]{top:${top}px!important;transform:none!important}`)
              visibleCount += 1
            }
          }
          rules.push(`[data-conversation-scroll] div:has(> button[data-index]){height:${visibleCount * 10 + 2}px!important}`)
        }
        css = rules.join('')
      }

      // The synthetic marker turn has an empty prompt. Only a real new prompt
      // retires the notice; the transcript mask above stays in force.
      let latestPromptTurn = null
      for (let index = navItems.length - 1; index >= 0; index -= 1) {
        if (navItems[index].prompt !== '') { latestPromptTurn = navItems[index].turn; break }
      }
      const superseded = Number.isSafeInteger(latestPromptTurn) && latestPromptTurn > latest.throughTurn
      const range = latest.fromTurn === latest.throughTurn
        ? String(latest.fromTurn)
        : `${latest.fromTurn}–${latest.throughTurn}`
      const notice = superseded ? null : h('div', {
        className: 'dsh-rb-banner', role: 'status', 'aria-live': 'polite',
      },
      h('span', { className: 'dsh-rb-banner-text' },
        t(hidden ? 'marker.hidden' : 'marker.revealed', {
          from: latest.fromTurn,
          through: latest.throughTurn,
          range,
        })),
      h('button', {
        type: 'button',
        className: 'dsh-rb-banner-action',
        onClick: toggle,
      }, t(hidden ? 'marker.show' : 'marker.hide')))
      return h(React.Fragment, null,
        css === '' ? null : h('style', { dangerouslySetInnerHTML: { __html: css } }),
        notice)
    }

    /** The frame-wide confirmation dialog and success toast. */
    function RollbackDialog(props) {
      const { useRollback, useTip, confirm, cancel, retry, t } = props
      const state = useRollback(value => value)
      const tip = useTip(value => value)
      const dialogRef = React.useRef(null)
      const cancelRef = React.useRef(null)
      const retryRef = React.useRef(null)
      const phase = state.phase
      const applying = phase === 'applying'
      const plan = state.plan
      const style = h('style', { key: 'style', dangerouslySetInnerHTML: { __html: CSS } })
      const tipElement = tip === null ? null : h('div', {
        key: 'tooltip',
        className: 'dsh-rb-tooltip',
        role: 'tooltip',
        style: tooltipPosition(tip),
      }, tip.text)

      React.useEffect(() => {
        if (tip === null || typeof window === 'undefined') return undefined
        const dismiss = () => hideTip()
        window.addEventListener('scroll', dismiss, true)
        window.addEventListener('resize', dismiss)
        return () => {
          window.removeEventListener('scroll', dismiss, true)
          window.removeEventListener('resize', dismiss)
        }
      }, [tip])

      React.useEffect(() => {
        if (phase === 'idle') return
        if (phase === 'applying') {
          dialogRef.current?.focus()
          return
        }
        const preferred = phase === 'error' && state.retryable !== false ? retryRef.current : cancelRef.current
        ;(preferred ?? dialogRef.current)?.focus()
      }, [phase, state.retryable])

      React.useEffect(() => {
        if (phase === 'idle') return undefined
        const onKey = (event) => {
          if (event.key === 'Escape' && !applying) {
            event.preventDefault()
            event.stopPropagation()
            cancel()
            return
          }
          if (event.key !== 'Tab') return
          const root = dialogRef.current
          if (root === null) return
          const focusables = [...root.querySelectorAll('button:not([disabled]), [tabindex="0"]')]
          if (focusables.length === 0) {
            event.preventDefault()
            root.focus()
            return
          }
          const first = focusables[0]
          const last = focusables[focusables.length - 1]
          if (!root.contains(document.activeElement)) {
            event.preventDefault()
            ;(event.shiftKey ? last : first).focus()
          } else if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
        }
        window.addEventListener('keydown', onKey, true)
        return () => { window.removeEventListener('keydown', onKey, true) }
      }, [phase, applying, cancel])

      if (phase === 'idle') return h(React.Fragment, null, style, tipElement)

      if (phase === 'done') {
        const toast = state.toast
        if (toast === undefined) return h(React.Fragment, null, style, tipElement)
        return h(React.Fragment, null, style, tipElement,
          h('div', { key: 'toast', className: 'dsh-rb-toast-wrap', role: 'status', 'aria-live': 'polite' },
            h('div', { className: 'dsh-rb-toast' },
              h('span', null, t(toast.key, { turn: toast.turn, count: toast.count ?? 0 })),
              h('button', { type: 'button', 'aria-label': t('dialog.close'), onClick: cancel }, '×'))))
      }

      const closeButton = applying ? null : h('button', {
        type: 'button', className: 'dsh-rb-close', 'aria-label': t('dialog.close'), onClick: cancel,
      }, '×')

      const header = h('div', { className: 'dsh-rb-head' },
        h('div', { className: 'dsh-rb-icon', 'aria-hidden': true },
          h('svg', {
            viewBox: '0 0 20 20', width: 18, height: 18,
            fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
            strokeLinecap: 'round', strokeLinejoin: 'round',
          },
          h('path', { d: 'M10 5.5v5' }),
          h('circle', { cx: 10, cy: 14.2, r: .9, fill: 'currentColor', stroke: 'none' }),
          h('path', { d: 'M10 1.8a8.2 8.2 0 1 1 0 16.4 8.2 8.2 0 0 1 0-16.4Z' }))),
        h('div', { className: 'dsh-rb-headtext' },
          h('h2', { className: 'dsh-rb-title', id: 'dsh-rb-title' }, t('dialog.title')),
          plan === undefined ? null : h('p', { className: 'dsh-rb-reference' },
            t('dialog.reference', {
              turn: plan.turn,
              time: Number.isFinite(plan.startedAt)
                ? new Date(plan.startedAt).toLocaleString(undefined, {
                  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
                })
                : '',
            }))),
        closeButton)

      const body = []
      if (phase === 'loading') {
        body.push(h('div', { className: 'dsh-rb-status', key: 'loading', role: 'status' },
          h('span', { className: 'dsh-rb-spinner', 'aria-hidden': true }),
          h('span', null, t('dialog.loading'))))
      } else if (phase === 'applying') {
        const stepText = t('dialog.applyingRestore')
        body.push(h('div', { className: 'dsh-rb-status', key: 'applying', role: 'status' },
          h('span', { className: 'dsh-rb-spinner', 'aria-hidden': true }),
          h('span', null, stepText)))
        body.push(h('div', { className: 'dsh-rb-hint', key: 'hint' }, t('dialog.applyingHint')))
      } else if (phase === 'error') {
        body.push(h('div', {
          className: 'dsh-rb-warning', key: 'error', id: 'dsh-rb-error', role: 'alert',
        }, errorText(t, state)))
      } else if (phase === 'confirm' && plan !== undefined) {
        if (plan.prompt) {
          body.push(h('div', { key: 'prompt' },
            h('div', { className: 'dsh-rb-reference' }, t('dialog.prompt')),
            h('div', { className: 'dsh-rb-prompt', tabIndex: 0 }, plan.prompt)))
        }
        body.push(h('div', { className: 'dsh-rb-warning', key: 'warning', id: 'dsh-rb-warning' },
          t('dialog.warning')))
        const files = Array.isArray(plan.files) ? plan.files : []
        const total = plan.total ?? files.length
        const remaining = Math.max(0, total - files.length)
        body.push(h('div', { key: 'files' },
          h('div', { className: 'dsh-rb-files-head' },
            h('span', null, t('dialog.files', { count: total })),
            h('span', { className: 'dsh-rb-files-count' },
              t('dialog.fileSummary', {
                restore: plan.restoreCount ?? files.filter(file => file.change !== 'delete').length,
                delete: plan.deleteCount ?? files.filter(file => file.change === 'delete').length,
              }))),
          files.length === 0
            ? h('div', { className: 'dsh-rb-files' },
              h('div', { className: 'dsh-rb-empty' }, t('dialog.filesEmpty')))
            : h('div', { className: 'dsh-rb-files', tabIndex: 0 },
              files.map((file, index) => h('div', { className: 'dsh-rb-file', key: `${file.display}:${index}` },
                h('span', { className: 'dsh-rb-path', title: file.display }, file.display),
                h('span', { className: 'dsh-rb-change', 'data-change': file.change },
                  t(CHANGE_KEYS[file.change] ?? 'change.restore'))))),
          plan.truncated && remaining > 0
            ? h('div', { className: 'dsh-rb-more' }, t('dialog.more', { count: remaining }))
            : null))
        const warnings = warningTexts(t, plan)
        if (warnings.length > 0) {
          body.push(h('div', { className: 'dsh-rb-warnings', key: 'warnings' },
            warnings.map((text, index) => h('div', { className: 'dsh-rb-warning-item', key: index },
              h('span', { className: 'dsh-rb-dot', 'aria-hidden': true }),
              h('span', null, text)))))
        }
        body.push(h('div', { className: 'dsh-rb-archive', key: 'keep' }, t('dialog.keep')))
      }

      const footer = []
      if (phase === 'confirm') {
        footer.push(h('button', {
          type: 'button', className: 'dsh-rb-button', key: 'cancel', ref: cancelRef, onClick: cancel,
        }, t('dialog.cancel')))
        footer.push(h('button', {
          type: 'button', className: 'dsh-rb-button', 'data-primary': true, key: 'confirm', onClick: confirm,
        }, t('dialog.confirm')))
      } else if (phase === 'error') {
        if (state.retryable !== false) {
          footer.push(h('button', {
            type: 'button', className: 'dsh-rb-button', 'data-primary': true, key: 'retry', ref: retryRef, onClick: retry,
          }, t('dialog.retry')))
          footer.push(h('button', {
            type: 'button', className: 'dsh-rb-button', key: 'close', ref: cancelRef, onClick: cancel,
          }, t('dialog.close')))
        } else {
          footer.push(h('button', {
            type: 'button', className: 'dsh-rb-button', 'data-primary': true, key: 'close', ref: cancelRef, onClick: cancel,
          }, t('dialog.close')))
        }
      } else if (!applying) {
        footer.push(h('button', {
          type: 'button', className: 'dsh-rb-button', key: 'cancel', ref: cancelRef, onClick: cancel,
        }, t('dialog.cancel')))
      }

      const describedBy = phase === 'confirm' ? 'dsh-rb-warning' : phase === 'error' ? 'dsh-rb-error' : undefined
      return h(React.Fragment, null, style, tipElement,
        h('div', {
          key: 'backdrop',
          className: 'dsh-rb-backdrop',
          onMouseDown: (event) => {
            if (event.target === event.currentTarget && !applying) cancel()
          },
        },
        h('div', {
          ref: dialogRef,
          className: 'dsh-rb-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': 'dsh-rb-title',
          'aria-describedby': describedBy,
          tabIndex: -1,
        },
        header,
        h('div', { className: 'dsh-rb-body' }, body),
        footer.length === 0 ? null : h('div', { className: 'dsh-rb-footer' }, footer))))
    }

    return {
      inject: ['slots', 'locale', 'uiWorkspace'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'rollback: dictionaries')
        const controller = new Controller(async (sessionId) => {
      await ctx.uiWorkspace.archiveSession(sessionId, { stopActivity: true })
    })
        ctx.effect(() => () => controller.dispose(), 'rollback: controller')
        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions',
          id: 'dsh-rollback',
          order: 5,
          locale: NS,
          inject: (sessionId) => ({
            open: (messageId) => controller.open(sessionId, messageId),
            showTip,
            hideTip,
          }),
        }, RollbackAction))
        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: 'dsh-rollback-marker',
          order: 5,
          locale: NS,
          inject: (sessionId) => {
            void controller.loadMarker(sessionId)
            return {
              hooks: { marker: markerState(sessionId) },
              toggle: () => controller.toggleMarker(sessionId),
            }
          },
        }, RollbackMarkerBanner))
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'dsh-rollback-dialog',
          order: 100,
          locale: NS,
          inject: () => ({
            hooks: { rollback: controller.state, tip: tipStore },
            confirm: () => controller.confirm(),
            cancel: () => controller.cancel(),
            retry: () => controller.retry(),
          }),
        }, RollbackDialog))
      },
    }
  },
})
