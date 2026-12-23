<div align="center">
  <img src="web/public/mark.svg" alt="" width="66" height="66">
  <h1>小鱼写作台</h1>
  <p>在浏览器里改写中文文章，逐段查看增删，对照原文校对。</p>
  <p>
    <a href="#快速开始">快速开始</a> ·
    <a href="docs/deployment.md">部署与渠道</a> ·
    <a href="docs/api.md">API 文档</a> ·
    <a href="examples/markdown-tutorial.md">示例文章</a>
  </p>
</div>

![小鱼写作台的双栏编辑器，左边是 Markdown 原文，右边标出了新增和删除的文字](docs/images/workspace.png)

截图使用仓库中的示例文章和模拟渠道，演示修订视图。

## 快速开始

### Docker

GitHub Actions 在 Linux AMD64 和 ARM64 上分别构建并验证镜像。两种架构使用同一地址，Docker 会自动匹配当前平台。

```sh
docker pull ghcr.io/junwan666/xiaoyu-workspace:latest
```

使用 Linux 主机网络在本机运行，打开 [http://127.0.0.1:5678/](http://127.0.0.1:5678/) 配置渠道。

```sh
docker run -d --name xiaoyu-workspace --restart unless-stopped \
  --network host -e HOST=127.0.0.1 \
  -v xiaoyu-workspace_workspace-state:/workspace/state \
  ghcr.io/junwan666/xiaoyu-workspace:latest
```

使用桥接网络或 Docker Desktop 时，请先阅读 [Compose 部署与访问设置](docs/deployment.md#docker-compose)。查看 [GitHub Actions 构建记录](https://github.com/JunWan666/xiaoyu-workspace/actions/workflows/ci.yml)。

### Node.js

使用 Node.js 22.13 或更高版本，在项目根目录运行以下命令。

```sh
npm ci
npm run build
npm start
```

打开 [http://127.0.0.1:5678/](http://127.0.0.1:5678/)。首次启动会自动创建本机配置和数据目录。

**模型服务需要单独部署。** 仓库不包含模型权重。改写和校对分别接入支持流式输出的 OpenAI 兼容服务。仅浏览界面、查看示例或运行测试时无需启动模型。

1. 进入「渠道管理 → 改写渠道」，选择「新增渠道」。填写服务地址和服务端公布的模型名。改写渠道使用统一的对外别名 `rewrite`。
2. 点击「测试模型」，确认连接后保存。多台服务器可分别添加，按每台机器的实际能力填写并发上限。
3. 回到「文章创作」，粘贴原文或导入[示例 Markdown](examples/markdown-tutorial.md)，选择文章类型，按 `Ctrl + Enter` 开始改写。
4. 在右侧查看修订。绿色标出新增，红色删除线标出删去的内容。点击「净稿」即可查看最终正文。

各菜单支持浏览器前进、后退、刷新和收藏。例如，局域网设置位于 `/settings/network`，登录设置位于 `/settings/security`，通用渠道位于 `/channels/general`，API 文档位于 `/api-docs`。打开需要登录的地址时，登录后会回到该页面。页面地址只记录导航位置，不保存未提交的表单、文件或密钥。

## 改写和校对

| 想做什么 | 从哪里操作 |
| --- | --- |
| 调整改动幅度 | 「改写强度」默认 5 档「标准」。向左更贴近原句，向右尝试更多不同表达。点问号查看当前档位说明。 |
| 只处理某一处 | 在左侧选择具体文字改写，或在右侧选中连续正文，一次重写或还原选区涉及的完整片段。改动会另存一个版本。 |
| 保留教程格式 | 选择「Markdown 教程」，从右侧「规则」检查标题、图片、链接、代码块等保护项。 |
| 跟随长文改写 | 默认顺序处理。可在「设置 → 编辑器」切换并发、跟随、行号和缩略图。 |
| 校对或对照原意 | 添加通用渠道后进入「文章校对」。支持定位、一键采纳、换个说法和撤销。 |
| 一次处理多个文件 | 在「批量改写」导入 TXT、Markdown、HTML 或 DOCX。提交后由服务器排队，关闭页面后再次打开可恢复进度。每篇完成即可预览、复制、查看对照或下载已完成的 ZIP。刷新后若要保留 Word 格式，请补选原文件。 |
| 在服务器后台处理文章 | 在 [提交异步任务](http://127.0.0.1:5678/api-docs/tasks) 一次提交最多 100 篇，取得任务 ID 后可关闭页面。之后可[订阅实时进度](http://127.0.0.1:5678/api-docs/tasks/events)、[查询单篇任务](http://127.0.0.1:5678/api-docs/tasks/item)或在「最近任务」中取回结果。[接口示例](docs/api.md#异步任务) |
| 管理网页和 API 批次 | 管理员打开 [任务管理](http://127.0.0.1:5678/tasks) 即可查看队列、并发与速度，按来源和状态筛选，逐篇对照原文、下载净稿、取消或重试失败项。结束后保留 7 天，支持提前清理。[权限与存储](docs/deployment.md#任务管理) |
| 查看改写速度 | 改写时在结果区右上角查看实时 tok/s，完成后查看整篇均速。批量列表显示每篇速度，「渠道管理」显示各节点和改写渠道合计速度。「约」表示含估算值。 |
| 查看旧稿 | 在「文档历史」中搜索和多选，可下载最新版本正文。管理员还可批量删除文档及其全部版本。 |

## 部署与 API

- [部署指南](docs/deployment.md) 涵盖 Docker Compose、Ubuntu 模型服务、局域网访问和数据备份。
- [接口说明](docs/api.md) 提供模型列表、聊天补全、单篇与批量改写示例。打开 [API 文档](http://127.0.0.1:5678/api-docs) 可搜索接口、打开多个标签、查看参数和复制示例。在「调试」中可发送请求并逐篇查看结果。登录模式下，复制工作台生成的 API Key 需要验证当前登录密码。[OpenAPI JSON](http://127.0.0.1:5678/openapi.json) 可导入其他客户端。
- 需要内网穿透时，先在「设置 → 登录与安全」开启登录鉴权并创建管理员，再接入 HTTPS 入口。所有设备均需登录，程序调用使用独立 API Key。无桌面部署参见[首次初始化与内网穿透](docs/deployment.md#登录与内网穿透)。
- 默认仅本机访问。开启局域网共享后，网页登录使用访问码，程序调用使用独立的 API Key。请仅在可信网络使用 HTTP。
- 无桌面 Linux 服务器可选择[可信局域网免密完全管理](docs/deployment.md#可信局域网免密完全管理)。默认关闭。启用后所有能连到服务的私有 IPv4 设备都能管理渠道、查看和删除文档。**切勿暴露到公网。**

## 数据与隐私

工作台把渠道配置保存在 `config.json`，文档历史保存在 `data/docs/`。当前草稿和显示偏好保存在浏览器中。进行改写或校对时，请求内容会发送到配置的模型服务，使用第三方渠道前请确认文章可以提交给该服务。

模型可能改错数字、条件或术语，发布前请核对原文。本地风格扫描用于辅助编辑，不能替代人工判断或外部报告。

## 开发与贡献

目录说明、测试命令和提交前检查见 [CONTRIBUTING.md](CONTRIBUTING.md)。提交信息与版本编号遵循 [GIT_COMMIT_RULES.md](GIT_COMMIT_RULES.md)。

第三方代码来源和许可见 [第三方声明](docs/third-party.md)。
