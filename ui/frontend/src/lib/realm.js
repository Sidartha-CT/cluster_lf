// Realm / resource-ID helpers shared by the Install and Join realm dialogs.

export const MAX_ID = 511

export const idOf = (eid) => Number(String(eid).split('.')[1])

/** Setup mode: the agent reads config.values; without an agent it is inferred from the scan. */
export function modeOf(r) {
  const mode = r.agent?.lfconfig?.mode
  if (mode) return { mode, inferred: false }
  return { mode: r.standalone ? 'both' : 'resource', inferred: true }
}

/** Not in 'resource' mode: joining a realm turns it into a resource. */
export const needsMakeResource = (r) => modeOf(r).mode !== 'resource'

/** Managers a LANforge can join: answering, with a realm that clusters (not 255). */
export const joinableManagers = (managers) =>
  managers.filter((m) => m.reachable && m.realm != null && m.realm !== 255)

/** A resource ID per LANforge: keep the current one when it is free in the target realm, else the lowest free one. */
export function suggestIds(resources, target) {
  const used = new Set(target?.used_ids || [])
  const taken = new Set()
  const out = {}
  for (const r of resources) {
    const current = idOf(r.eid)
    const alreadyThere = target && r.managerIp === target.ip && !r.standalone
    let id = current
    if (!alreadyThere && (used.has(id) || taken.has(id))) {
      id = 2
      while (id <= MAX_ID && (used.has(id) || taken.has(id))) id += 1
    }
    taken.add(id)
    out[r.key] = id <= MAX_ID ? String(id) : ''
  }
  return out
}

/** What is wrong with the resource ID typed for r in the target realm, or ''. */
export function idProblem(r, value, target, ids) {
  if (!target) return ''
  if (r.ip === target.ip) return 'This is the chosen manager'
  const id = Number(value)
  if (!/^\d+$/.test(String(value)) || id < 1 || id > MAX_ID) return `1 to ${MAX_ID}`
  const itsOwn = r.managerIp === target.ip && !r.standalone && idOf(r.eid) === id
  if (!itsOwn && (target.used_ids || []).includes(id)) return `Taken in realm ${target.realm}`
  if (Object.entries(ids).some(([k, v]) => k !== r.key && Number(v) === id)) return 'Used twice'
  return ''
}

/** Joining target with the same realm and ID it already has. */
export const unchangedIn = (r, target, value) =>
  !!target && r.managerIp === target.ip && !r.standalone && idOf(r.eid) === Number(value)
