import { useEffect, useMemo, useState } from 'react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import MenuItem from '@mui/material/MenuItem'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'

import { bandLabel, compatibleRadios } from '../lib/radioChoice.js'

const cell = { py: 0.75, px: 1.25, verticalAlign: 'middle' }

/**
 * Confirm moving the selected LANforges' management station onto the DUT, choosing the
 * radio per LANforge (best compatible radio preselected, same rules as the Manager WebUI).
 */
export default function SwitchDialog({ open, dut, resources, onCancel, onConfirm, busy }) {
  const options = useMemo(
    () => Object.fromEntries(resources.map((r) => [r.key, compatibleRadios(r.agent, dut)])),
    [resources, dut],
  )
  const [choice, setChoice] = useState({})
  useEffect(() => {
    if (open) setChoice(Object.fromEntries(resources.map((r) => [r.key, options[r.key]?.[0]?.name || ''])))
  }, [open, resources, options])

  if (!dut) return null
  const ready = resources.filter((r) => choice[r.key])
  const missing = resources.filter((r) => !options[r.key]?.length)

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 600 }}>
        Move management to {dut.name}
        <Typography variant="body2" color="text.secondary">
          {dut.ssid} · {dut.security.toUpperCase()} · {dut.bands.map(bandLabel).join(', ')}
        </Typography>
      </DialogTitle>
      <DialogContent dividers sx={{ p: 0 }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={cell}>LANforge</TableCell>
              <TableCell sx={cell}>Now on</TableCell>
              <TableCell sx={{ ...cell, width: 260 }}>New station on radio</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {resources.map((r) => {
              const radios = options[r.key] || []
              const chosen = radios.find((x) => x.name === choice[r.key])
              return (
                <TableRow key={r.key}>
                  <TableCell sx={cell}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{r.hostname || r.ip}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.ip} · realm {r.realm ?? '?'}{r.resource != null ? ` · ID ${r.resource}` : ''}</Typography>
                  </TableCell>
                  <TableCell sx={cell}>
                    <Typography variant="body2">{r.agent?.mgmt_station?.ssid || '-'}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.agent?.mgmt_station?.radio || ''}</Typography>
                  </TableCell>
                  <TableCell sx={cell}>
                    {radios.length ? (
                      <>
                        <TextField
                          select
                          size="small"
                          fullWidth
                          value={choice[r.key] || ''}
                          onChange={(e) => setChoice((c) => ({ ...c, [r.key]: e.target.value }))}
                        >
                          {radios.map((x) => (
                            <MenuItem key={x.eid} value={x.name}>
                              {x.name}&nbsp;
                              <Typography component="span" variant="caption" color="text.secondary">
                                {x.bands}{x.isMgmtRadio ? ' · management radio' : ''}
                              </Typography>
                            </MenuItem>
                          ))}
                        </TextField>
                        {chosen?.isMgmtRadio && (
                          <Typography variant="caption" color="warning.main">Shares the current management radio</Typography>
                        )}
                      </>
                    ) : (
                      <Typography variant="body2" color="error">No free {dut.bands.map(bandLabel).join('/')} radio</Typography>
                    )}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        <Alert severity="info" sx={{ m: 2 }}>
          Each LANforge creates the new station, waits for its IP, moves Aux mgt onto it and parks the old
          station. It then waits up to 10 minutes to reach its manager over the new network: move the manager
          there in that time. If it can't, it switches back to the old station by itself.
          {missing.length > 0 && ` ${missing.length} LANforge${missing.length === 1 ? '' : 's'} without a usable radio will be skipped.`}
        </Alert>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button
          variant="contained"
          disabled={busy || !ready.length}
          onClick={() => onConfirm(ready.map((r) => ({ key: r.key, ip: r.ip, radio: choice[r.key] })))}
        >
          Move {ready.length} LANforge{ready.length === 1 ? '' : 's'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
