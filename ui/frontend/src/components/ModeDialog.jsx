import { useEffect, useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'

import { typeLabel } from '../lib/status.js'
import SshFields from './SshFields.jsx'

const HELP = {
  both: 'Manager + resource: runs its own manager and is resource 1 of it: a stand-alone LANforge that others can join.',
  resource: 'Joins the manager of its realm. Give the manager IP to have it dial the manager (needed without eth0).',
  manager: 'Manager only: runs only the manager: no ports or traffic of its own.',
}

/** Change the setup mode (and realm / resource ID) of the selected LANforges with lfconfig. */
export default function ModeDialog({ open, boxes, onCancel, onConfirm, busy, error }) {
  const [mode, setMode] = useState('resource')
  const [realm, setRealm] = useState('')
  const [ids, setIds] = useState({})
  const [mgr, setMgr] = useState('')
  const [user, setUser] = useState('root')
  const [password, setPassword] = useState('lanforge')

  useEffect(() => {
    if (!open) return
    const realms = [...new Set(boxes.map((b) => b.realm))]
    setRealm(realms.length === 1 && realms[0] != null ? String(realms[0]) : '')
    setMode(boxes.every((b) => b.kind === 'resource') ? 'both' : 'resource')
    setMgr(boxes.length === 1 ? boxes[0].connect_mgr || '' : '')
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (open) setIds(Object.fromEntries(boxes.map((b) => [b.key, String(mode === 'both' ? 1 : b.resource ?? '')])))
  }, [open, mode]) // eslint-disable-line react-hooks/exhaustive-deps

  const r = Number(realm)
  const realmOk = Number.isInteger(r) && r >= 1 && r <= 255
  const idOk = (v) => Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 511
  const dupIds = mode === 'resource' && new Set(Object.values(ids)).size !== Object.values(ids).length
  const managers = boxes.filter((b) => b.kind === 'manager' && b.members?.length)
  const oneManager = mode !== 'resource' && boxes.length > 1 && r !== 255
  const ok = realmOk && !dupIds && !oneManager && !(mode === 'resource' && managers.length)
    && (mode === 'manager' || boxes.every((b) => idOk(ids[b.key])))

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 600 }}>
        Set type of {boxes.length} LANforge{boxes.length === 1 ? '' : 's'}
        <Typography variant="body2" color="text.secondary">
          {boxes.map((b) => `${b.hostname || b.ip} (${typeLabel(b)})`).join(', ')}
        </Typography>
      </DialogTitle>
      <DialogContent dividers>
        <ToggleButtonGroup exclusive fullWidth size="small" value={mode} onChange={(_, v) => v && setMode(v)} sx={{ mb: 1 }}>
          <ToggleButton value="both">Both</ToggleButton>
          <ToggleButton value="resource">Resource</ToggleButton>
          <ToggleButton value="manager">Manager</ToggleButton>
        </ToggleButtonGroup>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{HELP[mode]}</Typography>

        <Box sx={{ display: 'flex', gap: 2, mb: 2, flexWrap: 'wrap' }}>
          <TextField size="small" label="Realm" value={realm} onChange={(e) => setRealm(e.target.value)} sx={{ width: 120 }}
            error={!!realm && !realmOk} helperText={realm && !realmOk ? '1-255' : r === 255 ? 'never clusters' : ' '} />
          {mode === 'resource' && (
            <TextField size="small" label="Manager IP (optional)" value={mgr} onChange={(e) => setMgr(e.target.value.trim())}
              sx={{ flex: 1, minWidth: 200 }} helperText="Sets connect_mgr; empty keeps the current one" />
          )}
        </Box>

        {mode !== 'manager' && boxes.map((b) => (
          <Box key={b.key} sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 1 }}>
            <Typography variant="body2" sx={{ flex: 1, fontWeight: 600 }} noWrap>{b.hostname || b.ip}
              <Typography component="span" variant="caption" color="text.secondary"> {b.ip}</Typography>
            </Typography>
            <TextField size="small" label="Resource ID" value={ids[b.key] ?? ''} sx={{ width: 120 }}
              onChange={(e) => setIds((p) => ({ ...p, [b.key]: e.target.value }))} error={!idOk(ids[b.key])} />
          </Box>
        ))}

        <Box sx={{ mt: 2 }}>
          <SshFields user={user} password={password} onUser={setUser} onPassword={setPassword} />
        </Box>
        {managers.length > 0 && mode === 'resource' && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {managers.map((b) => b.hostname || b.ip).join(', ')} manage{managers.length === 1 ? 's' : ''} other LANforges: move them first.
          </Alert>
        )}
        {oneManager && <Alert severity="warning" sx={{ mt: 2 }}>One manager per realm: set one LANforge at a time (or use realm 255).</Alert>}
        {dupIds && <Alert severity="warning" sx={{ mt: 2 }}>Two resources would get the same ID.</Alert>}
        <Alert severity="info" sx={{ mt: 2 }}>LANforge restarts on each one (about a minute).</Alert>
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="contained" disabled={busy || !ok}
          onClick={() => onConfirm({ targets: boxes.map((b) => b.key), mode, realm: r, connect_mgr: mode === 'resource' ? mgr : '',
            ids: Object.fromEntries(boxes.map((b) => [b.key, Number(ids[b.key])])), user, password })}>
          Apply
        </Button>
      </DialogActions>
    </Dialog>
  )
}
