import { useEffect, useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'

import { saveSettings } from '../lib/api.js'
import { INK, MUTED } from '../lib/ui.js'

function ListEditor({ title, help, placeholder, items, onChange, validate }) {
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
    <Box sx={{ mb: 3 }}>
      <Typography sx={{ fontSize: 15, fontWeight: 700, color: INK }}>{title}</Typography>
      <Typography sx={{ fontSize: 13, color: MUTED, mb: 1.25 }}>{help}</Typography>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 1.25, minHeight: 28 }}>
        {items.map((it) => (
          <Chip key={it} label={it} onDelete={() => onChange(items.filter((x) => x !== it))} sx={{ fontWeight: 600, color: INK }} />
        ))}
        {!items.length && <Typography sx={{ fontSize: 13, color: '#9CA3AF', py: 0.5 }}>None yet</Typography>}
      </Box>
      <Box component="form" onSubmit={add} sx={{ display: 'flex', gap: 1 }}>
        <TextField size="small" placeholder={placeholder} value={value} error={!!error} helperText={error}
          onChange={(e) => { setValue(e.target.value); setError(null) }} sx={{ flex: 1 }} />
        <Button type="submit" variant="outlined" disabled={!value.trim()} sx={{ height: 40 }}>Add</Button>
      </Box>
    </Box>
  )
}

const IP_RE = /^[A-Za-z0-9._-]{1,253}$/
const CIDR_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/

function checkCidr(v) {
  const m = CIDR_RE.exec(v)
  if (!m || m.slice(1, 5).some((o) => Number(o) > 255)) return 'Use a subnet like 192.168.60.0/24'
  const prefix = Number(m[5])
  if (prefix > 32) return 'The mask must be /0 to /32'
  if (prefix < 20) return 'Too large: use /20 or smaller (at most 4096 addresses)'
  return null
}

/** Managers on other networks, and extra subnets to scan: saved on the UI server for everyone. */
export default function SettingsDialog({ open, settings, onClose, onSaved }) {
  const [managers, setManagers] = useState([])
  const [subnets, setSubnets] = useState([])
  const [allowed, setAllowed] = useState([])
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) {
      setManagers(settings?.managers || [])
      setSubnets(settings?.subnets || [])
      setAllowed(settings?.allowed || [])
      setError(null)
    }
  }, [open, settings])

  const save = async () => {
    setSaving(true)
    try {
      onSaved(await saveSettings({ managers, subnets, allowed }))
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const install = settings?.install
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>Settings</DialogTitle>
      <DialogContent dividers>
        <Typography sx={{ fontSize: 13, color: MUTED, mb: 2.5 }}>
          The scan finds managers on this server's own networks by broadcast. Broadcasts do not cross
          routers, so add other managers or subnets here. Saved on the UI server: everyone using this page sees them.
        </Typography>
        <ListEditor
          title="Managers on other networks"
          help="Read directly over HTTP (port 8080) on every scan."
          placeholder="Manager IP, e.g. 192.168.60.10"
          items={managers}
          onChange={setManagers}
          validate={(v) => (IP_RE.test(v) ? null : 'Enter an IP address or hostname')}
        />
        <ListEditor
          title="Extra subnets to scan"
          help="The discovery packet is sent to every address in each subnet (direct packets cross routers). /20 or smaller."
          placeholder="Subnet, e.g. 192.168.60.0/24"
          items={subnets}
          onChange={setSubnets}
          validate={checkCidr}
        />
        <ListEditor
          title="Allowed LANforges"
          help="When this list has entries, only these IPs can be installed on, moved or have their realm changed from this page; every other LANforge is show only. Empty: all of them."
          placeholder="LANforge IP, e.g. 192.168.204.24"
          items={allowed}
          onChange={setAllowed}
          validate={(v) => (IP_RE.test(v) ? null : 'Enter an IP address')}
        />
        <Alert severity={install?.available ? 'success' : 'warning'} sx={{ mt: 1 }}>
          {install?.available
            ? `Installing lf-auxmgt from this page is available (SSH via ${install.method}).`
            : `Installing lf-auxmgt from this page is not available: ${install?.reason || 'unknown'}`}
        </Alert>
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving}>Save and scan</Button>
      </DialogActions>
    </Dialog>
  )
}
