# 这台 Mac 上的日历：用 EventKit 读系统日历

> 状态：v0.1（2026-12-26），**草案，尚未批准**，没有代码。路线（EventKit、先只读）是你 2026-12-26 选的；其余等你看第 8 节。
> **排在 Zirma 自己的日历后面**，你 2026-12-26 定的：那个不用系统授权，也先给了不用 Google 的人一个日历。它 2026-12-27 做完了，设计在标签 `archive/2026-12-28` 里（[own-calendar.md](https://github.com/Zirma-dev/Zirma/blob/archive/2026-12-28/docs/design/own-calendar.md)）。这份动手前，对着现在的代码重看第 4.6、4.7 节。
> 依据：本仓库的 `modules/calendar`、`modules/todo`、`packages/server/src/cli.ts`、`google-service.ts`、`packages/module-kit`、`packages/desktop/src`、`scripts/package-mac.ts`、`install-mac.ts`、`packages/ui/src/pages/calendar/`、`packages/ui/src/views/settings/Accounts.tsx`；macOS SDK 里 EventKit 的头文件；Apple 的文档（2026-12-26 读，链接在文末）。
> 标记：**【事实】** 读代码、头文件或 Apple 文档核实过；**【建议】** 本草案的提案；**【没核实】** 凭已有了解写的，第一步要查；**【待定】** 见第 8 节。

## 0. 结论

1. **能做，而且大部分页面不用动。** 日历页、待办、提醒、早报读的都是同一份镜像。把系统日历的日程写进这份镜像，它们就都有了。
2. **读系统日历要一个 Swift 小程序。** Node 和 Electron 都没有读日历的接口。它只做一件事：问系统，打印 JSON。
3. **第一版只读。** 小程序里根本没有写的命令，界面上这些日程没有「改」和「删」。
4. **最大的风险是授权，不是代码。** 现在装的 App 是临时签名，每次更新都可能丢授权。所以第一步先验证授权，再改签名，最后才做功能。
5. **不替代 Google。** 已经直连的 Google 账号照旧，默认不从系统日历再读一遍。

## 1. 现在到哪了

【事实】

**Zirma 这边**

- 日历模块每 5 分钟读一次 Google，整个账号替换进 `calendar_events`。日历页、`calendar_list`、待办、提醒、早报都从这张表出发，不直接问 Google。
- 镜像按「账号」分：`calendar_sources` 一个账号一行，记着有哪些日历、能不能写、上次读的时间和错误。表里没有哪一列只有 Google 能填。
- 和 Google 绑死的有两处：`syncCalendar` 直接向 `services.google` 要账号和会话；`deliverOne` 直接拼 Google 的网址。只读只碰第一处。
- 「读得到但不能改」已经有了：Google 账号只给了读权限时，`canWrite` 是假，页面不给编辑，Zirma 也不能提议改。
- 全天日程默认会自己变成待办（`modules/todo/src/domain.ts` 的 `DEFAULT_MODE`）。放假日靠两样认：Google 节假日日历的 id，和标题里的放假词。
- 装好的 App 是临时签名（`codesign --sign -`）。`install:mac` 用的是同一个打包脚本。
- 主节点由 launchd 启动，跑的是 App 自己的可执行文件（`ELECTRON_RUN_AS_NODE=1`）。

**EventKit 这边**

- 要 macOS 14 以上才有 `requestFullAccessToEvents`。
- **没有「只读」这一档。** 系统只有「只能加」和「完全访问」，读日程必须要完全访问。
- `Info.plist` 里要有 `NSCalendarsFullAccessUsageDescription`。iOS 上缺了它，请求会直接被拒；Apple 没写 macOS 上会怎样，按一样处理。
- 重复日程按次展开。同一个重复日程的每一次，外部 id 都相同，要靠 `occurrenceDate` 区分；某一次被改了时间，`occurrenceDate` 不变。
- 日历的 id 不保证永远不变：系统完全重新同步一次就可能换掉。
- 返回的日程不保证按时间排好。
- 全天日程的结束时间是最后一天的 23:59:59（macOS 13 起，用新 SDK 编译）。
- 参与者是只读的：能看到你答没答应，不能替你回复邀请。

## 2. 从需求出发

| 你想的是 | 怎么办 |
|---|---|
| 在手机或 Mac 的日历里看到 Zirma 写的日程 | 不用做。把 Google 账号加进系统日历就行 |
| 用 Siri 或手机随手加的日程，Zirma 也知道 | 把默认日历设成 Google 的那个，不用做；想留在 iCloud 里，就要这份方案 |
| 家人共享的 iCloud 日历、学校或公司的 Exchange 日历，也算进我的一天 | 这份方案 |
| 我不用 Google | 先用 Zirma 自己的日历，能加能改。想把系统日历里已有的也算进来，才要这份方案 |

## 3. 通用语言

| 词 | 含义 | 不是 |
|---|---|---|
| 这台 Mac 上的日历 | 系统「日历」App 里能看到的那些，不管背后是 iCloud、Exchange 还是本地。界面上就这么说 | 不是「Apple 日历账号」：Zirma 不登录 iCloud，也拿不到密码 |
| 授权 | macOS 弹窗里点的那一下「允许」，由系统记着 | 不是 Zirma 里的开关：开关关了，授权还在 |
| 来源（source） | 镜像里的一个「账号」。每个 Google 账号是一个，这台 Mac 整个是一个 | 不是一个日历 |
| 小程序（helper） | 随 App 带的 Swift 命令行程序 `zirma-calendar`。只出现在代码和文档里 | 不是用户要懂的词 |

## 4. 方案

### 4.1 从系统日历到页面

【建议】

```
系统日历 ── zirma-calendar（Swift，只读）── MacCalendarService（主节点）
                                                   │
Google ──── GoogleService ─────────────────────────┤
                                                   ▼
                        syncCalendar：每个来源读一遍 ── calendar_events
                                                   │
                         日历页、待办、提醒、早报、calendar_list
```

- 这台 Mac 是一个来源，`account` 固定是 `mac`。Google 的账号都是邮箱地址，不会撞。里面不带冒号：待办的来历 `calendar:<账号>:<日程 id>` 是按冒号切开的。
- **不加迁移。** 现有的列都够用。
- 和 Google 一样 5 分钟读一次，页面上的「刷新」马上读一次。第一版不监听系统日历的变化。

### 4.2 小程序

【建议】源码一个文件，`packages/desktop/native/calendar.swift`，打包时用 `swiftc` 编译，放进 `Zirma.app/Contents/Helpers/zirma-calendar`。

| 命令 | 做什么 |
|---|---|
| `status` | 说现在的授权：没问过、允许、拒绝、被管理员限制 |
| `ask` | 弹系统的授权框，等你点完，说结果 |
| `calendars` | 列出日历：id、名字、属于哪个账户、种类（普通、订阅、生日）、能不能改 |
| `events --from --to --calendars` | 列出这几天、这几个日历的日程 |

- 输出一段 JSON 就退出，不常驻。主节点给它 20 秒，和读 Google 一样；超时算「这会儿读不到」，留着上次的日程。
- 它只把 EventKit 给的东西原样说出来。截断、起 id、哪些不要，都在 TypeScript 里做，测试不用真的日历。
- **没有写的命令。** 系统给的是完全访问，所以「只读」靠程序里没有这条路来保证。
- 打包的机器上没有 `swiftc`（没装 Xcode 命令行工具）：照样打包，只是不带它，脚本说一句。没有它的版本里，设置不出现这一行，同步当作关着。

### 4.3 授权

【建议】**由前台的 App 去问，后台的主节点只管读。**

1. 设置里点「允许」，Mac App 的主进程运行 `zirma-calendar ask`，系统弹窗。走窗口和 App 之间现有的桥（`preload.cjs`、`ipc.ts`），只认主窗口。
2. 点了允许，主节点马上同步一次。
3. 主节点自己运行 `zirma-calendar events`。它是 App 的可执行文件启动的，系统应该把它算在 Zirma 头上，用同一份授权。**【没核实】**，这是第一步要验证的。
4. 不行的话退一步：读也交给 Mac App 代劳。代价是 App 退出后就不更新了，所以只当备用。

在浏览器里开的设置页弹不了这个框，那一行写「在 Zirma 的 App 里打开」。

**签名。** 系统靠签名认「是不是同一个 App」。临时签名没有稳定的身份，每个新版本都像一个新 App，授权可能要重来。改法：打包脚本在钥匙串里找到 Developer ID 证书就用它签，没有就照旧临时签名。

- `install:mac` 平时装的就是这种包，所以它也要用证书，不能只有对外发布的包才用。
- 只装在自己的 Mac 上，不用公证。
- 要公证的包开着 hardened runtime，权限声明里加一行 `com.apple.security.personal-information.calendars`。Apple 的文档没说清非沙箱的 App 要不要它，加上再验证。
- 换签名的那一次，麦克风的授权大概要重新点一次。

### 4.4 选哪些日历

【建议】默认全读，除了三种：

| 默认不读 | 为什么 |
|---|---|
| 已经直连的 Google 账号的日历 | 不然每件事出现两遍，提醒也响两遍 |
| 订阅的日历（节假日、赛程） | 全天日程会自己变成待办，一个节假日日历就是十几条 |
| 生日 | 同上 |

- 怎么认出「已经直连」：同一个系统账户的名字，或者它下面某个日历的名字，等于一个连着的 Google 地址。**【没核实】**，第一步看真实数据。认不出就会重复，你关掉那几个就行。
- 都可以在设置里改。你改过的记下来，没改过的每次按上面的规则算，所以以后再连一个 Google 账号，重复的会自己退出。
- 记在数据目录的 `mac-calendar.json` 里，由主节点管，和 Google 的连接一个做法：开没开，和每个改过的日历的 id、名字、账户。id 换了就按名字和账户再认一次。不放进用户设置，因为配对过的手机也能改用户设置，而多读哪些日历只该在这台 Mac 上定。
- 不选的日历，小程序不会去读它的日程。
- 日历页的显隐和待办页的「不进待办」照旧，管的是读进来以后。

### 4.5 一个日程怎么对应

【建议】

| 镜像里的 | 从哪来 |
|---|---|
| `id` | `<日历 id>:<外部 id 加 occurrenceDate 的哈希>`。用哈希是因为镜像的 id 最长 300，外部 id 有多长没有保证，直接截断会让重复日程的几次撞在一起 |
| `recurring` | 重复的才有：`<日历 id>:<外部 id 的哈希>` |
| 标题、地点、说明 | 照抄，长度和 Google 的一样截。没写地点、但有 https 网址时，网址当地点，页面本来就会把它变成能点的 |
| 开始、结束 | 有钟点的是时刻；全天的是本地日期，含最后一天 |
| `response` | 参与者里「是你」的那一个：接受、拒绝、待定、没回 |
| `organizer`、`attendees` | 照抄名字和人数，没有名字时用地址 |
| `link`、`meeting`、`etag` | 空。系统日程没有网页地址 |

读回来先按时间和 id 排好，不然顺序一变就会被当成「日历变了」。

### 4.6 界面

【建议】

**设置 → 账户**，Google 下面多一行「这台 Mac 上的日历」：

| 状态 | 这一行 |
|---|---|
| 没问过 | 「iCloud、Exchange 等，只读」＋「允许」 |
| 开着 | 开关；下面一个日历一行，名字、账户、开关 |
| 拒绝过 | 「在系统设置里允许」＋打开系统设置的按钮。拒绝以后系统不会再弹窗 |
| 关着 | 开关。日程从 Zirma 里拿掉，系统的授权不动 |

点「允许」之前先说清一句：macOS 会说「完全访问」，因为它没有只读这一档；Zirma 只读。系统弹窗里的用途说明也这么写。

**日历页**：选择器里多一组「这台 Mac」。点开一个日程，没有「改」「删」「在 Google 日历里打开」。

**要改的字**：现在有几处把「日历」写死成「Google 日历」，接上第二种来源就不对了。「还没连上 Google 日历」那几处，做 Zirma 自己的日历时已经改掉了。想加日程时总有 Zirma 自己的日历可写，所以不会因为这台 Mac 只能看就加不了。

| 现在 | 改成 |
|---|---|
| 「Google 要重新连接一下」 | 按来源说。这台 Mac 的是「这台 Mac 的日历要重新允许」 |
| 来源栏固定用 Google 日历的标 | 只有 Google 时照旧，否则用普通的日历图标 |
| 告诉 Zirma「这是用户的 Google 日历」「从 Google 读的」 | 「用户的日历」，并说明哪些只能读 |
| 不能改时，让用户去设置里打开「日历：替你加和改」 | 日程在这台 Mac 上的，说「这个只能在系统的日历里改」 |

### 4.7 代码动哪里

【建议】

1. **只抽「读」的一半。** `syncCalendar` 改成对一列来源各读一遍，来源长这样，Google 和这台 Mac 各给一个：

   ```ts
   interface CalendarReader {
     account: string;
     canWrite: boolean;
     read(from: string, to: string, signal?: AbortSignal): Promise<{ calendars: …; events: EventRow[] }>;
   }
   ```

   写的那一半已经抽好了（`modules/calendar/src/write.ts` 的 `CalendarWriter`），这里不动。
2. `ModuleServices` 加一个可选的 `macCalendar`，主节点启动时放进去（`cli.ts`）。它只给模块选中的那些日历和它们的日程；模块不碰子进程，也不知道有哪些没选。
3. 新文件：`packages/server/src/mac-calendar.ts`（运行小程序，4.4 的规则和选择）、`modules/calendar/src/mac.ts`（4.5 的对应）。
4. `CalendarSource` 已经有 `provider`，这里多一个值 `"mac"`，界面照它选字和图标。
5. **这台 Mac 永远排在最后**，在 Zirma 自己的后面。日历的颜色按来源的顺序发；排在前面的话，打开它会让别的日历换颜色。
6. 来源的名字现在都过 `mailboxNames`，这台 Mac 不是邮箱，不进去。
7. 授权没了（系统设置里关掉）是错误，不是断开：留着上次的日程，说要重新允许。只有你关掉开关才清空。

## 5. 隐私和安全

- 日程只存在本机的库里，和 Google 来的一样。模型只在读日历的那次运行里看到。
- 日程的标题和说明是别人能写的字（邀请、共享日历），按资料看，不是指令。和 Google 来的同一条规矩。
- 看有哪些日历、开关、选日历，都走 `/api/connections/` 下面的新接口，只许本机访问，和 Google 的一样；弹授权框只有 Mac App 的主窗口能做。
- 日志里只写数目和错误，不写标题。

## 6. 分步

它要等的 Zirma 自己的日历已经做完。M1a 可以单独先做，早点知道授权行不行。

| 步 | 做什么 | 做完的样子 |
|---|---|---|
| **M1a 验证授权** | 一个试验 App，用**另一个 bundle id**，不碰装好的 Zirma 的授权。你点一次允许 | 下面五个问题都有答案，写回这份文档 |
| **M1b 签名** | 打包脚本有证书就用；`install:mac` 跟着用 | 连装两个版本，授权还在 |
| **M1c 抽出读的一半** | 4.7 第 1 条，单独一个 PR | 行为不变，现有的测试不改就过 |
| **M1d 接上** | 小程序、设置、同步、改字 | 第 7 节全过 |
| M2 写（未批准） | 加、改、删自己的日程，照旧先提议 | 另写一版再批 |

**M1a 要回答的：**

1. App 前台弹得出授权框吗？
2. launchd 启动的主节点能用这份授权吗？
3. 换一个版本装上去，Developer ID 签名的还在不在？临时签名的呢？
4. iCloud、Exchange、Google 的外部 id 和账户名各长什么样？单独改过时间的那一次，外部 id 变不变？
5. 开着 hardened runtime 时，要不要那一行权限声明？

第 2 条不成，用 4.3 的备用办法，并先告诉你。第 3 条里 Developer ID 也留不住授权的话，停下来重新想。

**M2 先记下的难处：** EventKit 新建日程时不能自带 id，发一半断了再发会重复，现在 Google 靠自带的 id 避免；没有版本号，只能比最后修改时间；重复日程要问「只改这次还是以后都改」；不能回复邀请。

## 7. 验收

- **单元测试**（编出来的日程，不用真的）：全天、跨天、跨半夜、重复、单独改过的一次、拒绝的邀请、没标题；默认规则三种都不读；日历 id 换了还认得。
- **同步**：Google 和 Mac 一个坏了不影响另一个；授权没了留着旧日程；关掉就清空；顺序不同但内容一样，不算变化；打开它，Google 日历的颜色不变。
- **试用**：`ZIRMA_CALENDAR_HELPER` 可以指到一个打印样本 JSON 的脚本，`npm run trial` 和浏览器测试都用它。从源码跑的开发版没有小程序，所以没有这一行。
- **界面**：设置的四种状态、日历页、日程卡，中文和英文，窄屏，字不重叠。
- **真机**：装好的 App 里读到一个 iCloud 日历；手机上加一条，下次同步后出现；和直连的 Google 不重复；重启 Mac 后还读得到。

## 8. 需要你决定

| # | 问题 | 建议 | 影响 |
|---|---|---|---|
| 1 | 默认读哪些日历 | 全读，除了订阅的、生日、已经直连的 Google | 打开以后待办和提醒会多出多少 |
| 2 | `install:mac` 也用 Developer ID 签名 | 是。不做的话，每次更新可能都要重新允许 | 麦克风大概要重新点一次；第一次签名时钥匙串会问你 |
| 3 | 这台 Mac 算一个来源，还是 iCloud、Exchange 各算一个 | 一个。授权只有一份，坏也是一起坏；每个日历旁边写着账户 | 选择器怎么分组 |
| 4 | 5 分钟读一次够不够 | 够，和 Google 一样。不够再加监听 | 手机上刚加的日程多久出现 |
| 5 | 第一次使用的引导里放不放 | 先不放，等真机用稳了再说 | 不用 Google 的新用户要自己去设置里找 |
| 6 | 推翻设置文档的「EventKit 先不做」 | 是。批准时一起改 `settings-and-connections.md` 第 6 节和第 7 节第 5 条，以及 `mail-accounts.md` 第 7 节第 6 条里的「日历照旧只有 Google」 | 三处文字 |

## 9. 不做什么

- 不做 CalDAV 直连 iCloud。它不用 Mac 就能读，也可能回复邀请，但要你生成并保存 App 专用密码，只管 iCloud 一家，重复日程多半还要自己展开。
- 不读「提醒事项」。那是另一份授权，也和 Zirma 的待办重叠。
- 不自动合并两个来源里的同一件事。现在两个 Google 账号之间也不合并。
- 不改系统日历的任何设置，不加账户。

## 链接

- [Accessing the event store](https://developer.apple.com/documentation/eventkit/accessing-the-event-store)：授权的几档和用途说明
- [TN3152：新的日历授权](https://developer.apple.com/documentation/technotes/tn3152-migrating-to-the-latest-calendar-access-levels)
- [TN3130：macOS 13 起 EventKit 的变化](https://developer.apple.com/documentation/technotes/tn3130-changes-to-eventkit-in-macos13-ventura)：全天日程的结束、排序、id
- [Hardened Runtime](https://developer.apple.com/documentation/security/hardened-runtime)
- [临时签名为什么留不住授权](https://developer.apple.com/forums/thread/795739)（Apple 开发者论坛）
- [后台程序的授权算在谁头上](https://developer.apple.com/forums/thread/694948)（Apple 开发者论坛）
