# NeoReport video demo

Remotion renders the trailer, walkthrough, and overview at 1920 × 1080 and 30 fps. Playwright records the NeoReport E2E fixtures into `public/footage/`. The Paperless clip starts at the document detail. Remocn provides the title animation, and ElevenLabs generates the German narration and caption timings.

## Record the footage

Install Node.js 26, Bun, Typst 0.14.2, Python 3, Docker with Compose, and FFmpeg with libx264 on `PATH`. Run the recording steps from the repository root.

```sh
bun install --frozen-lockfile
bun x --no-install playwright install chromium
docker compose -f compose.dev.yml up -d --wait
bun x --no-install playwright test --config demo/playwright.config.ts
```

The recorder starts the app with the E2E template repository and writes MP4 clips into `demo/public/footage/`. Set `E2E_PORT` when port 3000 is already in use.

## Render the silent trailer

After recording the footage, start the render from the repository root.

```sh
cd demo
bun install --frozen-lockfile
bun x --no-install shadcn add @remocn/soft-blur-in --yes
python3 scripts/prepare.py Trailer
bun run verify
bun x --no-install remotion render src/index.tsx Trailer work/a-trailer.mp4 --color-space=bt709 --crf=16
```

The MP4 is in `work/` and the SRT is in `out/`. Edit the shots and captions in `scripts/scenes.py`. Run `bun run studio` to preview the prepared compositions.

## Render the narrated cuts

Run the narration and render commands from `demo/`.

```sh
bun x --no-install elevenlabs auth login
python3 scripts/prepare.py Walkthrough Overview
bun x --no-install remotion render src/index.tsx Walkthrough work/b-walkthrough.mp4 --color-space=bt709 --crf=16
bun x --no-install remotion render src/index.tsx Overview work/c-entscheider.mp4 --color-space=bt709 --crf=16
```

For the pilot, prepare `WalkthroughPilot` and render it to `work/b-pilot.mp4`. The prepare script caches narration under `work/narration/`. It writes one SRT per cut from the same timings used for the rendered captions.

## Master and package

Make sure FFmpeg 6.1+ is on `PATH`. From `demo/`, restore the [FFmpeg skill](https://github.com/kajisho5/ffmpeg-skill) pinned in `skills-lock.json`.

```sh
bun x skills@1.10.1 install --frozen-lockfile --agent codex
python3 scripts/deliver.py Trailer Walkthrough Overview
```

The script puts the mastered MP4s and posters beside the SRT files in `out/`. It checks resolution, frame count, frame rate, Rec. 709 tags, Faststart, and narration loudness.
