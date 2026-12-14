# 🎵 把桌面歌单带到手机

在 Windows 电脑上安装 [Python 3.10 或更高版本](https://www.python.org/downloads/windows/)。

**获取工具**　打开手机侧边栏，点「导入桌面版歌单包」旁的问号，选择「下载导出工具」。

> 💡 如果看不懂就叫ai帮你使用工具导出即可
>
> 把这份说明发给 AI 就够了，别上传账号、数据库或歌单包。

## 三步导入

1. **电脑打开工具**　解压工具包，双击 `tools` 文件夹里的 `export-desktop-playlist-gui.cmd`。
2. **导出歌单**　点「读取 / 刷新歌单」，搜索并选中歌单。可先点「预览内容」，再点「导出 ZIP…」保存。
3. **手机导入**　把导出的 ZIP 传到手机，在侧边栏点「导入桌面版歌单包」，选中 ZIP，**不用解压**。

## 常见问题

| 遇到的情况 | 怎么做 |
| --- | --- |
| 找不到数据库 | 点「选择数据库…」，在 `%APPDATA%\VutronMusic\api_cache` 里找 `vutron_music.sqlite` 或 `db.sqlite`。 |
| 没看到网易云歌单 | 保持桌面版运行并登录，勾选「包含桌面已登录账号的网易云歌单」，再刷新。 |
| 只想导出本地音频 | 取消勾选「保留未下载歌曲的在线信息」。工具会复制已有音频和同名歌词，跳过未下载的歌曲。 |
| 歌单太大 | 每包音频最多 2 GiB，分成几个小歌单再导出。 |

<details>
<summary>命令行与旧版桌面端</summary>

在 `tools` 文件夹打开 PowerShell，先列出歌单，再填入完整 ID。

```powershell
.\export-desktop-local-playlist.cmd --list
.\export-desktop-local-playlist.cmd --playlist-id "歌单ID" --output "我的歌单.zip"
```

导出账号歌单时，两条命令都加 `--account`。只导出已有音频可加 `--audio-only`。旧版桌面端读取私密歌单时可能需要先运行 `py -3 -m pip install -r requirements-export.txt`。

</details>
