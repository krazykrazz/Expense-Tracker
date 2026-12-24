import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react-vendor', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 20 },
            { name: 'plaid-vendor', test: /node_modules[\\/]react-plaid-link[\\/]/, priority: 10 }
          ]
        }
      }
    }
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:2626',
        // Keep the browser's Host: the backend compares it with Origin to refuse cross-site requests
        changeOrigin: false
      }
    }
  }
});
