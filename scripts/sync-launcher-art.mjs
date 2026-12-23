// Runs inside the HUB gallery repo (genshin-gallery, zzz-gallery, ...), by the GitHub Action every day, or by hand:
//   node scripts/sync-launcher-art.mjs [--repo zzz-gallery]
// It copies the launcher pictures AND videos of ONE game from UIGF-org/HoYoPlay-Launcher-Background:
//   output/hoyoplay_global_pure/<game>_global/...        ->  launcher/...
//   output/hoyoplay_global_text/<game>_global/video/...  ->  video/...
//   output/cloud_sg/...  (Genshin only)                  ->  cloud/...
// A repo can only publish ~1 GB, so when this repo is full the script creates the next one by itself
// (genshin-gallery2, genshin-gallery3, ...), turns on its Pages, and fills it. The hub's manifest.json lists them under "parts".
// Files already copied are never touched or deleted. Your own uploads in the hub repo are kept and listed too.
// Needs ONE secret in the hub repo, only for the extra repos: GALLERY_TOKEN (see README-gallery-sync.md).
// Versions: versions.json in the hub repo, like  [ { "v": "7.2", "from": "2026-09-12" }, { "v": "7.3", "from": "2026-11-04" } ]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const ORG = process.env.GALLERY_ORG || 'vei-z-assets'
const UPSTREAM = process.env.UPSTREAM || 'https://github.com/UIGF-org/HoYoPlay-Launcher-Background'
const TOKEN = process.env.GALLERY_TOKEN || ''
const MOCK = process.env.MOCK_REMOTES || '' // tests only: a folder of bare repos instead of GitHub
const LIMIT = Number(process.env.LIMIT_BYTES) || (Number(process.env.LIMIT_MB) || 850) * 1048576 // stay under the 1 GB Pages limit
const CHUNK = Number(process.env.CHUNK_BYTES) || 150 * 1048576 // one commit + push per ~150 MB, so no push is too big
const MAX_FILE = 100 * 1048576 // GitHub refuses single files over 100 MB
const BOT = ['-c', 'user.name=launcher-art-bot', '-c', 'user.email=launcher-art-bot@users.noreply.github.com']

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
const hub = (ri >= 0 && argv[ri + 1]) || (process.env.GITHUB_REPOSITORY || '').split('/')[1] || path.basename(root)
const game = hub.replace(/-gallery\d*$/, '')
const cfg = GAMES[game]
if (!cfg || /\d$/.test(hub)) { console.log(`"${hub}" is not a hub gallery repo I know. Expected one of: ${Object.keys(GAMES).map(g => g + '-gallery').join(', ')}`); process.exit(1) }
const partName = n => `${hub}${n}` // n = 2, 3, ...

const sources = [{ dir: `output/hoyoplay_global_pure/${cfg.biz}_global`, to: 'launcher' }, { dir: `output/hoyoplay_global_text/${cfg.biz}_global/video`, to: 'video' }]
if (cfg.cloud) sources.push({ dir: 'output/cloud_sg', to: 'cloud' })

const MEDIA_FILE = /\.(webp|png|jpe?g|gif|avif|webm|mp4)$/i
const VIDEO_FILE = /\.(webm|mp4)$/i
const HASHY = /^([0-9a-f]{24,})(?:_(\d+))?$/i
const run = (cwd, ...a) => execFileSync('git', [...BOT, ...a], { cwd, stdio: 'inherit' })
const out = (cwd, ...a) => execFileSync('git', [...BOT, ...a], { cwd, encoding: 'utf8', maxBuffer: 1 << 28 })
function* walk(dir, rel = '') {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${d.name}` : d.name
    if (d.isDirectory()) yield* walk(path.join(dir, d.name), r)
    else yield r
  }
}

// ---------- versions + manifest items ----------
let versions = []
try { versions = JSON.parse(fs.readFileSync(path.join(root, 'versions.json'), 'utf8')) } catch { console.log('no versions.json yet: pictures will have no version') }
const versionOf = (rel, date) => {
  const m = rel.match(/(?:^|\/)v?(\d{1,2}\.\d{1,2})(?:\/|$)/)
  if (m) return m[1]
  if (!date) return null
  let found = null
  for (const x of [...versions].sort((a, b) => String(a.from).localeCompare(String(b.from)))) if (String(x.from) <= date) found = x.v
  return found
}
function makeItem(rel, size, repo, added) {
  const file = path.basename(rel)
  const stem = file.replace(/\.[^.]+$/, '')
  const dm = rel.match(/(\d{4})\/(\d{2})\/(\d{2})(?:\/|$)/)
  const date = dm ? `${dm[1]}-${dm[2]}-${dm[3]}` : null
  const h = stem.match(HASHY)
  const item = {
    id: rel,
    name: h ? `${date || 'file'} · ${h[1].slice(0, 4)}${h[2] ? '-' + h[2].slice(-3) : ''}` : stem.replace(/[_-]+/g, ' ').trim(),
    kind: VIDEO_FILE.test(file) ? 'video' : 'image',
    ext: file.split('.').pop().toLowerCase(),
    url: `https://${ORG}.github.io/${repo}/${rel.split('/').map(encodeURIComponent).join('/')}`,
    size,
    date,
    version: versionOf(rel, date),
    group: rel.split('/')[0],
  }
  if (added) item.added = added
  return item
}
const writeManifest = (dir, repo, items, extra = {}) => {
  items.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || a.id.localeCompare(b.id))
  const now = new Date().toISOString()
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ version: 1, repo, game, type: 'gallery', layout: 'media', generated: now, updated: now, count: items.length, items, ...extra }) + '\n')
  fs.writeFileSync(path.join(dir, '.nojekyll'), '')
}

// ---------- repos ----------
const remote = name => (MOCK ? `file://${MOCK}/${name}.git` : (TOKEN ? `https://x-access-token:${TOKEN}@github.com/${ORG}/${name}.git` : `https://github.com/${ORG}/${name}.git`))
const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8', env: TOKEN ? { ...process.env, GH_TOKEN: TOKEN } : process.env, stdio: ['ignore', 'pipe', 'pipe'] })
function repoExists(name) {
  if (MOCK) return fs.existsSync(path.join(MOCK, `${name}.git`))
  try { gh('api', `repos/${ORG}/${name}`); return true } catch { return false }
}
function createRepo(name) {
  if (!MOCK && !TOKEN && process.env.GITHUB_ACTIONS) throw new Error(`${name} is needed but the secret GALLERY_TOKEN is not set in this repo (Settings > Secrets and variables > Actions)`)
  console.log(`creating repo ${ORG}/${name} ...`)
  if (MOCK) {
    const bare = path.join(MOCK, `${name}.git`)
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
    execFileSync('git', ['-C', bare, 'config', 'uploadpack.allowFilter', 'true'])
    const seed = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-'))
    execFileSync('git', ['init', '-q', '-b', 'main', seed])
    fs.writeFileSync(path.join(seed, 'README.md'), `# ${name}\n`)
    run(seed, 'add', '.'); run(seed, 'commit', '-qm', 'init'); run(seed, 'push', '-q', bare, 'main')
    return
  }
  gh('api', '-X', 'POST', `orgs/${ORG}/repos`, '-f', `name=${name}`, '-f', 'visibility=public', '-F', 'auto_init=true', '-f', `description=Launcher art for ${game}, part of ${hub} (made by the sync script)`)
  try { gh('api', '-X', 'POST', `repos/${ORG}/${name}/pages`, '-f', 'source[branch]=main', '-f', 'source[path]=/') } catch (e) { console.log('  (Pages could not be switched on automatically: turn it on in Settings > Pages)') }
}
// a light clone: only the folder tree and the manifest, no pictures, so it is fast even for a 1 GB repo
function lightClone(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `part-${name}-`))
  execFileSync('git', ['clone', '-q', '--depth', '1', '--filter=blob:none', '--no-checkout', remote(name), dir], { stdio: 'inherit' })
  run(dir, 'read-tree', 'HEAD') // fill the index without downloading files, so a commit keeps everything already there
  let items = []
  try { items = JSON.parse(out(dir, 'show', 'HEAD:manifest.json')).items || [] } catch {}
  return { name, dir, items, bytes: items.reduce((n, i) => n + i.size, 0) }
}

// add files to a checkout in chunks: copy, commit, push (so no single push is huge)
function addChunks(dir, files, label) {
  let i = 0
  while (i < files.length) {
    let size = 0
    const chunk = []
    while (i < files.length && (!chunk.length || size + files[i].size <= CHUNK)) { chunk.push(files[i]); size += files[i].size; i++ }
    for (const f of chunk) {
      const dest = path.join(dir, f.rel)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.copyFileSync(f.abs, dest)
    }
    const list = path.join(os.tmpdir(), `paths-${process.pid}.txt`)
    fs.writeFileSync(list, chunk.map(f => f.rel).join('\0'))
    run(dir, 'add', `--pathspec-from-file=${list}`, '--pathspec-file-nul')
    run(dir, 'commit', '-qm', `sync launcher art (${chunk.length} files, ${label})`)
    run(dir, 'push', '-q', 'origin', 'HEAD')
    console.log(`  ${label}: pushed ${i}/${files.length}`)
  }
}

// ---------- 1. fetch only the folders we need from upstream ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'upstream-'))
execFileSync('git', ['clone', '--depth', '1', '--filter=blob:none', '--sparse', UPSTREAM, tmp], { stdio: 'inherit' })
run(tmp, 'sparse-checkout', 'set', ...sources.map(s => s.dir))
const upstream = []
for (const s of sources) {
  const from = path.join(tmp, s.dir)
  if (!fs.existsSync(from)) { console.log(`upstream has no ${s.dir}, skipping`); continue }
  for (const rel of walk(from)) {
    if (!MEDIA_FILE.test(rel)) continue
    const abs = path.join(from, rel)
    upstream.push({ rel: `${s.to}/${rel}`, abs, size: fs.statSync(abs).size })
  }
}

// ---------- 2. what do we already have? (this repo + every part) ----------
const listLocal = (dir, rel = '', o = []) => {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (d.name.startsWith('.') || ['manifest.json', 'scripts', 'node_modules'].includes(d.name)) continue
    const r = rel ? `${rel}/${d.name}` : d.name
    if (d.isDirectory()) listLocal(path.join(dir, d.name), r, o)
    else if (MEDIA_FILE.test(d.name)) o.push({ rel: r, size: fs.statSync(path.join(dir, d.name)).size })
  }
  return o
}
let hubPrev = {}
try { hubPrev = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')) } catch {}
const prevAdded = Object.fromEntries((hubPrev.items || []).filter(i => i.added).map(i => [i.id, i.added]))
const hubFiles = listLocal(root)
const known = new Set(hubFiles.map(f => f.rel))
const targets = [{ name: hub, dir: root, bytes: hubFiles.reduce((n, f) => n + f.size, 0), add: [], hub: true }]
for (let n = 2; repoExists(partName(n)); n++) {
  const p = lightClone(partName(n))
  p.items.forEach(i => known.add(i.id))
  targets.push({ ...p, add: [] })
}

// ---------- 3. place every new file, newest first, into the first repo that has room ----------
const fresh = upstream.filter(f => !known.has(f.rel)).sort((a, b) => b.rel.localeCompare(a.rel))
let skipped = 0
for (const f of fresh) {
  if (f.size > MAX_FILE) { skipped++; console.log(`skipping ${f.rel}: over GitHub's 100 MB file limit`); continue }
  let t = targets.find(x => x.bytes + f.size <= LIMIT)
  if (!t) {
    const name = partName(targets.length + 1)
    if (!repoExists(name)) createRepo(name)
    t = { ...lightClone(name), add: [] }
    targets.push(t)
  }
  t.add.push(f)
  t.bytes += f.size
}
console.log(`new files: ${fresh.length - skipped}  ` + targets.map(t => `${t.name}: +${t.add.length} (${(t.bytes / 1048576).toFixed(0)} MB)`).join('  '))

// ---------- 4. write ----------
const added = new Date().toISOString()
for (const t of targets) {
  if (!t.add.length) continue
  addChunks(t.dir, t.add, t.name)
  if (!t.hub) {
    const items = [...t.items, ...t.add.map(f => makeItem(f.rel, f.size, t.name, added))]
    writeManifest(t.dir, t.name, items)
    run(t.dir, 'add', 'manifest.json', '.nojekyll')
    run(t.dir, 'commit', '-qm', 'update manifest')
    run(t.dir, 'push', '-q', 'origin', 'HEAD')
  }
}
fs.rmSync(tmp, { recursive: true, force: true })

// the hub's own manifest: everything in this repo (including pictures you uploaded yourself) + the list of parts
const hubItems = listLocal(root).map(f => makeItem(f.rel, f.size, hub, prevAdded[f.rel] || (hubFiles.some(x => x.rel === f.rel) ? undefined : added)))
const parts = targets.filter(t => !t.hub).map(t => t.name)
const total = hubItems.length + targets.filter(t => !t.hub).reduce((n, t) => n + t.items.length + t.add.length, 0)
writeManifest(root, hub, hubItems, { parts })
const m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'))
m.count = total
fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(m) + '\n')
console.log(`${hub}: ${hubItems.length} files here, ${parts.length} extra repo(s), ${total} files in total`)
