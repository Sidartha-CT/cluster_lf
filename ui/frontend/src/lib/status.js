// What a LANforge card shows: its type, its cluster, and what is happening to it.

export const shortVersion = (v) => (v || '').trim().split(/\s+/)[0]

export const TYPE_LABEL = { both: 'Both', manager: 'Manager', resource: 'Resource' }
export const TYPE_HELP = {
  both: 'Both: runs its own manager and is resource 1 of it',
  manager: 'Manager only: manages the realm, no ports of its own',
  resource: 'Resource: joins the manager of its realm',
}
export const typeLabel = (box) => TYPE_LABEL[box.mode] || (box.kind === 'manager' ? 'Manager' : 'Resource')

const RECENT_SECONDS = 15 * 60
const TASK_RUNNING = { cluster: 'Clustering', mode: 'Changing type', install: 'Installing lf-auxmgt',
  'agent-start': 'Starting lf-auxmgt', 'agent-stop': 'Stopping lf-auxmgt', 'agent-restart': 'Restarting lf-auxmgt',
  'agent-uninstall': 'Uninstalling lf-auxmgt' }
const TASK_DONE = { cluster: 'Clustered', mode: 'Type changed', install: 'lf-auxmgt installed',
  'agent-start': 'lf-auxmgt started', 'agent-stop': 'lf-auxmgt stopped', 'agent-restart': 'lf-auxmgt restarted',
  'agent-uninstall': 'lf-auxmgt uninstalled' }
const TASK_FAILED = { cluster: 'Cluster failed', mode: 'Type change failed', install: 'Install failed',
  'agent-start': 'Start failed', 'agent-stop': 'Stop failed', 'agent-restart': 'Restart failed',
  'agent-uninstall': 'Uninstall failed' }

/** Distinct colours for realms, so LANforges of one cluster read as a group. */
const REALM_COLORS = ['#1565C0', '#2E7D32', '#6A1B9A', '#C62828', '#EF6C00', '#00838F', '#AD1457', '#4E342E',
  '#283593', '#558B2F', '#00695C', '#8E24AA']
export const realmColor = (realm) => (realm == null ? '#9CA3AF' : realm === 255 ? '#78909C' : REALM_COLORS[realm % REALM_COLORS.length])

/** The latest server task (cluster / type / install) entry for this LANforge, or null. */
export function taskFor(box, tasks) {
  let best = null
  for (const task of tasks) {
    const t = task.targets.find((x) => x.key === box.key)
    if (t && (!best || task.created > best.created)) best = { ...t, taskId: task.id, kind: task.kind, title: task.title, created: task.created }
  }
  if (!best) return null
  const active = best.state === 'queued' || best.state === 'running'
  const recent = best.finished && Date.now() / 1000 - best.finished < RECENT_SECONDS
  return active || recent ? best : null
}

/** The agent job (network move) to show: one started from this page, else the agent's recent one. */
export function jobFor(box, jobs) {
  const tracked = jobs[box.key]
  if (tracked) return tracked
  const job = box.agent?.job
  if (!job || job.kind === 'boot') return null
  const recent = job.state === 'running' || (job.finished && Date.now() / 1000 - job.finished < RECENT_SECONDS)
  return recent ? job : null
}

/** Who this LANforge belongs to, in a few words. */
export function clusterLine(box, byIp) {
  if (box.kind === 'manager') {
    if (!box.api) return { text: 'Manager (its API on port 8080 does not answer)', color: 'muted' }
    const n = box.members?.length || 0
    if (!n) return { text: box.realm === 255 ? 'Stand-alone (realm 255 never clusters)' : 'Stand-alone: no resources joined', color: 'muted' }
    return { text: `Manages ${n} LANforge${n === 1 ? '' : 's'}${box.others ? ` + ${box.others} other device${box.others === 1 ? '' : 's'}` : ''}`, color: 'ok' }
  }
  if (box.phantom) return { text: `Offline (was on ${nameOf(byIp[box.manager_ip]) || box.manager_ip || 'its manager'})`, color: 'muted' }
  const mgr = byIp[box.manager_ip]
  if (box.joined) return { text: `Joined to ${nameOf(mgr) || box.manager_ip || `the realm ${box.realm} manager`}`, color: 'ok' }
  if (mgr) return { text: `Not joined (realm ${box.realm} manager: ${nameOf(mgr)})`, color: 'warn' }
  return { text: `Not joined: no manager of realm ${box.realm} found`, color: 'warn' }
}

export const nameOf = (box) => (box ? box.hostname || box.ip : null)

/**
 * { label, color, busy, selectable, note }
 * color: success | info | warning | error | default
 */
export function cardState(box, task, job) {
  if (box.phantom) return { label: 'Offline', color: 'default', selectable: false, note: 'Not connected to its manager' }
  if (task && (task.state === 'queued' || task.state === 'running')) {
    return { label: task.state === 'queued' ? 'Queued' : TASK_RUNNING[task.kind], color: 'info', busy: true,
      selectable: false, note: task.log?.at(-1)?.msg }
  }
  if (job?.state === 'running') {
    return { label: 'Moving network', color: 'info', busy: true, selectable: false, note: job.steps?.at(-1)?.msg }
  }
  const base = { selectable: box.allowed && box.reach !== 'unreachable' }
  if (box.reach === 'unreachable') {
    return { ...base, label: 'Unreachable', color: 'warning', note: `This UI host has no route to ${box.ip}` }
  }
  if (task?.state === 'failed') return { ...base, label: TASK_FAILED[task.kind], color: 'error', note: task.error }
  if (job?.state === 'failed') return { ...base, label: 'Network move failed', color: 'error', note: job.steps?.at(-1)?.msg }
  if (task?.state === 'done') return { ...base, label: TASK_DONE[task.kind], color: 'success', note: task.log?.at(-1)?.msg }
  if (job?.state === 'done') return { ...base, label: 'Network moved', color: 'success' }
  const boot = box.agent?.boot?.state
  if (box.agent && boot && boot !== 'ready') {
    return { ...base, label: boot === 'failed' ? 'Agent: boot failed' : 'Agent starting', color: boot === 'failed' ? 'error' : 'info',
      busy: boot !== 'failed', note: box.agent.boot?.message }
  }
  return { ...base, label: 'Online', color: 'success' }
}

/** Can the agent move this LANforge's Aux mgt station to another network now? */
export const canMove = (box) => !!box.agent && box.agent.boot?.state === 'ready'
