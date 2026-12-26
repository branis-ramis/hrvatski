# Croatian audio generation

Free: uses the `edge-tts` Python package (Microsoft neural voices, no account) and ffmpeg.

Voice: `hr-HR-GabrijelaNeural` (default). Slow files use edge-tts `rate=-30%`.

## Setup (once)

    sudo apt install ffmpeg            # if missing
    python3 -m venv .venv && .venv/bin/pip install edge-tts
    # or: uv venv .venv && uv pip install --python .venv/bin/python edge-tts

## Generate a new month

    .venv/bin/python tools/gen_audio.py /workspace/croatian-app/content/month-02.json /workspace/hrvatski-audio

Output:

- `<out>/audio/month-02/<id>.mp3` and `<id>-slow.mp3` for each phrase
- `<out>/audio/ear/<slug>.mp3` and `<slug>-slow.mp3` for each sound-card word

Slug: lowercase, č→c, ć→c, đ→dj, š→s, ž→z, spaces→hyphens, punctuation removed
(e.g. kuća → kuca, Doviđenja → dovidjenja).

Options:

- `--voice hr-HR-SreckoNeural` to use the other voice
- `--force` to regenerate files that already exist (by default existing files are skipped)

Files are mono, 24 kHz, 48 kbps MP3, with silence trimmed to about 0.15 s at each end.
Network errors are retried up to 5 times. The script exits with code 1 if any file failed; rerun it to fill the gaps.
