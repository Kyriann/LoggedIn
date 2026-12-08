import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import pkg from './package.json' with { type: 'json' }

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  // noVNC utilise « top-level await » : on cible les navigateurs récents (WebView2 / WebKit).
  build: { target: 'es2022' },
  server: { strictPort: true },
})
