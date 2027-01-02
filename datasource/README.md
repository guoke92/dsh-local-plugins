# @local/datasource

数据源插件。拥有连接、加密凭据、结构剖析和只读 SQL。

向宿主提供 `localDatasource`。扫目录、读结构、数行、采样和测关联是服务里的同一份 reader，发布时整份挂上。它们只读已保存的连接，不改采集进度，也不改连通状态。面板勾选表仍走 `catalog`：还没保存时按连接参数列目录且不写连通状态，按 id 读取成功或失败才写。数据源上的 `scope.tables` 是默认采集范围。知识库未单独保存范围时使用它，知识库里的调整不写回这里。模型工具只有 `datasource_list` 和 `datasource_add`。`/datasource` 还接受 `update`、`remove`、`catalog` 与 `check`：更新时密码留空表示不改凭据，`catalog` 按已保存的 id 列出可勾选的库和表；还没有 id 时用与 `check` 相同的连接参数列出，这次不写连通状态。`check` 探测的是已保存的那条连接（参数与记录完全一致，含解密后的密码）时把结果回写成状态：成功记已连通，失败记失败并留原因，返回值带 `recorded` 标明有没有写；表单改了主机或库名却还没保存时不一致，不写状态——否则卡片会拿一次别的连接的探测结果冒充已保存连接的状态。按 id 读库同样会更新状态。

## V6 知识构建

知识库通过 `openKnowledgeObservation` 在来源和绑定共同允许的范围内按次观测。一次同源测量共用一个连接或会话，结束后关闭。支持时使用 MySQL InnoDB 一致读或 MongoDB 快照会话。其他情况记录读取时间窗口。MongoDB 基础画像在一次遍历中清点全部文档的路径、数组、类型分支和缺失情况，后续测量只读所需字段。完整性、用途和发布由 [Wiki](../wiki/README.md) 管理。


密钥文件默认是 `~/.dsh-datasource/secret.key`（0600）。

运行测试：`node --test test/*.test.mjs`
