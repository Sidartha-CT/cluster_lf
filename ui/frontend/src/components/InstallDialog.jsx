import { useEffect, useState } from 'react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import MenuItem from '@mui/material/MenuItem'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'

import { MUTED } from '../lib/ui.js'

/** Install the lf-auxmgt agent over SSH. It only keeps the Aux mgt station; realm and type are left alone. */
export default function InstallDialog({ open, boxes, duts, capability, onCancel, onConfirm, busy, error }) {
  const [network, setNetwork] = useState('')
  useEffect(() => { if (open) setNetwork('') }, [open])
  const unavailable = capability && !capability.available

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 700, pb: 1 }}>Install lf-auxmgt agent</DialogTitle>
      <DialogContent sx={{ pt: '8px !important' }}>
        <Typography sx={{ fontSize: 13, color: MUTED, mb: 2 }}>
          {boxes.map((b) => b.hostname || b.ip).join(', ')}: keeps a Wi-Fi station with Aux mgt on this network, at every boot.
        </Typography>
        <TextField select fullWidth size="small" label="Wi-Fi network" value={network}
          onChange={(e) => setNetwork(e.target.value)} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
          <MenuItem value=""><em>Built-in default</em></MenuItem>
          {duts.map((d) => <MenuItem key={d.name} value={d.name}>{d.name} · {d.ssid}</MenuItem>)}
        </TextField>
        {unavailable && <Alert severity="error" sx={{ mt: 2 }}>{capability.reason}</Alert>}
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="contained" disabled={busy || !boxes.length || unavailable}
          onClick={() => onConfirm({ targets: boxes.map((b) => b.key), network: network || null })}>
          Install
        </Button>
      </DialogActions>
    </Dialog>
  )
}
