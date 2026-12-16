import { useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'

/** SSH login used on the LANforges: root / lanforge unless changed. */
export default function SshFields({ user, password, onUser, onPassword }) {
  const [edit, setEdit] = useState(false)
  if (!edit) {
    return (
      <Typography variant="body2" color="text.secondary">
        SSH login: <b>{user}</b> / {'•'.repeat(Math.min(password.length, 8))}
        <Button size="small" onClick={() => setEdit(true)} sx={{ ml: 1, py: 0 }}>Change</Button>
      </Typography>
    )
  }
  return (
    <Box sx={{ display: 'flex', gap: 1.5 }}>
      <TextField size="small" label="SSH user" value={user} onChange={(e) => onUser(e.target.value)} sx={{ width: 160 }} />
      <TextField size="small" label="SSH password" type="password" value={password}
        onChange={(e) => onPassword(e.target.value)} sx={{ width: 200 }} />
    </Box>
  )
}
