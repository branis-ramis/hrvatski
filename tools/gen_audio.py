#!/usr/bin/env python3
"""Generate natural Croatian MP3s for the Hrvatski app with edge-tts (free, no account).

Usage:
  python3 tools/gen_audio.py content/month-02.json /path/to/output-root [--voice hr-HR-GabrijelaNeural] [--force]

For each phrase writes:
  <out>/audio/month-NN/<id>.mp3        normal rate
  <out>/audio/month-NN/<id>-slow.mp3   rate -30% (the turtle button)
For each entry in "words" (vocabulary) writes, the same way:
  <out>/audio/month-NN/<id>.mp3 and <id>-slow.mp3
Only the main "hr" text is spoken; "accept" alternatives are ignored.
If an optional "ear" list of sound cards is present, each of its words writes:
  <out>/audio/ear/<slug>.mp3 and <slug>-slow.mp3
A missing "ear", "words" or "phrases" key is fine.

Every file is post-processed with ffmpeg: mono, 24 kHz, 48 kbps MP3, leading and
trailing silence trimmed, keeping about 0.15 s of padding.
Existing files are skipped unless --force is given.
"""
import argparse
import asyncio
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata

DEFAULT_VOICE = "hr-HR-GabrijelaNeural"
SLOW_RATE = "-30%"
PAD = 0.15

SLUG_MAP = str.maketrans({
    "č": "c", "ć": "c", "đ": "dj", "š": "s", "ž": "z",
})


def slugify(word: str) -> str:
    s = word.strip().lower().translate(SLUG_MAP)
    s = unicodedata.normalize("NFKD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    s = re.sub(r"\s+", "-", s)
    s = re.sub(r"[^a-z0-9-]", "", s)
    s = re.sub(r"-{2,}", "-", s).strip("-")
    if not s:
        raise ValueError(f"empty slug for {word!r}")
    return s


def month_folder(data: dict, path: str) -> str:
    m = data.get("month")
    if m is None:
        mm = re.search(r"month-(\d+)", os.path.basename(path))
        if not mm:
            raise SystemExit("Cannot tell the month number: no 'month' field and no month-NN in the file name.")
        m = int(mm.group(1))
    return f"month-{int(m):02d}"


def collect(data: dict, path: str, out_root: str):
    """Return list of (text, normal_path, slow_path)."""
    jobs = []
    mdir = os.path.join(out_root, "audio", month_folder(data, path))
    seen_ids = set()
    for p in list(data.get("phrases") or []) + list(data.get("words") or []):
        pid, hr = p["id"], p["hr"].strip()
        if pid in seen_ids:
            raise SystemExit(f"Duplicate id: {pid}")
        seen_ids.add(pid)
        jobs.append((hr, os.path.join(mdir, f"{pid}.mp3"), os.path.join(mdir, f"{pid}-slow.mp3")))
    edir = os.path.join(out_root, "audio", "ear")
    seen = {}
    for card in data.get("ear") or []:
        for w in card.get("words", []):
            hr = w["hr"].strip()
            slug = slugify(hr)
            if slug in seen and seen[slug] != hr:
                raise SystemExit(f"Slug collision: {hr!r} and {seen[slug]!r} both map to {slug!r}")
            if slug in seen:
                continue
            seen[slug] = hr
            jobs.append((hr, os.path.join(edir, f"{slug}.mp3"), os.path.join(edir, f"{slug}-slow.mp3")))
    return jobs


async def synth(text: str, voice: str, rate: str, dest: str, attempts: int = 5) -> None:
    import edge_tts
    delay = 2.0
    last = None
    for i in range(attempts):
        try:
            await edge_tts.Communicate(text, voice, rate=rate).save(dest)
            if os.path.getsize(dest) > 0:
                return
            last = RuntimeError("edge-tts wrote an empty file")
        except Exception as e:  # network / service errors
            last = e
        if os.path.exists(dest):
            os.remove(dest)
        if i < attempts - 1:
            await asyncio.sleep(delay)
            delay *= 2
    raise RuntimeError(f"edge-tts failed for {text!r} ({voice}, {rate}): {last}")


def postprocess(src: str, dest: str) -> None:
    thr = "0.02"  # about -34 dB; light trim, keeps soft consonants
    af = (
        f"silenceremove=start_periods=1:start_threshold={thr}:start_silence={PAD},"
        "areverse,"
        f"silenceremove=start_periods=1:start_threshold={thr}:start_silence={PAD},"
        "areverse"
    )
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    fd, tmp = tempfile.mkstemp(suffix=".mp3", dir=os.path.dirname(dest))
    os.close(fd)
    try:
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-i", src, "-af", af,
             "-ac", "1", "-ar", "24000", "-b:a", "48k", "-codec:a", "libmp3lame",
             "-map_metadata", "-1", tmp],
            check=True,
        )
        if os.path.getsize(tmp) == 0:
            raise RuntimeError(f"ffmpeg produced an empty file for {dest}")
        os.replace(tmp, dest)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


async def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("month_json", help="path to content/month-NN.json")
    ap.add_argument("out_root", help="output root; files go to <out>/audio/...")
    ap.add_argument("--voice", default=DEFAULT_VOICE, help=f"edge-tts voice (default {DEFAULT_VOICE})")
    ap.add_argument("--force", action="store_true", help="regenerate files that already exist")
    args = ap.parse_args()

    if not shutil.which("ffmpeg"):
        raise SystemExit("ffmpeg not found. Install it with: sudo apt install ffmpeg")

    with open(args.month_json, encoding="utf-8") as f:
        data = json.load(f)
    jobs = collect(data, args.month_json, args.out_root)

    made = skipped = 0
    failures = []
    with tempfile.TemporaryDirectory() as td:
        for text, normal, slow in jobs:
            for rate, dest in (("+0%", normal), (SLOW_RATE, slow)):
                if os.path.exists(dest) and os.path.getsize(dest) > 0 and not args.force:
                    skipped += 1
                    continue
                raw = os.path.join(td, "raw.mp3")
                try:
                    await synth(text, args.voice, rate, raw)
                    postprocess(raw, dest)
                    made += 1
                    print(f"ok    {os.path.relpath(dest, args.out_root)}  <- {text}")
                except Exception as e:
                    failures.append((dest, str(e)))
                    print(f"FAIL  {dest}: {e}", file=sys.stderr)
                finally:
                    if os.path.exists(raw):
                        os.remove(raw)

    print(f"\nvoice={args.voice}  made={made}  skipped={skipped}  failed={len(failures)}  expected={2 * len(jobs)}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
