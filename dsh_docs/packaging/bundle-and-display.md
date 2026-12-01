# 打包与显示元数据

## `package.json`

- `name: deepseek-harness-statistic`，`version: 1.0.0`，`private: true`，`type: module`。
- `exports`：
  - `.` → `./index.js`（Host 半）
  - `./client` → `./client.js`（浏览器半，模块加载器按包名取用）
  - `./locale/*.json`、`./icon` → 显示元数据与图标
- `files`：`index.js`、`client.js`、`lib`、`cordis.patch.yml`、`locale/*.json`、`docs`、`icon.svg`、`README.md`（本地目录链接安装时不做过滤，但清单必须保持完整）。
- `dsh.bundle.patch` → `./cordis.patch.yml`。
- `dsh.client`：`{ platform: 'web', immediately: true, inject: ['@deepseek-ai/dsh-client-ui-sidebar', '@deepseek-ai/dsh-client-ui-layout', '@deepseek-ai/dsh-client-locale'] }` —— 只用于排序激活顺序（保证插槽与 locale 服务先就绪），不引入这些包的模块。

## `cordis.patch.yml`

```yaml
- insert:
    - id: deepseek-harness-statistic
      name: 'deepseek-harness-statistic'
      config:
        refreshSeconds: 60
        # 只统计 DeepSeek 账号的用量；填其它 provider id 可纳入，空数组 = 全部
        includeProviders:
          - deepseek-account
```

用户可在自己的 profile patch 层覆盖同 id 的 `config`（`refreshSeconds` / `scanConcurrency` / `warmupDelayMs` / `includeProviders`），无需改动插件。

## 显示元数据

- `locale/en.json`、`locale/zh.json`：`meta.title`、`meta.description`、`meta.detail`。
  - `meta.description` 承担“功能 + 使用位置 + 数据来源 + 限制”，不在详情文档里重复。
  - `meta.detail`：英文 `docs/DETAIL.md`，中文 `docs/DETAIL.zh.md`。
- `docs/DETAIL*.md` 各自只有一行特性图；`docs/preview.svg` 为 640×300 的无文字插画（热力图 + 四行汇总的抽象表达），两种语言共用。
- `icon.svg`：36×36 视口、5×4 圆角方块网格、蓝色阶，无 `style`/`script`/`text`，两种主题下都可辨识；侧边栏图标是同一几何在代码中的 `currentColor` 版本。

## 安装与验证记录（2026-12-01）

- **当前安装方式**：profile `web` 的 `package.json` 依赖为 `"deepseek-harness-statistic": "github:xuetianhao98/deepseek-harness-statistic"`（不带 ref），`pnpm-lock.yaml` 固定到解析时的默认分支提交。最近一次重装解析到 `22b3570`（version `1.1.0`），装进 `node_modules/deepseek-harness-statistic` 的是发布包内容（`files` 清单：`index.js`、`client.js`、`lib`、`cordis.patch.yml`、`locale`、`docs`、`icon.svg`、`README.md`），**不含 `dsh_docs/`**——只改文档不必重装。
- **更新流程**：先 commit + push，再 `plugin_manager`：`remove_bundle`（删依赖 + 摘 bundle 层）→ `install_bundle`，target 传 `github:xuetianhao98/deepseek-harness-statistic`，结果 `application: applied`、`warnings: []`、`version: 1.1.0`。**不能对已安装的包直接再 `install_bundle`**：live profile（存在 `hmr`）下会以 `already-installed` 拒绝，所以必须走“先移除再安装”。
- 想让本地改动即时生效（不重装）时，把依赖改成目录链接：`install_bundle` 的 target 传本目录绝对路径，profile 依赖会变成 `link:/home/dr/dsh_plugins/deepseek-harness-statistic`。首次安装曾用过这种方式（`packageResult` 显示 `... <- ../../../dsh_plugins/deepseek-harness-statistic`），后来改成 GitHub 依赖。
- Inspect（`Config.listConfigs`，name 过滤）只看到该包一条 row，`status: absent` 表示插件没有导出 `Config` schema（配置在 `normalizeConfig` 中归一化，这是预期状态）。
- Client 侧 Inspect（`Slots.listSubTree`）确认：`sidebar.panellist` 占据者中出现 `statistic`（order 40，active），`main` 占据者中出现 `statistic`（active）；重装只换了包内容与版本，row / 插槽声明未变。
- 路由确认：`GET /statistic/api/health` 已挂载（命令行无凭证访问返回 401，见 `host/http-api.md`）。
