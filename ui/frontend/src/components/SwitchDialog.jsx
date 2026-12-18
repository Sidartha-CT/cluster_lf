import { useEffect, useMemo, useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Collapse from '@mui/material/Collapse'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import MenuItem from '@mui/material/MenuItem'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'

import { bandLabel, compatibleRadios } from '../lib/radioChoice.js'
import { INK, MUTED } from '../lib/ui.js'

/**
 * Move the Aux mgt station of the chosen LANforges to a saved network. The best free radio is
 * picked for each; Advanced shows the choice.
 */
export default function SwitchDialog({ open, duts, dutName, onDut, onManageNetworks, resources, onCancel, onConfirm, busy }) {
  const dut = duts.find((d) => d.name === dutName) || null
  const options = useMemo(
    () => Object.fromEntries(resources.map((r) => [r.key, dut ? compatibleRadios(r.agent, dut) : []])),
    [resources, dut],
  )
  const [choice, setChoice] = useState({})
  const [advanced, setAdvanced] = useState(false)
  useEffect(() => {
    if (open) setChoice(Object.fromEntries(resources.map((r) => [r.key, options[r.key]?.[0]?.name || ''])))
  }, [open, resources, options])
  useEffect(() => { if (open) setAdvanced(false) }, [open])

  const ready = resources.filter((r) => choice[r.key])
  const missing = dut ? resources.filter((r) => !options[r.key]?.length) : []

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 700, pb: 1 }}>Move to network</DialogTitle>
      <DialogContent sx={{ pt: '8px !important' }}>
        <Typography sx={{ fontSize: 13, color: MUTED, mb: 2 }}>{resources.map((r) => r.hostname || r.ip).join(', ')}</Typography>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
          <TextField select fullWidth size="small" label="Network" value={dut ? dut.name : ''} onChange={(e) => onDut(e.target.value)}
            SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}
            helperText={dut ? `${dut.ssid} · ${dut.security.toUpperCase()} · ${dut.bands.map(bandLabel).join(', ')}` : ' '}>
            <MenuItem value="" disabled><em>{duts.length ? 'Pick a network' : 'No saved networks yet'}</em></MenuItem>
            {duts.map((d) => <MenuItem key={d.name} value={d.name}>{d.name}</MenuItem>)}
          </TextField>
          <Button onClick={onManageNetworks} sx={{ whiteSpace: 'nowrap', height: 40 }}>{duts.length ? 'Edit networks' : 'Add network'}</Button>
        </Box>

        {dut && (
          <>
            <Typography sx={{ fontSize: 12.5, color: MUTED, mt: 0.5 }}>
              Each one joins the network, moves Aux mgt there and waits up to 10 minutes to reach its manager.
              If it can't, it goes back by itself.
            </Typography>
            {missing.length > 0 && (
              <Alert severity="warning" sx={{ mt: 1.5 }}>
                No free {dut.bands.map(bandLabel).join('/')} radio on {missing.map((r) => r.hostname || r.ip).join(', ')}: skipped.
              </Alert>
            )}
            <Button size="small" onClick={() => setAdvanced((v) => !v)} sx={{ px: 0.5, mt: 1 }}>
              {advanced ? 'Hide radios' : 'Advanced: choose radios'}
            </Button>
            <Collapse in={advanced}>
              <Box sx={{ mt: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
                {resources.map((r) => {
                  const radios = options[r.key] || []
                  return (
                    <Box key={r.key} sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography sx={{ fontSize: 13, fontWeight: 600, color: INK }} noWrap>{r.hostname || r.ip}</Typography>
                        <Typography sx={{ fontSize: 11.5, color: MUTED }} noWrap>now {r.agent?.mgmt_station?.ssid || '-'} on {r.agent?.mgmt_station?.radio || '-'}</Typography>
                      </Box>
                      {radios.length ? (
                        <TextField select size="small" value={choice[r.key] || ''} sx={{ width: 220 }}
                          onChange={(e) => setChoice((c) => ({ ...c, [r.key]: e.target.value }))}>
                          {radios.map((x) => (
                            <MenuItem key={x.eid} value={x.name}>
                              {x.name}&nbsp;<Typography component="span" variant="caption" color="text.secondary">{x.bands}{x.isMgmtRadio ? ' · current' : ''}</Typography>
                            </MenuItem>
                          ))}
                        </TextField>
                      ) : <Typography sx={{ fontSize: 12.5, color: 'error.main' }}>no usable radio</Typography>}
                    </Box>
                  )
                })}
              </Box>
            </Collapse>
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="contained" disabled={busy || !dut || !ready.length}
          onClick={() => onConfirm(ready.map((r) => ({ key: r.key, ip: r.ip, radio: choice[r.key] })))}>
          Move {ready.length || ''}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
