import { copyFileSync } from 'node:fs'
copyFileSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'public/pdf.worker.min.mjs')
copyFileSync('node_modules/pdfjs-dist/LICENSE', 'public/pdfjs-license.txt')
