import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The AITrader scanner server (run from ../server: `uv run aitrader scan rsidiv`) serves the data on :8766.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:8766',
      // the server's own HTML pages (the board is embedded in /rsidiv), without clashing with this app's routes
      '/__aitrader': { target: 'http://127.0.0.1:8766', rewrite: (p) => p.replace(/^\/__aitrader/, '') },
    },
  },
})
