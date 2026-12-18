import { useEffect, useMemo, useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import Collapse from '@mui/material/Collapse'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import FormControlLabel from '@mui/material/FormControlLabel'
import MenuItem from '@mui/material/MenuItem'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'

import { realmColor } from '../lib/status.js'
import { INK, MUTED } from '../lib/ui.js'

/** A resource ID for each LANforge: its own if it is free on the manager, else the lowest free one. */
function suggestIds(boxes, mgr) {
  if (!mgr) return {}
  const used = new Set(mgr.used_ids || [])
  if (mgr.resource) used.add(mgr.resource)
  used.add(1)
  const out = {}
  const taken = new Set()
  const mine = (b) => b.manager_ip === mgr.ip && b.realm === mgr.realm && b.resource
  for (const b of boxes.filter(mine)) { out[b.key] = b.resource; taken.add(b.resource) }
  for (const b of boxes.filter((x) => !mine(x))) {
    let id = b.resource && b.resource >= 2 && !used.has(b.resource) && !taken.has(b.resource) ? b.resource : null
    for (let n = 2; id == null && n <= 511; n += 1) if (!used.has(n) && !taken.has(n)) id = n
    out[b.key] = id
    taken.add(id)
  }
  return out
}

function idProblem(box, value, mgr, ids) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 2 || n > 511) return '2-511'
  if (Object.entries(ids).some(([k, v]) => k !== box.key && Number(v) === n)) return 'used twice'
  const mine = box.manager_ip === mgr.ip && box.realm === mgr.realm && box.resource === n
  if (!mine && (mgr.used_ids || []).includes(n)) return 'taken'
  return null
}

const Dot = ({ realm }) => (
  <Box component="span" sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: realmColor(realm), mr: 1, display: 'inline-block', flexShrink: 0 }} />
)

/** Make the chosen LANforges resources of one manager (lfconfig over SSH; LANforge restarts on each). */
export default function ClusterDialog({ open, boxes, managers, onCancel, onConfirm, busy, error }) {
  const choices = useMemo(() => managers.filter((m) => m.api && m.realm != null && m.realm !== 255), [managers])
  const [mgrKey, setMgrKey] = useState('')
  const [ids, setIds] = useState({})
  const [connect, setConnect] = useState(true)
  const [advanced, setAdvanced] = useState(false)
  const mgr = choices.find((m) => m.key === mgrKey) || null
  const targets = boxes.filter((b) => b.key !== mgrKey)

  useEffect(() => {
    if (!open) return
    const selectedMgr = boxes.find((b) => choices.some((m) => m.key === b.key))
    const counts = {}
    boxes.forEach((b) => { if (b.manager_ip) counts[b.manager_ip] = (counts[b.manager_ip] || 0) + 1 })
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0]
    setMgrKey(selectedMgr?.key || choices.find((m) => m.ip === top)?.key || (choices.length === 1 ? choices[0].key : ''))
    setConnect(true)
    setAdvanced(false)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) setIds(suggestIds(targets, mgr)) }, [open, mgrKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const problems = mgr ? Object.fromEntries(targets.map((b) => [b.key, idProblem(b, ids[b.key] ?? '', mgr, ids)])) : {}
  const blocked = targets.filter((b) => b.kind === 'manager' && b.members?.length)
  const ok = mgr && targets.length && !blocked.length && Object.values(problems).every((p) => !p)
  const badIds = Object.values(problems).some(Boolean)

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 700, pb: 1 }}>Cluster {targets.length} LANforge{targets.length === 1 ? '' : 's'}</DialogTitle>
      <DialogContent sx={{ pt: '8px !important' }}>
        <TextField select fullWidth size="small" label="Join manager" value={mgrKey} onChange={(e) => setMgrKey(e.target.value)}
          helperText={choices.length ? ' ' : 'No manager found (realm 255 never clusters)'}>
          {choices.map((m) => (
            <MenuItem key={m.key} value={m.key}>
              <Dot realm={m.realm} />{m.hostname || m.ip}&nbsp;
              <Typography component="span" variant="caption" color="text.secondary">realm {m.realm} · {m.ip}</Typography>
            </MenuItem>
          ))}
        </TextField>

        <Typography sx={{ fontSize: 13, color: MUTED, mb: 1.5 }}>
          {targets.map((b) => b.hostname || b.ip).join(', ')}
          {mgr && <> {targets.length === 1 ? 'becomes a resource' : 'become resources'} in realm <b style={{ color: INK }}>{mgr.realm}</b>.
            LANforge restarts on each (about a minute).</>}
        </Typography>

        {blocked.length > 0 && (
          <Alert severity="error" sx={{ mb: 1.5 }}>
            {blocked.map((b) => b.hostname || b.ip).join(', ')} still manage{blocked.length === 1 ? 's' : ''} other LANforges: move them first.
          </Alert>
        )}
        {badIds && !advanced && <Alert severity="warning" sx={{ mb: 1.5 }}>A resource ID needs fixing: open Advanced.</Alert>}

        <Button size="small" onClick={() => setAdvanced((v) => !v)} sx={{ px: 0.5 }}>
          {advanced ? 'Hide advanced' : 'Advanced: resource IDs, dialing'}
        </Button>
        <Collapse in={advanced}>
          <Box sx={{ mt: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
            {mgr && targets.map((b) => (
              <Box key={b.key} sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <Typography sx={{ flex: 1, fontSize: 13, fontWeight: 600, color: INK }} noWrap>{b.hostname || b.ip}</Typography>
                <TextField size="small" label="Resource ID" value={ids[b.key] ?? ''} sx={{ width: 120 }}
                  onChange={(e) => setIds((p) => ({ ...p, [b.key]: e.target.value }))}
                  error={!!problems[b.key]} helperText={problems[b.key] || ''} inputProps={{ inputMode: 'numeric' }} />
              </Box>
            ))}
            <FormControlLabel
              control={<Checkbox size="small" checked={connect} onChange={(e) => setConnect(e.target.checked)} />}
              label={<Typography sx={{ fontSize: 13, color: INK }}>Dial the manager ({mgr?.ip || 'its IP'}): needed without eth0 or across subnets</Typography>}
            />
          </Box>
        </Collapse>
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="contained" disabled={busy || !ok}
          onClick={() => onConfirm({ manager: mgr.key, targets: targets.map((b) => b.key),
            ids: Object.fromEntries(targets.map((b) => [b.key, Number(ids[b.key])])), connect_mgr: connect })}>
          Cluster
        </Button>
      </DialogActions>
    </Dialog>
  )
}
