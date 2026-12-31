import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base:process.env.VITE_PORTFOLIO==='1'?'/':'/local/discover/',
  envDir:false,
  plugins:[tailwindcss()],
  build:{target:'es2022'}
});
