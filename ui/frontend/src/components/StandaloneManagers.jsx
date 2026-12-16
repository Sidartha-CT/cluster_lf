import Box from '@mui/material/Box'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'

import { shortVersion } from '../lib/status.js'
import { FAINT, INK, LINE, MUTED } from '../lib/ui.js'

/** Managers without resources, as small cards. Show only. */
export default function StandaloneManagers({ managers }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 1.5 }}>
      {managers.map((m) => (
        <Paper key={m.ip} elevation={0} sx={{ p: 1.5, borderRadius: 2.5, border: 1, borderColor: LINE, opacity: m.reachable ? 1 : 0.65 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
            <Typography sx={{ fontSize: 14, fontWeight: 700, color: INK }} noWrap title={m.hostname || m.ip}>
              {m.hostname || m.ip}
            </Typography>
            <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'primary.main', flexShrink: 0 }}>
              Realm {m.realm ?? '?'}
            </Typography>
          </Box>
          <Typography sx={{ fontSize: 12.5, color: MUTED }}>{m.ip}</Typography>
          <Typography sx={{ fontSize: 12, color: m.reachable ? FAINT : '#ED6C02', mt: 0.5 }}>
            {m.reachable ? `LANforge ${shortVersion(m.sw_version) || '?'} · no resources` : 'Answers discovery, but its API (8080) is not reachable'}
            {m.manual ? ' · added by IP' : ''}
          </Typography>
        </Paper>
      ))}
    </Box>
  )
}
