import { useEffect, useMemo, useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import Chip from '@mui/material/Chip'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Tab from '@mui/material/Tab'
import Tabs from '@mui/material/Tabs'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'

import { saveSettings } from '../lib/api.js'
import { getLogin, setLogin } from '../lib/login.js'
import { realmColor, typeLabel } from '../lib/status.js'
import { FAINT, INK, LINE, MUTED } from '../lib/ui.js'

const NAME_RE = /^[A-Za-z0-9._-]{1,253}$/
const CIDR_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/

function checkCidr(v) {
  const m = CIDR_RE.exec(v)
  if (!m || m.slice(1, 5).some((o) => Number(o) > 255)) return 'Use a subnet like 192.168.60.0/24'
  const prefix = Number(m[5])
  if (prefix > 32) return 'The mask must be /0 to /32'
  if (prefix < 20) return 'Too large: use /20 or smaller (at most 4096 addresses)'
  return null
}

const lower = (v) => String(v || '').toLowerCase()
/** Does this allow-list entry name this LANforge? Same rule as the server: any of its IPs, or its hostname. */
const entryHits = (entry, box) => lower(entry) === lower(box.hostname) || (box.ips || [box.ip]).includes(entry)
/** What to store for a LANforge: its hostname (stays right when its DHCP address changes), else its IP. */
const entryFor = (box) => box.hostname || box.ip

/** Chips plus an "add" field. */
function ListEditor({ placeholder, items, onChange, validate, empty }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState(null)
  const add = (e) => {
    e.preventDefault()
    const v = value.trim()
    if (!v) return
    const problem = validate(v)
    if (problem) { setError(problem); return }
    if (!items.includes(v)) onChange([...items, v])
    setValue('')
    setError(null)
  }
  return (
    <>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 1.25, minHeight: 24 }}>
        {items.map((it) => (
          <Chip key={it} size="small" label={it} onDelete={() => onChange(items.filter((x) => x !== it))} sx={{ fontWeight: 600, color: INK }} />
        ))}
        {!items.length && <Typography sx={{ fontSize: 13, color: FAINT }}>{empty || 'None'}</Typography>}
      </Box>
      <Box component="form" onSubmit={add} sx={{ display: 'flex', gap: 1 }}>
        <TextField size="small" placeholder={placeholder} value={value} error={!!error} helperText={error}
          onChange={(e) => { setValue(e.target.value); setError(null) }} sx={{ flex: 1 }} />
        <Button type="submit" variant="outlined" disabled={!value.trim()} sx={{ height: 40 }}>Add</Button>
      </Box>
    </>
  )
}

const Section = ({ title, help, children }) => (
  <Box sx={{ mb: 3 }}>
    <Typography sx={{ fontSize: 14.5, fontWeight: 700, color: INK }}>{title}</Typography>
    {help && <Typography sx={{ fontSize: 13, color: MUTED, mb: 1.25 }}>{help}</Typography>}
    {children}
  </Box>
)

/** Pick allowed LANforges from the scan; type in the ones the scan can't see. */
function AllowedPicker({ allowed, onChange, lanforges }) {
  const [q, setQ] = useState('')
  const [view, setView] = useState('all')
  const boxes = useMemo(() => [...lanforges].sort((a, b) => lower(a.hostname || a.ip).localeCompare(lower(b.hostname || b.ip))), [lanforges])
  const isAllowed = (b) => allowed.some((e) => entryHits(e, b))
  const manual = allowed.filter((e) => !boxes.some((b) => entryHits(e, b)))
  const needle = q.trim().toLowerCase()
  const shown = boxes.filter((b) => (view === 'all' || isAllowed(b))
    && (!needle || [b.hostname, b.ip, ...(b.ips || []), `realm ${b.realm}`].some((v) => lower(v).includes(needle))))
  const count = boxes.filter(isAllowed).length + manual.length

  const toggle = (b) => {
    if (isAllowed(b)) onChange(allowed.filter((e) => !entryHits(e, b)))
    else onChange([...allowed, entryFor(b)])
  }
  const shownOn = shown.filter(isAllowed).length
  const allShownOn = shown.length > 0 && shownOn === shown.length
  /** Select or deselect every row shown (after search and the All / Allowed switch). */
  const toggleShown = () => {
    if (allShownOn) onChange(allowed.filter((e) => !shown.some((b) => entryHits(e, b))))
    else {
      const add = shown.filter((b) => !isAllowed(b)).map(entryFor)
      onChange([...allowed, ...add.filter((e, i) => add.indexOf(e) === i && !allowed.includes(e))])
    }
  }

  return (
    <>
      <Typography sx={{ fontSize: 13, color: MUTED, mb: 1.5 }}>
        Only these can be changed from this page; the rest are view only.
        {!count && <b style={{ color: '#B45309' }}> None picked yet: every LANforge is view only.</b>}
      </Typography>
      <Box sx={{ display: 'flex', gap: 1, mb: 1 }}>
        <TextField size="small" placeholder="Search name, IP, realm" value={q} onChange={(e) => setQ(e.target.value)} sx={{ flex: 1 }} />
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
          <ToggleButton value="all" sx={{ px: 1.5 }}>All {boxes.length}</ToggleButton>
          <ToggleButton value="allowed" sx={{ px: 1.5 }}>Allowed {count}</ToggleButton>
        </ToggleButtonGroup>
      </Box>
      <Box sx={{ border: 1, borderColor: LINE, borderRadius: 1.5, maxHeight: 300, overflowY: 'auto', mb: 2.5 }}>
        {shown.length > 0 && (
          <Box onClick={toggleShown} sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1, py: 0.25, cursor: 'pointer',
            position: 'sticky', top: 0, zIndex: 1, bgcolor: '#F7F8FA', borderBottom: 1, borderColor: LINE, '&:hover': { bgcolor: '#EEF1F5' } }}>
            <Checkbox size="small" tabIndex={-1} sx={{ p: 0.5 }} checked={allShownOn} indeterminate={shownOn > 0 && !allShownOn} />
            <Typography sx={{ fontSize: 13, fontWeight: 600, color: INK, flex: 1 }}>
              {allShownOn ? 'Deselect all' : 'Select all'}{needle || view === 'allowed' ? ` ${shown.length} shown` : ` ${shown.length}`}
            </Typography>
            <Typography sx={{ fontSize: 12, color: MUTED }}>{shownOn} of {shown.length} allowed</Typography>
          </Box>
        )}
        {shown.map((b) => {
          const on = isAllowed(b)
          return (
            <Box key={b.key} onClick={() => toggle(b)} sx={{
              display: 'flex', alignItems: 'center', gap: 1, px: 1, py: 0.25, cursor: 'pointer',
              borderBottom: 1, borderColor: '#F0F2F5', bgcolor: on ? '#F3F8FE' : 'transparent', opacity: b.phantom ? 0.6 : 1,
              '&:hover': { bgcolor: on ? '#EAF2FC' : '#F7F8FA' }, '&:last-of-type': { borderBottom: 0 },
            }}>
              <Checkbox size="small" checked={on} tabIndex={-1} sx={{ p: 0.5 }} />
              <Box sx={{ width: 4, alignSelf: 'stretch', my: 0.75, borderRadius: 1, bgcolor: realmColor(b.realm) }} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: 13, fontWeight: 600, color: INK }} noWrap>{b.hostname || b.ip}</Typography>
                <Typography sx={{ fontSize: 11.5, color: MUTED }} noWrap>
                  {b.ip} · {typeLabel(b)} · realm {b.realm ?? '?'}{b.phantom ? ' · offline' : ''}
                </Typography>
              </Box>
            </Box>
          )
        })}
        {!shown.length && (
          <Typography sx={{ fontSize: 13, color: FAINT, p: 2, textAlign: 'center' }}>
            {boxes.length ? 'Nothing matches.' : 'No scan results yet.'}
          </Typography>
        )}
      </Box>
      <Section title="Not found by the scan" help="Add an IP or hostname by hand for a LANforge the scan does not show.">
        <ListEditor placeholder="IP or hostname" items={manual} empty="None"
          onChange={(next) => onChange([...allowed.filter((e) => !manual.includes(e)), ...next])}
          validate={(v) => (!NAME_RE.test(v) ? 'Enter an IP address or hostname'
            : boxes.some((b) => entryHits(v, b)) ? 'Found by the scan: tick it in the list above' : null)} />
      </Section>
    </>
  )
}

/** Allowed LANforges, scan targets and the SSH login. */
export default function SettingsDialog({ open, settings, lanforges, onClose, onSaved }) {
  const [tab, setTab] = useState('allowed')
  const [managers, setManagers] = useState([])
  const [subnets, setSubnets] = useState([])
  const [allowed, setAllowed] = useState([])
  const [login, setLoginState] = useState(getLogin)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) {
      setManagers(settings?.managers || [])
      setSubnets(settings?.subnets || [])
      setAllowed(settings?.allowed || [])
      setLoginState(getLogin())
      setError(null)
    }
  }, [open, settings])

  const save = async () => {
    setSaving(true)
    try {
      setLogin(login)
      onSaved(await saveSettings({ managers, subnets, allowed }))
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const install = settings?.install
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { height: 'min(760px, 92vh)' } }}>
      <DialogTitle sx={{ fontWeight: 700, pb: 0 }}>Settings</DialogTitle>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ px: 2, borderBottom: 1, borderColor: LINE, minHeight: 40,
        '& .MuiTab-root': { minHeight: 40, textTransform: 'none', fontWeight: 600, fontSize: 13.5 } }}>
        <Tab value="allowed" label="Allowed LANforges" />
        <Tab value="scan" label={`Network scan${managers.length + subnets.length ? ` (${managers.length + subnets.length})` : ''}`} />
        <Tab value="login" label="SSH login" />
      </Tabs>
      <DialogContent sx={{ pt: '16px !important' }}>
        {tab === 'allowed' && <AllowedPicker allowed={allowed} onChange={setAllowed} lanforges={lanforges || []} />}

        {tab === 'scan' && (
          <>
            <Typography sx={{ fontSize: 13, color: MUTED, mb: 2.5 }}>
              The scan broadcasts on this server's own networks. Broadcasts don't cross routers: add those here.
            </Typography>
            <Section title="Managers on other networks" help="Read over HTTP (port 8080) on every scan.">
              <ListEditor placeholder="Manager IP, e.g. 192.168.60.10" items={managers} onChange={setManagers}
                validate={(v) => (NAME_RE.test(v) ? null : 'Enter an IP address or hostname')} />
            </Section>
            <Section title="Extra subnets" help="Every address in the subnet is asked directly. /20 or smaller.">
              <ListEditor placeholder="Subnet, e.g. 192.168.60.0/24" items={subnets} onChange={setSubnets} validate={checkCidr} />
            </Section>
          </>
        )}

        {tab === 'login' && (
          <>
            <Typography sx={{ fontSize: 13, color: MUTED, mb: 2 }}>
              Used for Cluster, Set type and the agent actions. Kept in this browser only.
            </Typography>
            <Box sx={{ display: 'flex', gap: 1.5, mb: 2.5 }}>
              <TextField size="small" label="User" value={login.user} sx={{ width: 160 }}
                onChange={(e) => setLoginState((l) => ({ ...l, user: e.target.value }))} />
              <TextField size="small" label="Password" type="password" value={login.password} sx={{ flex: 1 }}
                onChange={(e) => setLoginState((l) => ({ ...l, password: e.target.value }))} />
            </Box>
            <Alert severity={install?.available ? 'success' : 'warning'}>
              {install?.available
                ? `SSH from the UI server works (${install.method}).`
                : `SSH from the UI server is not available: ${install?.reason || 'unknown'}`}
            </Alert>
          </>
        )}
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, borderTop: 1, borderColor: LINE, pt: 1.5 }}>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving}>Save</Button>
      </DialogActions>
    </Dialog>
  )
}
