// What a resource LANforge card shows, and what it can be selected for.

export const shortVersion = (v) => (v || '').trim().split(/\s+/)[0]

const PHASES = {
  creating: 'Creating station',
  moving: 'Moving Aux mgt',
  confirming: 'Waiting for manager',
  'rolling back': 'Rolling back',
  reconfiguring: 'Changing realm',
  station: 'Restoring station',
}

const FAILED = { boot: 'Boot failed', realm: 'Realm change failed' }

const RECENT_SECONDS = 15 * 60

/** The agent job to show for a resource: one started from this page, else the agent's recent one. */
export function jobFor(resource, jobs) {
  const tracked = jobs[resource.key]
  if (tracked) return tracked
  const job = resource.agent?.job
  if (!job) return null
  const recent = job.state === 'running' || (job.finished && Date.now() / 1000 - job.finished < RECENT_SECONDS)
  return recent && (job.kind !== 'boot' || job.state !== 'done') ? job : null
}

/** This resource's entry in the most recent install job for it, or null. */
export function installFor(resource, installJobs) {
  let best = null
  for (const job of installJobs) {
    if (job.manager !== resource.managerIp) continue
    const t = job.targets.find((x) => x.eid === resource.eid)
    if (t && (!best || job.created > best.created)) best = { ...t, created: job.created, jobId: job.id }
  }
  return best
}

/**
 * { label, color, busy, action, note }
 *   action: 'move' (has a ready agent), 'install' (no agent yet), or null (not selectable)
 */
export function resourceState(resource, job, install) {
  const state = baseState(resource, job, install)
  if (resource.allowed === false && state.action) {
    return { ...state, action: null, locked: true, note: 'Not in the allow-list (Settings): show only' }
  }
  return state
}

function baseState(resource, job, install) {
  if (resource.phantom) return { label: 'Offline', color: 'default', action: null, note: 'Not connected to its manager' }
  if (install && (install.state === 'queued' || install.state === 'running')) {
    return { label: install.state === 'queued' ? 'Queued' : 'Installing', color: 'info', busy: true, action: null,
      note: install.log?.at(-1)?.msg || 'Installing lf-auxmgt' }
  }
  if (!resource.ip) return { label: 'No IP', color: 'default', action: null, note: 'The manager reports no control IP' }
  if (resource.standalone && resource.joined > 0) {
    return { label: resource.agent ? 'Ready' : 'Its own manager', color: resource.agent ? 'success' : 'default', action: null,
      note: `${resource.joined} device${resource.joined === 1 ? ' is' : 's are'} joined to it: a working manager, show only` }
  }
  if (resource.reach === 'unreachable') {
    return { label: 'Unreachable', color: 'warning', action: null, note: `This UI host has no route to ${resource.ip}` }
  }
  const agent = resource.agent
  if (!agent) {
    if (install?.state === 'failed') return { label: 'Install failed', color: 'error', action: 'install', note: install.error }
    if (install?.state === 'done') return { label: 'Starting', color: 'info', busy: true, action: null, note: 'Installed; the agent is starting' }
    return { label: 'No lf-auxmgt', color: 'default', action: 'install', note: 'Select to install lf-auxmgt' }
  }
  if (job?.state === 'running') {
    const fallback = { boot: 'Starting', realm: 'Changing realm' }[job.kind] || 'Switching'
    return { label: job.kind === 'boot' ? 'Starting' : PHASES[job.phase] || fallback, color: 'info', busy: true, action: null,
      note: job.kind === 'realm' ? `Joining realm ${job.request?.realm ?? ''} as resource ${job.request?.resource ?? ''}` : undefined }
  }
  if (job?.state === 'failed') {
    return { label: FAILED[job.kind] || 'Switch failed', color: 'error',
      action: agent.boot?.state === 'ready' ? 'move' : null }
  }
  if (agent.boot?.state === 'failed') return { label: 'Boot failed', color: 'error', action: null, note: agent.boot?.message }
  if (agent.boot?.state !== 'ready') return { label: 'Starting', color: 'info', busy: true, action: null, note: agent.boot?.message }
  if (job?.state === 'done' && job.kind === 'switch') return { label: 'Moved', color: 'success', action: 'move' }
  if (job?.state === 'done' && job.kind === 'realm') return { label: 'Joined realm', color: 'success', action: 'move' }
  return { label: 'Ready', color: 'success', action: 'move' }
}
