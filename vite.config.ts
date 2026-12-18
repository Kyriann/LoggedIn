import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import pkg from './package.json' with { type: 'json' }

// Date de publication affichée dans « À propos » : SOURCE_DATE_EPOCH si fourni (compilation
// reproductible), sinon le jour de la compilation.
const buildDate = new Date(process.env.SOURCE_DATE_EPOCH ? Number(process.env.SOURCE_DATE_EPOCH) * 1000 : Date.now())

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __APP_BUILD_DATE__: JSON.stringify(buildDate.toISOString()) },
  // noVNC utilise « top-level await » : on cible les navigateurs récents (WebView2 / WebKit).
  build: { target: 'es2022' },
  server: { strictPort: true },
})
