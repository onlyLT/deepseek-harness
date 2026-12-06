---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-06-meridian-v4-attribution

[English](2026-12-06-meridian-v4-attribution.md) | 中文

## 概述

登记 Meridian 输出纠正和知识库任务的 V4 消息归属。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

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
## 兼容性

V3 到 V4 的转换器已把这些插件名保留为带命名空间的来源类型。Meridian 写入同样的标识。归属字段记录消息来源，维持现有回放、授权和 Session 格式版本。

<a id="verification"></a>
## 验证

Meridian 输出契约测试通过 17 个用例。知识库整编日志测试通过新版工具结果用例。DSH alpha.3 双账号冒烟使用全新的 V4 会话存储验证普通账号读取状态和历史。

<a id="dev-note"></a>
## 开发备注

无。
