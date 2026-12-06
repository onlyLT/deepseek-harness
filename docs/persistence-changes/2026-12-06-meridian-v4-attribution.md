---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-06-meridian-v4-attribution

English | [中文](2026-12-06-meridian-v4-attribution.zh.md)

## Summary

Register the V4 attribution labels for Meridian output corrections and knowledge workflows.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-06-meridian-v4-attribution
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-24-todo-reminder-source"
    after: "8bbe9451df8fea4f2ac91fe18cb3c2c2f6c31d482caa65a58a56e12325dbe55f"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-24-todo-reminder-source"
    after: "768a351c8a62573f79dbacfa7236697ff7143130fe306c49c69f18f5627486e2"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-24-todo-reminder-source"
    after: "25f121b46db95996da41a21381067dfd34db99fef92015e81feb21632448b7ea"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-24-todo-reminder-source"
    after: "da6b11b14cee052a9e3ab8e1a7cd071f55489fa26ad060faa7a72e4404445ef7"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The V3-to-V4 converter already preserves these plugin names as qualified source kinds. The Meridian producers now write those same labels. Attribution carries origin metadata and leaves replay, authorization, and Session format versioning intact.

<a id="verification"></a>
## Verification

The Meridian output-contract test passed 17 cases. The knowledge ingestion-log test passed its first-class tool result case. The DSH alpha.3 two-account smoke verified ordinary session state and history reads with a fresh V4 Session store.

<a id="dev-note"></a>
## Dev Note

None.
