// The SSH login the UI server uses on the LANforges, kept in this browser (root / lanforge by default).
const KEY = 'clusterlf.ssh'
export const DEFAULT_LOGIN = { user: 'root', password: 'lanforge' }

export function getLogin() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (v?.user) return { user: v.user, password: v.password ?? '' }
  } catch { /* ignore */ }
  return DEFAULT_LOGIN
}

export function setLogin(login) {
  localStorage.setItem(KEY, JSON.stringify({ user: login.user.trim() || 'root', password: login.password }))
}
