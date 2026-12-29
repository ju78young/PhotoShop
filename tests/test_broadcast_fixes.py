import unittest
from pathlib import Path

import server

_ROOT = Path(__file__).resolve().parent.parent
# v1.7.0: static/app.js → static/js/{core,editor,broadcast,scroll,logo,boot}.js 로 분리 — 로드 순서대로 합쳐 검사
APP = "\n".join(
    (_ROOT / "static" / "js" / name).read_text(encoding="utf-8")
    for name in ("core.js", "editor.js", "broadcast.js", "scroll.js", "logo.js", "boot.js")
)
SIZE = server.CG_W * server.CG_H * 4


class TestFrameOrder(unittest.TestCase):
    def test_late_frame_does_not_override_clear(self):
        out = server.CgOutput()
        out.clear(0, "a", 2)
        out.set_frame(b"\xff" * SIZE, 0, "a", 1)
        self.assertTrue(out._frame_is_blank(out.frame))

    def test_newer_and_unnumbered_frames_apply(self):
        out = server.CgOutput()
        out.clear(0, "a", 2)
        out.set_frame(b"\xff" * SIZE, 0, "a", 3)
        self.assertFalse(out._frame_is_blank(out.frame))
        out.clear()
        out.set_frame(b"\xff" * SIZE, 0, "b", 1)
        self.assertFalse(out._frame_is_blank(out.frame))

    def test_bad_values_are_ignored(self):
        self.assertEqual(server.frame_order({"client": ["a"], "seq": ["x"]}), ("", 0))
        self.assertEqual(server.frame_order([]), ("", 0))


class TestClientFixes(unittest.TestCase):
    def test_tokens(self):
        for token in ("frameHeaders()", "scrollSeqBeginLead(scene);\n    if(state.cgRunning)",
                      "sq.sceneId===state.cgPgmId", "state.logoOut.clockSec", "state.logoOverlapCleared?[]"):
            self.assertIn(token, APP.replace("\r\n", "\n"))


class TestAppWindowFlags(unittest.TestCase):
    """v1.7.0: 앱 창(Edge/Chrome --app)이 백그라운드에서도 타이머를 늦추지 않게 하는 플래그 3종."""

    def test_background_timer_throttling_disabled(self):
        calls = []

        class _FakePopen:
            def __init__(self, cmd, **kwargs):
                calls.append(list(cmd))

        orig_find, orig_popen = server.find_app_browser, server.subprocess.Popen
        server.find_app_browser = lambda: "chrome.exe"
        server.subprocess.Popen = _FakePopen
        try:
            ok = server.open_app_window("http://127.0.0.1:8795/")
        finally:
            server.find_app_browser = orig_find
            server.subprocess.Popen = orig_popen
        self.assertTrue(ok)
        self.assertEqual(len(calls), 1)
        cmd = calls[0]
        self.assertIn("--app=http://127.0.0.1:8795/", cmd)
        for flag in ("--disable-background-timer-throttling",
                     "--disable-renderer-backgrounding",
                     "--disable-backgrounding-occluded-windows"):
            self.assertIn(flag, cmd)


if __name__ == "__main__":
    unittest.main()
