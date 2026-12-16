import { useEffect, useMemo, useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import FormControlLabel from '@mui/material/FormControlLabel'
import MenuItem from '@mui/material/MenuItem'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'

import { realmColor, typeLabel } from '../lib/status.js'
import SshFields from './SshFields.jsx'

const cell = { py: 0.75, px: 1.25, verticalAlign: 'middle' }

/** A resource ID for each LANforge: its own if it is free on the manager, else the lowest free one. */
function suggestIds(boxes, mgr) {
  if (!mgr) return {}
  const used = new Set(mgr.used_ids || [])
  if (mgr.resource) used.add(mgr.resource)
  used.add(1)
  const out = {}
  const taken = new Set()
  // already-joined ones keep their IDs first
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
  if (!mine && (mgr.used_ids || []).includes(n)) return `taken on ${mgr.hostname || mgr.ip}`
  return null
}

/**
 * Cluster the selected LANforges into one manager: each becomes a resource in the manager's
 * realm with its own ID (lfconfig over SSH, then LANforge restarts there).
 */
export default function ClusterDialog({ open, boxes, managers, onCancel, onConfirm, busy, error }) {
  const choices = useMemo(() => managers.filter((m) => m.api && m.realm != null && m.realm !== 255), [managers])
  const [mgrKey, setMgrKey] = useState('')
  const [ids, setIds] = useState({})
  const [connect, setConnect] = useState(true)
  const [user, setUser] = useState('root')
  const [password, setPassword] = useState('lanforge')
  const mgr = choices.find((m) => m.key === mgrKey) || null
  const targets = boxes.filter((b) => b.key !== mgrKey)

  useEffect(() => {
    if (!open) return
    // Preselect: a selected manager, else the manager most of the selection already belongs to
    const selectedMgr = boxes.find((b) => choices.some((m) => m.key === b.key))
    const counts = {}
    boxes.forEach((b) => { if (b.manager_ip) counts[b.manager_ip] = (counts[b.manager_ip] || 0) + 1 })
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0]
    setMgrKey(selectedMgr?.key || choices.find((m) => m.ip === top)?.key || '')
    setConnect(true)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) setIds(suggestIds(targets, mgr)) }, [open, mgrKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const problems = mgr ? Object.fromEntries(targets.map((b) => [b.key, idProblem(b, ids[b.key] ?? '', mgr, ids)])) : {}
  const blocked = targets.filter((b) => b.kind === 'manager' && b.members?.length)
  const ok = mgr && targets.length && !blocked.length && Object.values(problems).every((p) => !p)

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 600 }}>
        Cluster {targets.length} LANforge{targets.length === 1 ? '' : 's'}
        <Typography variant="body2" color="text.secondary">They become resources of the manager you pick, in its realm.</Typography>
      </DialogTitle>
      <DialogContent dividers>
        <TextField select fullWidth size="small" label="Manager" value={mgrKey} onChange={(e) => setMgrKey(e.target.value)}
          sx={{ mb: 2 }} helperText={choices.length ? '' : 'No manager with a working API found (realm 255 never clusters)'}>
          {choices.map((m) => (
            <MenuItem key={m.key} value={m.key}>
              <Box component="span" sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: realmColor(m.realm), mr: 1, display: 'inline-block' }} />
              {m.hostname || m.ip}&nbsp;
              <Typography component="span" variant="caption" color="text.secondary">
                {m.ip} · realm {m.realm} · {m.members.length} joined
              </Typography>
            </MenuItem>
          ))}
        </TextField>

        {mgr && (
          <Table size="small" sx={{ mb: 2 }}>
            <TableHead>
              <TableRow>
                <TableCell sx={cell}>LANforge</TableCell>
                <TableCell sx={cell}>Now</TableCell>
                <TableCell sx={{ ...cell, width: 150 }}>Resource ID in realm {mgr.realm}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {targets.map((b) => (
                <TableRow key={b.key}>
                  <TableCell sx={cell}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{b.hostname || b.ip}</Typography>
                    <Typography variant="caption" color="text.secondary">{b.ip}</Typography>
                  </TableCell>
                  <TableCell sx={cell}>
                    <Typography variant="body2">{typeLabel(b)} · realm {b.realm ?? '?'}{b.resource != null ? ` · ID ${b.resource}` : ''}</Typography>
                    {b.kind === 'manager' && b.members?.length > 0 && (
                      <Typography variant="caption" color="error">Manages {b.members.length} LANforge(s): move them first</Typography>
                    )}
                    {b.manager_ip === mgr.ip && b.joined && <Typography variant="caption" color="success.main">Already joined here</Typography>}
                  </TableCell>
                  <TableCell sx={cell}>
                    <TextField size="small" value={ids[b.key] ?? ''} onChange={(e) => setIds((p) => ({ ...p, [b.key]: e.target.value }))}
                      error={!!problems[b.key]} helperText={problems[b.key] || ' '} sx={{ width: 130 }}
                      inputProps={{ inputMode: 'numeric' }} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        <FormControlLabel
          control={<Checkbox checked={connect} onChange={(e) => setConnect(e.target.checked)} />}
          label={<><b>Dial the manager</b> (lfconfig connect_mgr = {mgr?.ip || 'manager IP'})</>}
        />
        <Typography variant="body2" color="text.secondary" sx={{ ml: 4, mt: -0.5, mb: 2 }}>
          Each resource connects to the manager itself instead of waiting for its broadcast. Needed without eth0
          (most access points don't pass broadcasts on to Wi-Fi) and when it's on another subnet.
        </Typography>

        <SshFields user={user} password={password} onUser={setUser} onPassword={setPassword} />

        <Alert severity="info" sx={{ mt: 2 }}>
          On each LANforge: lfconfig sets <b>mode resource</b>, <b>realm {mgr?.realm ?? '…'}</b> and its ID, then LANforge
          restarts there (about a minute; its Wi-Fi reconnects). It must be able to reach the manager: if it is on
          another network, use <b>Network</b> first to move its Aux mgt station to one that does.
        </Alert>
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="contained" disabled={busy || !ok}
          onClick={() => onConfirm({ manager: mgr.key, targets: targets.map((b) => b.key),
            ids: Object.fromEntries(targets.map((b) => [b.key, Number(ids[b.key])])), connect_mgr: connect, user, password })}>
          Cluster {targets.length}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
