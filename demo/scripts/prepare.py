import argparse
import base64
import functools
import json
import math
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from scenes import CUTS

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "work"
PUBLIC = ROOT / "public"
FPS = 30
VOICE_ID = "onwK4e9ZLuTAKqWW03F9"
MODEL = "eleven_v4"
NARRATION_LEAD_MS = 140
NARRATION_TAIL_MS = 250


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


@functools.cache
def footage_frames(source):
    path = PUBLIC / "footage" / f"{source}.mp4"
    if not path.is_file():
        raise ValueError(f"Missing footage {source}. Record the demo scenes first (see demo/README.md).")
    raw = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-of", "json",
        "-show_entries", "stream=avg_frame_rate,nb_frames",
        str(path),
    ], text=True)
    stream = json.loads(raw)["streams"][0]
    if stream["avg_frame_rate"] != f"{FPS}/1":
        raise ValueError(f"{source} must be {FPS} fps")
    return int(stream["nb_frames"])


def narration(base, sentence_pairs):
    spoken = " ".join(line[0] for line in sentence_pairs)
    cache = WORK / "narration" / f"{base}.json"
    expected = {"voice": VOICE_ID, "model": MODEL, "text": spoken}
    if cache.is_file():
        saved = json.loads(cache.read_text(encoding="utf-8"))
        if saved["request"] == expected:
            return saved["response"]
    print(f"Generating {base}", flush=True)
    raw = subprocess.check_output([
        "bun", "x", "--no-install", "elevenlabs", "text-to-speech", "convert_with_timestamps",
        "--voice-id", VOICE_ID, "--model-id", MODEL, "--language-code", "de",
        "--text", spoken, "--format", "json", "--no-retry",
    ], cwd=ROOT, text=True)
    response = json.loads(raw)
    if not response.get("alignment") or not response.get("audio_base64"):
        raise ValueError(f"No aligned audio returned for {base}")
    write_json(cache, {"request": expected, "response": response})
    return response


def timing(alignment, sentence_pairs, offset_ms):
    source = "".join(alignment["characters"])
    starts = alignment["character_start_times_seconds"]
    ends = alignment["character_end_times_seconds"]
    if len(starts) != len(ends) or len(starts) != len(source):
        raise ValueError("ElevenLabs alignment has inconsistent lengths")
    captions = []
    position = 0
    for spoken, display in sentence_pairs:
        start = source.index(spoken, position)
        position = start + len(spoken)
        from_ms = offset_ms + round(starts[start] * 1000)
        to_ms = offset_ms + round(ends[position - 1] * 1000)
        if to_ms <= from_ms:
            raise ValueError(f"Invalid timing for {display}")
        captions.append({
            "text": display,
            "startMs": from_ms,
            "endMs": to_ms,
            "timestampMs": None,
            "confidence": None,
        })
    return captions


def save_voice(response, base):
    audio = PUBLIC / "voice" / f"{base}.mp3"
    audio.parent.mkdir(parents=True, exist_ok=True)
    audio.write_bytes(base64.b64decode(response["audio_base64"], validate=True))
    duration = subprocess.check_output([
        "ffprobe", "-v", "error", "-of", "csv=p=0",
        "-show_entries", "format=duration", str(audio),
    ], text=True).strip()
    return f"voice/{audio.name}", math.ceil(float(duration) * FPS)


def pairs(scene):
    return [line if isinstance(line, tuple) else (line, line) for line in scene["lines"]]


def shots(scene):
    clips = []
    offset = 0
    for source, start_ms, end_ms in scene.get("clips", []):
        start = round(start_ms * FPS / 1000)
        end = round(end_ms * FPS / 1000)
        if not 0 <= start < end <= footage_frames(source):
            raise ValueError(f"Invalid time range in {source}")
        length = end - start
        clips.append({"src": f"footage/{source}.mp4", "from": offset, "start": start, "length": length})
        offset += length
    return clips


def build_cut(composition):
    slug, script = CUTS[composition]
    scenes = []
    voices = []
    captions = []
    head = 0
    pilot_boundaries = []
    if composition == "WalkthroughPilot":
        sentence_pairs = [pairs(scene)[0] for scene in script[1:]]
        response = narration(slug, sentence_pairs)
        source, length = save_voice(response, slug)
        intro_frames = round(script[0]["hold"] * FPS)
        voices.append({"src": source, "from": intro_frames, "length": length})
        captions = timing(response["alignment"], sentence_pairs, round(intro_frames * 1000 / FPS))
        pilot_boundaries = [round(caption["startMs"] * FPS / 1000) for caption in captions[1:]]
        pilot_boundaries.append(intro_frames + length + round(0.35 * FPS))
    for index, scene in enumerate(script):
        clips = shots(scene)
        clip_frames = sum(clip["length"] for clip in clips)
        duration = max(round(scene["hold"] * FPS), clip_frames)
        if pilot_boundaries and index:
            duration = pilot_boundaries[index - 1] - head
        elif scene.get("lines"):
            base = f"{slug}-{index:02d}"
            sentence_pairs = pairs(scene)
            response = narration(base, sentence_pairs)
            source, length = save_voice(response, base)
            offset = round(NARRATION_LEAD_MS * FPS / 1000)
            audio_start = head + offset
            voices.append({"src": source, "from": audio_start, "length": length})
            captions.extend(timing(response["alignment"], sentence_pairs, round(audio_start * 1000 / FPS)))
            duration = max(duration, offset + length + round(NARRATION_TAIL_MS * FPS / 1000))
        scenes.append({
            "title": scene["title"],
            "lead": scene.get("lead"),
            "from": head,
            "length": duration,
            "clips": clips,
        })
        if not voices and not scene.get("lines") and clips:
            captions.append({
                "text": scene["title"],
                "startMs": round(head * 1000 / FPS),
                "endMs": round((head + duration) * 1000 / FPS),
                "timestampMs": None,
                "confidence": None,
            })
        head += duration
    return {"id": composition, "slug": slug, "length": head, "scenes": scenes, "voices": voices, "captions": captions}


def srt_timestamp(milliseconds):
    seconds, remainder = divmod(milliseconds, 1000)
    minutes, seconds = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours:02}:{minutes:02}:{seconds:02},{remainder:03}"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("cuts", nargs="+", choices=CUTS)
    args = parser.parse_args()
    manifest = WORK / "manifest.json"
    cuts = {cut["id"]: cut for cut in json.loads(manifest.read_text(encoding="utf-8"))} if manifest.is_file() else {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        prepared = [pool.submit(build_cut, composition) for composition in args.cuts]
        for job in prepared:
            cut = job.result()
            srt = ROOT / "out" / f"{cut['slug']}.srt"
            srt.parent.mkdir(parents=True, exist_ok=True)
            srt.write_text("\n".join(
                f"{index}\n{srt_timestamp(line['startMs'])} --> {srt_timestamp(line['endMs'])}\n{line['text']}\n"
                for index, line in enumerate(cut["captions"], 1)
            ), encoding="utf-8")
            cuts[cut["id"]] = cut
            print(f"{cut['id']}: {cut['length']} frames, {len(cut['captions'])} captions", flush=True)
    write_json(manifest, list(cuts.values()))


if __name__ == "__main__":
    main()
