#!/usr/bin/env python3
"""Package the Pinyin Maker browser extension from src/ into dist/."""

from __future__ import annotations

import json
from pathlib import Path
import sys
import zipfile

EXCLUDED_DIRS = {".git", "dist", "scripts", "__pycache__"}
EXCLUDED_FILES = {"thumbs.db", ".ds_store", ".gitignore"}
EXCLUDED_SUFFIXES = {".map", ".zip", ".xpi", ".crx"}


def should_exclude(rel_path: Path) -> bool:
    """Return True if a path relative to src/ should not be packaged."""
    parts = rel_path.parts
    for part in parts:
        lower = part.lower()
        if part.startswith("."):
            return True
        if lower in EXCLUDED_DIRS:
            return True

    filename = rel_path.name.lower()
    if filename in EXCLUDED_FILES:
        return True
    if rel_path.suffix.lower() in EXCLUDED_SUFFIXES:
        return True

    return False


def build_package() -> Path:
    repo_root = Path(__file__).resolve().parent.parent
    src_dir = repo_root / "src"
    manifest_path = src_dir / "manifest.json"

    if not manifest_path.is_file():
        raise FileNotFoundError(f"Manifest not found: {manifest_path}")

    with manifest_path.open("r", encoding="utf-8") as f:
        manifest = json.load(f)

    version = str(manifest.get("version", "")).strip()
    if not version:
        raise ValueError("Missing 'version' field in src/manifest.json")

    dist_dir = repo_root / "dist"
    dist_dir.mkdir(parents=True, exist_ok=True)

    zip_path = dist_dir / f"pinyin-maker-{version}.zip"
    if zip_path.exists():
        zip_path.unlink()

    files_to_pack: list[tuple[Path, str]] = []
    for path in sorted(src_dir.rglob("*")):
        if not path.is_file():
            continue
        rel_path = path.relative_to(src_dir)
        if should_exclude(rel_path):
            continue
        arcname = rel_path.as_posix()
        files_to_pack.append((path, arcname))

    with zipfile.ZipFile(
        zip_path,
        mode="w",
        compression=zipfile.ZIP_DEFLATED,
        compresslevel=9,
    ) as zf:
        for file_path, arcname in files_to_pack:
            zf.write(file_path, arcname=arcname)

    print(f"Created: {zip_path.relative_to(repo_root).as_posix()} ({zip_path.stat().st_size:,} bytes)")
    print(f"Entries: {len(files_to_pack)}")
    return zip_path


def main() -> int:
    try:
        build_package()
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
