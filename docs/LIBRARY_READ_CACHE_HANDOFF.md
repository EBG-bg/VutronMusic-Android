# 音乐库读取与缓存接口交接

日期：2026-12-05。此改动保留现有页面接口，仅增加可选参数；无需迁移账号、设置或备份。

## 读取生命周期

- `apps/android-vutron/src/platform/vutronPlugin.ts`：`getPlaylistTracks`、`getNeteaseRadios`、`getNeteaseRadioDetail`、`getNeteaseRadioPrograms`、`getNeteaseRadioProgram` 支持可选 `requestToken: string`。
- `src/plugins/bridge.ts`：`callMusicPlugin` 同样支持 `requestToken`；只对音乐库已知只读方法启用取消。播放地址、登录、订阅和歌单写入不纳入此范围。
- 两个桥接接口均新增 `cancelLibraryRead({ requestToken }): Promise<{ cancelled: boolean }>`。`cancelled` 表示是否取消了已登记调用；尚未登记的 token 也会短期记忆，覆盖先取消后登记的竞争。
- `src/platform/libraryReadRequests.ts` 提供 `createLibraryReadScope(bridge, owner)`；`run(slot, token => bridgeRead({ requestToken: token }))` 自动替换同槽旧请求，`cancel(slot?)` 取消单槽或全部读取。不同页面/实例应各自创建 scope。旧桥仍可丢弃过期结果，但不能保证底层停止。
- 相同账号、方法与参数的同时读取在原生合并；取消一个调用不影响其余订阅者。最后一个订阅者取消后断开该读取的连接，排队任务跳过执行；插件运行时按调用取消 HTTP，不用关闭整个插件取消页面读取。
- 读取总预算为 30 秒，包含排队。`REQUEST_CANCELLED` 是主动取消，不显示失败弹窗；`REQUEST_TIMEOUT` / `REQUEST_BUSY` 应显示可重试错误。原有平台错误码继续透传。任意第三方插件自身的阻塞代码仍受既有宿主超时约束，不能据此保证所有插件即时停止。

## 已接线的 Store

- `bilibiliLibrary.ts` 的 `suspendBilibiliRequests()` / `closeBilibiliFavorite()`、`neteaseRadio.ts` 的 `suspendNeteaseRadioRequests()` / `closeNeteaseRadio()` 现在会取消底层读取并释放 loading；页面离开/关闭详情沿用这些入口。取消不会清空已成功读取的目录，关闭详情仍按原约定清理详情。实际失败保留错误，合法空列表保持空态。
- `androidShell.ts` 的 `openPlaylist(playlist, { forceRefresh?: boolean } = {})`：同账号 30 秒内可复用刚成功保存的完整快照；返回 `reused: true`，不标记离线。当前详情再次调用默认强制刷新；已有加载时重复点击不重新排队，显式 `forceRefresh: true` 可取消并重试。新前端刷新入口建议显式传此参数。
- `VutronPlaylistTracksResult.cached` 仍仅表示离线快照回退；`reused` 不应触发离线提示。手动离线、离页、账号变化取消读取；自动断网保留原有快照回退路径。
- `usePluginLibrary.ts` 保留 6 份页面快照及原内存预算。未淘汰页面仍恢复旧位置；已淘汰页面只恢复首批响应并回到顶部，不再自动重拉全部旧分页。继续加载、完整排序和完整队列所需的显式读取保持原入口。

## 缓存行为

- 自动音频缓存改为稳定播放约 10 秒后提交，切歌取消过期自动下载；用户显式下载保留，关闭自动缓存也不取消手动任务。仍是独立于流式播放的完整文件下载，尚未共用播放器字节缓存。
- 插件封面无法落盘时，显示结果在原生作短期复用：最多 64 项、估算字符串预算 8 MiB、有效期 120 秒；账号/服务器修订隔离，清缓存时清理，不写备份。
- 缓存音频首次或文件身份/大小/时间变化后仍做完整 SHA-256 校验；本进程内未变化文件复用验证。预取只做轻量存在性检查，真正播放继续校验。

## 前端集成状态（2026-12-06）

`src/platform/featureErrors.ts` 已为 Bilibili、电台和整合歌单补齐 `REQUEST_TIMEOUT` / `REQUEST_BUSY` 的简中、繁中、英文提示，并支持 `REQUEST_` 前缀及方括号归一化。`REQUEST_CANCELLED` 返回空字符串，已有页面按非空文案展示错误。自定义直接桥接调用仍须取消并忽略主动取消，或使用上述 scope；没有新增设置或备份字段。

`platformLibraries.test.cjs` / `platformFixesFrontend.test.cjs` 的装载器已接入本仓库真实 `libraryReadRequests.ts`。静态发现其缺失 helper 时的备用实现仍提供 `begin/cancel/cancelAll`，与真实 `run/cancel/pending` 接口不一致；完整仓库不会进入该分支，缺文件的旧快照兼容性尚未修复。

本次实际完成类型检查、Web 构建与 Capacitor 同步；未运行单元测试、浏览器或设备验证。测试文件合入不等于测试通过，本文不表示已完成真实账号、流量或性能验收。
