"""Build and install signed Linux desktop packages."""

import argparse
from contextlib import contextmanager
import fcntl
import io
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from zipfile import BadZipFile, ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[2]
VERSION = "VERSION"
CLIENT_FILES = ("integrations/desktop/designdesk.py", "dist/src/cli.js", "dist/src/cli-local.js")
FILES = (*CLIENT_FILES, "LICENSE", "NOTICE")
LEGACY_CONTENTS = {*CLIENT_FILES, VERSION, "package.json"}
CONTENTS = {*FILES, VERSION, "package.json"}
MAX_PACKAGE = 512 * 1024
SIGNATURE_SIZE = 64


def version(value):
    value = value.strip()
    if not re.fullmatch(r"(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){2}", value):
        raise ValueError("Use a numeric desktop release version such as 1.0.0.")
    return tuple(map(int, value.split(".")))


def read_bounded(path, limit):
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError(f"{path.name} exceeds the size limit.")
    return data


def signature_path(package):
    return package.with_name(package.name + ".sig")


def openssl(*args):
    subprocess.run(["openssl", *args], check=True, capture_output=True, timeout=10)


def build(release, key, output):
    version(release)
    if output.exists() or signature_path(output).exists():
        raise ValueError("Choose a fresh package filename.")
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        package = Path(tmp) / "release.zip"
        signature = signature_path(package)
        with ZipFile(package, "w", ZIP_DEFLATED) as archive:
            archive.writestr(VERSION, release + "\n")
            archive.writestr("package.json", '{"type":"module"}\n')
            for name in FILES:
                archive.writestr(name, read_bounded(ROOT / name, MAX_PACKAGE))
        read_bounded(package, MAX_PACKAGE)
        openssl("pkeyutl", "-sign", "-rawin", "-inkey", key, "-in", package, "-out", signature)
        if len(read_bounded(signature, SIGNATURE_SIZE)) != SIGNATURE_SIZE:
            raise ValueError("Use an Ed25519 release signing key.")
        # Link the completed files into place without replacing an existing release.
        os.link(package, output)
        try:
            os.link(signature, signature_path(output))
        except OSError:
            output.unlink()
            raise


def unpack(data):
    with ZipFile(io.BytesIO(data)) as archive:
        names = archive.namelist()
        unique = set(names)
        if len(names) != len(unique) or unique not in (CONTENTS, LEGACY_CONTENTS):
            raise ValueError("The signed package has unexpected files.")
        if sum(entry.file_size for entry in archive.infolist()) > MAX_PACKAGE:
            raise ValueError("The unpacked release exceeds the size limit.")
        return {name: archive.read(name) for name in names}


@contextmanager
def install_lock(directory):
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (directory / ".install.lock").open("ab") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def install(package, directory, key):
    data = read_bounded(package, MAX_PACKAGE)
    signature = read_bounded(signature_path(package), SIGNATURE_SIZE)
    if len(signature) != SIGNATURE_SIZE:
        raise ValueError("The package signature has the wrong length.")
    current = directory / "current"
    with install_lock(directory), tempfile.TemporaryDirectory(dir=directory) as tmp:
        stage = Path(tmp)
        if current.is_symlink():
            installed = current.resolve(strict=True)
            if installed.parent != directory:
                raise ValueError("The active desktop installation points outside its directory.")
            installed_version = version((installed / VERSION).read_text(encoding="ascii"))
            trusted_key = read_bounded(installed / "release-key.pem", 1024)
            if key is not None and read_bounded(key, 1024) != trusted_key:
                raise ValueError("The supplied key differs from the installed release key.")
        elif current.exists():
            raise ValueError("The installation location is already in use.")
        else:
            installed_version = None
            if key is None:
                raise ValueError("First installation requires a trusted release public key.")
            trusted_key = read_bounded(key, 1024)

        # Verify exactly the bytes that will be unpacked, using only the provisioned key.
        (stage / "release.zip").write_bytes(data)
        (stage / "release.zip.sig").write_bytes(signature)
        (stage / "release-key.pem").write_bytes(trusted_key)
        try:
            openssl("pkeyutl", "-verify", "-pubin", "-rawin", "-inkey", stage / "release-key.pem",
                    "-in", stage / "release.zip", "-sigfile", stage / "release.zip.sig")
        except subprocess.CalledProcessError as error:
            raise ValueError("The package signature did not verify with the trusted release key.") from error

        files = unpack(data)
        release = files[VERSION].decode("ascii").strip()
        target_version = version(release)
        if installed_version is not None and target_version <= installed_version:
            raise ValueError("Only a newer desktop release can replace the installed release.")
        release_dir = directory / f"release-{release}-{stage.name}"
        stage_release = stage / "release"
        stage_release.mkdir()
        for name, contents in files.items():
            target = stage_release / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(contents)
        shutil.copyfile(stage / "release-key.pem", stage_release / "release-key.pem")
        staged_link = stage / "current"
        staged_link.symlink_to(release_dir.name, target_is_directory=True)
        stage_release.rename(release_dir)
        try:
            staged_link.replace(current)
        except OSError:
            shutil.rmtree(release_dir)
            raise
    return release


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    build_options = commands.add_parser("build", help="Build and sign a package from a compiled checkout")
    build_options.add_argument("--version", required=True)
    build_options.add_argument("--signing-key", required=True, type=Path)
    build_options.add_argument("--output", required=True, type=Path)
    install_options = commands.add_parser("install", help="Verify and install a package or update")
    install_options.add_argument("package", type=Path)
    install_options.add_argument("--directory", required=True, type=Path)
    install_options.add_argument("--public-key", type=Path, help="Independently trusted Ed25519 key for first install")
    args = parser.parse_args()
    try:
        if args.command == "build":
            build(args.version, args.signing_key, args.output)
            print(f"Signed {args.output}")
        else:
            release = install(args.package, args.directory.resolve(), args.public_key)
            print(f"Installed DesignDesk desktop {release}")
    except (OSError, ValueError, BadZipFile, subprocess.SubprocessError) as error:
        parser.exit(1, f"Desktop release failed: {error}\n")


if __name__ == "__main__":
    main()
