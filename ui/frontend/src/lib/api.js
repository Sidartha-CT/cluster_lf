// Thin client for the cluster_lf UI backend (ui/backend/server.py).

async function request(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  })
  let body = null
  try {
    body = await res.json()
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) throw new Error(body?.error || `${res.status} ${res.statusText}`)
  return body
}

const post = (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) })

export const scanNetwork = ({ refresh = false } = {}) => request(`/api/scan?refresh=${refresh ? 1 : 0}`)

export const getSettings = () => request('/api/settings')
export const saveSettings = (settings) => post('/api/settings', settings)

export const listDuts = () => request('/api/duts')
export const saveDut = (dut) => post('/api/duts', dut)
export const deleteDut = (name) => request(`/api/duts/${encodeURIComponent(name)}`, { method: 'DELETE' })

// Move Aux mgt to another network: runs on each LANforge's lf-auxmgt agent
export const startSwitch = (dut, targets) => post('/api/switch', { dut, targets })
export const getJob = (ip) => request(`/api/job?ip=${encodeURIComponent(ip)}`)

// Tasks the UI server runs over SSH
export const startCluster = (body) => post('/api/cluster', body)
export const startMode = (body) => post('/api/mode', body)
export const startInstall = (body) => post('/api/install', body)
export const agentControl = (body) => post('/api/agent', body)
export const setAgentNetwork = (body) => post('/api/agent-network', body)
export const getTask = (id) => request(`/api/tasks?id=${encodeURIComponent(id)}`)
export const listTasks = () => request('/api/tasks')
