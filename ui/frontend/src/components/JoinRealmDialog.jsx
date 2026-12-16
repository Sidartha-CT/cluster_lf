import { useEffect, useMemo, useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import MenuItem from '@mui/material/MenuItem'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'

import Checkbox from '@mui/material/Checkbox'
import FormControlLabel from '@mui/material/FormControlLabel'

import { idProblem, joinableManagers, needsMakeResource, suggestIds, unchangedIn } from '../lib/realm.js'
import { INK, LINE, MUTED } from '../lib/ui.js'

const TIMEOUTS = [[180, '3 minutes'], [300, '5 minutes'], [600, '10 minutes']]

/**
 * Move the selected LANforges (with a ready lf-auxmgt agent) into another manager's realm.
 * Each agent saves the realm and resource ID, runs lfconfig, restarts LANforge and waits for
 * the new manager; if it doesn't show up in time, it goes back to its old realm by itself.
 */
export default function JoinRealmDialog({ open, resources, managers, onCancel, onConfirm, busy }) {
  const targets = useMemo(() => joinableManagers(managers), [managers])
  const [targetIp, setTargetIp] = useState('')
  const [allowMode, setAllowMode] = useState(false)
  const [ids, setIds] = useState({})
  const [timeout, setTimeoutSec] = useState(300)
  const target = targets.find((m) => m.ip === targetIp) || null

  useEffect(() => {
    if (open) {
      setTargetIp((ip) => (targets.some((m) => m.ip === ip) ? ip : ''))
      setAllowMode(false)
    }
  }, [open, targets])
  useEffect(() => {
    if (open) setIds(suggestIds(resources, target))
  }, [open, resources, target]) // eslint-disable-line react-hooks/exhaustive-deps

  const problems = Object.fromEntries(resources.map((r) => [r.key, idProblem(r, ids[r.key] ?? '', target, ids)]))
  const unchanged = (r) => unchangedIn(r, target, ids[r.key])
  const toSend = resources.filter((r) => !unchanged(r))
  const standalone = resources.filter(needsMakeResource)
  const ok = target && toSend.length > 0 && resources.every((r) => !problems[r.key]) && (!standalone.length || allowMode)

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 600 }}>
        Join realm
        <Typography variant="body2" color="text.secondary">
          Move {resources.length} LANforge{resources.length === 1 ? '' : 's'} to another manager
        </Typography>
      </DialogTitle>
      <DialogContent dividers>
        <TextField
          select fullWidth size="small" label="Join this manager" value={targetIp}
          onChange={(e) => setTargetIp(e.target.value)} SelectProps={{ displayEmpty: true }}
          InputLabelProps={{ shrink: true }} sx={{ mb: 2 }}
        >
          <MenuItem value=""><em>Select a manager</em></MenuItem>
          {targets.map((m) => (
            <MenuItem key={m.ip} value={m.ip}>
              Realm {m.realm}&nbsp;·&nbsp;{m.hostname || m.ip}&nbsp;
              <Typography component="span" variant="caption" color="text.secondary">
                {m.ip} · {m.resources.length} resource{m.resources.length === 1 ? '' : 's'}
              </Typography>
            </MenuItem>
          ))}
        </TextField>

        {target && (
          <>
            <Typography variant="caption" sx={{ color: MUTED, fontWeight: 600, letterSpacing: 0.4 }}>
              NEW RESOURCE ID IN REALM {target.realm}
            </Typography>
            <Box sx={{ mt: 1, mb: 2, border: 1, borderColor: LINE, borderRadius: 2 }}>
              {resources.map((r, i) => (
                <Box key={r.key} sx={{ display: 'flex', alignItems: 'center', gap: 2, px: 1.5, py: 1,
                  borderTop: i ? 1 : 0, borderColor: LINE }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600, color: INK }} noWrap>{r.hostname}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      now {r.eid} in realm {managers.find((m) => m.ip === r.managerIp)?.realm ?? '?'}
                      {needsMakeResource(r) ? ' · stand-alone' : ''} · {r.ip}
                    </Typography>
                  </Box>
                  <Typography variant="body2" color="text.secondary">1.</Typography>
                  <TextField
                    size="small" value={ids[r.key] ?? ''} sx={{ width: 120 }}
                    onChange={(e) => setIds((prev) => ({ ...prev, [r.key]: e.target.value.trim() }))}
                    error={!!problems[r.key]} helperText={problems[r.key] || (unchanged(r) ? 'No change' : ' ')}
                    inputProps={{ inputMode: 'numeric' }}
                  />
                </Box>
              ))}
            </Box>
            <TextField
              select size="small" label="Go back if the manager isn't reached within" value={timeout}
              onChange={(e) => setTimeoutSec(Number(e.target.value))} sx={{ width: 300, mb: 2 }}
            >
              {TIMEOUTS.map(([s, label]) => <MenuItem key={s} value={s}>{label}</MenuItem>)}
            </TextField>
            {standalone.length > 0 && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                <FormControlLabel
                  control={<Checkbox size="small" checked={allowMode} onChange={(e) => setAllowMode(e.target.checked)} />}
                  label={<b>Turn {standalone.length} stand-alone LANforge{standalone.length === 1 ? '' : 's'} into resources</b>}
                />
                <Typography variant="body2">
                  {standalone.map((r) => r.hostname).join(', ')} {standalone.length === 1 ? 'is' : 'are'} in &apos;both&apos; mode
                  (its own manager). Each is refused if anything is joined to it, and goes back to &apos;both&apos; mode
                  if the new manager isn&apos;t reached in time.
                </Typography>
              </Alert>
            )}
          </>
        )}

        <Alert severity="info">
          Each LANforge changes its realm and resource ID, restarts LANforge and creates its management station
          again. It finds the new manager by broadcast, so it must be on the same network as that manager: join the
          realm first, then use Move to network. If the manager doesn&apos;t see it in time, it goes back to its old
          realm and ID by itself.
        </Alert>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button
          variant="contained" disabled={busy || !ok}
          onClick={() => onConfirm(toSend.map((r) => ({ key: r.key, ip: r.ip, realm: target.realm, resource: Number(ids[r.key]),
            make_resource: needsMakeResource(r) })), timeout)}
        >
          Join realm {target ? target.realm : ''}{toSend.length ? ` (${toSend.length})` : ''}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
