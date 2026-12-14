"""VutronMusic desktop playlist export window (Tkinter)."""
from __future__ import annotations
import importlib.util
from pathlib import Path
import queue
import threading
import unicodedata
import tkinter as tk
from tkinter import filedialog, messagebox, ttk

spec = importlib.util.spec_from_file_location("desktop_export", Path(__file__).with_name("export-desktop-local-playlist.py"))
backend = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backend)


class ExportWindow:
    def __init__(self, root):
        self.root = root
        root.title("Vutron Music - 歌单导出工具")
        scale = max(1.0, root.winfo_fpixels("1i") / 96)
        width = min(round(820 * scale), root.winfo_screenwidth() - 48)
        height = min(round(640 * scale), root.winfo_screenheight() - 100)
        root.geometry(f"{width}x{height}")
        root.minsize(min(width, 640), min(height, 510))
        ttk.Style(root).configure("Treeview", rowheight=round(27 * scale))
        self.events = queue.Queue(); self.cancel_event = threading.Event()
        self.busy = False; self.closed = False; self.account = None; self.choices = []; self.loaded_database = None
        self.database = tk.StringVar(value=str(backend.default_database()))
        self.account_enabled = tk.BooleanVar(value=True)
        self.include_online = tk.BooleanVar(value=True)
        self.status = tk.StringVar(value="待读取歌单")
        self.filter = tk.StringVar()
        self.count = tk.StringVar()
        self.summary = tk.StringVar(value="未选择歌单")
        self.filter_id = None
        self.loaded_account = None
        box = ttk.Frame(root, padding=16); box.pack(fill="both", expand=True)
        ttk.Label(box, text="VutronMusic 桌面歌单", font=("Microsoft YaHei UI", 13, "bold")).pack(anchor="w")
        path = ttk.Frame(box); path.pack(fill="x", pady=(12, 8))
        self.path_field = ttk.Entry(path, textvariable=self.database)
        self.path_field.pack(side="left", fill="x", expand=True)
        self.browse = ttk.Button(path, text="选择数据库…", command=self.pick_database); self.browse.pack(side="left", padx=(8, 0))
        options = ttk.Frame(box); options.pack(fill="x")
        self.account_toggle = ttk.Checkbutton(options, text="包含桌面已登录账号的网易云歌单", variable=self.account_enabled); self.account_toggle.pack(side="left")
        self.refresh = ttk.Button(options, text="读取 / 刷新歌单", command=self.load); self.refresh.pack(side="right")
        search = ttk.Frame(box)
        search.pack(fill="x", pady=(12, 4))
        ttk.Label(search, text="搜索歌单").pack(side="left", padx=(0, 8))
        self.search = ttk.Entry(search, textvariable=self.filter)
        self.search.pack(side="left", fill="x", expand=True)
        ttk.Label(search, textvariable=self.count).pack(side="right", padx=(8, 0))
        self.filter.trace_add("write", self.schedule_filter)
        footer = ttk.Frame(box)
        footer.pack(side="bottom", fill="x")
        table = ttk.Frame(box)
        table.pack(fill="both", expand=True, pady=(4, 10))
        self.list = ttk.Treeview(table, columns=("kind", "count"), show="tree headings", selectmode="browse")
        self.list.heading("#0", text="歌单名称"); self.list.heading("kind", text="来源"); self.list.heading("count", text="歌曲数")
        self.list.column("#0", width=340, minwidth=120)
        self.list.column("kind", width=round(145 * scale), stretch=False)
        self.list.column("count", width=round(95 * scale), stretch=False, anchor="center")
        self.list.bind("<<TreeviewSelect>>", self.selection_changed)
        self.list.bind("<Double-1>", lambda _: self.preview())
        self.list.bind("<Return>", lambda _: self.preview())
        scroll = ttk.Scrollbar(table, orient="vertical", command=self.list.yview)
        self.list.configure(yscrollcommand=scroll.set); scroll.pack(side="right", fill="y"); self.list.pack(fill="both", expand=True)
        ttk.Label(footer, textvariable=self.summary, anchor="w", font=("Microsoft YaHei UI", 10, "bold")).pack(fill="x")
        self.online_toggle = ttk.Checkbutton(footer, text="保留未下载歌曲的在线信息", variable=self.include_online, command=self.selection_changed)
        self.online_toggle.pack(anchor="w")
        self.progress = ttk.Progressbar(footer, maximum=100)
        self.progress.pack(fill="x", pady=(8, 0))
        status = ttk.Label(footer, textvariable=self.status, anchor="w")
        status.pack(fill="x", pady=8)
        actions = ttk.Frame(footer)
        actions.pack(fill="x")
        self.cancel_button = ttk.Button(actions, text="取消当前操作", command=self.cancel, state="disabled")
        self.cancel_button.pack(side="left")
        self.export_button = ttk.Button(actions, text="导出 ZIP…", command=self.export)
        self.export_button.pack(side="right")
        self.preview_button = ttk.Button(actions, text="预览内容", command=self.preview)
        self.preview_button.pack(side="right", padx=8)
        self.controls = (self.browse, self.refresh, self.export_button, self.preview_button,
                         self.account_toggle, self.online_toggle, self.search, self.path_field)
        self.database.trace_add("write", self.invalidate)
        self.account_enabled.trace_add("write", self.invalidate)
        root.protocol("WM_DELETE_WINDOW", self.close)
        self.poll_id = root.after(80, self.poll)

    def invalidate(self, *_):
        self.account = None
        self.loaded_database = None
        self.choices = []
        self.filter_rows()
        self.status.set("来源已更改，请重新读取歌单")

    def schedule_filter(self, *_):
        if self.filter_id is not None:
            self.root.after_cancel(self.filter_id)
        self.filter_id = self.root.after(120, self.filter_rows)

    def filter_rows(self):
        if self.filter_id is not None:
            self.root.after_cancel(self.filter_id)
            self.filter_id = None
        def normalized(name):
            return unicodedata.normalize("NFKC", name).casefold().strip()
        needle = normalized(self.filter.get())
        selected = self.list.selection()
        self.list.delete(*self.list.get_children())
        kinds = {"local": "本地", "account": "网易云账号", "account-cache": "已保存在线歌单"}
        for index, item in enumerate(self.choices):
            if needle not in normalized(item["name"]):
                continue
            count = item.get("trackCount", len(item["trackIds"]) if "trackIds" in item else "—")
            self.list.insert("", "end", iid=str(index), text=item["name"], values=(kinds[item["kind"]], count))
        self.count.set(f"{len(self.list.get_children())} / {len(self.choices)}")
        if selected and self.list.exists(selected[0]):
            self.list.selection_set(selected[0])
        self.selection_changed()

    def selection_changed(self, *_):
        selected = self.list.selection()
        if not selected:
            self.summary.set("没有匹配的歌单" if self.choices and not self.list.get_children() else "未选择歌单")
            return
        item = self.choices[int(selected[0])]
        self.summary.set(item["name"])

    def selected(self):
        if self.busy:
            return
        if self.loaded_database != Path(self.database.get()).resolve():
            self.status.set("请先读取歌单")
            return
        selected = self.list.selection()
        if not selected:
            self.status.set("请选择一个歌单")
            return
        return self.choices[int(selected[0])]

    def preview(self):
        item = self.selected()
        if not item:
            return
        path = self.loaded_database
        include = self.include_online.get()
        account = self.account if item["kind"] == "account" else None
        self.status.set("正在检查音频和歌词…")
        self.run(lambda: {"type": "preview", "id": item["id"], "data": backend.preview(
            path, str(item["id"]), account=account, selection=item,
            include_online=include, cancel=self.cancel_event.is_set)})

    def pick_database(self):
        value = filedialog.askopenfilename(title="选择 VutronMusic 数据库", filetypes=[("SQLite 数据库", "*.sqlite *.db"), ("所有文件", "*")])
        if value: self.database.set(value)

    def run(self, operation):
        if self.busy: return
        self.busy = True; self.cancel_event.clear(); self.progress["value"] = 0
        for control in self.controls: control.configure(state="disabled")
        self.cancel_button.configure(state="normal")
        self.progress.configure(mode="indeterminate")
        self.progress.start(15)
        def worker():
            try: self.events.put(("result", operation()))
            except backend.Cancelled: self.events.put(("cancelled", None))
            except Exception as error: self.events.put(("error", str(error)))
            finally: self.events.put(("done", None))
        threading.Thread(target=worker, daemon=True).start()

    def load(self):
        path = Path(self.database.get()); include = self.account_enabled.get()
        self.invalidate()
        self.status.set("正在读取歌单…")
        def operation():
            account, warning = None, ""
            if include:
                try:
                    account = backend.DesktopAccount(path, cancel=self.cancel_event.is_set)
                    result = backend.list_choices(path, account)
                except backend.Cancelled: raise
                except Exception as error:
                    warning = "未能读取账号歌单，请确认桌面版正在运行并已登录。"; account = None; result = backend.list_choices(path)
            else: result = backend.list_choices(path)
            backend.check_cancel(self.cancel_event.is_set)
            return {"type": "list", "choices": result["playlists"], "account": account, "warning": warning,
                "sessionLimited": include and account is not None and not bool(account.cookie), "database": path.resolve()}
        self.run(operation)

    def export(self):
        item = self.selected()
        if not item:
            return
        filename = "".join(c if c not in '<>:"/\\|?*' else "_" for c in item["name"][:96]).rstrip(". ") or "playlist"
        output = filedialog.asksaveasfilename(title="保存歌单包", initialfile=filename + ".zip", defaultextension=".zip", confirmoverwrite=False, filetypes=[("歌单 ZIP", "*.zip")])
        if not output: return
        overwrite = Path(output).exists()
        if overwrite and not messagebox.askyesno("文件已存在", "确定替换已有的歌单包？", default="no"): return
        path = Path(self.database.get()); include = self.include_online.get(); account = self.account
        self.status.set("正在准备歌曲和本地音频…")
        def progress(done, total, name): self.events.put(("progress", (done, total, name)))
        self.run(lambda: {"type": "export", "data": backend.export(path, str(item["id"]), Path(output),
            overwrite=overwrite, account=account if item["kind"] == "account" else None, selection=item,
            include_online=include, progress=progress, cancel=self.cancel_event.is_set)})

    def cancel(self):
        self.cancel_event.set(); self.status.set("正在取消…")

    def poll(self):
        if self.closed: return
        for _ in range(100):
            try: kind, value = self.events.get_nowait()
            except queue.Empty: break
            if kind == "progress":
                if self.cancel_event.is_set():
                    continue
                if str(self.progress["mode"]) == "indeterminate":
                    self.progress.stop()
                    self.progress.configure(mode="determinate")
                done, total, name = value; self.progress["value"] = done * 100 / max(total, 1)
                self.status.set(f"{done / 1048576:.1f} / {total / 1048576:.1f} MiB · {name}")
            elif kind == "result":
                if value["type"] == "list":
                    self.loaded_database = value["database"]
                    self.account = value["account"]; self.choices = value["choices"]
                    self.filter_rows()
                    self.status.set(value["warning"] or ("部分账号歌单可能不可用" if value["sessionLimited"] else f"已读取 {len(self.choices)} 个歌单"))
                elif value["type"] == "preview":
                    data = value["data"]
                    selected = self.list.selection()
                    if selected and self.choices[int(selected[0])]["id"] == value["id"]:
                        skipped = max(0, len(data["missing"]) - data["onlineTracks"])
                        self.summary.set(f"本地音频 {data['audioTracks']} · 仅在线 {data['onlineTracks']} · 缺失跳过 {skipped} · 歌词 {data['lyricFiles']} · 约 {data['estimatedBytes'] / 1048576:.2f} MiB")
                        self.status.set(f"已检查 {data['name']}")
                    else:
                        self.status.set("歌单选择已变化")
                else:
                    data = value["data"]
                    self.progress.stop()
                    self.progress.configure(mode="determinate", value=100)
                    self.status.set(f"已导出 {data['tracks']} 首：本地音频 {data['audioTracks']} 首，在线资料 {data['onlineTracks']} 首，同名歌词 {data.get('lyricFiles', 0)} 份。保存至 {data['output']}" + (f"；{len(data['skippedLyrics'])} 份歌词超过 256 KiB，未复制" if data.get('skippedLyrics') else ""))
            elif kind == "cancelled": self.status.set("已取消，原始文件和已有导出包均保留。")
            elif kind == "error": self.status.set("操作失败：" + value)
            elif kind == "done":
                if str(self.progress["mode"]) == "indeterminate":
                    self.progress.stop()
                    self.progress.configure(mode="determinate", value=0)
                self.busy = False; self.cancel_button.configure(state="disabled")
                for control in self.controls: control.configure(state="normal")
        self.poll_id = self.root.after(80, self.poll)

    def close(self):
        if self.busy:
            if not messagebox.askokcancel("正在处理", "取消当前操作并在清理完成后关闭？"): return
            self.cancel(); self.root.after(100, self.close_when_idle); return
        if self.filter_id is not None:
            self.root.after_cancel(self.filter_id)
        self.closed = True; self.root.after_cancel(self.poll_id); self.root.destroy()

    def close_when_idle(self):
        if self.busy: self.root.after(100, self.close_when_idle)
        else: self.close()


if __name__ == "__main__":
    root = tk.Tk(); window = ExportWindow(root); root.mainloop()
