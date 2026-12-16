import { useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'

import { shortVersion } from '../lib/status.js'
import { INK, LINE, MUTED } from '../lib/ui.js'
import ResourceCard from './ResourceCard.jsx'

/** A manager (highlighted header) and its resource LANforges as cards. */
export default function ClusterSection({ manager, stateOf, hasLog, selected, onToggle, onSelectMany, onShowLog }) {
  const [showOffline, setShowOffline] = useState(false)
  const online = manager.resources.filter((r) => !r.phantom)
  const offline = manager.resources.filter((r) => r.phantom)
  const shown = showOffline ? manager.resources : online
  const agents = online.filter((r) => r.agent).length
  const selectable = online.filter((r) => stateOf(r).action)
  const allSelected = selectable.length > 0 && selectable.every((r) => selected.has(r.key))

  return (
    <Paper elevation={0} sx={{ border: 1, borderColor: LINE, borderRadius: 3, overflow: 'hidden' }}>
      {/* manager */}
      <Box sx={{
        px: 2.5, py: 1.75, display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap',
        background: 'linear-gradient(90deg, #E8F1FC 0%, #F6F9FE 100%)', borderBottom: 1, borderColor: LINE,
        borderLeft: '5px solid', borderLeftColor: 'primary.main',
      }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 11, fontWeight: 700, color: 'primary.main', letterSpacing: 1, textTransform: 'uppercase' }}>
            Manager{manager.manual ? ' · added by IP' : ''}
          </Typography>
          <Typography sx={{ fontSize: 18, fontWeight: 700, color: INK, lineHeight: 1.25 }}>
            {manager.hostname || manager.ip}
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
          <Chip label={`Realm ${manager.realm ?? '?'}`} size="small" color="primary" sx={{ fontWeight: 700 }} />
          <Chip label={manager.ip} size="small" variant="outlined" sx={{ color: INK, borderColor: '#C9D3E0', bgcolor: '#fff' }} />
          {manager.eid && <Chip label={`Resource ${manager.eid}`} size="small" variant="outlined" sx={{ color: INK, borderColor: '#C9D3E0', bgcolor: '#fff' }} />}
          {manager.sw_version && <Chip label={`LANforge ${shortVersion(manager.sw_version)}`} size="small" variant="outlined" sx={{ color: INK, borderColor: '#C9D3E0', bgcolor: '#fff' }} />}
        </Box>
        <Box sx={{ flex: 1 }} />
        <Typography sx={{ fontSize: 13, color: MUTED }}>
          <b style={{ color: INK }}>{online.length}</b> online
          {offline.length > 0 && <> · {offline.length} offline</>}
          {' · '}<b style={{ color: INK }}>{agents}</b> with lf-auxmgt
        </Typography>
        {selectable.length > 0 && (
          <Button size="small" variant={allSelected ? 'contained' : 'outlined'} onClick={() => onSelectMany(selectable, !allSelected)}>
            {allSelected ? 'Unselect all' : 'Select all'}
          </Button>
        )}
      </Box>

      {/* resources */}
      <Box sx={{ p: 2 }}>
        {shown.length ? (
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 1.5 }}>
            {shown.map((r) => (
              <ResourceCard
                key={r.key}
                r={r}
                state={stateOf(r)}
                selected={selected.has(r.key)}
                onToggle={onToggle}
                onShowLog={onShowLog}
                hasLog={hasLog(r)}
              />
            ))}
          </Box>
        ) : (
          <Typography sx={{ fontSize: 13, color: MUTED }}>No resource LANforge online.</Typography>
        )}
        {offline.length > 0 && (
          <Button size="small" onClick={() => setShowOffline((v) => !v)} sx={{ mt: 1, fontSize: 12 }}>
            {showOffline ? 'Hide offline' : `Show ${offline.length} offline`}
          </Button>
        )}
      </Box>
    </Paper>
  )
}
