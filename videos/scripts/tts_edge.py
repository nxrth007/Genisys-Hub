"""One narration line with edge-tts (Microsoft Edge's online voices, no key needed), plus when each word is said.

Usage: python tts_edge.py <voice> <rate> <out.mp3> <out.json>   (the text comes on stdin, UTF-8)
The JSON is a list of {"text", "start", "end"} in seconds, used to time the captions and the on-screen taps.
"""

import asyncio
import json
import sys

import edge_tts


async def main() -> None:
    voice, rate, mp3_path, json_path = sys.argv[1:5]
    text = sys.stdin.buffer.read().decode("utf-8").strip()
    communicate = edge_tts.Communicate(text, voice, rate=rate, boundary="WordBoundary")
    words = []
    with open(mp3_path, "wb") as audio:
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                audio.write(chunk["data"])
            elif chunk["type"] == "WordBoundary":
                # Offsets come in 100-nanosecond ticks.
                start = chunk["offset"] / 10_000_000
                words.append({"text": chunk["text"], "start": round(start, 3), "end": round(start + chunk["duration"] / 10_000_000, 3)})
    with open(json_path, "w", encoding="utf-8") as out:
        json.dump(words, out)


asyncio.run(main())
