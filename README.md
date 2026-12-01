# dsh-local-plugins

DeepSeek Harness 本地插件集：知识库（wiki）、数据源（datasource）、问数（analyst）、记忆（memory）、日志诊断（beelog），共享契约包 `@local/contracts`。

从 [guoke92/deepseek-harness](https://github.com/guoke92/deepseek-harness) 的 `local-plugins/` 抽出，便于与官方 harness 分开演进。

## 包一览

| 包 | 说明 |
|---|---|
| `@local/contracts` | 共享契约（材料、断言、检索、投影） |
| `@local/wiki` | 知识库采集 / 编译 / 面板 |
| `@local/datasource` | 数据源连接与只读查询 |
| `@local/analyst` | 「数据分析」预设问数工具 |
| `@local/memory` | 会话记忆 |
| `@local/beelog` | 应用日志诊断预设 |

## 安装到 DSH profile

在 profile 目录用 `dsh plugin`（转发 pnpm）安装。GitHub 子目录示例：

```bash
# Desktop 开发 profile 示例；把 desktop 换成你的 profile 名
dsh plugin --profile desktop add \
  "github:guoke92/dsh-local-plugins#path:wiki" \
  "github:guoke92/dsh-local-plugins#path:datasource" \
  "github:guoke92/dsh-local-plugins#path:analyst" \
  "github:guoke92/dsh-local-plugins#path:memory" \
  "github:guoke92/dsh-local-plugins#path:beelog"
```

本地开发联调（推荐 link）：

```bash
git clone https://github.com/guoke92/dsh-local-plugins.git
cd dsh-local-plugins && pnpm install

dsh plugin --profile desktop add \
  "link:$(pwd)/wiki" \
  "link:$(pwd)/datasource" \
  "link:$(pwd)/analyst" \
  "link:$(pwd)/memory" \
  "link:$(pwd)/beelog"
```

安装成功后，声明了 `dsh.bundle.patch` 的包会进入 `dsh.profile.bundles`。**重启**该 profile 后生效。

`@local/contracts` 由各包通过 `file:../contracts` 带入，一般不必单独加入 bundles。

## 开发

```bash
pnpm install
pnpm test
# 或单个包：
cd wiki && npm test
```

## License

与原 fork 用途一致；未单独声明许可证时按仓库所有者约定使用。
