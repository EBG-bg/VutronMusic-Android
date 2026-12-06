# 平台音乐库修复与前端交接（2026-12-04）

接续 `PLATFORM_LIBRARY_HANDOFF.md`。修复阶段只修改原生、插件协议、类型与 Store；既有 16 份前端/文案改动逐文件保留。2026-12-05 按用户要求将当前源码与本文同步至 `handoff/platform-fixes-20261205` 供前端接手，不升版本、不生成 APK、不合并主分支或发布，前端完成后再统一构建。下文 `src/` 均相对 `apps/android-vutron/`。

2026-12-06 已合入前端主补丁及增量补丁：音乐库布局、Bilibili 封面与查询状态、电台分类、整合歌单排序、按需展开的退出诊断及三语错误提示已接入。源码与接口状态见下文；UI、真实账号和设备行为仍未在本轮验收。

## 1. 已处理的后端问题与证据边界

2026-12-05 追加的底层请求取消、短期歌单复用和缓存调度接口见 [音乐库读取与缓存交接](LIBRARY_READ_CACHE_HANDOFF.md)。原有关闭/挂起 Store 方法继续兼容；新交接补充其实际取消行为与错误码。

| 问题 | 修改 | 当前证据 |
| --- | --- | --- |
| 电台有目录、打不开节目 | `NeteaseApi.radioDetail()` 读取当前接口的 `data`，兼容旧 `djRadio`，校验电台 ID | 匿名真实接口返回的详情字段是 `data`；推荐、详情、节目接口均返回 200。尚未验证用户账号或 Android 节目播放 |
| Bilibili 音频 CDN 拒绝 | Web UA、对应视频页 Referer；优先普通 CDN；仅音频代理使用必要请求头 | 同一公开视频的 3 个 CDN：原请求 403，修改后 206，可读取 1024 字节 MP4 文件头。不是完整解码或手机播放验收 |
| Bilibili 扫码完成兼容 | 兼容字符串/数组 `set-cookie`；仅缺少必要 Cookie 时从可信完成 URL 本地解析账号，不跟随该 URL | 生成二维码 200、未扫码轮询 801；真实扫码确认、私密收藏尚未验证 |
| 离页后卡住/旧请求回写 | Bilibili 与电台增加请求代号失效、底层读取取消和 loading 释放；会话读取合并相同并发请求 | 类型和构建通过；前端已接入关闭/挂起入口及 Store 查询状态，未完成设备验收 |
| 其它插件共用的取流问题 | 修复压缩响应解析；流转发不再受固定 15 分钟总时限限制；允许最多 3 次同源跳转，保留 Range 和授权头 | 代码审阅、JS 语法与 Java 编译通过。未连接 Emby/Jellyfin/Navidrome 用户服务器 |
| 支付/敏感页面时整个应用退出 | 悬浮歌词尊重系统隐藏，不再每两秒重交窗口布局；接管 WebView renderer 丢失并延迟重建 Activity；新增系统退出原因读取 | 未接设备、无崩溃日志。这是已知风险路径的处理，不能宣称 HyperOS 实际故障已根治 |

仅 MediaPlayer 准备超时不再直接熔断全局网络；插件会先读取本机代理诊断并有限尝试备用 CDN。代理明确报告 DNS、连接超时或网络不可达时停止备用重试并上报离线；HTTP 拒绝不等同断网。代理连接 5 秒、首次出数据总预算 8 秒（重定向共享）、停滞读取 20 秒，不限制正常音轨总时长。

## 2. 整合歌单：歌曲排序与歌单目录排序

文件：`src/platform/mixedPlaylistTypes.ts`、`src/stores/domains/mixedLibrary.ts`，均由 `androidShell` 暴露。

```ts
type VutronMixedTrackSort = 'custom' | 'title' | 'artist' | 'album' | 'duration' | 'added' | 'source'
await store.setMixedTrackSort(mode, descending?)
// 使用当前 selectedMixedPlaylist 的 id/revision，返回 VutronMixedMutationResult。
// 底层也可传 manageMixedPlaylist({action:'sort', playlistId, expectedRevision, sortMode, descending?})。
```

- `selectedMixedPlaylist.sortMode` / `sortDescending` 为可选字段，旧资料按 `custom/false`。原生对完整曲目排序后才分页；点播队列采用相同顺序。
- 自动排序仅改变展示/点播顺序，保留已有自定义条目顺序；切回 `custom` 即恢复。`reorder` 成功会切回自定义。相同设置返回 `changed:false`，不改 revision、不重复写盘。
- UI 进入拖动时先明确切回自定义并加载完整列表，再建立可放弃的草稿；不能把当前自动排序页直接当成保存过的自定义。保存仍需完整 `entryIds`，取消不调用 `reorder`，不要只重排当前 80 项。
- 状态复用 `mixedMutationBusy/mixedTracksLoading/mixedError`；冲突 `MIXED_CONFLICT` 应刷新后重试。已写成功但回读失败时显示刷新失败，不能重新提交同一修改。
- **歌单目录本身**的名称/创建时间/最近播放/自定义排序可复用 `src/composables/playlistOrdering.ts`，scope 为 `mixed:device`、key 为歌单 `id`；成功点播已记录最近播放。不把目录排序和歌曲排序混用。
- 每歌单歌曲排序、目录 `mixed:device` 配置已纳入原有备份白名单；不新增独立备份开关。前端按需复用/补充三语排序标签和当前选中状态。

## 3. Bilibili：查询状态、关闭与加载

文件：`src/stores/domains/bilibiliLibrary.ts`。

- 新增 `bilibiliOwnerId: string`、`bilibiliVisibility: 'all'|'public'|'private'`：表示**上一次成功加载**的收藏夹目录条件。输入框可以保留草稿，但标题/筛选高亮必须与已显示的数据一致；失败不要把旧内容标为新条件。
- `closeBilibiliFavorite(): void`：关闭收藏夹并使旧详情/分 P 响应失效，清理相应列表、分页和 loading。替换 `handleBack/goRoot/inspectOwnerFavorites/returnToOwnFavorites` 中逐项清 Store 字段的写法。
- `suspendBilibiliRequests(): void`：离开库页使未完成读取失效并释放 loading，保留已读内容和账号，不停止音频。当前还通过 read scope 取消本作用域的底层读取；旧桥仅丢弃过期结果，取消范围与限制见音乐库读取交接。
- `androidShell` 已在一级页或来源切换时调用 suspend。组件仍负责关闭二维码定时器和子页/抽屉生命周期；不要让缓存的隐藏组件继续轮询/自动拉页。
- `refreshBilibiliSession(verify?)` 合并会话读取；无参数只读本机概览，主动核验才传 `true`。不要在所有页面同时 mount 时重复核验服务器会话。已有重复收藏夹请求会去重。
- Bilibili 的在线能力由 `manualLocalOnly`、`networkConnected` 和来源 enabled 决定；不能因为未登录网易云触发自动本地模式就禁用 Bilibili。现有 `localOnly` prop 的传入语义需前端核对。
- `callMusicPlugin` 原生 reject 现在附 `code`；Store 也兼容旧 `[BILIBILI_…]` 前缀。保留 `bilibiliError` 到已有本地化映射，未知错误显示可重试的通用失败，不将技术信息铺满页面。

## 4. 电台：用同一份状态驱动标签与数据

文件：`src/stores/domains/neteaseRadio.ts`。

- 新增 `radioListKind: VutronRadioListKind`、`radioKeywords: string`、`radioAscending: boolean`，对应最后成功载入的目录/节目顺序。前端已改为绑定这些 Store 状态，避免重新进入时将标签重置为 subscribed 而保留旧内容。
- 绑定以上 Store 状态；未完成的切换可以显示 loading，失败后保持旧数据及其标签。翻页只沿成功请求的查询条件继续。
- `closeNeteaseRadio(): void` 统一清详情及分页并使旧节目响应失效；替换逐项清 `selectedRadio/radioPrograms`。
- `suspendNeteaseRadioRequests(): void` 取消目录与节目读取、释放 loading，保留当前结果，不触碰订阅和播放。一级切换及子页面生命周期均已接入。
- 新错误 `RADIO_RESPONSE_INVALID` 表示服务端详情结构异常，已补三语“电台资料读取失败，请重试”，与“参数错误”区分。已有 `RADIO_LOGIN_REQUIRED/RADIO_OFFLINE` gate 失败也会写 `radioError`。
- 播放继续传完整 `program.track`，不是节目 ID；付费/失效节目不承诺可播放，不改为同名音乐匹配。

## 5. 崩溃诊断接口

类型：`src/platform/vutronPlugin.ts`；实现：`VutronMusicPlugin.java`、`ProcessExitDiagnostics.java`。

```ts
await vutronPlugin.getProcessExitDiagnostics?.({ limit: 5 })
// limit 默认 5，原生约束 1..10。
// { supported, entries, lastRendererExit?: {timestamp, crashed, priority} }
// entries: { timestamp, reasonCode, reason, status, importance, pssKb, rssKb, mainProcess }[]
```

`reason` 为 `crash|native_crash|anr|low_memory|signal|user_requested|permission_change|other`。timestamp 是 Unix 毫秒，pssKb/rssKb 是系统记录值，不是实时内存测量。`supported:false` 表示系统退出历史不可用；`entries:[]` 表示没有可读记录，不能解释成没有发生故障。旧 Android 仍可能有 `lastRendererExit`。

前端可在故障详情增加“最近退出原因”，仅用户展开时读取；加载/错误由调用方管理，失败码 `PROCESS_EXIT_UNAVAILABLE`。只返回结构化原因与时间/数值，不含 Cookie、URL 或原始日志；无需备份。新的 UI 文案补简中/繁中/英文。支付页面问题仍需用户再次触发后读取记录或 ADB，不能在更新说明中写成已实机解决。

## 6. 前端集成范围与验证边界

相关布局、排序和状态接线已由前端补丁合入，下列约定继续作为后续验证范围。未独立核验前端的设计调研，也不能将合入或构建通过表述为 UI/设备验收通过：

1. Bilibili 收藏夹封面限制合理比例/最大高度，与既有歌单组件一致；收藏夹详情无封面时原生插件已用首条封面兜底。压缩顶部账号和动作区，保留一个主要收藏入口，避免同页三处进入相同位置；同时兼顾窄屏、大字号、横屏。
2. 整合歌单目录排序、歌曲完整排序、拖动草稿保存/放弃接入；共享播放队列、备份、返回逻辑需保持一致。
3. 电台推荐/订阅/搜索标签与 Store 状态绑定；Bilibili 查询 UID/筛选条件与 Store 状态绑定；关闭子页调用专用 close action。
4. 按用户要求先搜索成熟音乐库布局案例，结合当前组件比较取舍，再修改 UI。不要混用 Android 默认选择器，不新增没有必要的说明或重复按钮。

前端交接后重点按用户要求检查：推荐电台→详情→退出重进；搜索他人收藏→切一级页→返回点开；请求未结束就返回；扫码确认/失败/取消；自定义排序→自动排序→恢复；大歌单排序分页及播放顺序；封面窄屏与大字号。是否追加自动化测试依本次用户指令，不把这些建议当成已跑结果。

## 7. 本轮实际验证与交付状态

2026-12-04 后端修复阶段：JS 语法、Vue/TS 类型、Vite build、Capacitor sync、`:app:compileReleaseJavaWithJavac --offline --no-daemon --console=plain -PvutronEdition=personal` 均通过。Web 与原生编译资源保持当前已交付版本身份；该阶段没有执行 assemble/sign、单元测试、Playwright 或真机验证，也没有新增/修改测试文件。

2026-12-06 前端增量合入后：类型检查、Vite build（416 modules）和 Capacitor 同步通过，42 份 Web 资源一致；前端提供的测试文件已合入但未运行，原生编译未重跑，没有生成新 APK。缺失真实 helper 时的备用测试实现限制见音乐库读取交接，不将其他模型的结果当作本轮实测。

2026-12-06 后续本机测试与打包：确认桌面两份补丁已包含在 `537342a`，没有重复应用或覆盖源码。修复三份旧测试装载器的真实读取作用域依赖、移除两份接口不一致的备用 helper，并按已合入的分页恢复行为更新和加强断言。前端行为 344、共享核心 16、契约 3、运行时 98（宿主 Node 26.4.0）、原生单元测试 436 均通过且无跳过；类型、Web、Capacitor 同步、签名 Release 构建和 APK 身份/资源核验完成。此结果更新上一段的待测试/待打包状态，不代表浏览器、远端 CI 或设备通过。

上表的真实匿名接口探查不等于账号端到端验收。Bilibili 真实登录/私密收藏、Android 音频解码、HyperOS 敏感页面，以及 Emby/Jellyfin/Navidrome 的服务器兼容性仍待相应环境验证。源码继续保留在交接分支；后续前端或业务源码变化需重新按当次授权验证、构建和同步，不能沿用本轮安装包作为修改后的结果。
