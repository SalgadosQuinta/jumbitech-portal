import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// JumbiTech Portal v2 (staging). Built into docs/staging/, which GitHub Pages
// serves at https://portal.jumbitech.com/staging/. The live portal is untouched.
const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root,
  base: './',
  plugins: [react()],
  build: { outDir: fileURLToPath(new URL('../docs/staging', import.meta.url)), emptyOutDir: false },
});
