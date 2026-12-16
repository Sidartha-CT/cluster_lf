import { useEffect, useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import MenuItem from '@mui/material/MenuItem'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'

import { INK, MUTED } from '../lib/ui.js'

/**
 * Install lf-auxmgt on the selected resource LANforges of one manager, over SSH.
 * The UI server copies the agent files to each resource and runs "setup.sh agent" there.
 */
export default function InstallDialog({ open, resources, duts, capability, onCancel, onConfirm, busy, error }) {
  const [user, setUser] = useState('root')
  const [password, setPassword] = useState('lanforge')
  const [network, setNetwork] = useState('')

  useEffect(() => {
    if (open) { setUser('root'); setPassword('lanforge'); setNetwork('') }
  }, [open])

  const managers = [...new Set(resources.map((r) => r.managerIp))]
  const manager = resources[0]
  return (
    <Dialog open={open} onClose={busy ? undefined : onCancel} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>
        Install lf-auxmgt on {resources.length} LANforge{resources.length === 1 ? '' : 's'}
        {manager && (
          <Typography sx={{ fontSize: 13, color: MUTED }}>
            Cluster of {manager.managerName} · realm and resource IDs stay as they are
          </Typography>
        )}
      </DialogTitle>
      <DialogContent dividers>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 2.5 }}>
          {resources.map((r) => (
            <Chip key={r.key} label={`${r.eid} · ${r.hostname || r.ip}`} sx={{ fontWeight: 600, color: INK }} />
          ))}
        </Box>

        <Typography sx={{ fontSize: 14, fontWeight: 700, color: INK, mb: 1 }}>SSH login on the resources</Typography>
        <Box sx={{ display: 'flex', gap: 1.5, mb: 2.5 }}>
          <TextField size="small" label="User" value={user} onChange={(e) => setUser(e.target.value)} sx={{ flex: 1 }} />
          <TextField size="small" label="Password" type="password" value={password}
            onChange={(e) => setPassword(e.target.value)} sx={{ flex: 1 }} />
        </Box>

        <Typography sx={{ fontSize: 14, fontWeight: 700, color: INK, mb: 1 }}>Management network</Typography>
        <TextField select fullWidth size="small" value={network} onChange={(e) => setNetwork(e.target.value)}
          SelectProps={{ displayEmpty: true }} sx={{ mb: 2 }}>
          <MenuItem value="">Candela-Office (default)</MenuItem>
          {duts.map((d) => <MenuItem key={d.name} value={d.name}>{d.name} · {d.ssid}</MenuItem>)}
        </TextField>

        <Typography sx={{ fontSize: 13, color: MUTED }}>
          Each LANforge gets <b>setup.sh</b>, <b>agent/</b> and <b>lf-scripts/</b> in ~/cluster_lf and runs
          {' '}<b>setup.sh agent</b>: the same checks and steps as installing by hand. Anything missing is shown in its log.
          It then creates the Aux mgt station on the management network.
        </Typography>

        {managers.length > 1 && <Alert severity="warning" sx={{ mt: 2 }}>Select resources of one manager at a time.</Alert>}
        {!capability?.available && <Alert severity="warning" sx={{ mt: 2 }}>{capability?.reason || 'Installing is not available.'}</Alert>}
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button
          variant="contained"
          disabled={busy || managers.length !== 1 || !capability?.available || !user.trim() || !password}
          onClick={() => onConfirm({ user: user.trim(), password, network })}
          startIcon={busy ? <CircularProgress size={14} color="inherit" /> : null}
        >
          Install
        </Button>
      </DialogActions>
    </Dialog>
  )
}
