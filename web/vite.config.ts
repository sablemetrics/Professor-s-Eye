import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Development: `npm start -w server` (port 3002) and `npm run dev` here. The app serves the built files.
const API = `http://127.0.0.1:${process.env.PORT ?? 3002}`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Relative asset paths: the same build works from the app's local server and, later, a mobile shell.
  base: './',
  server: { port: 5174, proxy: { '/api': API } },
});
