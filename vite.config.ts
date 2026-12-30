// Copyright (C) 2026 James Hickman
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [vue()],
  // The xeokit SDK is only reached through a dynamic import() in Model3DViewer
  // (to code-split it out of the main bundle). Because nothing imports it
  // statically, Vite's dev optimizer doesn't pre-bundle it at startup — it
  // discovers it on the first model open, re-optimizes, and invalidates the
  // dep hash, which makes that in-flight dynamic import 404 ("Failed to fetch
  // dynamically imported module … @xeokit_xeokit-sdk.js?v=…"). Pre-bundling it
  // here gives a stable optimized chunk from the start. Dev-only: the production
  // dynamic import still splits xeokit into its own chunk.
  optimizeDeps: {
    include: ['@xeokit/xeokit-sdk'],
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 3000,
    // Bind all interfaces and accept tunnelled hosts (e.g. *.ngrok.io) so the
    // dev server is reachable through a tunnel.
    host: true,
    allowedHosts: true,
    // Same-origin dev proxy so the SPA reaches the bridge + CSAI via /api and
    // /csai (relative) — mirrors the production nginx routing, so there is NO
    // CORS and no HTTPS->HTTP mixed content through a tunnel. Enable it by
    // setting VITE_API_BASE=/api and VITE_CSAI_BASE=/csai in .env.
    proxy: {
      '/api': {
        target: 'http://localhost:8090',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ''),
      },
      '/csai': {
        target: 'http://localhost:8092',
        changeOrigin: true,
        ws: true, // /csai/chat WebSocket
        rewrite: (p) => p.replace(/^\/csai/, ''),
      },
      '/ldapadmin': {
        target: 'http://localhost:8093',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/ldapadmin/, ''),
      },
      '/discuss': {
        target: 'http://localhost:8094',
        changeOrigin: true,
        ws: true, // /files/{uid}/live WebSocket (§10h)
        rewrite: (p) => p.replace(/^\/discuss/, ''),
      },
      '/audit': {
        target: 'http://localhost:8097', // audit query/export/verify API (§9)
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/audit/, ''),
      },
      '/bcf': {
        target: 'http://localhost:8098', // BCF-API 2.1 — BCF-XML export/import (§11)
        changeOrigin: true, // NB: no rewrite — the service's router is mounted under /bcf
      },
      '/diff': {
        target: 'http://localhost:8100', // difference_service (version comparison)
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/diff/, ''),
      },
      '/folder-actions': {
        target: 'http://localhost:8099', // folder_actions admin API (bindings, classifier editor)
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/folder-actions/, ''),
      },
      // DEV ONLY: the media door (MEDIA_SHARE.md §6.5) on the SPA's origin, for a
      // dev stack with no <tenant>-media host. In production it is ALWAYS its own
      // origin — the one place that answers with a real media type must not
      // share an origin with anything holding a credential — and the landing
      // page uses the media_base the service reports.
      '/media/v1': {
        target: 'http://localhost:8101',
        changeOrigin: true,
      },
      '/share': {
        target: 'http://localhost:8101', // share_service (outside share links)
        changeOrigin: true,
        // NB: no rewrite — the service's routers are mounted under /share/v1
        // themselves, so stripping the prefix here would 404 everything. The
        // public half (/share/v1/public) rides the same proxy: it is
        // unauthenticated at the service, not at the proxy.
      },
    },
  },
  test: {
    environment: 'jsdom',
    // No unit test may reach a real network (see the file for why).
    setupFiles: ['src/tests/setup/blockNetwork.ts'],
    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default', 'html'],
    // Specs that pin a time zone (process.env.TZ) need their own process: a
    // worker thread's zone cannot be changed once the process has one.
    poolMatchGlobs: [['**/*TimeWindow.test.ts', 'forks']],
    coverage: {
      reporter: ['text', 'html', 'lcov'],
      exclude: ['node_modules/', 'src/tests/', 'src/**/types.ts', 'src/main.ts', 'src/App.vue', 'src/router/**/*']
    }
  }
})