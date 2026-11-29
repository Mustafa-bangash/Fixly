import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ command, mode, isPreview }) => {
  const plugins = [react(), tailwindcss()]
  if (command !== 'serve' || mode !== 'https-mobile' || isPreview) return { plugins }

  const certDir = process.env.FIXLY_CERT_DIR || join(homedir(), '.local', 'share', 'fixly-certs')
  let https
  try {
    https = {
      cert: readFileSync(join(certDir, 'fixly.pem')),
      key: readFileSync(join(certDir, 'fixly-key.pem')),
    }
  } catch (error) {
    throw new Error(`HTTPS mobile testing requires fixly.pem and fixly-key.pem in ${certDir}. Set FIXLY_CERT_DIR to use a different directory.`, { cause: error })
  }

  const backend = 'http://127.0.0.1:5000'
  return {
    plugins,
    // Both Socket.IO clients derive their origin from the Axios base.
    define: { 'import.meta.env.VITE_API_URL': JSON.stringify('/api') },
    server: {
      host: '0.0.0.0',
      port: 5173,
      strictPort: true,
      https,
      proxy: {
        '/api': { target: backend },
        '/socket.io': { target: backend, ws: true },
      },
    },
  }
})
