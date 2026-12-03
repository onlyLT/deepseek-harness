"""Isolated release validation, recovery, and administrator HTTP behavior."""

import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
import unittest
from unittest.mock import patch
from types import SimpleNamespace
import urllib.error
import urllib.request
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from upgrade import LEGACY, Updater, atomic_json, digest
from server import Server
from knowledge_seed import SEED, prepare_seed


class TestUpdater(Updater):
    """Keep service actions inside a temporary installation while exercising real transactions."""

    __test__ = False

    def __init__(self, base, tools):
        super().__init__(base, tools)
        self.fail_health = False
        self.starts = 0
        self.recovered = False

    def service(self, operation):
        if operation == "start":
            self.starts += 1
            if self.fail_health and self.starts == 1:
                (self.data / "settings.json").write_text("new incompatible data")
        elif operation == "stop":
            pass
        else:
            raise AssertionError(operation)

    def health(self):
        if self.fail_health and self.starts == 1:
            raise RuntimeError("simulated startup failure")

    def prepare_runtime(self, runtime, stage, maximum):
        (stage / "new-program").write_text("ready")
        if hasattr(self, "seed"):
            shutil.copytree(self.seed, stage / SEED)


class ReleaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.keys = tempfile.TemporaryDirectory()
        cls.key = Path(cls.keys.name) / "private.pem"
        subprocess.run(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048", "-out", str(cls.key)], check=True, capture_output=True)
        cls.public = subprocess.check_output(["openssl", "pkey", "-in", str(cls.key), "-pubout"])

    @classmethod
    def tearDownClass(cls):
        cls.keys.cleanup()

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.tools = self.base / "tools"
        self.tools.mkdir()
        (self.tools / "release-public.pem").write_bytes(self.public)
        script = self.tools / "openssl.sh"
        script.write_text('#!/bin/sh\nexec /usr/bin/openssl "$@"\n')
        script.chmod(0o700)
        self.updater = TestUpdater(self.base, self.tools)
        self.updater.app.mkdir(parents=True)
        self.updater.data.mkdir(parents=True)
        self.updater.unit.parent.mkdir(parents=True)
        self.updater.unit.write_text("original service")
        (self.updater.data / "settings.json").write_text("original credentials and configuration")
        (self.updater.data / "material.docx").write_bytes(b"original document")
        anchors = {}
        for number in range(3):
            name = f"rootfs/opt/anchor-{number}"
            path = self.updater.app / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(str(number))
            anchors[name] = digest(path)
        self.manifest = {"format": 1, "product": "meridian", "target": "ubuntu24-x64", "version": "2026.11.12.1",
                         "fromVersions": [LEGACY], "sha256": "", "unpackedBytes": 4096, "notes": "Test release", "legacyFiles": anchors}
        runtime = self.base / "runtime.tar.gz"
        with tarfile.open(runtime, "w:gz") as archive:
            info = tarfile.TarInfo("rootfs/test")
            info.size = 4
            archive.addfile(info, io.BytesIO(b"test"))
        self.runtime = runtime.read_bytes()
        self.manifest["sha256"] = digest(runtime)

    def package(self, manifest=None, runtime=None, invalid_signature=False):
        path = self.base / "manifest.json"
        path.write_text(json.dumps(manifest or self.manifest))
        signature = self.base / "manifest.sig"
        subprocess.run(["openssl", "dgst", "-sha256", "-sign", str(self.key), "-out", str(signature), str(path)], check=True)
        package = self.base / "release.mup"
        with zipfile.ZipFile(package, "w") as archive:
            archive.write(path, "manifest.json")
            archive.writestr("manifest.sig", b"wrong" if invalid_signature else signature.read_bytes())
            archive.writestr("runtime.tar.gz", self.runtime if runtime is None else runtime)
        return package

    def receive(self, package):
        with package.open("rb") as stream:
            return self.updater.receive(stream, package.stat().st_size)

    def test_signed_upload_and_update_preserve_data(self):
        self.assertEqual(self.receive(self.package())["phase"], "ready")
        self.updater.apply()
        self.assertEqual(self.updater.current(), "2026.11.12.1")
        self.assertEqual((self.updater.data / "settings.json").read_text(), "original credentials and configuration")
        self.assertEqual((self.updater.data / "material.docx").read_bytes(), b"original document")
        self.assertTrue(self.updater.status()["canRollback"])

    def test_wrong_signature_hash_target_and_version_are_refused(self):
        for overrides in ({"invalid_signature": True}, {"runtime": b"tampered"},
                          {"manifest": {**self.manifest, "target": "other"}},
                          {"manifest": {**self.manifest, "fromVersions": ["other"]}}):
            with self.subTest(overrides=list(overrides)):
                with self.assertRaises((ValueError, RuntimeError)):
                    self.receive(self.package(**overrides))
                self.assertEqual(self.updater.starts, 0)
                self.assertFalse((self.updater.state / "pending.mup").exists())

    def test_legacy_program_modification_is_refused(self):
        (self.updater.app / "rootfs/opt/anchor-0").write_text("changed locally")
        with self.assertRaisesRegex(ValueError, "不一致"):
            self.receive(self.package())

    def knowledge(self):
        seed = self.base / "seed"
        (seed / "knowledge").mkdir(parents=True)
        (seed / "knowledge-libraries").mkdir()
        (seed / "knowledge/document.txt").write_text("library data")
        (seed / "seed.json").write_text(json.dumps({"version": 1, "roots": [], "files": 1, "bytes": 12}))
        self.updater.seed = seed
        self.manifest["format"] = 2
        def prepare(stage, data, tools, release_format, command):
            return prepare_seed(stage, data, tools, release_format, lambda args: Path(args[-1]).write_text("[]\n"))
        self.enterContext(patch("upgrade.prepare_seed", side_effect=prepare))
        self.enterContext(patch("knowledge_seed.pwd.getpwnam", return_value=SimpleNamespace(pw_uid=os.getuid(), pw_gid=os.getgid())))
        self.receive(self.package())

    def test_knowledge_import_and_manual_rollback_restore_empty_destination(self):
        self.knowledge()
        self.updater.apply()
        self.assertEqual((self.updater.data / "home/knowledge/document.txt").read_text(), "library data")
        self.assertEqual((self.updater.data / "settings.json").read_text(), "original credentials and configuration")
        self.updater.recover(manual=True)
        self.assertFalse((self.updater.data / "home/knowledge").exists())

    def test_knowledge_import_is_recovered_after_startup_failure(self):
        self.knowledge()
        self.updater.fail_health = True
        with self.assertRaisesRegex(RuntimeError, "simulated"):
            self.updater.apply()
        self.assertEqual(self.updater.status()["phase"], "rolled-back")
        self.assertFalse((self.updater.data / "home/knowledge").exists())

    def test_existing_knowledge_is_not_overwritten_or_stopped(self):
        self.knowledge()
        target = self.updater.data / "home/knowledge"
        target.mkdir(parents=True)
        (target / "existing.txt").write_text("keep")
        with self.assertRaisesRegex(ValueError, "已有知识库"):
            self.updater.apply()
        self.assertEqual((target / "existing.txt").read_text(), "keep")
        self.assertEqual(self.updater.starts, 0)

    def test_invalid_knowledge_count_and_links_are_rejected(self):
        self.knowledge()
        (self.updater.seed / "knowledge/link").symlink_to(self.base / "missing")
        with self.assertRaises((ValueError, shutil.Error)):
            self.updater.apply()
        (self.updater.seed / "knowledge/link").unlink()
        (self.updater.seed / "knowledge/extra").write_text("unexpected")
        with self.assertRaisesRegex(ValueError, "数量或大小"):
            self.updater.apply()

    def test_format_two_requires_seed_and_format_one_refuses_seed(self):
        stage = self.base / "stage"
        stage.mkdir()
        with self.assertRaisesRegex(ValueError, "缺少"):
            prepare_seed(stage, self.updater.data, self.tools, 2, None)
        (stage / SEED).mkdir(parents=True)
        with self.assertRaisesRegex(ValueError, "格式 2"):
            prepare_seed(stage, self.updater.data, self.tools, 1, None)

    def test_interrupted_upload_and_parallel_upload_do_not_publish(self):
        with self.assertRaisesRegex(ValueError, "上传中断"):
            self.updater.receive(io.BytesIO(b"short"), 100)
        with self.updater.lock(), self.assertRaisesRegex(RuntimeError, "正在进行"):
            self.updater.receive(io.BytesIO(b"x"), 1)
        self.assertFalse((self.updater.state / "pending.mup").exists())

    def test_startup_failure_restores_original_data_and_program(self):
        self.receive(self.package())
        self.updater.fail_health = True
        with self.assertRaisesRegex(RuntimeError, "simulated"):
            self.updater.apply()
        self.assertEqual(self.updater.status()["phase"], "rolled-back")
        self.assertEqual(self.updater.current(), LEGACY)
        self.assertEqual((self.updater.data / "settings.json").read_text(), "original credentials and configuration")
        failed = next(self.updater.data.parent.glob("dsh-meridian.failed.*"))
        self.assertEqual((failed / "settings.json").read_text(), "new incompatible data")

    def test_manual_restore_and_interrupted_restore_are_idempotent(self):
        self.receive(self.package())
        self.updater.apply()
        (self.updater.data / "material.docx").write_bytes(b"after upgrade")
        self.updater.recover(manual=True)
        tx = json.loads(self.updater.journal.read_text())
        tx["phase"] = "recovering"
        atomic_json(self.updater.journal, tx)
        self.updater.recover()
        self.assertEqual(self.updater.current(), LEGACY)
        self.assertEqual((self.updater.data / "material.docx").read_bytes(), b"original document")
        self.assertEqual(self.updater.status()["phase"], "rolled-back")

    def test_restart_after_switch_restores_snapshot(self):
        self.receive(self.package())
        self.updater.apply()
        tx = json.loads(self.updater.journal.read_text())
        tx["phase"] = "switched"
        atomic_json(self.updater.journal, tx)
        (self.updater.data / "settings.json").write_text("partly migrated")
        self.updater.recover()
        self.assertEqual((self.updater.data / "settings.json").read_text(), "original credentials and configuration")

    def test_path_escape_and_symlink_parent_are_rejected_before_extracting(self):
        for name, symlink in (("../escape", False), ("rootfs/link/escape", True)):
            runtime = self.base / "bad.tar.gz"
            with tarfile.open(runtime, "w:gz") as archive:
                if symlink:
                    link = tarfile.TarInfo("rootfs/link")
                    link.type = tarfile.SYMTYPE
                    link.linkname = "/tmp"
                    archive.addfile(link)
                info = tarfile.TarInfo(name)
                archive.addfile(info, io.BytesIO())
            stage = self.base / "stage"
            stage.mkdir(exist_ok=True)
            with self.assertRaises(ValueError):
                Updater.prepare_runtime(self.updater, runtime, stage, 4096)
            self.assertEqual(list(stage.iterdir()), [])

    def test_http_requires_admin_and_rejects_cross_site_requests(self):
        server = Server(("127.0.0.1", 0), self.updater, {"authority": "pending"}, "test-admin")
        address = f"127.0.0.1:{server.server_port}"
        server.config["authority"] = address
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        def close():
            server.shutdown()
            server.server_close()
            thread.join()
        self.addCleanup(close)
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        url = f"http://{address}/api/status"
        for headers in ({}, {"Authorization": "Bearer test-admin", "Origin": "http://evil.test"},
                        {"Authorization": "Bearer test-admin", "Host": "evil.test"}):
            with self.assertRaises(urllib.error.HTTPError) as raised:
                opener.open(urllib.request.Request(url, headers=headers))
            self.assertEqual(raised.exception.code, 403)
        with opener.open(urllib.request.Request(url, headers={"Authorization": "Bearer test-admin"})) as response:
            self.assertEqual(json.load(response)["currentVersion"], LEGACY)


if __name__ == "__main__":
    unittest.main()
