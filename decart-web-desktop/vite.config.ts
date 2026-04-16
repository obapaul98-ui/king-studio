import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'

// Pure Web Configuration
export default defineConfig({
  plugins: [
    react()
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    proxy: {
      // Resemble REST API (voices, recordings, build)
      '/resemble-api': {
        target: 'https://app.resemble.ai',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/resemble-api/, ''),
      },
      // Resemble synthesis endpoint (STS)
      '/resemble-synthesize': {
        target: 'https://f.cluster.resemble.ai',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/resemble-synthesize/, ''),
      },
    },
  },
})
