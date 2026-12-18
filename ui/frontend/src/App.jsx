import { useCallback, useEffect, useMemo, useState } from 'react'
import Alert from '@mui/material/Alert'
import AppBar from '@mui/material/AppBar'
import Badge from '@mui/material/Badge'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import Divider from '@mui/material/Divider'
import FormControlLabel from '@mui/material/FormControlLabel'
import InputAdornment from '@mui/material/InputAdornment'
import ListItemText from '@mui/material/ListItemText'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Paper from '@mui/material/Paper'
import Snackbar from '@mui/material/Snackbar'
import Switch from '@mui/material/Switch'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Toolbar from '@mui/material/Toolbar'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'

import {
  agentControl, getJob, getSettings, getTask, listDuts, listTasks, scanNetwork, startCluster, startInstall, startMode, startSwitch,
} from './lib/api.js'
import { getLogin } from './lib/login.js'
import { canMove, cardState, clusterLine, jobFor, nameOf, realmColor, taskFor } from './lib/status.js'
import { FAINT, INK, LINE, MUTED, PAGE_BG } from './lib/ui.js'
import ActivityDrawer from './components/ActivityDrawer.jsx'
import BootNetworkDialog from './components/BootNetworkDialog.jsx'
import ClusterDialog from './components/ClusterDialog.jsx'
import ConfirmDialog from './components/ConfirmDialog.jsx'
import DutDialog from './components/DutDialog.jsx'
import InstallDialog from './components/InstallDialog.jsx'
import JobLogDialog from './components/JobLogDialog.jsx'
import LanforgeCard from './components/LanforgeCard.jsx'
import ModeDialog from './components/ModeDialog.jsx'
import SettingsDialog from './components/SettingsDialog.jsx'
import SwitchDialog from './components/SwitchDialog.jsx'

/** The LANforge Manager WebUI's app bar colour, so the two read as one product. */
const APPBAR_BG = '#303C54'
const STORE_DUT = 'clusterlf.dut'
const STORE_SCOPE = 'clusterlf.scope'
const REFRESH_MS = 30000
const barButton = { color: 'white', borderColor: 'rgba(255,255,255,0.4)', '&:hover': { borderColor: 'white', bgcolor: 'rgba(255,255,255,0.06)' } }

const SHOW = [
  ['all', 'All'],
  ['unjoined', 'Not clustered'],
  ['agent', 'With agent'],
  ['problems', 'Problems'],
]

const AGENT_ACTIONS = {
  start: { title: 'Start agent', label: 'Start', text: 'Starts lf-auxmgt and turns it on at boot. Its first pass takes 1-3 minutes.' },
  restart: { title: 'Restart agent', label: 'Restart', text: 'Runs its boot pass again. A working Aux mgt station is kept.' },
  stop: { title: 'Stop agent', label: 'Stop', danger: true,
    text: 'Stops lf-auxmgt and keeps it off after reboots until you start it. The LANforge GUI it started stops too; stations stay.' },
  uninstall: { title: 'Uninstall agent', label: 'Uninstall', danger: true,
    text: 'Removes the agent service and its files. Its stations and /etc/lf-auxmgt.conf stay; Install puts it back.' },
}

/** Clusters (a manager with its resources) first, then everything not in one. */
function groupBoxes(list, byIp) {
  const groups = new Map()
  const loose = []
  const add = (mgr) => {
    if (!groups.has(mgr.key)) groups.set(mgr.key, { key: mgr.key, mgr, items: [] })
    return groups.get(mgr.key)
  }
  const mgrOf = (b) => (b.kind === 'resource' && (b.joined || b.phantom) ? byIp[b.manager_ip] : null)
  const hasJoiners = new Set(list.map(mgrOf).filter(Boolean).map((m) => m.key))
  for (const b of list) {
    if (b.kind === 'manager' && (b.members?.length || hasJoiners.has(b.key))) add(b).items.push(b)
    else if (mgrOf(b)) add(mgrOf(b)).items.push(b)
    else loose.push(b)
  }
  const order = (a, b) => (a.kind === 'manager' ? -1 : 0) - (b.kind === 'manager' ? -1 : 0) || (a.resource ?? 999) - (b.resource ?? 999)
  const sorted = [...groups.values()]
    .map((g) => ({ ...g, items: g.items.sort(order) }))
    .sort((a, b) => (a.mgr.realm ?? 999) - (b.mgr.realm ?? 999) || nameOf(a.mgr).localeCompare(nameOf(b.mgr)))
  return { groups: sorted, loose: loose.sort((a, b) => nameOf(a).localeCompare(nameOf(b))) }
}

const groupSize = (g) => Math.max(g.mgr.members?.length || 0, g.items.filter((x) => x.key !== g.mgr.key).length)

function SectionHeader({ color, title, sub, action }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mb: 1.25, px: 0.5 }}>
      <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: color, flexShrink: 0 }} />
      <Typography sx={{ fontSize: 15, fontWeight: 700, color: INK }}>{title}</Typography>
      {sub && <Typography sx={{ fontSize: 13, color: MUTED }} noWrap>{sub}</Typography>}
      <Box sx={{ flex: 1 }} />
      {action}
    </Box>
  )
}

export default function App() {
  const [scan, setScan] = useState(null)
  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState(null)
  const [settings, setSettings] = useState(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [show, setShow] = useState('all')
  const [scope, setScope] = useState(() => new URLSearchParams(window.location.search).get('view') || localStorage.getItem(STORE_SCOPE) || 'mine')
  const [showOffline, setShowOffline] = useState(false)

  const [duts, setDuts] = useState([])
  const [dutName, setDutName] = useState(() => localStorage.getItem(STORE_DUT) || '')
  const [dutOpen, setDutOpen] = useState(false)

  const [selected, setSelected] = useState(() => new Set())
  const [jobs, setJobs] = useState({})        // box key -> agent job (network move) started here
  const [tasks, setTasks] = useState([])      // server tasks: cluster / type / install / agent
  const [dialog, setDialog] = useState(null)  // cluster | mode | install | switch | agent:<action>
  const [targets, setTargets] = useState([])  // the LANforges the open dialog acts on
  const [busy, setBusy] = useState(false)
  const [dialogError, setDialogError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [logRef, setLogRef] = useState(null)  // { type: 'task', id, key } | { type: 'job', key }
  const [networkKey, setNetworkKey] = useState(null)
  const [menu, setMenu] = useState(null)      // { anchor, box }
  const [moreAnchor, setMoreAnchor] = useState(null)
  const [activityOpen, setActivityOpen] = useState(false)

  // ------------------------------------------------------------ data
  const runScan = useCallback(async ({ refresh = false } = {}) => {
    setScanning(true)
    try {
      setScan(await scanNetwork({ refresh }))
      setScanError(null)
    } catch (err) {
      setScanError(err.message)
    } finally {
      setScanning(false)
    }
  }, [])
  const loadDuts = useCallback(async (select) => {
    setDuts(await listDuts())
    if (select !== undefined) setDutName(select || '')
  }, [])

  useEffect(() => {
    getSettings().then(setSettings).catch(() => {})
    runScan()
    loadDuts().catch(() => {})
    listTasks().then(setTasks).catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { localStorage.setItem(STORE_DUT, dutName) }, [dutName])
  useEffect(() => { localStorage.setItem(STORE_SCOPE, scope) }, [scope])
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') runScan() }, REFRESH_MS)
    return () => clearInterval(timer)
  }, [runScan])

  // ------------------------------------------------------------ derived
  const all = useMemo(() => scan?.lanforges || [], [scan])
  const byKey = useMemo(() => Object.fromEntries(all.map((b) => [b.key, b])), [all])
  const byIp = useMemo(() => {
    const out = {}
    all.filter((b) => b.kind === 'manager').forEach((b) => { (b.ips || [b.ip]).forEach((ip) => { out[ip] = b }) })
    return out
  }, [all])
  const managers = useMemo(() => all.filter((b) => b.kind === 'manager'), [all])
  const stateOf = useCallback((b) => cardState(b, taskFor(b, tasks), jobFor(b, jobs)), [tasks, jobs])

  const mineOnly = scope === 'mine'
  const q = query.trim().toLowerCase()
  const textHit = (b) => !q || [b.hostname, b.ip, ...(b.ips || []), `realm ${b.realm}`, b.agent?.mgmt_station?.ssid, b.mode]
    .some((v) => String(v ?? '').toLowerCase().includes(q))
  const showHit = {
    all: () => true,
    unjoined: (b) => (b.kind === 'resource' && !b.joined) || (b.kind === 'manager' && !b.members?.length),
    agent: (b) => !!b.agent,
    problems: (b) => ['error', 'warning'].includes(stateOf(b).color) || (b.agent && !b.agent.mgmt_station?.ip),
  }
  const inScope = all.filter((b) => (!mineOnly || b.allowed) && (showOffline || !b.phantom))
  const shown = inScope.filter((b) => textHit(b) && showHit[show](b))
  const { groups, loose } = groupBoxes(shown, byIp)
  const offline = all.filter((b) => b.phantom && (!mineOnly || b.allowed)).length

  const sel = [...selected].map((k) => byKey[k]).filter(Boolean)
  const moveRows = sel.filter(canMove)
  const installRows = sel.filter((b) => !b.agent)
  const runningCount = tasks.reduce((n, t) => n + t.targets.filter((x) => x.state === 'queued' || x.state === 'running').length, 0)
    + Object.values(jobs).filter((j) => j.state === 'running').length

  useEffect(() => {
    setSelected((prev) => {
      const keep = [...prev].filter((k) => byKey[k] && stateOf(byKey[k]).selectable)
      return keep.length === prev.size ? prev : new Set(keep)
    })
  }, [byKey, stateOf])

  const toggle = (b) => setSelected((prev) => {
    const next = new Set(prev)
    if (next.has(b.key)) next.delete(b.key)
    else next.add(b.key)
    return next
  })
  const selectMany = (boxes) => {
    const can = boxes.filter((b) => stateOf(b).selectable)
    const allIn = can.length > 0 && can.every((b) => selected.has(b.key))
    setSelected((prev) => {
      const next = new Set(prev)
      can.forEach((b) => (allIn ? next.delete(b.key) : next.add(b.key)))
      return next
    })
  }
  const selectLabel = (boxes) => {
    const can = boxes.filter((b) => stateOf(b).selectable)
    if (!can.length) return null
    return can.every((b) => selected.has(b.key)) ? 'Unselect' : 'Select all'
  }

  // ------------------------------------------------------------ dialogs and server tasks
  const openDialog = (name, boxes) => {
    setDialogError(null)
    setTargets(boxes)
    setDialog(name)
    setMenu(null)
    setMoreAnchor(null)
  }
  const runTask = async (start, body) => {
    setBusy(true)
    setDialogError(null)
    try {
      const task = await start({ ...body, ...getLogin() })
      setTasks((prev) => [task, ...prev.filter((t) => t.id !== task.id)])
      setSelected(new Set())
      setDialog(null)
      setNotice({ severity: 'info', text: `${task.title}: started. Follow it in Activity.` })
    } catch (err) {
      setDialogError(err.message)
    } finally {
      setBusy(false)
    }
  }
  const activeTasks = tasks.filter((t) => t.targets.some((x) => x.state === 'queued' || x.state === 'running')).map((t) => t.id).join(',')
  useEffect(() => {
    if (!activeTasks) return undefined
    const timer = setInterval(async () => {
      const latest = await Promise.all(activeTasks.split(',').map((id) => getTask(id).catch(() => null)))
      let finished = false
      setTasks((prev) => prev.map((t) => {
        const next = latest.find((l) => l?.id === t.id)
        const doneCount = (x) => x.targets.filter((y) => y.state === 'done' || y.state === 'failed').length
        if (next && doneCount(next) > doneCount(t)) finished = true
        return next || t
      }))
      if (finished) setTimeout(() => runScan({ refresh: true }), 2000)
    }, 2000)
    return () => clearInterval(timer)
  }, [activeTasks, runScan])

  // ------------------------------------------------------------ move to network (agents)
  const confirmSwitch = async (rows) => {
    setBusy(true)
    try {
      const { results } = await startSwitch(dutName, rows.map(({ key, radio }) => ({ key, radio })))
      const started = {}
      const failed = []
      results.forEach((res) => {
        if (res.ok) started[res.key] = { ...res.job, ip: res.ip }
        else failed.push(`${byKey[res.key]?.hostname || res.key}: ${res.error}`)
      })
      setJobs((prev) => ({ ...prev, ...started }))
      setSelected(new Set())
      setDialog(null)
      setNotice(failed.length ? { severity: 'error', text: `Could not start on ${failed.join('; ')}` }
        : { severity: 'info', text: `Moving ${Object.keys(started).length} to ${dutName}. Follow it in Activity.` })
    } catch (err) {
      setNotice({ severity: 'error', text: err.message })
      setDialog(null)
    } finally {
      setBusy(false)
    }
  }
  const runningJobs = Object.entries(jobs).filter(([, j]) => j.state === 'running').map(([k]) => k).join(',')
  useEffect(() => {
    if (!runningJobs) return undefined
    const timer = setInterval(async () => {
      const updates = {}
      await Promise.all(runningJobs.split(',').map(async (key) => {
        const job = jobs[key]
        const ip = byKey[key]?.ip || job.ip
        try {
          const latest = await getJob(ip)
          if (latest?.id === job.id) updates[key] = { ...latest, ip }
        } catch { /* unreachable while it moves; keep polling */ }
      }))
      setJobs((prev) => ({ ...prev, ...updates }))
      if (Object.values(updates).some((j) => j.state !== 'running')) runScan()
    }, 2500)
    return () => clearInterval(timer)
  }, [runningJobs, jobs, byKey, runScan])

  // ------------------------------------------------------------ logs
  const logRefOf = useCallback((b) => {
    const task = taskFor(b, tasks)
    const job = jobFor(b, jobs)
    if (task && (!job || task.created > (job.started || 0))) return { type: 'task', id: task.taskId, key: b.key }
    if (job) return { type: 'job', key: b.key }
    return null
  }, [tasks, jobs])
  const boxName = (key, fallback) => nameOf(byKey[key]) || fallback?.hostname || fallback?.ip || key
  let log = null
  if (logRef?.type === 'task') {
    const task = tasks.find((t) => t.id === logRef.id)
    const t = task?.targets.find((x) => x.key === logRef.key)
    if (t) log = { title: `${boxName(logRef.key, t)}: ${task.title}`, steps: t.log, details: false }
  } else if (logRef?.type === 'job') {
    const job = jobs[logRef.key] || (byKey[logRef.key] && jobFor(byKey[logRef.key], jobs))
    if (job) log = { title: `${boxName(logRef.key)}: network move (${job.state})`, steps: job.steps, details: true }
  }

  // ------------------------------------------------------------ render helpers
  const card = (b, note) => (
    <LanforgeCard key={b.key} box={b} state={stateOf(b)} selected={selected.has(b.key)} note={note}
      onToggle={toggle} hasLog={!!logRefOf(b)} onShowLog={(x) => setLogRef(logRefOf(x))}
      onMenu={(anchor, box) => setMenu({ anchor, box })} />
  )
  const grid = (children) => (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 1.5 }}>{children}</Box>
  )
  const looseNote = (b) => {
    if (b.phantom) return { text: 'Offline' }
    if (b.kind === 'manager') return { text: clusterLine(b, byIp).text }
    const line = clusterLine(b, byIp)
    return { text: line.text, warn: line.color === 'warn' }
  }

  const mb = menu?.box
  const mbAllowed = !!mb?.allowed && stateOf(mb || {}).selectable
  const extraCount = (settings?.managers?.length || 0) + (settings?.subnets?.length || 0)
  const total = inScope.length

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: PAGE_BG, pb: selected.size ? 14 : 5 }}>
      {/* ---------------- top bar */}
      <AppBar position="sticky" sx={{ bgcolor: APPBAR_BG, color: 'white', boxShadow: '0 2px 8px rgba(0,0,0,0.12)' }}>
        <Toolbar variant="dense" sx={{ minHeight: '56px !important', px: 2.5, gap: 1.25 }}>
          <Box component="img" src="/brand/candela-logo.png" alt="Candela Technologies"
            sx={{ height: 48, width: 'auto', objectFit: 'contain', my: '-15px' }} />
          <Typography variant="h6" component="h1" sx={{ fontWeight: 600, color: 'white', mr: 2 }}>LANforge Cluster</Typography>
          <TextField size="small" placeholder="Search name, IP, SSID, realm" value={query} onChange={(e) => setQuery(e.target.value)}
            sx={{ width: { xs: 160, md: 300 }, '& .MuiOutlinedInput-root': { bgcolor: 'rgba(255,255,255,0.12)', color: 'white', height: 34,
              '& fieldset': { borderColor: 'transparent' }, '&:hover fieldset': { borderColor: 'rgba(255,255,255,0.4)' },
              '&.Mui-focused fieldset': { borderColor: 'white' } }, '& input::placeholder': { color: 'rgba(255,255,255,0.75)', opacity: 1 } }}
            InputProps={{ endAdornment: query ? (
              <InputAdornment position="end">
                <Box component="span" onClick={() => setQuery('')} sx={{ cursor: 'pointer', color: 'rgba(255,255,255,0.8)', fontSize: 16 }}>×</Box>
              </InputAdornment>) : null }} />
          <Box sx={{ flex: 1 }} />
          <Tooltip title={scan ? `Last scan ${new Date(scan.scanned_at * 1000).toLocaleTimeString()}; repeats every 30 s` : ''}>
            <span>
              <Button variant="outlined" size="small" onClick={() => runScan({ refresh: true })} disabled={scanning} sx={{ ...barButton, minWidth: 72 }}>
                {scanning ? <CircularProgress size={16} sx={{ color: 'white' }} /> : 'Scan'}
              </Button>
            </span>
          </Tooltip>
          <Button variant="outlined" size="small" onClick={() => setDutOpen(true)} sx={barButton}>Networks</Button>
          <Badge badgeContent={runningCount} color="warning" overlap="rectangular">
            <Button variant="outlined" size="small" onClick={() => setActivityOpen(true)} sx={barButton}>Activity</Button>
          </Badge>
          <Button variant="outlined" size="small" onClick={() => setSettingsOpen(true)} sx={barButton}>
            Settings{extraCount ? ` (${extraCount})` : ''}
          </Button>
        </Toolbar>
      </AppBar>

      <Box sx={{ maxWidth: 1600, mx: 'auto', px: { xs: 1.5, md: 3 }, pt: 2 }}>
        {/* ---------------- view controls */}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2, flexWrap: 'wrap' }}>
          {(
            <ToggleButtonGroup size="small" exclusive color="primary" value={scope} onChange={(_, v) => v && setScope(v)}
              sx={{ bgcolor: 'white' }}>
              <ToggleButton value="mine" sx={{ px: 1.75 }}>Allowed ({all.filter((b) => b.allowed && (showOffline || !b.phantom)).length})</ToggleButton>
              <ToggleButton value="all" sx={{ px: 1.75 }}>All ({all.filter((b) => showOffline || !b.phantom).length})</ToggleButton>
            </ToggleButtonGroup>
          )}
          <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
            {SHOW.map(([value, label]) => {
              const n = inScope.filter((b) => textHit(b) && showHit[value](b)).length
              const on = show === value
              return (
                <Button key={value} size="small" onClick={() => setShow(value)} variant={on ? 'contained' : 'outlined'} disableElevation
                  sx={{ borderRadius: 5, px: 1.5, py: 0.25, fontWeight: 600, bgcolor: on ? undefined : 'white',
                    borderColor: on ? undefined : LINE, color: on ? undefined : INK }}>
                  {label}{value !== 'all' ? ` ${n}` : ''}
                </Button>
              )
            })}
          </Box>
          {offline > 0 && (
            <FormControlLabel sx={{ ml: 0.5 }} control={<Switch size="small" checked={showOffline} onChange={(e) => setShowOffline(e.target.checked)} />}
              label={<Typography sx={{ fontSize: 13, color: MUTED }}>Offline ({offline})</Typography>} />
          )}
          <Box sx={{ flex: 1 }} />
          {scan && (
            <Typography sx={{ fontSize: 13, color: MUTED }}>
              {total} LANforge{total === 1 ? '' : 's'} · {groups.length} cluster{groups.length === 1 ? '' : 's'}
            </Typography>
          )}
        </Box>

        {scanError && <Alert severity="error" sx={{ mb: 2 }}>{scanError}</Alert>}
        {!scan && scanning && (
          <Box sx={{ textAlign: 'center', py: 10 }}>
            <CircularProgress />
            <Typography sx={{ mt: 2, color: MUTED }}>Looking for LANforge systems…</Typography>
          </Box>
        )}

        {/* ---------------- clusters */}
        {scan && groups.map((g) => (
          <Box key={g.key} sx={{ mb: 3 }}>
            <SectionHeader color={realmColor(g.mgr.realm)}
              title={`Realm ${g.mgr.realm} · ${nameOf(g.mgr)}`}
              sub={`${g.mgr.ip} · ${groupSize(g)} LANforge${groupSize(g) === 1 ? '' : 's'}${g.mgr.others ? ` + ${g.mgr.others} other` : ''}`}
              action={selectLabel(g.items) && <Button size="small" onClick={() => selectMany(g.items)}>{selectLabel(g.items)}</Button>} />
            {grid(g.items.map((b) => card(b)))}
          </Box>
        ))}

        {/* ---------------- not clustered */}
        {scan && loose.length > 0 && (
          <Box sx={{ mb: 3 }}>
            <SectionHeader color={FAINT} title="Not clustered" sub="Stand-alone, or no manager found. Select and Cluster them."
              action={selectLabel(loose) && <Button size="small" onClick={() => selectMany(loose)}>{selectLabel(loose)}</Button>} />
            {grid(loose.map((b) => card(b, looseNote(b))))}
          </Box>
        )}

        {scan && !groups.length && !loose.length && (
          <Paper elevation={0} sx={{ border: 1, borderColor: LINE, borderRadius: 3, p: 5, textAlign: 'center', mb: 3 }}>
            <Typography sx={{ color: INK, fontWeight: 600, mb: 0.5 }}>
              {!all.length ? 'No LANforge found.' : mineOnly && !all.some((b) => b.allowed) ? 'No LANforges allowed yet.' : 'Nothing matches.'}
            </Typography>
            <Typography sx={{ color: MUTED, fontSize: 13 }}>
              {all.length
                ? (mineOnly ? 'Pick the LANforges you may change in Settings → Allowed LANforges, or look at All.' : 'Clear the search or pick All.')
                : 'LANforges behind a router need their subnet or manager in Settings.'}
            </Typography>
          </Paper>
        )}

        {scan && (
          <Typography sx={{ fontSize: 12.5, color: FAINT, px: 0.5 }}>
            Scanning {scan.networks?.length ? scan.networks.slice(0, 3).join(', ') : 'this server\'s networks'}
            {scan.networks?.length > 3 ? ` +${scan.networks.length - 3} more` : ''}{scan.subnets?.length ? `, ${scan.subnets.join(', ')}` : ''}.{' '}
            <Box component="span" onClick={() => setSettingsOpen(true)} sx={{ color: 'primary.main', cursor: 'pointer' }}>Add subnets or managers</Box>
          </Typography>
        )}
      </Box>

      {/* ---------------- selection bar */}
      {selected.size > 0 && (
        <Paper elevation={10} sx={{
          position: 'fixed', bottom: 20, left: 0, right: 0, mx: 'auto', width: 'fit-content', zIndex: 10,
          px: 2, py: 1.25, borderRadius: 4, display: 'flex', alignItems: 'center', gap: 1,
          border: 1, borderColor: '#D5DCE6', maxWidth: 'calc(100vw - 32px)', flexWrap: 'wrap',
          '& .MuiButton-root': { whiteSpace: 'nowrap' },
        }}
        >
          <Typography sx={{ fontWeight: 700, color: INK, mx: 1 }}>{selected.size} selected</Typography>
          <Button variant="contained" onClick={() => openDialog('cluster', sel)}>Cluster</Button>
          <Tooltip title={moveRows.length ? '' : 'Needs a running lf-auxmgt agent'}>
            <span><Button variant="outlined" disabled={!moveRows.length} onClick={() => openDialog('switch', moveRows)}>Move to network</Button></span>
          </Tooltip>
          <Button variant="outlined" onClick={(e) => setMoreAnchor(e.currentTarget)}>More ▾</Button>
          <Button color="inherit" onClick={() => setSelected(new Set())} sx={{ color: MUTED }}>Clear</Button>
        </Paper>
      )}

      {/* bulk "More" menu */}
      <Menu anchorEl={moreAnchor} open={!!moreAnchor} onClose={() => setMoreAnchor(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'left' }} transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}>
        <MenuItem onClick={() => openDialog('mode', sel)}>Set type…</MenuItem>
        <Divider />
        <MenuItem disabled={!installRows.length} onClick={() => openDialog('install', installRows)}>
          <ListItemText primary="Install agent…" secondary={installRows.length ? `${installRows.length} without one` : 'All have one'} />
        </MenuItem>
        {['start', 'restart', 'stop', 'uninstall'].map((a) => (
          <MenuItem key={a} onClick={() => openDialog(`agent:${a}`, sel)} sx={AGENT_ACTIONS[a].danger ? { color: 'error.main' } : {}}>
            {AGENT_ACTIONS[a].title}
          </MenuItem>
        ))}
      </Menu>

      {/* per-card menu */}
      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)}>
        {mb && [
          <Box key="h" sx={{ px: 2, pt: 0.5, pb: 1 }}>
            <Typography sx={{ fontSize: 13, fontWeight: 700, color: INK }}>{nameOf(mb)}</Typography>
            {!mbAllowed && <Typography sx={{ fontSize: 12, color: MUTED }}>{mb.allowed ? stateOf(mb).label : 'View only (not in the allowed list)'}</Typography>}
          </Box>,
          ...(!mb.allowed ? [] : [
          <MenuItem key="move" disabled={!mbAllowed || !canMove(mb)} onClick={() => openDialog('switch', [mb])}>Move to network…</MenuItem>,
          <MenuItem key="boot" disabled={!mbAllowed || !mb.agent} onClick={() => { setNetworkKey(mb.key); setMenu(null) }}>Boot network…</MenuItem>,
          <MenuItem key="cluster" disabled={!mbAllowed} onClick={() => openDialog('cluster', [mb])}>Cluster…</MenuItem>,
          <MenuItem key="mode" disabled={!mbAllowed} onClick={() => openDialog('mode', [mb])}>Set type…</MenuItem>,
          <Divider key="d1" />,
          ...(mb.agent
            ? ['restart', 'stop', 'uninstall'].map((a) => (
              <MenuItem key={a} disabled={!mbAllowed} onClick={() => openDialog(`agent:${a}`, [mb])}
                sx={AGENT_ACTIONS[a].danger ? { color: 'error.main' } : {}}>{AGENT_ACTIONS[a].title}</MenuItem>))
            : [
              <MenuItem key="install" disabled={!mbAllowed} onClick={() => openDialog('install', [mb])}>Install agent…</MenuItem>,
              <MenuItem key="start" disabled={!mbAllowed} onClick={() => openDialog('agent:start', [mb])}>Start agent</MenuItem>,
            ]),
          <Divider key="d2" />,
          <MenuItem key="log" disabled={!logRefOf(mb)} onClick={() => { setLogRef(logRefOf(mb)); setMenu(null) }}>Show last log</MenuItem>,
          ]),
          <MenuItem key="web" component="a" href={`http://${mb.ip}:8080/`} target="_blank" rel="noreferrer" onClick={() => setMenu(null)}>
            Open its web API ↗
          </MenuItem>,
        ]}
      </Menu>

      {/* ---------------- dialogs */}
      <ClusterDialog open={dialog === 'cluster'} boxes={targets} managers={managers} busy={busy} error={dialogError}
        onCancel={() => setDialog(null)} onConfirm={(body) => runTask(startCluster, body)} />
      <ModeDialog open={dialog === 'mode'} boxes={targets} busy={busy} error={dialogError}
        onCancel={() => setDialog(null)} onConfirm={(body) => runTask(startMode, body)} />
      <InstallDialog open={dialog === 'install'} boxes={targets} duts={duts} capability={settings?.install} busy={busy}
        error={dialogError} onCancel={() => setDialog(null)} onConfirm={(body) => runTask(startInstall, body)} />
      <SwitchDialog open={dialog === 'switch'} duts={duts} dutName={dutName} onDut={setDutName} onManageNetworks={() => setDutOpen(true)}
        resources={targets} busy={busy} onCancel={() => setDialog(null)} onConfirm={confirmSwitch} />
      {Object.entries(AGENT_ACTIONS).map(([a, meta]) => (
        <ConfirmDialog key={a} open={dialog === `agent:${a}`} title={meta.title} text={meta.text} boxes={targets}
          confirmLabel={`${meta.label}${targets.length > 1 ? ` on ${targets.length}` : ''}`} danger={meta.danger} busy={busy}
          error={dialogError || (settings?.install && !settings.install.available ? settings.install.reason : null)}
          onCancel={() => setDialog(null)} onConfirm={() => runTask(agentControl, { targets: targets.map((b) => b.key), action: a })} />
      ))}
      <BootNetworkDialog box={networkKey ? byKey[networkKey] : null} duts={duts} onClose={() => setNetworkKey(null)}
        onSaved={() => { setNetworkKey(null); setNotice({ severity: 'success', text: 'Boot network saved.' }); runScan({ refresh: true }) }} />
      <DutDialog open={dutOpen} duts={duts} onClose={() => setDutOpen(false)}
        onChanged={(name) => loadDuts(name === null ? '' : name)} />
      <SettingsDialog open={settingsOpen} settings={settings} lanforges={all} onClose={() => setSettingsOpen(false)}
        onSaved={(s) => { setSettings(s); setSettingsOpen(false); runScan({ refresh: true }) }} />
      <ActivityDrawer open={activityOpen} onClose={() => setActivityOpen(false)} tasks={tasks} jobs={jobs} nameOf={boxName}
        onLog={setLogRef}
        onClearDone={() => {
          setTasks((prev) => prev.filter((t) => t.targets.some((x) => x.state === 'queued' || x.state === 'running')))
          setJobs((prev) => Object.fromEntries(Object.entries(prev).filter(([, j]) => j.state === 'running')))
        }} />
      {log && <JobLogDialog title={log.title} steps={log.steps} showDetailsToggle={log.details} onClose={() => setLogRef(null)} />}

      <Snackbar open={!!notice} autoHideDuration={notice?.severity === 'error' ? null : 5000} onClose={() => setNotice(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}>
        {notice ? <Alert severity={notice.severity} variant="filled" onClose={() => setNotice(null)} sx={{ maxWidth: 640 }}>{notice.text}</Alert> : <span />}
      </Snackbar>
    </Box>
  )
}
