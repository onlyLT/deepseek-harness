---
description: "Browse shared fiscal documents, upload originals, search extracted text, organize Wiki pages and explore their source references in the Web client."
kind: "package-reference"
---

# @deepseek-ai/dsh-meridian-client-ui-knowledge

English | [中文](README.zh.md)

## Summary

Open **Knowledge** in the sidebar to browse fiscal collections shared by this server's authenticated users. Upload original files, search titles and extracted text, correct classifications, and ask an agent to build cited Wiki pages in a new chat. The graph displays resolved document links and source citations, with document details and backlinks available beside it. Originals that have not yielded text remain visible with their extraction status.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount this browser plugin with the Web application and the [knowledge Host plugin](../meridian-knowledge/README.md). It exposes the **Knowledge** sidebar entry and mounts the Host's generated Remote methods without changing the application's central Remote assembly.

```yaml
- id: ui-meridian-knowledge
  name: '@deepseek-ai/dsh-meridian-client-ui-knowledge'
```

The page has no plugin configuration fields. Collection roots, extraction limits and shared storage belong to the Host plugin. This page requires `slots`, `locale`, `remote` and `uiWorkspace`.

### Find and organize documents

The local OCR label identifies recognized sources. In the detail panel, expand a page to check uncertain text, pixel bounds, inferred table cells and available confidence scores. Use the original to verify amounts. Reparse older documents from advanced operations.

**Full text and document numbers** searches the current collection, or all collections when the sidebar has no collection selected. Choose **Titles or filenames** to restrict matches to document names. **Recorded number** matches the complete number in current policy records. Leave it blank to browse those records. The **Filters** control reports active filters and can clear them without changing the query or the collection. A collection change clears the document selection. Press `/` to focus search, Enter to search and Escape in the field to clear the query. Remove filters individually. On narrow screens, select the current collection name to open the directory.

Text status buttons show counts across all pages of the current results. Choose **Needs review** for extraction, OCR or Wiki warnings, or **No text** to inspect unavailable bodies. The same filter applies in the graph. Search coverage shows the scope before keyword matching. The empty list offers applicable ways to widen a search and inspect gaps.

**Ask the knowledge base** opens a chat scoped to selected documents or the current collection. After a search or filter, clear the selection to ask about the current results. The button reports how many documents it takes from this page when a page or server limit applies. Expand the list to verify titles and paths before sending. Selections survive paging and searches within the collection. Expand the selection to compare located text and available policy fields, open a document or deselect it. Cursor pagination restarts from the first page when the index changes. The checkbox above the list toggles only the current page, preserving selections on other pages. **Compact list** hides general previews and keeps matching passages visible.

Review warnings identify stale Wiki pages and image recognition results. Open a topic citation to compare its excerpt with the original. The source picker filters for ready originals before pagination. Oversized files are skipped while other uploads proceed. Retries in the same batch reuse each file’s slot.

The list's **Sort by** control orders the complete filtered result by relevance, name, update time, file size or extraction status before pagination. Changing the order returns to the first page and preserves the current query and filters. The [knowledge service](../meridian-knowledge/README.md) defines ordering and tie handling.

Choose **New collection** below the collection list to create a shared library. Enter a unique name of up to 100 characters; the page selects the saved collection and clears the previous document filters. You can upload documents immediately. Empty collections remain available after refresh and restart.

Use the persistent **Document list**, **Knowledge graph**, **Organization center** and **Librarian** views, with a shared collection selector on the left. Choose a collection, then search or filter by original versus Wiki, fiscal category and file extension. Results are paginated; search coverage expands separately. Open a result in the right-hand drawer to inspect its text, original path, extraction status, outgoing links and backlinks; close it with its button or Escape. The original file can be downloaded separately. Markdown headers remain available under **Document properties** beside the rendered body. **Edit classification** changes shared metadata without rewriting the imported original.

**Upload documents** accepts multiple files and sends them sequentially, applying the server's per-file size limit before encoding. Files accepted before a failed upload remain stored; the dialog retains files that were not accepted. Unsupported or failed extraction is shown separately from successful original-file storage. Multiple files default to **Use subagents for batch organization**; uploads form one persistent batch. The home-page **Organization center** opens **Needs organization** by default and provides a separate **Organization completed** tab. The list and counts include uploaded originals and explicitly submitted organization work; historical files remain in the ordinary document list until submitted. Batch progress stays with needed work. Results expand in the list; revision history and task logs use focused read-only panels, and failure details stay collapsed until requested. Repeat the same action or use the top **Collapse** button to close the card, including during loading. Recorded upload times appear on cards and document details; older unrecorded times remain explicit. Progress updates on the home page and inside the center; batch controls retain partial-upload diagnostics and retry of unfinished items. Duplicate uploads are skipped across all live collections by original bytes, with the existing collection and title shown; batches count skipped files separately. Organization continues after the page closes; **View task log** displays automatic-run records inside the knowledge page without opening a chat.

Select one or more documents and choose **Build Wiki with agent** to add optional organization instructions. The Host starts a normal logged chat and the page opens that chat. Return to Knowledge and use **Refresh** to rescan source folders and read changes made by other users or agents.

**Health check** starts when opened and checks the selected collection or all collections. Filtering, paging, and returning from a finding's document keep the selections tied to that report revision. Review the selected actions before confirming cleanup. The receipt shows what completed, where any files were quarantined, and whether the report and directory refreshed. See the [user guide](../../../docs/user/guide/knowledge.md#check-library-health) for which files can be changed.

**Librarian** shows the selected collection's last source check and the Wiki pages that need review. **View Wiki pages needing review** opens the collection’s Wiki list with the current review filter, including extraction warnings. Open **Preview legacy sources** to page through imported Wiki findings and expand individual source records. Open **Topics** to browse summaries, then select a topic to load its documents. In a named topic, select searchable originals and use **Find source documents** to include original evidence from elsewhere in the same collection. Choose **Update topic Wiki from selected originals** to open the committed revision after the update.

Document details and the selected-row toolbar offer deletion with a filename list and shared-user acknowledgement. Deleting a collection from its **…** menu also requires its full name. Entries move to **Recycle bin**, which provides explicit restoration; originals are retained. Restore a removed parent collection before restoring its individually removed documents. **Delete permanently** opens an exact local-file preview. Type the complete filename or collection name and acknowledge that deletion cannot be undone. **Reload deletion preview** clears confirmation and rereads paths; changed files require another confirmation. Incomplete deletions remain visible for retry with restoration disabled. See the [user guide](../../../docs/user/guide/knowledge.md) for retained files.

Open the **…** menu beside a collection to configure it. **Settings** manages draft rules, exact-version approval, purpose and templates. **Organization results** displays Agent-organized fields, evidence and validation issues without requiring individual human approval. The automatic directory tracks document changes and links to document details; originals and existing indexes remain unchanged. See the [user guide](../../../docs/user/guide/knowledge.md).

### Explore references

The list requests up to three passages per keyword hit. Title, metadata and recorded-number matches without body evidence carry a field label. Open a result or a located health finding in the drawer. Step through the passages or expand nearby lines. **Read full text** highlights the checked passage in the extracted text. **Back to passage** restores the same location. After following a reference, **Previous document** reopens the preceding document.

**Copy citation** includes the title, recorded document number, path, available page and line numbers, and the displayed text. A clipped search result includes the excerpt's starting column. Nearby lines are excluded. The drawer checks a linked Wiki quotation against the cited lines and any recorded PDF page. Copying is unavailable for an ambiguous or changed passage or an incomplete number. If the browser denies clipboard access, copy from the selectable field. Check the issuing authority's publications before applying a policy.

The overview fits all displayed nodes when the canvas resizes. A focused graph keeps its viewport while the focal node stays visible. Select a graph node to see its incoming and outgoing references. The inspector opens the document or focuses the graph on its one-step or two-step relationships. Filters select Wiki links or source citations and restrict direction in the focused view. The keyboard-accessible document list searches the visible nodes and renders them in pages. The graph reports the number of omitted documents when the Host limits the view. The [user guide](../../../docs/user/guide/knowledge.md#explore-the-graph) covers navigation.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The browser entry mounts one generated Remote contribution before registering the main panel and sidebar entry. The controller publishes Host responses through a Slots-bound observable, discards responses superseded by a later request, and stops publication on disposal. Components receive plain callbacks and renderer-created hooks. Cytoscape owns the graph canvas; the component destroys it when its graph or lifetime changes.

| File | Responsibility |
|---|---|
| [`src/client/mount.ts`](src/client/mount.ts) | Remote and UI registration lifecycle. |
| [`src/client/controller.ts`](src/client/controller.ts) | Remote reads, mutation feedback and navigation. |
| [`src/client/KnowledgePage.tsx`](src/client/KnowledgePage.tsx) | Collection filters, results and page-local selection. |
| [`src/client/DocumentDetail.tsx`](src/client/DocumentDetail.tsx) | Safe Markdown, original text, status and references. |
| [`src/client/LibrarySearch.tsx`](src/client/LibrarySearch.tsx) | Search box, shortcuts and filters shared by the list and graph. |
| [`src/client/SearchPreview.tsx`](src/client/SearchPreview.tsx) | Highlighted excerpts, field matches and selected-source comparison. |
| [`src/client/SourceEvidence.tsx`](src/client/SourceEvidence.tsx) | Passage checks, nearby text and citation copying. |
| [`src/client/KnowledgeGraph.tsx`](src/client/KnowledgeGraph.tsx) | Interactive graph and accessible document list. |

No runtime invariant companion is published: this package presents Host snapshots and owns no independently persisted domain records to reconcile.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Knowledge Host plugin](../meridian-knowledge/README.md) — extraction, persistence, shared collections and agent tools.
- [Slots reference](../../../docs/subsystems/slots.md) — page registration and observable binding.
- [Web client architecture](../../../docs/subsystems/web-client.md) — Host state and browser presentation.

-----

<a id="model-experience"></a>
## Model Experience

None, as this browser page registers no model-facing tools or prompt sections. The Host knowledge plugin owns the user message and tools used by knowledge questions and Wiki-building chats.

#### KV Cache effect

This package sends no model requests and changes no request content.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

The page exposes the Host's current extraction and visualization limits.

- **Manual shared refresh** — another user's mutations become visible after Refresh or connection recovery. Externally edited source folders require Refresh; the page does not subscribe to a knowledge change stream.
- **Inline uploads** — each file is base64-encoded into one Remote request. The dialog shows per-file progress, without byte-level transfer progress.
- **Bounded graphs** — a graph may omit documents; focus a document or narrow the query when the truncation notice appears.
- **Wiki editing uses the agent** — the page reads Wiki Markdown and starts agent work; it does not include an inline Markdown editor.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
