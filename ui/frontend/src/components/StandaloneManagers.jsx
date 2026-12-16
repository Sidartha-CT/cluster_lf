import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'

import { FAINT, INK, LINE, MUTED } from '../lib/ui.js'
import ResourceCard from './ResourceCard.jsx'

/**
 * Stand-alone LANforges: managers ('both' mode) with nothing joined. Each is a card that can be
 * selected like a resource: install lf-auxmgt on it, then move it to a network or join a realm.
 * Managers whose API doesn't answer are listed small, show only.
 */
export default function StandaloneManagers({ rows, down, stateOf, hasLog, selected, onToggle, onSelectMany, onShowLog }) {
  const selectable = rows.filter((r) => stateOf(r).action)
  const allSelected = selectable.length > 0 && selectable.every((r) => selected.has(r.key))
  return (
    <Paper elevation={0} sx={{ border: 1, borderColor: LINE, borderRadius: 3, overflow: 'hidden' }}>
      <Box sx={{
        px: 2.5, py: 1.75, display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap',
        background: 'linear-gradient(90deg, #FFF4E5 0%, #FFFBF5 100%)', borderBottom: 1, borderColor: LINE,
        borderLeft: '5px solid', borderLeftColor: '#ED6C02',
      }}
      >
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontSize: 11, fontWeight: 700, color: '#B45309', letterSpacing: 1, textTransform: 'uppercase' }}>
            Stand-alone
          </Typography>
          <Typography sx={{ fontSize: 18, fontWeight: 700, color: INK, lineHeight: 1.25 }}>
            LANforges with nothing joined ({rows.length + down.length})
          </Typography>
          <Typography sx={{ fontSize: 12.5, color: MUTED }}>
            Each is its own manager (&apos;both&apos; mode). Install lf-auxmgt, then join a realm to make it a resource.
          </Typography>
        </Box>
        {selectable.length > 0 && (
          <Button variant="outlined" size="small" onClick={() => onSelectMany(selectable, !allSelected)}>
            {allSelected ? 'Unselect all' : 'Select all'}
          </Button>
        )}
      </Box>
      <Box sx={{ p: 2, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 1.5 }}>
        {rows.map((r) => (
          <ResourceCard key={r.key} r={r} state={stateOf(r)} selected={selected.has(r.key)}
            onToggle={onToggle} onShowLog={onShowLog} hasLog={hasLog(r)} />
        ))}
        {down.map((m) => (
          <Paper key={m.ip} elevation={0} sx={{ p: 1.75, borderRadius: 2.5, border: 1, borderColor: LINE, opacity: 0.65 }}>
            <Typography sx={{ fontSize: 14, fontWeight: 700, color: INK }}>{m.ip}</Typography>
            <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'primary.main' }}>Realm {m.realm ?? '?'}</Typography>
            <Typography sx={{ fontSize: 12, color: FAINT, mt: 0.5 }}>
              Answers discovery, but its API (8080) does not answer{m.manual ? ' · added by IP' : ''}
            </Typography>
          </Paper>
        ))}
      </Box>
    </Paper>
  )
}
