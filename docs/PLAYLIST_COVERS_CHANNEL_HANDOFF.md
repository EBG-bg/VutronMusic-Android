# Mobile 更新通道与歌单封面接入

2026-12-06，交接分支 `handoff/platform-fixes-20261205`。桌面回传的前端接线已合入本分支：预览通道、Bilibili/通用插件与整合歌单封面编辑、三语文案和页面状态均已接入现有原生接口。当前候选为 Mobile 1.4.2/code83；D879 签名 Release 测试包已在本机完成构建和核验，APK 未上传到仓库；未创建 tag 或公开 Release。

## 1. 更新通道显示

`apps/android-vutron/src/platform/appUpdates.ts` 新增 `appUpdateChannelSupported: boolean`，表示桥接可查询并切换 stable/preview。它与 `appUpdateInstallAllowed: ComputedRef<boolean>` 分别管理通道选择与安装能力。

`AppUpdateSettings.vue` 已完成以下接线：

- 通道选择区、通道徽标、检查预览/检查正式的入口使用 `appUpdateChannelSupported`；下载、安装、回退确认仍受 `appUpdateInstallAllowed` 限制。
- 继续使用 `setAppUpdateChannel('stable' | 'preview')`、`checkPreviewUpdates()`、`checkStableReturn()`，沿用 `appUpdateChannelChanging`、`appUpdateBusy` 和错误状态。
- 选择通道不等于取得安装能力；不绕过版本码、数据兼容及确认要求。
- 可复用 `mobile.updatePreview.*` 文案；说明应区分“查看/检查通道”与“下载安装”。

## 2. 自动封面和显示上下文

### 整合歌单

`platform/mixedPlaylistTypes.ts` 的 `VutronMixedPlaylist` 摘要新增：

```ts
coverUrl?: string
customCover?: boolean
coverPluginId?: string
coverAccountScope?: string
coverSourceContext?: Record<string, unknown>
```

原生优先返回手动封面，否则从完整的已保存曲目中选取第一张有效图片，包含本地 `picLocalUri`，跳过默认占位图；无需加载下一页或请求远端。

`LibraryPane.vue` 的整合歌单卡片和 `MixedPlaylistView.vue` 详情均使用这个摘要，自动封面来自已保存的完整曲目，不依赖当前详情页已加载的 80 首。

- 有 `coverPluginId` 的自动图片交给 `PluginArtwork`，同时传 `coverAccountScope` 和 `coverSourceContext`。
- 其余 `coverUrl` 使用已有本地图/普通图组件；手动封面为内嵌 JPEG。空串或字段缺失才显示占位图。
- `customCover` 在摘要中是 boolean；不要依赖原生存储文件的内部字段类型。

### Bilibili 与通用插件

`plugins/protocol.ts` 的 `PluginItem` 增加：

```ts
picUrl?: string                 // 当前显示图片：手动优先
automaticPicUrl?: string        // 恢复自动时使用
customCover?: boolean
coverAccountScope?: string
coverSourceContext?: PluginContext
```

目录、推荐、分类、排行榜、歌单搜索及详情统一装饰封面。Bilibili 收藏目录已改用有封面信息的分页列表接口，最多 100 页，每页 20 项；完整收集、去重后按可见性过滤，异常分页明确报错。

网易云、酷狗、Navidrome、Emby、Jellyfin、本地插件原有 `picUrl` 字段继续使用。没有有效目录图时，在打开详情、取得已有曲目后回填第一张有效图片；不会为了填满目录图片而后台遍历所有歌单。Emby/Jellyfin 的默认占位图不阻止此兜底。这是静态链路核对及模拟测试结论，尚无这些服务的真实账号验收。

图片上下文用 `item.coverSourceContext ?? item.sourceContext`。**图片上下文与分页上下文分开传递**，不要覆盖 `item.sourceContext`，否则继续加载或返回页面会使用错误游标。

`PluginArtwork.vue` 已增加可选 `accountScope` prop，并纳入 watch，传给：

```ts
musicPluginBridge.resolveMusicPluginArtwork({
  pluginId, accountScope, uri, sourceContext, size
}): Promise<{ uri: string }>
```

原生在请求前、返回时均校验 scope。组件对 `data:` / `file:` 等可直接显示的图片，也须先核对传入 scope 与当前启用插件一致；账号切换时清掉旧显示，不能从本地图片快速路径绕过隔离。scope 缺失仍兼容旧调用方，新歌单调用方须传返回的 scope。

Bilibili 图使用 `vutron://bilibili-artwork?...`，由运行时 `getPic` 提供必要请求头，经已有原生图片代理读取；不要直接把这个地址当成浏览器网络图片。代理只允许指定 B 站图片域的 HTTPS，请求不携带账号 Cookie。

## 3. 手动选图、保存与恢复自动

系统选图是一个草稿操作，不立即写歌单：

```ts
musicPluginBridge.pickPlaylistCover?()
// Promise<{ cancelled?: boolean; dataUri?: string }>
// vutronPlugin 也声明了同名可选方法，供整合歌单使用。
```

打开系统文件选择器，支持 `image/*`；输入最多 16 MiB，原生缩至长边不超过 512 像素，转为不超过 64 KiB 的 JPEG。结果不保留原图片 URI、EXIF 或持久 URI 授权。保存接口只接受该规范化 data URI 或空串，不能直接传任意 URL/原图。

弹窗保留“打开时”的目标 ID、账号 scope，以及整合歌单 revision。选图取消或关闭编辑弹窗时丢弃草稿；用户明确保存后才提交。提供“选择图片”和“恢复自动封面”入口，恢复自动传 `''`。

| 场景 | 推荐入口 | 结果和约束 |
| --- | --- | --- |
| 通用插件目录/详情 | `usePluginLibrary().setPlaylistCover(item, cover)` | 返回 `{ changed, cover, customCover }`；使用该实例 `busy/error` |
| Bilibili 收藏夹 | `store.setBilibiliFavoriteCover(item, cover)` | 同上；使用 `bilibiliBusy/bilibiliError` |
| 整合歌单只改封面 | `store.setMixedPlaylistCover(playlist, cover)` | 返回 `VutronMixedMutationResult`；使用打开时摘要的 revision |
| 整合歌单创建/编辑 | `store.manageMixedPlaylist({ action: 'create' \| 'edit', ...原参数, cover })` | 与名称/描述一起原子提交；edit 仍须 `expectedRevision` |

整合歌单 create/edit 的 `cover` 是可选字段：省略保持原值，`''` 恢复自动。不要把草稿默认空串误当成用户主动恢复。

底层插件写入桥接位于 `plugins/bridge.ts`：

```ts
setMusicPluginPlaylistCover?({
  pluginId: string, accountScope: string, playlistId: string, cover: string
}): Promise<{ changed: boolean; cover: string; customCover: boolean }>
```

这是本机覆盖，适用于所有启用的插件，包括只读收藏夹和他人的公开歌单；**不绑定 `isMine` 或远端编辑能力**。本机写入可离线进行，仍须验证插件/账号。现有各 Store 入口已处理通知和状态同步，页面优先使用它们。

同一歌单的当前目录、详情、返回历史及已卸载页面快照会一起更新。写入成功会取消旧列表读取，防止迟到响应覆盖新图；不清空曲目、分页游标或中断播放。保存失败保留原封面、结束 busy 并显示错误；账号变化须关闭或重新打开编辑目标。

整合歌单写入成功后的刷新可能失败，此时返回已提交结果并保留新摘要/revision，`mixedError` 表示刷新错误；不要提示用户重新提交同一写入。插件远端删除成功而本机图清理失败时，删除仍成功，另给 `COVER_CLEANUP_FAILED`；同样不能重复删除。

## 4. 持久化、备份及错误提示

- 插件覆盖按插件实例、账号 scope、歌单 ID 隔离；最多 250 项，图片合计最多 2 MiB 字符。整合歌单手动封面另有 2 MiB 字符总额。备份文件原有 8 MiB 总上限保持，可能先达到总上限。
- 插件覆盖纳入 `pluginPlaylistCovers`，整合歌单封面随歌单导出。恢复只补缺失记录，保留本机已有编辑；失败按既有事务回滚。
- 身份稳定时 scope 包含插件、服务地址和稳定用户 ID；身份未知时包含账号 generation。恢复到不同插件实例、服务器或账号后不强行关联旧图，需在对应身份下重新选择。不要为“找回封面”跨 scope 复制记录。
- `completeUserBackupImport()` 的可选 `pluginPlaylistCoversRestored` 返回本次实际新增的封面。`userBackup.ts` 已一次发布，按账号更新当前/暂存页面，并只触发一次本地离线目录读取；不额外请求远端歌单。
- 离线歌单通过 `pluginCacheKey` 匹配手动图；恢复自动后继续显示缓存中的原图。若本机封面库读失败，保留离线曲目目录，摘要的 `coverLoadError: 'COVER_READ_FAILED'` 供页面显示非阻断提示。
- 无需另加前端 localStorage 图片或备份字段。不要把 data URI、原始账号、源图片 URI 打到日志。

前端需补简体、繁体、英文入口及状态文案。以下错误码需映射为可读提示：

| 错误 | 含义/操作 |
| --- | --- |
| `COVER_BUSY` | 正在保存，禁止重复操作 |
| `COVER_UNSUPPORTED` | 当前桥接/插件状态不支持，隐藏或禁用入口 |
| `COVER_INVALID_TARGET`、`PLUGIN_ACCOUNT_CHANGED` | 目标或账号已变化，重新打开 |
| `COVER_READ_FAILED`、`COVER_INVALID_IMAGE` | 图片无法读取/格式不支持，重新选图；离线目录警告不阻断播放 |
| `COVER_IMAGE_TOO_LARGE` | 超过输入或处理后的大小限制，换图 |
| `COVER_LIMIT` | 本机封面条目数或总容量已满，恢复部分歌单为自动 |
| `COVER_WRITE_FAILED` | 未完成本机保存，保留草稿并允许重试 |
| `COVER_CLEANUP_FAILED` | 远端删除已成功，本机封面清理失败，不重复删除 |
| `BILIBILI_FOLDER_LIMIT` | 超出收藏目录分页上限，不把部分目录当成完整成功 |

原有 `MIXED_*`、`PLUGIN_*`、`REQUEST_*`、`BILIBILI_*` 映射继续保留，尤其取消不弹失败提示。

## 5. 验证与边界

本轮前端 Node 357、core 16、插件契约 3、插件运行时 Node 100、原生 JVM 444 项均通过且无跳过；TypeScript 检查通过。Mobile Web 使用 420 个模块构建，Capacitor 同步及 Android Release 编译成功。歌单库 8 个视觉场景在更新受影响基线后通过；保留的差异是本次要求的顶部结构精简，并修正了 320px 英文标题换行。

签名测试 APK：`Vutron-Music-Mobile-1.4.2-arm64.apk`，34,004,625 字节，SHA-256 `affc45f2cc01cd2bf53c7feeac4c154058e7ba709006c4931cd4c5400201ce33`。已核实 D879 证书、Mobile 1.4.2/code83、原 applicationId、ARM64、非 debuggable、P16 ZIP 对齐、4,070 个 ZIP 条目及 CRC；公开 Web 资源 46 项、运行时 3,267 项、legal 307 项与构建输入匹配。APK 和校验文件仅本机保留，未上传。Web chunk 超过 500 KiB 与 Gradle 弃用警告仍在。

浏览器视觉检查只覆盖音乐库列表布局，不代表 Android 原生文件选择器、图片解码或真实插件详情交互验收。Bilibili 扫码/私密收藏及真实账号图、其它媒体服务器和真机播放仍待设备验证。尚未运行远端 CI，也未创建 tag 或公开 Release。
