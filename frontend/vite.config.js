import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Where the development server forwards /api requests: the local LifeSync backend, which listens on
// 127.0.0.1:5000 by default. If the backend runs with another PORT, set API_PROXY_TARGET in the shell.
// It is read only here, so it never becomes part of the built app, which calls the relative path /api.
const API_PROXY_TARGET = process.env.API_PROXY_TARGET || 'http://127.0.0.1:5000'

export default defineConfig({
  plugins: [react()],
  server: {
    // `vite preview` uses this proxy too.
    proxy: {
      // A pattern, so that only /api itself and paths below it are forwarded (not, say, /apiary).
      '^/api(/|[?]|$)': { target: API_PROXY_TARGET },
    },
  },
  test: {
    // Utility tests run in plain Node (some of them change the time zone). Component and page tests
    // opt in to a browser-like DOM with a "// @vitest-environment jsdom" comment on their first line.
    environment: 'node',
    setupFiles: ['./src/test/setup.js'],
    include: ['src/**/*.test.{js,jsx}'],
  },
})
