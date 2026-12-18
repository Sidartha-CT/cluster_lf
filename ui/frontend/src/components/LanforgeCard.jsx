import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import Paper from '@mui/material/Paper'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'

import { TYPE_HELP, clusterLine, realmColor, typeLabel } from '../lib/status.js'
import { FAINT, INK, LINE, MUTED } from '../lib/ui.js'

const DOT = { success: '#2E7D32', info: '#1565C0', warning: '#ED6C02', error: '#D32F2F', default: '#9CA3AF' }
const LINE_COLOR = { ok: '#2E7D32', warn: '#B45309', muted: MUTED }

function Row({ label, children, title }) {
  return (
    <Box sx={{ display: 'flex', gap: 1, alignItems: 'baseline', minWidth: 0 }} title={title}>
      <Typography sx={{ fontSize: 10.5, color: FAINT, width: 58, flexShrink: 0, textTransform: 'uppercase', letterSpacing: 0.4 }}>
        {label}
      </Typography>
      <Box sx={{ minWidth: 0, flex: 1, fontSize: 12.5, color: INK, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {children}
      </Box>
    </Box>
  )
}

const Tag = ({ label, filled }) => (
  <Chip label={label} size="small" color="primary" variant={filled ? 'filled' : 'outlined'}
    sx={{ height: 16, fontSize: 9.5, fontWeight: 700, ml: 0.5, '& .MuiChip-label': { px: 0.6 } }} />
)

/** One LANforge system. Click anywhere on it to select it. */
export default function LanforgeCard({ box, byIp, state, selected, onToggle, onShowLog, hasLog, onEditNetwork }) {
  const color = realmColor(box.realm)
  const cluster = clusterLine(box, byIp)
  const m = box.agent?.mgmt_station
  const isMgr = box.kind === 'manager'
  const otherIps = (box.ips || []).filter((ip) => ip !== box.ip)
  const boot = box.agent?.config?.default_station
  const fallback = box.agent?.config?.fallback_station

  return (
    <Paper
      elevation={0}
      onClick={() => state.selectable && onToggle(box)}
      sx={{
        position: 'relative', p: 1.6, pl: 2.1, borderRadius: 2.5, minHeight: 176, overflow: 'hidden',
        display: 'flex', flexDirection: 'column', gap: 0.9,
        border: 2, borderColor: selected ? 'primary.main' : LINE,
        bgcolor: selected ? '#EEF5FD' : box.phantom ? '#FAFAFA' : 'background.paper',
        opacity: box.phantom ? 0.6 : 1,
        cursor: state.selectable ? 'pointer' : 'default',
        transition: 'border-color 120ms, box-shadow 120ms, background-color 120ms',
        '&:hover': state.selectable ? { borderColor: selected ? 'primary.main' : '#90B4E0', boxShadow: '0 2px 10px rgba(21,101,192,0.10)' } : {},
        '&::before': { content: '""', position: 'absolute', left: 0, top: 0, bottom: 0, width: 5, bgcolor: color },
      }}
    >
      {/* selection mark */}
      <Box sx={{
        position: 'absolute', top: 12, right: 12, width: 20, height: 20, borderRadius: '50%',
        border: 2, borderColor: selected ? 'primary.main' : state.selectable ? '#C5CBD3' : 'transparent',
        bgcolor: selected ? 'primary.main' : 'transparent', color: '#fff',
        fontSize: 12, lineHeight: '16px', textAlign: 'center', fontWeight: 700,
      }}
      >
        {selected ? '✓' : ''}
      </Box>

      {/* title */}
      <Box sx={{ pr: 3.5, minWidth: 0 }}>
        <Typography sx={{ fontSize: 15, fontWeight: 700, color: INK, lineHeight: 1.25 }} noWrap title={box.hostname}>
          {box.hostname || box.ip}
        </Typography>
        <Box sx={{ display: 'flex', gap: 0.5, mt: 0.6, flexWrap: 'wrap' }}>
          <Chip label={`Realm ${box.realm ?? '?'}`} size="small"
            sx={{ height: 20, fontSize: 11, fontWeight: 700, bgcolor: color, color: '#fff', '& .MuiChip-label': { px: 0.9 } }} />
          <Chip label={typeLabel(box)} size="small" variant="outlined" title={TYPE_HELP[box.mode] || 'Setup mode not known'}
            sx={{ height: 20, fontSize: 11, fontWeight: 600, color: isMgr ? '#8A4B00' : MUTED,
              borderColor: isMgr ? '#F0C38A' : LINE, borderStyle: box.mode ? 'solid' : 'dashed', '& .MuiChip-label': { px: 0.9 } }} />
          {box.resource != null && (
            <Chip label={`ID ${box.resource}`} size="small" variant="outlined"
              sx={{ height: 20, fontSize: 11, fontWeight: 600, color: MUTED, borderColor: LINE, '& .MuiChip-label': { px: 0.9 } }} />
          )}
        </Box>
      </Box>

      {/* status */}
      <Tooltip title={state.note || ''} placement="top-start">
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
          {state.busy
            ? <CircularProgress size={10} thickness={6} sx={{ color: DOT[state.color] }} />
            : <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: DOT[state.color] || FAINT, flexShrink: 0 }} />}
          <Typography sx={{ fontSize: 12.5, fontWeight: 600, color: DOT[state.color] || MUTED }} noWrap>
            {state.label}{state.busy && state.note ? ` · ${state.note}` : ''}
          </Typography>
        </Box>
      </Tooltip>

      {/* details */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.35, borderTop: 1, borderColor: '#EEF0F3', pt: 0.9, flex: 1 }}>
        <Row label="IP" title={otherIps.length ? `Also: ${otherIps.join(', ')}` : undefined}>
          {box.ip || '—'}{otherIps.length > 0 && <span style={{ color: FAINT }}> +{otherIps.length}</span>}
        </Row>
        <Row label="Cluster" title={cluster.text}>
          <span style={{ color: LINE_COLOR[cluster.color] }}>{cluster.text}</span>
        </Row>
        <Row label="Aux mgt" title={m ? `${m.name} on ${m.radio}, IP ${m.ip || 'none'}` : undefined}>
          {!box.agent ? <span style={{ color: FAINT }}>no lf-auxmgt agent</span>
            : m ? <>{m.ssid || 'no SSID'}{m.aux_mgt && <Tag label="AUX" filled />}{m.aux_mgt_lite && <Tag label="LITE" />}
              <span style={{ color: m.ip ? MUTED : '#D32F2F' }}> · {m.ip || 'no IP'}</span></>
              : <span style={{ color: '#ED6C02' }}>no Aux mgt station yet</span>}
        </Row>
        {box.agent && (
          <Row label="Boot net" title={`At boot: ${boot?.ssid || '?'}${fallback ? `, then ${fallback.ssid}` : ''}`}>
            {boot?.ssid || '—'}
            {fallback && <span style={{ color: FAINT }}> · fallback {fallback.ssid}</span>}
            {box.allowed && onEditNetwork && (
              <Button size="small" onClick={(e) => { e.stopPropagation(); onEditNetwork(box) }}
                sx={{ minWidth: 0, px: 0.5, py: 0, ml: 0.5, fontSize: 11.5, lineHeight: 1.2, verticalAlign: 'baseline' }}>
                Edit
              </Button>
            )}
          </Row>
        )}
        {box.connect_mgr && <Row label="Dials">{box.connect_mgr} <span style={{ color: FAINT }}>(connect_mgr)</span></Row>}
      </Box>

      {(!box.allowed && !box.phantom) || hasLog ? (
        <Box sx={{ display: 'flex', alignItems: 'center', mt: -0.5 }}>
          {!box.allowed && !box.phantom && <Typography sx={{ fontSize: 11, color: FAINT, flex: 1 }}>View only</Typography>}
          {hasLog && (
            <Button size="small" onClick={(e) => { e.stopPropagation(); onShowLog(box) }}
              sx={{ minWidth: 0, px: 0.5, py: 0, fontSize: 12, ml: 'auto' }}>
              View log
            </Button>
          )}
        </Box>
      ) : null}
    </Paper>
  )
}
