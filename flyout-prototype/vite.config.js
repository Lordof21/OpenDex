import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Ana frontend'in 5173'üyle çakışmasın diye ayrı port.
export default defineConfig({
  plugins: [react()],
  server: { port: 5180, strictPort: false, open: false },
  preview: { port: 5181 },
  test: { environment: 'node', include: ['src/**/*.test.{js,jsx}'] },
});
