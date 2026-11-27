import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const src = (p: string) => fileURLToPath(new URL(`../src/${p}`, import.meta.url))

// the demo uses the framework's source directly
export default defineConfig({
  resolve: {
    alias: [
      { find: /^brin\/jsx-runtime$/, replacement: src('jsx-runtime.ts') },
      { find: /^brin\/jsx-dev-runtime$/, replacement: src('jsx-dev-runtime.ts') },
      { find: /^brin$/, replacement: src('index.ts') },
    ],
  },
})
