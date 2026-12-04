# 平台音乐库与更新接口交接

2026-12-04 的问题修复、新增排序/生命周期/退出诊断接口及前端待接项见 [PLATFORM_FIXES_20261204_HANDOFF.md](PLATFORM_FIXES_20261204_HANDOFF.md)。本文保留首次接口说明，后续变更以该交接为准。

本文合并整合歌单、预览更新、Bilibili 收藏音频、网易云电台四项接口。代码尚未发布；界面、三语文案及交互由前端接入。`src/` 路径均相对 `apps/android-vutron/`。现有 Vue、CSS、文案和版本号未调整。

## 1. 入口与能力

| 功能 | Store / API 文件 | 调用入口 |
| --- | --- | --- |
| 整合歌单 | `src/stores/domains/mixedLibrary.ts` | `androidShell.loadMixedPlaylists/openMixedPlaylist/manageMixedPlaylist/playMixedEntry` |
| 预览更新与回正式 | `src/platform/appUpdates.ts` | `checkPreviewUpdates/checkStableReturn/acknowledgeAppUpdate/downloadSelectedAppUpdate/exportAppUpdateInstaller` |
| Bilibili | `src/stores/domains/bilibiliLibrary.ts` | 已合入 `androidShell`，下述 `*Bilibili*` actions |
| 网易云电台/播客 | `src/stores/domains/neteaseRadio.ts` | 已合入 `androidShell`，下述 `*NeteaseRadio*` / `*NeteaseProgram*` actions |

整合歌单和更新的完整类型、事件与错误码见 [MIXED_PLAYLISTS_UPDATES_API.md](MIXED_PLAYLISTS_UPDATES_API.md)。Bilibili 使用现有 `callMusicPlugin` / `playMusicPlugin` / `queueMusicPlugin`；网易云电台使用原生 `NeteaseApi`，不启动 Node 插件。所有功能均不在初始化 Store 时请求网络。

能力判断：Bilibili 联网只受用户手动离线、实际网络与该来源启用状态约束，不要求网易云登录。不要直接用主账号的 `loggedIn/onlineAvailable/localOnly` 隐藏 Bilibili；无网易云账号导致的自动本地模式与用户手动离线不同。网易云电台必须有主账号且在线。整合歌单元数据离线可管理；每首音频单独判断可播放来源和账号。

## 2. Bilibili 登录与只读收藏夹

原生提供内置来源 `bilibili`，默认关闭；启用后使用固定官方 Web 接口，不要求用户填写 API 服务器，不增加启动时请求。它与既有“同名音乐匹配兜底音源 bilibili”是两种能力，开启收藏音乐库不会修改自动音源优先级。当前只读收藏和视频音轨，不提供收藏夹编辑、点赞、评论、投稿或视频播放。

### Store 调用顺序

1. `await store.refreshBilibiliSession()`：读来源状态和本机账号概览，不验证服务器会话。来源关闭时不启动插件 worker。
2. 用户主动启用时 `await store.setBilibiliEnabled(true)`；关闭传 `false`，中止该来源正在代理的网络音轨。
3. `await store.createBilibiliQrLogin()`：`bilibiliQr = {url,qrcode,imageData?}`；优先显示原生二维码图片。二维码不进备份。
4. 前台可见时每 2–3 秒 `await store.checkBilibiliQrLogin()`；不要并发轮询。`bilibiliQrStatus` 为 801 待扫码、802 待确认、803 已登录、800 过期。隐藏/关闭面板停止轮询并调用 `cancelBilibiliQrLogin()`，该方法只取消客户端展示与后续轮询，不撤回已在服务器确认的登录。
5. 803 后已持久化登录，`refreshBilibiliSession(true)` 可核验会话并补昵称、头像；补资料失败可重试，不重复扫码。无资料先用 UID 占位。`bilibiliProfile` 为 `{userId,nickname,avatarUrl,isVip,signature}`；`bilibiliLoggedIn` 表示当前存储状态，不保证 Cookie 永不失效。
6. `logoutBilibili()` 清除本应用的会话和待登录二维码，不替用户退出 Bilibili 官方客户端。失败保留原凭据并暴露错误。

公共桥接使用 `musicPluginBridge.callMusicPlugin({ pluginId:'bilibili', accountScope, method, params })`，其中 `accountScope` 来自最新 `listMusicPlugins`。成功登录/退出后必须刷新目录范围，不能复用旧 scope。通用插件实例也可调用这些方法；专用 Store 管理默认 `bilibili` 实例。

| method | params | 返回 |
| --- | --- | --- |
| `loginQrKey` | `{}` | `{code:200,data:{url,qrcode}}` |
| `loginQrCodeCheck` | `{qrcode}` | `{code:800\|801\|802\|803,message,user?}` |
| `getAccount` | `{}` | `{code:200,loggedIn,user,baseUrl:'',userName:'',pwd:''}`；不返回 Cookie |
| `systemPing` | `{}` | `{code:200,status:'login'\|'logout'}`；刷新昵称/头像，失效会话清除令牌；网络失败仍抛错 |
| `doLogout` | `{}` | `{code:200}` |
| `userPlaylist` | `{ownerId?,visibility?:'all'\|'public'\|'private'}` | `{code:200,playlists,liked:null,albums:[],count,hasMore:false,sourceContext:{}}` |
| `getPlaylistDetail` | `{mediaId}` 或收藏夹 `sourceContext` | `{code:200,data:PluginItem}`，含首批最多 20 条视频及下一页 context |
| `getPlaylistTracks` | 上页 `sourceContext` | `{code:200,data:PluginItem[],count,hasMore,sourceContext}` |
| `getTrackDetail` | 视频 `sourceContext` | `{code:200,data:PluginItem[]}`，一个视频的全部分 P 音频条目 |
| `songUrl` / `getStream` | 原始 `sourceContext` / 资源参数 | 播放层内部使用；正常界面用 `playMusicPlugin`，不要缓存临时音频 URL |

`userPlaylist` 未传 ownerId 时读取已登录用户自己的收藏夹，含有权读取的私密收藏；传 ownerId 可浏览对方公开收藏，指定他人的 `private` 会拒绝。收藏夹 `isPrivate` 供前端标记，**isMine 不代表有写操作**；该来源没有写方法。前端不可把网易云的编辑/删除/喜欢动作应用到这些收藏夹。直接打开收藏夹 ID 仍由服务端权限控制。

Store：`loadBilibiliFavorites({ownerId?,visibility?})`、`openBilibiliFavorite(itemOrId)`、`loadMoreBilibiliTracks()`、`loadBilibiliVideoParts(track)`。分别对应 `bilibiliFavorites`、`selectedBilibiliFavorite/bilibiliTracks`、`bilibiliHasMore/bilibiliTotal`、`bilibiliVideoParts`。空态用空数组；失败保留已完成页，可原地重试。请求代号与账号 scope 防旧响应写回。新 `count/hasMore` 为插件协议可选字段，原插件无此字段时保持旧分页行为。

收藏夹每条视频默认代表 P1，不把全部分 P 在打开收藏夹时全量展开；用户选择视频分集后调用 `loadBilibiliVideoParts`。ID 稳定为 `BV…:p1`、`BV…:p2`，上下文保存 BV、页码和已知 CID，不保存解析 URL。多 P 视频尚未展开时 duration 为 0，避免把视频总长当成第一 P 时长误判截断。不可播放/非视频条目保留 `playable:false/reason`，不静默替换成别的歌曲。

`playBilibiliTrack(track, queue?)` 使用现有播放、通知、缓存、后台服务；队列默认是当前已加载条目，未传完整列表不会暗中下载所有页。`queueBilibiliTrack(track,'next'|'append')` 支持插队/追加。音频只选服务端返回的 AAC DASH 音轨，不下载视频；原音轨不可用时不自动改用其它平台，也不把试看当完整音频。CDN 只发送播放所需 Referer/UA，不传账号 Cookie；代理在来源停用、退出、账号恢复时撤销。

状态：`bilibiliSessionLoading/bilibiliLoading/bilibiliTracksLoading/bilibiliPartsLoading/bilibiliQrLoading/bilibiliBusy/bilibiliError`。未连接时拒绝网络操作，不在后台反复探测。错误码至少补 `BILIBILI_LOGIN_REQUIRED/QR_EXPIRED/QR_WAITING/QR_CONFIRM/QR_SUCCESS/FORBIDDEN/UNAVAILABLE/AUDIO_UNAVAILABLE/RESTRICTED_AUDIO/RATE_LIMITED/OFFLINE/REQUEST_FAILED/BUSY/SOURCE_MISMATCH` 的三语映射；其余 `BILIBILI_API_*`、格式错误及已有 `PLUGIN_*` 用通用失败提示和重试。服务端要求验证/限流时请用户在官方客户端确认后重试，不循环请求。

账号只进入现有 **包含网络隐私设置 + 密码加密 + 二次确认** 的备份流程。普通 JSON 不导出 Cookie；已恢复会话仍可能被服务端作废，需 `refreshBilibiliSession(true)` 核验。关闭该来源不会删除凭据；清除插件数据/退出登录才删除。

## 3. 网易云电台 / 播客

原来的 `personalFM` 是私人歌曲推荐，不包含 DJ 电台。新增原生电台目录、搜索、详情、节目分页、节目详情和订阅；主账号会话直接复用，不复制 Cookie 到插件。

类型见 `src/platform/radioTypes.ts`；桥接位于 `src/platform/vutronPlugin.ts`：

| 桥接 | 入参 | 返回 |
| --- | --- | --- |
| `getNeteaseRadios` | `{userId,kind?:'subscribed'\|'recommended'\|'search',keywords?,offset?,limit?}` | `{userId,radios,offset,nextOffset,total,hasMore}` |
| `getNeteaseRadioDetail` | `{userId,radioId}` | `{userId,radio:VutronRadio}` |
| `getNeteaseRadioPrograms` | `{userId,radioId,offset?,limit?,ascending?}` | `{userId,radioId,programs,offset,nextOffset,total,hasMore,ascending}` |
| `getNeteaseRadioProgram` | `{userId,programId}` | `{userId,program:VutronRadioProgram}` |
| `setNeteaseRadioSubscription` | `{userId,radioId,subscribed}` | `{userId,radioId,committed,radio?,refreshFailed?}` |

`limit` 默认 30，上限 100；`offset` 为已读取条数。推荐列表由单次服务端推荐结果切页，订阅/搜索/节目用服务端分页。`ascending:false` 默认最新优先。没有新增目录磁盘快照，离线时不能重新拉取电台页面；现有已完成音频缓存仍可离线播放。

Store：`loadNeteaseRadios(kind?,keywords?)`、`loadMoreNeteaseRadios()`、`openNeteaseRadio(radioId,oldestFirst?)`、`loadMoreNeteasePrograms()`、`setNeteaseRadioSubscription(radioId,subscribed)`、`playNeteaseProgram(program)`。`radios/selectedRadio/radioPrograms` 保存当前页；`radiosHasMore/radioProgramsHasMore` 与两个 total 字段供加载更多。`radiosLoading/radioProgramsLoading/radioMutationBusy/radioPlaybackBusy/radioError/radioRefreshRequired` 独立于主歌单状态。账号切换清空旧目录，失败不乐观改写订阅；`committed:true,refreshFailed:true` 表示写入成功但回读失败，只刷新列表，不再次提交订阅。

节目 `program.id` 是节目 ID，`radioId` 是电台 ID，`program.track.id` 和 `mainSongId` 才是音频 ID。**播放、缓存、整合歌单传完整 `program.track`**，不要用节目 ID 构造歌曲。`canAttemptPlayback` 只表示存在音频身份，不承诺已购买或可播放；`track` 可能缺失，需显示不可用。音频继续经过原队列和缓存，但关闭同名音乐匹配、指定其它音乐音源与下一曲音乐预取，避免跨节目匹配。播放失败仍按实际权限/网络错误反馈。

`radioProgramId/radioId` 已贯通曲目类型、播放序列化、整合歌单、资料备份和音频缓存备份。电台订阅由服务端维护，不重复放入本地设置备份。节目页不要调用歌曲“喜欢/添加到网易云歌单/指定音源”动作；添加到整合歌单和队列可以复用。节目评论需要对应线程类型，本轮没有新增节目评论入口。

三语码至少补 `RADIO_LOGIN_REQUIRED/ACCOUNT_CHANGED/OFFLINE/BUSY/REQUEST_FAILED/AUDIO_UNAVAILABLE/UNSUPPORTED`，其余 `RADIO_INVALID_*` 统一参数错误。空列表与错误分开展示，网络失败允许重试；账号变化应重新加载。

## 4. 与整合歌单、更新的连接

```ts
await store.manageMixedPlaylist({
  action: 'add', playlistId, expectedRevision,
  items: [
    store.bilibiliMixedInput(selectedVideo),
    { kind: 'track', track: selectedProgram.track! }
  ]
})
```

加入前先确认 `playable` / `track`，不要复制账号或音频 URL。Bilibili 使用插件范围与 `BV:pN` 去重，网易云节目使用真实音频 ID 去重；同标题不会合并。整合歌单是应用本地资料，不向任何平台上传跨平台内容。恢复后通用插件的原始 opaque context 仍需从来源重新添加来补齐，账号备份不会改变这条规则。

预览入口请用 `checkPreviewUpdates()`，回正式用 `checkStableReturn()`。先展示 `warningCodes/acknowledgementRequired`，再以当次 token 调 `acknowledgeAppUpdate`。`deliveryMode:'inPlace'` 才走安装；`reinstallRequired` 需用户备份后自行卸载重装，使用 `exportAppUpdateInstaller()` 将安装包存到外部目录。本后端不自动清数据、不强制降级，不能承诺无损回退。设置入口、确认和风险说明需要简中/繁中/英文。

## 5. 核验范围与后续

本轮只做插件契约生成、JS 语法检查、Vue/TS 类型检查、Web 构建、Capacitor 同步和原生 Java 编译；未跑单测/浏览器/设备测试，未实际登录 Bilibili 或读取用户私密收藏，也未实测电台播放权限。前端接入后再由用户实测；公开前再按授权做完整回归。当前不升版本、不出最终 APK、不提交、不上传。

协议依据：本机锁定的 `@neteasecloudmusicapienhanced/api` 4.36.1 的 `dj_sublist/dj_detail/dj_program/dj_program_detail/dj_sub/dj_recommend` 模块；Bilibili 扫码与收藏字段核对 `bilibili-api-python` 17.4.2 分发源码，音轨/WBI 对照 `yt-dlp` 的 Bilibili extractor。只参考协议，未添加这些工具为运行时依赖；外部平台接口可变化，编译通过不代表服务端调用已验收。
