# 云译 0.1.5 · Chrome Web Store 主机权限审查

> **适用包**：下文是添加模型服务全站授权入口之前、提交 `29e2c02` 对应本地 ZIP 的审查快照（指纹见下文）。后续同版本 Chrome 包在「翻译服务」中新增了明确申请所有 HTTPS 的按钮，manifest 字节一致。新 ZIP 的 SHA-256 为 `17a769356cbd4d4c26ba6e055ba6790394dc901991e78fd26efd02488fdf49c0`。新入口的对外说明见[英文审核答复](./review-notes.md)。

**（1）最可能触发提示的是 `optional_host_permissions: ["https://*/"]`。** 它是提交用 Chrome 包中唯一覆盖所有互联网 HTTPS 主机的 manifest 声明。主机权限忽略路径，末尾写 `/` 与 `/*` 在这里范围相同。输入框三连空格是正常使用中真正一次索取整项授权的功能。**声明和代码行为是确定事实；将这条后台提示归因于该字段是高概率推断。** Google 将宽泛主机权限列为可能延长审核的因素，但公开文档没有给出这条横幅的逐字段判定式。三个必需的回环主机也可能足以产生通用主机权限提示。[Chrome 匹配模式](https://developer.chrome.com/docs/extensions/develop/concepts/match-patterns) · [CWS 审核流程](https://developer.chrome.com/docs/webstore/review-process)

**（2）单凭提示，无需改 manifest。需要处理的是披露准确性。** 可以保留功能，并准备后附的八项英文理由、输入功能启用与拒绝的演示、DNR 条件及 OCR 下载说明。若目标是减少用户实际授出的权限，最小的功能改动是取消全站三连空格，复用已有的选中翻译，或用显式快捷键翻译当前字段，同时处理导入与恢复。若目标是移除 manifest 通配声明，还要限定自定义 API、自动翻译站点和图片等运行时域名。两种改动的代价不同；均无法保证横幅消失。明文凭据同步是另一项实际数据风险，详见第 4 节。

**审查边界。** 本次静态核对工作区 `29e2c02`、现有构建目录及本地 Chrome ZIP。版本见 `extension/package.json:6`、`dist/manifest.json:1`。对两个目录和 ZIP 中的文件按相对路径逐一比对 SHA-256，三者的 516 个文件全部相同。清单 SHA-256 为 `a9811ef522e932043e4d82156840e34fe2261e7dc994c3dbec0a832ffb8d4a6b`，本地 `artifacts/extension/tap-translate-extension-0.1.5-chrome.zip` 为 `2dafc11224754c4067493e46889a3ed24077b1165f7eb8d69504a816d93488de`。没有访问开发者后台、重建扩展或实测在线服务。**无法从这里验证**实际上传的 ZIP、后台勾选和说明、内部命中条件、是否进入深入审核及发布时间。以下代码与文件观察标为确定事实，工时为估算。

## 1. 权限面清单

### 1.1 配置、发布清单与 WXT 差异（确定事实）

两个生成清单均为**单行 JSON**，以下“两个清单”均指 `artifacts/extension/chrome-mv3/manifest.json:1` 和 `dist/manifest.json:1`。字段缺失按完整对象核对。

| 字段 | 配置与两个清单的核对结果 | 源码证据 |
| --- | --- | --- |
| `permissions` | 同顺序六项，`storage`、`alarms`、`contextMenus`、`activeTab`、`scripting`、`declarativeNetRequestWithHostAccess`。 | `extension/wxt.config.ts:37` |
| `host_permissions` | 仅 `http://localhost/*`、`http://127.0.0.1/*`、`http://[::1]/*`。三个主机的 HTTP 各端口、各路径；DNR 的实际路径条件更窄。 | `extension/wxt.config.ts:38` |
| `optional_permissions` | 配置和产物都没有该字段。可选主机属于下一行。 | `extension/wxt.config.ts:18–69` |
| `optional_host_permissions` | 只有字面量 `https://*/`，两份产物原样保留。Chrome 允许以此类声明容纳运行时才知道的具体 HTTPS 主机。 | `extension/wxt.config.ts:39–40`；[Permissions API](https://developer.chrome.com/docs/extensions/reference/api/permissions) |
| 静态 `content_scripts` 及 `matches` | 字段缺失，无静态 JS、CSS 或匹配项。两个脚本都是 unlisted 入口，其中一个可在运行时持久注册。 | `extension/entrypoints/tap-translate.ts:46`、`extension/entrypoints/input-translate.ts:14`、`extension/lib/input-translate/register.ts:16–25` |
| `web_accessible_resources` | 字段缺失；对网页公开的资源清单、`matches` 均为空。随包 worker、WASM、图标及用 scripting 注入的文件不构成 WAR 声明。 | `extension/wxt.config.ts:18–69`、`extension/lib/inject.ts:128–133`、`extension/lib/workspace/ocr/worker-factory.ts:2–5` |
| `externally_connectable` | 字段缺失；没有列出可连接的网站或扩展 ID。 | `extension/wxt.config.ts:18–69`、两个清单第 1 行 |
| `declarative_net_request` | 字段缺失，无 `rule_resources` 和静态规则文件。只有代码创建的会话规则，见 3.2。 | `extension/wxt.config.ts:37–43`、`extension/lib/provider/local-request.ts:25–45` |
| `content_security_policy` | 两份均只有 `extension_pages`，值为 `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'`。脚本源限本扩展，允许编译 WASM，未放开 JS 的 `'unsafe-eval'` 或远程脚本源。 | `extension/wxt.config.ts:41–42` |
| 其他生成差异 | WXT 输出 `manifest_version: 3`、`version: "0.1.5"`、`background.service_worker: "background.js"`、`action.default_popup: "popup.html"`。名称、图标、语言、两个快捷键与配置一致。Chrome 包也保留 Gecko 专用字段，其中 `websiteContent` 必需，`authenticationInfo`、`browsingActivity`、`technicalAndInteraction` 可选。这些是 Firefox 数据同意设置，不能据此还原 CWS 表单。 | `extension/wxt.config.ts:17–36`、`extension/wxt.config.ts:43–68`、`extension/lib/backup/permissions.ts:3–13`、`extension/package.json:6` |

### 1.2 运行时 origins、用户动作与拒绝分支（确定事实）

以下覆盖发布源码中的全部 `chrome.permissions.request` 和 `contains` 调用，包括对象简写 `{ origins }`。表中的 `host` 按相应代码取值，有的使用 URL 的 `.host`（可带端口），有的只取 `.hostname`。已授予的权限可直接满足请求，浏览器不一定每次弹窗。

| 入口 / 用户动作 | 实际申请或检查的 origins | 拒绝、撤销或缺失时的行为与证据 |
| --- | --- | --- |
| 设置 → 阅读，启用三连空格后保存；导入旧设置并确认 | 补丁中 `inputTranslate.enabled === true` 时把 `https://*/*` 放入请求；同次保存可合并新启用的自动翻译站点。默认关闭。 | 申请失败或返回 false 时抛本地化错误，发生在保存前；这次更改不生效。源于 `extension/lib/settings/schema.ts:45–49`、`extension/entrypoints/workspace/settings/settings-form.tsx:237–270`、`extension/entrypoints/workspace/settings/settings-form.tsx:414–431`、`extension/entrypoints/workspace/settings/settings-form.tsx:484–495`。 |
| 设置打开、权限变化；已启用但缺权时点击 Grant access | `contains` 检查、按钮 `request` 均为 `[INPUT_TRANSLATE_PERMISSION_ORIGIN]`，即全部 HTTPS。 | 检查或申请异常返回 false。补授权被拒保留提示，已存开关可能仍为开；不能据此声称用户已给全站权。注册代码按开关运行，浏览器仍限制实际可访问的站点。见 `extension/lib/input-translate/permission.ts:4–21`、`extension/lib/input-translate/register.ts:4–6`、`extension/entrypoints/workspace/settings/settings-form.tsx:110–128`、`extension/entrypoints/workspace/settings/settings-form.tsx:261–269`、`extension/public/_locales/en/messages.json:840–846`。 |
| 弹窗 → 始终翻译此站 | 从当前标签页生成 `协议://host/*`，一次一个，例如 `https://example.com/*`。记录待激活意图后才申请。 | 拒绝则清除意图并返回，不写新规则。后台在授权事件或消息后复核标签、主机与 `contains([pending.origin])`；缺权就返回。每次导航还检查规则和 `contains([pattern])`，缺权时跳过，无后台弹窗。见 `extension/lib/inject.ts:204–209`、`extension/entrypoints/popup/use-popup.ts:200–219`、`extension/entrypoints/background.ts:320–349`、`extension/entrypoints/background.ts:355–374`、`extension/entrypoints/background.ts:394–415`。 |
| 设置中保存或导入站点规则 | 仅新设为自动、未禁用的主机；各为 `https://具体站点/*`，回环走 HTTP。可将多个具体主机一起请求。站点编辑器有主机校验。 | 同批拒绝阻止本次保存/旧设置导入；已存在的规则不会借导航扩大授权。与输入开关同批修改时，通配来自输入项。见 `extension/entrypoints/workspace/settings/settings-form.tsx:237–258`、`extension/entrypoints/workspace/settings/settings-form.tsx:281–287`、`extension/lib/settings/site-host.ts:20–46`。 |
| 设置 → 站点规则 → 检查当前页 | 标签 URL 可读时从它取一个 origin；否则回退到 `https://规则主机/*`。先 `contains`，缺权才 `request`。 | 拒绝抛 `CHECK_PERMISSION`，不进行后续注入；授权后仍核对目标主机。见 `extension/entrypoints/workspace/settings/site-editor.tsx:59`、`extension/entrypoints/workspace/settings/site-content-check.ts:13–38`。 |
| 引导页测试/保存连接、设置页测试或更换 API | 从验证后的配置构造 `协议://url.host/*`。帮助函数先 `contains` 再 `request`；连接探测另有一次只读 `contains`。正常配置是具体提供商或自建网关，HTTP 限三个回环主机。 | 引导测试/保存和设置测试在拒绝后提示并返回；单独的探测返回 `PERMISSION_REQUIRED`。**例外**：设置页更换 API 是先保存再请求，并忽略布尔返回值，拒绝不会回滚已保存的地址。见 `extension/lib/provider/connection.ts:81–88`、`extension/lib/provider/connection.ts:112–116`、`extension/lib/provider/connection.ts:209–218`、`extension/entrypoints/onboarding/main.tsx:87–106`、`extension/entrypoints/workspace/settings/settings-form.tsx:268–273`、`extension/entrypoints/workspace/settings/settings-form.tsx:305–310`。 |
| 工作区手动翻译/多引擎对比、解释、样式试译、文档/字幕/图像任务 | 从所选引擎的 API base 生成并去重具体 origins。手动操作先查后申请，可合并多个引擎；文本自动翻译、文档队列只查已有授权。 | 手动拒绝则显示权限错误、停止该操作；自动任务不会弹窗。见 `extension/lib/workspace/permission.ts:5–29`、`extension/entrypoints/workspace/text/use-translation.ts:119–130`、`extension/entrypoints/workspace/pages/text.tsx:191–202`、`extension/entrypoints/workspace/styles/try-box.tsx:59–72`、`extension/entrypoints/workspace/components/use-engine-access.ts:19–28`、`extension/entrypoints/workspace/docs/doc-actions.ts:20`、`extension/entrypoints/workspace/graphics/use-graphic-runner.tsx:62`、`extension/lib/workspace/doc-host.ts:43`、`extension/lib/workspace/doc-queue.ts:76`。 |
| 右键翻译图片，读取失败后用户点允许 | 先尝试直接读取、再从源 frame 读取。需要补权时仅申请图像 URL 的 `https://hostname/*`，可能是图片所在的 CDN；其他协议不走此申请。 | 拒绝或异常返回 false，保留受阻状态，不重试；用户仍可自行选本地图片。见 `extension/lib/workspace/image/handoff.ts:60–79`、`extension/lib/workspace/image/handoff.ts:99–128`、`extension/entrypoints/workspace/pages/image.tsx:143–169`。 |
| 设置 → GitHub 自动同步 → 登录 | 一组 `https://github.com/*`、`https://api.github.com/*`，用于设备登录及 Gist API。后续同步请求只复查同组授权。 | 初次拒绝抛 `PERMISSION`，不开始设备登录；后台缺权无法同步，设置可显示错误或重新登录。见 `extension/lib/backup/permissions.ts:7–28`、`extension/lib/sync/github-auth.ts:39–44`、`extension/lib/sync/gist-store.ts:33–42`、`extension/entrypoints/workspace/settings/sync-panel.tsx:53–73`。 |
| 设置 → 加密 Gist 备份 → 连接 | 一组 `https://api.github.com/*`、`https://gist.githubusercontent.com/*`。后者用于 API 内联内容截断时取经校验的原始文件。后续请求复查同组授权。 | 拒绝抛 `BackupError('PERMISSION')`，不连接；本地文件导出仍可用。见 `extension/lib/backup/permissions.ts:3–26`、`extension/lib/backup/gist.ts:48–59`、`extension/lib/backup/github.ts:160–168`、`extension/entrypoints/workspace/settings/gist-panel.tsx:103–106`。 |
| 确认恢复完整快照（本地导入 / Gist 解密预览） | 从 `backup.permissions.origins` 整组重请。验证器接受三个回环、具体 HTTPS、HTTPS 子域通配及 `https://*/*`；最多 2,000 项。它不会申请快照里记录的 API 权限名。 | 拒绝在写数据前抛错。以前授过全站的快照可再次申请全站，即使当前并未点输入开关。见 `extension/lib/settings/backup.ts:20–40`、`extension/lib/settings/backup.ts:124–130`、`extension/lib/settings/backup.ts:155–168`、`extension/entrypoints/workspace/settings/data-panel.tsx:61–62`、`extension/entrypoints/workspace/settings/data-panel.tsx:91`、`extension/entrypoints/workspace/settings/settings-form.tsx:489–495`。 |

**输入边界。** 具体 API host 是正常路径的描述。API 地址验证器检查协议与回环，但 HTTPS 分支没有排除解析后 hostname 中的星号；权限 helper 直接拼接该 host。这意味着异常 API 配置也可能构造通配请求；用户仍需同意。不能承诺“任何导入或填写的 API 地址都只会申请单域”。定向修法是仅接受具体 API 主机，检查规范化后的 hostname，并在导入、保存、测试、工作区保持同一校验。约 1–3 小时，常规 API 功能无损，UI 增加非法主机提示；隐私政策的正常目的地不变。见 `extension/lib/settings/schema.ts:178–196`、`extension/lib/provider/connection.ts:210–216`、`extension/lib/workspace/permission.ts:5–9`。

搜索也包括了 `origins:`、`{ origins }` 和 `optionalHostPermissions`。后者在项目自有源码中无命中。前者还包括快照比较与序列化（`extension/lib/backup/compare.ts:22`、`extension/lib/settings/backup.ts:39`、`extension/lib/settings/backup.ts:130`）、授权事件的函数参数（`extension/entrypoints/background.ts:355`）以及测试桩/断言，例如 `extension/tests/input-translate-permission.test.ts:21`、`extension/tests/full-backup.test.ts:276`、`extension/e2e/input-translate.spec.ts:263–268`。这些不新增发布版申请入口。未发现发布逻辑调用 `permissions.remove`；关闭功能与在 Chrome 中撤销既有 grant 是两个动作。

### 1.3 全仓库宽泛匹配字面量（确定事实）

搜索覆盖自有源码、隐藏的计划文件、测试、工具、文档及现有解包产物。下表按完整模式计数，避免将 `https://*/*` 的前缀又算作 `https://*/`。第三方安装依赖、Git 对象及旧版压缩包不作为本版权限依据；本版 Chrome ZIP 已与解包文件逐一核对。

| 字面量 | 出现位置与用途 |
| --- | --- |
| `https://*/` | `extension/wxt.config.ts:40` 为 optional host 上限；`artifacts/extension/chrome-mv3/manifest.json:1`、`dist/manifest.json:1`、`artifacts/extension/firefox-mv3/manifest.json:1` 原样生成。 |
| `https://*/*`（产品） | `extension/lib/input-translate/register.ts:4` 为动态注入 matches，`:6` 为浏览器授权 origin；`extension/lib/settings/backup.ts:23` 允许恢复快照中的全站 grant。对应产物 `dist/background.js:3`（恢复校验）、`dist/background.js:269`（动态匹配）、`dist/chunks/settings-5lLgAQXk.js:1`（设置授权）、`dist/chunks/settings-route-BEL1MR3i.js:191`（恢复校验）。两个浏览器的解包目录也有相同相对路径和行号。 |
| `https://*/*`（说明、测试、工具） | `PRIVACY.md:60` 为权限说明；`.plan/input-translate.md:11–12` 分别是授权和动态注册设计；`extension/tests/input-translate-permission.test.ts:19` 与 `extension/tests/input-translate-register.test.ts:40` 为断言；`extension/e2e/input-translate.spec.ts:211`、`:321` 预授测试权限，`:294`、`:313`、`:327` 核对申请或已授权状态；`extension/tools/live-translate-probe/run.mjs:77–78` 改写探针用 manifest。 |
| `http://*/*` | 仅 `extension/tools/live-translate-probe/run.mjs:77` 给本地探针副本授任意 HTTP；生产清单第 1 行只含三个 HTTP 回环主机。 |
| `<all_urls>`、`*://*/*` | 审查前的自有源码、文档和本版 Chrome 包都没有这两个字面量；完整发布声明见 `dist/manifest.json:1`。 |

**最大权限面一句话：用户同意全部可选授权后，扩展可凭六项 API 权限在 Chrome 允许访问的全部 HTTPS 站点及三个 HTTP 回环主机跨源请求、向获准页面注入脚本并读取或改写内容，另可通过用户手势临时访问其他合格标签页；输入监听实际只覆盖 HTTPS、HTTP localhost 和 127.0.0.1，DNR 实际只覆盖 3.2 的回环 POST。**

## 2. 深入审核提示的触发源

“存在”是对本地发布包的判定。“触发”专指用户转述的后台横幅。权限安装提示、运行时授权对话框、发布横幅和最终审核决定发生在不同阶段。

| 候选触发源 | 是否存在于本扩展 | 判定依据（文件:行）与对横幅的判断 | 置信度 |
| --- | --- | --- | --- |
| 1. 必需 `host_permissions` 硬编码任意公网主机 | 否；有三个具体回环主机 | `extension/wxt.config.ts:38`、`dist/manifest.json:1`。可排除“安装即索取所有 HTTPS”。**无法确定**“只要存在任意必需主机即显示横幅”是否也是后台规则。 | 清单确定；通用横幅条件未知 |
| **2. `optional_host_permissions` 中的全部 HTTPS** | **是，唯一宽泛 manifest 条目** | `extension/wxt.config.ts:40`、`dist/manifest.json:1`。这与 Google 明列的宽泛模式在 host 语义上相同，提交时即可见。**是，最可能的触发源**；公开规则未区分本横幅如何计入可选与必需主机。 | **高概率推断；非唯一归因证明** |
| 3. 运行时动态请求全部 HTTPS | 是 | `extension/lib/input-translate/register.ts:6`、`extension/lib/input-translate/permission.ts:19`、`extension/entrypoints/workspace/settings/settings-form.tsx:240–258`、`extension/lib/settings/backup.ts:159`。证明可能取得通配授权。**无法确定**后台是否扫描这些代码作为独立触发条件；发布时无需已有用户点击。 | 运行行为确定；独立触发未知 |
| 4. `declarativeNetRequestWithHostAccess` | 是 | `extension/wxt.config.ts:37`、`extension/lib/provider/local-request.ts:25–43`。这是需要现有 host grant 才能执行规则的 API 权限，本身不声明任何主机。**无法确定** CWS 是否把它单独计入此横幅。 | 能力确定；单独触发依据弱 |
| 5. `scripting` 与按需注入 | 是 | `extension/lib/inject.ts:128–148`、`extension/lib/input-translate/register.ts:16–25`。手动注入依靠 `activeTab` 或已准主机；可选监听还会持久注册。**无法确定**后台是否组合计分；`scripting` 本身不授予全站访问。 | 组合能力确定；独立触发依据弱 |
| 6. `tabs`、`cookies`、`history`、`webRequest`、`proxy`、`debugger`、`clipboardRead`、`nativeMessaging` | 否，八项均未声明 | `dist/manifest.json:1`、`extension/wxt.config.ts:37–40`。**否**。使用 `chrome.tabs.query`、工作区翻译历史、用户点击粘贴时的 Web Clipboard API、自建翻译代理模式，均不能据此认定申请了同名扩展权限。见 `extension/entrypoints/background.ts:307–309`、`extension/entrypoints/workspace/pages/text.tsx:168`、`extension/lib/provider/connection.ts:46–48`。 | 确定事实 |
| 7. 远程代码、混淆、WASM、数据披露 | 包内有压缩代码、WASM、远程 ONNX 模型及披露缺口；未发现远程 JS/WASM 执行链或专用混淆构建 | `extension/wxt.config.ts:11–14`、`:41–42`、`extension/lib/workspace/ocr/models.ts:13–26`、`PRIVACY.md:26–39`。它们可引出其他审核问题，没有证据把它们归为这条主机权限提示的直接原因。 | 文件事实确定；对实际审核时长的影响无法确定 |

官方依据限定在三点：Google 明列宽泛主机权限、敏感执行能力和代码规模/可读性会影响审核时间；Chrome 允许为运行时才知道的站点请求 optional host；DNR 与 activeTab 的浏览器授权语义并不揭示商店内部算法。[CWS 审核流程](https://developer.chrome.com/docs/webstore/review-process) · [Permissions API](https://developer.chrome.com/docs/extensions/reference/api/permissions) · [DNR 权限](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) · [activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab)

## 3. 可收紧项与代价

### 3.1 功能取舍

工时是熟悉本仓库的一名开发者完成实现、文案和针对性回归的粗估，不含商店等待时间。各方案独立比较。以下均未实施。

| 项目 / 改动 | 能减少的风险与审核影响 | 功能代价 | UI、隐私政策与估算 |
| --- | --- | --- | --- |
| **A1 · 手势触发**。复用现有右键划词，或新增点击/快捷键，通过 `activeTab + scripting.executeScript` 翻译当前字段；取消输入监听的全站申请、持久注册、已开标签补注入。迁移旧设置并处理恢复的通配 grant。 | 新用户无需为了输入翻译给全站权；可消除全站常驻监听。现有站点/API 等仍需要 manifest 可选上限，横幅仍可能出现。旧用户已给的 grant 不会因停用监听自动撤销；需说明如何撤销，避免误删其他功能依赖的单站访问。 | 用户不能在任意新页面直接连按三次空格。单靠划词只翻选区；若要保留整字段替换，需要新命令、聚焦字段/frame 处理与回归。 | 替换阅读设置、权限提示、快捷键/右键帮助、README、隐私政策 §2.1/§3。复用现有选区入口约 **4–8 小时**；保留整字段命令约 **8–16 小时**。 |
| **A2 · 首次使用再申请**。按“首次主动开启”理解，现已实现。若要提示更清楚，可在授权前解释“全 HTTPS、跨会话、适用 frame、整个字段、拒绝不启用”，说明关闭与撤权的区别，并标明恢复也可能重请。 | 未开启用户已无全站 grant。增加解释可减少误授权、审核员误读；相同 manifest 和同意后的实际访问范围仍在。 | 原三连空格功能完整。若“首次”指在任意网页第一次连按，未授权且页面没有监听器时无法捕获该手势；可提供一次明确的工具栏启用动作。 | 已有设置提示、拒绝和补授权文案，见 `extension/public/_locales/en/messages.json:835–846`。扩充 UI 与 §3 约 **1–3 小时**；增加工具栏引导约 **3–6 小时**。 |
| **A3 · 保留现有实现，提供权限理由** | 权限范围和可能的深入审核均保留。说明材料可以解释“为什么需要预先监听、何时索取、拒绝结果”，不能替代授权或保证加速。 | 全站三连空格、框架内输入、打开页面即时生效均保留。 | 无需改功能 UI；应修正 §3 权限用途，另修第 4 节列出的事实差异。准备说明和启用/拒绝截图约 **1–3 小时**。 |
| **B · 保留逐站自动翻译** | 弹窗已按一个实际 origin 请求；设置可将多个新规则的具体主机同批提交。只改成每域一次弹窗，对最大授权范围无收益。后台自动翻译必须同时满足站点规则和已有授权。 | 无功能牺牲；若把所有请求改成单次 `activeTab`，今后重新访问时的无人值守翻译将失效。 | 逻辑 **0 小时**；将“始终翻译此站也索取全 HTTPS”纠正为逐站，更新 §3/说明约 **0.5–1 小时**。调用点见 1.2。 |
| **C · DNR 可进一步限到已配置的具体回环 endpoint，或取消本机兼容处理** | 当前规则跨三个回环名和任意端口，已限制协议、路径、方法、资源类型及发起方。按实际配置生成会话规则可再缩小端口/主机；API 权限和 HTTPS 通配仍在。删除 DNR 才会减少一个必需 API 权限。 | 精确规则需处理多服务、多端口和切换，正确实现后应保留兼容性。删除后，接受扩展 Origin 的服务仍可用；拒绝它的本机服务会连接失败。远程 API 的自定义头不依赖 DNR。 | 精确化约 **3–6 小时**，更新 §3；删除约 **2–4 小时**，同步改本机服务设置帮助、连接失败提示及 §3。 |
| **D · 静态资源或内容脚本** | WAR 和静态 matches 已为空，继续删减没有收益。动态输入脚本的范围才是 A 的取舍；若把 `allFrames` 改为仅顶层，可减少子框监听，但全 HTTPS 主机范围相同。 | 仅顶层会使嵌入式编辑器/iframe 内的三连空格失效。 | 静态项 **0 小时**。若选仅顶层，同时调整注册和已开标签注入，写明框架限制并回归，约 **2–4 小时**。证据 `extension/lib/input-translate/register.ts:16–41`。 |
| **若目标是从 manifest 删除全部 HTTPS 通配** | 按固定白名单声明可选 HTTPS 服务/站点（如保留 GitHub，则列其具体主机）。所有受影响的申请、设置校验及旧备份恢复也需适配。这样才从新包移除无限 HTTPS 的声明上限；必需回环仍可能触发通用提示。 | 任意自建 HTTPS API、任意站点持久自动翻译、全站输入监听、站点规则检查或图片源补权都将受限；手动页面操作仍可使用 `activeTab`，跨域图片可能需用户本地选图。已有快照可能包含新版本不能申请的主机。 | 提供商、站点、输入、图片、导入/恢复 UI 与 §2/§3 均要改；含迁移及权限定向回归约 **16–32 小时**。仅把 `https://*/` 改写为 `https://*/*` 的收益为零。 |
| **E · 校正审核与隐私材料** | 区分按站点索取与全站索取、OCR 引擎与模型、普通同步与加密备份，避免审核员从文案得出和包内行为相反的结论。此举不改变权限或云端可读性。 | 无功能损失。 | 同步修改 §2/§3、设置中的同步提示、README 和后台对应说明，约 **2–4 小时**。八项短句见 3.3。 |
| **独立数据风险 · 自动同步排除凭据** | 若要阻止今后将 API key/自定义认证头明文写入 secret Gist，最小范围是同步时去除这些字段，下载历史格式时保护本机凭据，并处理已有云端条目。此项不影响主机权限横幅。 | 新设备需单独配置 key 和 headers。若仍要跨设备携带凭据，需另行设计端侧加密、解锁与迁移。 | 去除字段、兼容旧格式及回归约 **6–12 小时**，不含逐账户清理或轮换。需更新同步界面、README 和 §2.2/§2.3；详见 4.2。 |

### 3.2 DNR 的唯一实际规则（确定事实）

`extension/lib/provider/local-request.ts:3–4`、`:17–45`、`:54–58` 与 `dist/background.js:273` 显示，只有要发往匹配端点的请求才首次安装规则。调用 `updateSessionRules` 先移除同 ID 再添加 **11434**，priority 1。未发现发布逻辑调用 `updateDynamicRules` 或声明静态规则。条件同时要求：

- `regexFilter` 为 `^http://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?/v1/chat/completions$`，区分大小写。只匹配三个固定主机的 HTTP、可选端口和完整路径，带查询串或路径后缀都不匹配。
- `initiatorDomains` 来自 `new URL(chrome.runtime.getURL('/')).hostname`，`requestMethods: ['post']`，`resourceTypes: ['xmlhttprequest']`。
- 唯一动作为 `modifyHeaders` 删除请求头 `Origin`。规则安装后适用于这些固定回环条件，**不绑定当前选择的那一个 host:port**，也没有公网通配或“全部已授权 HTTPS 站点”规则。用例见 `extension/tests/local-request.test.ts:49–53`。

用途是兼容会拒绝扩展 Origin 的本地模型服务。给用户配置的 API 加 `Authorization` 和自定义 header 使用普通 fetch 请求头；代码在 `extension/lib/settings/schema.ts:398–404`、`extension/lib/provider/index.ts:110–116`、`extension/lib/workspace/chat.ts:119–122`。把 DNR 向审核员解释为“给任意 API 加自定义头”会同时写错用途和范围。

### 3.3 八项英文权限理由的准备度

仓库内可核对的既有英文材料是 `PRIVACY.md:49–60`；`docs/design/chrome-store/上传说明.md:3–15` 是配图说明。后台已经填了什么，**无法从这里验证**。下表给出可单独使用的短句；[英文审核答复](./review-notes.md) 另列完整数据流和恢复例外。Google 要求按实际用途逐项说明所需权限。[CWS 隐私字段说明](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)

| 项目 | 既有说法的判断 | 可用的英文理由 |
| --- | --- | --- |
| `storage` | §3 已说出保存哪些数据；补充 worker 和 UI 跨会话共用、复用翻译的目的。见 `extension/lib/settings/storage.ts:33–55`、`extension/lib/cache/index.ts:119–129`。 | The worker, popup and page scripts need shared access to the user's translation preferences and provider settings across sessions. Caching translations in the browser avoids sending the same text again. |
| `alarms` | §3 所称“定时清缓存”与实现不符。只有可选 GitHub 同步每 5 分钟调度；缓存由读写淘汰。见 `extension/entrypoints/background.ts:120–123`、`extension/lib/sync/cloud-sync.ts:14`、`:271–275`、`extension/lib/cache/index.ts:83–93`、`:124–129`。 | An alarm wakes the worker to reconcile the user's translation settings and saved items with GitHub while the settings page is closed. The alarm is cleared when sync is off. |
| `contextMenus` | §3 只列了两个菜单名；缺少使用场景以及为何需要点击事件提供的内容。见 `extension/lib/context-menu.ts:37–40`、`extension/entrypoints/background.ts:154–169`。 | Right-clicking lets the user translate a particular selection or image in place. The menu event identifies the chosen content and its frame. |
| `activeTab` | §3 主要描述“临时访问”机制；需说明当前页读内容、显示结果和避免持久授权。见 `extension/entrypoints/popup/use-popup.ts:51–64`、`extension/entrypoints/background.ts:419–445`。 | The toolbar, shortcut and menu actions need temporary access to read the chosen page content and show its translation. This lets manual page translation work without a persistent site grant. |
| `scripting` | §3 只说“按需注入”，漏了弹窗状态和动态持久注册。见 `extension/lib/inject.ts:128–148`、`extension/lib/input-translate/register.ts:16–25`。 | We inject the packaged page translator and CSS into the chosen tab to display and restore translations. We also use this API to register the separate input listener after the user enables it. |
| `declarativeNetRequestWithHostAccess` | §3 的本机 POST 和删 Origin 已准确。可加上扩展发起和精确路径，见 3.2。 | Some local models reject the browser's Origin header. A session rule removes it for the extension's own HTTP POST fetches to the loopback chat-completions endpoint. |
| 三个 HTTP loopback 主机 | §3 给了用户目的和实例，足以解释。见 `extension/lib/settings/schema.ts:187–196`、`extension/lib/provider/presets.ts:88`。 | These three loopback names let the user translate with an HTTP model server running on their own machine, including one listening on a custom port. |
| 可选全部 HTTPS | §3 的“only”错误；混淆了按域使用与一次授全站，也漏了 API、图片、GitHub 和恢复。设置页已有拒绝提示，见 `extension/public/_locales/en/messages.json:835–846`。 | The optional HTTPS declaration covers providers and sites users choose at runtime. All-HTTPS access is not granted at install: the user requests it separately by enabling input translation so the extension can detect triple-Space before a toolbar click. If the user declines, input translation is not enabled. |

## 4. 非权限审核因素

### 4.1 远程代码、WASM 与产物可读性

| 检查项 | 核查结果与证据 |
| --- | --- |
| JS 执行与动态导入 | 对自有源码及发布 JS/MJS/HTML 搜索了 `eval(`、`new Function`、`Function(`、变量 `import(`、创建 script、远程 src、CDN 和 `executeScript`。未发现产品将远端响应、配置、用户文本或 URL 作为 JS 执行。页面翻译使用本地文件及打包函数，见 `extension/lib/inject.ts:5–6`、`:52`、`:132`、`:146`、`:283`；图片分支的 URL 是本地函数 fetch 的图片参数，见 `extension/lib/workspace/image/handoff.ts:76–92`。工作区路由 import 指向固定本地模块，见 `extension/entrypoints/workspace/routes.tsx:38–120`。 |
| 不能简单报告“零命中”的依赖代码 | 没找到直接的 `eval(` 或 `new Function`，但 PDF 依赖有固定字符串的 `Function("return this")` 全局对象回退（`dist/chunks/pdf-DhriXF0b.js:1`、`dist/assets/pdf.worker.min-B5Yc7dP4.mjs:24`）。PDF.js 含 worker URL 包装、变量 import 和图像解码 fallback（`dist/chunks/pdf-DhriXF0b.js:3`、`:47`、上述 PDF worker 第 24 行）；产品将 worker 指向包内资源，打开本地 PDF 时传入 bytes，无远程 worker/解码器基址配置（`extension/lib/workspace/doc-pdf.ts:91–109`、`extension/lib/workspace/doc-pdf-scan.ts:46–52`）。ORT 有通用 `import(e)`，React Router 有 `import(e.module)`，React DOM 有创建 script 节点的资源辅助代码，分别见 `dist/assets/worker-CWqJy304.js:7–8`、`dist/chunks/workspace-DiuHcRNk.js:13`、`dist/tap-translate.js:108`、`dist/chunks/settings-route-BEL1MR3i.js:57`。未发现自有入口把远程 src 交给这些路径，未发现生产 HTML 的远程 script 标签或 JS/WASM CDN 加载配置。 |
| WASM 包装与交付 | 两个解包目录均有 `assets/ort-wasm-simd-threaded-qh98TCA_.wasm`，**14,848,852 字节（约 14.16 MiB）**，ZIP 同字节。来源为 `extension/lib/workspace/ocr/worker.ts:4–11` 的 npm WASM 资源导入；worker 配置本地 URL、单线程、关闭 proxy，构建后实际绑定见 `dist/assets/worker-CWqJy304.js:7–8`。WASM 由扩展源在需要时加载；未发现从互联网下载 JS/WASM 的产品路径。CSP 是扩展页级能力；PDF.js 也含本地编译 PDF 计算函数为 WASM 的分支（`dist/assets/pdf.worker.min-B5Yc7dP4.mjs:27`），不能承诺只有 OCR 代码能用它。 |
| OCR 运行时下载 | **确实有下载，内容是 ONNX 模型。** 检测模型 9,880,512 字节、识别模型 21,159,378 字节，共 31,039,890 字节。两个 Hugging Face URL 均固定到 revision，在用户同意下载后核对长度与 SHA-256，再存 Cache Storage；请求使用 `credentials: omit`、`no-referrer`。worker 用已知的 det/rec 模型字节创建本地推理会话。见 `extension/lib/workspace/ocr/models.ts:13–26`、`:83–105`、`:109–132`、`extension/lib/workspace/ocr/worker.ts:27–35`、`extension/entrypoints/workspace/graphics/use-ocr-models.tsx:27–41`、`:75`、`dist/chunks/EmptyState-s-YlrxcG.js:1`。哈希固定下载内容；不能据此替 Google 判定 ONNX 计算图的政策分类。审核材料应明示下载内容、来源、固定用途和执行引擎。[MV3 远程逻辑要求](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements) · [Chrome 的远程托管代码说明](https://developer.chrome.com/docs/extensions/develop/migrate/remote-hosted-code) |
| minify / 混淆 | 是生产压缩。许多局部函数和变量已缩短，无法靠产物恢复原函数名；API 名、错误字符串、资源路径与会话规则仍可直接读。例见 `dist/background.js:269`、`:273`、`dist/assets/worker-CWqJy304.js:7–8`。项目用 `wxt build/zip`（`extension/package.json:12–15`），Vite 配置仅自定义缓存和 CSS 插件（`extension/wxt.config.ts:11–14`）。本机安装的 Vite 客户端默认 esbuild 压缩与标识符缩短见 `extension/node_modules/vite/dist/node/chunks/dep-BK3b2jBa.js:65408`、`:19405`。未发现专门的混淆器配置或加密载荷。可准备同版 TypeScript、锁文件及构建命令，方便解释打包的 PDF.js/ORT/React。[CWS 关于代码量和压缩的说明](https://developer.chrome.com/docs/webstore/review-process) |
| 内容脚本按需性 | 页面/划词主入口为 unlisted；打开已配置且未禁用的弹窗时，为查询状态就可能注入，并非只有点击“翻译”才注入。右键/快捷键按目标注入，已授权的自动翻译站点在导航后按规则注入。见 `extension/entrypoints/popup/use-popup.ts:51–64`、`:78–87`、`extension/entrypoints/background.ts:154–175`、`:394–431`。输入翻译是明确例外：开启后 `document_idle`、`allFrames: true`、`persistAcrossSessions: true`，并补注入已打开的匹配页；关闭时注销，已加载监听器读取开关后跳过处理。见 `extension/lib/input-translate/register.ts:10–25`、`:35–52`、`extension/entrypoints/background.ts:115–132`、`extension/entrypoints/input-translate.ts:71–84`、`extension/lib/input-translate/controller.ts:100–131`。不能对外笼统宣称“从不常驻”。 |
| 单一用途 | “通过用户配置的 API 翻译用户选择的内容”与实际入口一致。图片/文档识别用于提取待译文字；术语库、样式、收藏、历史以及用户自选同步/备份是翻译工作的配套功能。manifest 英文描述仅写网页翻译，可在商店单一用途说明中涵盖工作区和可选数据功能。见 `extension/public/_locales/en/messages.json:11–12`、`README.md:31–37`、`extension/entrypoints/workspace/routes.tsx:54–110`。无法从代码确认后台实际填写了哪句话。[CWS 单一用途说明](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) |

### 4.2 实际数据流、表单类别与 PRIVACY.md

**判定：Website content 与 Authentication information 两项都有直接依据；仅说明这两类会漏掉 GitHub 账号标识。** 源码没有后台勾选快照。可选 GitHub 同步和备份还读取并使用用户名或账号 ID，应按 **Personally identifiable information** 披露这项用途（`extension/lib/sync/gist-store.ts:53–56`、`extension/lib/backup/github.ts:8`、`extension/lib/backup/gist.ts:48–62`）。站点规则、被选图片的来源 URL、备份内主机清单涉及域名或 URL，应写清来源、使用与保存方式；不能从这些数据推导出采集一份全量浏览历史。三连空格监听本地手势，未发现上传键序列的代码。Google 的 FAQ 将用户名、账号标识、网页资源及与之交互的域名列为用户数据，且要求说明仅本地处理的数据。[CWS 用户数据 FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) · [CWS 隐私字段与政策一致性](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)

| 数据 / 目的地 | 源码事实 | 隐私政策覆盖与所需修正 |
| --- | --- | --- |
| 页面、选区、输入框、工作区文本 → 翻译服务 | 直接向配置的 API base 加 `/chat/completions` POST，携带所需文本、提示词和请求凭据。对比模式可向多个选定的配置发送同一文本；启用自动翻译的页面和已有授权的工作区输入也可自动发送。输入框只在手势完成时取整字段，排除 password、禁用及只读原生输入框。见 `extension/lib/provider/index.ts:41–45`、`:110–116`、`extension/lib/workspace/chat.ts:96–122`、`extension/entrypoints/workspace/text/use-translation.ts:148–155`、`:187–197`、`extension/entrypoints/background.ts:394–415`、`extension/lib/input-translate/controller.ts:123–131`、`extension/lib/input-translate/editable.ts:9`、`:72–80`。 | `PRIVACY.md:17–22` 已写第三方 API 和本地缓存。第 21 行“only text you actively trigger”易被理解为每次都需点击；应写明授权规则自动触发、工作区输入与多引擎情况。未发现通往开发者翻译中继、分析或遥测的产品请求。服务端实际运营与日志不在本地代码的可验证范围。 |
| API Key、自定义头、Chrome Sync | Chrome 中持久 key 在 `storage.local`，会话 key 在 `storage.session`；headers 在 local。非秘密偏好和部分配置（含活动端点）走 `storage.sync`，浏览器开启同步时可跨设备。认证头由扩展 fetch 添加。见 `extension/lib/settings/storage.ts:14–55`、`:273–298`、`extension/lib/settings/schema.ts:398–404`。 | `PRIVACY.md:26` 已提凭据和请求，需指明 GitHub 例外。`PRIVACY.md:41–43` 的“只在本机”应注明浏览器同步。不能承诺所有 API key 永远只在本机。 |
| GitHub 登录、自动同步 → 用户的 secret Gist | OAuth 设备登录使用 gist scope，token 和登录名存 local。Gist 以 `public:false` 创建，普通 JSON 写入服务、模型、自定义站点内容规则、样式、术语和收藏（可含原文译文）。保存的 provider key 及自定义 headers 明文同步；会话 key 本身省略，但服务配置和 headers 仍可上传。自动同步排除文档与翻译历史。见 `extension/lib/sync/github-auth.ts:4–6`、`:64–73`、`extension/lib/sync/cloud-sync.ts:56–62`、`:162–165`、`:282–289`、`extension/lib/sync/items.ts:16–27`、`extension/lib/sync/workspace-items.ts:26`、`extension/lib/sync/gist-store.ts:53–56`、`:77`、`:108–112`。 | `PRIVACY.md:28–35` 已明示明文与同步类别，需补 OAuth token、账号标识、存储位置、secret Gist 链接可读性，区分“key 不同步”和“服务不同步”。`README.md:9`、`:112` 和 `extension/public/_locales/en/messages.json:593`、`:848` 也需对齐实现。**持链接者可读取有效凭据是实质风险，披露不能消除。** 若要消除新上传的暴露，可对自动同步排除 key 和所有可能含凭据的自定义头，或先在端侧加密；前者需各设备重新配置，后者增加密钥管理。既有 Gist 及版本历史需另行处置和轮换已暴露凭据。无法从这里确认任何真实账户或泄露事件。[GitHub 对 secret Gist 可见性与历史的说明](https://docs.github.com/en/get-started/writing-on-github/editing-and-sharing-content-with-gists/creating-gists) · [CWS 安全处理与认证信息 FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) |
| Gist 加密整包备份与本地文件 | 独立于自动同步。用户提供的 GitHub token 用于 GitHub API，备份口令在本地派生加密密钥。备份会话使用 session 存储或页面内存。整包可含凭据（包括当前会话 key）、缓存、权限清单、翻译历史、文档记录/段落、收藏等，无图像 blob。备份负载在上传前由 PBKDF2 派生密钥，以 AES-256-GCM 加密；本地文件导出为明文。见 `extension/lib/backup/gist.ts:48–62`、`:123–134`、`extension/lib/backup/crypto.ts:47–50`、`:74–96`、`extension/lib/backup/github.ts:8–14`、`:88–90`、`extension/lib/settings/backup.ts:107–130`、`extension/lib/workspace/snapshot.ts:14`、`:57–65`、`README.md:120`。 | `PRIVACY.md:33–35` 有加密概述；应列出完整备份包含历史和文档文本，补充备份 token/口令如何使用与保存，以及本地明文导出。不能把“历史及文档不参与自动同步”延伸到整包备份。 |
| 图片、扫描 PDF、OCR 模型 | 图像像素在本机 worker 识别；翻译请求带识别出的文字。右键取图可能向图像来源 GET，必要时在原 frame 依浏览器规则附带凭据；下载模型向 Hugging Face 发取文件请求，未附图像或待译文字。见 `extension/lib/workspace/ocr/worker.ts:41–48`、`extension/lib/workspace/image/translate.ts:54–64`、`extension/lib/workspace/doc-pdf-scan.ts:46–62`、`extension/lib/workspace/image/handoff.ts:60–81`、`extension/lib/workspace/ocr/models.ts:87–105`。 | `PRIVACY.md:39` 的本机 OCR、像素不上传与代码相符；“OCR model ... bundled”不准确。应改为“WASM 引擎随包、两个 ONNX 模型按需下载并校验”，写明模型下载与从源站取图的网络目的。 |
| 朗读与其他本地处理 | 用户可把选定工作区文字交给浏览器的 speech synthesis，依语言选择 voice，没有限制 `localService`；具体语音引擎是否联网无法由扩展保证。右键图像源 URL、tab/frame 在 session（不可用时 local）暂存，读取时删除，并检查两分钟有效期。见 `extension/lib/workspace/speech.ts:45–70`、`extension/entrypoints/workspace/pages/text.tsx:183`、`extension/lib/workspace/image/handoff.ts:7–38`。 | `PRIVACY.md:5–7`、`:37–47` 未专门说明语音服务和图片地址暂存。将“只发往用户配置接口”限定于**翻译请求**，并保留同步、备份、语音及取图各自的说明。 |

**材料准备度小结。** `PRIVACY.md` 已覆盖核心内容、凭据、GitHub 及 OCR 四大主题，但还不足以作为当前版本的完整行为说明。优先校正 §2.1–2.5 和 §3，再统一 README、设置提示与后台披露。特别应将“开发者不接收”与“所选提供商、GitHub 等第三方按用户操作接收”同时写明，避免 §2.6 和 Limited Use 段落中的绝对措辞掩盖已说明的数据传送（`PRIVACY.md:47`、`:83`）。这些是对公开材料的修改方案，本次未修改隐私政策或产品。

## 结论

**可保留现有权限提交；这条“可能深入审核”提示本身无需修复。** 最可信的来源是 manifest 的可选 `https://*/`；输入框持久监听解释了为什么运行时会一次授予全部 HTTPS。保留时，准备[英文审核答复](./review-notes.md)、初始关闭 → 保存 → 拒绝/允许的演示、逐站自动翻译示例、DNR 条件、包内 WASM 路径和两个模型的下载校验信息；将公开披露修正到与实装一致，并单独处理明文同步凭据风险。要收紧**实际授权**，最小功能方案是复用显式选区翻译、移除输入监听并同步约束历史恢复和异常 API 主机。要收紧**声明上限**，则需限定所有依赖任意 HTTPS 主机的功能并迁移旧授权流程。后台是否采用通用主机提示、是否实质转入深入审核、改后是否消失，均无法从这里验证。
