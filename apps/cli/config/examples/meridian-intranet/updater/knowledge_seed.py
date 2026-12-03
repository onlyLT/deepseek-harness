"""Import a signed initial knowledge snapshot within the application's data transaction."""

import json
import os
from pathlib import Path
import pwd
import shutil

SEED = "rootfs/opt/meridian-knowledge-seed"
DESTINATIONS = {"knowledge": "home/knowledge", "knowledge-libraries": "knowledge-libraries"}


def prepare_seed(stage, data, tools, release_format, command):
    """Reject existing knowledge and prepare a YAML-preserving patch before stopping service."""
    seed = stage / SEED
    if release_format == 1:
        if seed.exists():
            raise ValueError("知识库数据包必须使用格式 2")
        return None
    if not seed.is_dir() or seed.is_symlink():
        raise ValueError("知识库升级包缺少初始化资料")
    metadata = json.loads((seed / "seed.json").read_text())
    if set(metadata) != {"version", "roots", "files", "bytes"} or metadata["version"] != 1:
        raise ValueError("知识库初始化清单无效")
    count, size = 0, 0
    for name, destination in DESTINATIONS.items():
        source = seed / name
        if not source.is_dir() or source.is_symlink():
            raise ValueError("知识库初始化目录无效")
        target = data / destination
        for parent in (target, *target.parents):
            if parent == data.parent:
                break
            if parent.is_symlink():
                raise ValueError("知识库目标目录不能是符号链接")
        if target.exists() and (not target.is_dir() or any(target.iterdir())):
            raise ValueError("服务器已有知识库资料，拒绝覆盖；请先另行制定合并方案")
        for path in source.rglob("*"):
            if path.is_symlink() or not (path.is_file() or path.is_dir()):
                raise ValueError("知识库初始化资料不能包含链接或特殊文件")
            if path.is_file():
                count += 1
                size += path.stat().st_size
    if count != metadata["files"] or size != metadata["bytes"]:
        raise ValueError("知识库初始化文件数量或大小不匹配")
    # Copying into /var may require space on a different filesystem from the staged /opt tree.
    if shutil.disk_usage(data).free < size + 512 * 1024**2:
        raise ValueError("知识库导入空间不足")
    patch = data / "home/profiles/meridian/cordis.patch.yml"
    for path in (patch, *patch.parents):
        if path == data.parent:
            break
        if path.is_symlink():
            raise ValueError("知识库配置路径不能是符号链接")
    command([str(stage / "rootfs/opt/node/bin/node"), str(tools / "knowledge-patch.mjs"),
             str(stage / "rootfs/opt/dsh/packages/boot/plugin-manager/package.json"),
             str(patch), str(seed / "seed.json"),
             str(stage / "knowledge.patch.yml")])
    return metadata


def install_seed(app, data, metadata):
    """Copy files and merge only knowledge settings; a caller-owned backup restores all writes."""
    seed = app / SEED
    account = pwd.getpwnam("dsh-meridian")
    for name, destination in DESTINATIONS.items():
        target = data / destination
        shutil.copytree(seed / name, target, dirs_exist_ok=True)
        for path in (target, *target.rglob("*")):
            os.chown(path, account.pw_uid, account.pw_gid)
            os.chmod(path, 0o700 if path.is_dir() else 0o600)
    patch = data / "home/profiles/meridian/cordis.patch.yml"
    patch.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(app / "knowledge.patch.yml", patch)
    for path in (patch.parent, patch):
        os.chown(path, account.pw_uid, account.pw_gid)
    os.chmod(patch, 0o600)
    os.sync()
    shutil.rmtree(seed)
    (app / "knowledge.patch.yml").unlink()
