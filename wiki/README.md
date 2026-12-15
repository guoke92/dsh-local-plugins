# @local/wiki

数据分析的 wiki：原料只追加，从数据源采集入库，页面、链接、版本与提议。每个知识库只保存自己的数据源副本，模板留在数据源里维护。选择已有数据源会复制一份；新建数据源会先写入模板再复制。副本上的原料，以及这个知识库的页面、提议和版本，只属于该库。删除知识库会删掉它的副本和这些内容，不会另建默认库，也不会删除模板。

面板「采集」先由宿主跑 L0，再由 lead 深挖。「编译」由 lead 读抽取并写出 wiki：

1. **采集**：宿主 `collectL0` → 规则 `extractBundle` 脚手架 → lead 读原文、纠正、提交结论。每条原料收工或明确弃权都算完成。过程没跑完则已提交的结论保留，任务记 `done_partial`。
2. **编译**：lead 先判断同指，再写成结论页，最后只记缺口。已收工的原料被对齐或标明缺口都算完成。过程没跑完则已写的页保留，任务记 `done_partial`。

提示词分三段：基础流程、本批来源的侧重、本批加载的工具。来源是数据库、源码、文档、问数或对话。数据库再按 PostgreSQL、MySQL、MongoDB 区分目录结构和采样字段。编译冲突时，结构以数据库目录和源码为准，口径以文档定义和字段注释为准，问数和对话不单独定义口径。预设放开全部来源的工具，单次 lead 再收成这一批的子集。

采集 lead 经 `tools.restrict` 只看见 `collect_*`，编译 lead 只看见 `wiki_*`。这两个预设不挂委派工具，收尾不走 `send_message`。宿主从知识库会话拉起 lead 时仍会把它标成 delegated subagent；本批只由该 lead 会话调用 `collect_finish` 或 `wiki_pipeline_finish` 结算，文字回复不会写回结果。别的会话调用收尾工具不会结算这批。lead 运行期间不能重跑 L0 或技术投影。面板 lead 遇到不可重试的模型错误时结束本轮。连接失败和超时仍交给传输重试。采集要本批每条原料都写出非 `no_model` 的结论，且抽取仍与输入指纹一致才算完成；编译要每条已收工的原料被对齐或标明缺口才算完成。判据在 `settleRound`。收尾工具不采用调用参数里的状态：判据不成立时返回 `ok: false` 并保留未完成状态。过程没跑完时任务记 `done_partial`，导航用警告色，数据源状态记为部分完成。深挖写入 `extractBundle`。显式的 `wiki_project_technical` 会把规则证据渲染成页并附上「抽取」一节；面板编译不走这一步，结论页由 lead 写出。`wiki_search` 不召回含采样统计、Jaccard 或取值次数表的证据正文，这些页留在列表里供审查。印证写入 `CompileJudgement`。派生件各带一代指纹：抽取按脚手架的真实输入（列、键、声明的外键、已采纳或待审的关系判定）算一次，页面按渲染后的正文算一次；升级时旧包只兼容判一次并立即盖章，之后只比指纹。每条页面和原料带加工链路：采集、规则抽取、模型深挖、技术投影、印证。链路默认收起，从文档右上角打开；文档在抽屉中时用弹窗，文档直接铺开时用抽屉。不提供 Domain Pack 配置壳。

## 工具

采集用 `collect_*`，编译和知识库读写用 `wiki_*`，入库用 `ingest_*`。

| 工具 | 用途 |
|---|---|
| `collect_l0` / `collect` | 确定性 L0（宿主主路径；采集 lead 不再调用） |
| `collect_materials` / `collect_evidence` / `collect_read` / `collect_correct` / `collect_extract_commit` | 预编译：读原文、纠正冲突断言、在同一次提交里收工 |
| `collect_organize` | 可选的目录备忘。采集 lead 不加载，编译也不按它填页 |
| `collect_report` / `collect_finish` | 采集 lead 进度与收尾 |
| `wiki_project_technical` / `wiki_compile` | 显式的规则页投影。面板编译不先跑它 |
| `wiki_apply_decision` | 写页轮一次写一页。正文是结论和口径 |
| `wiki_extracts` | 同指轮查看本批候选摘要 |
| `wiki_corroborate_apply` / `wiki_record_gap` | 同指判决，一次少量几条；或记下内容缺口 |
| `wiki_pipeline_report` / `wiki_pipeline_finish` | 编译 lead 进度与收尾 |
| `ingest_code` / `ingest_doc` | 代码与文档证据入库 |

另有 `wiki_resolve`、`wiki_apply_decision`、`wiki_search` 等。宿主服务名是 `localWiki`。宿主自建 `wikiModelComplete` 多轮环与 `wiki_deep_extract` 已退役。
