# Gallery sync (auto-overflow)

Put `.github/` and `scripts/` at the ROOT of each hub repo (genshin-gallery, zzz-gallery, ...).

## One-time token (the only manual step)
GitHub does not let an Action create repos in an org without your own token.
1. GitHub > Settings > Developer settings > Personal access tokens > Tokens (classic) > Generate new token.
2. Tick the `repo` scope (and `admin:org` is NOT needed if you own the org). Make sure you are an owner of vei-z-assets.
3. In EACH hub repo: Settings > Secrets and variables > Actions > New repository secret, name `GALLERY_TOKEN`, paste the token.
4. Settings > Actions > General > Workflow permissions: Read and write.
5. Actions > sync launcher art > Run workflow.

First run for Genshin is big (~3.5 GB of videos): it fills genshin-gallery to ~850 MB, then makes genshin-gallery2, 3, 4 itself. If a run hits the 6 hour limit, run it again: it continues where it stopped.
If a new repo's Pages is not on, the Action log says so: Settings > Pages > main / root.

## Or run it from your own PC (no token needed)
If `gh auth login` is done on your PC (like for `npm run assets`):
  git clone https://github.com/vei-z-assets/genshin-gallery && cd genshin-gallery
  node scripts/sync-launcher-art.mjs
  git add -A && git commit -m sync && git push
It creates genshin-gallery2, 3... with your own login.

## Other games (zzz, hsr, hi3, nexus-anima, petit-planet)
From inside genshin-gallery:
  node scripts/sync-launcher-art.mjs --game zzz        (one game)
  node scripts/sync-launcher-art.mjs --game all        (every game)
It creates <game>-gallery, copies the script + workflow in, fills it and pushes. Then add "gallery" to that game's categories in assets.config.json.

## Folder layout
The hub can live anywhere, e.g. C:\Users\veizou\vei-z\public\content\genshin\gallery  (the repo name is read from its GitHub address).
Put your own pictures in misc/ : the launcher "cloud" art is saved there too. launcher/ and video/ are filled by the script.

## Look-alike videos
The same clip is sometimes uploaded again on another day (different file, so a different hash). The script compares videos with ffmpeg and keeps only the biggest copy.
ffmpeg is already on GitHub's machines. On your PC:  winget install ffmpeg   (then open a new cmd window). Without ffmpeg this check is skipped.
If it ever removes two clips that are really different, raise the number:  set SIMILAR_BITS=10   (lower = stricter, default 18).
