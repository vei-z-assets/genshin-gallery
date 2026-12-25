// Runs inside the HUB gallery repo (genshin-gallery, zzz-gallery, ...), by the GitHub Action every day, or by hand:
//   node scripts/sync-launcher-art.mjs          (run in the hub folder)
//   node scripts/sync-launcher-art.mjs --push   (same, then commits + pushes everything, your own pictures too)
// It copies the launcher pictures AND videos of ONE game from UIGF-org/HoYoPlay-Launcher-Background:
//   output/hoyoplay_global_pure/<game>_global/...        ->  launcher/...
//   output/hoyoplay_global_text/<game>_global/video/...  ->  launcher/...  (videos sit next to the pictures, same date folders)
//   output/cloud_sg/...  (Genshin only)                  ->  misc/...   (same folder you put your own pictures in)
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

const run = (cwd, ...a) => execFileSync('git', [...BOT, ...a], { cwd, stdio: 'inherit' })
const out = (cwd, ...a) => execFileSync('git', [...BOT, ...a], { cwd, encoding: 'utf8', maxBuffer: 1 << 28 })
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
  gh('api', '-X', 'POST', `orgs/${ORG}/repos`, '-f', `name=${name}`, '-f', 'visibility=public', '-F', 'auto_init=true', '-f', `description=Launcher art for ${name.replace(/-gallery\d*$/, '')}, made by the sync script`)
  try { gh('api', '-X', 'POST', `repos/${ORG}/${name}/pages`, '-f', 'source[branch]=main', '-f', 'source[path]=/') } catch (e) { console.log('  (Pages could not be switched on automatically: turn it on in Settings > Pages)') }
}
const argv = process.argv.slice(2)
const flag = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : '' }
const WORKFLOW = `name: sync launcher art
on:
  schedule:
    - cron: '17 3 * * *'
  workflow_dispatch:
permissions:
  contents: write
jobs:
  sync:
    runs-on: ubuntu-latest
    timeout-minutes: 340
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 22
      - run: node scripts/sync-launcher-art.mjs
        env:
          GALLERY_TOKEN: \${{ secrets.GALLERY_TOKEN }}
          GH_TOKEN: \${{ secrets.GALLERY_TOKEN }}
      - name: commit if something changed
        run: |
          git config user.name "launcher-art-bot"
          git config user.email "launcher-art-bot@users.noreply.github.com"
          git add -A
          git diff --cached --quiet || (git commit -m "sync launcher art" && git push)
`
const GAMEARG = flag('--game')
const SELF = new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
if (GAMEARG === 'all' || GAMEARG.includes(',')) {
  // several games one after another:  --game all   or   --game zzz,hsr,petit-planet
  for (const id of GAMEARG === 'all' ? Object.keys(GAMES) : GAMEARG.split(',').map(x => x.trim()).filter(Boolean)) {
    console.log(`\n===== ${id} =====`)
    try { execFileSync(process.execPath, [SELF, '--game', id], { stdio: 'inherit' }) } catch { console.log(`${id} failed, going on with the next one`) }
  }
  process.exit(0)
}
if (GAMEARG) {
  if (!GAMES[GAMEARG]) { console.log(`unknown game "${GAMEARG}". Use one of: ${Object.keys(GAMES).join(', ')}, or all`); process.exit(1) }
  // make (or find) <game>-gallery next to where we are, with the script + workflow inside, then work in it
  const name = `${GAMEARG}-gallery`
  // inside your site's public/content/<game>/ layout the folder is  content/<game>/gallery ; elsewhere it is ./<game>-gallery
  let content = ''
  for (let d = process.cwd(); path.dirname(d) !== d; d = path.dirname(d)) if (path.basename(d) === 'content') { content = d; break }
  const base = /-gallery\d*$/.test(path.basename(process.cwd())) ? path.dirname(process.cwd()) : process.cwd()
  const dir = content ? path.join(content, GAMEARG, 'gallery') : path.join(base, name)
  if (!repoExists(name)) createRepo(name)
  if (!fs.existsSync(dir)) execFileSync('git', ['clone', '-q', remote(name), dir], { stdio: 'inherit' })
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true })
  fs.mkdirSync(path.join(dir, '.github/workflows'), { recursive: true })
  fs.copyFileSync(SELF, path.join(dir, 'scripts/sync-launcher-art.mjs'))
  fs.writeFileSync(path.join(dir, '.github/workflows/sync-launcher-art.yml'), WORKFLOW)
  process.chdir(dir)
  process.env.SYNC_AUTOPUSH = '1'
}
const root = process.cwd()
const remoteName = () => { try { return execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8' }).trim().replace(/\/+$/, '').replace(/\.git$/, '').split(/[\/:]/).pop() } catch { return '' } }
// the folder can be called anything (public/content/genshin/gallery): the repo name comes from the GitHub address
const hub = (process.env.GITHUB_REPOSITORY || '').split('/')[1] || remoteName() || path.basename(root)
const game = hub.replace(/-gallery\d*$/, '')
const cfg = GAMES[game]
if (!cfg || /\d$/.test(hub)) { console.log(`"${hub}" is not a hub gallery repo I know. Expected one of: ${Object.keys(GAMES).map(g => g + '-gallery').join(', ')}`); process.exit(1) }
const partName = n => `${hub}${n}` // n = 2, 3, ...

const sources = [{ dir: `output/hoyoplay_global_pure/${cfg.biz}_global`, to: 'launcher' }, { dir: `output/hoyoplay_global_text/${cfg.biz}_global/video`, to: 'launcher' }]
if (cfg.cloud) sources.push({ dir: 'output/cloud_sg', to: 'misc', src: 'cloud' })

const MEDIA_FILE = /\.(webp|png|jpe?g|gif|avif|webm|mp4)$/i
const VIDEO_FILE = /\.(webm|mp4)$/i
const HASHY = /^([0-9a-f]{24,})(?:_(\d+))?$/i
function* walk(dir, rel = '') {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${d.name}` : d.name
    if (d.isDirectory()) yield* walk(path.join(dir, d.name), r)
    else yield r
  }
}


// width x height from the file header (png / jpg / webp), no packages needed
function imageSize(file) {
  const fd = fs.openSync(file, 'r')
  try {
    const b = Buffer.alloc(65536)
    const n = fs.readSync(fd, b, 0, b.length, 0)
    if (b.toString('latin1', 1, 4) === 'PNG') return [b.readUInt32BE(16), b.readUInt32BE(20)]
    if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
      const t = b.toString('latin1', 12, 16)
      if (t === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)]
      if (t === 'VP8L') { const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1] }
      if (t === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff]
    }
    if (b[0] === 0xff && b[1] === 0xd8) {
      let i = 2
      while (i + 9 < n) {
        if (b[i] !== 0xff) { i++; continue }
        const m = b[i + 1]
        if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]
        i += 2 + b.readUInt16BE(i + 2)
      }
    }
  } catch {} finally { fs.closeSync(fd) }
  return null
}

// ---------- versions + manifest items ----------
let versions = []
// built-in version dates for Genshin (from 5.8 on they come from announcements, the older ones and 6.4-6.7 are the usual 6-week rhythm: fix any date in versions.json)
const DEFAULT_VERSIONS = {
  genshin: [['4.0', '2023-08-16'], ['4.1', '2023-09-27'], ['4.2', '2023-11-08'], ['4.3', '2023-12-20'], ['4.4', '2024-01-31'], ['4.5', '2024-03-13'], ['4.6', '2024-04-24'], ['4.7', '2024-06-05'], ['4.8', '2024-07-17'], ['5.0', '2024-08-28'], ['5.1', '2024-10-09'], ['5.2', '2024-11-20'], ['5.3', '2025-01-01'], ['5.4', '2025-02-12'], ['5.5', '2025-03-26'], ['5.6', '2025-05-07'], ['5.7', '2025-06-18'], ['5.8', '2025-07-30'], ['6.0', '2025-09-10'], ['6.1', '2025-10-22'], ['6.2', '2025-12-03'], ['6.3', '2026-01-14'], ['6.4', '2026-02-25'], ['6.5', '2026-04-08'], ['6.6', '2026-05-20'], ['6.7', '2026-07-01'], ['7.0', '2026-08-12'], ['7.1', '2026-09-23'], ['7.2', '2026-11-04'], ['7.3', '2026-12-16']],
}
try { versions = JSON.parse(fs.readFileSync(path.join(root, 'versions.json'), 'utf8')) } catch {
  if (DEFAULT_VERSIONS[game]) {
    versions = DEFAULT_VERSIONS[game].map(([v, from]) => ({ v, from }))
    fs.writeFileSync(path.join(root, 'versions.json'), JSON.stringify(versions, null, 2) + '\n')
    console.log('made versions.json with the known version dates (edit it any time)')
  } else console.log('no versions.json yet: pictures will have no version')
}
const PRELOAD_DAYS = 15 // launcher art goes up days before a version: a version starts (from - 15 days)
const early = d => { const t = new Date(String(d) + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - PRELOAD_DAYS); return t.toISOString().slice(0, 10) }
const versionOf = (rel, date) => {
  const m = rel.match(/(?:^|\/)v?(\d{1,2}\.\d{1,2})(?:\/|$)/)
  if (m) return m[1]
  if (!date) return null
  let found = null
  for (const x of [...versions].sort((a, b) => String(a.from).localeCompare(String(b.from)))) if (early(x.from) <= date) found = x.v
  return found
}
function makeItem(rel, size, repo, added, fp) {
  const file = path.basename(rel)
  const stem = file.replace(/\.[^.]+$/, '')
  const dm = rel.match(/(\d{4})\/(\d{2})\/(\d{2})(?:\/|$)/)
  const date = dm ? `${dm[1]}-${dm[2]}-${dm[3]}` : null
  const h = stem.match(HASHY)
  const item = {
    id: rel,
    name: h ? '' : stem.replace(/[_-]+/g, ' ').trim(),
    kind: VIDEO_FILE.test(file) ? 'video' : 'image',
    ext: file.split('.').pop().toLowerCase(),
    url: `https://${ORG}.github.io/${repo}/${rel.split('/').map(encodeURIComponent).join('/')}`,
    size,
    date,
    version: versionOf(rel, date),
    group: rel.split('/')[0],
  }
  if (added) item.added = added
  if (fp) item.fp = fp
  return item
}
const writeManifest = (dir, repo, items, extra = {}) => {
  items.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || a.id.localeCompare(b.id))
  const now = new Date().toISOString()
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ version: 1, repo, game, type: 'gallery', layout: 'media', generated: now, updated: now, count: items.length, items, ...extra }) + '\n')
  fs.writeFileSync(path.join(dir, '.nojekyll'), '')
}

// a light clone: only the folder tree and the manifest, no pictures, so it is fast even for a 1 GB repo
function lightClone(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `part-${name}-`))
  execFileSync('git', ['clone', '-q', '--depth', '1', '--filter=blob:none', '--no-checkout', remote(name), dir], { stdio: 'inherit' })
  run(dir, 'read-tree', 'HEAD') // fill the index without downloading files, so a commit keeps everything already there
  let items = []
  try { items = JSON.parse(out(dir, 'show', 'HEAD:manifest.json')).items || [] } catch {}
  return { name, dir, items, oldItems: items.map(i => i), bytes: items.reduce((n, i) => n + i.size, 0) }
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
// --local: do not look at the upstream at all, just re-read THIS folder (your own pictures too) and rebuild manifest.json. Used by  npm run assets.
const LOCAL = argv.includes('--local')
const tmp = LOCAL ? '' : fs.mkdtempSync(path.join(os.tmpdir(), 'upstream-'))
if (!LOCAL) {
  execFileSync('git', ['clone', '--depth', '1', '--filter=blob:none', '--sparse', UPSTREAM, tmp], { stdio: 'inherit' })
  run(tmp, 'sparse-checkout', 'set', ...sources.map(s => s.dir))
}
const upstream = []
for (const s of LOCAL ? [] : sources) {
  const from = path.join(tmp, s.dir)
  if (!fs.existsSync(from)) { console.log(`upstream has no ${s.dir}, skipping`); continue }
  for (const rel of walk(from)) {
    if (!MEDIA_FILE.test(rel)) continue
    const abs = path.join(from, rel)
    upstream.push({ rel: `${s.to}/${rel}`, abs, size: fs.statSync(abs).size, src: s.src })
  }
}

// cloud_sg is full of the same art at several sizes: keep only the biggest size
const rejected = new Set()
{
  const cloud = upstream.filter(f => f.src === 'cloud' && !VIDEO_FILE.test(f.rel))
  for (const f of cloud) f.dim = imageSize(f.abs)
  const best = Math.max(0, ...cloud.map(f => (f.dim ? f.dim[0] * f.dim[1] : 0)))
  for (const f of cloud) if (!f.dim || f.dim[0] * f.dim[1] < best) rejected.add(f.rel)
  if (cloud.length) console.log(`cloud: keeping ${cloud.length - rejected.size} of ${cloud.length} (biggest size only)`)
}
// videos come in many copies of the same clip (same hash, different number after the _): keep the biggest copy
{
  const groups = new Map()
  for (const f of upstream.filter(f => VIDEO_FILE.test(f.rel))) {
    const m = path.basename(f.rel).match(/^([0-9a-f]{24,})_/i)
    if (!m) continue
    const k = path.dirname(f.rel) + '/' + m[1]
    groups.set(k, [...(groups.get(k) || []), f])
  }
  let drop = 0
  for (const list of groups.values()) {
    list.sort((a, b) => b.size - a.size)
    for (const f of list.slice(1)) { rejected.add(f.rel); drop++ }
  }
  if (drop) console.log(`videos: dropping ${drop} duplicate copies, keeping one per clip`)
}
for (let i = upstream.length - 1; i >= 0; i--) if (rejected.has(upstream[i].rel)) upstream.splice(i, 1)
for (const rel of rejected) { try { fs.rmSync(path.join(root, rel)) } catch {} } // drop smaller copies already in this repo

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
// older runs used cloud/ and video/ : everything lives in launcher/ and misc/ now
for (const [from, into] of [['cloud', 'misc'], ['video', 'launcher']]) {
  if (!fs.existsSync(path.join(root, from))) continue
  for (const rel of [...walk(path.join(root, from))]) {
    const a = path.join(root, from, rel), b = path.join(root, into, rel)
    if (fs.existsSync(b)) { fs.rmSync(a); continue }
    fs.mkdirSync(path.dirname(b), { recursive: true }); fs.renameSync(a, b)
  }
  fs.rmSync(path.join(root, from), { recursive: true, force: true })
  console.log(`moved ${from}/ into ${into}/`)
}
for (const rel of rejected) { try { fs.rmSync(path.join(root, rel)) } catch {} } // unwanted copies that just arrived from video/ or cloud/
const norm = id => id.replace(/^video\//, 'launcher/').replace(/^cloud\//, 'misc/') // old paths still used in the extra repos
const hubFiles = listLocal(root)
const known = new Set(hubFiles.map(f => f.rel))
const targets = [{ name: hub, dir: root, bytes: hubFiles.reduce((n, f) => n + f.size, 0), add: [], hub: true }]
for (let n = 2; !LOCAL && repoExists(partName(n)); n++) {
  const p = lightClone(partName(n))
  p.items.forEach(i => known.add(norm(i.id)))
  targets.push({ ...p, add: [] })
}

// ---------- 2b. the same clip uploaded again on another day (different file, so a different hash) ----------
// For every video a small "fingerprint" is made with ffmpeg: its length + a tiny grey picture of 3 moments. Two videos with the same length and
// almost the same pictures are the same clip: only the biggest copy is kept. Fingerprints are saved in manifest.json (field "fp"), so each video is only looked at once.
// Needs ffmpeg (already on GitHub's machines; on Windows:  winget install ffmpeg ). Without it this step is skipped.
const SIMILAR = Number(process.env.SIMILAR_BITS) || 18 // how many of the 192 picture bits may differ
const fpSkipped = new Set(hubPrev.skipped || [])
const haveFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true } catch { return false } })()
function fingerprint(src) {
  let dur = 0
  try { execFileSync('ffmpeg', ['-hide_banner', '-i', src], { stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) {
    const m = String(e.stderr || '').match(/Duration: (\d+):(\d+):([\d.]+)/)
    if (m) dur = +m[1] * 3600 + +m[2] * 60 + +m[3]
  }
  if (!dur) return null
  let hex = ''
  for (const at of [0.25, 0.5, 0.75]) {
    let px
    try { px = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(Math.max(0.2, dur * at)), '-i', src, '-frames:v', '1', '-vf', 'scale=9:8:flags=area,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 20, stdio: ['ignore', 'pipe', 'ignore'] }) } catch { return null }
    if (px.length < 72) return null
    let bits = 0n
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits = (bits << 1n) | (px[y * 9 + x] > px[y * 9 + x + 1] ? 1n : 0n)
    hex += bits.toString(16).padStart(16, '0')
  }
  return `${dur.toFixed(1)}:${hex}`
}
const bitsOf = fp => BigInt('0x' + fp.split(':')[1])
const popcount = n => { let c = 0; while (n) { c += Number(n & 1n); n >>= 1n } return c }
const similar = (a, b) => Math.abs(parseFloat(a) - parseFloat(b)) <= 0.6 && popcount(bitsOf(a) ^ bitsOf(b)) <= SIMILAR
const prevFp = Object.fromEntries((hubPrev.items || []).filter(i => i.fp).map(i => [norm(i.id), i.fp]))
const fpOf = new Map() // rel -> fingerprint, for the hub's files
if (!LOCAL) {
  const cands = []
  for (const f of hubFiles) if (VIDEO_FILE.test(f.rel)) cands.push({ id: f.rel, size: f.size, fp: prevFp[f.rel], src: path.join(root, f.rel) })
  for (const t of targets) if (!t.hub) for (const i of t.items) if (i.kind === 'video') cands.push({ id: norm(i.id), size: i.size, fp: i.fp, src: i.url, part: t, item: i })
  for (const f of upstream) if (VIDEO_FILE.test(f.rel) && !known.has(f.rel) && !fpSkipped.has(f.rel)) cands.push({ id: f.rel, size: f.size, fp: undefined, src: f.abs, up: f })
  const need = cands.filter(c => !c.fp)
  if (need.length && !haveFfmpeg) console.log(`ffmpeg not found: ${need.length} videos not compared (install it with  winget install ffmpeg  to remove look-alike videos)`)
  else if (need.length) {
    console.log(`looking at ${need.length} videos to find look-alikes ...`)
    let n = 0
    for (const c of need) { c.fp = fingerprint(c.src) || undefined; if (++n % 25 === 0) console.log(`  ${n}/${need.length}`) }
  }
  for (const c of cands) { if (c.fp) { if (c.item) c.item.fp = c.fp; if (c.up) c.up.fp = c.fp; fpOf.set(c.id, c.fp) } }
  const kept = []
  let dropped = 0
  for (const c of cands.filter(c => c.fp).sort((a, b) => b.size - a.size || a.id.localeCompare(b.id))) {
    if (kept.some(k => similar(k.fp, c.fp))) { rejected.add(c.id); fpSkipped.add(c.id); dropped++ } else kept.push(c)
  }
  if (dropped) console.log(`videos: ${dropped} look-alike copies of the same clip will not be kept`)
}
for (const rel of rejected) { try { fs.rmSync(path.join(root, rel)) } catch {} }

// ---------- 3. place every new file, newest first, into the first repo that has room ----------
const fresh = upstream.filter(f => !known.has(f.rel) && !rejected.has(f.rel) && !fpSkipped.has(f.rel)).sort((a, b) => b.rel.localeCompare(a.rel))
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
  if (t.add.length) addChunks(t.dir, t.add, t.name)
  if (t.hub) continue
  // extra repos: drop copies we no longer want, re-check versions, rewrite the list only if something changed
  const gone = t.items.filter(i => rejected.has(norm(i.id))).map(i => i.id)
  if (gone.length) {
    const list = path.join(os.tmpdir(), `gone-${process.pid}.txt`)
    fs.writeFileSync(list, gone.join('\0'))
    run(t.dir, 'rm', '-q', '--cached', '--ignore-unmatch', `--pathspec-from-file=${list}`, '--pathspec-file-nul')
    console.log(`  ${t.name}: removed ${gone.length} unwanted copies`)
  }
  const keep = t.items.filter(i => !gone.includes(i.id)).map(i => ({ ...i, group: norm(i.id).split('/')[0], name: HASHY.test(path.basename(i.id).replace(/\.[^.]+$/, '')) ? '' : i.name, version: versionOf(i.id, i.date) }))
  t.items = [...keep, ...t.add.map(f => makeItem(f.rel, f.size, t.name, added, f.fp))]
  t.add = []
  const before = JSON.stringify(t.oldItems)
  if (gone.length || before !== JSON.stringify(t.items)) {
    writeManifest(t.dir, t.name, t.items)
    run(t.dir, 'add', 'manifest.json', '.nojekyll')
    run(t.dir, 'commit', '-qm', 'update manifest')
    run(t.dir, 'push', '-q', 'origin', 'HEAD')
  }
}
if (tmp) fs.rmSync(tmp, { recursive: true, force: true })

// the hub's own manifest: everything in this repo (including pictures you uploaded yourself) + the list of parts
const hubItems = listLocal(root).map(f => makeItem(f.rel, f.size, hub, prevAdded[f.rel] || (hubFiles.some(x => x.rel === f.rel) ? undefined : added), fpOf.get(f.rel) || prevFp[f.rel]))
// in --local mode the extra repos are not opened: keep the list of them and their count from the last full run
const parts = LOCAL ? hubPrev.parts || [] : targets.filter(t => !t.hub).map(t => t.name)
const total = hubItems.length + (LOCAL ? Math.max(0, (hubPrev.count || 0) - (hubPrev.items || []).length) : targets.filter(t => !t.hub).reduce((n, t) => n + t.items.length, 0))
writeManifest(root, hub, hubItems, { parts, skipped: [...fpSkipped].sort() })
const m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'))
m.count = total
fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(m) + '\n')
console.log(`${hub}: ${hubItems.length} files here, ${parts.length} extra repo(s), ${total} files in total`)
if (process.env.SYNC_AUTOPUSH || argv.includes('--push')) {
  run(root, 'add', '-A')
  try { execFileSync('git', [...BOT, 'diff', '--cached', '--quiet'], { cwd: root }) } catch { run(root, 'commit', '-qm', 'sync launcher art'); run(root, 'push', '-q', 'origin', 'HEAD') }
}
