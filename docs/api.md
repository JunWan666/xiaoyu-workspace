# 小鱼写作台外部 API

打开 [API 文档](http://127.0.0.1:5678/api-docs)，在左侧目录按名称、路径或 HTTP 方法搜索。窄屏下点击标题旁的目录按钮。选择接口后会打开独立标签，可以在顶部切换多个接口。

- 在「文档」中展开嵌套参数，查看必填项、响应状态、示例和调用代码。点击「复制文档」可复制当前接口的 Markdown 说明。
- 在「调试」中填写请求参数，点击「发送」或在 JSON 编辑框内按 Ctrl + Enter。可查看请求头、实际响应、响应头和对应的代码示例。需要鉴权时在顶部填写 API Key。
- 切换已打开的接口会保留各自的调试输入和响应。关闭标签、刷新或离开文档页会清除相应的调试数据。API Key 由当前文档页共享，不写入浏览器存储。已提交的异步任务仍在服务器执行。

OpenAPI 3.1 JSON 位于 `/openapi.json`，可导入支持 OpenAPI 的客户端。

例如搜索「批量」可对比 [提交异步任务](http://127.0.0.1:5678/api-docs/tasks) 和 [同步批量改写](http://127.0.0.1:5678/api-docs/batch)。前者立即返回 ID，后者等待整批完成。每个接口都有独立的文档链接，可以直接收藏。链接不会包含密钥、文章或任务 ID。

## 接口

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/v1/models` | 列出当前配置且可调用的模型渠道 |
| POST | `/v1/chat/completions` | OpenAI Chat Completions 兼容聊天接口，支持 SSE 流式响应 |
| POST | `/api/v1/rewrite` | 单篇文章改写，支持体裁、格式、强度、附加要求和格式保护规则 |
| POST | `/api/v1/rewrite/batch` | 同步改写 1 至 50 篇，整批结束后返回 |
| POST | `/api/v1/rewrite/tasks` | 异步改写 1 至 100 篇，入队后返回 HTTP 202、批次 ID 和每篇的任务 ID |
| GET | `/api/v1/rewrite/tasks` | 查询当前凭证下最近提交的 50 个任务 |
| GET | `/api/v1/rewrite/tasks/{task_id}` | 查询进度、每篇状态、尝试次数和错误 |
| GET | `/api/v1/rewrite/tasks/{task_id}/events` | 订阅 SSE 实时进度，每条事件是完整状态快照 |
| GET | `/api/v1/rewrite/tasks/items/{item_task_id}` | 凭文章任务 ID 获取单篇进度、错误或已完成正文 |
| GET | `/api/v1/rewrite/tasks/{task_id}/results` | 取回已结束的文章，支持 `?id=article-1` 查询一篇 |
| POST | `/api/v1/rewrite/tasks/{task_id}/cancel` | 中止未完成项，保留已完成的结果 |
| POST | `/api/v1/rewrite/tasks/{task_id}/retry` | 重试已结束任务中的失败项，沿用原任务 ID |

聊天接口使用 `/v1/models` 返回的名称。改写渠道统一对外显示为 `rewrite`，单篇和批量改写也可以省略 `model`。真实部署名只需在本机配置渠道时填写。通用渠道继续使用各自的模型名，不接收文章改写请求。

所有启用的改写渠道按并发上限自动分配片段。改写接口沿用工作台的解析、流式调用、技术与格式校验。`genre` 支持 `auto`、`article`、`tutorial`、`novel`、`essay`。`format` 支持 `auto`、`text`、`markdown`、`html`。保护规则使用工作台 `formatRules` 的键名，例如 `h1`、`code`、`links`、`tables`、`inline` 和 `bold`。

客户端升级时请使用统一的参数名。逐段改写默认开启，`settings.segmented` 控制模式，`settings.segmentStrength` 设置 1 到 10 档强度，`settings.segmentFixedPrompt` 和 `settings.segmentSafeFallback` 分别控制附加提示和按改动幅度保留原文。通用五档模式使用 `settings.segmented: false` 和 `settings.intensity`。

在「渠道管理 → 改写渠道」可查看渠道合计及各节点的 tok/s、API 批次数、待开始的文章数、正在处理的文章数、并发占用和排队片段。每次批量提交只把当前处理的文章计入「处理中」。聊天占用并发，但不计入文章数。

单篇改写默认在内存处理，不写入文档历史。请求设置 `saveToHistory: true` 后会保存，并在响应中返回 `document_id` 和 `version_id`。批量请求按数组顺序执行，单项错误保存在该项结果中，其他文章会继续处理。

## 异步任务

管理员可以在 [任务管理](http://127.0.0.1:5678/tasks) 统一查看网页与 API 异步任务，使用工作台管理权限即可。外部程序继续通过下面的接口查询自己凭证下的批次。同步单篇、同步批量和聊天请求不生成异步任务记录。

一次处理 100 篇时，推荐使用 `/api/v1/rewrite/tasks`。它接收与同步批量接口相同的 `items` 和默认设置。整个 JSON 最大 20 MiB，每篇正文不超过 2,000,000 个 UTF-16 码元。允许只传一篇。每篇可设置独立的体裁、格式、规则和 `saveToHistory`，单篇设置优先。

### 提交并提前获取结果

下面示例使用 Bash、curl 和 jq。启用鉴权时请先设置环境变量 `API_KEY`。将 `BASE` 换成实际工作台地址。

```bash
BASE=http://127.0.0.1:5678
TASKS="$BASE/api/v1/rewrite/tasks"
AUTH=()
if [ -n "$API_KEY" ]; then AUTH=(-H "Authorization: Bearer $API_KEY"); fi

curl -fsS "${AUTH[@]}" "$TASKS" -H 'Content-Type: application/json' -d '{
  "request_id": "editorial-001",
  "settings": {"segmentStrength": 5},
  "saveToHistory": false,
  "items": [
    {"id": "a", "text": "读书会结束以后，我把大家推荐的书名记了下来。"},
    {"id": "b", "genre": "tutorial", "format": "markdown", "text": "## 导入文件\n\n点击导入按钮，选择要处理的文档。"}
  ]
}' > task.json

ID=$(jq -er '.task_id' task.json)
ITEM=$(jq -er '.items[0].item_task_id' task.json)
curl -fsS "${AUTH[@]}" "$TASKS/items/$ITEM"
curl -fsS "${AUTH[@]}" "$TASKS/$ID"
curl -fsS "${AUTH[@]}" "$TASKS/$ID/results"
curl -fsS "${AUTH[@]}" -G "$TASKS/$ID/results" --data-urlencode 'id=a'
```

收到 HTTP 202 即可断开。保存批次的 `task_id` 和 `items` 中每篇的 `item_task_id`。输入的 `id` 用来和业务记录对应，可以在不同批次重复。服务端生成的 `item_task_id` 可以单独查询，无需拼接批次 ID。批次查询只返回进度，不下载正文。以下是部分响应字段。

```json
{
  "task_id": "0bcfc578-aa10-415e-860a-b622ae27007d",
  "status": "running",
  "total": 2, "waiting": 0, "running": 1,
  "completed": 1, "failed": 0, "cancelled": 0,
  "items": [
    {"id":"a","index":0,"item_task_id":"0bcfc578-aa10-415e-860a-b622ae27007d.1","status":"completed","attempts":1},
    {"id":"b","index":1,"item_task_id":"0bcfc578-aa10-415e-860a-b622ae27007d.2","status":"running","attempts":1,
      "progress":{"processed":2,"total":5,"percent":40,"active":2,"waiting":1,"tokensPerSecond":36.4,"estimated":false}}
  ]
}
```

这时文章 `a` 的正文已经可用。调用 `GET /results?id=a`，从 `results[0].result.text` 读取净稿。按文章 ID 查询仍在运行的项目时，返回该篇状态，尚无正文。不传 `id` 时，`results` 只包含成功、失败或已取消的条目，按原输入顺序排列。拉取结果不会删除记录。客户端可按 `task_id` 和文章 `id` 去重。

### 订阅实时进度

沿用上面的变量，用一条连接订阅整批文章。无需为 100 篇文章分别建立 100 条连接。

```bash
curl -fsSN "${AUTH[@]}" "$TASKS/$ID/events"
```

- 连接后立即收到当前状态。处理中推送 `event: progress`，本轮结束推送 `event: done` 并关闭连接。已经结束的任务只返回 `done`。每条 `data` 都是与批次查询相同的 JSON 快照。约每 350 毫秒检查变化，无变化时约 12 秒发一次心跳注释。
- 遍历每条快照的 `items`，对首次出现 `status: "completed"` 的文章，调用 `GET /api/v1/rewrite/tasks/items/{item_task_id}` 读取 `result.text`。按 `item_task_id` 去重。失败时读取 `error.message`。结束事件也要处理，短任务可能在两次推送之间完成。
- 顶层 `waiting` 和 `running` 按文章计数。单篇的 `progress` 包含完成片段数、总片段数、百分比、实时速度和执行中、排队中的模型请求数。百分比按片段统计，保存成功后为 100。实时速度可能先于第一个片段完成出现。
- 断开订阅不会取消任务。重连相同地址可恢复最新状态，不回放旧事件。不方便使用 SSE 时，可每 2 秒查询一次批次状态。浏览器使用 Bearer Key 时请用支持自定义请求头的流式 `fetch`，不要将密钥写在 URL 中。

### 在外部程序查看网页任务

在「批量改写」中点击文件名下方的 ID，复制到 [查询单篇任务](http://127.0.0.1:5678/api-docs/tasks/item) 可查看该篇结果。要查看整个批次，复制批次 ID 到 [查询任务进度](http://127.0.0.1:5678/api-docs/tasks/status) 或 [订阅实时进度](http://127.0.0.1:5678/api-docs/tasks/events)。

网页使用已有登录会话提交，外部程序仍需按工作台的 API 鉴权规则访问。使用提交时对应的 API Key 和已知 ID 可以读取管理员网页任务，不能通过 API 列出、取消或重试这些网页任务。免密调用只在对应的本机或可信内网范围生效。旧版访问码访客的网页任务只对该浏览器会话可见。

### 进度、取消和重试

- `completed` 只计成功篇数。已结束篇数为 `completed + failed + cancelled`。当 `waiting` 和 `running` 都为 0 时本轮结束。任务状态有 `queued`、`running`、`completed`、`partial`（部分失败）、`failed` 和 `cancelled`。
- `curl -fsS "${AUTH[@]}" -X POST "$TASKS/$ID/cancel"` 会中止当前文章并取消未开始项。已完成文章和历史记录保留。
- `curl -fsS "${AUTH[@]}" -X POST "$TASKS/$ID/retry"` 只重新排队失败项。成功项和取消项不会重复处理。任务仍在执行或没有失败项时返回 409。原文有误时应修正后用新任务重新提交。
- 可选的 `request_id` 用来防止网络重试导致重复提交。在保留期内，用相同凭证、相同 `request_id` 原样重发请求会得到同一任务，内容不同会返回 409。每篇的 `id` 在本任务内必须唯一，不填则从字符串 `"1"` 开始编号。`index` 从 0 开始。两种自定义标识都最多 128 个字符。
- 任务状态、原文和结果在服务端保存至任务结束后 7 天。即使关闭 `saveToHistory`，管理员也能在保留期内对照原文。管理员可以提前清理已结束的任务及其去重记录。需要更长时间保存时请及时取回，或使用 `saveToHistory: true`。写入历史的版本不会随任务过期删除。部署限制和备份请查看[部署指南](deployment.md#异步任务存储)。
- 所有任务接口沿用调用鉴权。使用同一 API Key 的程序可以互相查看和取消任务。换 Key 后无法再用新 Key 查询旧任务，请先导出结果。免密模式下本机和可信局域网分别共享各自范围内的任务，请勿将免密入口暴露到公网。

## 批量调度与输出速度

- 同步批量接口每次 1 至 50 篇，需要保持连接。异步任务每次 1 至 100 篇，提交成功后不需要保持连接。二者的 JSON 请求体上限均为 20 MiB，单篇正文最多 2,000,000 个 UTF-16 码元。
- 同一批逐篇执行。网页和 API 共用异步队列，最多同时执行两个异步批次，更多批次在文章之间轮流获得执行机会。默认逐段模式下，一篇文章拆成多个片段，每个模型请求占用一路，空出一路就继续派发，按原文顺序拼回。不同批次、单篇和网页请求共享同一工作台进程内的渠道上限。例如某渠道有 64 路，当前文章有 100 个需要调用模型的片段，空闲时最多同时运行 64 个。
- 所有可用渠道满载时，按模型请求排队。队列最多容纳 512 个等待请求，单次排队最多 5 分钟。队满或等待超时，单篇接口返回 HTTP 429，批量接口在对应项返回 `ok: false` 和 `error.code: "rate_limit_exceeded"`。已有成功项无需重发。连接测试、其他进程和直连推理服务的调用不在此限制内。
- 单篇结果和批量的 `results[i].result` 在有模型输出时带有 `speed`。`output_tokens` 为该篇累计输出量，`tokens_per_second` 为包含等待和补改的平均速度，`estimated` 表示是否使用了本地估算。详见[速度与排队](deployment.md#速度与排队)。

### 兼容旧版同步调用

使用 `/api/v1/rewrite/batch` 时，一次把 100 篇放进 `items` 会整批被拒绝。请求体在大小限制内时，超过 50 篇会返回 HTTP 400。可以拆成两批，每批 50 篇。

同步批量接口没有任务 ID 或逐篇进度查询。每批独立返回一次 JSON，完成 49 篇时仍需等最后一篇处理结束。HTTP 200 只表示本次批量请求已处理，逐篇结果见 `results`。请给每篇设置全局唯一的 `id`，否则默认编号会在下一批从 1 重新开始。`index` 从 0 开始，只代表本批中的位置。`ok: true` 时读取 `result.text`，失败时读取 `error.message`。建议只重试失败项。

设置 `saveToHistory: true` 可以在每篇成功后将其写入文档历史，建议同时给每篇填写不同的 `title`。这不会提前返回 API 结果。客户端断开时，尚未完成的任务会中止。

需要每完成一篇就拿到正文时，可以用下面的 Python 示例调用单篇接口。准备一个 `articles.json` 文件，内容为带有唯一 `id` 和 `text` 的对象数组。安装 `requests`，按需设置环境变量 `BASE` 和 `API_KEY`。脚本同时处理最多 3 篇，每完成一篇就向 `results.jsonl` 追加一行。重复执行前请先排除已完成的输入。

```python
import json
import os
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import requests

url = os.getenv("BASE", "http://127.0.0.1:5678").rstrip("/") + "/api/v1/rewrite"
key = os.getenv("API_KEY")
headers = {"Authorization": f"Bearer {key}"} if key else {}
items = json.loads(Path("articles.json").read_text(encoding="utf-8"))

def rewrite(item):
    response = requests.post(url, json=item, headers=headers, timeout=(10, 1800))
    response.raise_for_status()
    return response.json()

with ThreadPoolExecutor(max_workers=3) as pool, open("results.jsonl", "a", encoding="utf-8") as out:
    jobs = {pool.submit(rewrite, item): item["id"] for item in items}
    for done in as_completed(jobs):
        row = {"id": jobs[done]}
        try:
            row.update(ok=True, result=done.result())
        except (requests.RequestException, ValueError) as exc:
            row.update(ok=False, error=str(exc))
        print(json.dumps(row, ensure_ascii=False), file=out, flush=True)
        print(row["id"], "成功" if row["ok"] else "失败", flush=True)
```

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

- 在「API 文档」或「设置 → 登录与安全」点击「复制 API Key」，输入当前管理员登录密码，再点「验证并复制」。每次都需要验证，密码错误不会返回密钥。自动复制受限时，可在验证后的 30 秒内手动复制。请使用本机或可信的 HTTPS 入口。
- 新生成的工作台 API Key 会加密保存。已有旧密钥的用户首次复制还需填写原 API Key。校验通过后保存加密副本，原有程序可继续调用。旧版只保存校验值，无法直接恢复丢失的原密钥。若已丢失，请在「登录与安全」中重置，并更新调用程序。
- 复制只适用于工作台生成的登录模式密钥。部署环境的 `XIAOYU_API_KEY` 请在服务器管理。此操作不会读取渠道供应商的密钥。调试时把密钥粘贴到 API Key 输入框，复制的代码示例只会包含占位符。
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
2. 调用单篇或批量改写时，可以点击「API 文档」中对应接口右侧的复制按钮获取完整地址，路径以 `/api/v1/` 开头。通过局域网调用时使用请求头 `Authorization: Bearer <API Key>`。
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
