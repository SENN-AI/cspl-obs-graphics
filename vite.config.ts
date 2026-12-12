import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    {
      name: 'legacy-regression',
      transformIndexHtml: {
        order: 'pre',
        handler: (html) => (mode === 'legacy' ? html.replace('src/director/entry.tsx', 'src/main.tsx') : html),
      },
    },
  ],
  build: {
    outDir: 'dist',
    assetsDir: mode === 'legacy' ? 'assets' : 'ui',
    rollupOptions: { input: mode === 'legacy' ? 'index.html' : { index: 'index.html', output: 'output.html' } },
    emptyOutDir: true,
  },
}))
