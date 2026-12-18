import { useEffect, useState } from 'react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'

import SshFields from './SshFields.jsx'

const ACTIONS = {
  start: {
    label: 'Start',
    help: 'Starts the agent and enables it at boot again. Its first pass (LANforge, GUI, management station) takes 1-3 minutes.',
  },
  stop: {
    label: 'Stop',
    help: 'Stops the agent and disables it, so a reboot does not start it again until you Start it. '
      + 'The LANforge GUI the agent started (the 8080 JSON API) stops with it. Stations stay as they are.',
    severity: 'warning',
  },
  restart: {
    label: 'Restart',
    help: 'Restarts the agent: it runs its boot pass again and keeps a working management station.',
  },
  uninstall: {
    label: 'Uninstall',
    help: 'Removes the agent service and its files (setup.sh remove agent). The stations it created and '
      + '/etc/lf-auxmgt.conf are kept. Install puts it back.',
    severity: 'error',
  },
}

/** Start, stop, restart or uninstall the lf-auxmgt agent on the selected LANforges, over SSH. */
export default function AgentDialog({ open, boxes, capability, onCancel, onConfirm, busy, error }) {
  const [action, setAction] = useState('restart')
  const [user, setUser] = useState('root')
  const [password, setPassword] = useState('lanforge')
  useEffect(() => { if (open) setAction('restart') }, [open])
  const a = ACTIONS[action]

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 600 }}>
        lf-auxmgt agent on {boxes.length} LANforge{boxes.length === 1 ? '' : 's'}
        <Typography variant="body2" color="text.secondary">{boxes.map((b) => b.hostname || b.ip).join(', ')}</Typography>
      </DialogTitle>
      <DialogContent dividers>
        <ToggleButtonGroup exclusive fullWidth size="small" color="primary" value={action}
          onChange={(_, v) => v && setAction(v)} sx={{ mb: 2 }}>
          {Object.entries(ACTIONS).map(([k, v]) => (
            <ToggleButton key={k} value={k} sx={{ textTransform: 'none', fontWeight: 600 }}>{v.label}</ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Alert severity={a.severity || 'info'} sx={{ mb: 2 }}>{a.help}</Alert>
        <SshFields user={user} password={password} onUser={setUser} onPassword={setPassword} />
        {capability && !capability.available && <Alert severity="error" sx={{ mt: 2 }}>{capability.reason}</Alert>}
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="contained" color={action === 'uninstall' ? 'error' : 'primary'}
          disabled={busy || !boxes.length || (capability && !capability.available)}
          onClick={() => onConfirm({ targets: boxes.map((b) => b.key), action, user, password })}>
          {a.label} on {boxes.length}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
