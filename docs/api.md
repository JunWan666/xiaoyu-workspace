# 小鱼写作台外部 API

在线接口参考页可从工作台侧栏的「API 文档」进入。OpenAPI 3.1 JSON 位于 `/openapi.json`，可导入支持 OpenAPI 的客户端。

## 接口

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/v1/models` | 列出当前配置且可调用的模型渠道 |
| POST | `/v1/chat/completions` | OpenAI Chat Completions 兼容聊天接口，支持 SSE 流式响应 |
| POST | `/api/v1/rewrite` | 单篇文章改写，支持体裁、格式、强度、附加要求和格式保护规则 |
| POST | `/api/v1/rewrite/batch` | 一次提交 1 至 50 篇文章，可逐篇指定体裁和格式 |

聊天接口使用 `/v1/models` 返回的名称。改写渠道统一对外显示为 `rewrite`，单篇和批量改写也可以省略 `model`。真实部署名只需在本机配置渠道时填写。通用渠道继续使用各自的模型名，不接收文章改写请求。

所有启用的改写渠道按并发上限自动分配片段。改写接口沿用工作台的解析、流式调用、技术与格式校验。`genre` 支持 `auto`、`article`、`tutorial`、`novel`、`essay`。`format` 支持 `auto`、`text`、`markdown`、`html`。保护规则使用工作台 `formatRules` 的键名，例如 `h1`、`code`、`links`、`tables`、`inline` 和 `bold`。

客户端升级时请使用统一的参数名。逐段改写默认开启，`settings.segmented` 控制模式，`settings.segmentStrength` 设置 1 到 10 档强度，`settings.segmentFixedPrompt` 和 `settings.segmentSafeFallback` 分别控制附加提示和按改动幅度保留原文。通用五档模式使用 `settings.segmented: false` 和 `settings.intensity`。

在「渠道管理 → 改写渠道」可查看正在处理的文章数、其中 API 文章数、各渠道并发占用和排队片段。每次批量提交只计算当前处理的文章。聊天占用并发，但不计入文章数。

单篇改写默认在内存处理，不写入文档历史。请求设置 `saveToHistory: true` 后会保存，并在响应中返回 `document_id` 和 `version_id`。批量请求按数组顺序执行，单项错误保存在该项结果中，其他文章会继续处理。

## 调用示例

以下示例在本机默认配置下使用 Bash 和 curl。需先配置可用的改写渠道。跨设备调用请把 `BASE` 换成工作台的局域网地址。需要密钥时，在每个请求中加入 `-H "Authorization: Bearer $API_KEY"`。

```bash
BASE=http://127.0.0.1:5678
curl "$BASE/v1/models"

curl -N "$BASE/v1/chat/completions" -H 'Content-Type: application/json' \
  -d '{"model":"rewrite","messages":[{"role":"user","content":"把这句话换个说法。"}],"stream":true}'

curl "$BASE/api/v1/rewrite" -H 'Content-Type: application/json' \
  -d '{"format":"markdown","genre":"tutorial","text":"## 导入文件\n\n点击导入按钮，选择电脑上保存的文档。","settings":{"segmentStrength":5,"rules":{"h2":true}}}'

curl "$BASE/api/v1/rewrite/batch" -H 'Content-Type: application/json' \
  -d '{"items":[{"id":"one","genre":"article","text":"读书会结束以后，我把大家推荐的书名记了下来。"},{"id":"two","genre":"novel","text":"他把书翻到昨天折角的那一页。"}]}'
```

单篇响应中的 `text` 是净稿。批量响应的 `results` 按输入顺序排列，请逐项检查 `ok`，再读取 `result.text` 或错误信息。

## OpenAI 兼容范围

聊天接口接受文本 `messages`、`model`、`stream`、`temperature`、`top_p`、`max_tokens`、`presence_penalty`、`frequency_penalty`、`stop` 和 `seed`。它支持一次补全和 SSE 流式输出，不实现函数调用、图像输入、多选项 `n` 或 token 用量估算。若要选择文章体裁、Markdown 保护或批量改写，请使用 `/api/v1/rewrite` 接口。

## 登录模式下调用 API

启用[登录鉴权](deployment.md#登录与内网穿透)后，所有设备调用 `/v1/*` 和 `/api/v1/*` 都必须携带 Bearer 密钥。本机和可信局域网设备也一样。登录密码和网页 Cookie 不能代替 API Key，API Key 也不能用于管理渠道、账号或文档。

「设置 → 局域网访问」单独控制工作台和 API 是否接受私网连接。关闭后，局域网请求会被拒绝，或无法连接已关闭的网卡。重新打开后原密钥继续有效。通过回环连接的本机程序仍需 API Key。

- 首次开启时请保存自动生成的 API Key。工作台只保存校验值。丢失时在「设置 → 登录与安全」输入当前密码重置，旧密钥立即失效。
- 如果部署环境配置了 `XIAOYU_API_KEY`，则仅使用这把密钥。登录模式下密钥不足 32 个 UTF-8 字节会停用程序接口。移除环境密钥后如未生成过账号密钥，请在设置中生成。
- `/openapi.json` 可通过已登录的浏览器或 Bearer 密钥获取。登录模式下文档中的服务地址使用站点相对路径，客户端请使用实际 HTTPS 入口。

```sh
BASE=https://desk.example.com
curl "$BASE/v1/models" -H "Authorization: Bearer $API_KEY"
curl "$BASE/api/v1/rewrite" -H "Authorization: Bearer $API_KEY" \
  -H 'Content-Type: application/json' -d '{"text":"这是要改写的文章。"}'
```

## 允许局域网调用 API

### 可信局域网的接口认证

以下规则仅适用于未开启登录鉴权的服务。在无桌面 Ubuntu 或 Linux Docker 主机网络下，可用 `HOST=0.0.0.0` 和 `XIAOYU_TRUST_LAN=true` 启用[免密完全管理](deployment.md#可信局域网免密完全管理)。只有 `true` 和 `1` 有效，忽略首尾空白及大小写。默认关闭。

| 配置 | 网页管理 | 回环及私有 IPv4 的程序接口 |
| --- | --- | --- |
| 开关关闭 | 保持本机管理与普通访问码模式 | 本机默认免密，其他设备需独立密钥 |
| 开关开启，未配置 `XIAOYU_API_KEY` | 免登录、完全管理 | 直接调用，无需 Bearer 请求头 |
| 开关开启，配置了 `XIAOYU_API_KEY` | 仍然免登录、完全管理 | 必须提供正确的 Bearer 密钥，包括本机 |

规则适用于 `/v1/models`、`/v1/chat/completions` 和单篇、批量改写。按客户端地址和部署配置，`/openapi.json` 中各操作的 `security` 会反映实际认证要求。浏览器免密调用请使用同源页面，命令行可以直接请求。

```sh
curl http://192.168.1.20:5678/v1/models
curl http://192.168.1.20:5678/api/v1/rewrite \
  -H 'Content-Type: application/json' \
  -d '{"text":"请在左侧输入文章，再查看右侧的修改内容。"}'
```

**仅在完全可信的内网启用，切勿暴露到公网。** 公网来源即使持有密钥也不能调用接口。工作台按真实连接 IP 判断，忽略转发头。避免使用会把公网请求转成私网来源的代理、网关或端口映射。

### 普通访问码模式

默认服务仅监听 `127.0.0.1:5678`。在工作台本机进入「设置 → 局域网访问」，选择网卡并打开开关。网页和 API 会一起使用选中的局域网地址和 5678 端口，无需再次启动服务。

1. 在「API 调用」中复制 Base URL 和 API Key。OpenAI 客户端使用以 `/v1` 结尾的 Base URL。若升级前已经启用网页访问，请点「生成 API Key」，无需更换网页访问码。
2. 调用单篇或批量改写时，直接点右侧对应接口复制完整地址，路径以 `/api/v1/` 开头。四个接口均使用请求头 `Authorization: Bearer <API Key>`。
3. 生成的密钥需要在离开设置页前保存。重置 API Key 只影响程序调用，重置网页访问码只影响网页登录。关闭局域网开关时，设置页自动生成的两种凭证都失效。工作台只存校验值，重启后已保存的密钥仍可用。

用浏览器访问参见[局域网打开网页](deployment.md#局域网打开网页)。API Key 不授予文档历史读取、渠道管理或网络设置权限。客户端共用工作台模型额度。HTTP 连接未加密，请仅在可信网络使用。

### 使用环境变量部署

已经设置 `XIAOYU_API_KEY` 的服务继续使用该密钥，本机调用也要提供。密钥不足 32 个 UTF-8 字节时禁止远程调用。环境变量显式开放的 API 监听独立于网页开关，修改部署配置后需重启服务。

Windows PowerShell 可在启动前配置局域网监听和预设密钥。

```powershell
$env:HOST = '0.0.0.0'
$env:XIAOYU_API_KEY = '替换成足够长的随机密钥'
npm start
```

Docker Compose 默认只将 5678 绑定到本机。要启用局域网程序调用，可以在项目 `.env` 中指定端口绑定和独立密钥。

```dotenv
XIAOYU_BIND_ADDRESS=0.0.0.0
XIAOYU_API_KEY=替换成足够长的随机密钥
```

在普通访问码模式下，使用 `XIAOYU_LAN_CODE` 开启网页访问且没有设置 `XIAOYU_API_KEY` 时，服务器会在数据目录中生成独立密钥文件 `data/lan-api.key`。容器内默认路径为 `/workspace/state/data/lan-api.key`。请保护该文件，勿提交到代码库。

可从工作台侧栏的「API 文档」使用在线调试。将 API Key 粘贴到认证框后，页面会把它放进请求头，不会保存到工作台设置。
