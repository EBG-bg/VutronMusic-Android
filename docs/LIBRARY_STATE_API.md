# 音乐库排序、查询状态与退出诊断

平台入口见[平台音乐库与更新接口](PLATFORM_LIBRARY_API.md)。取消请求、歌单复用与缓存调度见[音乐库读取与缓存接口](LIBRARY_READ_CACHE_API.md)。

## 1. 读取与播放行为

| 场景 | 行为 |
| --- | --- |
| 电台详情 | `NeteaseApi.radioDetail()` 从 `data` 读取详情，兼容旧字段 `djRadio`，并校验电台 ID |
| Bilibili 音频 | 使用 Web UA 和对应视频页 Referer。优先采用可用的高码率 AAC 音轨，同一音轨内优先直连，最多返回 3 个不同的地址 |
| Bilibili 扫码 | 兼容字符串和数组形式的 `set-cookie`。缺少必要 Cookie 时，只从可信完成 URL 在本地解析账号 |
| 离开页面 | Bilibili 和电台使过期请求失效，取消读取并结束加载状态。相同的会话读取可共享请求 |
| 插件取流 | 支持压缩响应，最多允许 3 次同源跳转，保留 Range 和授权头 |
| 进程退出 | 悬浮歌词遵从系统隐藏要求。WebView 渲染进程丢失后延迟重建 Activity，可按需读取系统退出原因 |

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
- 每个歌单的歌曲排序和目录 `mixed:device` 配置共用现有备份设置。界面显示本地化的排序标签和当前选中状态。

## 3. Bilibili：查询状态、关闭与加载

文件：`src/stores/domains/bilibiliLibrary.ts`。

- 新增 `bilibiliOwnerId: string`、`bilibiliVisibility: 'all'|'public'|'private'`：表示**上一次成功加载**的收藏夹目录条件。输入框可以保留草稿，但标题/筛选高亮必须与已显示的数据一致；失败不要把旧内容标为新条件。
- `closeBilibiliFavorite(): void`：关闭收藏夹并使旧详情/分 P 响应失效，清理相应列表、分页和 loading。替换 `handleBack/goRoot/inspectOwnerFavorites/returnToOwnFavorites` 中逐项清 Store 字段的写法。
- `suspendBilibiliRequests(): void`：离开库页使未完成读取失效并释放 loading，保留已读内容和账号，不停止音频。当前还通过 read scope 取消本作用域的底层读取；旧桥仅丢弃过期结果，取消范围与限制见[音乐库读取与缓存接口](LIBRARY_READ_CACHE_API.md)。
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

仅在用户展开“最近退出原因”时读取。调用方管理加载状态和错误提示，失败码为 `PROCESS_EXIT_UNAVAILABLE`。结果只含结构化原因、时间及数值，不含 Cookie、URL 或原始日志，也不纳入备份。
