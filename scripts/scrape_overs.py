#!/usr/bin/env python3
"""YouTube Shorts background scraper and <1 MB FFmpeg compression pipeline.

Searches YouTube Shorts, downloads low-bandwidth source streams, compresses each
video below 1 MB using FFmpeg, and saves the final MP4s plus manifest.json.
"""

from __future__ import annotations

import argparse
import json
import logging
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

import yt_dlp

DEFAULT_QUERIES = [
    "#shorts",
    "shorts creative",
    "shorts lifestyle",
    "shorts tech",
    "shorts sports",
    "shorts fashion",
    "shorts travel",
    "shorts dance",
    "shorts comedy",
    "shorts cooking",
    "shorts fitness",
]

MAX_SHORT_DURATION_SECONDS = 65
BYTES_PER_MB = 1_000_000  # Strict < 1 MB (decimal) so it is always under 1 MiB too


def configure_logging(log_file: Path) -> None:
    """Configure console + file logging."""
    log_file.parent.mkdir(parents=True, exist_ok=True)
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(message)s",
        handlers=[
            logging.StreamHandler(sys.stdout),
            logging.FileHandler(log_file, encoding="utf-8"),
        ],
    )


def discover_shorts(queries: list[str], target_count: int) -> list[dict[str, Any]]:
    """Collect candidate YouTube Shorts metadata entries across search queries."""
    seen_ids: set[str] = set()
    candidates: list[dict[str, Any]] = []
    per_query = max(40, (target_count * 3) // max(len(queries), 1))

    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "extract_flat": True,
        "skip_download": True,
        "ignoreerrors": True,
        "js_runtimes": {"node": {}},
        "remote_components": ["ejs:github"],
    }

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        for query in queries:
            if len(candidates) >= target_count * 2:
                break
            search_spec = f"ytsearch{per_query}:{query}"
            logging.info("Searching %s ...", search_spec)
            info = ydl.extract_info(search_spec, download=False)
            entries = (info or {}).get("entries") or []
            for entry in entries:
                if not entry:
                    continue
                vid = entry.get("id")
                if not vid or vid in seen_ids:
                    continue
                duration = entry.get("duration")
                if duration is not None and duration > MAX_SHORT_DURATION_SECONDS:
                    continue
                seen_ids.add(vid)
                candidates.append(
                    {
                        "id": vid,
                        "url": f"https://www.youtube.com/shorts/{vid}",
                        "title": entry.get("title") or vid,
                        "uploader": entry.get("uploader") or entry.get("channel") or "creator",
                        "duration": duration,
                    }
                )
    logging.info("Discovered %d candidate Shorts.", len(candidates))
    return candidates


def probe_duration(video_path: Path, fallback_duration: float | None) -> float:
    """Read exact duration in seconds via ffprobe, falling back safely."""
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        str(video_path),
    ]
    try:
        out = subprocess.check_output(cmd, text=True, stderr=subprocess.DEVNULL).strip()
        val = float(out)
        if val > 0:
            return val
    except Exception:
        pass
    return float(fallback_duration or 30.0)


def run_ffmpeg_compress(
    src_path: Path,
    dst_path: Path,
    video_kbps: int,
    audio_kbps: int,
    max_width: int,
) -> bool:
    """Run a single FFmpeg H.264/AAC compression pass."""
    cmd = [
        "ffmpeg",
        "-y",
        "-i",
        str(src_path),
        "-vf",
        f"scale='min({max_width},iw)':-2",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-b:v",
        f"{video_kbps}k",
        "-maxrate",
        f"{int(video_kbps * 1.25)}k",
        "-bufsize",
        f"{video_kbps * 2}k",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "-c:a",
        "aac",
        "-b:a",
        f"{audio_kbps}k",
        "-ac",
        "1",
        str(dst_path),
    ]
    result = subprocess.run(
        cmd,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
    )
    if result.returncode != 0:
        logging.warning("FFmpeg failed for %s: %s", src_path.name, result.stderr[-300:])
        return False
    return dst_path.exists() and dst_path.stat().st_size > 0


def compress_under_limit(
    src_path: Path,
    dst_path: Path,
    duration_s: float,
    max_bytes: int,
) -> bool:
    """Compress video to strictly under max_bytes using adaptive bitrate passes."""
    target_kb = (max_bytes * 0.88) / 1024.0
    total_kbps = max(80, int((target_kb * 8.0) / max(duration_s, 1.0)))

    passes = [
        (480, 48, max(70, min(550, total_kbps - 48))),
        (360, 32, max(50, int((total_kbps - 32) * 0.7))),
        (280, 24, max(40, int((total_kbps - 24) * 0.45))),
    ]

    for max_width, audio_kbps, video_kbps in passes:
        if not run_ffmpeg_compress(src_path, dst_path, video_kbps, audio_kbps, max_width):
            return False
        size = dst_path.stat().st_size
        if size < max_bytes:
            return True
        logging.info(
            "Pass (%dp, %dkbps) produced %d bytes (>= %d); tightening...",
            max_width,
            video_kbps,
            size,
            max_bytes,
        )

    return dst_path.exists() and dst_path.stat().st_size < max_bytes


def download_and_compress_one(
    candidate: dict[str, Any],
    output_dir: Path,
    tmp_dir: Path,
    max_bytes: int,
) -> dict[str, Any] | None:
    """Download one Short to temp, compress it <1 MB, and move to output_dir."""
    vid = candidate["id"]
    final_path = output_dir / f"{vid}.mp4"
    if final_path.exists() and 0 < final_path.stat().st_size < max_bytes:
        return {
            **candidate,
            "file": final_path.name,
            "size_bytes": final_path.stat().st_size,
        }

    raw_template = str(tmp_dir / f"{vid}.%(ext)s")
    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "format": "bv*[height<=480][ext=mp4]+ba[ext=m4a]/b[height<=480][ext=mp4]/b[height<=480]/bv*[height<=480]+ba/b",
        "merge_output_format": "mp4",
        "outtmpl": raw_template,
        "retries": 2,
        "socket_timeout": 15,
        "js_runtimes": {"node": {}},
        "remote_components": ["ejs:github"],
        "match_filter": yt_dlp.utils.match_filter_func(f"duration <= {MAX_SHORT_DURATION_SECONDS}"),
    }

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(candidate["url"], download=True)
            if not info:
                return None
            duration = info.get("duration") or candidate.get("duration")
            if duration and duration > MAX_SHORT_DURATION_SECONDS:
                logging.info("Skipping %s (duration %ss > %ss)", vid, duration, MAX_SHORT_DURATION_SECONDS)
                return None

            downloaded_files = list(tmp_dir.glob(f"{vid}.*"))
            if not downloaded_files:
                return None
            raw_path = downloaded_files[0]

            exact_duration = probe_duration(raw_path, duration)
            compressed_tmp = tmp_dir / f"{vid}_compressed.mp4"
            if not compress_under_limit(raw_path, compressed_tmp, exact_duration, max_bytes):
                logging.warning("Could not compress %s under %d bytes", vid, max_bytes)
                return None

            shutil.move(str(compressed_tmp), str(final_path))
            size_bytes = final_path.stat().st_size
            return {
                "id": vid,
                "url": candidate["url"],
                "title": info.get("title") or candidate["title"],
                "uploader": info.get("uploader") or candidate["uploader"],
                "duration": round(exact_duration, 2),
                "file": final_path.name,
                "size_bytes": size_bytes,
            }
    except Exception as exc:
        logging.warning("Failed %s: %s", vid, exc)
        return None
    finally:
        for leftover in tmp_dir.glob(f"{vid}*"):
            try:
                leftover.unlink(missing_ok=True)
            except OSError:
                pass


def main() -> int:
    parser = argparse.ArgumentParser(description="Scrape & compress YouTube Shorts < 1 MB.")
    parser.add_argument("--limit", type=int, default=100, help="Number of videos to save (default: 100)")
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path("public/overs"),
        help="Output folder for compressed MP4s (default: public/overs)",
    )
    parser.add_argument(
        "--max-kb",
        type=int,
        default=950,
        help="Maximum output file size in KB (<1000 KB = <1 MB, default: 950)",
    )
    parser.add_argument(
        "--queries",
        nargs="+",
        default=DEFAULT_QUERIES,
        help="YouTube search queries for Shorts discovery",
    )
    args = parser.parse_args()

    output_dir = args.output_dir.resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    log_file = Path("scripts/scrape_overs.log").resolve()
    configure_logging(log_file)

    max_bytes = min(args.max_kb * 1024, BYTES_PER_MB - 1)
    manifest_path = output_dir / "manifest.json"
    saved_items: list[dict[str, Any]] = []
    if manifest_path.exists():
        try:
            saved_items = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception:
            saved_items = []

    saved_by_id = {
        item["id"]: item
        for item in saved_items
        if (output_dir / item.get("file", "")).exists()
    }
    logging.info("Starting Shorts scraper: target=%d, max_bytes=%d, output=%s", args.limit, max_bytes, output_dir)

    candidates = discover_shorts(args.queries, args.limit)
    with tempfile.TemporaryDirectory(prefix="overs_tmp_") as tmp_name:
        tmp_dir = Path(tmp_name)
        for candidate in candidates:
            if len(saved_by_id) >= args.limit:
                break
            vid = candidate["id"]
            if vid in saved_by_id:
                continue

            record = download_and_compress_one(candidate, output_dir, tmp_dir, max_bytes)
            if record:
                saved_by_id[vid] = record
                manifest_path.write_text(
                    json.dumps(list(saved_by_id.values()), indent=2),
                    encoding="utf-8",
                )
                logging.info(
                    "[%d/%d] Saved %s (%.1f KB)",
                    len(saved_by_id),
                    args.limit,
                    record["file"],
                    record["size_bytes"] / 1024.0,
                )

    logging.info("Finished! Total saved videos: %d in %s", len(saved_by_id), output_dir)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
