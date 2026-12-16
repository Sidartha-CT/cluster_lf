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

import SshFields from './SshFields.jsx'

/**
 * Install lf-auxmgt on the selected LANforges over SSH: the UI server copies the agent files to
 * each one and runs "setup.sh agent" there. The agent only manages the Aux mgt station; it does
 * not touch realm, resource ID or setup mode.
 */
export default function InstallDialog({ open, boxes, duts, capability, onCancel, onConfirm, busy, error }) {
  const [user, setUser] = useState('root')
  const [password, setPassword] = useState('lanforge')
  const [network, setNetwork] = useState('')
  useEffect(() => { if (open) setNetwork('') }, [open])

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 600 }}>
        Install lf-auxmgt on {boxes.length} LANforge{boxes.length === 1 ? '' : 's'}
        <Typography variant="body2" color="text.secondary">{boxes.map((b) => b.hostname || b.ip).join(', ')}</Typography>
      </DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" sx={{ mb: 2 }}>
          The agent runs at every boot: it starts LANforge if needed and keeps one Wi-Fi station with
          <b> Aux mgt</b> and <b>Aux mgt lite</b> on the management network, so the LANforge stays reachable without eth0.
        </Typography>
        <TextField select fullWidth size="small" label="Management network" value={network}
          onChange={(e) => setNetwork(e.target.value)} SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ mb: 2 }}>
          <MenuItem value=""><em>Candela-Office (default)</em></MenuItem>
          {duts.map((d) => <MenuItem key={d.name} value={d.name}>{d.name} · {d.ssid}</MenuItem>)}
        </TextField>
        <SshFields user={user} password={password} onUser={setUser} onPassword={setPassword} />
        {capability && !capability.available && <Alert severity="error" sx={{ mt: 2 }}>{capability.reason}</Alert>}
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="contained" disabled={busy || !boxes.length || (capability && !capability.available)}
          onClick={() => onConfirm({ targets: boxes.map((b) => b.key), network: network || null, user, password })}>
          Install
        </Button>
      </DialogActions>
    </Dialog>
  )
}
