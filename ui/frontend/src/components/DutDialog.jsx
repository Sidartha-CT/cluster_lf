import { useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Divider from '@mui/material/Divider'
import FormControlLabel from '@mui/material/FormControlLabel'
import FormGroup from '@mui/material/FormGroup'
import FormLabel from '@mui/material/FormLabel'
import List from '@mui/material/List'
import ListItemButton from '@mui/material/ListItemButton'
import ListItemText from '@mui/material/ListItemText'
import MenuItem from '@mui/material/MenuItem'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'

import { deleteDut, saveDut } from '../lib/api.js'
import { bandLabel } from '../lib/radioChoice.js'

const EMPTY = { name: '', ssid: '', password: '', security: 'wpa2', bands: [5], bssid: '' }
const SECURITIES = [
  { value: 'open', label: 'Open' },
  { value: 'wpa', label: 'WPA' },
  { value: 'wpa2', label: 'WPA2' },
  { value: 'wpa3', label: 'WPA3' },
]

// Add, edit and delete the DUTs (networks) the resources can be moved to.
export default function DutDialog({ open, duts, onClose, onChanged }) {
  const [form, setForm] = useState(EMPTY)
  const [editing, setEditing] = useState(null) // original name, or null for a new DUT
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const toggleBand = (band) => setForm((f) => ({
    ...f,
    bands: f.bands.includes(band) ? f.bands.filter((b) => b !== band) : [...f.bands, band],
  }))

  const startNew = () => { setForm(EMPTY); setEditing(null); setError(null) }
  const startEdit = (dut) => {
    setForm({ ...EMPTY, ...dut, password: '', bssid: dut.bssid || '' })
    setEditing(dut.name)
    setError(null)
  }

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      const body = { ...form, original_name: editing }
      // Editing with an empty password keeps the saved one.
      if (editing && !form.password) delete body.password
      const saved = await saveDut(body)
      await onChanged(saved.name)
      startEdit(saved)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!editing || !window.confirm(`Delete network "${editing}"?`)) return
    try {
      await deleteDut(editing)
      await onChanged(null)
      startNew()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 600 }}>Networks</DialogTitle>
      <DialogContent dividers sx={{ display: 'flex', gap: 2, minHeight: 380 }}>
        <Box sx={{ width: 220, flexShrink: 0 }}>
          <Button fullWidth variant="outlined" size="small" onClick={startNew} sx={{ mb: 1 }}>
            New network
          </Button>
          <List dense disablePadding>
            {duts.map((dut) => (
              <ListItemButton key={dut.name} selected={editing === dut.name} onClick={() => startEdit(dut)}>
                <ListItemText
                  primary={dut.name}
                  secondary={`${dut.ssid} · ${dut.bands.map(bandLabel).join(', ')}`}
                />
              </ListItemButton>
            ))}
            {!duts.length && (
              <Typography variant="body2" color="text.secondary" sx={{ px: 1 }}>No networks yet.</Typography>
            )}
          </List>
        </Box>
        <Divider orientation="vertical" flexItem />
        <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
            {editing ? `Edit ${editing}` : 'New network'}
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField size="small" label="Name" value={form.name} onChange={set('name')} required />
          <TextField size="small" label="SSID" value={form.ssid} onChange={set('ssid')} required />
          <Box sx={{ display: 'flex', gap: 1.5 }}>
            <TextField select size="small" label="Security" value={form.security} onChange={set('security')} sx={{ width: 160 }}>
              {SECURITIES.map((s) => <MenuItem key={s.value} value={s.value}>{s.label}</MenuItem>)}
            </TextField>
            <TextField
              size="small"
              label="Password"
              type="password"
              value={form.password}
              onChange={set('password')}
              disabled={form.security === 'open'}
              placeholder={editing ? 'unchanged' : ''}
              helperText={editing && form.security !== 'open' ? 'Leave empty to keep the saved password' : ' '}
              sx={{ flex: 1 }}
            />
          </Box>
          <Box>
            <FormLabel sx={{ fontSize: 13 }}>Bands this SSID is on</FormLabel>
            <FormGroup row>
              {[2.4, 5, 6].map((band) => (
                <FormControlLabel
                  key={band}
                  control={<Checkbox size="small" checked={form.bands.includes(band)} onChange={() => toggleBand(band)} />}
                  label={bandLabel(band)}
                />
              ))}
            </FormGroup>
          </Box>
          <TextField
            size="small"
            label="BSSID (optional)"
            value={form.bssid}
            onChange={set('bssid')}
            placeholder="aa:bb:cc:dd:ee:ff"
            helperText="Lock the stations to one AP radio"
          />
        </Box>
      </DialogContent>
      <DialogActions>
        {editing && <Button color="error" onClick={remove}>Delete</Button>}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" onClick={save} disabled={saving}>Save</Button>
      </DialogActions>
    </Dialog>
  )
}
