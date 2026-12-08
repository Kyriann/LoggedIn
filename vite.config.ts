import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // noVNC utilise « top-level await » : on cible les navigateurs récents (WebView2 / WebKit).
  build: { target: 'es2022' },
  server: { strictPort: true },
})
