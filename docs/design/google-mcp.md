# Google 数据分两条路：你点的走原来的接口，AI 看的走 Google 的 MCP

> 状态：v0.4，**2027-01-01 已批准**，第 7 节四条都按建议定；当天晚上对照附加条款第 2(d) 条重做了断开以后的清理（第 9 节），OpenRouter 收紧到只走不留存的接口（第 3 节）。同一天 G0–G5 的代码写完，做的时候和 v0.1 不一样的地方已经改进正文，列在第 8 节。没真的试过的，也列在那里。
> 起因：Google 的 [Workspace AI 工具附加条款](https://workspace.google.com/terms/ai-tools/) 2027-02-01 生效，带 AI 的工具必须经 Google 的 MCP 取 Workspace 的数据。Google 的审核还要求说清楚数据交给哪些 AI 服务、会不会拿去训练。
> 依据：`modules/calendar`、`modules/mail`、`modules/todo/src/bridges.ts`、`packages/server/src/{google,google-service,recall,speak-cloud}.ts`、`packages/engine-pi/src/accounts.ts`；Google 的文档和各家的数据条款（2027-01-01 读，链接在文末）。
> 标记：**【事实】** 读代码或读文档核实过；**【实测】** 2027-01-01 用测试账号真的调过；**【未实测】** 文档这么写，没有真的调过。其余是提案。

## 0. 结论

1. **两条路，两个客户端。** 日历页和邮件页上你自己看、自己改，走原来的接口，不变。AI 看和改，走 Google 的 MCP，用另一个专给 AI 的客户端。
2. **AI 不再读本机存的 Google 日程和邮件**，要用的时候现查。查不到就直说，不退回去读本机那份。
3. **用 Zirma 自带的客户端时，Google 数据只交给名单里的 AI 服务。** 模型照样随便选，选了名单外的，只是看不到 Google 的日程。
4. 页面的同步不改，还是 5 分钟一次。

## 1. 为什么只能这样【事实】

- 条款第 1 条：由 AI 驱动的工具，或者成批取数据给 AI 查的工具，必须用 Google 的 MCP，不许绕开。例外只给同一家公司内部的项目，你自己建的客户端不算。
- Google 的客户端说明：一个应用既有人点的功能又有 AI 的功能，**必须**建两个客户端，一个标准的，一个勾上「AI 代理」的。所以页面可以继续走原来的接口。
- 没勾过「AI 代理」的老客户端，2026-11-12 之后不能再调 MCP，要新建一个。
- MCP 每个项目每天 5,000 次，用自带客户端的人共用。把 5 分钟一次的页面同步也搬过去，按每人 4 个日历算，3 个人就用完。

还不清楚的一点：额度文档写「必须用 MCP」，日历的更新说明又写直接调接口的 AI「只按标准额度」。2 月 1 日以后会不会直接断，没有答案，本文按「必须」做。

## 2. AI 走 MCP

工具的名字和用法不变，模型不用重新学，换的是背后的取法：

| Zirma 的工具 | 现在 | 改成 Google MCP 的 |
|---|---|---|
| `calendar_list` | 读本机那份 | `list_calendars` + 每个显示着的日历一次 `list_events` |
| `calendar_add`、`calendar_move`、`calendar_respond` | 你点头后调原来的接口 | `create_event`、`update_event`、`respond_to_event` |
| `mail_send` | 同上 | `send_message` |
| `mail_list`、`mail_read` | 读本机那份 | `search_threads`（一次算 10 次额度）、`get_message`。只有自建客户端有 |

- **权限不用加。** 现在申请的四个权限就够这些工具用（日历的查、加、改【实测】，其余【事实】）。Zirma 自己的日历不归 Google 管，AI 照旧直接读写。
- **先提议、你点头，这一步不变。** 发邮件和动别人也在的日程，Google 还会自己再问一次：这一步先停下，Google 的原话放进「今天」上等你处理的一张卡片，每个选项一个按钮，由你点，Zirma 不代答。你答过之后再送一次，只有原话一字不差才带上你的答案，变了就重新问你。它给「以后都允许」时，选过就不再问【未实测】。只有你自己的日程，加和改它都不问【实测】。
- **你在底下那一行打的日程，也算 AI 写的。** 那句话是模型读懂的，所以走 MCP。时间说清楚、不冲突的照旧直接写上，带撤销；撤销是你点的，走原来的接口。
- **加日程不会加成两个。** 原来的接口能带我们自己的编号，重发没事；`create_event` 没有编号，同一条加两次就是两条【实测】。回包丢了就先查那个时段有没有同名的，没有才再加，查不清就告诉你。
- **改日程前先看一眼变了没有。** `update_event` 不能附「没变才改」的条件，所以改之前用 `get_event` 现查一次，看时间和提议时是不是同一个，不一样就不改，告诉你日程已经变了。不比 `updated`：别人答复一下邀请它也会变，那不该挡住你。
- **旁路一起堵上：**
  - 提议时查冲突，也改成现查。
  - 从 Google 日程变来的待办，`todo_list` 不再给模型，只说有几条、去查日历。待办页上照常显示。
  - 查到的内容只放在这一轮对话里，不写回本机那份。
  - 你在某个日程或某封信上开口时，提示词里只带它的编号，不带标题和发件人；模型要看就用 `calendar_list` 的 `event`、`mail_read` 现查这一条。Zirma 自己日历里的照旧带标题。

### 2.1 实测下来的【实测】

用测试账号、自带项目现有的客户端和 `pi-mcp`，直接调 `calendarmcp.googleapis.com/mcp/v1`：

- **能用。** 查日历列表和查日程各不到 0.2 秒。加日程、改时间都成功。
- **必须用新版协议（`2026-07-28`）。** `pi-mcp` 默认先谈成旧版（`2025-11-25`），那样 Google 认为我们答不了追问，带客人的日程和删除直接报错（-32021）。所以连 Google 时要写死新版。
- **追问长这样：** 一段写好的说明（标题、时间、有没有冲突、客人），加几个选项。带客人的有「这次允许、对这个人总是允许、这个工具总是允许、不允许」；删除只有「这次允许、不允许」。选「不允许」后什么也没发生。选「允许」那条路还没试。
- **`list_calendars` 只给编号、名字和时区**，不说哪些在 Google 里显示着。所以查哪几个，按页面上显示着的那几个来。

还没试的：Gmail 的 MCP、个人模式、每天 5,000 次怎么计、Google Workspace（公司）账号。

## 3. 哪些 AI 服务能看 Google 数据

只在用 Zirma 自带的客户端时限制。名单写在代码里，每条带上条款的链接和核对日期：

| 服务和套餐 | 接口【事实】 | 条件 | 依据 |
|---|---|---|---|
| Anthropic API，按量付费，各档都算 | `api.anthropic.com/v1/messages` | 用 API key | 默认不拿 API 内容训练，最多留 30 天 |
| OpenAI API，按量付费，各档都算 | `api.openai.com/v1/responses`，`store: false` | 用 API key | 默认不拿 API 内容训练，查滥用的日志最多留 30 天 |
| xAI API，按量付费 | `api.x.ai/v1/responses`，`store: false` | 用 API key | 没有明确同意就不训练，留 30 天 |
| ChatGPT 里带 Codex 的套餐（Free、Go、Plus、Pro、Business、Enterprise、Edu），用 OpenAI Codex 登录 | `chatgpt.com/backend-api/codex/responses`，`store: false` | 你说过训练已经关掉 | 关掉「Improve the model for everyone」以后不训练，[OpenAI 写明](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan) Codex 的使用也归它管 |
| OpenRouter，按量付费 | `openrouter.ai/api/v1/chat/completions`，Claude 的模型走 `/api/v1/messages` | 用 API key；模型在它公开的[不留存名单](https://openrouter.ai/api/v1/endpoints/zdr)里；每次请求都带 `data_collection: "deny"` 和 `zdr: true` | 只转给不留存、不训练的下游 |

- **OpenRouter 的下游是谁。** 就是那份公开名单里的：每个模型由哪几家跑、用哪个接口，都写在里面。2027-01-01 那天，我们列出的对话模型有 221 个在里面，由 61 家跑。Zirma 每小时取一次名单，取名单不带任何用户信息。
  - 不在名单里的模型（免费的、`latest` 这类别名、OpenRouter 上最新的几个 Claude）照样能用，请求也不加限制，只是看不到 Google 的日程。名单取不到时，都按不在名单里算。
  - 名单里有的标着「safety retention」（OpenAI、Google、Azure 的一部分）：可能留下被判成滥用的内容，不拿去训练。
  - 对话太长时，引擎会另发一次请求把前面的压成摘要。这一次原来没带限制，现在和别的一样带上。
- **用户自己账号里的共享开关管不到。** 这几家的账号里有「共享数据」一类的选项，默认关。用户自己打开了，Zirma 看不到，隐私页提醒别开。
- **ChatGPT 订阅怎么算关掉了：** 2027-01-01 加的，原因是「用户得可以用订阅才行」。Google 禁止的是拿数据去训练，没有禁止订阅。
  - Zirma 看不到那个开关，所以在「让 Zirma 看和改」下面问一次：给一个去 ChatGPT 设置的链接，你关好了点「我关掉了」。没点之前，用它的 AI 看不到 Google 的日程，其他照常。随时能撤回。
  - 重新登录 ChatGPT 就要再问一次，因为可能换了账号。
  - 两处没有把握：Google 没写用户自己关掉算不算数，回信里照实写，不认就把它从名单里拿掉；OpenAI 没写第三方应用用 Codex 登录时算不算，我们当作算。
- **不在名单里的订阅：**「Sign in with ChatGPT」那种登录，OpenAI 没说训练开关管不管它。Claude 订阅，[Anthropic 不许第三方应用用它登录](https://code.claude.com/docs/en/legal-and-compliance)。GitHub Copilot 也有关训练的开关，以后再加。SuperGrok 的条款没读到。
- **不在名单里的其他：**Gemini 免费档会训练，光看 key 分不出免费还是付费。DeepSeek 的隐私政策写明会训练。其他的还没核对过。
- **认地址，不认名字。** 用户可以在 Pi 的 `models.json` 里把一家的地址改掉，所以核对的是请求真正发去的地址。
- **看过 Google 数据的对话带一个记号。** 带记号的对话：
  - 不能换成名单外的模型，界面说「这个对话看过 Google 日程，换模型请新开一个」。
  - 名单外的模型翻旧对话（`chat_search`、`chat_read`）时，翻不到它。
  - 朗读用这台 Mac 上的声音，不用云端的（ElevenLabs、Inworld、Boson AI 的条款没核对）。
- **名单外的模型能做什么：** 加日程还可以（它只是把你说的话写进去，Google 那边的什么也没告诉它），查、挪、回复不行。（改内容和删，AI 本来就只能动 Zirma 自己日历里的。）
- **自动任务也一样。** 早报用了名单外的模型，就写明没看 Google 日历，其余照常。
- **管不到的：** 模型可能把日程里的词拿去联网搜索，或者交给你接的别的连接器。这次不限制，在隐私页写明。

## 4. 额度够不够

页面不占 MCP 的额度。AI 问一次日历，按 4 个日历算是 5 次。一个人一天问 5 回，加一次早报，约 30 次，**5,000 次够 160 人左右**。用完时 AI 直说「今天的 Google 额度用完了」，页面照常。

自带客户端每天用的人接近 150 时，要换成付费档（从第一次请求开始收费，价格还没查）。自建客户端各有各的 5,000 次，不受影响。

## 5. 你会看到什么

- 连接 Google 还是一个按钮，授权的是页面用的那几项。
- 账号下面多一个开关 **「让 Zirma 看和改」**，默认关。打开时再授权一次，这就是 AI 用的那个客户端。关掉它，页面不受影响。
- 连接时想开的一次选好，这个开关也在里面，默认不选。一起选了，第一次同意完浏览器自己接着去第二次，不用回来找开关。两次不能并成一次：两个客户端各要各的同意。已经连上的账号，还有两项以上没开时，可以「一起打开」。
- 自建客户端的人要多建一个给 AI 的。Google 有个「个人模式」，一页建好，不用审核【未实测】，设置里的步骤跟着改。

## 6. 分步

| 步 | 做什么 |
|---|---|
| G0 | 先实测：空白环境、测试账号，真的查一次、加一次、看 Google 怎么再问一次。和本文不一样的先改本文 |
| G1 | 两个客户端；自带的只能看日历、改日历、发信；`calendar_list` 现查；待办那条旁路 |
| G2 | 服务商名单、对话的记号、朗读 |
| G3 | 加、挪、回复日程和发信走 MCP |
| G4 | 自建客户端的读邮件走 MCP |
| G5 | 隐私页、官网的入门页，再录视频、回 Google 的信 |

自带的客户端等 G1、G2、G3、G5 都做完才放进安装包：打包时用 `ZIRMA_GOOGLE_CLIENTS=<文件夹>` 指给 `scripts/package-mac.ts`，文件本身不进仓库，不指就没有，和自己编译的人一样。数据库有两次迁移：`core:46` 存 Google 的提问和你的答案，`core:47` 是对话的记号（`core_account_reads`）。没有新依赖：MCP 客户端用已经装着的 `@earendil-works/pi-mcp`，它能接住 Google 的追问，缺的是把追问显示出来。

## 7. 定下的（2027-01-01，都按建议）

1. **名单先只放这四家**，订阅都不算。（当天看过成品后改了：ChatGPT 订阅放进来，见第 3 节。）代价是只有 ChatGPT 或 Claude 订阅的人，用自带客户端时 AI 看不到 Google 日历。建议：就这样，核对过一家再加一家。
2. **自建客户端不限制服务商**，只在开关下面写一句「你选的 AI 服务可能会拿它训练」。那是用户自己的项目和数据。建议：不限制。
3. **断开 Google 时，看过它的对话怎么办。** 条款不许断开后还留着数据。当时定的是：自动删掉查到的原文，再问要不要把这几个对话一起删。对照条款原文以后改了，见第 9 节。
4. **2 月 1 日前没换完的 AI 工具先关掉**，换好再开，页面不受影响。建议：关。

## 8. 做完以后（2027-01-01）

**断开时怎么清：** 见第 9 节。

**管不到的，隐私页写了：** 模型可能把日程里的词拿去联网搜索，或者交给别的连接器。

**真的连 Google 试过的【实测】：** 新代码用测试账号查了一周日程（一共调 3 次，不到 1 秒），把一条日程挪开又挪回来，收到了带客人时 Google 的提问。没选「允许」。发给 OpenRouter 的请求带着第 3 节说的两个参数，用真的引擎进程和假服务器看过，没有连真的 OpenRouter。

当天晚上用送审的两个客户端和 ChatGPT 订阅又试了一遍：两次授权拿到两份分开的权限，AI 那份只用在 MCP 上；没说训练关掉之前，AI 看不到 Google 的日程，说了以后读得到；在对话里加的日程点了同意才写进去，在「今天」打的那句直接写进去，撤销以后 Google 里也没了；AI 从测试账号给它自己发了一封信，Google 没有再问。

今天是星期五时说「on Friday」，规则读成今天，模型读成下周五，所以会出小条，不会直接写。这是原来就有的核对，没有改。

**还没真的试过的：** 选「允许」以后；AI 读信；个人模式；真的 OpenRouter；每天 5,000 次怎么算。

**你自己每天用的那份要注意：** 你用的是自建客户端。装上这个版本以后，AI 看不到 Google 的日程和邮件，直到你在同一个项目里再建一个给 AI 的客户端，并打开「让 Zirma 看和改」。页面不受影响。

## 9. 断开以后不留 Google 的数据

条款第 2(d) 条：断开以后，不许再留着经这个工具拿到的任何用户数据，也不许留着从它们得出的东西。没有例外。原来的做法留着 AI 的回答、从日程变来的待办和笔记，不符合，所以重做。

**三种情况都清：** 你断开账号；你关掉「让 Zirma 看和改」；Google 那边停了授权（你在 Google 的页面上收回，或者改了密码，Google 报的是同一个错）。只关 AI 时，页面用的那份不动。自建客户端分不清停了授权和登录过期，等你断开时才清。

**自动删的，不问：**

- 本机存的日程和邮件，从 Google 日程变来的待办，关于它们的提醒。你改过名字的、从邮件里留下来的待办是你的，留着，只去掉「从哪来」。
- 对话里从看过账号那一轮起，Zirma 说的每一句，连同查到的原文、想的过程、引擎存的那份、长对话的摘要、它起的标题。回答的位置留一行「这条回答已删除」。你自己说的话都在。
- 通过这个账号改过什么、发过什么的记录，和还没处理的提议。

**列出来让你选的：** AI 看过账号以后写的东西，包括待办、笔记、记住的事、链接、Zirma 自己日历里的日程。默认全勾，断开时一起删；想自己留着就去掉勾。留下来的是你决定要的，算你自己的内容。你后来也写过的页，只拿掉 AI 写的那几处，拿不干净就留着，并告诉你是哪几页。

**还留着的：** 你自己说过的话，你对这个账号的设置，连过它的记录。

**Google 先停的授权，那时你不在场，** 所以前一组马上删，后一组等你来选：账号下面写着一句，按「断开」时列出来。这一段时间里后一组还在，给 Google 的信和隐私页都照实写了。

**顺序：** 先清，再撤销授权。正在跑的那一轮先叫停，等它结束再清一遍。中途关掉了，下次启动接着清完：`core_account_reads` 里的记录最后才删。

**目标里的自动任务**（早报之类）如果看过 Google 账号，结果不再写进目标的主线和整理，只说去哪个对话看。那里会核对用的是哪家 AI。

没有用真的账号断开过，只有自动测试。

## 依据的链接

- Google：[附加条款](https://workspace.google.com/terms/ai-tools/)、[两个客户端](https://support.google.com/cloud/answer/15549257)、[额度和日期](https://developers.google.com/workspace/guides/quota-usage-tiers)、[日历更新说明](https://developers.google.com/workspace/calendar/release-notes)、[日历 MCP](https://developers.google.com/workspace/calendar/api/v3/reference/mcp)、[Gmail MCP](https://developers.google.com/workspace/gmail/api/reference/mcp)、[Google 的再次确认](https://developers.google.com/workspace/guides/mcp-elicitation)、[用户数据政策](https://developers.google.com/workspace/workspace-api-user-data-developer-policy)
- AI 服务：[Anthropic API](https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training)、[Claude 订阅](https://privacy.claude.com/en/articles/10023580-is-my-data-used-for-model-training)、[OpenAI](https://openai.com/policies/how-your-data-is-used-to-improve-model-performance/)、[xAI API](https://docs.x.ai/docs/resources/faq-api/security)、[OpenRouter 怎么转](https://openrouter.ai/docs/guides/routing/provider-selection)、[OpenRouter 的不留存](https://openrouter.ai/docs/guides/features/zdr)、[Gemini API](https://ai.google.dev/gemini-api/terms)、[DeepSeek](https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html)
