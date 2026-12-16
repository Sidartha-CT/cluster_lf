import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In development the API comes from the Python backend (ui/backend/server.py, port 5190).
// In production that backend also serves the built files from dist/.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5191,
    host: '0.0.0.0',
    allowedHosts: true,
    proxy: { '/api': 'http://127.0.0.1:5190' },
  },
})
