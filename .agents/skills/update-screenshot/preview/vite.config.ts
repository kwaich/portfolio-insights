import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = process.env.REPO_ROOT ? path.resolve(process.env.REPO_ROOT) : process.cwd();

export default defineConfig({
  root: __dirname,
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 4179,
    fs: {
      allow: [repoRoot, __dirname],
    },
  },
  resolve: {
    alias: {
      '@repo': repoRoot,
    },
    dedupe: ['react', 'react-dom', '@tanstack/react-query', 'lucide-react', 'date-fns', 'recharts'],
  },
});
