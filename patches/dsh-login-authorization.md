# dsh-login 0.3.22 session authorization

Apply this patch to an isolated installation of `@islibaodong/dsh-login@0.3.22` with DSH `0.2.3-alpha.3`. The plugin checks resource ownership in typed requests and session addresses before dispatching operations for ordinary accounts. The patch uses the plugin's existing ownership index. [Source patch](./@islibaodong__dsh-login@0.3.22.patch)

## Apply and rebuild

Start in the installed plugin directory. Set `$patch` to the absolute session authorization patch path and `$esbuild` to the absolute path of the esbuild `0.28.2` JavaScript CLI. When the installation is inside a Git worktree, set `GIT_CEILING_DIRECTORIES` to the package directory's parent for the Git commands.

```powershell
git apply --check $patch
git apply $patch
if ($readerPatch) {
  git apply --check $readerPatch
  git apply $readerPatch
}
node $esbuild src/index.ts --outfile=dist/index.js --bundle '--external:@deepseek-ai/*' --platform=node --format=esm --target=node22 --sourcemap --legal-comments=none
```

Start the Web profile with the rebuilt plugin in a separate `DSH_HOME` and bind it to loopback for validation. Confirm that each ordinary account can read its own test session and that the server rejects access to the other account's test session.

## Optional Meridian readers

Set `$readerPatch` to the absolute Meridian reader patch path before running the rebuild commands. This patch allows ordinary accounts to browse the shared catalog, search indexed sources, and read their text. Search results and document details omit private organization progress for ordinary accounts. [Meridian reader patch](./@islibaodong__dsh-login@0.3.22-meridian-reader.patch)

For the reader trial, load Meridian before the rebuilt dsh-login bundle. Apply the reader overlay after both bundles in the isolated profile. It disables model-facing knowledge tools, raw source downloads, and the host terminal controller and sidebar. Configure a synthetic knowledge root in that profile. [Reader overlay](../apps/cli/config/examples/meridian-login/reader.patch.yml) · [Knowledge root example](../apps/cli/config/examples/knowledge/cordis.patch.yml)
