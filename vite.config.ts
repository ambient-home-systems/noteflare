import { build, defineConfig, type Plugin, type Rolldown } from 'vite'

type OutputChunk = Rolldown.OutputChunk
type OutputAsset = Rolldown.OutputAsset
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))

/**
 * Emits dist/sw.js with the list of files to precache and a version derived
 * from their content, so every deploy that changes the app ships a new worker.
 */
function serviceWorker(): Plugin {
  return {
    name: 'noteflare-service-worker',
    apply: 'build',
    generateBundle(_, bundle) {
      const publicDir = join(root, 'public')
      const publicFiles = walk(publicDir)
        .map((f) => '/' + relative(publicDir, f).split('\\').join('/'))
        .filter((f) => f !== '/_headers' && f !== '/robots.txt' && f !== '/icons/icon.svg' && !f.startsWith('/screenshots/')) // screenshots are only for the install dialog
      const lazy = onFirstUse(bundle)
      const built = Object.keys(bundle)
        .filter((f) => f !== 'index.html' && !f.endsWith('.map') && !f.endsWith('.woff')) // browsers that use .woff don't support service workers
        .filter((f) => !lazy.has(f))
        .map((f) => '/' + f)
      const files = ['/', ...built, ...publicFiles]

      const hash = createHash('sha256')
      for (const f of built) hash.update(f)
      const html = bundle['index.html']
      if (html && html.type === 'asset') hash.update(String(html.source))
      for (const f of publicFiles) hash.update(readFileSync(join(publicDir, f)))
      const version = hash.digest('hex').slice(0, 12)

      const source = readFileSync(join(root, 'src/sw/sw.js'), 'utf8')
        .replace("const VERSION = '__VERSION__'", `const VERSION = ${JSON.stringify(version)}`)
        .replace('const PRECACHE = __PRECACHE__', `const PRECACHE = ${JSON.stringify(files, null, 2)}`)
      if (source.includes('__VERSION__') || source.includes('__PRECACHE__')) {
        this.error('sw.js placeholders were not replaced')
      }
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

/**
 * Builds dist/share/markdown.js: the Markdown renderer for the public page of a shared note
 * (src/share/markdown.ts), one self-contained file the Worker serves as /s/markdown.js. It's built
 * apart from the app so the share host never needs any of the app's files.
 */
function shareMarkdown(): Plugin {
  return {
    name: 'noteflare-share-markdown',
    apply: 'build',
    async closeBundle() {
      await build({
        configFile: false,
        logLevel: 'warn',
        publicDir: false,
        build: {
          outDir: join(root, 'dist', 'share'),
          emptyOutDir: false,
          minify: true,
          lib: { entry: join(root, 'src/share/markdown.ts'), formats: ['iife'], name: 'noteflareShare', fileName: () => 'markdown.js' },
        },
      })
    },
  }
}

/**
 * Files fetched the first time a note needs them and cached then (sw.js caches /assets/ on first
 * use), never installed up front: KaTeX with its styles and fonts, and Mermaid with every chunk only
 * it reaches (docs/PLAN.md section 15). A chunk the app also reaches another way stays installed.
 */
const LAZY_ROOTS = /src\/lib\/(?:mathRender|mermaidRender)\.ts$/
function onFirstUse(bundle: Record<string, OutputChunk | OutputAsset>): Set<string> {
  const chunks = Object.values(bundle).filter((f): f is OutputChunk => f.type === 'chunk')
  const byName = new Map(chunks.map((c) => [c.fileName, c]))
  const roots = chunks.filter((c) => c.facadeModuleId && LAZY_ROOTS.test(c.facadeModuleId))
  const reach = (from: OutputChunk[], stop: Set<OutputChunk>) => {
    const seen = new Set<OutputChunk>()
    const todo = from.filter((c) => !stop.has(c))
    while (todo.length) {
      const c = todo.pop()!
      if (seen.has(c)) continue
      seen.add(c)
      for (const f of [...c.imports, ...c.dynamicImports]) {
        const next = byName.get(f)
        if (next && !stop.has(next)) todo.push(next)
      }
    }
    return seen
  }
  const app = reach(
    chunks.filter((c) => c.isEntry),
    new Set(roots),
  )
  const lazy = new Set<string>()
  for (const c of reach(roots, app)) {
    lazy.add(c.fileName)
    for (const css of c.viteMetadata?.importedCss ?? []) lazy.add(css)
    for (const asset of c.viteMetadata?.importedAssets ?? []) lazy.add(asset)
  }
  // KaTeX's fonts, named by the stylesheet only.
  for (const f of Object.keys(bundle)) if (/(^|\/)KaTeX_[^/]*$/.test(f)) lazy.add(f)
  return lazy
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

/**
 * `bun run build:demo` (VITE_DEMO=1): the app with an in-browser backend, served from /demo/ on the docs site.
 * No service worker and no install manifest: a static page anyone can open.
 */
const demo = process.env.VITE_DEMO === '1'

function demoHtml(): Plugin {
  return {
    name: 'noteflare-demo-html',
    transformIndexHtml: (html) =>
      html
        .replace(/\s*<!-- use-credentials[^\n]*\n\s*<link rel="manifest"[^>]*>/, '')
        .replace('<title>NoteFlare</title>', '<title>NoteFlare demo</title>'),
    // Public files only a deployment uses: Worker headers, the install manifest and its screenshots.
    closeBundle() {
      for (const f of ['_headers', 'manifest.webmanifest', 'screenshots']) rmSync(join(root, 'dist-demo', f), { recursive: true, force: true })
    },
  }
}

export default defineConfig({
  base: demo ? '/demo/' : '/',
  plugins: [react(), tailwindcss(), ...(demo ? [demoHtml()] : [serviceWorker(), shareMarkdown()])],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // Dev: `bun run dev:api` (wrangler, port 8787) + `bun run dev` (vite). The service worker is build-only.
  server: { proxy: { '/api': { target: 'http://localhost:8787', ws: true } } },
  build: { outDir: demo ? 'dist-demo' : 'dist' },
})
