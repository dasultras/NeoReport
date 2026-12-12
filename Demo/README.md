# NeoReport video demo

Remotion renders the trailer, walkthrough, and overview at 1920 × 1080 and 30 fps. The screen recordings in `public/footage/` use NeoReport development fixtures. The Paperless clip starts at the document detail. Remocn provides the title animation, and ElevenLabs generates the German narration and caption timings.

## Render the silent trailer

From the repository root, with Node.js 26, Python 3, and FFmpeg on `PATH`:

```sh
cd Demo
npm ci
npm exec -- shadcn add @remocn/soft-blur-in --yes
python3 scripts/prepare.py Trailer
npm run check
npm exec -- remotion render src/index.tsx Trailer work/a-trailer.mp4 --color-space=bt709 --crf=16
```

The MP4 is in `work/` and the SRT is in `out/`. Edit the shots and captions in `scripts/scenes.py`. Run `npm run studio` to preview the prepared compositions.

## Render the narrated cuts

Run this from `Demo/`:

```sh
npm exec -- elevenlabs auth login
python3 scripts/prepare.py Walkthrough Overview
npm exec -- remotion render src/index.tsx Walkthrough work/b-walkthrough.mp4 --color-space=bt709 --crf=16
npm exec -- remotion render src/index.tsx Overview work/c-entscheider.mp4 --color-space=bt709 --crf=16
```

For the pilot, prepare `WalkthroughPilot` and render it to `work/b-pilot.mp4`. The prepare script caches narration under `work/narration/`. It writes one SRT per cut from the same timings used for the rendered captions.

## Master and package

Install the [FFmpeg skill for Codex](https://github.com/kajisho5/ffmpeg-skill) and make sure FFmpeg 6.1+ is on `PATH`.

```sh
npx --yes ffmpeg-skill@4.40.16 --codex
python3 scripts/deliver.py Trailer Walkthrough Overview
```

The script puts the mastered MP4s and posters beside the SRT files in `out/`. It checks resolution, frame count, frame rate, Rec. 709 tags, Faststart, and narration loudness.
