#!/usr/bin/env bash
# Run from the exported USB directory, which includes the updater and signed release.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
[ "$(id -u)" = 0 ] || { echo '请使用 sudo bash upgrade.sh'; exit 1; }
exec 9>/run/lock/dsh-meridian-updater-install.lock
flock -n 9 || { echo '另一个安装进程正在执行'; exit 1; }
cd "$here"
sha256sum --strict -c SHA256SUMS >/dev/null || { echo 'U 盘文件校验失败，请重新复制完整目录'; exit 1; }
chmod 700 updater/python.sh updater/openssl.sh updater/python/usr/bin/python3.12 updater/python/usr/bin/openssl updater/python/usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2
package=$(cat RELEASE_FILE)
[[ "$package" =~ ^meridian-[0-9.]+\.mup$ ]] || { echo '升级包名称无效'; exit 1; }
exec bash "$here/updater/python.sh" "$here/updater/bootstrap.py" "$here/$package" "$@"
