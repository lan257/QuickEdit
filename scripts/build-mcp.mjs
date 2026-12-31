import { build } from 'vite';
import { fileURLToPath } from 'node:url';
import pkg from '../package.json' with { type: 'json' };

// The installed script needs only Node. Bundle the same TypeScript operations
// as the desktop app, replacing Tauri's invoke transport with local disk I/O.
await build({
  configFile: false,
  publicDir: false,
  resolve: { alias: { '@tauri-apps/api/core': fileURLToPath(new URL('./mcp/disk.mjs', import.meta.url)) } },
  define: { __QE_VERSION__: JSON.stringify(pkg.version) },
  build: {
    ssr: 'scripts/mcp/stdio.mjs', target: 'node22', outDir: 'src-tauri/generated',
    emptyOutDir: false, minify: false,
    rolldownOptions: { output: { entryFileNames: 'quickedit.mjs' } },
  },
});
