# @local/wiki

数据分析的 wiki：原料只追加，从数据源采集入库，页面、链接、版本与提议。每个知识库只保存自己的数据源副本，模板留在数据源里维护。选择已有数据源会复制一份；新建数据源会先写入模板再复制。副本上的原料，以及这个知识库的页面、提议和版本，只属于该库。删除知识库会删掉它的副本和这些内容，不会另建默认库，也不会删除模板。

面板「采集」和「编译」都只拉起一个 agent。宿主打开一条记录，按来源加载工具包，agent 自己决定看多深，收工时关闭同一条记录。

1. **采集**：先扫目录，再点名读结构、行数、单表采样或一对关联。这些读库操作就是数据源公开的那一份 reader，不经过整库剖析。围栏以外的表不能读。结构或采样入库时盖上规则抽取脚手架。这次输入有变化的原料要有抽取结论或明确弃权。收工只看这些原料的当前结论。抽取提交落地后，步骤才记下这次的结论。`collect_finish` 和 lead 停下来用同一套结算：都已收工就关闭；还有没收工的，或读库出错且一条原料都没写入，记失败。只扫目录、没有读库错误，也是完成，角标不把它算成新原料。
2. **编译**：一个 agent 自己安排同指、写页和检查。只结算它打开过的原料；引用这些原料的页面要写成或明确沿用。写过或沿用过之后要检查，没有断链就 `wiki_pass_check`。这一代原料的关闭和页面 `builtFrom` 都从这次记录的步骤得出。

工具包是工具名和约束的目录。预设放开这个流程可能用到的全部工具，单次再按来源收窄。数据库按 MySQL、PostgreSQL、MongoDB 分包。源码和文档在采集中再加载时，先解除这次收窄，再收进预设上限里的新集合。编译不加载扫库和采样。问数和对话仍是空包。编译冲突时，结构以数据库目录和源码为准，口径以文档定义和字段注释为准。

采集 lead 经 `tools.restrict` 只看见这次加载的工具，编译 lead 只看见 `wiki_*`。预设不挂委派工具，收尾不走 `send_message`。本批只由该 lead 调用 `collect_finish` 或 `wiki_pipeline_finish`。判据不成立时返回 `ok: false` 并记一条拒绝步骤，记录保持进行中。lead 停下来仍用同一套判据收口。连接错误交回给 agent，不在工具里重试。索引投影不改变原料代际，也不把原料标成已编译。打开页面时按步骤指针走回数据源。步骤和加工记录的 id 是 UUID v7。每一步记下目标、依据和指纹，不复制采样表或正文。失败或取消仍保留这次已经入库的原料。后一次采样如果换了原料代际，旧页面仍显示自己写成时的指纹，并标明新的一代还没吸收。链路默认收起，从文档右上角打开。

## 工具

采集用 `collect_*`，编译和知识库读写用 `wiki_*`，入库用 `ingest_*`。

| 工具 | 用途 |
|---|---|
| `collect_scan_catalog` / `collect_read_structure` / `collect_count_rows` / `collect_sample_table` / `collect_measure_link` | 数据库工具：目录、单表结构、行数、单表采样、一对关联。只读结构时行数尚未计数 |
| `collect_list_files` / `collect_read_file` / `collect_commit_code` / `collect_commit_doc` | 源码和文档工具。采集中加载时先解除这次收窄，再按预设上限里的新集合收紧 |
| `collect_materials` / `collect_evidence` / `collect_read` / `collect_correct` / `collect_extract_commit` | 预编译：读原文、纠正冲突断言、在同一次提交里收工 |
| `collect_organize` | 可选的目录备忘。采集 lead 不加载，编译也不按它填页 |
| `collect_report` / `collect_finish` | 采集 lead 进度与收尾 |
| `wiki_project_technical` / `wiki_compile` | 显式的规则页投影。面板编译不先跑它 |
| `wiki_apply_decision` | 写页轮一次写一页。正文是结论和口径。来源记为这次编译 |
| `wiki_keep_page` / `wiki_pass_check` | 沿用已有页面；检查后没有断链 |
| `wiki_extracts` | 同指轮查看本批候选摘要 |
| `wiki_corroborate_apply` / `wiki_pass_identity` / `wiki_record_gap` | 同指判决；没有新的同指时显式放过；证据不足才记缺口 |
| `wiki_pipeline_report` / `wiki_pipeline_finish` | 编译 lead 进度与收尾 |
| `ingest_code` / `ingest_doc` | 代码与文档证据入库 |

另有 `wiki_resolve`、`wiki_apply_decision`、`wiki_search` 等。宿主服务名是 `localWiki`。宿主自建 `wikiModelComplete` 多轮环与 `wiki_deep_extract` 已退役。
