import { useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import FormControlLabel from '@mui/material/FormControlLabel'
import Switch from '@mui/material/Switch'

const COLORS = { error: '#C62828', warning: '#E65100', debug: '#888' }

/** The step-by-step log of an agent job (boot or switch) or of an install. */
export default function JobLogDialog({ title, steps, showDetailsToggle, onClose }) {
  const [details, setDetails] = useState(false)
  const shown = (steps || []).filter((s) => details || s.level !== 'debug')
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{title}</DialogTitle>
      <DialogContent dividers>
        <Box component="pre" sx={{ m: 0, fontSize: 12, lineHeight: 1.6, whiteSpace: 'pre-wrap', fontFamily: 'ui-monospace, monospace', color: '#1F2937' }}>
          {shown.map((s, i) => (
            <Box key={i} component="div" sx={{ color: COLORS[s.level] || 'inherit' }}>
              {new Date(s.time * 1000).toLocaleTimeString()}  {s.msg}
            </Box>
          ))}
          {!shown.length && 'Nothing logged yet.'}
        </Box>
      </DialogContent>
      <DialogActions>
        {showDetailsToggle && (
          <FormControlLabel
            control={<Switch size="small" checked={details} onChange={(e) => setDetails(e.target.checked)} />}
            label="Show create_station.py output"
            sx={{ mr: 'auto', ml: 1 }}
          />
        )}
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  )
}
