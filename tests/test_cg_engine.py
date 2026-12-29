"""LiveCG Studio v1.7.0 4단계 — cg_engine.py(송출 상태·타이머 엔진) 단위·HTTP 검증."""
import json
import threading
import time
import unittest
import urllib.request

import cg_engine
import server


class _Clock:
    def __init__(self, t=1_000_000):
        self.t = t

    def __call__(self):
        return self.t


def _cg_payload(**kw):
    base = {
        "running": True,
        "pgm_scene_id": "s-news",
        "pgm_scene": {"id": "s-news", "type": "news", "tpl": "lower",
                      "fields": {"nTitle": "제목", "nSub": "부제"}},
        "pgm_index": 0,
        "preview_id": "s-scroll",
        "scenes": [
            {"id": "s-news", "type": "news", "tpl": "lower", "fields": {"nTitle": "제목"}},
            {"id": "s-scroll", "type": "scroll", "tpl": "scroll_lower",
             "fields": {"ovTickerText": "스크롤 문구", "scLabel": "UBC", "scRepeat": "2"}},
            {"id": "s-fun", "type": "fun", "tpl": "runningman", "fields": {"fText": "예능"}},
        ],
        "fade_ms": 0,
        "auto_take": {"sec": 0, "last_take_at": 0},
        "scroll": {"scene_id": None, "phase": "idle", "started_at": 0, "repeats": 2, "span": 0, "speed_px": 0},
        "clock_offset_ms": 0,
    }
    base.update(kw)
    return base


class TestScrollTimelineMirror(unittest.TestCase):
    def test_scroll_state_at_matches_js_rules(self):
        # span 360px · speed 190px/s → 한 바퀴 360/190*1000 = 1894.7ms, 2회 = 3789.5ms
        seq = {"scene_id": "s1", "phase": "lead", "started_at": 1000, "repeats": 2, "span": 360, "speed_px": 190}
        self.assertEqual(cg_engine.scroll_state_at(seq, 5000)["phase"], "lead")
        seq["phase"] = "playing"
        st = cg_engine.scroll_state_at(seq, 1000 + 1000)
        self.assertEqual(st["phase"], "playing")
        self.assertAlmostEqual(st["offset"], 190.0, delta=0.5)
        self.assertEqual(st["pass"], 1)
        self.assertAlmostEqual(st["total_ms"], 360 / 190 * 1000 * 2, delta=1.0)
        st_mid = cg_engine.scroll_state_at(seq, 1000 + 2000)
        self.assertEqual(st_mid["pass"], 2)
        self.assertAlmostEqual(st_mid["offset"], (2000 / 1000 * 190) % 360, delta=0.5)
        st_out = cg_engine.scroll_state_at(seq, 1000 + 3800)
        self.assertEqual(st_out["phase"], "out")
        self.assertEqual(st_out["pass"], 2)
        # 측정값(span/speed)이 없으면 타임라인을 넘기지 않는다(클라이언트 측정 대기)
        unk = cg_engine.scroll_state_at({"scene_id": "s1", "phase": "playing", "started_at": 0,
                                         "repeats": 2, "span": 0, "speed_px": 0}, 10 ** 9)
        self.assertFalse(unk["computable"])
        self.assertEqual(unk["phase"], "playing")


class TestCgEngineState(unittest.TestCase):
    def setUp(self):
        self.clock = _Clock(1_000_000)
        self.frames = []
        self.engine = cg_engine.CgEngine(cg_output=server.CgOutput(), clock=self.clock,
                                         scroll_renderer=self._renderer)

    def _renderer(self, fields, phase, offset, width=None, height=None):
        w = height or 0  # noqa: F841
        self.frames.append((phase, round(float(offset), 1), width, height))
        w_, h_ = int(width), int(height)
        data = bytearray(w_ * h_ * 4)
        data[0:4] = bytes([10, 20, 30, 255])
        return bytes(data)

    def test_sync_and_derived_state(self):
        r = self.engine.sync({"client_id": "c1", "cg": _cg_payload(
            auto_take={"sec": 3, "last_take_at": self.clock.t - 5000},
            scroll={"scene_id": "s-scroll", "phase": "playing", "started_at": self.clock.t - 500,
                    "repeats": 2, "span": 360, "speed_px": 190},
            pgm_scene_id="s-scroll", pgm_index=1,
            pgm_scene={"id": "s-scroll", "type": "scroll", "tpl": "scroll_lower",
                       "fields": {"ovTickerText": "문구", "scLabel": "UBC"}})})
        self.assertGreaterEqual(r["cg_rev"], 1)
        st = self.engine.cg_state()
        self.assertEqual(st["cg"]["pgm_scene_id"], "s-scroll")
        self.assertEqual(st["scroll"]["phase"], "playing")
        self.assertAlmostEqual(st["scroll"]["offset"], 95.0, delta=1.0)
        self.assertEqual(st["auto_take"]["sec"], 3)
        self.assertTrue(st["auto_take"]["blocked_by_scroll"])  # PGM 이 스크롤 playing → 자동 넘김 막힘
        self.assertFalse(st["auto_take"]["due"])
        self.assertEqual(st["clock"]["sec"], self.clock.t // 1000)
        # 같은 값으로 다시 sync 해도 rev 는 안정적(변화 없음)
        r2 = self.engine.sync({"client_id": "c1", "cg": _cg_payload(
            auto_take={"sec": 3, "last_take_at": self.clock.t - 5000},
            scroll={"scene_id": "s-scroll", "phase": "playing", "started_at": self.clock.t - 500,
                    "repeats": 2, "span": 360, "speed_px": 190},
            pgm_scene_id="s-scroll", pgm_index=1,
            pgm_scene={"id": "s-scroll", "type": "scroll", "tpl": "scroll_lower",
                       "fields": {"ovTickerText": "문구", "scLabel": "UBC"}})})
        self.assertEqual(r2["cg_rev"], r["cg_rev"])

    def test_server_takeover_scroll_auto_out_clears_cg_output(self):
        t0 = self.clock.t
        self.engine.sync({"client_id": "c1", "cg": _cg_payload(
            pgm_scene_id="s-scroll", pgm_index=1, preview_id="s-fun",
            pgm_scene={"id": "s-scroll", "type": "scroll", "tpl": "scroll_lower",
                       "fields": {"ovTickerText": "서버가 이어서 보냄", "scLabel": "UBC",
                                  "scBg": "#0a1a33", "scAccent": "#0b4ea2", "scSize": "56"}},
            scroll={"scene_id": "s-scroll", "phase": "playing", "started_at": t0,
                    "repeats": 1, "span": 360, "speed_px": 190})})
        # 0.5초 뒤: 브라우저가 살아 있음(폴링) → 서버는 타임라인을 넘기지 않는다
        self.clock.t = t0 + 500
        self.engine.lite_state(since=0)
        res = self.engine.tick()
        self.assertFalse(res["server_active"])
        self.assertEqual(self.engine.cg_state()["scroll"]["phase"], "playing")
        # 브라우저가 닫힘: 마지막 폴링(500) 뒤 3초 넘게 무응답 → 서버 모드. 스크롤 1회(1894.7ms) 완료 → 아웃 + PGM 비움 + CG.clear
        self.clock.t = t0 + 3500
        res = self.engine.tick()
        self.assertTrue(res["server_active"])
        events = [e["type"] for e in res["events"]]
        self.assertIn("scroll_out", events)
        st = self.engine.cg_state()
        self.assertEqual(st["scroll"]["phase"], "out")
        self.assertIsNone(st["cg"]["pgm_scene_id"])
        self.assertTrue(st["server_active"])
        self.assertTrue(self.engine.cg_output._frame_is_blank(self.engine.cg_output.frame))

    def test_server_ticker_frame_synthesis_while_client_away(self):
        t0 = self.clock.t
        self.engine.sync({"client_id": "c1", "cg": _cg_payload(
            pgm_scene_id="s-scroll", pgm_index=1, preview_id="s-fun",
            pgm_scene={"id": "s-scroll", "type": "scroll", "tpl": "scroll_lower",
                       "fields": {"ovTickerText": "가나다 서버 합성", "scLabel": "UBC", "scSize": "56"}},
            scroll={"scene_id": "s-scroll", "phase": "playing", "started_at": t0,
                    "repeats": 5, "span": 1000, "speed_px": 190})})
        self.clock.t = t0 + 3000
        self.engine.tick()
        self.assertGreaterEqual(len(self.frames), 1)
        phase, offset, w, h = self.frames[-1]
        self.assertEqual(phase, "playing")
        self.assertEqual((w, h), (self.engine.width, self.engine.height))
        self.assertFalse(self.engine.cg_state()["cg"]["frame_stale"])
        self.assertFalse(self.engine.cg_output._frame_is_blank(self.engine.cg_output.frame))
        # 시간이 흐르면 offset 이 달라져 새 프레임을 다시 합성한다
        self.clock.t = t0 + 3200
        self.engine.tick()
        self.assertGreaterEqual(len(self.frames), 2)
        self.assertNotEqual(self.frames[-1][1], offset)

    def test_auto_take_advances_next_scene_when_client_absent(self):
        t0 = self.clock.t
        self.engine.sync({"client_id": "c1", "cg": _cg_payload(
            auto_take={"sec": 3, "last_take_at": t0 - 4000})})
        self.clock.t = t0 + 3000   # 3초 무응답 → 서버 모드, 자동 넘김 주기(3초) 지남
        res = self.engine.tick()
        self.assertTrue(res["server_active"])
        evs = [e for e in res["events"] if e["type"] == "auto_take"]
        self.assertEqual(len(evs), 1)
        self.assertEqual(evs[0]["scene_id"], "s-scroll")     # preview_id 장면으로 다음 TAKE
        self.assertEqual(evs[0]["scene_type"], "scroll")
        self.assertTrue(evs[0]["needs_render"])
        st = self.engine.cg_state()
        self.assertEqual(st["cg"]["pgm_scene_id"], "s-scroll")
        self.assertEqual(st["scroll"]["phase"], "lead")
        self.assertEqual(st["scroll"]["scene_id"], "s-scroll")
        self.assertEqual(st["auto_take"]["last_take_at"], self.clock.t)
        # 다음 tick 에서 서버가 스크롤 대기 띠 프레임을 합성한다
        self.clock.t += 100
        self.engine.tick()
        self.assertGreaterEqual(len(self.frames), 1)

    def test_auto_take_waits_for_scroll_lead_playing(self):
        t0 = self.clock.t
        self.engine.sync({"client_id": "c1", "cg": _cg_payload(
            pgm_scene_id="s-scroll", pgm_index=1, preview_id="s-fun",
            pgm_scene={"id": "s-scroll", "type": "scroll", "tpl": "scroll_lower",
                       "fields": {"ovTickerText": "문구", "scLabel": "UBC"}},
            auto_take={"sec": 3, "last_take_at": t0 - 9000},
            scroll={"scene_id": "s-scroll", "phase": "lead", "started_at": t0 - 5000,
                    "repeats": 2, "span": 360, "speed_px": 190})})
        self.clock.t = t0 + 3000
        res = self.engine.tick()
        self.assertEqual([e["type"] for e in res["events"]], [])
        self.assertEqual(self.engine.cg_state()["cg"]["pgm_scene_id"], "s-scroll")
        self.assertTrue(self.engine.cg_state()["auto_take"]["blocked_by_scroll"])

    def test_logo_playlist_advance_and_clock_state(self):
        t0 = self.clock.t
        logo = {
            "on_air": True, "running": True, "output_state": "decklink", "master": True,
            "overlap": True, "overlap_cleared": False, "pgm_id": "a", "selected_id": "a",
            "items": [{"id": "a", "name": "A", "on": True, "duration": 2},
                      {"id": "b", "name": "B", "on": True, "duration": 2}],
            "playlist": {"playing": True, "idx": 0, "cur_id": "a", "started_at": t0,
                         "loop": False, "mode": "all", "manual": False},
            "clock_on": True, "weather_on": False, "crossfade_sec": 0.45,
        }
        self.engine.sync({"client_id": "c1", "logo": logo,
                          "cg": _cg_payload(clock_offset_ms=1500)})
        st = self.engine.logo_state()
        self.assertEqual(st["logo"]["pgm_id"], "a")
        self.assertTrue(st["logo"]["overlap"])
        self.assertTrue(st["logo"]["clock_on"])
        self.assertEqual(st["playlist_state"]["id"], "a")
        self.assertEqual(st["clock"]["sec"], (t0 + 1500) // 1000)
        # 3초 무응답 → 서버 전환: t0+2600 → 항목 b(재생 중, 0.6초 경과), t0+4500 → 끝(마지막 유지)
        self.clock.t = t0 + 2600
        res = self.engine.tick()
        adv = [e for e in res["events"] if e["type"] == "logo_advance"]
        self.assertEqual(len(adv), 1)
        self.assertEqual(adv[0]["cur_id"], "b")
        self.assertFalse(adv[0]["ended"])
        st2 = self.engine.logo_state()
        self.assertEqual(st2["logo"]["pgm_id"], "b")
        self.assertEqual(st2["playlist_state"]["id"], "b")
        self.clock.t = t0 + 4500
        res2 = self.engine.tick()
        adv2 = [e for e in res2["events"] if e["type"] == "logo_advance"]
        self.assertTrue(adv2 and adv2[-1]["ended"])
        st3 = self.engine.logo_state()
        self.assertFalse(st3["logo"]["playlist"]["playing"])
        self.assertEqual(st3["logo"]["pgm_id"], "b")   # 마지막 로고는 유지
        # 시계 초 갱신 상태
        self.assertEqual(st3["clock"]["sec"], (self.clock.t + 1500) // 1000)

    def test_logo_playlist_loop_wraps(self):
        t0 = self.clock.t
        logo = {"items": [{"id": "a", "on": True, "duration": 1}, {"id": "b", "on": True, "duration": 1}],
                "playlist": {"playing": True, "idx": 0, "cur_id": "a", "started_at": t0, "loop": True, "mode": "all"}}
        self.engine.sync({"client_id": "c1", "logo": logo})
        self.clock.t = t0 + 3000
        self.engine.tick()
        st = self.engine.logo_state()
        # 반복(loop) 모드: 2.5초 경과 → a→b→a 순환 중 a 또는 b 로 살아 있다(playing 유지)
        self.assertTrue(st["logo"]["playlist"]["playing"])
        self.assertIn(st["logo"]["pgm_id"], ("a", "b"))

    def test_lite_state_touch_keeps_client_alive(self):
        t0 = self.clock.t
        self.engine.sync({"client_id": "c1", "cg": _cg_payload()})
        self.clock.t = t0 + 2000
        self.engine.lite_state(since=0)
        self.clock.t = t0 + 4000   # 마지막 폴링(2000) 뒤 2초 → 아직 생존(2.5초 이내)
        self.assertFalse(self.engine.cg_state()["server_active"])
        self.clock.t = t0 + 7000   # 3초 무응답 → 서버 모드
        self.assertTrue(self.engine.cg_state()["server_active"])

    def test_resolution_parameters_are_used_for_frames(self):
        frames = []

        class _AnySizeOutput:
            def __init__(self):
                self.frames = []

            def set_frame(self, data, fade_ms=0, client="", seq=0):
                self.frames.append(bytes(data))
                return True, "ok"

            def clear(self, fade_ms=0, client="", seq=0):
                self.frames.append(b"")
                return True, "ok"

        out = _AnySizeOutput()
        eng = cg_engine.CgEngine(cg_output=out, clock=self.clock, width=3840, height=2160,
                                 scroll_renderer=lambda f, p, o, width=None, height=None: (
                                     frames.append((width, height, p, o)) or bytes(width * height * 4)))
        st = eng.cg_state()
        self.assertEqual((st["frame_width"], st["frame_height"]), (3840, 2160))
        eng.sync({"client_id": "c", "cg": _cg_payload(
            pgm_scene_id="s-scroll", pgm_index=1,
            pgm_scene={"id": "s-scroll", "type": "scroll", "tpl": "scroll_lower",
                       "fields": {"ovTickerText": "4K 문구", "scLabel": "UBC"}},
            scroll={"scene_id": "s-scroll", "phase": "playing", "started_at": self.clock.t,
                    "repeats": 5, "span": 1000, "speed_px": 190})})
        self.clock.t += 4000
        eng.tick()
        self.assertTrue(frames)
        self.assertEqual(frames[-1][:2], (3840, 2160))
        self.assertEqual(len(out.frames[-1]), 3840 * 2160 * 4)

    def test_events_since_cursor(self):
        t0 = self.clock.t
        self.engine.sync({"client_id": "c1", "cg": _cg_payload(
            auto_take={"sec": 3, "last_take_at": t0 - 9000})})
        self.clock.t = t0 + 3000
        self.engine.tick()
        self.engine.tick()
        evs = self.engine.events_since(0)
        self.assertGreaterEqual(len(evs), 1)
        self.assertEqual(sum(1 for e in evs if e["type"] == "auto_take"), 1)   # 같은 주기에는 한 번만
        last_seq = evs[-1]["seq"]
        self.assertEqual(self.engine.events_since(last_seq), [])


class TestEngineThreadAndServer(unittest.TestCase):
    def test_thread_start_stop_no_leak(self):
        eng = cg_engine.CgEngine(tick_interval=0.02)
        eng.start()
        self.assertTrue(eng.is_alive())
        deadline = time.time() + 1.0
        while time.time() < deadline and eng._ticks < 2:
            time.sleep(0.02)
        self.assertGreaterEqual(eng._ticks, 2)
        self.assertTrue(eng.stop(timeout=2.0))
        self.assertFalse(eng.is_alive())
        names = [t.name for t in threading.enumerate() if t.is_alive() and t.name == "cg-engine"]
        self.assertEqual(names, [])

    def test_server_engine_thread_cleanup_on_shutdown(self):
        srv = server.make_server(0)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        try:
            self.assertTrue(srv.engine.is_alive())
            urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=2).read()
        finally:
            srv.shutdown()
            srv.server_close()
        self.assertFalse(srv.engine.is_alive())
        deadline = time.time() + 2.0
        while time.time() < deadline and any(t.name == "cg-engine" and t.is_alive() for t in threading.enumerate()):
            time.sleep(0.02)
        self.assertFalse(any(t.name == "cg-engine" and t.is_alive() for t in threading.enumerate()))

    def test_http_state_endpoints_and_sync(self):
        srv = server.make_server(0)
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            t0 = srv.engine._clock()

            def post(path, data):
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}{path}", data=json.dumps(data).encode("utf-8"),
                    headers={"Content-Type": "application/json", "X-LiveCG-Token": server.SESSION_TOKEN},
                    method="POST")
                with urllib.request.urlopen(req, timeout=5) as r:
                    return json.loads(r.read())

            def get(path):
                with urllib.request.urlopen(f"http://127.0.0.1:{port}{path}", timeout=5) as r:
                    return json.loads(r.read())

            payload = {"client_id": "cx", "cg": _cg_payload(
                pgm_scene_id="s-scroll", pgm_index=1, preview_id="s-fun",
                pgm_scene={"id": "s-scroll", "type": "scroll", "tpl": "scroll_lower",
                           "fields": {"ovTickerText": "HTTP 문구", "scLabel": "UBC"}},
                auto_take={"sec": 0, "last_take_at": 0},
                scroll={"scene_id": "s-scroll", "phase": "playing", "started_at": t0,
                        "repeats": 1, "span": 360, "speed_px": 190}),
                "logo": {"on_air": True, "running": True, "output_state": "decklink",
                         "master": True, "overlap": True, "overlap_cleared": False,
                         "pgm_id": "L1", "selected_id": "L1",
                         "items": [{"id": "L1", "on": True, "duration": 0}],
                         "playlist": {"playing": False}, "clock_on": True, "weather_on": True}}
            res = post("/api/engine/sync", payload)
            self.assertTrue(res["ok"])
            cg = get("/api/cg/state")
            self.assertEqual(cg["cg"]["pgm_scene_id"], "s-scroll")
            self.assertEqual(cg["scroll"]["phase"], "playing")
            self.assertEqual((cg["frame_width"], cg["frame_height"]), (server.CG_W, server.CG_H))
            lg = get("/api/logo-out/state")
            self.assertTrue(lg["logo"]["on_air"])
            self.assertTrue(lg["logo"]["overlap"])
            self.assertTrue(lg["logo"]["clock_on"])
            self.assertTrue(lg["logo"]["weather_on"])
            self.assertEqual(lg["logo"]["pgm_id"], "L1")
            lite = get("/api/engine/state?since=0")
            self.assertTrue(lite["ok"])
            self.assertGreater(lite["cg_rev"], 0)
            # 서버 모드 전환(결정적 시각) → 스크롤 아웃 이벤트, 클라이언트 복귀 시 since 로 받는다
            srv.engine.tick(now=t0 + 3000)
            lite2 = get(f"/api/engine/state?since={lite['server_seq']}")
            evs = [e["type"] for e in lite2["events"]]
            self.assertIn("scroll_out", evs)
            cg2 = get(f"/api/cg/state?now={t0 + 3000}")
            self.assertEqual(cg2["scroll"]["phase"], "out")
            self.assertIsNone(cg2["cg"]["pgm_scene_id"])
        finally:
            srv.shutdown()
            srv.server_close()


class TestPillowScrollRenderer(unittest.TestCase):
    def test_render_scroll_ticker_frame_is_resolution_parameterized(self):
        if cg_engine.find_korean_font() is None:
            self.skipTest("한글 TTF 글꼴 없음 — 서버 프레임 합성은 건너뜀")
        fields = {"scLabel": "UBC", "ovTickerText": "울산 날씨와 교통 정보", "scBg": "#0a1a33",
                  "scAccent": "#0b4ea2", "scColor": "#ffffff", "scSize": "56"}
        f1 = cg_engine.render_scroll_ticker_frame(fields, "playing", 10, width=960, height=540)
        self.assertIsNotNone(f1)
        self.assertEqual(len(f1), 960 * 540 * 4)
        self.assertTrue(any(f1[3::4]))
        f2 = cg_engine.render_scroll_ticker_frame(fields, "playing", 200, width=960, height=540)
        self.assertNotEqual(f1, f2)     # 문구가 흘러가며 프레임이 바뀐다
        lead = cg_engine.render_scroll_ticker_frame(fields, "lead", 0, width=960, height=540)
        self.assertNotEqual(lead, f1)   # 대기는 라벨 띠만
        # 기본 해상도는 기존 CG_W×CG_H 상수
        big = cg_engine.render_scroll_ticker_frame(fields, "lead", 0)
        self.assertEqual(len(big), cg_engine.CG_W * cg_engine.CG_H * 4)


class TestEnginePackaging(unittest.TestCase):
    def test_engine_module_is_imported_and_packaged(self):
        """cg_engine.py 가 server.py 에서 import 되고, PyInstaller(--add-data static) 와 설치형 스크립트에 포함된다."""
        from pathlib import Path
        root = Path(server.__file__).resolve().parent
        self.assertTrue((root / "cg_engine.py").is_file())
        src = (root / "server.py").read_text(encoding="utf-8")
        self.assertIn("import cg_engine", src)
        self.assertIn("cg_engine.CgEngine(", src)
        # 워크플로 파일은 수정하지 않고(권한 제약) 포함 경로만 검증한다
        wf = (root / ".github" / "workflows" / "build-windows.yml").read_text(encoding="utf-8")
        self.assertIn("server.py", wf)
        self.assertIn('--add-data "static;static"', wf)
        self.assertTrue((root / "static" / "js" / "core.js").is_file())
        iss = (root / "installer" / "LiveCGStudio.iss").read_text(encoding="utf-8")
        self.assertIn('Source: "..\\dist\\LiveCGStudio\\*"', iss)
        self.assertIn("--add-data", iss)


if __name__ == "__main__":
    unittest.main()
