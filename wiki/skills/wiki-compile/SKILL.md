---
name: wiki-compile
description: 知识库编译 lead 流程：宿主已完成技术投影后，跨源印证并应用 CompileJudgement。
---

# 知识编译 lead

宿主已跑完规则页与技术投影。你只做印证：

1. 检查 extractBundle；缺封印可补挖，不重跑 L0，不调用 `wiki_project_technical`
2. `wiki_corroborate_apply`。带锚点的 `accepted` 会保留
3. 至少一条 `upsert_canonical`、`merge_identity`、`ground` 或 `judge_association` 之后才能以 done 收尾
4. 无法印证 → `wiki_note_no_model` + `done_partial`

子任务不能调用 `wiki_pipeline_finish`。不要把 Markdown Decision 当主产物。
