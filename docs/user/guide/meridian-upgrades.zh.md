# 升级离线部署的 Meridian

[English](meridian-upgrades.md) | 中文

## 概述

使用带签名的离线发布包更新 Ubuntu 24.04 x86_64 U 盘部署。Meridian 重启期间，独立的管理员页面仍然可用。本流程保留 `/var/lib/dsh-meridian` 下的模型设置、凭据、会话、用户技能和共享工作目录。

## 目录

- [首次通过 U 盘升级](#first-upgrade-from-usb)
- [后续通过浏览器升级](#subsequent-browser-upgrades)
- [恢复与保留的数据](#recovery-and-retained-data)
- [构建与验证](#build-and-validation)
- [开发备注](#dev-note)

<a id="first-upgrade-from-usb"></a>

## 首次通过 U 盘升级

将导出的完整升级目录复制到服务器。结束运行中的任务，并通知小组维护停机。在该目录执行 `sudo bash upgrade.sh`。命令校验文件与发布签名，安装附带 Python 和 OpenSSL 运行环境的独立升级组件，备份已停止应用的数据，并启用签名版本。服务器不构建软件，也不下载依赖。

命令输出管理员地址，通常是 `http://服务器:3081/`，以及单独的管理员凭据。凭据仅交给升级管理员，Meridian 小组共享登录不授予升级权限。通过现有 VPN 和防火墙安排放通管理端口；安装器不修改防火墙。默认端口已占用时可使用 `--management-port 3082`。`--install-only` 仅安装升级组件并验证包，不切换应用版本。

升级包仅接受其声明的来源版本。首次 U 盘部署通过签名记录中的 Node 可执行文件、CLI 入口和前端索引指纹识别。指纹不符或版本无法识别时会被拒绝；这不是对全部安装文件的审计。原来的 `install.sh` 仍用于首次安装，不能替代本流程。

<a id="subsequent-browser-upgrades"></a>

## 后续通过浏览器升级

通过内网或 VPN 打开管理员页面并输入升级凭据。选择发布者提供的 `.mup` 文件，点击“上传并验证”，查看目标版本和更新说明。结束运行任务后，确认维护提示并点击“一键升级”。升级组件会在停止 Meridian 前再次校验签名与来源版本。浏览器断开不会取消服务器已接受的任务；重新连接即可查看状态。

上传上限为 8 GB，并要求磁盘可同时保存上传文件和验证后的运行包。启用前还会为解压程序、数据备份和恢复数据预留空间。新程序启动后检查服务是否就绪，管理员随后还应在 Meridian 验证真实模型接口、文件上传和生成文件下载。升级组件不会推断小组是否已经结束任务，必须确认维护提示。

首次迁移知识库使用格式 2 发布包和随附的 U 盘升级组件，旧升级组件会拒绝此格式。签名运行包包含原件、Wiki 记录、库规则和已保存的整编结果，不包含本机凭据、整编任务会话日志和临时运行文件。库标识保持不变，配置的原件路径迁移到 `/var/lib/dsh-meridian/knowledge-libraries`。导入要求目标知识库目录为空，且配置中没有冲突的覆盖项。升级组件把原件目录合并到现有 Meridian 配置，保留其他设置，并将全部导入文件纳入后续数据备份。启动失败或手动恢复时还原导入前快照。发布文件超过 FAT32 单文件限制时，使用支持大于 4 GB 文件的存储介质。

<a id="recovery-and-retained-data"></a>

## 恢复与保留的数据

切换程序前，升级组件停止 `dsh-meridian`，把数据和服务配置备份到 `/var/backups/dsh-meridian/<事务>`，并把旧程序保留在 `/opt/dsh-meridian.previous.<事务>`。启动失败会恢复旧程序和停机时的数据快照。独立服务重启时会恢复中断的事务。恢复失败会保留记录与备份供管理员处理，不会删除它们或报告成功。

页面可以恢复最近一次成功升级。这会同时恢复其数据快照和程序，不合并后续会话、材料或设置。恢复前的数据保留在 `/var/lib/dsh-meridian.failed.<事务>`，供管理员取回。页面不可用时执行 `sudo /opt/dsh-meridian-updater/python.sh /opt/dsh-meridian-updater/upgrade.py recover`。在完成验收和保留要求前，不要删除备份、旧程序或恢复前数据目录。

管理员凭据保存在仅 root 可读的 `/var/lib/dsh-meridian-updater/admin-token`。执行 `sudo journalctl -u dsh-meridian-updater --no-pager -n 80` 查看服务诊断。升级组件独立于共享应用监听，只接受配置的 Host。本部署在现有内网或 VPN 下使用 HTTP；已有 HTTPS 代理必须保留 Host 和 Origin。受管理数据目录之外的业务文件、外部数据库和独立修改的服务器服务不在本升级组件的备份范围内。

<a id="build-and-validation"></a>

## 构建与验证

[部署实现](../../../apps/cli/config/examples/meridian-intranet/updater/upgrade.py)在解压应用文件前校验签名清单。[发布构建器](../../../apps/cli/config/examples/meridian-intranet/updater/build-release.py)为预先构建的运行包签名，并列出允许的前序版本。私钥必须保存在源码归档与 U 盘包之外。后续发布必须使用同一受信公钥、新的发布编号，以及从已安装版本出发验证过的迁移。浏览器升级包更新应用运行环境；特权升级组件本身的更新需要可信的 U 盘维护包。

在 Linux 执行 `python3 -B -m unittest discover -s apps/cli/config/examples/meridian-intranet/updater/tests -v`，验证签名、管理员访问、事务与恢复。发布验收还需要从前一版本的已编译部署离线升级，执行浏览器上传、数据保留检查和恢复演练。每次发布的验证记录列明实际执行的检查以及待现场验收项。

<a id="dev-note"></a>

## 开发备注

无。
