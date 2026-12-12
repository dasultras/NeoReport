import argparse
import json
import shutil
import struct
import subprocess
import sys
from pathlib import Path

from prepare import FPS, ROOT, WORK

DELIVERY = ROOT / "out"
FFMPEG_SKILL = Path.home() / ".agents" / "skills" / "ffmpeg-skill" / "scripts"


def ffmpeg_skill(tool, *args):
    return json.loads(subprocess.check_output(
        [sys.executable, str(FFMPEG_SKILL / f"{tool}.py"), *map(str, args), "--json-brief"],
        text=True,
    ))


def faststart(path):
    with path.open("rb") as mp4:
        while header := mp4.read(8):
            size, box = struct.unpack(">I4s", header)
            if box == b"moov":
                return True
            if box == b"mdat" or size < 8:
                return False
            mp4.seek(size - 8, 1)
    return False


def deliver(cut):
    slug = cut["slug"]
    source = WORK / f"{slug}.mp4"
    target = DELIVERY / f"{slug}.mp4"
    if cut["voices"]:
        loudness = ffmpeg_skill("loudness", source, "-I", -14.5, "--tp", -1.85, "-o", target, "--overwrite")
        result = loudness["result"]
        lufs = float(result["input_i"])
        peak = float(result["input_tp"])
        if not -15.5 <= lufs <= -13.5 or peak > -1.55:
            raise ValueError(f"{slug} outside delivery loudness range: {lufs} LUFS, {peak} dBTP")
    else:
        shutil.copyfile(source, target)
        lufs, peak = None, None
    probe = ffmpeg_skill("probe", target)
    video = probe["video"]
    expected = (1920, 1080, FPS, cut["length"], bool(cut["voices"]), "h264")
    actual = (video["width"], video["height"], video["fps"], video["nb_frames"], bool(probe["audio"]), video["codec"])
    if actual != expected or video["variable_frame_rate_suspected"] or not faststart(target):
        raise ValueError(f"Invalid delivery stream in {slug}: {actual}, expected {expected}")
    if any(video[field] != "bt709" for field in ("color_space", "color_primaries", "color_transfer")):
        raise ValueError(f"Missing Rec. 709 tags in {slug}")
    poster_time = cut["scenes"][0]["length"] / FPS - 0.2
    poster = ffmpeg_skill("look", target, "--at", poster_time, "--width", 1920, "--no-timecode",
                         "-o", WORK / f"{slug}-poster.png", "--overwrite")
    shutil.copyfile(poster["outputs"][0], DELIVERY / f"{slug}-poster.png")
    ffmpeg_skill("look", target, "--tiles", "3x3", "--width", 1920, "--no-timecode",
                 "-o", WORK / f"{slug}-sheet.png", "--overwrite")
    print(json.dumps({"file": target.name, "seconds": probe["duration"], "lufs": lufs, "dBTP": peak}), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("cuts", nargs="+")
    args = parser.parse_args()
    if not FFMPEG_SKILL.is_dir():
        parser.error("Install ffmpeg-skill for Codex before mastering")
    cuts = {cut["id"]: cut for cut in json.loads((WORK / "manifest.json").read_text(encoding="utf-8"))}
    DELIVERY.mkdir(exist_ok=True)
    for composition in args.cuts:
        deliver(cuts[composition])


if __name__ == "__main__":
    main()
