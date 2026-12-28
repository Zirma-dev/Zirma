# 目标模式合回主线之前要整理的事

> 状态：**v1.0 · 2026-12-28 · 目标模式合回 `zirma` 了，剩下的（第 4 节、第 6 节第 8 行、第 7 节）以后在 `zirma` 上做。** v0.9 · 2026-12-27：**第 1、1.1、1.2、2、3、5 节已批，第 4 节没批；第 0 节的修复、第 1 节的三个改名（#509、#511、#524）和第 1.1 节（#527）合并了，第 1.2 节和第 2 节在 2026-12-27 的同步里做完，第 3 节做完了（#563、#564）**。起因是 2026-12-25 对 `feat/goals`（`618fe420`）做的一次代码评估，你看过以后说「其他的继续改」。能直接改的已经改了（第 0 节）；这份文档写的是要先定下做法才能动手的四件事，和一件不做的事。
>
> | 节 | 2026-12-25 定的 |
> | --- | --- |
> | 1 词汇 | 照表改；总览页搬走（B）；`goal_desk` 改成 `goal_read` |
> | 1.1 总览页怎么搬 | 批了：工作台跟着总览走。2026-12-26 改：磁盘上一律用英文名，搬到 `Overview.md` |
> | 1.2 代码和数据库里的中文 | 2026-12-26 定了：中文界面的翻译留着，别的改英文 |
> | 2 笔记页拆三块 | 批了，合回主线之前做 |
> | 3 对账用日志位置 | 批了，2026-12-27 做完 |
> | 4 打开状态并成一份 | **没批**：第 3 节做完以后重读、重写这一节，再给你批 |
> | 5 主线的身份 | 定了：不存 |
>
> **给其他会话和 agent：没批的节（4），不要照着改代码。** 批了的节照第 6 节的顺序做，每一步开工还要你的话。

## 0. 已经改掉的，不在这份文档里

| 问题 | 分支 | 状态 |
| --- | --- | --- |
| 整理只读最早的 300 条事件，你还在写的时候就开始整理 | `fix/goals-tidy-news` | #495，2026-12-25 合并 |
| 目标文件的属性有四种读法：`tidy: off` 在 CRLF 的文件里不算数；正文里一行 `created:` 被当成属性 | `fix/goals-review-small` | #496，2026-12-25 合并 |
| 草稿同意以后查「能不能撤回」时把失败吞掉，绕过了检查静默失败的测试 | `fix/goals-review-small` | 同上 |

另外补了一条测试：主题改名以后，主线对话还是原来那一条。

## 1. 词汇：每个概念只有一个名字

现在同一个东西有几个名字，有的名字又指两个东西。读代码的人和 agent 都会把过时的名字当成事实。

**词汇表（2026-12-25 定了，照它改）：**

| 概念 | 界面上 | 代码里只叫 | 现在还叫 | 说明 |
| --- | --- | --- | --- | --- |
| 一件长期的事 | 主题 / theme | `goal` | `thing`、`theme`、`Folder` | 模块 id、表名、操作名都是 `goal`，已经进过正式版的迁移，不能改。所以代码统一成 `goal`，界面上的「主题」只留在文案里 |
| 主题打开后的第一页 | 总览 / Overview | `overview` | `bench`（`which: "bench"`、`GoalPages.bench`）、`cover`、`home` | 磁盘上叫 `Overview`，见 1.1 |
| 两样并排、起了名字 | 工作台 / Workbench | `bench` | `desk`（`deskId`、`desks.ts`） | `bench` 以后只指这个 |
| 中间摆着的东西和它的排法 | （没有名字） | `middle` | `desk`（`OnDesk`、`Desk.tsx`、`deskStore.ts`） | `useMiddle.ts` 已经这样叫 |
| 关于整件事的那条对话 | 主线 / Main thread | `thread` | `MAIN_TALK`、`MAIN_CHAT` 两个常量 | 只留一个常量 |
| 任意一条对话 | 对话 | `chat` | `talk` | 页里的行和 `BenchItem` 已经是 `chat` |
| 中间或列表里的一样东西 | — | `item` | `thing`（两个导出的 `thingOf` 意思相反） | |
| 主题从文件夹外拿来的东西 | — | `kept` | — | `keep` 现在有四个意思：收进主题、存在这台设备、记进笔记、留作工作台。只留第一个；存在设备上的叫 `stored`，留作工作台叫 `save` |
| 手边 | 手边 / At hand | `hand` | — | 不变 |
| 放文件夹的那一页 | — | `shelf` | — | 不变 |

**不改的：** 地址里的字（`/p/`、`talk:`）和这台设备上存的键。改了，存下来的地址和排法就打不开了。只改标识符和注释。

**磁盘上的名字（定了：B）：** 总览那一页在磁盘上叫「工作台.md」，工作台是它下面的子页（`工作台/推一遍反向传播.md`），界面上却叫「总览」。你选了把它搬走，名字和界面对上；2026-12-26 定了用英文名 `Overview.md`。怎么搬写在 1.1。没选的是 A：磁盘不动，只在代码里叫 `overview`。

**给模型的工具名（定了）：** `goal_desk` 读的是整个主题，改成 `goal_read`；`goal_web` 不变。工具名没有存在任何地方，改名只影响评测脚本。

**注释和文档：** 代码注释里还有 18 处引 `workbench.md`、7 处引 `one-place.md`、4 处引 `goals.md`，这些章节大半已被 desk.md 第 17 节取代。改名的同一个 PR 里，把这些引用改成现在还成立的章节，或者删掉。五份设计文档共 3,582 行，合回时按「做完就删，留在标签上」的规矩收成一份；这一步放在第 6 节的最后。

**怎么做：** 纯改名，不改行为。分三个 PR：后端、界面、浏览器测试的文件名（`workbench-*` 改成 `goal-*`）。挑一个没有别的目标分支开着的时候做，刚同步完主线之后，一天内合完。

**什么时候：** 等第 4 步（两个网页并排）合进 `feat/goals` 以后。它 2026-12-25 合进来了（#498、#499），改名不再被挡着。

**后端改名做了（2026-12-25，分支 `feat/goals-names-backend`）。** 只改名字和注释，行为不变：

| 原来 | 现在 | 在哪 |
| --- | --- | --- |
| `which: "bench"`、`GoalPages.bench`、`cover` | `overview` | 操作 `goal.page` 的参数、`goal.detail` 的回答、模块里的变量和注释 |
| `desk.ts`、`GoalDesk`、`deskOf`、`formatDesk`、`atDesk` | `reading.ts`、`GoalReading`、`readingOf`、`formatReading`、`askedFrom` | 给模型读的整个主题 |
| `DeskWeb`、`DeskWebs` | `MiddleWeb`、`MiddleWebs` | 中间摆着的网页 |
| `goal_desk` | `goal_read` | 给模型的工具 |
| `MAIN_CHAT` | `MAIN_THREAD` | 主线的常量。界面自己的 `MAIN_TALK` 留给界面那个 PR |
| `GoalThings`、`goalThings`、`thingsOf`、`ThingList`、`addThings` 等 | `GoalItems`、`goalItems`、`overviewItems`、`ItemList`、`addItems` 等 | 主题的两个列表 |
| `FoundThing` | `FoundItem` | 主线里找到的一样 |
| 查询 `goal.things`、`goal.talks` | `goal.items`、`goal.chats` | 查询的名字不存在任何地方 |
| `keepPurpose`、`keepGroups`、`keep`（整理的账） | `writePurpose`、`writeGroups`、`writeBooks` | `keep` 只剩「收进主题」一个意思 |

没改的，和为什么：

- **操作的名字和事件的名字**（`goal.bench_hold`、`goal.list_add`、`goal.benches` 等）：它们记在日志、提议和设备的发件箱里。
- **视图的编号 `goal.home`、数据库的表和列**：存着的。
- **磁盘上的名字「工作台.md」**：1.1 的事，那里改了。
- **界面里的名字**：下一个 PR。这一个里界面只跟着改了它引用的后端名字（上表里的类型、查询名、`pages.overview`）。
- 注释里指向 `desks.ts`、`thingAt` 这些界面文件和函数的，等界面改名时一起改。

**写给模型的话也换了词（2026-12-25，你说「提示词也换词」）。** 工具的说明、主线和整理的提示词、工具答的话里，desk 换成 goal（"on this desk" 成了 "for this goal"，"Tidy the desk of the goal" 成了 "Tidy the goal"），指主题的 thing 换成 goal，指两样并排里一样的 thing 换成 item，指待办或自动任务的 thing 写明是 todo or automation。这是改提示词，**没用真的模型评过**。留着没换的是普通英语：「Goals are the user's long-term things」这句解释、"things to be done"、"things were recorded"、"One thing to do"。

注释里引的旧章节：`workbench.md` 第 4、16.5、16.6 节的引用改成了 desk.md 第 17.6、17.7 节或删掉；`goals.md` 第 3 节（旧词汇）改指这份文档第 1 节。还成立的留着：`goals.md` 4.1（文件夹和文件怎么读）、`one-place.md` 第 2、4.1、6 节（在谁手上、收拾）、`workbench.md` 第 14 节第 12 条（计划这一页的名字）。

**界面改名做了（2026-12-25，分支 `feat/goals-names-ui`）。** 只改名字和注释，行为不变。后端那个 PR 合并了（#509）。

| 原来 | 现在 | 说明 |
| --- | --- | --- |
| `onDesk.ts`、`OnDesk`、变量 `desk` | `middle.ts`、`MiddleState`、变量 `middle` | 中间摆着什么。`useMiddle` 交出来的那一份叫 `state` |
| `Desk.tsx`、`Desk`、`DeskSheet`、`desk.css` | `MiddleSheets.tsx`、`MiddleSheets`、`OneSheet`、`middle.css` | 画中间那一两张纸的组件 |
| `deskScope`、`readDesk`、`deskStore.ts` | `middleScope`、`readMiddle`、`deviceStore.ts` | |
| `desks.ts`、`recentDesks`、`deskId` | `benches.ts`、`recentBenches`、`benchId` | `desk` 指工作台的那几处 |
| `theme.ts`、`Theme`、变量 `theme` | `openGoal.ts`、`OpenGoal`、变量 `opened` | 打开着的主题，和能对它做的事 |
| `ThemeSide.tsx`、`ThemeBar.tsx`、`ThemeMark`、`FolderActions`、两个叫 `Folder` 的组件 | `GoalSide.tsx`、`GoalBar.tsx`、`GoalMark`、`GoalActions`、`GoalOpen` 和 `GoalFolder` | |
| `modules.ts` 的 `thingOf`、`thingAt`、`thingPlace`、`thingPages` | `goalOf`、`goalAt`、`goalPlace`、`pagesOfGoals` | 这一个 `thingOf` 是「这一页属于哪个主题」 |
| `onDesk.ts` 的 `thingOf`、`itemOf`、`itemsOf`、`isThing` | `itemFrom`、`entryOf`、`entriesOf`、`isItem` | 另一个 `thingOf` 是「列表里的一行是哪样东西」。两个意思相反的 `thingOf` 没有了 |
| 变量 `thing`；`Things`、`useThings`；`ThingMark`、`ThingKind`、`ThingPick.tsx` | 变量 `item`；`ItemInfo`、`useItemInfo`（变量 `info`）；`ItemMark`、`ItemKind`、`ItemPick.tsx` | 中间或列表里的一样东西，写成一个字符串 |
| `webThing`、`talkThing`、`everyThing`、`deskItem`、`deskPage` | `webItem`、`chatItem`、`everyItem`、`itemAddress`、`pageAt` | |
| `isTalk`、`talkOf`、`talkTitle`、`useTalksIn`、`TalkSheet.tsx`、`DeskTalk` | `isChat`、`chatOf`、`chatTitle`、`useChatsIn`、`ChatSheet.tsx`、`SheetChat` | `GoalPlace` 和 `MiddleState` 里的 `talk` 也叫 `chat` 了 |
| `MAIN_TALK` | `THREAD_ITEM` | 见下面 |
| 变量 `cover`、`coverIcons`、`home()`、`onHome` | `overview`、`overviewIcons`、`toOverview()`、`onOverview` | |
| `keepDesk`、`keptAs`、`keptInUse`、`keepPlace`、`keepShare`、`keepOwed` | `storeMiddle`、`storedAs`、`storedInUse`、`storePlace`、`storeShare`、`storeOwed` | 存在这台设备上 |
| `benchActs.keep`、顶栏的 `onKeep` | `save`、`onSave` | 留作工作台 |
| `KeepTalk`、对话那张纸的参数 `keep` | `ChatToNotes`、`toNotes` | 记进笔记。`keep` 只剩「收进主题」一个意思 |

三个名字原来挤在 `item` 一个词上，现在分开了：一样东西（字符串）叫 `item`；列表里的一行（`BenchItem`）叫 `entry`；壳交给页面的地址在目标的代码里叫 `address`。

**主线的常量没能只留一个。** `MAIN_THREAD` 是主线的 id（`main`），`THREAD_ITEM` 是它当作中间一样东西时的写法（`talk:main`），是两个值。现在名字说得清各是什么，原来的 `MAIN_TALK`、`MAIN_CHAT` 说不清。

没改的，和为什么：

- **设备上存的键**：`zirma.desk.<…>`、`zirma.desk-split.<…>`、`zirma.desks.recent`、`zirma.tip.desk-eye`，折叠用的 `theme:<id>`。中间存下来的那一份里，问到的对话还叫 `talk`；`middle.ts` 在读和写的地方把它和代码里的 `chat` 对上，测试里加了一条钉住。
- **地址里的字**：`/p/`、`/d/`、`/t/`、`talk:`。
- **文案的键**（`desk.beside`、`thing.desk`、`theme.main`、`desks.draft` 等，目标页面里有六十多处用到带旧词的键）：在 `packages/words` 里，和主线共用，改了以后每次同步都会冲突。合回主线以后再改。
- **CSS 类名**（`dk-`、`gl-`、`ov-`、`th-` 开头）和 `@container desk`：浏览器测试靠它们找元素；带旧词的只有 `.dk-talk*`、`.gl-folder*` 几个。
- **`covers`、`coverPages`**：总览页加上各工作台的页，笔记的列表不列这一组。名字留着。笔记编辑器自己的 `thingOf`、`things` 两个参数、`scope.home`，和它里面提到目标文件的注释，拆笔记页时去掉了（第 2 节）。
- **壳和协议里的名字**：`ThingConversation`、`TalkHead`、`PageTalk`、`holdTalks`、`saveTalk`、图标名 `desk`、页面定义里的 `things: "note"`。它们是各页共用的，要改得在主线上改。
- **普通英语**：注释里的 "one thing done"、"keeps its sheet" 这类话。
- **浏览器测试的文件名**：第三个 PR，见下面。

另外两处不存在任何地方的字跟着改了：拖动时用的类型 `application/x-zirma-thing` 改成 `…-item`，挑东西的卡片里对话这一类从 `"talk"` 改成 `"chat"`。

注释里引的旧章节：界面代码和它的测试里有十几处引 workbench.md 第 3 节和第 16 节各小节，改成了 desk.md 第 17.1、17.4、17.5 节，或者删掉。`bench-where.test.ts` 引的 workbench.md 5.3（笔记里组件的规格）留着。desk.md 第 16 节和 workbench.md 是备查的旧稿，里面的旧文件名没动，只把 desk.md 里一个会断的相对链接指到了 `middle.ts`。

**浏览器测试改名做了（2026-12-26，分支 `feat/goals-names-e2e`）。** 只改文件名、变量名、注释和测试的标题；测什么、怎么测没动。界面改名合并了（#511）。

| 原来 | 现在 | 看的是什么 |
| --- | --- | --- |
| `workbench-shelf` | `goal-shelf` | 书架上的文件夹 |
| `workbench-side` | `goal-shelf-side` | 书架的侧栏：搜索、分组、最近 |
| `workbench-overview` | `goal-overview` | 总览 |
| `workbench-cover` | `goal-overview-in-notes` | 总览那一页在笔记里 |
| `workbench-desk` | `goal-middle` | 中间的一样或两样 |
| `workbench-pages` | `goal-benches` | 工作台存成文件夹里的页 |
| `workbench-line` | `goal-ask` | 提问条 |
| `workbench-web` | `goal-web` | 网页 |
| `workbench-phone` | `goal-phone` | 手机 |
| `workbench-sure` | `goal-nothing-lost` | 主节点慢、断线时不丢东西 |

`goal-start`、`goal-thread`、`goalWorld.mjs` 名字没变，里面的旧词一起换了。测试里引 workbench.md 第 16 节的地方改成了 desk.md 第 17 节。没改的：CSS 类名、设备上存的键、协议字段、图标名 `desk`，和测试里假装是用户写的那些话。

### 1.1 总览页搬到 `Overview.md`，主题里的页名一律英文（合并了，#527）

2026-12-25 批的是搬到「总览.md」。2026-12-26 你说：「改成英文的，codebase除了文档，数据库里都不要出现中文」。页的路径就是它的编号，存在数据库和链接里，所以 Zirma 起的名字不再跟着界面语言走，中文界面下也是英文。界面自己的词不变，中文界面照样写「总览」「主线」。但侧栏里列的是页名，所以中文界面下也会看到 `Plan`、`Big picture`。主题自己的名字、你自己建的页，是你的话，不动。

| 页 | 磁盘上 | 以前叫 |
| --- | --- | --- |
| 放所有主题的文件夹 | `Goals/` | `目标/`（不改，见下） |
| 主题自己的文件 | `Goal.md` | 目标 |
| 世界观 | `Big picture.md` | 世界观 |
| 计划 | `Plan.md` | 计划、路线、Route |
| 近况 | `Now.md` | 近况 |
| 总览 | `Overview.md`，工作台在 `Overview/` 下面 | 工作台、Workbench |
| 没起名字的工作台 | `Workbench.md` | 工作台 |

名字都在 `modules/goals/src/names.ts`，旧名字也只在那里。

**怎么做的：**

1. **新建的直接用新名字。** 「我为什么要它」这个标题也改成 `Why I want it`，旧标题照样读。
2. **旧名字照样读。** 总览是哪一页记进索引（`goal_goals.overview_page`），由主节点告诉界面，界面不再按名字认。索引里有的以索引为准，没有的才按名字找。
3. **已有的页改一次名**（`old-names.ts`）。迁移 `goal:7` 把当时有的主题记进 `goal_old_names`，主节点启动以后对每个主题做一次，做完就从表里去掉。用的是笔记自己的改名，记在 Zirma 名下。
4. **一个主题一次事务。** 中途失败整个退回，下次启动再试。
5. **不抢名字。** 文件夹里已经有你自己写的 `Overview`，旧的那一页就保持原名，照样当总览读。
6. **以后你把自己的一页叫「计划」或「工作台」，不会再被改名。** 主题已经有计划和总览时，它也不会被当成那一页；还没有计划时，叫「计划」的那一页会被当成计划，和以前一样。
7. **改名不算动静**，不会因此整理一遍主题。
8. **先备份：** 第一次在你的试用版和正式版上跑之前，各备份一次那个世界。

**没改的：`目标/` 这个文件夹。** 实测发现：给上一级文件夹改名时，写了整条路径的链接（`[[目标/日语/计划]]`）不会跟着改，链接就断了。这是笔记模块的事，要在 `zirma` 上修。修好之前，旧的 `目标/` 留着原名，新主题都建在 `Goals/`。你的试用世界本来就是 `Goals/`，不受影响。

**动手前核的三件事：**

- 笔记的改名带着子页走，在一个事务里，能退回：成立。
- 设备上存的排法跟得上不是这台设备做的改名：总览和工作台成立。有一个小缺口：中文名的世界里，如果某台设备正开着「计划」或「世界观」，改名以后它会从那台设备的中间消失，页本身不受影响，再打开就是。
- 主线上只有笔记模块自己在用 `BENCH_NAMES`、`isBenchName`：成立。`feat/goals` 已经不用它们了，删掉它们是 `zirma` 上的事。

**试过的：** 在试用世界的一份副本上跑，三个主题的总览页改了名，文件内容一个字节没变，工作台、链接和主线都还在，第二次启动没有再改。

### 1.2 代码和数据库里不要中文（2026-12-26 定了，两条分支都做了）

你的话（2026-12-26）：「codebase除了文档，数据库里都不要出现中文」；问中文界面的翻译留不留，你说「留着」。

2026-12-26 数了一遍，`docs/` 和 `.md` 以外还有中文的：主线 471 个文件、9,478 行，`feat/goals` 521 个文件、10,273 行。

**留着的（第 1 条是你定的；后三条是我照同一个道理留的，你不同意就改）：**

1. **中文界面的翻译**（`packages/words/src/zh.ts` 和代码里的 `{ zh, en }`）。
2. **认中文的代码**：「明天下午三点」这样的时间、停用词、中文标点、中文网站的标题、旧页名。没有中文字就认不出来。
3. **上面两种的测试**，包括浏览器测试里中文界面那一半的内容（中文长句会不会挤，要用中文才看得出来）、拿中文的话去问真模型的评测（`scripts/eval`）和语音识别的对比（`scripts/voice-bench`）：换成英文，测的就是另一件事了，也没法和以前的结果比。
4. **原型**（`prototype/`）。它和设计文档是一套，文档做完时一起删；CI 也把它当文档。

**在主线上改（#526）：** 注释、测试里的假数据都换成英文；加一条测试，列出哪些文件可以有中文，别的文件一出现就报错。规则写进 `AGENTS.md`。`feat/goals` 下次同步时拿到，再把自己的文件照样改一遍，并补进那张表（2026-12-27 做了，见下）。

做完以后主线还有 309 个文件、7,205 行，其中原型 3,312 行，界面的词典 2,318 行。顺带改了两处真的毛病：Google 登录完跳回来的那一页，英文界面下也只有中文，现在跟着界面语言走；没有内容的对话，存进数据库的标题是「新对话」，现在是 "New conversation"。

**在 `feat/goals` 上改（2026-12-27，跟这次同步一起）：** 目标模式的注释和测试里的假数据都换成英文。补进那张表的有 9 个文件：

| 文件 | 为什么要有中文 |
| --- | --- |
| `modules/goals/src/next.ts`、`thread.ts`、`tidy.ts` | 中文界面下 Zirma 说的话 |
| `modules/goals/src/look.ts`、`names.ts` | 停用词；2026-12-26 以前的页名 |
| `modules/goals/test/` 的 `goals`、`old-names`、`start`、`tidy` | 上面两种的测试 |

这时 `feat/goals` 有 336 个文件、7,649 行还有中文，其中原型 3,421 行，界面的词典 2,482 行。

**还没改，要单独做：**

- **存进磁盘的名字：** 笔记里 Zirma 自己起的名字，中文界面下是「关于你」「讲解」「无标题」。改成英文要连着已有的页一起改名，做法和 1.1 一样。这是你真实的笔记，动手前先给你看做法。
- **给模型的说明里的中文例子**（「上次」「放进这一页」这类）。它们帮模型听懂中文，改了要用真模型跑一遍评测才知道有没有变差。
- **存进数据库的句子：** 运行的标题、历史里的原因、提议的标题，是按界面语言写好再存的。英文界面下存的就是英文。要让中文界面下也不存中文，得改成只存编号、显示时再翻译。

## 2. 笔记页的接缝

**现在：** `pages/note/Notes.tsx` 有 1,335 行，其中从第 169 行到文件末尾是一个函数：22 个 state、12 个 ref、9 个 effect。它靠 `scope` 和 `part` 两个参数当三种东西用：笔记页本身、主题的侧栏（`role: "side"`）、工作台里的一张纸（`role: "sheet"`，最多两张）。目标模式在三处挂它。当初这样做的理由写在注释里：是同一个组件，页的东西就不用写两遍。

**代价：**

- 主线上没有任何地方传 `scope` 或 `part`。主线改笔记时，要保住的是它自己跑不到的分支。
- 两边都在改这一个函数，每次同步都是两份修改合到一起。
- 笔记本来就是改得最勤的地方。

**做法（2026-12-25 批了，合回主线之前做）：把一个函数拆成能单独拿去用的三块，三种用法各自拼装，不再靠角色参数。**

| 块 | 管什么 | 现在的 state 大约归它多少 |
| --- | --- | --- |
| `NoteSheet` | 一页在编辑器里：读、存、没存的字、标题、提示条、建议、把回答放进页、打印 | 22 个里的大半 |
| `NotesSide` | 搜索、树、树里的拖动、排序、废纸篓 | 约 9 个 |
| `Notes`（笔记页） | 地址指哪一页、「最近」、把上面两块拼起来 | 剩下的 |

目标模式直接拼：总览和主线旁边的侧栏用树，工作台用两个 `NoteSheet`。`NotesPart`、`NotesScope`、`SideTree`、`FolderSide`、`SideHands` 这几个类型就不需要了。三块之间要共用的（刚做出来的页、刚动过的页）放进一个小的 store，经 context 传；「刚动过、列表还没跟上」那一部分由第 3 节的做法取代。

**在哪做：** 笔记页是共用的，所以在 `zirma` 上做（AGENTS.md），`feat/goals` 靠同步拿到，再改它自己的三处调用。

**步骤，每一步都不改行为，靠现有的笔记浏览器测试守着：**

1. 把「一页」的 state 和 effect 收进一个 hook（`useNoteSheet`），JSX 不动。这一步开头先逐个闭包对一遍：现在的清单是按行数出来的，没有逐个追过。
2. 把这一页的 JSX 搬进 `NoteSheet` 组件。
3. 笔记页改成拼装；`scope`、`part` 在主线上删掉。
4. 同步进 `feat/goals`，把 `MiddleSheets.tsx`、`Inside.tsx`、`Goals.tsx` 改成直接用这几块。

**第 1–3 步在主线上做完了（#503，清残留是 #507），第 4 步在 2026-12-27 的同步里做完。** 行为不变。`scope`、`part` 这些角色参数没有了。目标模式的三种用法各是一个文件，都在 `pages/goal`：

| 用法 | 文件 | 拼了什么 |
| --- | --- | --- |
| 主题的侧栏 | `sideNotes.tsx` | 笔记的树（`FolderTree`）、树里的拖动、改名、删除、和 Zirma 一起看几页 |
| 中间的一张纸 | `PageSheet.tsx` | `useOpenPage` + `useNoteSheet` + `NoteSheet.tsx` 的视图。链接在中间打开、记住读到哪，是它自己加的 |
| 手机上的一个主题 | `PhoneFolder.tsx` | 同上，再加抽屉里的树 |

侧栏和手机共用的（文件夹里有哪些页、抽屉、外框）在 `folder.tsx`。侧栏和纸之间共用的「刚做出来、刚动过的页」在 `shared.ts`，一个主题打开一份，用参数传，没用 context。

笔记自己那一页只多了一个参数 `goals`（`listed.ts` 的 `NotesGoals`）：哪些页不列出来、这一页在哪个主题里、能放进哪些主题。主线上没人传它，合回以后由目标模式传。

和 [goals-branch.md](goals-branch.md) 4.2 写的有一处不同：`place.ts`（光标在哪、读到哪一块）留在 `pages/note`，没有搬进 `pages/goal`。它读的是编辑器里的块，只有编辑器用它。

同步时发现一处从来没接上的：desk.md 17.5 说页里点到的外面链接在这里的窗格打开，实际一直是在浏览器里打开。这次只删了接不到的那段代码，没有改行为。要不要接上，单独定。

**风险：** 做的那几天，别的会话不能同时改 `Notes.tsx`。开工前先问你哪几天没有别的会话在改笔记页，一个人写。

**没选的做法：** 保留角色参数，只在主线上补测试去跑那两种角色。测试能补上，但一个函数管三件事这一点没变，以后每加一种用法都更重。

## 3. 对账：用日志的位置，不用定时

> 2026-12-27 做完了。工作台那一处是 #553 换的，别的四处和小工具（`packages/ui/src/position.ts`）是这一次。下面的「原来」是换掉以前。

**原来：** 在这台设备上做了一件事，界面先画出来，再等主节点的列表跟上。「列表跟上没有」是按时间猜的，一共五处，各写各的：

| 哪里 | 窗口 | 猜的是什么 |
| --- | --- | --- |
| `benchBook.ts` `ANSWERED_MS` | 20 秒 | 主节点答了「做了」，列表里还没有 |
| `Shelf.tsx` `LISTED_MS` | 2 秒 | 文件夹放好了，列表里还没有 |
| `pages/goal/shared.ts` `KNOWN_MS`（原来在 `useMiddle.ts`） | 5 秒 | 刚做、刚改名的页，列表里还没有 |
| `useMiddle.ts` `UNSURE_MS` | 5 秒 | 打开时带着的页，是没列出来还是没了 |
| `note/usePageMoves.ts` | 5 秒 | 同第三条 |

同步慢过这个窗口，东西会闪一下或者从中间掉出去；快过它，窗口里别的设备的改动被盖住。每加一个功能就多一个定时。

**做法（2026-12-25 批了）：** 主节点的每个状态都带着它反映到的日志位置（`StateResponse.cursor`，已经有了）。让一次操作的回答也带上它做完时的位置：

```ts
export interface OpResponse { result: unknown; replayed: boolean; cursor?: number }
```

设备上做一个小工具（一个文件）：一件本地先画出来的事，记着回答里的 `cursor`；设备拿到的状态的 `cursor` 到了这个数，就是列表已经包含它，这时放手。到得早就早放，到得晚就晚放，不用猜。查询的回答（比如主题的两个列表 `goal.things`）也带 `cursor`，同样处理。

- 前四条和最后一条都换成它。
- `UNSURE_MS` 不用了：状态读到过一次以后，列表说没有就是没有，除非有一件还没放手的本地操作提到这一页。
- 加的字段是可选的，旧的主节点不带，设备就退回现在的做法。等正式版都带了再删旧代码。

**发件箱留着：** `benchBook.ts` 把没发出去的操作存在这台设备上，离线和关窗口以后不丢。这个做法是对的，保留。补两件小事：主题删掉时清掉它的键；在 `stored.ts` 开头写明这是「设备上存的只是方便」的唯一例外。

**评估里说「操作不带版本号」，这一条我收回一半：** 这些操作本来就是按「改了什么」说的（放进一样、拿掉一样、换个顺序），不是整页覆盖，别的设备写的东西会留下。离线回来的设备重放 `bench_hold` 时，是后写的赢，只影响那一个工作台的两样东西。一个人用，这样可以。写在这里算定下，不加版本号。

**在哪做的：** 操作和查询的回答带 `cursor` 在 #552，目标模式的三处在 #564。小工具、笔记页那一处，还有「同意一条建议」和「拖进一个文件」的回答也带上 `cursor`，在 `zirma` 上单独一个 PR，因为笔记页是两边共用的；目标模式的三处在 `feat/goals` 上，同一个 PR 里也带着共用的那几行。主线那边是 #563。

**做的时候发现的：** 设备合并状态时（`stateMerge.ts`）一直留着打开窗口那一刻的 `cursor`，后面的列表再新，位置也不动。所以 #553 以后，在一个窗口里给工作台改了名，别的窗口再改，这个窗口要到重新载入才看得到。现在位置跟着列表走。代价是只有位置动了的时候也重画一次，实测每次多 1 到 6 毫秒。

**还没做的：** 上面「补两件小事」（主题删掉时清掉它的键、`stored.ts` 开头那句话）。只在主节点不带位置时，才退回按时间等 5 秒。

## 4. 「现在打开的是什么」只留一份

**现在有四份：** 地址、React 的 state 加一个渲染时写的 ref、这台设备上存的排法、壳里的 `goalLocation`。它们靠 effect 互相跟。`useMiddle.ts` 150 行里有 8 个 effect、7 个 ref、渲染时调 setState；`Inside.tsx` 有 9 个 effect，接 21 个参数。这一层没有单元测试。

**建议：**

- 「用着的是哪一样」以地址为准，现在已经是这样。
- 中间的排法（左右各是什么、多宽、‹ › 回到哪）只放在一个 store 里：`middle.ts`（原来的 `onDesk.ts`）已经是纯函数，有 18 条测试；在它外面包一层「读、改、订阅」，界面用 `useSyncExternalStore` 读。state、ref、「存到设备」那个 effect 三份并成一份。壳里要知道的（问话栏对着哪一样）读同一个 store。
- store 不依赖 React，可以直接写单元测试。
- `Inside.tsx` 按管的事拆成几个 hook（主线、问话栏接线、看网页的那只眼睛），参数从 21 个降下来。

**这一节没批（2026-12-25：先读透再定）。** 把握比前三节小。 `useMiddle.ts` 我读完了，壳那一侧（`usePages.ts`、`page.tsx`）是子代理读的，我只核了它引的几行。动手前要把这两处再读一遍，做法可能要调。它排在第 3 节之后：定时拿掉以后，`useMiddle.ts` 本身就短了一截。到那时把这两处读完、重写这一节，再给你批。

## 5. 主线的身份：不改（2026-12-25 定了）

**现在：** 哪一条对话是主线，没有文件也没有表记着。每次现算：「在总览那一页上问过、最近还在继续的那条」。在总览上新开一条，它就成了主线。

**想过的做法：** 给它一张表（主题 → 对话）。好处是不用现算，「重新开始」是一次明确的写入。

**为什么不做：**

- 现算不慢：40 个主题时，任意一条对话每轮多花 3 ms。
- 主题改名以后主线不丢，已经补了测试守着。
- 一张表要多一条迁移，还要在对话被删、被归档时跟着改。现在的规则没有要跟的东西。

哪天一个主题要有不止一条线，再回来定。

## 6. 顺序

| # | 做什么 | 在哪 | 还差什么 |
| --- | --- | --- | --- |
| 1 | 第 0 节的三个修复 | `feat/goals` | 合并了（#495、#496） |
| 2 | 操作的回答带 `cursor`（第 3 节的主节点部分） | `zirma` | 合并了（#552） |
| 3 | 词汇（第 1 节），三个改名 PR | `feat/goals` | 都合并了（#509、#511、#524） |
| 4 | 总览页搬到 `Overview.md`，主题里的页名一律英文（1.1） | `feat/goals` | 合并了（#527） |
| 5 | 笔记页拆三块（第 2 节的 1–3 步） | `zirma` | 合并了（#503，清残留是 #507） |
| 6 | 同步；目标模式改用三块；五处定时换掉 | `feat/goals` | 都合并了（#545、#558、#564） |
| 7 | 打开状态并成一份（第 4 节） | `zirma` | 没批；重写后再给你批 |
| 8 | 五份设计文档收成一份 | `zirma` | 没做，不挡合回 |
| 9 | 合回主线 | `zirma` | 2026-12-28 做了：你定的，合上再用 |

「拿一件真事用几天」和上面可以同时进行。用下来要改流程的话，先停第 5、7 步：它们改的正是流程最可能动到的地方。

## 7. 这次没有列进来的

- **每个操作都把所有主题重扫一遍。** 实测 10 个主题时一次拖动 75 ms，40 个时 117 ms，线性增长。个人用不到要紧的地步。超过 100 个主题，或者一次操作过了 300 ms，再改成只扫动到的那个文件夹。
- **排序只能用鼠标拖。** 工作台的顺序、手边的顺序、文件夹在一行里的顺序，没有键盘和触屏的路。合回以后在各自的菜单里加「上移」「下移」。
- **整理任务的检查耗时随等着的事件数增长。** 修复以后，2,000 条 2.5 ms，20,000 条 48 ms。只有手写了 `tidy: off` 又攒了几个月的主题会到上万条。要封顶，得让核心的事件查询能「取最新的」，那是 `zirma` 上的事。
