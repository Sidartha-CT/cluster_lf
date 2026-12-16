import Paper from '@mui/material/Paper'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import Typography from '@mui/material/Typography'

import { shortVersion } from '../lib/status.js'

const INK = '#1F2937'

const cell = { py: 0.75, px: 1.5, borderColor: 'divider' }
const head = { ...cell, fontSize: 11, fontWeight: 600, color: '#6B7280', textTransform: 'uppercase', letterSpacing: 0.5, bgcolor: '#FAFBFC' }

/** Managers with no resource LANforges, one line each. */
export default function StandaloneTable({ managers }) {
  return (
    <Paper elevation={0} sx={{ border: 1, borderColor: 'divider', borderRadius: 2, overflow: 'hidden' }}>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell sx={{ ...head, width: 90 }}>Realm</TableCell>
            <TableCell sx={head}>Manager</TableCell>
            <TableCell sx={{ ...head, width: 160 }}>IP</TableCell>
            <TableCell sx={{ ...head, width: 140 }}>LANforge</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {managers.map((m) => (
            <TableRow key={m.ip} sx={{ '&:last-child td': { borderBottom: 0 } }}>
              <TableCell sx={cell}>
                <Typography variant="body2" sx={{ fontWeight: 600, color: INK }}>{m.realm ?? '?'}</Typography>
              </TableCell>
              <TableCell sx={cell}>
                <Typography variant="body2" sx={{ fontWeight: 500, color: INK }}>{m.hostname || '-'}</Typography>
              </TableCell>
              <TableCell sx={cell}><Typography variant="body2" color="text.secondary">{m.ip}</Typography></TableCell>
              <TableCell sx={cell}>
                <Typography variant="body2" color={m.reachable ? 'text.secondary' : 'text.disabled'}>
                  {m.reachable ? shortVersion(m.sw_version) : 'no API on 8080'}
                </Typography>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Paper>
  )
}
