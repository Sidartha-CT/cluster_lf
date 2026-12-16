import { useCallback, useEffect, useMemo, useState } from 'react'
import Alert from '@mui/material/Alert'
import AppBar from '@mui/material/AppBar'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import InputAdornment from '@mui/material/InputAdornment'
import MenuItem from '@mui/material/MenuItem'
import Paper from '@mui/material/Paper'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Toolbar from '@mui/material/Toolbar'
import Typography from '@mui/material/Typography'

import { getJob, listDuts, scanNetwork, startSwitch } from './lib/api.js'
import { bandLabel } from './lib/radioChoice.js'
import { jobFor } from './lib/status.js'
import ClusterCard, { INK } from './components/ClusterCard.jsx'
import DutDialog from './components/DutDialog.jsx'
import JobLogDialog from './components/JobLogDialog.jsx'
import StandaloneTable from './components/StandaloneTable.jsx'
import SwitchDialog from './components/SwitchDialog.jsx'

/** The LANforge Manager WebUI's app bar colour, so the two read as one product. */
const APPBAR_BG = '#303C54'
const STORE_DUT = 'lfauxmgt.dut'
const STORE_EXTRA = 'lfauxmgt.extraManagers'
const STORE_VIEW = 'lfauxmgt.view'
const REFRESH_MS = 30000

function Stat({ value, label }) {
  return (
    <Box sx={{ textAlign: 'right' }}>
      <Typography sx={{ fontSize: 18, fontWeight: 700, lineHeight: 1.1, color: INK }}>{value}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{label}</Typography>
    </Box>
  )
}

function SectionTitle({ children, count }) {
  return (
    <Typography variant="overline" sx={{ display: 'block', color: '#6B7280', fontWeight: 700, letterSpacing: 0.8, mb: 1 }}>
      {children}{count !== undefined ? ` (${count})` : ''}
    </Typography>
  )
}

export default function App() {
  const [scan, setScan] = useState(null)
  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState(null)
  const [extraIps, setExtraIps] = useState(() => {
    try { return JSON.parse(localStorage.getItem(STORE_EXTRA) || '[]') } catch { return [] }
  })
  const [query, setQuery] = useState('')
  const [view, setView] = useState(() => localStorage.getItem(STORE_VIEW) || 'clusters')
  const [addIp, setAddIp] = useState('')

  const [duts, setDuts] = useState([])
  const [dutName, setDutName] = useState(() => localStorage.getItem(STORE_DUT) || '')
  const [dutOpen, setDutOpen] = useState(false)

  const [selected, setSelected] = useState(() => new Set())
  const [jobs, setJobs] = useState({})     // resource key -> job started from this page
  const [switchOpen, setSwitchOpen] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [notice, setNotice] = useState(null)
  const [logKey, setLogKey] = useState(null)

  // ------------------------------------------------------------ data
  const runScan = useCallback(async ({ refresh = false, extra } = {}) => {
    setScanning(true)
    try {
      setScan(await scanNetwork({ refresh, extra: extra ?? extraIps }))
      setScanError(null)
    } catch (err) {
      setScanError(err.message)
    } finally {
      setScanning(false)
    }
  }, [extraIps])

  const loadDuts = useCallback(async (select) => {
    const list = await listDuts()
    setDuts(list)
    if (select !== undefined) setDutName(select || '')
  }, [])

  useEffect(() => { runScan(); loadDuts().catch(() => {}) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { localStorage.setItem(STORE_DUT, dutName) }, [dutName])
  useEffect(() => { localStorage.setItem(STORE_VIEW, view) }, [view])

  // Re-read while the page is visible (the UDP broadcast itself is repeated at most once a minute).
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') runScan() }, REFRESH_MS)
    return () => clearInterval(timer)
  }, [runScan])

  // ------------------------------------------------------------ derived
  const managers = useMemo(() => (scan?.managers || []).map((m) => ({
    ...m,
    resources: m.resources.map((r) => ({ ...r, key: `${m.ip}/${r.eid}`, managerIp: m.ip, managerName: m.hostname || m.ip })),
  })), [scan])
  const allResources = useMemo(() => managers.flatMap((m) => m.resources), [managers])
  const byKey = useMemo(() => Object.fromEntries(allResources.map((r) => [r.key, r])), [allResources])

  const clusters = managers.filter((m) => m.resources.length > 0)
  const withAgents = clusters.filter((m) => m.resources.some((r) => r.agent))
  const standalone = managers.filter((m) => m.resources.length === 0)

  const q = query.trim().toLowerCase()
  const matches = (m) => !q || [m.hostname, m.ip, `realm ${m.realm}`, String(m.realm),
    ...m.resources.flatMap((r) => [r.hostname, r.ip, r.eid, r.agent?.mgmt_station?.ssid])]
    .some((v) => String(v || '').toLowerCase().includes(q))
  const shownClusters = (view === 'auxmgt' ? withAgents : clusters).filter(matches)
  const shownStandalone = view === 'all' ? standalone.filter(matches) : []

  const dut = duts.find((d) => d.name === dutName) || null
  const selectedRows = [...selected].map((k) => byKey[k]).filter(Boolean)

  const toggle = (r) => setSelected((prev) => {
    const next = new Set(prev)
    if (next.has(r.key)) next.delete(r.key)
    else next.add(r.key)
    return next
  })

  const addManager = (e) => {
    e.preventDefault()
    const ip = addIp.trim()
    if (!ip) return
    const next = [...new Set([...extraIps, ip])]
    setExtraIps(next)
    localStorage.setItem(STORE_EXTRA, JSON.stringify(next))
    setAddIp('')
    runScan({ extra: next })
  }

  // ------------------------------------------------------------ switching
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
      setSelected(new Set())
      setSwitchOpen(false)
      setNotice(failed.length ? { severity: 'error', text: `Could not start on ${failed.join('; ')}` } : null)
    } catch (err) {
      setNotice({ severity: 'error', text: err.message })
      setSwitchOpen(false)
    } finally {
      setSwitching(false)
    }
  }

  // Poll running jobs; the resource's IP may change while it moves, so follow the latest scan.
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

  const logResource = logKey ? byKey[logKey] : null

  // ------------------------------------------------------------ render
  return (
    <Box sx={{ minHeight: '100vh', bgcolor: '#F4F6FA', pb: selected.size ? 12 : 4 }}>
      <AppBar position="sticky" sx={{ bgcolor: APPBAR_BG, color: 'white', boxShadow: '0 2px 8px rgba(0,0,0,0.1)' }}>
        <Toolbar variant="dense" sx={{ minHeight: '52px !important', px: 2, gap: 2 }}>
          <Box component="img" src="/brand/candela-logo.png" alt="Candela Technologies"
            sx={{ height: 48, width: 'auto', objectFit: 'contain', my: '-15px' }} />
          <Typography variant="h6" component="h1" sx={{ fontWeight: 600, color: 'white', flex: 1 }}>
            LANforge Aux-Mgt
          </Typography>
          <Typography variant="caption" sx={{ color: 'rgba(255,255,255,0.7)', display: { xs: 'none', md: 'block' } }}>
            {scan ? `Scanned ${new Date(scan.scanned_at * 1000).toLocaleTimeString()}` : ''}
            {scan?.networks?.length ? ` · ${scan.networks.join(', ')}` : ''}
          </Typography>
          <Button
            variant="outlined"
            size="small"
            onClick={() => runScan({ refresh: true })}
            disabled={scanning}
            sx={{ color: 'white', borderColor: 'rgba(255,255,255,0.5)', minWidth: 76 }}
          >
            {scanning ? <CircularProgress size={16} sx={{ color: 'white' }} /> : 'Scan'}
          </Button>
          <Button variant="outlined" size="small" onClick={() => setDutOpen(true)}
            sx={{ color: 'white', borderColor: 'rgba(255,255,255,0.5)' }}>
            Networks
          </Button>
        </Toolbar>
      </AppBar>

      <Box sx={{ maxWidth: 1680, mx: 'auto', px: { xs: 1.5, md: 3 }, pt: 2.5 }}>
        {/* filter + totals */}
        <Paper elevation={0} sx={{ border: 1, borderColor: 'divider', borderRadius: 2, px: 2, py: 1.5, mb: 2.5, display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
          <TextField
            size="small"
            placeholder="Search manager, resource, IP, SSID or realm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            sx={{ width: { xs: '100%', sm: 340 } }}
          />
          <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
            <ToggleButton value="clusters" sx={{ px: 1.5 }}>Clusters ({clusters.length})</ToggleButton>
            <ToggleButton value="auxmgt" sx={{ px: 1.5 }}>lf-auxmgt ({withAgents.length})</ToggleButton>
            <ToggleButton value="all" sx={{ px: 1.5 }}>All managers ({managers.length})</ToggleButton>
          </ToggleButtonGroup>
          <Box sx={{ flex: 1 }} />
          <Box sx={{ display: 'flex', gap: 3 }}>
            <Stat value={managers.length} label="managers" />
            <Stat value={allResources.filter((r) => !r.phantom).length} label="resources online" />
            <Stat value={allResources.filter((r) => r.agent).length} label="running lf-auxmgt" />
          </Box>
        </Paper>

        {scanError && <Alert severity="error" sx={{ mb: 2 }}>{scanError}</Alert>}
        {notice && <Alert severity={notice.severity} sx={{ mb: 2 }} onClose={() => setNotice(null)}>{notice.text}</Alert>}
        {!scan && scanning && (
          <Box sx={{ textAlign: 'center', py: 10 }}>
            <CircularProgress />
            <Typography color="text.secondary" sx={{ mt: 2 }}>Looking for LANforge managers on this network…</Typography>
          </Box>
        )}

        {/* clusters */}
        {scan && (
          <>
            <SectionTitle count={shownClusters.length}>{view === 'auxmgt' ? 'Clusters with lf-auxmgt' : 'Clusters'}</SectionTitle>
            {shownClusters.length ? (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mb: 3 }}>
                {shownClusters.map((m) => (
                  <ClusterCard
                    key={m.ip}
                    manager={m}
                    jobs={jobs}
                    selected={selected}
                    onToggle={toggle}
                    onShowLog={(r) => setLogKey(r.key)}
                  />
                ))}
              </Box>
            ) : (
              <Typography color="text.secondary" sx={{ mb: 3 }}>
                {q ? 'Nothing matches the search.' : 'No manager with resource LANforges found.'}
              </Typography>
            )}

            {view === 'all' && (
              <>
                <SectionTitle count={shownStandalone.length}>Stand-alone managers</SectionTitle>
                {shownStandalone.length > 0 && <Box sx={{ mb: 3 }}><StandaloneTable managers={shownStandalone} /></Box>}
              </>
            )}

            <Box component="form" onSubmit={addManager} sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mt: 1 }}>
              <Typography variant="body2" color="text.secondary">
                Manager on another network? Discovery stays inside this network.
              </Typography>
              <TextField
                size="small"
                placeholder="Add by IP"
                value={addIp}
                onChange={(e) => setAddIp(e.target.value)}
                sx={{ width: 220, bgcolor: 'background.paper' }}
                InputProps={{
                  endAdornment: (
                    <InputAdornment position="end">
                      <Button size="small" type="submit" disabled={!addIp.trim()}>Add</Button>
                    </InputAdornment>
                  ),
                }}
              />
            </Box>
          </>
        )}
      </Box>

      {/* action bar */}
      {selected.size > 0 && (
        <Paper
          elevation={8}
          sx={{
            position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', zIndex: 10,
            px: 2, py: 1.25, borderRadius: 3, display: 'flex', alignItems: 'center', gap: 2,
            border: 1, borderColor: 'divider', maxWidth: 'calc(100vw - 32px)', flexWrap: 'wrap',
          }}
        >
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {selected.size} LANforge{selected.size === 1 ? '' : 's'} selected
          </Typography>
          <TextField
            select
            size="small"
            label="Network"
            value={dut ? dut.name : ''}
            onChange={(e) => (e.target.value === '__manage' ? setDutOpen(true) : setDutName(e.target.value))}
            sx={{ width: 260 }}
            SelectProps={{ displayEmpty: true }}
            InputLabelProps={{ shrink: true }}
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
          <Button onClick={() => setSelected(new Set())}>Clear</Button>
          <Button variant="contained" disabled={!dut} onClick={() => setSwitchOpen(true)}>Move to network</Button>
        </Paper>
      )}

      <DutDialog
        open={dutOpen}
        duts={duts}
        onClose={() => setDutOpen(false)}
        onChanged={(name) => loadDuts(name === null ? '' : name)}
      />
      <SwitchDialog
        open={switchOpen}
        dut={dut}
        resources={selectedRows}
        onCancel={() => setSwitchOpen(false)}
        onConfirm={confirmSwitch}
        busy={switching}
      />
      {logResource && (
        <JobLogDialog resource={logResource} job={jobFor(logResource, jobs)} onClose={() => setLogKey(null)} />
      )}
    </Box>
  )
}
