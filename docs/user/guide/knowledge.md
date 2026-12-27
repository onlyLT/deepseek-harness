# Use the shared knowledge library

English | [中文](knowledge.zh.md)

The Meridian sidebar's **Knowledge** page holds original files and Wiki pages for everyone authenticated to the same DSH server. Search and text extraction run locally. Uploads queue background organization with the configured model, which publishes a cited Wiki for each successfully organized file. Existing library imports do not trigger a full model run.

## Find and read documents

Choose a collection or search across all collections. **Full text and document numbers** finds mentions in originals and Wiki pages. Use **Titles or filenames** for names or **Recorded number** to find a complete number in current policy records. Leave the number blank to list those records. Filters narrow the result by document kind, fiscal area and format. Press `/` to focus search, Enter to search and Escape in the field to clear the query. Remove filters individually. On narrow screens, select the current collection name to open the directory.

Open a result to check the passage and its page or line. For example, a query for “lodging” and “limit” can find a travel allowance on one page and an equipment limit on another. Use **Previous passage** and **Next passage** to check each location. Expand **Show context** to check nearby conditions and exceptions. **Read full text** takes you to the highlighted passage in the extracted text. **Copy citation** copies just the displayed passage with its citation. Rerun the search if the passage is unavailable.

Follow links and backlinks in the drawer. **Previous document** returns to the preceding source. Download the original to check figures. The policy record shows any recorded document number, issuer, issue date and statement of validity. Verify the current effect against the official publication.

Use **Sort by** in the document list to order by relevance, name, update time, file size or extraction status. Name, update time and size support both directions. Sorting covers every result in the current filters before pagination, and changing the order returns to the first page. Update time describes the document record, not a policy's issue date. The checkbox above the list toggles only the current page, preserving selections on other pages. **Compact list** hides general previews and keeps matching passages visible.

The status distinguishes a saved original from searchable text:

| Status | Meaning and next action |
|---|---|
| Text searchable | The extracted or imported text is available to search and agents. |
| Awaiting extraction | The file is indexed; select **Extract text** to read its body. |
| No searchable source text | The original remains available. For image and scan uploads, check the organization task for model results. |
| Extraction failed | The original remains available. Read the reported error, correct the extraction conditions, and retry. |

An error in a Markdown page's YAML metadata does not discard its body. The page remains searchable with a warning; fix the metadata in its original directory and refresh the library to re-read it.

Choose **All terms**, **Any term** or **Exact phrase** for keyword searches. Text status counts cover all pages. **Readable** means the text has no known warnings. Check **Needs review** for extraction, OCR or source warnings and **No text** for unreadable material. Open search coverage before concluding there is no evidence. An empty result can reflect missing text or a restrictive filter.

## Ask the knowledge library

Choose **Ask the knowledge base** to search the current collection or all shared collections. To compare sources, select their checkboxes, even on different pages of the same collection. Expand the selection to compare paths, warnings and excerpts. Deselect unwanted documents and choose **Ask about selected documents**. With no selection, the results action uses only the documents listed for that question. Check the scope before submitting. The Agent is asked to cite titles and available page or line numbers. Verify important quotations and amounts against the originals.

## Configure collection guidance

Create a library with a name and a short purpose; creation opens its rule draft. Edit it or choose **Ask Agent to refine rules**. Review the latest draft, check the confirmation and choose **Approve and activate this version**. Edits create new drafts while the approved version stays active; stale versions cannot be approved. Existing libraries can generate a starter draft in Settings or retain approved root instructions.

**Automatic index.md** lists categories, topics, document links and pending work. Uploads, removal, classification, organization and Wiki changes update it automatically, with continuation for large directories. The DSH data directory holds this index; source-library indexes remain unchanged.

<a id="maintain-a-collection"></a>
## Maintain a collection

Select a collection, open **Librarian**, and choose **Topics**. The first page lists categories and their document counts. Open a category to page through its documents, then open a document to read the relevant section and follow its references. Agents can also use the collection's topic directory before reading individual documents.

Choose **Preview legacy sources** to review the `原文` and `来源` metadata on imported Wiki pages. Expand a row to inspect a matched original or multiple candidates. V3 links an exact match to an original indexed in the same collection. A candidate match calls for review. Resolve missing, ambiguous or invalid metadata in the source library, then scan again. Use **Health check** to review any broken references you want to repair.

**Check source changes** scans the selected collection. The first check establishes a baseline and identifies Wiki pages with missing sources. Later checks compare source versions and approved rules, and show the count of Wiki pages to review. Choose **View Wiki pages needing review** to inspect the current documents, including those with extraction warnings. The administrator can set `librarianScanIntervalMs` to run this check on the server while browsers are closed. Its default `0` disables periodic checks. Automatic checks can queue eligible fresh originals for organization under the library's existing settings.

In a named topic, select original documents with searchable text and choose **Update topic Wiki from selected originals**. DSH verifies the cited source lines and publishes a new revision of that topic's Wiki, retaining its previous evidence. Open the generated page to compare its conclusions with the sources. Decisions about combining policy versions or retiring pages remain a separate review task.

## Agent-managed organization

After library-rule approval, the Agent classifies readable uploads, organizes fields and records source evidence. A cited Wiki is published for each successfully organized upload, and DSH updates the retrieval directory. The library home page shows live organization counts and a progress bar. Open **Organization center** to use **Needs organization** or **Organization completed**, then expand **Organization results**, **Read organization history** or **View task log** in the same list. The center includes uploaded originals and documents with an explicit organization task or saved draft. Historical imports remain in the document list until you request organization; extraction alone does not add a task. The needed tab contains unfinished work, and completed results appear in the other tab. Both the home-page progress and tab badges use these task counts. Running, queued and failed counters also filter the list. Task logs and revision history open separate read-only panels; failure details expand on demand. Search filenames, filter pending states or collections, or narrow to one upload batch. Repeat a card action or choose **Collapse** at its top to close it; collapsing leaves background work running. Automatic organization runs on the server after the browser closes, creates no ordinary chat, and exposes its internal execution log through **View task log**. The Agent completes organization after automatic validation; no individual human review is required. Failures retain specific issues for correction or retry. **Edit organization result** offers optional corrections.

Uploads can publish their first Wiki while the initial rules are awaiting approval. DSH uses the active guidance and queues eligible text documents for structured curation after approval. Changes to source content, templates or approved rules invalidate affected results. History is retained, and ordinary uploads never become instructions.

## Add original files

Click **New collection** below the collection list, enter a unique name of up to 100 characters, and choose **Create**. The page selects the new collection so you can upload documents into it. Empty collections survive refresh and server restarts; all authenticated users share them. Administrators can mount existing server directories as described below.

Select **Upload documents**, choose a collection, and select one or more files. **Upload and organize** saves each original on the server, attempts text extraction, and queues eligible files. For multiple files, **Use subagents for batch organization** is checked by default. Each subagent handles one document within the server concurrency limit (default three). The center’s **Upload batches and progress** section shows admitted and duplicate-skipped files, progress and specific failures; **Process unfinished items** retries only unfinished eligible documents and preserves successful results. Partial uploads retain accepted files and show how many were not uploaded. Before admission, DSH compares original file contents across all live collections, including mounted local libraries. Identical files are skipped even after renaming, and the upload result identifies the existing collection and title. The same filename with different contents can be admitted. DSH records each new original’s upload time separately from its modification time. Cards and details show it; older missing times remain marked as unrecorded. The dialog shows the configured per-file limit. Check each resulting status before treating its content as searchable.

If an original is saved and its organization job cannot be queued, open **Organization center** to retry organization for that document. The other files in the upload can continue.

DSH reads text, Markdown, CSV/TSV, JSON, XML, HTML, and selectable PDF text locally. It sends supported images and detected visual PDF pages to the configured vision-capable model. This includes pages where a large scanned image appears alongside selectable text. The resulting Wiki identifies content drawn from model recognition. For an older PDF with missing visual content, extract it again before retrying organization. Word, Excel, and PowerPoint extraction uses the server's Office-to-PDF provider when available. Check extraction warnings and generated content against the original when exact wording matters.

Use **Edit classification** to adjust a document's fiscal area and tags. These changes belong to the shared library; they do not rewrite a mounted original.

<a id="check-library-health"></a>
## Check library health

In **Knowledge**, select **Health check** to check the current collection. Choose **All collections** or another collection to check that scope. The report covers local documents, references, and managed files. It skips external websites and page anchors. Open a finding to inspect its document and location, then return to the same report. Select items across filters and pages, review the cleanup plan, and confirm the selected changes. DSH removes confirmed broken links from its managed Wiki pages and moves eligible orphaned artifacts to quarantine. The receipt shows completed changes and any items that need another attempt. Imported pages and original files stay available for manual review. Run another check after editing a source file.

## Delete and restore documents

To remove documents, open a document and choose **Delete documents**, or select several rows and use the batch action. Check the filenames and acknowledge that the removal affects all shared users. The **…** menu beside a collection lets you remove the entire collection after you type its full name and confirm. These actions move entries to **Recycle bin**: original files are retained, and removed entries stay out of searches, downloads and graphs after refresh or restart. Restore a collection before restoring any individually removed documents inside it. To also delete local files, choose **Delete permanently** on a recycle-bin document or collection. Check every local path, enter the exact displayed filename or full collection name, and acknowledge that no shared user can restore the deletion. The preview includes originals, Wiki revisions and organization files; collection deletion also includes independently trashed children. Source directories, unindexed files, referenced documents and chat logs are retained. The server rejects changed files and shared or linked paths. An incomplete deletion cannot be restored; reload its preview and confirm again to retry. Refresh and restart never restore permanently deleted entries.

<a id="explore-the-graph"></a>
## Explore the graph

Switch to **Knowledge graph**, choose a collection, and search to narrow the documents on the canvas. Select a node to inspect what it cites and which documents cite it. Use **Open document** to read it, or use the focus action to explore its immediate connections. You can also start from **View this document's graph** in an open document.

In the focused view, choose one or two steps and filter by relationship type or direction. The graph distinguishes Wiki links and explicit source citations. For dense graphs, use the list to find a visible document by title and select it from the keyboard. The canvas provides zoom and fit controls. When the view omits documents, it reports the count. A line records a reference and provides a starting point for checking the original.

## Build a Wiki with an agent

Select one or more documents and choose **Build Wiki from selection**. Add instructions, then select **Start organizing**. DSH opens an ordinary chat, where the agent reads the selected documents, classifies them, and writes Wiki pages with explicit source citations. You can continue giving instructions or stop the task from that chat. Model usage follows the server's configured provider.

For example, ask the agent to separate policy requirements, application evidence, and funding decisions, preserve document numbers and effective dates, and mark uncertain conclusions for review. Check amounts, eligibility, and source passages before using generated content in fiscal work.

In any Meridian chat, you can also ask the agent to search the shared library and apply an installed skill to the results. The knowledge tools return retrieved text through ordinary logged tool calls; adding a collection does not load its entire contents into every chat.

## Mount existing libraries

The server administrator configures the knowledge plugin's `roots` as named collections with absolute server paths; the [example overlay](../../../apps/cli/config/examples/knowledge/cordis.patch.yml) shows the fields. Existing Markdown pages and their `[[Wiki links]]` can be indexed directly. Retrieval and organization keep mounted directories read-only; explicit recycle-bin permanent deletion can unlink their indexed files; uploaded originals, parsed text, classification changes, and generated Wiki pages use its separate writable data directory.

After changing files outside DSH, select **Refresh** to rebuild the index. Hidden paths, common tool/cache directories, and symbolic links are excluded. Unresolved references remain visible in document details; references to missing files or files outside the configured collections do not grant access to those paths.

See the [knowledge package configuration](../../../packages/meridian/meridian-knowledge/README.md) for deployment fields and limits. The [Meridian deployment guide](../../../packages/bundle/meridian-app/README.md#use-this-package) covers server access. Every authenticated browser shares the library's read and write access; collection-level permissions and individual user ownership are not provided.

## Continue

- [Configure models](providers.md)
- [Use the Web UI](index.md)
- [Knowledge page reference](../../../packages/meridian/meridian-client-ui-knowledge/README.md)
