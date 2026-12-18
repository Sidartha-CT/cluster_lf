import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import Drawer from '@mui/material/Drawer'
import Typography from '@mui/material/Typography'

import { FAINT, INK, LINE, MUTED } from '../lib/ui.js'

const COLOR = { queued: MUTED, running: '#1565C0', done: '#2E7D32', failed: '#D32F2F' }
const LABEL = { queued: 'Queued', running: 'Running', done: 'Done', failed: 'Failed' }

const ago = (t) => {
  const s = Math.max(0, Date.now() / 1000 - t)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  return new Date(t * 1000).toLocaleTimeString()
}

function Row({ name, state, last, onLog }) {
  return (
    <Box onClick={onLog} sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.6, px: 1, mx: -1, borderRadius: 1,
      cursor: 'pointer', '&:hover': { bgcolor: '#F3F6FA' } }}>
      {state === 'running'
        ? <CircularProgress size={10} thickness={6} />
        : <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: COLOR[state] || FAINT, flexShrink: 0 }} />}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 13, fontWeight: 600, color: INK }} noWrap>{name}</Typography>
        {last && <Typography sx={{ fontSize: 11.5, color: state === 'failed' ? COLOR.failed : MUTED }} noWrap title={last}>{last}</Typography>}
      </Box>
      <Typography sx={{ fontSize: 11.5, fontWeight: 600, color: COLOR[state] || MUTED }}>{LABEL[state] || state}</Typography>
    </Box>
  )
}

/**
 * Everything started from this page: server tasks (cluster, type, install, agent) and network moves.
 * Click a row for its log.
 */
export default function ActivityDrawer({ open, onClose, tasks, jobs, nameOf, onLog, onClearDone }) {
  const moves = Object.entries(jobs).map(([key, j]) => ({ key, ...j })).sort((a, b) => (b.started || 0) - (a.started || 0))
  const empty = !tasks.length && !moves.length
  return (
    <Drawer anchor="right" open={open} onClose={onClose} PaperProps={{ sx: { width: { xs: '100%', sm: 400 } } }}>
      <Box sx={{ px: 2.5, py: 2, borderBottom: 1, borderColor: LINE, display: 'flex', alignItems: 'center' }}>
        <Typography sx={{ fontSize: 17, fontWeight: 700, color: INK, flex: 1 }}>Activity</Typography>
        {!empty && <Button size="small" onClick={onClearDone}>Clear finished</Button>}
        <Button size="small" onClick={onClose}>Close</Button>
      </Box>
      <Box sx={{ px: 2.5, py: 1.5, overflowY: 'auto' }}>
        {empty && <Typography sx={{ fontSize: 13, color: MUTED, py: 4, textAlign: 'center' }}>Nothing yet. Actions you start show up here.</Typography>}
        {moves.length > 0 && (
          <Box sx={{ mb: 2 }}>
            <Typography sx={{ fontSize: 12, fontWeight: 700, color: MUTED, textTransform: 'uppercase', letterSpacing: 0.5, mb: 0.5 }}>Network moves</Typography>
            {moves.map((j) => (
              <Row key={j.key} name={nameOf(j.key)} state={j.state} last={j.steps?.at(-1)?.msg}
                onLog={() => onLog({ type: 'job', key: j.key })} />
            ))}
          </Box>
        )}
        {tasks.map((t) => (
          <Box key={t.id} sx={{ mb: 2 }}>
            <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, mb: 0.25 }}>
              <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: INK, flex: 1 }} noWrap>{t.title}</Typography>
              <Typography sx={{ fontSize: 11.5, color: FAINT }}>{ago(t.created)}</Typography>
            </Box>
            {t.targets.map((x) => (
              <Row key={x.key} name={nameOf(x.key, x)} state={x.state} last={x.error || x.log?.at(-1)?.msg}
                onLog={() => onLog({ type: 'task', id: t.id, key: x.key })} />
            ))}
          </Box>
        ))}
      </Box>
    </Drawer>
  )
}
