import { useEffect, useMemo, useState } from 'react'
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

import { idProblem, joinableManagers, needsMakeResource, suggestIds } from '../lib/realm.js'
import { INK, LINE, MUTED } from '../lib/ui.js'

/**
 * Install lf-auxmgt on the selected LANforges over SSH: resources of a cluster, and stand-alone
 * LANforges. The UI server copies the agent files to each one and runs "setup.sh agent" there.
 * Optionally the agent also joins another manager's realm (with confirm-or-roll-back).
 */
export default function InstallDialog({ open, resources, managers, duts, capability, onCancel, onConfirm, busy, error }) {
  const [user, setUser] = useState('root')
  const [password, setPassword] = useState('lanforge')
  const [network, setNetwork] = useState('')
  const [targetIp, setTargetIp] = useState('')
  const [ids, setIds] = useState({})
  const targets = useMemo(() => joinableManagers(managers), [managers])
  const target = targets.find((m) => m.ip === targetIp) || null

  useEffect(() => {
    if (open) { setUser('root'); setPassword('lanforge'); setNetwork(''); setTargetIp('') }
  }, [open])
  useEffect(() => {
    if (open) setIds(suggestIds(resources, target))
  }, [open, resources, target]) // eslint-disable-line react-hooks/exhaustive-deps

  const problems = Object.fromEntries(resources.map((r) => [r.key, idProblem(r, ids[r.key] ?? '', target, ids)]))
  const standalone = resources.filter(needsMakeResource)
  return (
    <Dialog open={open} onClose={busy ? undefined : onCancel} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>
        Install lf-auxmgt on {resources.length} LANforge{resources.length === 1 ? '' : 's'}
        <Typography sx={{ fontSize: 13, color: MUTED }}>
          {target ? `Then join realm ${target.realm} (${target.hostname || target.ip})` : 'Realm and resource IDs stay as they are'}
        </Typography>
      </DialogTitle>
      <DialogContent dividers>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 2.5 }}>
          {resources.map((r) => (
            <Chip key={r.key} label={`${r.eid} · ${r.hostname || r.ip}`} sx={{ fontWeight: 600, color: INK }} />
          ))}
        </Box>

        <Typography sx={{ fontSize: 14, fontWeight: 700, color: INK, mb: 1 }}>SSH login on the LANforges</Typography>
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

        <Typography sx={{ fontSize: 14, fontWeight: 700, color: INK, mb: 1 }}>Realm</Typography>
        <TextField select fullWidth size="small" value={targetIp} onChange={(e) => setTargetIp(e.target.value)}
          SelectProps={{ displayEmpty: true }} sx={{ mb: target ? 1.5 : 2 }}>
          <MenuItem value="">Keep as is (resources stay in their cluster, stand-alone ones stay stand-alone)</MenuItem>
          {targets.map((m) => (
            <MenuItem key={m.ip} value={m.ip}>Join realm {m.realm} · {m.hostname || m.ip} ({m.ip})</MenuItem>
          ))}
        </TextField>
        {target && (
          <Box sx={{ mb: 2, border: 1, borderColor: LINE, borderRadius: 2 }}>
            {resources.map((r, i) => (
              <Box key={r.key} sx={{ display: 'flex', alignItems: 'center', gap: 2, px: 1.5, py: 0.75, borderTop: i ? 1 : 0, borderColor: LINE }}>
                <Typography variant="body2" sx={{ flex: 1, fontWeight: 600, color: INK }} noWrap>
                  {r.hostname} <span style={{ color: MUTED, fontWeight: 400 }}>now {r.eid}{needsMakeResource(r) ? ', stand-alone' : ''}</span>
                </Typography>
                <Typography variant="body2" color="text.secondary">resource 1.</Typography>
                <TextField size="small" value={ids[r.key] ?? ''} sx={{ width: 110 }}
                  onChange={(e) => setIds((prev) => ({ ...prev, [r.key]: e.target.value.trim() }))}
                  error={!!problems[r.key]} helperText={problems[r.key] || ' '} inputProps={{ inputMode: 'numeric' }} />
              </Box>
            ))}
          </Box>
        )}
        {target && standalone.length > 0 && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            {standalone.map((r) => r.hostname).join(', ')} will be turned from &apos;both&apos; mode into a resource of
            realm {target.realm}: refused if anything is joined to it, and back to &apos;both&apos; if the manager
            isn&apos;t reached within 5 minutes.
          </Alert>
        )}

        <Typography sx={{ fontSize: 13, color: MUTED }}>
          Each LANforge gets <b>setup.sh</b>, <b>agent/</b> and <b>lf-scripts/</b> in ~/cluster_lf and runs
          {' '}<b>setup.sh agent</b>: the same checks and steps as installing by hand. Anything missing is shown in its log.
          It then creates the Aux mgt station on the management network.
        </Typography>

        {!capability?.available && <Alert severity="warning" sx={{ mt: 2 }}>{capability?.reason || 'Installing is not available.'}</Alert>}
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button
          variant="contained"
          disabled={busy || !capability?.available || !user.trim() || !password
            || resources.some((r) => problems[r.key])}
          onClick={() => onConfirm({ user: user.trim(), password, network, realm: target ? target.realm : null,
            ids: target ? Object.fromEntries(resources.map((r) => [r.key, Number(ids[r.key])])) : {} })}
          startIcon={busy ? <CircularProgress size={14} color="inherit" /> : null}
        >
          Install
        </Button>
      </DialogActions>
    </Dialog>
  )
}
