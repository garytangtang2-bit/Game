import { defineConfig } from 'vite';

// base 用相對路徑：同一份建置可直接部署到 GitHub Pages 子路徑或 Vercel 根目錄
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 5000,
    rolldownOptions: {
      output: {
        // 大型第三方庫獨立分塊，方便瀏覽器快取
        codeSplitting: {
          groups: [
            { name: 'three', test: /node_modules[\\/]three[\\/]/ },
            { name: 'rapier', test: /node_modules[\\/]@dimforge[\\/]/ },
            { name: 'postfx', test: /node_modules[\\/]postprocessing[\\/]/ },
          ],
        },
      },
    },
  },
  server: { host: true },
});
