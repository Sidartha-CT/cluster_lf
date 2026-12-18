import React from 'react'
import { createRoot } from 'react-dom/client'
import CssBaseline from '@mui/material/CssBaseline'
import { ThemeProvider, createTheme } from '@mui/material/styles'
import '@fontsource-variable/inter'

import App from './App.jsx'
import managerTheme from './theme/theme.js'
import './index.css'

// theme.js stays a verbatim copy of the Manager WebUI's; these few additions are this app's own.
const theme = createTheme(managerTheme, {
  components: {
    MuiButton: {
      styleOverrides: {
        contained: { '&.Mui-disabled': { background: '#E3E7ED', color: '#9CA3AF' } },
        containedError: { background: '#D32F2F', '&:hover': { background: '#B71C1C' } },
      },
    },
    MuiMenuItem: { styleOverrides: { root: { color: '#1F2937', fontSize: 14 } } },
  },
})

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <App />
    </ThemeProvider>
  </React.StrictMode>,
)
