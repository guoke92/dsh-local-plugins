# @local/beelog

问题分析预设。它不保存知识库，也不保存数据源。日志工具只在这个预设里注册。当前知识库的页面和原料仍用宿主上的 wiki 工具读取。

预设挂载了标准模式同款的代码读取能力：`read` / `read_image` / `glob` / `grep`，以及 `bash`（Windows 用 `pwsh`）和 `job_*`。`write`、`edit`、`apply_patch` 已关闭，persona 要求只做只读分析；但 `bash` 本身仍能执行命令，行为约束靠规则，不靠沙箱。

`log_list_projects` 只返回 `projectName`、`projectChName`、`projectId`。`log_list_environments` 用项目 id 列出 `env`、`displayName`、`cluster`。`log_list_services` 用项目英文名只返回服务名。

`log_search` 把 `query` 当作 Kibana 的 Lucene query_string 发给 Beelog。短语加双引号，字段写成 `field:value`，同时满足要写 `AND`。`service` 单独作为 `must` 精确匹配。`project` 同时作为 `env_instance`。时间用 `gte` 和 `lte`，不写进 query。`log_around` 用命中的 `id`、`sort` 和 `timestamp` 取前后邻近日志。返回给模型的 `message` 会截断。

token 读 `config.token`，否则读 `~/.dsh-beelog/token`。这个文件不要提交。

运行测试：`node --test test/*.test.mjs`
