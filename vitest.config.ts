import { defineConfig } from 'vitest/config'
import pkg from './package.json' with { type: 'json' }

// Tests de l'interface (logique pure) : `npm test`.
export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __APP_BUILD_DATE__: JSON.stringify(new Date().toISOString()) },
  test: { environment: 'jsdom', include: ['tests/**/*.test.ts'] },
})
