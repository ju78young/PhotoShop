import unittest
from pathlib import Path

import server

APP = (Path(__file__).resolve().parent.parent / "static" / "app.js").read_text(encoding="utf-8")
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


if __name__ == "__main__":
    unittest.main()
