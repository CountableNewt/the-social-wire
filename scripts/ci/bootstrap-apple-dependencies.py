#!/usr/bin/env python3
"""Materialize the reviewed QuillKit subpackage from its canonical immutable release."""
from __future__ import annotations

import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import subprocess
import tarfile
import tempfile

REPOSITORY = "https://tangled.org/samclemente.me/quill-app"
REVISION = "34779e2872366a57ea16acd72e1472ba25f8a16e"
ARCHIVE_SHA256 = "58aa07dcca0013c88fb0b155d105768605d5ae9167401c7183a0be9c7d38effd"
SUBDIRECTORY = PurePosixPath("packages/swift/QuillKit")
MARKER = ".social-wire-quillkit.json"
GENERATED = {".build", ".swiftpm"}


def source_fingerprint(directory: Path) -> str:
    digest = hashlib.sha256()
    for path in sorted(directory.rglob("*")):
        relative = path.relative_to(directory)
        if relative.parts[0] in GENERATED or relative.as_posix() == MARKER:
            continue
        if path.is_symlink():
            raise ValueError("QuillKit snapshot contains a symlink; preserve local changes before replacing it")
        if path.is_file():
            digest.update(relative.as_posix().encode() + b"\0")
            digest.update(hashlib.sha256(path.read_bytes()).digest() + b"\0")
    return digest.hexdigest()


def install_archive(archive: bytes, destination: Path, *, checksum: str = ARCHIVE_SHA256) -> None:
    if hashlib.sha256(archive).hexdigest() != checksum:
        raise ValueError("QuillKit archive SHA-256 differs from the reviewed release")
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.is_symlink():
        raise ValueError("QuillKit destination must not be a symlink")
    if destination.exists():
        marker = destination / MARKER
        if not marker.is_file() or marker.is_symlink():
            raise ValueError("Existing QuillKit is not a generated snapshot; preserve it before bootstrapping")
        recorded = json.loads(marker.read_text())
        if recorded.get("filesSha256") != source_fingerprint(destination):
            raise ValueError("Generated QuillKit has local source edits; preserve them before updating")
        if recorded.get("revision") == REVISION and recorded.get("archiveSha256") == checksum:
            return
    with tempfile.TemporaryDirectory(prefix=".quillkit-", dir=destination.parent) as temp:
        staged = Path(temp) / "QuillKit"
        staged.mkdir()
        with tarfile.open(fileobj=io.BytesIO(archive), mode="r:") as source:
            for member in source:
                name = PurePosixPath(member.name)
                if name.is_absolute() or ".." in name.parts:
                    raise ValueError("Unsafe package archive path")
                if len(name.parts) <= len(SUBDIRECTORY.parts):
                    if name.parts != SUBDIRECTORY.parts[:len(name.parts)] or not member.isdir():
                        raise ValueError("Unexpected package archive member")
                    continue
                if name.parts[:len(SUBDIRECTORY.parts)] != SUBDIRECTORY.parts:
                    raise ValueError("Package archive contains unapproved source")
                target = staged.joinpath(*name.parts[len(SUBDIRECTORY.parts):])
                if member.isdir():
                    target.mkdir(parents=True, exist_ok=True)
                elif member.isfile():
                    target.parent.mkdir(parents=True, exist_ok=True)
                    stream = source.extractfile(member)
                    if stream is None:
                        raise ValueError("Unreadable package archive member")
                    target.write_bytes(stream.read())
                    target.chmod(0o755 if member.mode & 0o111 else 0o644)
                else:
                    raise ValueError("Package archive links/devices are unsupported")
        if not (staged / "Package.swift").is_file():
            raise ValueError("QuillKit archive has no package manifest")
        metadata = {"repository": REPOSITORY, "revision": REVISION, "archiveSha256": checksum,
                    "filesSha256": source_fingerprint(staged)}
        (staged / MARKER).write_text(json.dumps(metadata, indent=2) + "\n")
        prior = Path(temp) / "previous"
        if destination.exists():
            destination.rename(prior)
        try:
            staged.rename(destination)
        except BaseException:
            if prior.exists():
                prior.rename(destination)
            raise


def bootstrap(root: Path) -> Path:
    destination = root / "apps/apple/Packages/QuillKit"
    with tempfile.TemporaryDirectory(prefix="social-wire-quill-source-") as temp:
        checkout = Path(temp)
        def git(*args: str) -> bytes:
            return subprocess.check_output(["git", "-C", str(checkout), *args], stderr=subprocess.PIPE)
        git("init", "--quiet")
        git("remote", "add", "origin", REPOSITORY)
        git("fetch", "--quiet", "--depth=1", "--no-tags", "origin", REVISION)
        if git("rev-parse", "--verify", "FETCH_HEAD^{commit}").decode().strip() != REVISION:
            raise ValueError("Fetched QuillKit revision differs from its pin")
        install_archive(git("archive", "--format=tar", REVISION, str(SUBDIRECTORY)), destination)
    return destination


if __name__ == "__main__":
    try:
        output = bootstrap(Path(__file__).resolve().parents[2])
        print(f"QuillKit {REVISION} verified at {output}")
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"Apple dependency bootstrap failed: {error}") from None
