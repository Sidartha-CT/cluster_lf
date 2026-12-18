import { useEffect, useState } from 'react'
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
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'

import { setAgentNetwork } from '../lib/api.js'

const SECURITIES = ['wpa2', 'wpa3', 'wpa', 'open']
const netText = (n) => (n ? `${n.ssid} (${n.security || 'open'}${n.radio && n.radio !== 'auto' ? `, ${n.radio}` : ''})` : 'none')

/**
 * The network a LANforge's agent uses at boot for its Aux mgt station (its default network),
 * and the fallback it tries when that one does not connect. A confirmed Move sets it too.
 * Saving does not move the station now: it is used at the next boot, or when the station is lost.
 */
export default function BootNetworkDialog({ box, duts, onClose, onSaved }) {
  const cfg = box?.agent?.config || {}
  const [source, setSource] = useState('saved')
  const [network, setNetwork] = useState('')
  const [ssid, setSsid] = useState('')
  const [password, setPassword] = useState('')
  const [security, setSecurity] = useState('wpa2')
  const [radio, setRadio] = useState('auto')
  const [keepFallback, setKeepFallback] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!box) return
    setSource(duts.length ? 'saved' : 'custom')
    setNetwork('')
    setSsid(''); setPassword(''); setSecurity('wpa2')
    setRadio('auto'); setKeepFallback(true); setError(null)
  }, [box, duts.length])

  if (!box) return null
  const radios = Object.values(box.agent?.radios || {}).map((r) => r.name).filter((n) => n.startsWith('wiphy')).sort()
  const customOk = ssid.trim() && (security === 'open' || (password.length >= 8 && password.length <= 63))
  const ok = source === 'saved' ? !!network : customOk

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const body = { key: box.key, radio, keep_fallback: keepFallback }
      if (source === 'saved') body.network = network
      else Object.assign(body, { ssid: ssid.trim(), password, security })
      await setAgentNetwork(body)
      onSaved()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth onClick={(e) => e.stopPropagation()}>
      <DialogTitle sx={{ fontWeight: 600 }}>
        Boot network · {box.hostname || box.ip}
        <Typography variant="body2" color="text.secondary">
          Default: <b>{netText(cfg.default_station)}</b> · Fallback: {netText(cfg.fallback_station)}
        </Typography>
      </DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" sx={{ mb: 2 }}>
          At boot the agent puts its Aux mgt station on the default network, and on the fallback if that one
          does not connect. A successful <b>Move</b> makes the moved-to network the default. Saving here does not
          move the station now.
        </Typography>
        <ToggleButtonGroup exclusive size="small" color="primary" value={source} onChange={(_, v) => v && setSource(v)} sx={{ mb: 2 }}>
          <ToggleButton value="saved" disabled={!duts.length} sx={{ textTransform: 'none' }}>Saved network</ToggleButton>
          <ToggleButton value="custom" sx={{ textTransform: 'none' }}>Enter SSID</ToggleButton>
        </ToggleButtonGroup>
        {source === 'saved' ? (
          <TextField select fullWidth size="small" label="Network" value={network} onChange={(e) => setNetwork(e.target.value)} sx={{ mb: 2 }}>
            {duts.map((d) => <MenuItem key={d.name} value={d.name}>{d.name} · {d.ssid} ({d.security})</MenuItem>)}
          </TextField>
        ) : (
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 120px', gap: 1.5, mb: 2 }}>
            <TextField size="small" label="SSID" value={ssid} onChange={(e) => setSsid(e.target.value)} inputProps={{ maxLength: 32 }} />
            <TextField size="small" label="Password" type="password" value={password} disabled={security === 'open'}
              onChange={(e) => setPassword(e.target.value)}
              error={security !== 'open' && password.length > 0 && (password.length < 8 || password.length > 63)}
              helperText={security !== 'open' ? '8-63 characters' : ' '} />
            <TextField select size="small" label="Security" value={security} onChange={(e) => setSecurity(e.target.value)}>
              {SECURITIES.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
            </TextField>
          </Box>
        )}
        <TextField select size="small" label="Radio" value={radio} onChange={(e) => setRadio(e.target.value)} sx={{ width: 200 }}>
          <MenuItem value="auto">auto (best free radio)</MenuItem>
          {radios.map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}
        </TextField>
        <Box>
          <FormControlLabel control={<Checkbox checked={keepFallback} onChange={(e) => setKeepFallback(e.target.checked)} />}
            label={<Typography variant="body2">Keep {cfg.default_station?.ssid || 'the current default'} as the fallback</Typography>} />
        </Box>
        {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !ok} onClick={save}>Save</Button>
      </DialogActions>
    </Dialog>
  )
}
