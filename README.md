# iffy harvester

A local reference-media library for animation work. Search YouTube and Reddit for the kind of motion you're studying, and get a browsable shelf of short clips with contact sheets — so you can watch a walk cycle from ten angles before animating your own.

![gallery](docs/screenshot.png)

## What it does

- **Search by need** — type `roblox walk cycle` and get matching videos and images from YouTube and Reddit.
- **Clips, not videos** — every video is trimmed to 60s (configurable) and normalized to h264 mp4.
- **Contact sheets** — each clip gets a grid of frames so you can judge the motion at a glance.
- **Keep / reject** — curate your library in the gallery; kept-only view, filters, sorting.
- **Dedupe** — identical media is skipped by content hash.
- **Local and private** — everything lives in `library/` on your machine. Optional Cloudflare tunnel makes it reachable from your phone.

## Requirements

- Node.js 20.12+
- [ffmpeg](https://ffmpeg.org/) on PATH
- Windows/macOS/Linux (scripts target Windows)

## Quick start

```bash
npm run setup:ytdlp     # downloads yt-dlp into bin/
npm run serve           # gallery at http://localhost:4000
```

Open http://localhost:4000, type what you need into the search box, press **harvest**.

Command line instead:

```bash
npm run search -- "roblox walk cycle" --count 8
npm run search -- "minecraft sword swing" --sources youtube
npm run list
```

Try it without downloading anything:

```bash
npm run selftest        # three generated demo clips
npm run check:reddit    # verifies reddit search + media reachability
```

## How it works

```
query ──> YouTube (yt-dlp search)  ──┐
      └─> Reddit  (archive search)  ──┴─> dedupe -> clip/normalize -> poster + contact sheet -> gallery
```

- **YouTube** — yt-dlp search, clip section download, 720p max.
- **Reddit** — posts come from public archives (Arctic Shift, PullPush) so no account is required for search; images and GIFs download directly.
- **Hosted Reddit videos** — v.redd.it refuses anonymous downloads; yt-dlp reads your browser session when `YTDLP_COOKIES_FROM_BROWSER=chrome` is set (close the browser first).

## Configuration

`config.json`:

| Key | Meaning |
| --- | --- |
| `maxClipSeconds` | Longest clip kept (default 60) |
| `defaultCount` | Items per harvest |
| `minRedditScore` | Minimum upvotes to consider |
| `maxFileMB` | Download size cap |
| `subreddits` | Where Reddit searches look |
| `queries` | Remembered queries |

`.env` (optional, gitignored): Reddit API credentials and `YTDLP_COOKIES_FROM_BROWSER`. See `.env.example`.

## Reaching it from your phone

```bash
start-gallery.cmd      # terminal 1
start-tunnel.cmd       # terminal 2, prints a trycloudflare.com link
```

The link changes every time the tunnel starts and only lives while it runs. For a permanent address on your own PC, reserve a free static domain at ngrok.com, then run once:

```bash
bin\ngrok.exe config add-authtoken YOUR_TOKEN
```

and start the tunnel with your reserved domain:

```bash
start-ngrok.cmd your-name.ngrok-free.app
```

If `HARVEST_KEY` is set, open `https://your-name.ngrok-free.app/?key=YOUR_KEY` once per device; the key is then remembered in a cookie.

## Deploying to a server

GitHub Pages cannot run this app (it needs Node, ffmpeg and yt-dlp). Any Docker host works — the repo ships a `Dockerfile`:

```bash
docker build -t iffy-harvester .
docker run -p 4000:4000 -e HARVEST_KEY=choose-a-long-key -v harvest-data:/app/library iffy-harvester
```

On Render/Railway/Fly, point at this repo; the Dockerfile is detected. Set `HARVEST_KEY` and mount `/app/library` as a volume. Note: hosted instances are publicly reachable, so keep the key on, and most free tiers wipe the volume on redeploy.

## Personal use

This is a personal study tool for gathering references. Downloaded media belongs to its original creators — use it to learn from, not to republish. Respect the terms of the platforms it reads from.
