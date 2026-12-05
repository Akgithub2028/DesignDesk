"""Verify installed Linux releases with disposable Ed25519 keys."""

from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / "integrations/desktop/release.py"


def execute(*command):
    return subprocess.run(command, check=True, capture_output=True, text=True).stdout


def main():
    with tempfile.TemporaryDirectory(prefix="designdesk-desktop-") as temp:
        directory = Path(temp)
        installed = directory / "install"
        current = installed / "current"

        def key_pair(name):
            private = directory / (name + ".pem")
            public = directory / (name + ".pub")
            execute("openssl", "genpkey", "-algorithm", "ED25519", "-out", private)
            execute("openssl", "pkey", "-in", private, "-pubout", "-out", public)
            return private, public

        signing, trusted = key_pair("trusted")
        other_signing, other_key = key_pair("other")

        def build(name, version, key=signing):
            output = directory / (name + ".zip")
            execute(sys.executable, TOOL, "build", "--version", version, "--signing-key", key, "--output", output)
            return output

        def update(package, key=None, error=None):
            args = [sys.executable, TOOL, "install", package, "--directory", installed]
            if key is not None:
                args.extend(["--public-key", key])
            previous = current.readlink() if current.is_symlink() else None
            result = subprocess.run(args, capture_output=True, text=True)
            if error is None:
                assert result.returncode == 0, result.stderr
            else:
                assert result.returncode != 0 and error in result.stderr, result
                assert (current.readlink() if current.is_symlink() else None) == previous

        initial = build("initial", "1.0.0")
        upgrade = build("upgrade", "1.1.0")
        untrusted = build("untrusted", "2.0.0", other_signing)
        legacy = directory / "legacy.zip"
        with ZipFile(initial) as package, ZipFile(legacy, "w") as archive:
            for name in package.namelist():
                if name not in ("LICENSE", "NOTICE"):
                    archive.writestr(name, package.read(name))
        execute("openssl", "pkeyutl", "-sign", "-rawin", "-inkey", signing, "-in", legacy,
                "-out", str(legacy) + ".sig")
        update(initial, error="requires a trusted release public key")
        update(legacy, trusted)
        assert (current / "VERSION").read_text().strip() == "1.0.0"

        tampered = directory / "tampered.zip"
        tampered.write_bytes(upgrade.read_bytes() + b"tampered")
        shutil.copyfile(str(upgrade) + ".sig", str(tampered) + ".sig")
        update(tampered, error="did not verify")
        update(untrusted, error="did not verify")
        update(untrusted, other_key, error="differs from the installed release key")

        malformed = directory / "malformed.zip"
        with ZipFile(malformed, "w") as archive:
            archive.writestr("../outside", "unexpected file")
        execute("openssl", "pkeyutl", "-sign", "-rawin", "-inkey", signing, "-in", malformed,
                "-out", str(malformed) + ".sig")
        update(malformed, error="unexpected files")
        assert not (directory / "outside").exists()

        update(upgrade)
        assert (current / "VERSION").read_text().strip() == "1.1.0"
        update(initial, error="Only a newer")
        update(upgrade, error="Only a newer")
        assert (current / "integrations/desktop/designdesk.py").is_file()
        for name in ("LICENSE", "NOTICE"):
            assert (current / name).read_bytes() == (ROOT / name).read_bytes()
        cli = subprocess.run(["node", current / "dist/src/cli.js"], capture_output=True, text=True)
        assert "INVALID_INPUT" in cli.stderr, cli
        print("Verified signed desktop install, upgrade, key pinning, tamper rejection and rollback protection")


if __name__ == "__main__":
    main()
