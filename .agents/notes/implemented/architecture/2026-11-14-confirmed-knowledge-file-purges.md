# Agent Note: Confirmed knowledge file purges

Status: implemented

English | [中文](2026-11-14-confirmed-knowledge-file-purges.zh.md)

## Problem

Shared libraries need both reversible removal and an explicit way to delete local originals. Deleting a mounted library directory recursively can affect unindexed files or another collection. A filesystem unlink sequence can fail after removing some bytes, so treating an incomplete purge as an ordinary restorable recycle-bin entry is unsafe.

## Decision

The [knowledge service](../../../../packages/meridian/meridian-knowledge/README.md) permits permanent deletion only for recycle-bin identities after an exact local-file preview, typed name and irreversible-deletion acknowledgement. This is a scoped exception to the [read-only source decision](2026-11-12-shared-knowledge-sources-and-wiki.md); retrieval, extraction and organization retain that decision. Permanent deletion is a browser Remote operation, not a model tool or an authority granted by collection instructions.

The server chooses files from document identities and owned revision directories. It rejects changed selections, file versions, linked paths and source paths shared with another configured library. It unlinks listed files individually and preserves source directories, unindexed files, referenced documents and Session records. Preserving the directory also lets an unchanged configured root remain resolvable on restart.

A durable deletion-intent record precedes unlinks. Incomplete deletions block restoration and require another preview and confirmation before retry. Completed exclusions remain durable so refresh, restart and old restoration requests cannot revive an erased entry. Current organization pointers are removed before their revision files, so a restart never loads a pointer to a deleted revision.

## Alternatives considered

**Erase a whole directory recursively.** A collection can share an ancestor with other files or collections. Indexed file selection provides an inspectable deletion scope without claiming ownership of every descendant.

**Save completion only after deleting files.** A crash can leave a partially erased entry appearing fully restorable. Persisted intent preserves the need for explicit retry even when some approved files are already absent.

**Let ordinary removal also delete bytes.** Users lose the recovery interval provided by the recycle bin. Separate confirmation keeps ordinary removal reversible while making local-file deletion an explicit action.

## Consequences

Permanent deletion is not secure storage erasure and does not remove copied content from Sessions or external backups. It does not delete a cited document merely because a Wiki references it. Service tests cover name and token confirmation, stale files, owned revisions, partial interruption, restart and overlapping or linked paths; the Web test exercises document and collection deletion through the real confirmation dialog using temporary libraries.
