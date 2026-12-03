"""Signed offline releases and recoverable updates for the Meridian systemd deployment."""

import argparse
import contextlib
import fcntl
import hashlib
import http.cookiejar
import json
import os
from pathlib import Path, PurePosixPath
import pwd
import re
import shutil
import subprocess
import tarfile
import tempfile
import time
import urllib.request
from urllib.parse import parse_qs, urlsplit, urlencode
import uuid
import zipfile

from knowledge_seed import prepare_seed, install_seed

LEGACY = "ubuntu24-usb-initial"
MAX_PACKAGE = 8 * 1024**3
RESERVE = 512 * 1024**2
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8"}


def atomic_json(path, value):
    """Durably replace a root-owned state file before advancing its transaction."""
    path = Path(path)
    temp = path.with_suffix(".tmp")
    with temp.open("w", encoding="utf-8") as stream:
        json.dump(value, stream, ensure_ascii=False)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temp, path)
    fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def digest(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def durable_rename(source, destination):
    """Persist directory-entry changes before the transaction journal advances."""
    os.rename(source, destination)
    for parent in {Path(source).parent, Path(destination).parent}:
        fd = os.open(parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def command(args, timeout=300):
    """Run a fixed deployment operation without inheriting application credentials."""
    result = subprocess.run(args, env=ENV, capture_output=True, text=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f"{Path(args[0]).name} 执行失败：{result.stderr[-1500:]}")
    return result.stdout.strip()


class Updater:
    """Own one fixed installation; network requests cannot choose filesystem paths or commands."""

    def __init__(self, base=Path("/"), tools=None):
        self.base = Path(base)
        self.app = self.base / "opt/dsh-meridian"
        self.data = self.base / "var/lib/dsh-meridian"
        self.state = self.base / "var/lib/dsh-meridian-updater"
        self.backups = self.base / "var/backups/dsh-meridian"
        self.tools = Path(tools or Path(__file__).parent)
        self.unit = self.base / "etc/systemd/system/dsh-meridian.service"
        for path in (self.state, self.backups):
            path.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.journal = self.state / "transaction.json"
        self.status_file = self.state / "status.json"

    @contextlib.contextmanager
    def lock(self):
        with (self.state / "lock").open("a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as error:
                raise RuntimeError("另一个上传、升级或恢复操作正在进行") from error
            yield

    def status(self):
        result = json.loads(self.status_file.read_text()) if self.status_file.exists() else {"phase": "idle", "message": "等待上传升级包"}
        result["currentVersion"] = self.current()
        result["canRollback"] = self.journal.exists() and json.loads(self.journal.read_text())["phase"] == "succeeded"
        return result

    def report(self, phase, message, **details):
        atomic_json(self.status_file, {"phase": phase, "message": message, "time": int(time.time()), **details})

    def current(self):
        marker = self.app / "release.json"
        return json.loads(marker.read_text())["version"] if marker.exists() else LEGACY

    def inspect(self, package, work):
        """Verify the signature and payload before parsing or extracting executable files."""
        work = Path(work)
        with zipfile.ZipFile(package) as archive:
            entries = archive.infolist()
            if len(entries) != 3 or {i.filename for i in entries} != {"manifest.json", "manifest.sig", "runtime.tar.gz"}:
                raise ValueError("升级包文件列表不符合格式")
            for entry in entries:
                limit = MAX_PACKAGE if entry.filename == "runtime.tar.gz" else 65536
                if entry.file_size > limit or entry.compress_type != zipfile.ZIP_STORED:
                    raise ValueError("升级包大小或压缩格式不符合要求")
            for name in ("manifest.json", "manifest.sig"):
                (work / name).write_bytes(archive.read(name))
            openssl = self.tools / "openssl.sh"
            command([str(openssl), "dgst", "-sha256", "-verify", str(self.tools / "release-public.pem"),
                     "-signature", str(work / "manifest.sig"), str(work / "manifest.json")])
            manifest = json.loads((work / "manifest.json").read_bytes())
            required = {"format", "product", "target", "version", "fromVersions", "sha256", "unpackedBytes", "notes", "legacyFiles"}
            if set(manifest) != required or manifest["format"] not in (1, 2) or manifest["product"] != "meridian" or manifest["target"] != "ubuntu24-x64":
                raise ValueError("升级包产品、格式或系统不匹配")
            if not re.fullmatch(r"[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[1-9][0-9]*", manifest["version"]):
                raise ValueError("升级包版本号无效")
            if not isinstance(manifest["fromVersions"], list) or not all(isinstance(v, str) for v in manifest["fromVersions"]):
                raise ValueError("升级来源版本无效")
            if not isinstance(manifest["unpackedBytes"], int) or not 0 < manifest["unpackedBytes"] <= 32 * 1024**3:
                raise ValueError("升级包展开大小无效")
            if not isinstance(manifest["notes"], str) or len(manifest["notes"]) > 16000:
                raise ValueError("升级说明无效")
            if not re.fullmatch(r"[a-f0-9]{64}", manifest["sha256"]):
                raise ValueError("升级包摘要无效")
            current = self.current()
            if current == manifest["version"] or current not in manifest["fromVersions"]:
                raise ValueError(f"当前版本 {current} 不在此升级包的适用范围内")
            if current == LEGACY:
                anchors = manifest["legacyFiles"]
                if not isinstance(anchors, dict) or len(anchors) < 3:
                    raise ValueError("缺少首次安装版本识别信息")
                for name, expected in anchors.items():
                    path = PurePosixPath(name)
                    if path.is_absolute() or ".." in path.parts or not str(path).startswith("rootfs/opt/"):
                        raise ValueError("版本识别路径无效")
                    if digest(self.app / name) != expected:
                        raise ValueError("现有程序与已验证的首次安装包不一致，请先核对版本")
            if shutil.disk_usage(work).free < archive.getinfo("runtime.tar.gz").file_size + RESERVE:
                raise ValueError("升级暂存目录空间不足")
            with archive.open("runtime.tar.gz") as source, (work / "runtime.tar.gz").open("wb") as output:
                shutil.copyfileobj(source, output, 1024 * 1024)
            if digest(work / "runtime.tar.gz") != manifest["sha256"]:
                raise ValueError("升级包内容校验失败")
        return manifest

    def receive(self, stream, length):
        """Store one bounded upload and publish it only after signature and version validation."""
        if not 0 < length <= MAX_PACKAGE:
            raise ValueError("升级包为空或超过 8 GB")
        with self.lock():
            if shutil.disk_usage(self.state).free < length * 2 + RESERVE:
                raise ValueError("上传目录空间不足")
            self.report("uploading", "正在接收升级包")
            path = self.state / "incoming.part"
            try:
                with path.open("wb") as target:
                    remaining = length
                    while remaining:
                        chunk = stream.read(min(1024 * 1024, remaining))
                        if not chunk:
                            raise ValueError("上传中断，请重新上传")
                        target.write(chunk)
                        remaining -= len(chunk)
                self.report("verifying", "正在验证签名、版本和内容")
                with tempfile.TemporaryDirectory(dir=self.state) as temp:
                    manifest = self.inspect(path, temp)
                os.replace(path, self.state / "pending.mup")
                self.report("ready", "升级包已验证，确认后开始升级", version=manifest["version"], notes=manifest["notes"])
                return self.status()
            except Exception:
                path.unlink(missing_ok=True)
                self.report("rejected", "上传或验证失败；现有程序未改变")
                raise

    def service(self, operation):
        command(["systemctl", operation, "dsh-meridian.service"], timeout=120)

    def health(self):
        port = None
        host = None
        for line in (self.data / "deployment.env").read_text().splitlines():
            if line.startswith("PORT="):
                port = int(line[5:])
            elif line.startswith("HOST="):
                host = line[5:]
        if port is None or not 1024 <= port <= 65535:
            raise ValueError("部署端口配置无效")
        if host is None or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9.-]{0,252}", host):
            raise ValueError("部署地址配置无效")
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        deadline = time.monotonic() + 180
        consecutive = 0
        while time.monotonic() < deadline:
            try:
                self.service("is-active")
                invocation = command(["systemctl", "show", "dsh-meridian", "-p", "InvocationID", "--value"])
                logs = command(["journalctl", f"_SYSTEMD_INVOCATION_ID={invocation}", "--no-pager", "-o", "cat"])
                match = re.search(r"^dsh web: (http\S+)", logs, re.MULTILINE)
                if match is None:
                    raise RuntimeError("服务尚未报告启动完成")
                token = parse_qs(urlsplit(match[1]).query)["token"][0]
                request = urllib.request.Request(f"http://127.0.0.1:{port}/?" + urlencode({"token": token}), headers={"Host": f"{host}:{port}"})
                with opener.open(request, timeout=3) as response:
                    if response.status != 200 or b"<html" not in response.read(4096).lower():
                        raise RuntimeError("网页未就绪")
                consecutive += 1
                if consecutive >= 3:
                    return
            except Exception:
                consecutive = 0
            time.sleep(2)
        raise RuntimeError("新版本未通过启动检查")

    def save(self, tx, phase):
        tx["phase"] = phase
        atomic_json(self.journal, tx)

    def prepare_runtime(self, runtime, stage, maximum):
        """Reject path escapes and special devices before extracting the signed root filesystem."""
        with tarfile.open(runtime, "r:gz") as archive:
            entries = archive.getmembers()
            links = set()
            size = 0
            for entry in entries:
                path = PurePosixPath(entry.name)
                if path.is_absolute() or ".." in path.parts or not path.parts or path.parts[0] != "rootfs":
                    raise ValueError("运行包包含越界路径")
                if not (entry.isdir() or entry.isfile() or entry.issym() or entry.islnk()):
                    raise ValueError("运行包包含特殊设备")
                if entry.issym():
                    links.add(str(path))
                if entry.islnk():
                    link = PurePosixPath(entry.linkname)
                    if link.is_absolute() or ".." in link.parts or not str(link).startswith("rootfs/"):
                        raise ValueError("运行包包含越界硬链接")
                size += entry.size
            if size > maximum:
                raise ValueError("运行包展开大小超出签名清单")
            for entry in entries:
                if any(str(parent) in links for parent in PurePosixPath(entry.name).parents):
                    raise ValueError("运行包试图通过符号链接写入文件")
        command(["tar", "--no-same-owner", "-xzf", str(runtime), "-C", str(stage)], timeout=900)
        root = stage / "rootfs"
        for name in ("opt/node/bin/node", "opt/dsh/apps/cli/lib/bin.js", "opt/dsh/apps/web/dist/index.html"):
            if not (root / name).is_file():
                raise ValueError("运行包缺少必要程序")
        if any((root / "var/lib/dsh-meridian").iterdir()):
            raise ValueError("运行包不应包含业务数据")
        account = pwd.getpwnam("dsh-meridian")
        for file, prefix, row in (
            ("passwd", "dsh-meridian:", f"dsh-meridian:x:{account.pw_uid}:{account.pw_gid}::/var/lib/dsh-meridian:/usr/sbin/nologin"),
            ("group", "dsh-meridian:", f"dsh-meridian:x:{account.pw_gid}:"),
        ):
            path = root / "etc" / file
            lines = [line for line in path.read_text().splitlines() if not line.startswith(prefix)]
            path.write_text("\n".join([*lines, row, ""]))
        if (self.app / "bin").exists():
            shutil.copytree(self.app / "bin", stage / "bin")

    def apply(self):
        """Recheck a pending release, retain a stopped-data backup, and recover failed activation."""
        with self.lock():
            if self.journal.exists() and json.loads(self.journal.read_text())["phase"] not in ("succeeded", "rolled-back", "aborted"):
                raise RuntimeError("存在未恢复的升级，请先执行恢复")
            self.report("verifying", "再次校验待安装版本")
            with tempfile.TemporaryDirectory(dir=self.state) as temp:
                manifest = self.inspect(self.state / "pending.mup", temp)
                data_size = int(command(["du", "-sb", str(self.data)]).split()[0])
                # Both reserves are charged together when /opt and /var share a filesystem.
                needs = {}
                seed_reserve = manifest["unpackedBytes"] if manifest["format"] == 2 else 0
                for path, size in ((self.app.parent, manifest["unpackedBytes"]), (self.backups, data_size + RESERVE), (self.data.parent, data_size + seed_reserve)):
                    dev = path.stat().st_dev
                    old = needs.get(dev, (path, 0))
                    needs[dev] = (path, old[1] + size)
                for path, size in needs.values():
                    if shutil.disk_usage(path).free < size + RESERVE:
                        raise ValueError("磁盘空间不足以保存新程序、备份和恢复数据")
                ident = time.strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:8]
                stage = self.app.parent / ("dsh-meridian.stage." + ident)
                old = self.app.parent / ("dsh-meridian.previous." + ident)
                backup = self.backups / ident
                backup.mkdir(mode=0o700)
                # Signed releases may contain business files until the transactional import completes.
                stage.mkdir(mode=0o700)
                tx = {"id": ident, "version": manifest["version"], "oldVersion": self.current()}
                self.report("extracting", "正在准备新版本，当前服务仍可使用")
                try:
                    self.prepare_runtime(Path(temp) / "runtime.tar.gz", stage, manifest["unpackedBytes"])
                    seed = prepare_seed(stage, self.data, self.tools, manifest["format"], command)
                    atomic_json(stage / "release.json", manifest)
                except Exception:
                    shutil.rmtree(stage)
                    raise
                if self.journal.exists():
                    shutil.copy2(self.journal, backup / "previous-transaction.json")
                self.save(tx, "prepared")
                try:
                    self.report("backing-up", "暂停服务，备份配置、会话和材料")
                    self.service("stop")
                    # Recheck destinations after stopping writers and before creating the rollback snapshot.
                    prepare_seed(stage, self.data, self.tools, manifest["format"], command)
                    command(["tar", "--numeric-owner", "-cpf", str(backup / "data.tar"), "-C", str(self.data.parent), self.data.name], timeout=3600)
                    shutil.copy2(self.unit, backup / "dsh-meridian.service")
                    dropins = self.unit.with_name(self.unit.name + ".d")
                    if dropins.exists():
                        shutil.copytree(dropins, backup / "service.d")
                    os.sync()
                    self.save(tx, "backed-up")
                    self.report("switching", "备份完成，正在切换程序")
                    durable_rename(self.app, old)
                    durable_rename(stage, self.app)
                    self.save(tx, "switched")
                    if seed is not None:
                        install_seed(self.app, self.data, seed)
                    os.chmod(self.app, 0o755)
                    self.report("checking", "新版本正在启动并接受检查")
                    self.service("start")
                    self.health()
                    self.save(tx, "succeeded")
                    self.report("succeeded", "升级完成；请打开 Meridian 验证模型和文件功能", version=manifest["version"], backup=str(backup))
                    (self.state / "pending.mup").unlink(missing_ok=True)
                except Exception as error:
                    self.restore(tx, str(error))
                    raise

    def restore(self, tx, reason):
        """Resume recovery after interruption; retain the failed program and data for diagnosis."""
        ident = tx["id"]
        backup = self.backups / ident
        old = self.app.parent / ("dsh-meridian.previous." + ident)
        failed = self.app.parent / ("dsh-meridian.failed." + ident)
        failed_data = self.data.parent / ("dsh-meridian.failed." + ident)
        restoring = self.data.parent / ("dsh-meridian.restore." + ident)
        self.report("recovering", "正在恢复升级前程序和数据")
        self.service("stop")
        if tx["phase"] == "prepared":
            self.service("start")
            self.health()
            self.save(tx, "aborted")
            self.report("aborted", "升级在切换前中断，原服务已恢复")
            return
        self.save(tx, "recovering")
        if old.exists():
            if self.app.exists():
                durable_rename(self.app, failed)
            durable_rename(old, self.app)
        if not failed_data.exists():
            if restoring.exists():
                shutil.rmtree(restoring)
            restoring.mkdir(mode=0o700)
            command(["tar", "--numeric-owner", "-xpf", str(backup / "data.tar"), "-C", str(restoring)], timeout=3600)
            os.sync()
            durable_rename(self.data, failed_data)
        if not self.data.exists():
            durable_rename(restoring / self.data.name, self.data)
        self.service("start")
        self.health()
        self.save(tx, "rolled-back")
        self.report("rolled-back", "已恢复升级前程序和数据", reason=reason, backup=str(backup))

    def recover(self, manual=False):
        with self.lock():
            if not self.journal.exists():
                if manual:
                    raise ValueError("没有可恢复的升级记录")
                return
            tx = json.loads(self.journal.read_text())
            if tx["phase"] in ("aborted", "rolled-back"):
                if manual:
                    raise ValueError("此升级已经恢复")
                return
            if tx["phase"] == "succeeded" and not manual:
                return
            self.restore(tx, "管理员恢复" if manual else "升级进程中断后自动恢复")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("apply", "recover", "status"))
    args = parser.parse_args()
    if os.geteuid() != 0:
        parser.error("请使用 sudo 执行")
    os.umask(0o077)
    updater = Updater()
    if args.operation == "apply":
        updater.apply()
    elif args.operation == "recover":
        updater.recover(manual=True)
    print(json.dumps(updater.status(), ensure_ascii=False))


if __name__ == "__main__":
    main()
