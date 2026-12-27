# Agent Note: Meridian document matches and citable passages

Status: implemented

English | [中文](2026-12-27-meridian-search-evidence.zh.md)

## Problem

A file can contain “lodging” on one page and a limit for equipment on another. A document search should find it, but copying the entire interval as one quotation can associate an amount with the wrong item. A policy number in a reference can also identify a different document from the one bearing that number.

## Decision

Meridian first finds documents within the question's permitted scope, then ranks and locates passages within each document. Search terms may match different fields or pages. A search excerpt stays within one line and marks partial matches. The drawer checks the timestamp and the text at the recorded position against the opened document. Surrounding lines are available for review and excluded from the copied text. [W3C text selectors](https://www.w3.org/TR/annotation-model/#text-quote-selector) describe how quoted text helps distinguish positions that could otherwise move during editing.

Full-text search includes mentions of a number in originals and Wiki pages. The recorded-number filter admits only matching current policy records. The Host calculates text status before pagination and separates extraction and reference warnings from legal validity. The [knowledge package](../../../../packages/meridian/meridian-knowledge/README.md) owns the fields and limits.

## Alternatives considered

Requiring every keyword on one line misses split tables and multi-page conditions. Presenting a single range across pages obscures missing support. Independent excerpts preserve both discovery and verification. A vector index would add an embedding model, an update path and an operational dependency. Evidence that a local semantic index improves recall on held-out paraphrases while preserving number lookup, scope and citation accuracy would justify reconsidering it.

## Consequences

A user can search and inspect evidence offline without rebuilding a library. Multi-passage results spend more of the response budget per document. A table row or a clipped line can omit a heading, unit or exception. The reader still needs to check the original before applying an amount. A copied quotation represents the document the user opened, with no guarantee about subsequent changes on disk.

[Search tests](../../../../packages/meridian/meridian-knowledge/tests/library-index.spec.ts) cover numeric near misses, distant terms, scopes and byte limits. [Browser tests](../../../../apps/web/tests/knowledge.e2e.ts) check that the selected passage alone reaches the clipboard. Synthetic cases do not establish relevance on a deployed collection.
