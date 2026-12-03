# Upgrade an offline Meridian deployment

English | [中文](meridian-upgrades.zh.md)

## Summary

Use a signed offline release to update the Ubuntu 24.04 x86_64 USB deployment. The independent administrator page remains available while Meridian restarts. This procedure preserves the installation's model settings, credentials, sessions, user skills, and shared workspace under `/var/lib/dsh-meridian`.

## Table of Contents

- [First upgrade from USB](#first-upgrade-from-usb)
- [Subsequent browser upgrades](#subsequent-browser-upgrades)
- [Recovery and retained data](#recovery-and-retained-data)
- [Build and validation](#build-and-validation)
- [Dev Note](#dev-note)

<a id="first-upgrade-from-usb"></a>

## First upgrade from USB

Copy the complete exported upgrade directory to the server. End running tasks and notify the team about the maintenance window. From that directory, run `sudo bash upgrade.sh`. The command verifies the files and release signature, installs the independent updater with its bundled Python and OpenSSL runtime, backs up the stopped application's data, and activates the signed release. It does not build software or download dependencies.

The command prints the administrator URL, normally `http://SERVER:3081/`, and a separate administrator credential. Restrict that credential to upgrade administrators. The Meridian shared login does not grant upgrade access. Permit the management port through the existing VPN/firewall arrangement; the installer does not alter firewall rules. Use `--management-port 3082` if the default port is occupied. `--install-only` installs the updater and validates the package without changing the application version.

The package accepts only its declared source versions. Initial USB deployments are identified through signed fingerprints of their Node executable, CLI entry, and frontend index. A mismatched fingerprint or unknown version is refused; this is not a full installation-file audit. The original `install.sh` remains a first-install command and must not replace this procedure.

<a id="subsequent-browser-upgrades"></a>

## Subsequent browser upgrades

Open the administrator page through the intranet or VPN and enter the upgrade credential. Select the publisher's `.mup` file, choose **Upload and verify**, and review the target version and release notes. After ending running tasks, acknowledge the maintenance notice and choose **Upgrade**. The updater verifies the signature and source version again before stopping Meridian. A disconnected browser does not cancel accepted server work; reconnect to read its status.

Uploads are limited to 8 GB and require free space for both the upload and its validated payload. Before activation, the updater also reserves space for the extracted program, a data backup, and restored data. It checks service readiness after starting the new program. Administrators must then verify their real model endpoint, file upload, and generated-file download in Meridian. The updater does not infer whether a team has finished its tasks; the maintenance acknowledgement is required.

An initial knowledge migration uses a format-2 release and the accompanying USB updater. Older updaters reject this format. The signed runtime includes originals, Wiki records, library rules, and saved curation results; it excludes local credentials, task Session logs, and temporary run files. Library identities remain stable, and configured source paths move under `/var/lib/dsh-meridian/knowledge-libraries`. Import requires empty knowledge destinations and no conflicting profile override. The updater merges source roots into the existing Meridian profile, preserves other settings, and includes every imported file in subsequent data backups. Startup failure or manual recovery restores the pre-import snapshot. Use media supporting files over 4 GB when the release exceeds FAT32's file limit.

<a id="recovery-and-retained-data"></a>

## Recovery and retained data

Before switching programs, the updater stops `dsh-meridian`, stores its data and service configuration in `/var/backups/dsh-meridian/<transaction>`, and retains the previous program under `/opt/dsh-meridian.previous.<transaction>`. Startup failure triggers recovery of the old program and stopped-data snapshot. An interrupted transaction is recovered when the independent service restarts. Recovery failure keeps the journal and backups for the administrator; it does not delete them or report success.

The page can restore the most recent successful upgrade. This restores its data snapshot as well as its program; newer sessions, materials, and settings are not merged. The pre-recovery data is retained in `/var/lib/dsh-meridian.failed.<transaction>` for administrator retrieval. If the page is unavailable, run `sudo /opt/dsh-meridian-updater/python.sh /opt/dsh-meridian-updater/upgrade.py recover`. Do not delete backup, previous-program, or failed-data directories until acceptance and retention requirements are met.

The administrator credential is root-readable at `/var/lib/dsh-meridian-updater/admin-token`. Service diagnostics are available through `sudo journalctl -u dsh-meridian-updater --no-pager -n 80`. The updater listens separately from the shared application and accepts only its configured Host. The deployment uses HTTP within the existing intranet/VPN arrangement; an existing HTTPS proxy must preserve Host and Origin. Business files outside the managed data directory, external databases, and independently changed server services are not backed up by this updater.

<a id="build-and-validation"></a>

## Build and validation

The [deployment implementation](../../../apps/cli/config/examples/meridian-intranet/updater/upgrade.py) validates signed manifests before extracting application files. The [release builder](../../../apps/cli/config/examples/meridian-intranet/updater/build-release.py) signs a prebuilt runtime and lists its allowed predecessor releases. Keep the private signing key outside source archives and USB packages. Future releases must use the same trusted public key, a new release identifier, and a tested migration from the installed version. Browser packages update the application runtime; changes to the privileged updater itself require a trusted USB maintenance package.

Run `python3 -B -m unittest discover -s apps/cli/config/examples/meridian-intranet/updater/tests -v` on Linux for signature, administrator access, transaction, and recovery checks. Release acceptance also requires an offline upgrade of the previous built deployment, a browser upload, data-preservation checks, and a recovery exercise. Per-release validation records identify executed checks and onsite checks still outstanding.

<a id="dev-note"></a>

## Dev Note

None.
