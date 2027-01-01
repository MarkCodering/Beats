import preact from '@preact/preset-vite';
import { defineConfig } from 'vite';

// Set by `tauri ios dev` and `tauri android dev`, so that a phone on the same network can reach this.
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [preact()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: host || false, hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined, watch: { ignored: ['**/src-tauri/**', '**/crates/**', '**/target/**'] } },
  build: { target: ['es2022', 'safari16.4', 'chrome111'] },
});
