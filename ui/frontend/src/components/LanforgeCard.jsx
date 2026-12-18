import Box from '@mui/material/Box'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import IconButton from '@mui/material/IconButton'
import Paper from '@mui/material/Paper'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'

import { TYPE_HELP, realmColor, typeLabel } from '../lib/status.js'
import { FAINT, INK, LINE, MUTED } from '../lib/ui.js'

const DOT = { success: '#2E7D32', info: '#1565C0', warning: '#ED6C02', error: '#D32F2F', default: '#9CA3AF' }
const WARN = '#B45309'

const Tag = ({ label, filled }) => (
  <Chip label={label} size="small" color="primary" variant={filled ? 'filled' : 'outlined'}
    sx={{ height: 16, fontSize: 9.5, fontWeight: 700, ml: 0.5, '& .MuiChip-label': { px: 0.6 } }} />
)

/**
 * One LANforge. Click it to select it; "⋯" opens its actions.
 * note: one short line about its cluster, shown only when it is not part of a cluster group.
 */
export default function LanforgeCard({ box, state, selected, onToggle, onMenu, onShowLog, hasLog, note }) {
  const m = box.agent?.mgmt_station
  const isMgr = box.kind === 'manager'
  const otherIps = (box.ips || []).filter((ip) => ip !== box.ip)

  return (
    <Paper
      elevation={0}
      onClick={() => state.selectable && onToggle(box)}
      sx={{
        position: 'relative', p: 1.5, pl: 2, borderRadius: 2, overflow: 'hidden',
        display: 'flex', flexDirection: 'column', gap: 0.6,
        border: 1.5, borderColor: selected ? 'primary.main' : LINE,
        bgcolor: selected ? '#EEF5FD' : 'background.paper',
        opacity: box.phantom ? 0.55 : 1,
        cursor: state.selectable ? 'pointer' : 'default',
        transition: 'border-color 120ms, box-shadow 120ms, background-color 120ms',
        '&:hover': state.selectable ? { borderColor: selected ? 'primary.main' : '#90B4E0', boxShadow: '0 2px 10px rgba(21,101,192,0.10)' } : {},
        '&::before': { content: '""', position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, bgcolor: realmColor(box.realm) },
      }}
    >
      {/* name + selection mark */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 14.5, fontWeight: 700, color: INK, flex: 1, minWidth: 0 }} noWrap title={box.hostname}>
          {box.hostname || box.ip}
        </Typography>
        <Box sx={{
          width: 18, height: 18, borderRadius: '50%', flexShrink: 0,
          border: 2, borderColor: selected ? 'primary.main' : state.selectable ? '#C5CBD3' : 'transparent',
          bgcolor: selected ? 'primary.main' : 'transparent', color: '#fff',
          fontSize: 11, lineHeight: '14px', textAlign: 'center', fontWeight: 700,
        }}
        >
          {selected ? '✓' : ''}
        </Box>
      </Box>

      {/* type + status */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: 12, color: isMgr ? '#8A4B00' : MUTED, fontWeight: 600, whiteSpace: 'nowrap' }}
          title={TYPE_HELP[box.mode] || 'Setup mode not known'}>
          {typeLabel(box)}{box.resource != null ? ` · ID ${box.resource}` : ''}{box.realm != null ? ` · realm ${box.realm}` : ''}
        </Typography>
        <Box sx={{ flex: 1 }} />
        <Tooltip title={state.note || (hasLog ? 'Show log' : '')} placement="top">
          <Box
            onClick={hasLog ? (e) => { e.stopPropagation(); onShowLog(box) } : undefined}
            sx={{ display: 'flex', alignItems: 'center', gap: 0.6, minWidth: 0, cursor: hasLog ? 'pointer' : 'inherit',
              '&:hover .lbl': hasLog ? { textDecoration: 'underline' } : {} }}
          >
            {state.busy
              ? <CircularProgress size={9} thickness={6} sx={{ color: DOT[state.color] }} />
              : <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: DOT[state.color] || FAINT, flexShrink: 0 }} />}
            <Typography className="lbl" sx={{ fontSize: 12, fontWeight: 600, color: DOT[state.color] || MUTED }} noWrap>
              {state.label}
            </Typography>
          </Box>
        </Tooltip>
      </Box>

      {/* addresses */}
      <Box sx={{ borderTop: 1, borderColor: '#EEF0F3', pt: 0.75, mt: 0.25, display: 'flex', flexDirection: 'column', gap: 0.3 }}>
        <Typography sx={{ fontSize: 12.5, color: INK }} noWrap title={otherIps.length ? `Also: ${otherIps.join(', ')}` : undefined}>
          {box.ip || '—'}{otherIps.length > 0 && <span style={{ color: FAINT }}> +{otherIps.length}</span>}
        </Typography>
        <Typography component="div" sx={{ fontSize: 12.5, color: INK }} noWrap
          title={m ? `${m.name} on ${m.radio}, IP ${m.ip || 'none'}` : undefined}>
          {!box.agent ? <span style={{ color: FAINT }}>No lf-auxmgt agent</span>
            : m ? <>Wi-Fi {m.ssid || 'no SSID'}{m.aux_mgt && <Tag label="AUX" filled />}{m.aux_mgt_lite && <Tag label="LITE" />}
              {!m.ip ? <span style={{ color: '#D32F2F' }}> · no IP</span>
                : m.ip !== box.ip && <span style={{ color: MUTED }}> · {m.ip}</span>}</>
              : <span style={{ color: WARN }}>No Aux mgt station yet</span>}
        </Typography>
        {note && <Typography sx={{ fontSize: 12, color: note.warn ? WARN : MUTED }} noWrap title={note.text}>{note.text}</Typography>}
      </Box>

      {/* footer */}
      <Box sx={{ display: 'flex', alignItems: 'center', mt: -0.25, mb: -0.75, mr: -0.75 }}>
        {!box.allowed && !box.phantom && <Typography sx={{ fontSize: 11, color: FAINT }}>View only</Typography>}
        <Box sx={{ flex: 1 }} />
        <Tooltip title="Actions">
          <IconButton size="small" aria-label="Actions" onClick={(e) => { e.stopPropagation(); onMenu(e.currentTarget, box) }}
            sx={{ color: MUTED, fontSize: 18, lineHeight: 1, width: 28, height: 28 }}>
            ⋯
          </IconButton>
        </Tooltip>
      </Box>
    </Paper>
  )
}
