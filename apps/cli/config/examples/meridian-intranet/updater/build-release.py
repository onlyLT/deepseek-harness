"""Create a signed .mup from a built runtime; the signing key never enters the USB directory."""

import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import zipfile

from upgrade import LEGACY, digest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime", required=True, type=Path)
    parser.add_argument("--private-key", required=True, type=Path)
    parser.add_argument("--baseline-app", required=True, type=Path)
    parser.add_argument("--version", required=True)
    parser.add_argument("--unpacked-bytes", required=True, type=int)
    parser.add_argument("--notes", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--from-version", action="append", dest="versions")
    parser.add_argument("--knowledge-seed", action="store_true", help="Require the format-2 transactional knowledge importer")
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[1-9][0-9]*", args.version):
        parser.error("Use YYYY.MM.DD.N")
    anchors = ["rootfs/opt/node/bin/node", "rootfs/opt/dsh/apps/cli/lib/bin.js", "rootfs/opt/dsh/apps/web/dist/index.html"]
    manifest = {"format": 2 if args.knowledge_seed else 1, "product": "meridian", "target": "ubuntu24-x64", "version": args.version,
                "fromVersions": args.versions or [LEGACY], "sha256": digest(args.runtime), "unpackedBytes": args.unpacked_bytes,
                "notes": args.notes.read_text(), "legacyFiles": {name: digest(args.baseline_app / name) for name in anchors}}
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "manifest.json"
        path.write_text(json.dumps(manifest, ensure_ascii=False, sort_keys=True) + "\n")
        signature = Path(temp) / "manifest.sig"
        subprocess.run(["openssl", "dgst", "-sha256", "-sign", str(args.private_key), "-out", str(signature), str(path)], check=True)
        with zipfile.ZipFile(args.output, "w", compression=zipfile.ZIP_STORED) as package:
            package.write(path, "manifest.json")
            package.write(signature, "manifest.sig")
            with args.runtime.open("rb") as source, package.open("runtime.tar.gz", "w", force_zip64=True) as target:
                shutil.copyfileobj(source, target, 1024 * 1024)
    print(f"Created {args.output.name} ({args.output.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
