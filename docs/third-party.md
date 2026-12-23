# 第三方声明

## 本地风格估算

[`server/core/estimate.js`](../server/core/estimate.js) 中的估算逻辑移植自 hanyyyou 的 microscope 项目，参考提交为 `6d24a058f1f95ce5aefb1efb6a23bca79f4b85e6`。本项目另加了严格档阈值。

上游 MIT 许可证原文保留在 [LICENSE-microscope.txt](../server/core/LICENSE-microscope.txt)。仓库中的相关小说提示词预设见 [server/core/presets](../server/core/presets/)。

## 依赖与模型

依赖版本由 [package-lock.json](../package-lock.json) 锁定。各依赖的版权与许可遵循相应的软件包。小鱼写作台通过 HTTP 调用独立部署的模型，仓库和 Docker 镜像均不分发模型权重。使用者需遵守所接入模型和推理服务的授权条件。
