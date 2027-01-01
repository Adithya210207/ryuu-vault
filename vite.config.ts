import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  plugins: [react(), {
    // Only for `npm run dev`: a browser has no downloader or library folder, so sample files stand in for them.
    name: 'ryuu-demo', apply: 'serve',
    transformIndexHtml: () => [{ tag: 'script', attrs: { type: 'module', src: '/src/dev/demo.ts' }, injectTo: 'head-prepend' as const }],
  }],
  server: { port: 5184, strictPort: true },
})
