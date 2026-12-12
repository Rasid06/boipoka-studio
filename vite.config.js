import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

function copyFileClean(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function boipokaVendorAssetsPlugin() {
  const rootDir = process.cwd();
  const mimeByExt = {
    '.js': 'application/javascript; charset=utf-8',
    '.wasm': 'application/wasm',
    '.svg': 'image/svg+xml',
    '.css': 'text/css; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8'
  };

  function getVendorFileMap() {
    const map = new Map();
    map.set('/vendor/pdfjs/pdf.worker.min.js', path.join(rootDir, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'));
    map.set('/vendor/tesseract/worker.min.js', path.join(rootDir, 'node_modules/tesseract.js/dist/worker.min.js'));

    const tessCoreDir = path.join(rootDir, 'node_modules/tesseract.js-core');
    if (fs.existsSync(tessCoreDir)) {
      for (const file of fs.readdirSync(tessCoreDir)) {
        if (/^tesseract-core.*\.(js|wasm)$/.test(file)) {
          map.set(`/vendor/tesseract/${file}`, path.join(tessCoreDir, file));
        }
      }
    }
    map.set('/assets/icons/boipoka-logo.svg', path.join(rootDir, 'assets/icons/boipoka-logo.svg'));
    map.set('/manifest.webmanifest', path.join(rootDir, 'public/manifest.webmanifest'));
    return map;
  }

  return {
    name: 'boipoka-vendor-assets',
    configureServer(server) {
      const fileMap = getVendorFileMap();
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url || '').split('?')[0];
        const target = fileMap.get(cleanUrl);
        if (!target || !fs.existsSync(target)) return next();
        const ext = path.extname(target).toLowerCase();
        res.setHeader('Content-Type', mimeByExt[ext] || 'application/octet-stream');
        fs.createReadStream(target).pipe(res);
      });
    },
    writeBundle(options) {
      const outDir = path.resolve(rootDir, options.dir || 'dist');
      const fileMap = getVendorFileMap();
      for (const [webPath, srcFile] of fileMap.entries()) {
        const destFile = path.join(outDir, webPath.replace(/^\/+/, ''));
        copyFileClean(srcFile, destFile);
      }
    }
  };
}

export default defineConfig(({ mode }) => ({
  root: '.',
  publicDir: false,
  plugins: [boipokaVendorAssetsPlugin()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8787',
        changeOrigin: true
      }
    }
  },
  optimizeDeps: {
    include: ['pdfjs-dist/build/pdf.mjs', 'jspdf', 'lucide', 'epubjs', 'jszip']
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: mode !== 'production',
    chunkSizeWarningLimit: 600,
    commonjsOptions: {
      include: [/node_modules/]
    },
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('epubjs') || id.includes('jszip') || id.includes('@xmldom')) return 'vendor-epub';
            if (id.includes('tesseract')) return 'vendor-ocr';
            if (id.includes('jspdf')) return 'vendor-jspdf';
            if (id.includes('lucide')) return 'vendor-icons';
          }
        }
      }
    }
  }
}));
