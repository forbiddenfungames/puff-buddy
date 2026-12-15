import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'

export function offlineShell(): Plugin {
  return {
    name: 'puff-offline-shell',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const worker = readFileSync(new URL('../src/sw/offline-worker.js', import.meta.url), 'utf8')
      const publicFiles = [
        'about.html',
        'privacy.html',
        'puff-buddy.svg',
        'apple-touch-icon.png',
        'mascot.webp',
        'google-sign-in.svg',
        'font-licenses.txt',
        'leafly-data-license.txt',
      ]
      const shell = ['index.html', ...publicFiles]
      const optional: string[] = []
      for (const file of Object.values(bundle)) {
        if (!file.fileName.startsWith('assets/') || file.fileName.endsWith('.map')) continue
        const detailShard = file.type === 'chunk' && file.facadeModuleId?.includes('/src/data/strain-details/')
        if (detailShard) optional.push(file.fileName)
        else shell.push(file.fileName)
      }
      const hash = createHash('sha256')
        .update(worker)
        .update(JSON.stringify([shell, optional]))
      for (const file of publicFiles) hash.update(readFileSync(new URL('../public/' + file, import.meta.url)))
      const html = bundle['index.html']
      if (html?.type === 'asset') hash.update(html.source)
      const manifest = { revision: hash.digest('hex').slice(0, 20), shell, optional }
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: 'const offlineBuild = ' + JSON.stringify(manifest) + '\n' + worker,
      })
    },
  }
}
