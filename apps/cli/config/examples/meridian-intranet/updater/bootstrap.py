"""Install the independent updater from trusted USB media, then apply its signed release."""

import argparse
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import sys
import uuid

from upgrade import Updater, atomic_json, command, digest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", type=Path)
    parser.add_argument("--management-port", type=int)
    parser.add_argument("--install-only", action="store_true")
    args = parser.parse_args()
    if os.geteuid() != 0:
        parser.error("请使用 sudo bash upgrade.sh")
    os.umask(0o077)
    release = dict(line.split("=", 1) for line in Path("/etc/os-release").read_text().splitlines() if "=" in line)
    if release.get("ID", "").strip('"') != "ubuntu" or release.get("VERSION_ID", "").strip('"') != "24.04" or os.uname().machine != "x86_64":
        raise ValueError("本包只适用于 Ubuntu 24.04 x86_64")
    if Path("/proc/1/comm").read_text().strip() != "systemd":
        raise ValueError("需要 systemd 管理部署服务")
    source = Path(__file__).resolve().parent
    updater = Updater(tools=source)
    if not updater.app.is_dir() or not updater.data.is_dir() or not updater.unit.is_file():
        raise ValueError("未找到已有 Meridian 部署；本包仅用于升级")
    for path in (updater.app, updater.data, updater.state, updater.backups):
        if path.is_symlink():
            raise ValueError("部署目录不能是符号链接")
    settings = dict(line.split("=", 1) for line in (updater.data / "deployment.env").read_text().splitlines() if "=" in line)
    host = settings["HOST"]
    previous_config = updater.state / "config.json"
    default_port = json.loads(previous_config.read_text())["port"] if previous_config.exists() else 3081
    port = args.management_port if args.management_port is not None else default_port
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9.-]{0,252}", host) or not 1024 <= port <= 65535 or port == int(settings["PORT"]):
        raise ValueError("升级管理地址或端口无效")
    destination = Path("/opt/dsh-meridian-updater")
    if destination.exists() and digest(destination / "release-public.pem") != digest(source / "release-public.pem"):
        raise ValueError("发布公钥与现有升级组件不一致；拒绝更换信任密钥")
    with args.package.open("rb") as stream:
        updater.receive(stream, args.package.stat().st_size)
    with updater.lock():
        if updater.journal.exists() and json.loads(updater.journal.read_text())["phase"] not in ("succeeded", "rolled-back", "aborted"):
            raise ValueError("已有中断的升级，请先恢复")
        if destination.exists():
            command(["systemctl", "stop", "dsh-meridian-updater"])
        with socket.socket() as probe:
            probe.bind(("0.0.0.0", port))
        stage = Path("/opt/dsh-meridian-updater.stage." + uuid.uuid4().hex[:8])
        shutil.copytree(source, stage, ignore=shutil.ignore_patterns("tests", "__pycache__", "*.pyc"))
        for path in stage.rglob("*"):
            os.chown(path, 0, 0)
        os.chmod(stage, 0o700)
        for name in ("python.sh", "openssl.sh"):
            os.chmod(stage / name, 0o700)
        os.chmod(stage / "python/usr/bin/python3.12", 0o700)
        os.chmod(stage / "python/usr/bin/openssl", 0o700)
        os.chmod(stage / "python/usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2", 0o700)
        if destination.exists():
            os.rename(destination, destination.with_name(destination.name + ".previous." + uuid.uuid4().hex[:8]))
        os.rename(stage, destination)
        token_path = updater.state / "admin-token"
        if not token_path.exists():
            token_path.write_text(secrets.token_urlsafe(32) + "\n")
            token_path.chmod(0o600)
        atomic_json(updater.state / "config.json", {"bind": "0.0.0.0", "port": port, "authority": f"{host}:{port}"})
        shutil.copy2(destination / "dsh-meridian-updater.service", "/etc/systemd/system/dsh-meridian-updater.service")
        command(["systemctl", "daemon-reload"])
        command(["systemctl", "enable", "--now", "dsh-meridian-updater"])
    if not args.install_only:
        updater.tools = destination
        try:
            updater.apply()
        except Exception as error:
            if updater.status()["phase"] not in ("rolled-back", "aborted", "recovering"):
                updater.report("failed", "升级未完成，请检查错误后重试", error=str(error))
            raise
    print(f"升级管理页面：http://{host}:{port}/")
    print("升级管理员凭据（仅交给管理员）：" + token_path.read_text().strip())
    print(json.dumps(updater.status(), ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("操作未完成：" + str(error), file=sys.stderr)
        sys.exit(1)
