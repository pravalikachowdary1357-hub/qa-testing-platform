import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// LOCAL VERIFICATION ONLY (used by backend/scripts/run-browser-check.ps1).
// Sends /api/* from the website to the local API so the browser makes same-origin calls.
// The real vite.config.ts and the production build are not affected.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
})
