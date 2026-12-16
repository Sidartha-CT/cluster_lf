// Thin client for the lf-auxmgt UI backend (ui/backend/server.py).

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

export const scanNetwork = ({ refresh = false, extra = [] } = {}) =>
  request(`/api/scan?refresh=${refresh ? 1 : 0}&extra=${encodeURIComponent(extra.join(','))}`)

export const discover = (manager, opts) =>
  request(`/api/discover?manager=${encodeURIComponent(manager)}`, opts)

export const listDuts = () => request('/api/duts')

export const saveDut = (dut) => request('/api/duts', { method: 'POST', body: JSON.stringify(dut) })

export const deleteDut = (name) =>
  request(`/api/duts/${encodeURIComponent(name)}`, { method: 'DELETE' })

export const startSwitch = (dut, targets) =>
  request('/api/switch', { method: 'POST', body: JSON.stringify({ dut, targets }) })

export const getJob = (ip) => request(`/api/job?ip=${encodeURIComponent(ip)}`)
