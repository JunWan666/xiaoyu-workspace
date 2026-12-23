# 开发与贡献

## 目录

| 路径 | 内容 |
| --- | --- |
| `web/src/` | Vue 编辑器、状态管理、流式预览和页面组件 |
| `web/public/` | 图标和插图 |
| `server/` | Fastify 路由、文档存储和启动入口 |
| `server/core/` | 格式保护、改写、校对、模型请求与并发调度 |
| `shared/` | 前后端共用的渠道、档位、格式和报告规则 |
| `scripts/` | 公开示例与本地样稿的分析工具 |
| `tests/` | Node.js 单元测试与 Playwright 浏览器测试 |
| `examples/` | 可直接导入的公开示例 |
| `docs/` | 部署、接口、第三方声明与界面截图 |

## 本地验证

使用 Node.js 22.13 或更高版本和 npm。首次运行先执行 `npm ci`。

```sh
npm run samples
npm test
```

Windows 上浏览器测试默认使用 Edge。其他系统先用 `npx playwright install --with-deps chromium` 安装 Chromium。可用 `XIAOYU_BROWSER` 指定 Playwright 支持的浏览器通道。

`npm test` 先构建前端，再运行单元和浏览器测试。测试使用临时数据目录和模拟渠道，无需真实 API Key。也可以单独运行 `npm run test:unit`，或者先执行 `npm run build` 再运行 `npm run test:browser`。浏览器测试截图保存在 `node_modules/.cache/xiaoyu-playwright/`。

公开示例覆盖 Markdown 导入、流式修订和格式保留。可通过 `XIAOYU_TUTORIAL_SAMPLE` 指定额外的长教程样稿。依赖个人 PDF 或历史对照稿的测试在文件缺失时会标为跳过。需要本地回归时，可设置 `XIAOYU_LEGACY_SAMPLES` 指向存放历史样本的目录。

## 提交前检查

1. 用 `git status --short` 和 `git diff --cached --stat` 核对文件范围。请勿提交渠道配置、环境变量文件、模型、用户文章、报告或临时产物。截图只使用公开示例与模拟数据。
   仓库按目录和文件类型允许提交源码与文档。增加新文件类型时，先检查 `.gitignore` 和 `.dockerignore` 的包含规则。接口示例使用统一别名 `rewrite`。
2. 检查 [第三方声明](docs/third-party.md)，保留上游原有的署名和许可证。部署行为变化时同步更新 README 或修改记录。
3. 按[提交规则](GIT_COMMIT_RULES.md)组织改动。用 `git log --oneline -1` 查看上一个编号，空仓库从 `001` 开始。每次提交只包含一类改动。正式发布时再同步版本与镜像标签。

## 容器构建与发布

[GitHub Actions](.github/workflows/ci.yml) 在拉取请求中运行测试和两个架构的容器启动检查。合并到 `main` 后，工作流通过仓库自带的 `GITHUB_TOKEN` 将镜像发布到 GHCR，并检查远端清单包含 AMD64 和 ARM64。也可在 Actions 页选择 `main` 手动执行。

日常推送只更新 `latest`。正式发版时，先同步 `package.json` 和锁文件中的版本号，再推送对应的 `vMAJOR.MINOR.PATCH` 标签。工作流校验标签与项目版本一致后，同时更新版本标签和 `latest`。
