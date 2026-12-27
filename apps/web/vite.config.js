import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base:'/local/discover/',
  envDir:false,
  plugins:[tailwindcss()],
  build:{target:'es2022'}
});
