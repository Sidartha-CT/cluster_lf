// What a resource LANforge row shows in its State column, and whether it can be selected.

export const shortVersion = (v) => (v || '').trim().split(/\s+/)[0]

const PHASES = {
  creating: 'Creating station',
  moving: 'Moving Aux mgt',
  confirming: 'Waiting for manager',
  'rolling back': 'Rolling back',
}

const RECENT_SECONDS = 15 * 60

/** The job to show for a resource: one started from this page, else the agent's recent one. */
export function jobFor(resource, jobs) {
  const tracked = jobs[resource.key]
  if (tracked) return tracked
  const job = resource.agent?.job
  if (!job) return null
  const recent = job.state === 'running' || (job.finished && Date.now() / 1000 - job.finished < RECENT_SECONDS)
  return recent && (job.kind === 'switch' || job.state !== 'done') ? job : null
}

/** { label, color, busy, selectable } */
export function resourceState(resource, job) {
  if (resource.phantom) return { label: 'Offline', color: 'default' }
  const agent = resource.agent
  if (!agent) return { label: 'No lf-auxmgt', color: 'default' }
  if (job?.state === 'running') {
    return { label: job.kind === 'boot' ? 'Starting' : PHASES[job.phase] || 'Switching', color: 'info', busy: true }
  }
  if (job?.state === 'failed') return { label: job.kind === 'boot' ? 'Boot failed' : 'Switch failed', color: 'error', selectable: agent.boot?.state === 'ready' }
  if (agent.boot?.state === 'failed') return { label: 'Boot failed', color: 'error' }
  if (agent.boot?.state !== 'ready') return { label: 'Starting', color: 'info', busy: true }
  if (job?.state === 'done' && job.kind === 'switch') return { label: 'Moved', color: 'success', selectable: true }
  return { label: 'Ready', color: 'success', selectable: true }
}
