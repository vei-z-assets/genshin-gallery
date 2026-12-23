// Runs inside a gallery repo (genshin-gallery, zzz-gallery, ...), by the GitHub Action every day, or by hand:
//   node scripts/sync-launcher-art.mjs                      (the game is read from the repo name: genshin-gallery -> genshin)
//   node scripts/sync-launcher-art.mjs --repo zzz-gallery   (when the folder has another name)
// It copies the launcher pictures of ONE game from UIGF-org/HoYoPlay-Launcher-Background into this repo
//   output/hoyoplay_global_pure/<game>_global/...  ->  launcher/...
//   output/cloud_sg/...  (Genshin only)            ->  cloud/...
// then rewrites manifest.json. Files already copied are never touched or deleted, so nothing is lost if upstream removes one.
// Versions: put a versions.json next to this script's folder, like  [ { "v": "7.2", "from": "2026-09-12" }, { "v": "7.3", "from": "2026-11-04" } ]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const ORG = 'vei-z-assets'
const UPSTREAM = process.env.UPSTREAM || 'https://github.com/UIGF-org/HoYoPlay-Launcher-Background'
// game id used on the site -> game code used by the upstream repo
const GAMES = {
  genshin: { biz: 'hk4e', cloud: true },
  hsr: { biz: 'hkrpg' },
  zzz: { biz: 'nap' },
  hi3: { biz: 'bh3' },
  'nexus-anima': { biz: 'abc' },
  'petit-planet': { biz: 'hyg' },
}

const root = process.cwd()
const argv = process.argv.slice(2)
const ri = argv.indexOf('--repo')
const name = (ri >= 0 && argv[ri + 1]) || (process.env.GITHUB_REPOSITORY || '').split('/')[1] || path.basename(root)
const game = name.replace(/-gallery\d*$/, '')
const cfg = GAMES[game]
if (!cfg) { console.log(`"${name}" is not a gallery repo I know. Expected one of: ${Object.keys(GAMES).map(g => g + '-gallery').join(', ')}`); process.exit(1) }

const sources = [{ dir: `output/hoyoplay_global_pure/${cfg.biz}_global`, to: 'launcher' }]
if (cfg.cloud) sources.push({ dir: 'output/cloud_sg', to: 'cloud' })

// 1. fetch only the folders we need
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'upstream-'))
const git = (...a) => execFileSync('git', a, { stdio: 'inherit' })
git('clone', '--depth', '1', '--filter=blob:none', '--sparse', UPSTREAM, tmp)
git('-C', tmp, 'sparse-checkout', 'set', ...sources.map(s => s.dir))

// 2. copy what is new
function* walk(dir, rel = '') {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${d.name}` : d.name
    if (d.isDirectory()) yield* walk(path.join(dir, d.name), r)
    else yield r
  }
}
let copied = 0
for (const s of sources) {
  const from = path.join(tmp, s.dir)
  if (!fs.existsSync(from)) { console.log(`  upstream has no ${s.dir}, skipping`); continue }
  for (const rel of walk(from)) {
    const dest = path.join(root, s.to, rel)
    if (fs.existsSync(dest)) continue
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(path.join(from, rel), dest)
    copied++
  }
}
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`copied ${copied} new file(s)`)

// 3. manifest (same format as scripts/make-manifest.mjs writes for a gallery folder)
const MEDIA_FILE = /\.(webp|png|jpe?g|gif|avif|webm|mp4)$/i
const VIDEO_FILE = /\.(webm|mp4)$/i
const HASHY = /^[0-9a-f]{24,}(_\d+)?$/i
const listMedia = (dir, rel = '', out = []) => {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (d.name.startsWith('.') || d.name === 'manifest.json' || d.name === 'node_modules' || d.name === 'scripts') continue
    const r = rel ? `${rel}/${d.name}` : d.name
    if (d.isDirectory()) listMedia(path.join(dir, d.name), r, out)
    else if (MEDIA_FILE.test(d.name)) out.push(r)
  }
  return out
}
let versions = []
try { versions = JSON.parse(fs.readFileSync(path.join(root, 'versions.json'), 'utf8')) } catch { console.log('  no versions.json yet: pictures will have no version') }
const versionOf = (rel, date) => {
  const m = rel.match(/(?:^|\/)v?(\d{1,2}\.\d{1,2})(?:\/|$)/)
  if (m) return m[1]
  if (!date) return null
  let found = null
  for (const x of [...versions].sort((a, b) => String(a.from).localeCompare(String(b.from)))) if (String(x.from) <= date) found = x.v
  return found
}
const manifestFile = path.join(root, 'manifest.json')
let previous = []
let previousUpdated
try { const p = JSON.parse(fs.readFileSync(manifestFile, 'utf8')); previous = p.items || []; previousUpdated = p.updated } catch {}
const prevAdded = Object.fromEntries(previous.filter(i => i.added).map(i => [i.id, i.added]))
const prevIds = new Set(previous.map(i => i.id))
const now = new Date().toISOString()
const base = `https://${ORG}.github.io/${name}`
const items = []
let fresh = 0
for (const rel of listMedia(root).sort()) {
  const file = path.basename(rel)
  const stem = file.replace(/\.[^.]+$/, '')
  const dm = rel.match(/(\d{4})\/(\d{2})\/(\d{2})(?:\/|$)/)
  const date = dm ? `${dm[1]}-${dm[2]}-${dm[3]}` : null
  const isNew = previous.length > 0 && !prevIds.has(rel)
  if (isNew) fresh++
  const added = prevAdded[rel] || (isNew ? now : undefined)
  const item = {
    id: rel,
    name: HASHY.test(stem) ? (date ? `${date} · ${stem.slice(0, 4)}` : stem.slice(0, 8)) : stem.replace(/[_-]+/g, ' ').trim(),
    kind: VIDEO_FILE.test(file) ? 'video' : 'image',
    ext: file.split('.').pop().toLowerCase(),
    url: `${base}/${rel.split('/').map(encodeURIComponent).join('/')}`,
    size: fs.statSync(path.join(root, rel)).size,
    date,
    version: versionOf(rel, date),
    group: rel.split('/')[0],
  }
  if (added) item.added = added
  items.push(item)
}
items.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || a.id.localeCompare(b.id))
const updated = fresh ? now : previousUpdated || now
fs.writeFileSync(manifestFile, JSON.stringify({ version: 1, repo: name, game, type: 'gallery', layout: 'media', generated: now, updated, count: items.length, items }) + '\n')
fs.writeFileSync(path.join(root, '.nojekyll'), '')
const mb = items.reduce((n, i) => n + i.size, 0) / 1048576
console.log(`${items.length} files, ${mb.toFixed(0)} MB, ${fresh} new`)
if (mb > 900) console.log('WARNING: close to the 1 GB GitHub Pages limit')
