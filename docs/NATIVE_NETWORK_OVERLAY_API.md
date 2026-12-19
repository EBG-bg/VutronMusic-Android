# 联网状态与悬浮歌词接口

以下 TypeScript 路径相对 `apps/android-vutron/src/`。原生桥接实现位于 `android/app/src/main/java/io/github/vutronmusic/personal/VutronMusicPlugin.java`，相对于 `apps/android-vutron/`。

## 网络状态与重试

`platform/vutronPlugin.ts` 中的 `VutronNetworkState`：

```ts
interface VutronNetworkState {
  enabled: boolean
  manual?: boolean
  connected?: boolean
  reason?: 'system' | 'unreachable' | null
}
```

- `enabled`：本地模式当前是否生效；`manual`：用户是否主动选择本地模式。
- `connected`：有效联网状态。`reason=null` 表示在线，`system` 表示系统没有可用联网状态，`unreachable` 表示真实请求失败后触发了离线熔断。
- `getLocalOnly()` 和 `musicNetworkChanged` 均提供上述状态；不要只根据设备连接了 Wi-Fi 或蜂窝网络判断应用可以联网。
- 新增可选桥接 `retryConnectivity(): Promise<VutronNetworkState>`，无入参，执行一次不携带账号资料的轻量探测，总截止时间为 3 秒。结果仍保留用户手动本地模式选择。

`stores/domains/authSession.ts` 实现并由 `stores/androidShell.ts` 导出：

```ts
retryConnectivity(): Promise<VutronNetworkState | undefined>
networkReason: 'system' | 'unreachable' | null | undefined
connectivityRetrying: boolean
connectivityError: string
```

调用前清除本次检查错误，重复点击不会并发发起 Store 请求，结束后恢复可重试状态。异常返回 `undefined` 并设置 `connectivityError`；探测正常完成但仍不通时返回离线状态。旧原生包缺少此桥接时，Store 兼容回退到读取网络状态。

当前台音乐请求发生传输超时或连接中断时，应用以不携带账号信息的 HEAD 复核。复核失败，或 30 秒内网易云主请求连续失败时切换到自动离线。封面、歌词、预取、联想词、主动取消和业务拒绝不触发全局离线。前台自动复检间隔为 30 秒、60 秒、120 秒，随后保持 120 秒。切换网络时重新判定，旧请求与探测不能覆盖新网络。手动本地模式不发起复检，联网恢复不改变手动选择。

## 搜索联想与首页读取

```ts
searchSuggestions?(options: { keywords: string; requestToken?: string }): Promise<{ suggestions: string[] }>
getHomeData?(): Promise<VutronHomeData>
```

- 用户在网易云搜索页输入关键词并停顿 250 毫秒后，客户端可匿名查询最多 6 个联想词。请求只发送关键词和结果上限，不携带账号 Cookie。手动离线或网络不可用时不发送。输入变化或离开搜索页时，客户端可通过 `cancelLibraryRead({ requestToken })` 取消旧请求。同一查询仍有其他调用方时保留底层请求。旧版桥接缺少该方法或读取失败时，界面继续使用已有的本地候选。
- `getHomeData()` 保留原有无参签名和返回结构。首页同时最多读取两个栏目，按原顺序合并，部分栏目失败时仍返回可用内容。全部失败时尝试读取当前账号的缓存并标记 `cached: true`。进入离线、账号切换或原生桥关闭时，取消旧读取并丢弃迟到的结果。
- 这两类读取主动取消时，原生桥返回错误码 `REQUEST_CANCELLED`。界面忽略该取消，保留正常请求的报错与恢复逻辑。

## 歌单离线回退

`stores/androidShell.ts` 的 `openPlaylist()` 在在线读取失败且存在完整快照时，返回缓存曲目，并设置：

```ts
selectedPlaylist.offlineSnapshot === true
selectedPlaylist.offlineReason // 'system' | 'unreachable' | 'request'
selectedPlaylist.tracksIncomplete === false
selectedPlaylist.tracksLoadError === ''
```

`request` 表示在线读取失败，但尚未判定整个网络离线。无完整快照时保留错误或部分列表状态，不将部分结果标为完整离线歌单。手动切换模式或账号会拒绝迟到的旧请求结果。

## 悬浮歌词

`VutronLyricOverlaySettings` 新增 `motionPreference?: 'full' | 'system' | 'reduced'` 与兼容字段 `reducedMotion?: boolean`；非法 `motionPreference` 会以 `INVALID_OVERLAY_SETTINGS` 拒绝。`stores/domains/shellOverlay.ts` 已将应用内动效偏好与解析后的减少动效状态成对同步到原生，原生备份导入导出也会保持两者一致，无需新增重复设置入口。

前奏和歌词空白行显示曲名；自然切句时原文、译文与下一句预告共用同一轨道的上下滚动进度与边缘羽化遮罩。默认切句时长约 420ms；`full` 在系统关闭动画缩放时仍保留应用内与桌面歌词切句滚动，`system` 跟随系统动画缩放与减弱动画设置，`reduced` 关闭滚动动画。悬浮窗恢复首帧直接显示当前句，避免重新展示隐藏前的旧句。

## 界面对接

根据 `networkReason` 提供简中、繁中、英文的离线原因和离线快照提示；增加调用 Store action 的重试入口，检查期间避免重复提交。`networkReason`、检查 busy/error 为临时状态，不加入备份或持久化。
