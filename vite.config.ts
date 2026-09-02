import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// BASE_PATH is set by the GitHub Pages workflow (the site lives under
// /puff-tracker/ there). Local dev and plain builds stay at the root.
const base = process.env.BASE_PATH || '/'

export default defineConfig({
  base,
  plugins: [react()],
  server: { port: 5173 },
  build: {
    // The Leafly strain list is a deliberately large, lazily loaded chunk.
    chunkSizeWarningLimit: 600,
  },
})
