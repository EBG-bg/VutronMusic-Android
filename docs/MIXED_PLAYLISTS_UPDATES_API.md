# 整合歌单与预览更新接口（计划接入 1.4.2）

本轮只增加原生、类型、Store 与构建协议。界面入口、三语文案及交互由前端接入；当前公开版本号保持不变。

与后续 Bilibili 收藏音频、网易云电台的合并交接见 [PLATFORM_LIBRARY_HANDOFF.md](PLATFORM_LIBRARY_HANDOFF.md)。整合歌单接收 Bilibili 原始插件条目或网易云节目的完整 `program.track`；节目 ID 不能作为音频 ID。

## 整合歌单

设备拥有的独立歌单，可以包含原生网易云、本地文件、已安装音乐插件的歌曲。操作不会改写平台歌单，不会复制音频。同名歌不作为去重依据；身份由来源、插件账号范围、原始歌曲 ID 或本地文件/CUE 分轨身份组成。

入口：`src/platform/vutronPlugin.ts`；类型：`src/platform/mixedPlaylistTypes.ts`；Store：`src/stores/domains/mixedLibrary.ts`，已通过 `androidShell` 暴露。

| 原生桥接 | 入参 | 返回 |
| --- | --- | --- |
| `getMixedPlaylists()` | 无 | `{ playlists: VutronMixedPlaylist[] }` |
| `getMixedPlaylistTracks()` | `{ playlistId, offset?, limit?, expectedRevision? }` | `{ playlist, tracks, offset, nextOffset, hasMore }` |
| `manageMixedPlaylist()` | 下述变更对象 | `{ changed, playlist?, deletedPlaylistId?, added?, duplicates? }` |
| `playMixedPlaylist()` | `{ playlistId, expectedRevision, entryId, position? }`，position 毫秒 | `void`，从完整原生歌单生成播放队列，不限已加载页 |

变更 action：

- `create`：`name, description?, items?`。
- `edit`：`playlistId, expectedRevision, name?, description?`。
- `add`：`playlistId, expectedRevision, items`。
- `remove` / `reorder`：`playlistId, expectedRevision, entryIds`。重排必须提交完整且无重复的条目 ID；分页没加载完时，前端先读取后续页。
- `delete`：`playlistId, expectedRevision`。

`items` 可以混合以下两类：

```ts
{ kind: 'track', track: VutronTrack }
{ kind: 'plugin', pluginId, accountScope, track: PluginItem }
```

插件 `pluginId` 必须是歌曲的实际来源，`accountScope` 来自该来源的插件目录状态。若跨来源音乐库中的 `track.pluginId` 与页面拥有者不同，传歌曲的实际来源及其账号范围，不能把拥有者的账号范围套上去。原生校验失败返回 `MIXED_SOURCE_MISMATCH` / `MIXED_ACCOUNT_CHANGED`，不会猜测账号。

返回歌曲额外包含 `mixedPlaylistId`、`mixedEntryId`、`mixedSourceKind`（`netease | local | plugin`）和 `mixedAvailability`：

| availability | 含义 |
| --- | --- |
| `available` | 来源身份可使用，不承诺网络或版权权限一定允许播放 |
| `missing_local` | 本地文件未重新关联或已从应用移除 |
| `source_unavailable` | 插件未安装、已停用或来源信息无法读取 |
| `account_changed` | 当前插件账号范围与收藏时不同 |
| `needs_relink` | 从备份恢复后缺少插件原始上下文，需要从原来源重新添加同一歌曲 |
| `cached_only` | 来自离线插件歌单快照，只能播放已校验的缓存音频 |

插件账号校验在缓存播放前也执行。重新添加同一来源/账号的歌曲可以补全 `needs_relink` 或仅缓存条目的在线上下文，保留原条目 ID 和位置。首版不跨账号迁移来源身份。

Store 方法：`loadMixedPlaylists`、`openMixedPlaylist(id)`、`loadMoreMixedTracks`、`manageMixedPlaylist(mutation)`、`playMixedEntry(entryId, position?)`、`closeMixedPlaylist`。状态有 `mixedPlaylists` / `selectedMixedPlaylist` / `mixedTracks` / `mixedHasMore`、四个 loading/busy 字段及 `mixedError`。数据只在请求成功后替换，旧页面响应会被丢弃；变更提交成功但重新读取失败时仍返回成功并保留错误状态，不能因此重复提交。

空态是空数组。冲突为 `MIXED_CONFLICT`，前端应重新读取再让用户确认，不能自动覆盖。其它可本地化错误码为 `MIXED_NOT_FOUND`、`MIXED_INVALID_TRACK`、`MIXED_INVALID_NAME`、`MIXED_INVALID_ORDER`、`MIXED_LIMIT`、`MIXED_FORMAT`、`MIXED_READ_FAILED`、`MIXED_WRITE_FAILED`、`MIXED_PLAY_FAILED`、`MIXED_NEEDS_RELINK`、`MIXED_MISSING_LOCAL`、`MIXED_SOURCE_MISMATCH`、`MIXED_ACCOUNT_CHANGED`、`MIXED_BUSY`、`MIXED_UNSUPPORTED`、`MIXED_PLAY_CANCELLED`。

实际变更发出 `mixedPlaylistsChanged`（变更返回对象）；重复添加或未改动的编辑/排序返回 `changed:false`，不写文件、不发事件。单页默认 80、上限 200；整合歌单总量上限 250 个 / 20,000 首 / 32 MiB 元数据。读取本地索引，不触发目录扫描。

删除只改歌单元数据，当前队列作为播放快照继续保留，不中断正在播放的歌。下一次从整合歌单播放使用新顺序。前端若希望同时清理队列，应显式复用队列操作并单独告知用户。

继续播放可以调用既有 `getPlaylistProgress({ scope: 'mixed:device', playlistKey: id })`，用新增 `mixedEntryId` 定位，再传 `position`。不使用 `localPlaylistId` 识别整合歌单，以免触发本地原文件管理。

## 备份联动

原 JSON / ZIP 备份新增可选 `mixedPlaylists` 节点；旧备份不含它时保持已有整合歌单。元数据进入现有事务，失败回滚。相同备份不重复导入；同 ID 但内容有变化时恢复为新 ID 的副本，不覆盖当前编辑。

本地路径和 SAF 授权不导出，恢复后按文件名、歌手、专辑、时长及 CUE 等指纹唯一匹配已授权索引，多个候选不猜测。插件保存来源 ID 与账号范围，不导出可能含凭据的 opaque `sourceContext`，因此在新设备需重新添加来源歌曲补全。账号仍由现有加密账号备份控制，启用账号备份也不代表插件歌曲上下文能自动恢复。

导出/检查/导入回执新增 `mixedCollectionCount`；导入另有 `mixedCollectionSkipped`；检查的 `trackCount` 包含两类歌单。`collectionCount` 原含义保持，前端展示总数需相加。

导入完成后调用 `loadMixedPlaylists()`，若当前打开了整合歌单再调用 `openMixedPlaylist(id)` 刷新；这些接口不会强制改变前端导航。

更新选中通道保存在 `mobile_app_updates.selected_channel` 并纳入备份；`auto_check` 仅在包含网络隐私设置时导出/恢复。下载链接、确认 token 和更新 APK 不进设置备份。

## 预览版、正式版与回退

更新状态仍使用 `appUpdateChanged`。默认选择 `stable`，自动检查仍默认关闭；选预览版不自动开启自动检查。本地模式仍仅手动请求联网检查。个人构建继续仅查看公开更新，不下载或安装。

`src/platform/appUpdates.ts` 新增：

| 方法 | 用途 |
| --- | --- |
| `setAppUpdateChannel('stable' | 'preview')` | 保存通道选择，不主动检查 |
| `checkPreviewUpdates()` | 手动选择预览通道并检查（含较新的正式版） |
| `checkStableReturn()` | 手动选择正式通道并检查，包括预览版返回已发布正式版 |
| `acknowledgeAppUpdate(token)` | 前端展示全部风险、用户明确同意后提交当前 token |
| `downloadSelectedAppUpdate()` | 只下载及校验，用于先评估回退，不启动安装器 |
| `updateApp()` | 兼容原入口；校验通过且可覆盖安装时打开系统安装器 |
| `exportAppUpdateInstaller()` | 系统文件保存入口，将校验后的 APK 保存至应用外；返回 `{ exported, cancelled?, state? }` |

桥接对应 `setAppUpdateChannel({channel})`、`acknowledgeAppUpdate({token})`、`exportAppUpdateInstaller()`；原检查/下载/安装桥接保持。native `stateSession/stateRevision` 防止旧响应覆盖新状态。

新增状态字段：

- `currentChannel / selectedChannel / targetChannel`、`updateAvailable`：前端以 native 的 `updateAvailable` 判断，不自行按版本字符串排除回退目标。
- `operation: 'update' | 'returnToStable'`、`targetVersionCode`、`dataSchema`。
- `deliveryMode: 'unknown' | 'inPlace' | 'reinstallRequired'`。`unknown` 表示还未下载并验证目标 APK。
- `compatibilityReason: '' | 'LOWER_OR_EQUAL_VERSION_CODE' | 'DATA_COMPATIBILITY_UNKNOWN'`。
- `acknowledgementRequired / acknowledgementToken / warningCodes`、`canInstallTarget / canExportInstaller`。原 `canInstall` 仍仅代表系统未知来源安装权限。

建议调用顺序：选择通道并检查 → 展示风险并确认 → 下载校验 → 若风险 token 改变，再确认新增风险 → `inPlace` 调用 `updateApp()`；`reinstallRequired` 引导导出备份和安装包，再由用户自行卸载重装。取消确认不下载、不清数据。下载/检查错误保留原有可重试状态。

需三语文案的警告码：`PREVIEW_UNSTABLE`、`BACKUP_RECOMMENDED`、`STABLE_RETURN_BACKUP_REQUIRED`、`RESTORE_NOT_GUARANTEED`、`UNINSTALL_ERASES_APP_DATA`、`SAVE_INSTALLER_OUTSIDE_APP`。新错误码以 `UPDATE_` 开头：`INVALID_CHANNEL`、`BUSY`、`SETTINGS_FAILED`、`TARGET_CHANGED`、`CONFIRMATION_REQUIRED`、`CONFIRMATION_FAILED`、`REINSTALL_REQUIRED`、`EXPORT_NOT_READY`、`EXPORT_FAILED`、`EXPORT_CANCELLED`；Store 另有 `CHANNEL_UNSUPPORTED`、`EXPORT_UNSUPPORTED`。

回退评估遵循两条独立条件：目标 APK 必须有更高的 Android `versionCode`，且其签名内嵌兼容声明允许读取当前数据 schema，才可保留数据返回正式版。所有 APK 仍须通过 GitHub SHA-256、大小、仓库路径、包名、版本名和原签名校验。

已发布的旧包通常版本码更低且没有兼容声明，属于需要卸载重装的路径。卸载会删除应用私有数据；缓存音频、账号、来源插件和新功能资料能否恢复取决于备份选项与旧版支持能力，不能承诺完整恢复。原始外部音频不由更新功能删除。当前不提供自动卸载、通用数据清空或未经 schema 定义的“多余数据清理”。

## 发布约定

正式：`1.x.y` / `mobile-v1.x.y` / GitHub `prerelease:false`。预览：`1.x.y-preview.N`（N 从 1 起）/ 同名 tag / `prerelease:true`，不设 Latest。两种公开版均叫 `Vutron Music - Mobile`，使用相同 applicationId 和既有签名；每个实际发布包的 versionCode 必须递增。

`package.json` 版本后缀决定通道；`mobile-release.json.releaseChannel` 可显式声明且必须与后缀一致。构建工具和 Gradle 校验这些字段，生成 `BuildConfig.RELEASE_CHANNEL`、`APP_DATA_SCHEMA` 与签名 APK 内的 `assets/release-compatibility.json`。`dataSchema/minReadableSchema/maxReadableSchema` 默认均为 1。只有经核对的兼容范围才能填写，破坏性迁移必须升级 schema。

若希望预览用户不卸载就返回上一条稳定功能线，需要另发同签名、更高 code、声明兼容的正式构建；不能靠 APK 下载器绕过系统版本码约束。此次未改发布版本、未生成最终安装包、未提交或上传。

前端接入后再做按钮和风险文案验证；本轮按工作区规则只做类型检查、Web 构建、Capacitor 同步和 Java 编译，没有单测、浏览器测试或实机升级/降级结果。

协议依据：Android 官方版本控制文档 `https://developer.android.com/studio/publish/versioning`（versionCode 的防降级规则）；GitHub Releases REST 文档 `https://docs.github.com/en/rest/releases/releases`（draft/prerelease/asset digest）。本轮已读取官方页面，不以发布说明中的文字替代 APK 签名与版本码校验。
