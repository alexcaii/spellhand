import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths so the built game works from any folder (itch.io, GitHub Pages…)
  base: './',
  server: { host: true },
});
