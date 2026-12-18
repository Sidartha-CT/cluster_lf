import { useCallback, useEffect, useMemo, useState } from 'react'
import Alert from '@mui/material/Alert'
import AppBar from '@mui/material/AppBar'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import FormControlLabel from '@mui/material/FormControlLabel'
import MenuItem from '@mui/material/MenuItem'
import Paper from '@mui/material/Paper'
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
import { bandLabel } from './lib/radioChoice.js'
import { canMove, cardState, jobFor, realmColor, taskFor } from './lib/status.js'
import { INK, LINE, MUTED, PAGE_BG } from './lib/ui.js'
import ClusterDialog from './components/ClusterDialog.jsx'
import DutDialog from './components/DutDialog.jsx'
import InstallDialog from './components/InstallDialog.jsx'
import AgentDialog from './components/AgentDialog.jsx'
import BootNetworkDialog from './components/BootNetworkDialog.jsx'
import JobLogDialog from './components/JobLogDialog.jsx'
import LanforgeCard from './components/LanforgeCard.jsx'
import ModeDialog from './components/ModeDialog.jsx'
import SettingsDialog from './components/SettingsDialog.jsx'
import SwitchDialog from './components/SwitchDialog.jsx'

/** The LANforge Manager WebUI's app bar colour, so the two read as one product. */
const APPBAR_BG = '#303C54'
const STORE_DUT = 'clusterlf.dut'
const REFRESH_MS = 30000
const barButton = { color: 'white', borderColor: 'rgba(255,255,255,0.45)', '&:hover': { borderColor: 'white' } }

const FILTERS = [
  ['all', 'All'],
  ['manager', 'Managers'],
  ['resource', 'Resources'],
  ['unjoined', 'Not joined'],
  ['agent', 'With lf-auxmgt'],
]
const filterHit = {
  all: () => true,
  manager: (b) => b.kind === 'manager',
  resource: (b) => b.kind === 'resource',
  unjoined: (b) => (b.kind === 'resource' && !b.joined) || (b.kind === 'manager' && !b.members?.length),
  agent: (b) => !!b.agent,
}

function Stat({ value, label }) {
  return (
    <Box sx={{ textAlign: 'center', minWidth: 60 }}>
      <Typography sx={{ fontSize: 20, fontWeight: 700, lineHeight: 1.1, color: INK }}>{value}</Typography>
      <Typography sx={{ fontSize: 11.5, color: MUTED, whiteSpace: 'nowrap' }}>{label}</Typography>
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
  const [filter, setFilter] = useState('all')
  const [realm, setRealm] = useState('all')
  const [showOffline, setShowOffline] = useState(false)

  const [duts, setDuts] = useState([])
  const [dutName, setDutName] = useState(() => localStorage.getItem(STORE_DUT) || '')
  const [dutOpen, setDutOpen] = useState(false)

  const [selected, setSelected] = useState(() => new Set())
  const [jobs, setJobs] = useState({})        // box key -> agent job (network move) started here
  const [tasks, setTasks] = useState([])      // server tasks: cluster / type / install
  const [dialog, setDialog] = useState(null)  // 'cluster' | 'mode' | 'install' | 'switch'
  const [busy, setBusy] = useState(false)
  const [dialogError, setDialogError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [logKey, setLogKey] = useState(null)
  const [networkKey, setNetworkKey] = useState(null)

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
  const realms = useMemo(() => [...new Set(all.map((b) => b.realm).filter((r) => r != null))].sort((a, b) => a - b), [all])

  const stateOf = useCallback((b) => cardState(b, taskFor(b, tasks), jobFor(b, jobs)), [tasks, jobs])

  const q = query.trim().toLowerCase()
  const textHit = (b) => !q || [b.hostname, b.ip, ...(b.ips || []), `realm ${b.realm}`, b.agent?.mgmt_station?.ssid, b.mode]
    .some((v) => String(v ?? '').toLowerCase().includes(q))
  const visible = all.filter((b) => (showOffline || !b.phantom) && (realm === 'all' || b.realm === realm) && textHit(b))
  const shown = visible.filter(filterHit[filter])
  const offline = all.filter((b) => b.phantom).length

  const sel = [...selected].map((k) => byKey[k]).filter(Boolean)
  const moveRows = sel.filter(canMove)
  const installRows = sel.filter((b) => !b.agent)
  const dut = duts.find((d) => d.name === dutName) || null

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
  const selectable = shown.filter((b) => stateOf(b).selectable)
  const allShownSelected = selectable.length > 0 && selectable.every((b) => selected.has(b.key))

  // ------------------------------------------------------------ server tasks (cluster / type / install)
  const open = (name) => { setDialogError(null); setDialog(name) }
  const runTask = async (start, body) => {
    setBusy(true)
    setDialogError(null)
    try {
      const task = await start(body)
      setTasks((prev) => [task, ...prev.filter((t) => t.id !== task.id)])
      setSelected(new Set())
      setDialog(null)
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
  const confirmSwitch = async (targets) => {
    setBusy(true)
    try {
      const { results } = await startSwitch(dut.name, targets.map(({ key, radio }) => ({ key, radio })))
      const started = {}
      const failed = []
      results.forEach((res) => {
        if (res.ok) started[res.key] = { ...res.job, ip: res.ip }
        else failed.push(`${byKey[res.key]?.hostname || res.key}: ${res.error}`)
      })
      setJobs((prev) => ({ ...prev, ...started }))
      setSelected(new Set())
      setDialog(null)
      setNotice(failed.length ? { severity: 'error', text: `Could not start on ${failed.join('; ')}` } : null)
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
  const logOf = useCallback((b) => {
    const task = taskFor(b, tasks)
    const job = jobFor(b, jobs)
    if (task && (!job || task.created > (job.started || 0))) {
      return { title: `${b.hostname || b.ip}: ${task.title} (${task.state})`, steps: task.log, details: false }
    }
    if (job) return { title: `${b.hostname || b.ip}: network move (${job.state})`, steps: job.steps, details: true }
    return null
  }, [tasks, jobs])
  const logBox = logKey ? byKey[logKey] : null
  const log = logBox ? logOf(logBox) : null

  // ------------------------------------------------------------ render
  const extraCount = (settings?.managers?.length || 0) + (settings?.subnets?.length || 0) + (settings?.allowed?.length || 0)
  const count = (f) => visible.filter(filterHit[f]).length
  return (
    <Box sx={{ minHeight: '100vh', bgcolor: PAGE_BG, pb: selected.size ? 14 : 5 }}>
      <AppBar position="sticky" sx={{ bgcolor: APPBAR_BG, color: 'white', boxShadow: '0 2px 8px rgba(0,0,0,0.12)' }}>
        <Toolbar variant="dense" sx={{ minHeight: '56px !important', px: 2.5, gap: 1.5 }}>
          <Box component="img" src="/brand/candela-logo.png" alt="Candela Technologies"
            sx={{ height: 48, width: 'auto', objectFit: 'contain', my: '-15px' }} />
          <Typography variant="h6" component="h1" sx={{ fontWeight: 600, color: 'white', flex: 1 }}>
            LANforge Cluster
          </Typography>
          <Typography sx={{ fontSize: 12, color: 'rgba(255,255,255,0.7)', display: { xs: 'none', md: 'block' }, mr: 1 }}>
            {scan ? `Scanned ${new Date(scan.scanned_at * 1000).toLocaleTimeString()}` : ''}
          </Typography>
          <Button variant="outlined" size="small" onClick={() => runScan({ refresh: true })} disabled={scanning} sx={{ ...barButton, minWidth: 76 }}>
            {scanning ? <CircularProgress size={16} sx={{ color: 'white' }} /> : 'Scan'}
          </Button>
          <Button variant="outlined" size="small" onClick={() => setDutOpen(true)} sx={barButton}>Networks</Button>
          <Button variant="outlined" size="small" onClick={() => setSettingsOpen(true)} sx={barButton}>
            Settings{extraCount ? ` (${extraCount})` : ''}
          </Button>
        </Toolbar>
      </AppBar>

      <Box sx={{ maxWidth: 1680, mx: 'auto', px: { xs: 1.5, md: 3 }, pt: 2.5 }}>
        <Paper elevation={0} sx={{ border: 1, borderColor: LINE, borderRadius: 3, px: 2.5, py: 1.5, mb: 2, display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
          <TextField size="small" placeholder="Search name, IP, SSID" value={query}
            onChange={(e) => setQuery(e.target.value)} sx={{ width: { xs: '100%', sm: 240 } }} />
          <ToggleButtonGroup size="small" exclusive value={filter} onChange={(_, v) => v && setFilter(v)}>
            {FILTERS.map(([value, label]) => (
              <ToggleButton key={value} value={value} sx={{ px: 1.5 }}>{label} ({count(value)})</ToggleButton>
            ))}
          </ToggleButtonGroup>
          <TextField select size="small" value={realm} onChange={(e) => setRealm(e.target.value)} sx={{ width: 150 }}>
            <MenuItem value="all">All realms</MenuItem>
            {realms.map((r) => (
              <MenuItem key={r} value={r}>
                <Box component="span" sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: realmColor(r), mr: 1, display: 'inline-block' }} />
                Realm {r}
              </MenuItem>
            ))}
          </TextField>
          {offline > 0 && (
            <FormControlLabel control={<Switch size="small" checked={showOffline} onChange={(e) => setShowOffline(e.target.checked)} />}
              label={<Typography sx={{ fontSize: 13, color: MUTED }}>Offline ({offline})</Typography>} />
          )}
          <Box sx={{ flex: 1 }} />
          <Box sx={{ display: 'flex', gap: 2 }}>
            <Stat value={managers.length} label="managers" />
            <Stat value={all.filter((b) => b.kind === 'resource' && b.joined).length} label="joined" />
            <Stat value={all.filter((b) => b.kind === 'resource' && !b.joined && !b.phantom).length} label="not joined" />
            <Stat value={all.filter((b) => b.agent).length} label="lf-auxmgt" />
          </Box>
        </Paper>

        <Box sx={{ display: 'flex', alignItems: 'center', mb: 1.5, px: 0.5, gap: 2 }}>
          <Typography sx={{ fontSize: 13, color: MUTED, flex: 1 }}>
            Click cards to select them, then <b style={{ color: INK }}>Cluster</b> them into a manager, change their
            <b style={{ color: INK }}> type</b>, or move their Aux mgt station to another <b style={{ color: INK }}>network</b>.
            The coloured bar is the realm.
          </Typography>
          {selectable.length > 0 && (
            <Button size="small" onClick={() => setSelected((prev) => {
              const next = new Set(prev)
              selectable.forEach((b) => (allShownSelected ? next.delete(b.key) : next.add(b.key)))
              return next
            })}>
              {allShownSelected ? 'Unselect shown' : `Select shown (${selectable.length})`}
            </Button>
          )}
        </Box>

        {scanError && <Alert severity="error" sx={{ mb: 2 }}>{scanError}</Alert>}
        {notice && <Alert severity={notice.severity} sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice.text}</Alert>}
        {!scan && scanning && (
          <Box sx={{ textAlign: 'center', py: 10 }}>
            <CircularProgress />
            <Typography sx={{ mt: 2, color: MUTED }}>Looking for LANforge systems…</Typography>
          </Box>
        )}

        {scan && (
          <>
            {shown.length ? (
              <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(275px, 1fr))', gap: 1.75, mb: 3 }}>
                {shown.map((b) => (
                  <LanforgeCard key={b.key} box={b} byIp={byIp} state={stateOf(b)} selected={selected.has(b.key)}
                    onToggle={toggle} hasLog={!!logOf(b)} onShowLog={(x) => setLogKey(x.key)}
                    onEditNetwork={(x) => setNetworkKey(x.key)} />
                ))}
              </Box>
            ) : (
              <Paper elevation={0} sx={{ border: 1, borderColor: LINE, borderRadius: 3, p: 4, textAlign: 'center', mb: 3 }}>
                <Typography sx={{ color: INK, fontWeight: 600 }}>{all.length ? 'Nothing matches.' : 'No LANforge found.'}</Typography>
              </Paper>
            )}
            <Typography sx={{ fontSize: 13, color: MUTED, px: 0.5 }}>
              The scan asks every LANforge on this server's network{scan.networks?.length === 1 ? '' : 's'}
              {scan.networks?.length ? ` (${scan.networks.slice(0, 3).join(', ')}${scan.networks.length > 3 ? ` +${scan.networks.length - 3} more` : ''})` : ''}
              {scan.subnets?.length ? ` and in ${scan.subnets.join(', ')}` : ''}: managers and resources of any realm, joined or not.{' '}
              <Button size="small" onClick={() => setSettingsOpen(true)} sx={{ fontSize: 13, py: 0 }}>Add subnets or managers</Button>
            </Typography>
          </>
        )}
      </Box>

      {/* action bar */}
      {selected.size > 0 && (
        <Paper elevation={10} sx={{
          position: 'fixed', bottom: 20, left: 0, right: 0, mx: 'auto', width: 'fit-content', zIndex: 10,
          px: 2.5, py: 1.5, borderRadius: 4, display: 'flex', alignItems: 'center', gap: 1.25,
          border: 1, borderColor: '#D5DCE6', maxWidth: 'calc(100vw - 32px)', flexWrap: 'wrap',
          '& .MuiButton-root': { whiteSpace: 'nowrap' },
        }}
        >
          <Typography sx={{ fontWeight: 700, color: INK, mr: 1 }}>{selected.size} selected</Typography>
          <Button variant="contained" onClick={() => open('cluster')}>Cluster…</Button>
          <Button variant="outlined" onClick={() => open('mode')}>Set type…</Button>
          <Tooltip title={moveRows.length ? '' : 'Needs a ready lf-auxmgt agent on the LANforge'}>
            <span>
              <TextField select size="small" label="Network" value={dut ? dut.name : ''} disabled={!moveRows.length}
                onChange={(e) => (e.target.value === '__manage' ? setDutOpen(true) : setDutName(e.target.value))}
                sx={{ width: 200, verticalAlign: 'middle' }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
                <MenuItem value=""><em>Select a network</em></MenuItem>
                {duts.map((d) => (
                  <MenuItem key={d.name} value={d.name}>
                    {d.name}&nbsp;
                    <Typography component="span" variant="caption" color="text.secondary">{d.ssid} · {d.bands.map(bandLabel).join(', ')}</Typography>
                  </MenuItem>
                ))}
                <MenuItem value="__manage"><em>Add or edit networks…</em></MenuItem>
              </TextField>
            </span>
          </Tooltip>
          <Button variant="outlined" disabled={!moveRows.length || !dut} onClick={() => open('switch')}>
            Move {moveRows.length || ''}
          </Button>
          {installRows.length > 0 && (
            <Button variant="outlined" color="secondary" onClick={() => open('install')}>Install lf-auxmgt ({installRows.length})</Button>
          )}
          <Tooltip title="Start, stop, restart or uninstall the lf-auxmgt agent">
            <Button variant="outlined" color="secondary" onClick={() => open('agent')}>lf-auxmgt…</Button>
          </Tooltip>
          <Button onClick={() => setSelected(new Set())}>Clear</Button>
        </Paper>
      )}

      <ClusterDialog open={dialog === 'cluster'} boxes={sel} managers={managers} busy={busy} error={dialogError}
        onCancel={() => setDialog(null)} onConfirm={(body) => runTask(startCluster, body)} />
      <ModeDialog open={dialog === 'mode'} boxes={sel} busy={busy} error={dialogError}
        onCancel={() => setDialog(null)} onConfirm={(body) => runTask(startMode, body)} />
      <InstallDialog open={dialog === 'install'} boxes={installRows} duts={duts} capability={settings?.install} busy={busy}
        error={dialogError} onCancel={() => setDialog(null)} onConfirm={(body) => runTask(startInstall, body)} />
      <BootNetworkDialog box={networkKey ? byKey[networkKey] : null} duts={duts} onClose={() => setNetworkKey(null)}
        onSaved={() => { setNetworkKey(null); runScan({ refresh: true }) }} />
      <AgentDialog open={dialog === 'agent'} boxes={sel} capability={settings?.install} busy={busy}
        error={dialogError} onCancel={() => setDialog(null)} onConfirm={(body) => runTask(agentControl, body)} />
      <SwitchDialog open={dialog === 'switch'} dut={dut} resources={moveRows} busy={busy}
        onCancel={() => setDialog(null)} onConfirm={confirmSwitch} />
      <DutDialog open={dutOpen} duts={duts} onClose={() => setDutOpen(false)}
        onChanged={(name) => loadDuts(name === null ? '' : name)} />
      <SettingsDialog open={settingsOpen} settings={settings} onClose={() => setSettingsOpen(false)}
        onSaved={(s) => { setSettings(s); setSettingsOpen(false); runScan({ refresh: true }) }} />
      {log && <JobLogDialog title={log.title} steps={log.steps} showDetailsToggle={log.details} onClose={() => setLogKey(null)} />}
    </Box>
  )
}
