import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import Paper from '@mui/material/Paper'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'

import { modeOf } from '../lib/realm.js'
import { FAINT, INK, LINE, MUTED } from '../lib/ui.js'

const STATUS_DOT = { success: '#2E7D32', info: '#1565C0', warning: '#ED6C02', error: '#D32F2F', default: '#9CA3AF' }

function Line({ label, children }) {
  return (
    <Box sx={{ display: 'flex', gap: 1, alignItems: 'baseline', minWidth: 0 }}>
      <Typography sx={{ fontSize: 11, color: FAINT, width: 62, flexShrink: 0, textTransform: 'uppercase', letterSpacing: 0.4 }}>
        {label}
      </Typography>
      <Box sx={{ minWidth: 0, flex: 1, fontSize: 13, color: INK, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {children}
      </Box>
    </Box>
  )
}

const Tag = ({ label, filled }) => (
  <Chip label={label} size="small" color="primary" variant={filled ? 'filled' : 'outlined'}
    sx={{ height: 16, fontSize: 9.5, fontWeight: 700, ml: 0.5, '& .MuiChip-label': { px: 0.6 } }} />
)

/** One resource LANforge. Click anywhere on it to select it (when it can be selected). */
export default function ResourceCard({ r, state, selected, onToggle, onShowLog, hasLog }) {
  const selectable = !!state.action
  const agent = r.agent
  const m = agent?.mgmt_station
  const link = agent?.manager_links?.[0]
  const viaStation = link && m && link.local === m.ip
  const { mode, inferred } = modeOf(r)

  return (
    <Paper
      elevation={0}
      onClick={() => selectable && onToggle(r)}
      sx={{
        position: 'relative', p: 1.75, borderRadius: 2.5, minHeight: 168,
        display: 'flex', flexDirection: 'column', gap: 1,
        border: 2, borderColor: selected ? 'primary.main' : LINE,
        bgcolor: selected ? '#EEF5FD' : r.phantom ? '#FAFAFA' : 'background.paper',
        opacity: r.phantom ? 0.6 : 1,
        cursor: selectable ? 'pointer' : 'default',
        transition: 'border-color 120ms, box-shadow 120ms, background-color 120ms',
        '&:hover': selectable ? { borderColor: selected ? 'primary.main' : '#90B4E0', boxShadow: '0 2px 10px rgba(21,101,192,0.10)' } : {},
      }}
    >
      {/* selection mark */}
      <Box sx={{
        position: 'absolute', top: 12, right: 12, width: 20, height: 20, borderRadius: '50%',
        border: 2, borderColor: selected ? 'primary.main' : selectable ? '#C5CBD3' : 'transparent',
        bgcolor: selected ? 'primary.main' : 'transparent', color: '#fff',
        fontSize: 12, lineHeight: '16px', textAlign: 'center', fontWeight: 700,
      }}
      >
        {selected ? '✓' : ''}
      </Box>

      {/* title */}
      <Box sx={{ pr: 3.5, minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          <Typography sx={{ fontSize: 16, fontWeight: 700, color: INK, lineHeight: 1.2 }}>{r.eid}</Typography>
          <Tooltip title={inferred ? 'Setup mode (from the scan; lf-auxmgt reads the real one)' : 'Setup mode (config.values)'}>
            <Chip label={r.standalone ? `${mode} · realm ${r.realm ?? '?'}` : mode} size="small" variant="outlined"
              sx={{ height: 18, fontSize: 10.5, fontWeight: 600, color: mode === 'resource' ? MUTED : '#8A4B00',
                borderColor: mode === 'resource' ? LINE : '#F0C38A', borderStyle: inferred ? 'dashed' : 'solid',
                '& .MuiChip-label': { px: 0.75 } }} />
          </Tooltip>
        </Box>
        <Typography sx={{ fontSize: 12.5, color: MUTED }} noWrap title={r.hostname}>{r.hostname}</Typography>
      </Box>

      {/* status */}
      <Tooltip title={state.note || ''} placement="top-start">
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
          {state.busy
            ? <CircularProgress size={10} thickness={6} sx={{ color: STATUS_DOT[state.color] }} />
            : <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: STATUS_DOT[state.color] || FAINT, flexShrink: 0 }} />}
          <Typography sx={{ fontSize: 13, fontWeight: 600, color: STATUS_DOT[state.color] || MUTED }} noWrap>{state.label}</Typography>
        </Box>
      </Tooltip>

      {/* details */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.4, borderTop: 1, borderColor: '#EEF0F3', pt: 1, flex: 1 }}>
        <Line label="IP">{r.ip || '—'}</Line>
        {agent ? (
          <>
            <Line label="Network">
              {m ? <>{m.ssid || 'no SSID'}{m.aux_mgt && <Tag label="AUX" filled />}{m.aux_mgt_lite && <Tag label="LITE" />}</>
                : <span style={{ color: '#ED6C02' }}>No Aux mgt station</span>}
            </Line>
            <Line label="Station">
              {m ? <>{m.name} · {m.radio} · <span style={{ color: m.ip ? '#2E7D32' : '#D32F2F' }}>{m.ip || 'no IP'}</span></> : '—'}
            </Line>
            <Line label="Link">
              {link ? <>{link.manager} <span style={{ color: MUTED }}>via {viaStation ? 'Aux station' : link.local}</span></>
                : mode !== 'resource' ? <span style={{ color: MUTED }}>its own manager</span>
                  : <span style={{ color: '#D32F2F' }}>not linked</span>}
            </Line>
          </>
        ) : (
          <Typography sx={{ fontSize: 12.5, color: MUTED, mt: 0.25, whiteSpace: 'normal' }}>
            {state.note}
          </Typography>
        )}
      </Box>

      {state.locked && agent && (
        <Typography sx={{ fontSize: 11.5, color: '#8A4B00', mt: -0.5 }}>Not in the allow-list: show only</Typography>
      )}

      {hasLog && (
        <Button size="small" onClick={(e) => { e.stopPropagation(); onShowLog(r) }}
          sx={{ alignSelf: 'flex-start', minWidth: 0, px: 0.5, py: 0, fontSize: 12, mt: -0.5 }}>
          View log
        </Button>
      )}
    </Paper>
  )
}
