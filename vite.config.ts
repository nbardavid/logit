import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** The relay serves the phone app at `/`: its page ships as `index.html`. */
const mobileIndex: Plugin = {
  enforce: 'post',
  generateBundle(_, bundle) {
    const page = bundle['mobile.html']
    if (page === undefined) return
    page.fileName = 'index.html'
    delete bundle['mobile.html']
    bundle['index.html'] = page
  },
  name: 'logit-mobile-index',
}

export default defineConfig(({ command, mode }) => {
  const mobile = mode === 'mobile'
  return {
    clearScreen: false,
    plugins: [
      tailwindcss(),
      // The React Compiler memoizes components and hooks: what did not change is not drawn
      // again (a streaming chat no longer redraws the sidebar).
      react({ babel: { plugins: ['babel-plugin-react-compiler'] } }),
      ...(mobile ? [mobileIndex] : []),
    ],
    // Only the phone's manifest and icons are public files, and only the phone build ships
    // them (the dev server serves them too, for `mobile.html?preview`).
    publicDir: mobile || command === 'serve' ? 'public/mobile' : false,
    resolve: { alias: { '@': here('./src') } },
    server: { port: 1420, strictPort: true },
    ...(mobile && {
      build: {
        emptyOutDir: true,
        outDir: 'dist-mobile',
        rollupOptions: {
          input: { index: here('./mobile.html'), sw: here('./src/mobile/sw.ts') },
          // The service worker at the root, under a fixed name: its scope is the whole app.
          output: {
            entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
          },
        },
      },
    }),
  }
})
