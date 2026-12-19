import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Built output goes to docs/ which GitHub Pages serves at portal.jumbitech.com.
export default defineConfig({
  plugins: [react()],
  // emptyOutDir is off so the staging build in docs/staging/ survives a live build.
  build: { outDir: 'docs', emptyOutDir: false },
});
