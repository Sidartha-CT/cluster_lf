import { useEffect, useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Collapse from '@mui/material/Collapse'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'

import { INK, MUTED } from '../lib/ui.js'

const HELP = {
  both: 'Its own manager, and resource 1 of it: stand-alone.',
  resource: 'Joins the manager of its realm.',
  manager: 'Manager only: no ports of its own.',
}

/** Change setup type, realm and resource ID with lfconfig. */
export default function ModeDialog({ open, boxes, onCancel, onConfirm, busy, error }) {
  const [mode, setMode] = useState('resource')
  const [realm, setRealm] = useState('')
  const [ids, setIds] = useState({})
  const [mgr, setMgr] = useState('')
  const [advanced, setAdvanced] = useState(false)

  useEffect(() => {
    if (!open) return
    const realms = [...new Set(boxes.map((b) => b.realm))]
    setRealm(realms.length === 1 && realms[0] != null ? String(realms[0]) : '')
    setMode(boxes.every((b) => b.kind === 'resource') ? 'both' : 'resource')
    setMgr(boxes.length === 1 ? boxes[0].connect_mgr || '' : '')
    setAdvanced(false)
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
  const idsOk = mode === 'manager' || boxes.every((b) => idOk(ids[b.key]))
  const ok = realmOk && !dupIds && !oneManager && !(mode === 'resource' && managers.length) && idsOk
  const problem = (managers.length > 0 && mode === 'resource' && `${managers.map((b) => b.hostname || b.ip).join(', ')} manage other LANforges: move them first.`)
    || (oneManager && 'One manager per realm: set one LANforge at a time, or use realm 255.')
    || (dupIds && 'Two resources would get the same ID.')
    || (!idsOk && !advanced && 'A resource ID needs fixing: open Advanced.')

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ fontWeight: 700, pb: 1 }}>Set type</DialogTitle>
      <DialogContent sx={{ pt: '8px !important' }}>
        <Typography sx={{ fontSize: 13, color: MUTED, mb: 1.5 }}>{boxes.map((b) => b.hostname || b.ip).join(', ')}</Typography>
        <ToggleButtonGroup exclusive fullWidth size="small" color="primary" value={mode} onChange={(_, v) => v && setMode(v)}>
          <ToggleButton value="both">Both</ToggleButton>
          <ToggleButton value="resource">Resource</ToggleButton>
          <ToggleButton value="manager">Manager</ToggleButton>
        </ToggleButtonGroup>
        <Typography sx={{ fontSize: 12.5, color: MUTED, mt: 0.75, mb: 2 }}>{HELP[mode]}</Typography>

        <TextField size="small" label="Realm" value={realm} onChange={(e) => setRealm(e.target.value)} sx={{ width: 120 }}
          error={!!realm && !realmOk} helperText={realm && !realmOk ? '1-255' : r === 255 ? 'never clusters' : ' '} />

        {mode !== 'manager' && (
          <Box>
            <Button size="small" onClick={() => setAdvanced((v) => !v)} sx={{ px: 0.5 }}>
              {advanced ? 'Hide advanced' : `Advanced: resource ID${mode === 'resource' ? ', manager IP' : ''}`}
            </Button>
            <Collapse in={advanced}>
              <Box sx={{ mt: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
                {boxes.map((b) => (
                  <Box key={b.key} sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                    <Typography sx={{ flex: 1, fontSize: 13, fontWeight: 600, color: INK }} noWrap>{b.hostname || b.ip}</Typography>
                    <TextField size="small" label="Resource ID" value={ids[b.key] ?? ''} sx={{ width: 110 }}
                      onChange={(e) => setIds((p) => ({ ...p, [b.key]: e.target.value }))} error={!idOk(ids[b.key])} />
                  </Box>
                ))}
                {mode === 'resource' && (
                  <TextField size="small" label="Manager IP to dial (optional)" value={mgr} onChange={(e) => setMgr(e.target.value.trim())}
                    helperText="Empty keeps the current one" />
                )}
              </Box>
            </Collapse>
          </Box>
        )}
        {problem && <Alert severity="warning" sx={{ mt: 1.5 }}>{problem}</Alert>}
        {error && <Alert severity="error" sx={{ mt: 1.5 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="contained" disabled={busy || !ok}
          onClick={() => onConfirm({ targets: boxes.map((b) => b.key), mode, realm: r, connect_mgr: mode === 'resource' ? mgr : '',
            ids: Object.fromEntries(boxes.map((b) => [b.key, Number(ids[b.key])])) })}>
          Apply
        </Button>
      </DialogActions>
    </Dialog>
  )
}
