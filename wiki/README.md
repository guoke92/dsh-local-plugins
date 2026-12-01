# @local/wiki

数据分析的 wiki：原料只追加，从数据源采集入库，页面、链接、版本与提议。每个知识库只保存自己的数据源副本，模板留在数据源里维护。选择已有数据源会复制一份；新建数据源会先写入模板再复制。副本上的原料，以及这个知识库的页面、提议和版本，只属于该库。删除知识库会删掉它的副本和这些内容，不会另建默认库，也不会删除模板。

面板「采集」「编译」先由宿主跑确定性段，再可选启动对等 lead preset（`wiki-collect` / `wiki-compile`）做深挖或印证：

1. **采集**：宿主 `collectL0` → 规则 `extractBundle` 脚手架封印 → lead 仅深挖（失败则保留 L0+脚手架，`done_partial`）。
2. **编译**：宿主 `projectTechnical` → lead 仅印证（失败则保留技术投影并 `noteNoModel`）。

Lead 经 `tools.restrict` 只继承全局 wiki 工具（preset 作用域里的 subagent 仍可用，不含 datasource/MCP）。子任务不能调用 `wiki_pipeline_finish`，也不能在 lead 运行期间重跑 L0 或技术投影。面板 lead 遇到不可重试的模型错误时结束本轮。连接失败和超时仍交给传输重试。采集要本批每条原料都完成非 `no_model` 封印且通过的抽取仍与输入指纹一致才算完成；编译要至少写入一条业务印证才算完成。判据在 `settleRound`，`wiki_pipeline_finish` 声称 done 但判据不成立时返回 `ok: false` 并保留未完成状态。未完成时任务记 `done_partial`，导航用警告色，数据源状态记为部分完成。深挖写入 `extractBundle`，编译时附到表页的「抽取」一节；印证写入 `CompileJudgement`。派生件各带一代指纹：抽取按脚手架的真实输入（列、键、声明的外键、已采纳或待审的关系判定）算一次，页面按渲染后的正文算一次；升级时旧包只兼容判一次并立即盖章，之后只比指纹。每条页面和原料带加工链路：采集、规则抽取、模型深挖、技术投影、印证。链路默认收起，从文档右上角打开；文档在抽屉中时用弹窗，文档直接铺开时用抽屉。不提供 Domain Pack 配置壳。

## 工具

模型工具使用 `wiki_*`。流水线专用：

| 工具 | 用途 |
|---|---|
| `wiki_collect_l0` | 确定性 L0（宿主主路径；面板 lead 不再调用） |
| `wiki_evidence_brief` / `wiki_extract_commit` / `wiki_extract_seal` | 深挖 |
| `wiki_extract_unseal` | 已封印的包继续提交前解封 |
| `wiki_project_technical` | 规则页 + 技术投影（宿主主路径） |
| `wiki_corroborate_apply` / `wiki_note_no_model` | 印证 |
| `wiki_pipeline_report` / `wiki_pipeline_finish` | 面板任务进度 |

另有 `wiki_resolve`、`wiki_apply_decision`、`wiki_ingest_*` 等。宿主服务名是 `localWiki`。宿主自建 `wikiModelComplete` 多轮环与 `wiki_deep_extract` 已退役。
