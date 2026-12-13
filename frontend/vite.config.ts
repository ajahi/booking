import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev proxy so the browser talks to one origin; no CORS setup needed.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/events': 'http://localhost:3000', '/bookings': 'http://localhost:3000' } },
});
