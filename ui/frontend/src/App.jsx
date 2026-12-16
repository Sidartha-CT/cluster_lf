import { useCallback, useEffect, useMemo, useState } from 'react'
import Alert from '@mui/material/Alert'
import AppBar from '@mui/material/AppBar'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import MenuItem from '@mui/material/MenuItem'
import Paper from '@mui/material/Paper'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Toolbar from '@mui/material/Toolbar'
import Typography from '@mui/material/Typography'

import {
  getInstall, getJob, getSettings, listDuts, listInstalls, saveSettings, scanNetwork, startInstall, startRealm, startSwitch,
} from './lib/api.js'
import { bandLabel } from './lib/radioChoice.js'
import { installFor, jobFor, resourceState } from './lib/status.js'
import { INK, MUTED, PAGE_BG } from './lib/ui.js'
import ClusterSection from './components/ClusterSection.jsx'
import DutDialog from './components/DutDialog.jsx'
import InstallDialog from './components/InstallDialog.jsx'
import JobLogDialog from './components/JobLogDialog.jsx'
import JoinRealmDialog from './components/JoinRealmDialog.jsx'
import SettingsDialog from './components/SettingsDialog.jsx'
import StandaloneManagers from './components/StandaloneManagers.jsx'
import SwitchDialog from './components/SwitchDialog.jsx'

/** The LANforge Manager WebUI's app bar colour, so the two read as one product. */
const APPBAR_BG = '#303C54'
const STORE_DUT = 'lfauxmgt.dut'
const STORE_VIEW = 'lfauxmgt.view'
const OLD_STORE_EXTRA = 'lfauxmgt.extraManagers'     // managers added by IP before they were saved on the server
const REFRESH_MS = 30000

const barButton = { color: 'white', borderColor: 'rgba(255,255,255,0.45)', '&:hover': { borderColor: 'white' } }

function Stat({ value, label }) {
  return (
    <Box sx={{ textAlign: 'center', minWidth: 64 }}>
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
  const [view, setView] = useState(() => localStorage.getItem(STORE_VIEW) || 'clusters')

  const [duts, setDuts] = useState([])
  const [dutName, setDutName] = useState(() => localStorage.getItem(STORE_DUT) || '')
  const [dutOpen, setDutOpen] = useState(false)

  const [selected, setSelected] = useState(() => new Set())
  const [jobs, setJobs] = useState({})               // resource key -> agent job started from this page
  const [installJobs, setInstallJobs] = useState([])  // install jobs on the UI server
  const [switchOpen, setSwitchOpen] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [realmOpen, setRealmOpen] = useState(false)
  const [joining, setJoining] = useState(false)
  const [installOpen, setInstallOpen] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [installError, setInstallError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [logKey, setLogKey] = useState(null)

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
    const list = await listDuts()
    setDuts(list)
    if (select !== undefined) setDutName(select || '')
  }, [])

  useEffect(() => {
    (async () => {
      try {
        let s = await getSettings()
        // Move managers that older versions kept in this browser onto the server, once.
        const old = JSON.parse(localStorage.getItem(OLD_STORE_EXTRA) || '[]')
        if (old.length) {
          s = await saveSettings({ managers: [...new Set([...s.managers, ...old])], subnets: s.subnets })
          localStorage.removeItem(OLD_STORE_EXTRA)
        }
        setSettings(s)
      } catch { /* the scan shows any server problem */ }
      runScan()
    })()
    loadDuts().catch(() => {})
    listInstalls().then(setInstallJobs).catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { localStorage.setItem(STORE_DUT, dutName) }, [dutName])
  useEffect(() => { localStorage.setItem(STORE_VIEW, view) }, [view])

  // Re-read while the page is visible (the UDP discovery itself is repeated at most once a minute).
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') runScan() }, REFRESH_MS)
    return () => clearInterval(timer)
  }, [runScan])

  // ------------------------------------------------------------ derived
  const managers = useMemo(() => (scan?.managers || []).map((m) => {
    const row = (r) => ({ ...r, key: `${m.ip}/${r.eid}`, managerIp: m.ip, managerName: m.hostname || m.ip, realm: m.realm })
    return { ...m, resources: m.resources.map(row), self: m.self ? row(m.self) : null }
  }), [scan])
  // Every card: resources of clusters, plus stand-alone LANforges (a manager with nothing joined).
  const allResources = useMemo(() => managers.flatMap((m) => (m.self ? [...m.resources, m.self] : m.resources)), [managers])
  const byKey = useMemo(() => Object.fromEntries(allResources.map((r) => [r.key, r])), [allResources])

  const stateOf = useCallback(
    (r) => resourceState(r, jobFor(r, jobs), installFor(r, installJobs)),
    [jobs, installJobs],
  )

  const clusters = managers.filter((m) => m.resources.length > 0)
  const withAgents = clusters.filter((m) => m.resources.some((r) => r.agent))
  const standaloneRows = managers.filter((m) => m.self).map((m) => m.self)
  const standaloneDown = managers.filter((m) => !m.resources.length && !m.self)
  const standaloneCount = standaloneRows.length + standaloneDown.length
  const agentCount = withAgents.length + standaloneRows.filter((r) => r.agent).length

  const q = query.trim().toLowerCase()
  const hit = (...vals) => !q || vals.some((v) => String(v ?? '').toLowerCase().includes(q))
  const rowHit = (r) => hit(r.hostname, r.ip, r.eid, r.agent?.mgmt_station?.ssid)
  const matches = (m) => hit(m.hostname, m.ip, `realm ${m.realm}`, m.realm) || m.resources.some(rowHit)
  const shownClusters = view === 'standalone' ? [] : (view === 'auxmgt' ? withAgents : clusters).filter(matches)
  const showStandalone = view === 'standalone' || view === 'all' || view === 'auxmgt'
  const shownStandaloneRows = !showStandalone ? [] : standaloneRows
    .filter((r) => view !== 'auxmgt' || r.agent).filter((r) => rowHit(r) || hit(`realm ${r.realm}`, r.realm))
  const shownStandaloneDown = view === 'standalone' || view === 'all'
    ? standaloneDown.filter((m) => hit(m.ip, `realm ${m.realm}`, m.realm)) : []

  const dut = duts.find((d) => d.name === dutName) || null
  const selectedRows = [...selected].map((k) => byKey[k]).filter(Boolean)
  const moveRows = selectedRows.filter((r) => stateOf(r).action === 'move')
  const installRows = selectedRows.filter((r) => stateOf(r).action === 'install')

  // Drop selections that can no longer be acted on (went offline, started installing, ...).
  useEffect(() => {
    setSelected((prev) => {
      const keep = [...prev].filter((k) => byKey[k] && stateOf(byKey[k]).action)
      return keep.length === prev.size ? prev : new Set(keep)
    })
  }, [byKey, stateOf])

  const toggle = (r) => setSelected((prev) => {
    const next = new Set(prev)
    if (next.has(r.key)) next.delete(r.key)
    else next.add(r.key)
    return next
  })
  const selectMany = (rows, on) => setSelected((prev) => {
    const next = new Set(prev)
    rows.forEach((r) => (on ? next.add(r.key) : next.delete(r.key)))
    return next
  })

  // ------------------------------------------------------------ move to network
  const confirmSwitch = async (targets) => {
    setSwitching(true)
    try {
      const { results } = await startSwitch(dut.name, targets.map(({ ip, radio }) => ({ ip, radio })))
      const started = {}
      const failed = []
      results.forEach((res, i) => {
        const { key } = targets[i]
        if (res.ok) started[key] = { ...res.job, ip: targets[i].ip }
        else failed.push(`${byKey[key]?.hostname || key}: ${res.error}`)
      })
      setJobs((prev) => ({ ...prev, ...started }))
      selectMany(targets.map(({ key }) => ({ key })), false)
      setSwitchOpen(false)
      setNotice(failed.length ? { severity: 'error', text: `Could not start on ${failed.join('; ')}` } : null)
    } catch (err) {
      setNotice({ severity: 'error', text: err.message })
      setSwitchOpen(false)
    } finally {
      setSwitching(false)
    }
  }

  // ------------------------------------------------------------ join realm
  const confirmRealm = async (targets, confirmTimeout) => {
    setJoining(true)
    try {
      const { results } = await startRealm(targets.map(({ ip, realm, resource, make_resource: mk }) => ({
        ip, realm, resource, make_resource: mk })), confirmTimeout)
      const started = {}
      const failed = []
      results.forEach((res, i) => {
        const { key } = targets[i]
        if (res.ok) started[key] = { ...res.job, ip: targets[i].ip }
        else failed.push(`${byKey[key]?.hostname || key}: ${res.error}`)
      })
      setJobs((prev) => ({ ...prev, ...started }))
      selectMany(targets.map(({ key }) => ({ key })), false)
      setRealmOpen(false)
      setNotice(failed.length ? { severity: 'error', text: `Could not start on ${failed.join('; ')}` } : null)
    } catch (err) {
      setNotice({ severity: 'error', text: err.message })
      setRealmOpen(false)
    } finally {
      setJoining(false)
    }
  }

  // Poll running agent jobs; the resource's IP may change while it moves, so follow the latest scan.
  const runningKey = Object.entries(jobs).filter(([, j]) => j.state === 'running').map(([k]) => k).join(',')
  useEffect(() => {
    if (!runningKey) return undefined
    const timer = setInterval(async () => {
      const updates = {}
      await Promise.all(runningKey.split(',').map(async (key) => {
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
  }, [runningKey, jobs, byKey, runScan])

  // ------------------------------------------------------------ install lf-auxmgt
  // One install job per manager (a stand-alone LANforge is its own manager).
  const confirmInstall = async ({ user, password, network, realm, ids }) => {
    setInstalling(true)
    setInstallError(null)
    const groups = {}
    installRows.forEach((r) => { (groups[r.managerIp] = groups[r.managerIp] || []).push(r) })
    const failed = []
    for (const [manager, rows] of Object.entries(groups)) {
      try {
        const job = await startInstall({
          manager, eids: rows.map((r) => r.eid), user, password, network, realm,
          ids: Object.fromEntries(rows.filter((r) => ids[r.key]).map((r) => [r.eid, ids[r.key]])),
        })
        setInstallJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)])
        selectMany(rows, false)
      } catch (err) {
        failed.push(`${rows.map((r) => r.hostname || r.eid).join(', ')}: ${err.message}`)
      }
    }
    setInstalling(false)
    if (failed.length) setInstallError(failed.join(' · '))
    else setInstallOpen(false)
  }

  const activeInstalls = installJobs.filter((j) => j.targets.some((t) => t.state === 'queued' || t.state === 'running'))
    .map((j) => j.id).join(',')
  useEffect(() => {
    if (!activeInstalls) return undefined
    const timer = setInterval(async () => {
      const latest = await Promise.all(activeInstalls.split(',').map((id) => getInstall(id).catch(() => null)))
      let finished = false
      setInstallJobs((prev) => prev.map((j) => {
        const next = latest.find((l) => l?.id === j.id)
        if (next && next.targets.filter((t) => t.state === 'done' || t.state === 'failed').length
          > j.targets.filter((t) => t.state === 'done' || t.state === 'failed').length) finished = true
        return next || j
      }))
      if (finished) setTimeout(() => runScan(), 3000)
    }, 2000)
    return () => clearInterval(timer)
  }, [activeInstalls, runScan])

  // ------------------------------------------------------------ logs
  const logOf = useCallback((r) => {
    const install = installFor(r, installJobs)
    const job = jobFor(r, jobs)
    if (install && (!r.agent || !job || install.created > (job.started || 0))) {
      return { title: `${r.hostname} (${r.eid}): install ${install.state}`, steps: install.log, details: false }
    }
    if (job) return { title: `${r.hostname} (${r.eid}): ${job.kind} ${job.state}`, steps: job.steps, details: true }
    return null
  }, [installJobs, jobs])
  const logRow = logKey ? byKey[logKey] : null
  const log = logRow ? logOf(logRow) : null

  // ------------------------------------------------------------ render
  const extraCount = (settings?.managers?.length || 0) + (settings?.subnets?.length || 0) + (settings?.allowed?.length || 0)
  return (
    <Box sx={{ minHeight: '100vh', bgcolor: PAGE_BG, pb: selected.size ? 14 : 5 }}>
      <AppBar position="sticky" sx={{ bgcolor: APPBAR_BG, color: 'white', boxShadow: '0 2px 8px rgba(0,0,0,0.12)' }}>
        <Toolbar variant="dense" sx={{ minHeight: '56px !important', px: 2.5, gap: 1.5 }}>
          <Box component="img" src="/brand/candela-logo.png" alt="Candela Technologies"
            sx={{ height: 48, width: 'auto', objectFit: 'contain', my: '-15px' }} />
          <Typography variant="h6" component="h1" sx={{ fontWeight: 600, color: 'white', flex: 1 }}>
            LANforge Aux-Mgt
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

      <Box sx={{ maxWidth: 1600, mx: 'auto', px: { xs: 1.5, md: 3 }, pt: 2.5 }}>
        {/* search, filter, totals */}
        <Paper elevation={0} sx={{ border: 1, borderColor: '#E3E7ED', borderRadius: 3, px: 2.5, py: 1.75, mb: 2, display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
          <TextField size="small" placeholder="Search name, IP, SSID or realm" value={query}
            onChange={(e) => setQuery(e.target.value)} sx={{ width: { xs: '100%', sm: 300 } }} />
          <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
            <ToggleButton value="clusters" sx={{ px: 1.75 }}>Clusters ({clusters.length})</ToggleButton>
            <ToggleButton value="standalone" sx={{ px: 1.75 }}>Stand-alone ({standaloneCount})</ToggleButton>
            <ToggleButton value="auxmgt" sx={{ px: 1.75 }}>With lf-auxmgt ({agentCount})</ToggleButton>
            <ToggleButton value="all" sx={{ px: 1.75 }}>All ({managers.length})</ToggleButton>
          </ToggleButtonGroup>
          <Box sx={{ flex: 1 }} />
          <Box sx={{ display: 'flex', gap: 2.5 }}>
            <Stat value={managers.length} label="managers" />
            <Stat value={allResources.filter((r) => !r.phantom).length} label="LANforges online" />
            <Stat value={allResources.filter((r) => r.agent).length} label="with lf-auxmgt" />
          </Box>
        </Paper>

        <Typography sx={{ fontSize: 13, color: MUTED, mb: 2, px: 0.5 }}>
          Click cards to select them. <b style={{ color: INK }}>Ready</b> ones can move to another network or join a realm;
          ones with <b style={{ color: INK }}>no lf-auxmgt</b> can have it installed. Stand-alone LANforges work the same way.
        </Typography>

        {scanError && <Alert severity="error" sx={{ mb: 2 }}>{scanError}</Alert>}
        {notice && <Alert severity={notice.severity} sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice.text}</Alert>}
        {!scan && scanning && (
          <Box sx={{ textAlign: 'center', py: 10 }}>
            <CircularProgress />
            <Typography sx={{ mt: 2, color: MUTED }}>Looking for LANforge managers…</Typography>
          </Box>
        )}

        {scan && (
          <>
            {view !== 'standalone' && (shownClusters.length ? (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5, mb: 3 }}>
                {shownClusters.map((m) => (
                  <ClusterSection
                    key={m.ip}
                    manager={m}
                    stateOf={stateOf}
                    hasLog={(r) => !!logOf(r)}
                    selected={selected}
                    onToggle={toggle}
                    onSelectMany={selectMany}
                    onShowLog={(r) => setLogKey(r.key)}
                  />
                ))}
              </Box>
            ) : (
              <Paper elevation={0} sx={{ border: 1, borderColor: '#E3E7ED', borderRadius: 3, p: 4, textAlign: 'center', mb: 3 }}>
                <Typography sx={{ color: INK, fontWeight: 600 }}>
                  {q ? 'Nothing matches the search.' : 'No manager with resource LANforges found.'}
                </Typography>
              </Paper>
            ))}

            {(shownStandaloneRows.length > 0 || shownStandaloneDown.length > 0) && (
              <Box sx={{ mb: 3 }}>
                <StandaloneManagers
                  rows={shownStandaloneRows}
                  down={shownStandaloneDown}
                  stateOf={stateOf}
                  hasLog={(r) => !!logOf(r)}
                  selected={selected}
                  onToggle={toggle}
                  onSelectMany={selectMany}
                  onShowLog={(r) => setLogKey(r.key)}
                />
              </Box>
            )}
            {view === 'standalone' && !shownStandaloneRows.length && !shownStandaloneDown.length && (
              <Paper elevation={0} sx={{ border: 1, borderColor: '#E3E7ED', borderRadius: 3, p: 4, textAlign: 'center', mb: 3 }}>
                <Typography sx={{ color: INK, fontWeight: 600 }}>
                  {q ? 'Nothing matches the search.' : 'No stand-alone LANforge found.'}
                </Typography>
              </Paper>
            )}

            <Typography sx={{ fontSize: 13, color: MUTED, px: 0.5 }}>
              Missing a manager? The scan covers this server's own network{scan.networks?.length === 1 ? '' : 's'}
              {scan.networks?.length ? ` (${scan.networks.slice(0, 3).join(', ')}${scan.networks.length > 3 ? ` +${scan.networks.length - 3} more` : ''})` : ''}
              {scan.subnets?.length ? ` and ${scan.subnets.join(', ')}` : ''}.{' '}
              <Button size="small" onClick={() => setSettingsOpen(true)} sx={{ fontSize: 13, py: 0 }}>Add managers or subnets</Button>
            </Typography>
          </>
        )}
      </Box>

      {/* action bar */}
      {selected.size > 0 && (
        <Paper
          elevation={10}
          sx={{
            position: 'fixed', bottom: 20, left: 0, right: 0, mx: 'auto', width: 'fit-content', zIndex: 10,
            px: 2.5, py: 1.5, borderRadius: 4, display: 'flex', alignItems: 'center', gap: 1.5,
            border: 1, borderColor: '#D5DCE6', maxWidth: 'calc(100vw - 32px)', flexWrap: 'wrap',
            '& .MuiButton-root': { whiteSpace: 'nowrap' },
            '& .MuiButton-contained.Mui-disabled': { bgcolor: '#E5E7EB', color: '#9CA3AF' },
          }}
        >
          <Typography sx={{ fontWeight: 700, color: INK, mr: 1 }}>{selected.size} selected</Typography>
          {moveRows.length > 0 && (
            <>
              <TextField
                select size="small" label="Network" value={dut ? dut.name : ''}
                onChange={(e) => (e.target.value === '__manage' ? setDutOpen(true) : setDutName(e.target.value))}
                sx={{ width: 240 }} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}
              >
                <MenuItem value=""><em>Select a network</em></MenuItem>
                {duts.map((d) => (
                  <MenuItem key={d.name} value={d.name}>
                    {d.name}&nbsp;
                    <Typography component="span" variant="caption" color="text.secondary">
                      {d.ssid} · {d.bands.map(bandLabel).join(', ')}
                    </Typography>
                  </MenuItem>
                ))}
                <MenuItem value="__manage"><em>Add or edit networks…</em></MenuItem>
              </TextField>
              <Button variant="contained" disabled={!dut} onClick={() => setSwitchOpen(true)}>
                Move {moveRows.length} to network
              </Button>
            </>
          )}
          {moveRows.length > 0 && (
            <Button variant="outlined" onClick={() => setRealmOpen(true)}>
              Join realm…
            </Button>
          )}
          {installRows.length > 0 && (
            <Button variant="contained" color="secondary" onClick={() => { setInstallError(null); setInstallOpen(true) }}>
              Install lf-auxmgt on {installRows.length}
            </Button>
          )}
          <Button onClick={() => setSelected(new Set())}>Clear</Button>
        </Paper>
      )}

      <DutDialog open={dutOpen} duts={duts} onClose={() => setDutOpen(false)}
        onChanged={(name) => loadDuts(name === null ? '' : name)} />
      <SettingsDialog open={settingsOpen} settings={settings} onClose={() => setSettingsOpen(false)}
        onSaved={(s) => { setSettings(s); setSettingsOpen(false); runScan({ refresh: true }) }} />
      <SwitchDialog open={switchOpen} dut={dut} resources={moveRows}
        onCancel={() => setSwitchOpen(false)} onConfirm={confirmSwitch} busy={switching} />
      <JoinRealmDialog open={realmOpen} resources={moveRows} managers={managers}
        onCancel={() => setRealmOpen(false)} onConfirm={confirmRealm} busy={joining} />
      <InstallDialog open={installOpen} resources={installRows} managers={managers} duts={duts} capability={settings?.install}
        onCancel={() => setInstallOpen(false)} onConfirm={confirmInstall} busy={installing} error={installError} />
      {log && (
        <JobLogDialog title={log.title} steps={log.steps} showDetailsToggle={log.details} onClose={() => setLogKey(null)} />
      )}
    </Box>
  )
}
