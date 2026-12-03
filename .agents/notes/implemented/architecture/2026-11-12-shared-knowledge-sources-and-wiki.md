# Agent Note: Shared knowledge sources and Wiki authoring

Status: implemented

English | [中文](2026-11-12-shared-knowledge-sources-and-wiki.zh.md)

## Problem

Fiscal libraries combine original documents, extracted text, and authored summaries. Existing collections can already contain substantial Markdown and Wiki-link structure beside much larger binary originals. Re-importing them through a model can duplicate work, lose source relationships, and blur whether a search result quotes an original or summarizes it. Shared browser access also cannot safely turn a document reference into arbitrary server-file access.

## Decision

The [knowledge service](../../../../packages/meridian/meridian-knowledge/README.md) keeps configured server roots read-only except for [confirmed recycle-bin file purges](2026-11-14-confirmed-knowledge-file-purges.md), and stores uploads, extracted text, classification changes, and generated Wiki pages separately. Document identities resolve through the index; browser and model requests never choose source roots. Source and Wiki records retain distinct kinds, extraction states, and explicit references. Missing or unsupported text remains a visible limitation rather than an empty factual result.

Wiki authoring starts only on user request and runs through an ordinary Agent Session using the same knowledge tools as other chats. Model-visible source text enters the Session through logged tool results. Graph edges describe resolved references, not inferred policy agreement, validity, or legal authority.

All authenticated users of one server share the library. This follows the existing server authorization model; collection permissions and individual ownership require an explicit identity and authorization design before they can be promised.

## Alternatives considered

**Copy and regenerate every mounted library.** Existing Markdown and links already support retrieval. Copying large originals and regenerating summaries adds storage and model cost without establishing better source fidelity. A managed upload remains appropriate for a new file that needs a server-owned copy.

**Automatically run the model over every import.** Extraction and keyword retrieval can work before semantic organization is requested. Unconditional model work would incur cost and generate summaries without a stated task; on-demand Sessions keep the user's instructions, progress, and cancellation visible.

**Call a model privately inside the indexing service.** This would create another request lifecycle and make source admission harder to reconstruct from the Session log. Normal Agent Sessions preserve the existing model-visible-means-logged rule and allow skills to consume the same retrieval tools.

## Consequences

Imported source directories remain independently usable and must be refreshed after external changes. Managed records can preserve their extraction and citation state without changing those directories. Keyword search and reference graphs need no embedding service, but they do not provide semantic similarity or policy-validity judgments. OCR and unsupported formats remain explicit gaps until a separately verified extraction provider is available.
