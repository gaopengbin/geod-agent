"""Build the GeoD Windows edition of Codex from a pinned OpenAI source release.

Only the local Responses client is changed. Never patch an installed executable.
The other Codex helpers and both license files stay on their upstream pins.
"""
from pathlib import Path, PurePosixPath
import hashlib
import json
import os
import shutil
import stat
import subprocess
import tarfile
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
PIN = ROOT / "vendor/codex-runtime-0.159.2-windows-x64.json"
TARGET = "x86_64-pc-windows-msvc"


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def build_root():
    # Keep git checkout paths short on Windows (notably rules_rust). All
    # compiler outputs and Cargo caches are local to this project and drive.
    return Path(os.environ.get("GEOD_CODEX_BUILD_ROOT", Path(ROOT.anchor) / "geod-agent-build" / "1592")).resolve()


def verify_patch(pin):
    path = ROOT / "vendor" / pin["patch"]
    data = path.read_bytes().replace(b"\r\n", b"\n")
    if hashlib.sha256(data).hexdigest() != pin["patchSha256"]:
        raise RuntimeError("The GeoD IPC patch is different from its reviewed pin")
    return data


def source_archive(work, pin):
    archive = work / "codex.tar.gz"
    if archive.is_file() and sha256(archive) == pin["archiveSha256"]:
        return archive
    with tempfile.TemporaryDirectory(dir=work) as folder:
        download = Path(folder) / archive.name
        request = urllib.request.Request(pin["source"], headers={"User-Agent": "GeoD-Agent-Build"})
        with urllib.request.urlopen(request, timeout=90) as response, download.open("xb") as target:
            shutil.copyfileobj(response, target)
        if sha256(download) != pin["archiveSha256"]:
            raise RuntimeError("Unexpected Codex source archive checksum")
        download.replace(archive)
    return archive


def prepare_sources(archive, folder, pin, version):
    if sha256(archive) != pin["archiveSha256"]:
        raise RuntimeError("Codex source checksum mismatch")
    patch = verify_patch(pin)
    with tarfile.open(archive, "r:gz") as tar:
        if tar.pax_headers.get("comment") != pin["commit"]:
            raise RuntimeError("Unexpected Codex release commit")
        for entry in tar:
            member = PurePosixPath(entry.name)
            if not entry.isfile() or len(member.parts) < 2:
                continue
            if member.is_absolute() or ".." in member.parts or "\\" in entry.name or ":" in entry.name:
                raise RuntimeError("Unsafe Codex source path")
            if member.parts[1] not in {"codex-rs", "third_party", "LICENSE", "NOTICE"}:
                continue
            target = folder.joinpath(*member.parts[1:])
            target.parent.mkdir(parents=True, exist_ok=True)
            with tar.extractfile(entry) as reader, target.open("xb") as writer:
                shutil.copyfileobj(reader, writer)
    source = folder / "codex-rs"
    # The tag bumps the workspace version, but its Cargo.lock still says 0.0.0
    # for workspace crates. Update exactly these versions; never resolve anew.
    lock = source / "Cargo.lock"
    lock.write_bytes(lock.read_bytes().replace(b'version = "0.0.0"', f'version = "{version}"'.encode()))
    if sha256(lock) != pin["lockSha256"]:
        raise RuntimeError("Codex dependency lock differs from the reviewed release")
    subprocess.run(["git", "-c", "core.autocrlf=false", "apply", "--no-index", "--whitespace=error", "-"],
                   input=patch, check=True, cwd=source, env=dict(os.environ, GIT_CEILING_DIRECTORIES=str(folder)))
    for name, expected in pin["patchedSources"].items():
        if sha256(source / name) != expected:
            raise RuntimeError(f"Codex IPC patch output mismatch in {name}")
    return source


def prepare_build_tree(work, archive, pin, version):
    # A random source directory or a random --remap-path-prefix changes Cargo
    # fingerprints. Use one stable path, and never build unknown local edits.
    root = work / "code"
    with tempfile.TemporaryDirectory(dir=work, prefix="stage-") as tmp:
        clean = Path(tmp) / "code"
        prepare_sources(archive, clean, pin, version)
        if not root.exists():
            clean.rename(root)
        else:
            if root.is_symlink() or root.resolve() != root or not root.is_dir():
                raise RuntimeError(f"Unsafe Codex build path: {root}")
            reference = {p.relative_to(clean) for p in clean.rglob("*") if p.is_file()}
            actual = set()
            for entry in root.rglob("*"):
                if entry.is_symlink() or getattr(entry.lstat(), "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                    raise RuntimeError(f"Unexpected reparse point in Codex build: {entry}")
                if entry.is_file():
                    actual.add(entry.relative_to(root))
            if reference != actual or any(sha256(root / path) != sha256(clean / path) for path in reference):
                raise RuntimeError("Codex build sources differ. Set GEOD_CODEX_BUILD_ROOT to a fresh directory.")
    return root / "codex-rs"


def build(pin, version, work=None):
    work = work or build_root()
    work.mkdir(parents=True, exist_ok=True)
    archive = source_archive(work, pin)
    temp = work / "temp"
    temp.mkdir(exist_ok=True)
    target = work / "b"
    # Do not change global Cargo, git, proxy, or Windows network settings.
    env = dict(os.environ, CARGO_HOME=str(work / "h"), CARGO_TARGET_DIR=str(target),
               TEMP=str(temp), TMP=str(temp), TMPDIR=str(temp), CARGO_INCREMENTAL="0",
               CARGO_BUILD_JOBS=os.environ.get("CARGO_BUILD_JOBS", "3"),
               CARGO_NET_GIT_FETCH_WITH_CLI="true", AWS_LC_SYS_PREBUILT_NASM="1",
               CARGO_PROFILE_RELEASE_LTO="false", CARGO_PROFILE_RELEASE_CODEGEN_UNITS="12",
               CARGO_PROFILE_RELEASE_DEBUG="0", CARGO_PROFILE_RELEASE_OPT_LEVEL="2",
               CARGO_PROFILE_RELEASE_STRIP="debuginfo", CARGO_PROFILE_RELEASE_INCREMENTAL="false",
               CARGO_ENCODED_RUSTFLAGS="\x1f".join(["-C", "link-arg=/STACK:8388608", "-C",
                  "target-feature=+crt-static", "-C", "link-arg=/Brepro",
                  "--remap-path-prefix=" + str(work) + "=geod-codex"]))
    cargo = ["cargo", "+" + pin["toolchain"]]
    source = prepare_build_tree(work, archive, pin, version)
    subprocess.run([*cargo, "fetch", "--locked", "--target", TARGET], cwd=source, env=env, check=True)
    subprocess.run([*cargo, "build", "--target", TARGET, "--release", "--offline", "--locked",
                    "-p", "codex-cli", "--bin", "codex"], cwd=source, env=env, check=True)
    return target / TARGET / "release/codex.exe"


def paired_binary(pin, version):
    """Reuse an approved binary only by exact hash, never an arbitrary local CLI."""
    verify_patch(pin)
    candidate = build_root() / "b" / TARGET / "release/codex.exe"
    if not candidate.is_file() or sha256(candidate) != pin["sha256"]:
        candidate = build(pin, version)
    if sha256(candidate) != pin["sha256"]:
        raise RuntimeError(f"Review the new Codex build before changing its executable pin: {candidate} {sha256(candidate)}")
    return candidate


if __name__ == "__main__":
    manifest = json.loads(PIN.read_text("utf8"))
    binary = build(manifest["files"]["codex.exe"], manifest["codexVersion"])
    print(binary, sha256(binary))
