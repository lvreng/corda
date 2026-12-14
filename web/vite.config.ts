import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const isNative = process.env.VITE_CORDA_NATIVE === '1';

export default defineConfig({
  base: isNative ? './' : '/',
  plugins: [react()],
  build: {
    target: isNative ? 'es2020' : 'esnext',
    outDir: isNative ? 'dist-native' : 'dist',
    emptyOutDir: true,
  },
  server: {
    port: 5179,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4319',
        changeOrigin: true,
      },
    },
  },
});
