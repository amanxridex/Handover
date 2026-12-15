#!/usr/bin/env python3
"""Batch-upload compressed Overs MP4s from public/overs/ to Cloudflare R2
and optionally seed public.overs in Supabase.

Usage:
  set R2_ACCESS_KEY_ID=...
  set R2_SECRET_ACCESS_KEY=...
  python scripts/upload_overs_to_r2.py --seed-supabase
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

DEFAULT_ACCOUNT_ID = "80eae02ccdffdba0645a8d8563eff590"
DEFAULT_BUCKET = "overs"
DEFAULT_PUBLIC_URL = "https://pub-70f5d0476f4f46e181bc0b1cbc880e44.r2.dev"
DEFAULT_SUPABASE_URL = "https://vjhadnhizidigrccrsna.supabase.co"
DEFAULT_SUPABASE_ANON_KEY = "sb_publishable_9U3_d1HiAZ4IlKb6DF5xLw_m_W0pIXZ"


def _hmac_sha256(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def upload_file_r2(
    file_path: Path,
    object_key: str,
    account_id: str,
    bucket: str,
    access_key: str,
    secret_key: str,
) -> None:
    """Upload a single MP4 to Cloudflare R2 using AWS SigV4 (no boto3 required)."""
    host = f"{account_id}.r2.cloudflarestorage.com"
    now = datetime.now(timezone.utc)
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = now.strftime("%Y%m%d")

    payload = file_path.read_bytes()
    payload_hash = hashlib.sha256(payload).hexdigest()

    canonical_uri = f"/{bucket}/{object_key}"
    canonical_headers = (
        f"cache-control:public, max-age=31536000, immutable\n"
        f"content-type:video/mp4\n"
        f"host:{host}\n"
        f"x-amz-content-sha256:{payload_hash}\n"
        f"x-amz-date:{amz_date}\n"
    )
    signed_headers = "cache-control;content-type;host;x-amz-content-sha256;x-amz-date"
    canonical_request = "\n".join(
        ["PUT", canonical_uri, "", canonical_headers, signed_headers, payload_hash]
    )

    credential_scope = f"{date_stamp}/auto/s3/aws4_request"
    string_to_sign = "\n".join(
        [
            "AWS4-HMAC-SHA256",
            amz_date,
            credential_scope,
            hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
        ]
    )

    k_date = _hmac_sha256(f"AWS4{secret_key}".encode("utf-8"), date_stamp)
    k_region = _hmac_sha256(k_date, "auto")
    k_service = _hmac_sha256(k_region, "s3")
    k_signing = _hmac_sha256(k_service, "aws4_request")
    signature = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

    auth_header = (
        f"AWS4-HMAC-SHA256 Credential={access_key}/{credential_scope}, "
        f"SignedHeaders={signed_headers}, Signature={signature}"
    )

    req = urllib.request.Request(
        f"https://{host}{canonical_uri}",
        data=payload,
        method="PUT",
        headers={
            "Cache-Control": "public, max-age=31536000, immutable",
            "Content-Type": "video/mp4",
            "x-amz-content-sha256": payload_hash,
            "x-amz-date": amz_date,
            "Authorization": auth_header,
        },
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        if resp.status not in (200, 201):
            raise RuntimeError(f"R2 upload returned HTTP {resp.status}")


def seed_supabase_over(item: dict, public_url: str, supabase_url: str, supabase_key: str) -> None:
    """Insert a single Over metadata row into Supabase public.overs."""
    payload = json.dumps(
        {
            "author_id": "109c2dce-61d4-4016-bceb-4ae762c341f8",
            "author_name": "Jass Singh",
            "author_username": "abhi",
            "author_role": "founder",
            "media_url": public_url,
            "media_type": "video",
            "caption": item.get("title") or "",
            "tag": "Overs · Featured",
            "audio_label": "Original audio",
            "duration_seconds": item.get("duration") or 15,
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        f"{supabase_url}/rest/v1/overs",
        data=payload,
        method="POST",
        headers={
            "apikey": supabase_key,
            "Authorization": f"Bearer {supabase_key}",
            "Content-Type": "application/json",
            "Prefer": "return=minimal",
        },
    )
    with urllib.request.urlopen(req, timeout=15):
        pass


def main() -> int:
    parser = argparse.ArgumentParser(description="Upload public/overs/*.mp4 to Cloudflare R2.")
    parser.add_argument("--input-dir", type=Path, default=Path("public/overs"))
    parser.add_argument("--prefix", default="seed")
    parser.add_argument("--seed-supabase", action="store_true")
    args = parser.parse_args()

    access_key = os.environ.get("R2_ACCESS_KEY_ID", "").strip()
    secret_key = os.environ.get("R2_SECRET_ACCESS_KEY", "").strip()
    if not access_key or not secret_key:
        print("Set R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY env vars first.", file=sys.stderr)
        return 1

    account_id = os.environ.get("R2_ACCOUNT_ID", DEFAULT_ACCOUNT_ID).strip()
    bucket = os.environ.get("R2_BUCKET", DEFAULT_BUCKET).strip()
    public_base = os.environ.get("R2_PUBLIC_URL", DEFAULT_PUBLIC_URL).rstrip("/")
    supabase_url = os.environ.get("VITE_SUPABASE_URL", DEFAULT_SUPABASE_URL).rstrip("/")
    supabase_key = os.environ.get("VITE_SUPABASE_ANON_KEY", DEFAULT_SUPABASE_ANON_KEY).strip()

    manifest_path = args.input_dir / "manifest.json"
    if not manifest_path.exists():
        print(f"Missing manifest: {manifest_path}", file=sys.stderr)
        return 1

    items = json.loads(manifest_path.read_text(encoding="utf-8"))
    for idx, item in enumerate(items, start=1):
        mp4_path = args.input_dir / item["file"]
        if not mp4_path.exists():
            continue
        object_key = f"{args.prefix}/{item['file']}"
        public_url = f"{public_base}/{object_key}"
        upload_file_r2(mp4_path, object_key, account_id, bucket, access_key, secret_key)
        if args.seed_supabase:
            try:
                seed_supabase_over(item, public_url, supabase_url, supabase_key)
            except urllib.error.HTTPError as exc:
                print(f"[{idx}/{len(items)}] R2 ok, Supabase seed failed ({exc.code}): {public_url}")
                continue
        print(f"[{idx}/{len(items)}] Uploaded {public_url}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
