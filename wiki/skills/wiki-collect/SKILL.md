---
name: wiki-collect
description: 知识库采集 lead 流程：宿主已完成 L0 与规则脚手架后，单源深挖并封印 extractBundle。
---

# 知识采集 lead

宿主已跑完 L0 与规则脚手架。你只做深挖：

1. `wiki_list_pipeline_materials`
2. 每表：`wiki_evidence_brief` → `wiki_extract_commit` → `wiki_extract_seal`（completeness 不含 `no_model`，沿用脚手架节点 id）
3. 每条原料都封印后，由你调用 `wiki_pipeline_finish`

子任务可以提交抽取，不能收尾，也不能调用 `wiki_collect_l0`。不要写页面正文。
