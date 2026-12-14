import importlib.util
from pathlib import Path
import tempfile
import time
import tkinter as tk
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('desktop_gui',ROOT/'tools/export-desktop-playlist-gui.py')
gui=importlib.util.module_from_spec(spec); spec.loader.exec_module(gui)

class ExportGuiTest(unittest.TestCase):
    def setUp(self):
        self.root=tk.Tk(); self.root.withdraw(); self.window=gui.ExportWindow(self.root)
        self.addCleanup(self.window.close)
    def drain(self):
        deadline=time.monotonic()+5
        while self.window.busy and time.monotonic()<deadline:
            self.root.update(); time.sleep(.02)
        self.assertFalse(self.window.busy)
    def test_account_and_local_choices_are_selectable_in_actual_window(self):
        choices=[{'id':'local','name':'本地歌单','kind':'local'}, {'id':'netease:1','name':'账号歌单','kind':'account','trackCount':40}]
        with patch.object(gui.backend,'DesktopAccount',return_value=type('A',(),{'cookie':'secret'})()), patch.object(gui.backend,'list_choices',return_value={'playlists':choices}):
            self.window.load(); self.drain()
        self.assertEqual(len(self.window.list.get_children()),2)
        self.assertEqual(self.window.list.item('1')['values'],['网易云账号',40])
        self.assertNotIn('secret',self.window.status.get())
    def test_filter_preserves_ids_preview_and_invalidates_on_source_change(self):
        choices = [{'id': 'first', 'name': 'Alpha', 'kind': 'local'}, {'id': 'wanted', 'name': 'Ｂeta', 'kind': 'local'}]
        self.window.account_enabled.set(False)
        with patch.object(gui.backend, 'list_choices', return_value={'playlists': choices}):
            self.window.load()
            self.drain()
        self.window.filter.set("beTA")
        self.window.filter_rows()
        self.assertEqual(self.window.list.get_children(), ('1',))
        self.window.list.selection_set('1')
        self.root.update()
        info = dict(name="Beta", audioTracks=2, onlineTracks=1, missing=['3', '4'], lyricFiles=0, estimatedBytes=1048576)
        with patch.object(gui.backend, 'preview', return_value=info) as preview:
            self.window.preview()
            self.drain()
            self.assertEqual(preview.call_args.args[1], 'wanted')
        self.assertIn("缺失跳过 1", self.window.summary.get())
        self.assertIn("1.00 MiB", self.window.summary.get())
        self.window.database.set('another.sqlite')
        self.assertFalse(self.window.list.get_children())
        self.assertIsNone(self.window.loaded_database)

    def test_cancel_keeps_window_responsive_and_reenables_controls(self):
        def work():
            while not self.window.cancel_event.is_set(): time.sleep(.01)
            raise gui.backend.Cancelled()
        self.window.run(work); self.window.cancel(); self.drain()
        self.assertIn('已取消',self.window.status.get())
        self.assertEqual(str(self.window.export_button['state']),'normal')

if __name__=='__main__': unittest.main()
