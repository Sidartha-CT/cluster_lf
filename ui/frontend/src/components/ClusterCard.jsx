import { useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import Paper from '@mui/material/Paper'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'

import { jobFor, resourceState, shortVersion } from '../lib/status.js'

export const INK = '#1F2937'
const MUTED = '#6B7280'
const FAINT = '#9CA3AF'

// Same column widths in every cluster card, so the cards line up under each other.
const COLUMNS = [
  { id: 'sel', label: '', width: 40 },
  { id: 'res', label: 'Resource', width: '17%' },
  { id: 'ip', label: 'Control IP', width: 140 },
  { id: 'net', label: 'Management network', width: '20%' },
  { id: 'sta', label: 'Station', width: '22%' },
  { id: 'link', label: 'Manager link', width: '17%' },
  { id: 'state', label: 'State', width: 170 },
]

const cell = { py: 1, px: 1.5, borderColor: '#EEF0F3', verticalAlign: 'middle' }
const head = { ...cell, py: 0.75, fontSize: 11, fontWeight: 600, color: MUTED, textTransform: 'uppercase', letterSpacing: 0.5, bgcolor: '#FAFBFC' }
const text = { fontSize: 13, color: INK, lineHeight: 1.4 }
const sub = { fontSize: 12, color: MUTED, lineHeight: 1.4 }

function SelectMark({ selected, visible }) {
  return (
    <Box sx={{
      width: 18, height: 18, borderRadius: '50%', mx: 'auto',
      border: 2, borderColor: selected ? 'primary.main' : visible ? '#C5CBD3' : 'transparent',
      bgcolor: selected ? 'primary.main' : 'transparent',
      color: '#fff', fontSize: 11, lineHeight: '14px', textAlign: 'center', fontWeight: 700,
    }}
    >
      {selected ? '✓' : ''}
    </Box>
  )
}

const Dash = () => <Typography sx={{ ...text, color: FAINT }}>—</Typography>

function ResourceRow({ r, job, isSel, onToggle, onShowLog }) {
  const state = resourceState(r, job)
  const canSelect = state.selectable && !state.busy
  const agent = r.agent
  const m = agent?.mgmt_station
  const link = agent?.manager_links?.[0]
  const viaStation = link && m && link.local === m.ip
  const lastStep = job?.steps?.filter((s) => s.level !== 'debug').at(-1)?.msg || agent?.boot?.message || ''

  return (
    <TableRow
      hover={canSelect}
      selected={isSel}
      onClick={() => canSelect && onToggle(r)}
      sx={{
        cursor: canSelect ? 'pointer' : 'default',
        opacity: r.phantom ? 0.5 : 1,
        '&.Mui-selected, &.Mui-selected:hover': { bgcolor: 'rgba(21, 101, 192, 0.07)' },
        '&:last-child td': { borderBottom: 0 },
      }}
    >
      <TableCell sx={{ ...cell, px: 1 }}><SelectMark selected={isSel} visible={canSelect} /></TableCell>
      <TableCell sx={cell}>
        <Typography sx={{ ...text, fontWeight: 600 }} noWrap>{r.eid}</Typography>
        <Typography sx={sub} noWrap title={r.hostname}>{r.hostname}</Typography>
      </TableCell>
      <TableCell sx={cell}><Typography sx={text} noWrap>{r.ip || '—'}</Typography></TableCell>
      <TableCell sx={cell}>
        {m ? (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
            <Typography sx={{ ...text, fontWeight: 600 }} noWrap title={m.ssid}>{m.ssid || 'no SSID'}</Typography>
            {m.aux_mgt && <Chip label="AUX" size="small" color="primary" sx={{ height: 18, fontSize: 10, fontWeight: 600 }} />}
            {m.aux_mgt_lite && <Chip label="LITE" size="small" color="primary" variant="outlined" sx={{ height: 18, fontSize: 10, fontWeight: 600 }} />}
          </Box>
        ) : agent ? <Typography sx={{ ...text, color: 'warning.main' }}>No Aux mgt station</Typography> : <Dash />}
      </TableCell>
      <TableCell sx={cell}>
        {m ? (
          <>
            <Typography sx={text} noWrap>{m.name} on {m.radio}</Typography>
            <Typography sx={{ ...sub, color: m.ip ? 'success.main' : 'error.main' }} noWrap>{m.ip || 'no IP'}</Typography>
          </>
        ) : <Dash />}
      </TableCell>
      <TableCell sx={cell}>
        {agent ? (
          link ? (
            <>
              <Typography sx={text} noWrap>{link.manager}</Typography>
              <Typography sx={sub} noWrap>via {viaStation ? m.name : link.local}</Typography>
            </>
          ) : <Typography sx={{ ...text, color: 'error.main' }}>Not linked</Typography>
        ) : <Dash />}
      </TableCell>
      <TableCell sx={cell}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <Tooltip title={lastStep}>
            <Chip
              size="small"
              label={state.label}
              color={state.color === 'default' ? undefined : state.color}
              variant={state.color === 'default' ? 'outlined' : 'filled'}
              icon={state.busy ? <CircularProgress size={11} color="inherit" sx={{ ml: '6px !important' }} /> : undefined}
              sx={state.color === 'default' ? { color: MUTED, borderColor: '#D1D5DB' } : { fontWeight: 600 }}
            />
          </Tooltip>
          {job && (
            <Button size="small" onClick={(e) => { e.stopPropagation(); onShowLog(r) }} sx={{ minWidth: 0, px: 0.75, fontSize: 12 }}>
              Log
            </Button>
          )}
        </Box>
      </TableCell>
    </TableRow>
  )
}

/** One manager (header) and its resource LANforges (rows). */
export default function ClusterCard({ manager, jobs, selected, onToggle, onShowLog }) {
  const [showOffline, setShowOffline] = useState(false)
  const online = manager.resources.filter((r) => !r.phantom)
  const offline = manager.resources.filter((r) => r.phantom)
  const rows = showOffline ? manager.resources : online
  const agents = online.filter((r) => r.agent).length

  return (
    <Paper elevation={0} sx={{ border: 1, borderColor: '#E3E7ED', borderRadius: 2, overflow: 'hidden' }}>
      {/* manager */}
      <Box sx={{ px: 2, py: 1.25, display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap', bgcolor: '#F3F7FD', borderBottom: 1, borderColor: '#E3E7ED' }}>
        <Chip label={`Realm ${manager.realm ?? '?'}`} size="small" color="primary" sx={{ fontWeight: 700 }} />
        <Typography sx={{ fontSize: 15, fontWeight: 700, color: INK }}>{manager.hostname || manager.ip}</Typography>
        <Typography sx={sub}>
          Manager {manager.eid || ''} · {manager.ip} · LANforge {shortVersion(manager.sw_version)}{manager.manual ? ' · added by IP' : ''}
        </Typography>
        <Box sx={{ flex: 1 }} />
        <Typography sx={sub}>
          <b style={{ color: INK }}>{online.length}</b> online
          {offline.length > 0 && <> · {offline.length} offline</>}
          {agents > 0 && <> · <b style={{ color: INK }}>{agents}</b> lf-auxmgt</>}
        </Typography>
      </Box>

      {/* resources */}
      <Box sx={{ overflowX: 'auto' }}>
        <Table size="small" sx={{ tableLayout: 'fixed', minWidth: 980 }}>
          <TableHead>
            <TableRow>
              {COLUMNS.map((c) => <TableCell key={c.id} sx={{ ...head, width: c.width }}>{c.label}</TableCell>)}
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => (
              <ResourceRow
                key={r.key}
                r={r}
                job={jobFor(r, jobs)}
                isSel={selected.has(r.key)}
                onToggle={onToggle}
                onShowLog={onShowLog}
              />
            ))}
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={COLUMNS.length} sx={{ ...cell, borderBottom: 0 }}>
                  <Typography sx={{ ...sub, color: FAINT }}>No resource LANforge online</Typography>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </Box>
      {offline.length > 0 && (
        <Box sx={{ px: 1.5, py: 0.25, borderTop: 1, borderColor: '#EEF0F3' }}>
          <Button size="small" onClick={() => setShowOffline((v) => !v)} sx={{ fontSize: 12 }}>
            {showOffline ? 'Hide offline' : `Show ${offline.length} offline`}
          </Button>
        </Box>
      )}
    </Paper>
  )
}
