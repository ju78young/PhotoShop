"""LiveCG Studio v1.8.0 — CasparCG 백그라운드 자동 연동 검증.

  1. casparcg.config XML 자동 생성 (1080i59.94 / 1080p59.94 / 2160p59.94 · DeckLink 2포트/4포트)
  2. casparcg.exe 자동 탐색(auto_detect_casparcg_exe) · resolve
  3. AMCP TCP 클라이언트 — 가짜 AMCP TCP 서버로 VERSION · PLAY · STOP · CLEAR ·
     CG ADD/UPDATE/STOP · MIXER OPACITY · 연결 실패/타임아웃/재연결
  4. 프로세스 라이프사이클(모의 프로세스) — 자동 실행 · PID 파일 · keep_alive_on_close ·
     명시적 중지 · 좀비 PID 정리 · 새벽 자동 재기동 · auto_start 기본 True
  5. API 엔드포인트(status/config/preview-xml/test/detect/start/stop) · make_server 자동 실행
  6. clock_sync 정각(00ms) 정렬 계산 (cg_engine + casparcg_adapter)
  7. 정적 UI 토큰 · 헤드리스 Chromium E2E (설정 저장·새로고침 복원·XML 미리보기·스크린샷)
"""
import contextlib
import datetime
import json
import os
import shutil
import socket
import socketserver
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import casparcg_adapter  # noqa: E402
import cg_engine  # noqa: E402
import server  # noqa: E402


# ---------------------------------------------------------------------------
# 가짜 AMCP TCP 서버
# ---------------------------------------------------------------------------
class _AmcpHandler(socketserver.StreamRequestHandler):
    def handle(self):
        srv = self.server
        while True:
            line = self.rfile.readline()
            if not line:
                break
            cmd = line.decode("utf-8", "replace").strip()
            if not cmd:
                continue
            srv.commands.append(cmd)
            if getattr(srv, "silent", False):
                time.sleep(0.6)
                continue
            up = cmd.upper()
            if up == "VERSION":
                resp = b"2.4.0\r\n201 VERSION OK\r\n"
            elif up.startswith("PLAY "):
                resp = b"202 PLAY OK\r\n"
            elif up.startswith("STOP "):
                resp = b"202 STOP OK\r\n"
            elif up.startswith("CLEAR "):
                resp = b"202 CLEAR OK\r\n"
            elif up.startswith("CG "):
                resp = b"202 CG OK\r\n"
            elif up.startswith("MIXER "):
                resp = b"202 MIXER OK\r\n"
            else:
                resp = b"400 ERROR\r\n"
            try:
                self.wfile.write(resp)
                self.wfile.flush()
            except Exception:
                break
            if up.startswith("PLAY ") and "DROP-CONN" in up:
                return   # 다음 명령에서 클라이언트가 재연결해야 한다


class _AmcpServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, addr, handler):
        super().__init__(addr, handler)
        self.commands = []
        self.silent = False


@contextlib.contextmanager
def _fake_amcp(silent=False):
    srv = _AmcpServer(("127.0.0.1", 0), _AmcpHandler)
    srv.silent = silent
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        yield srv, port
    finally:
        try:
            srv.shutdown()
        except Exception:
            pass
        try:
            srv.server_close()
        except Exception:
            pass


def _closed_port():
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


# ---------------------------------------------------------------------------
# 1. 설정 정규화 · XML 생성
# ---------------------------------------------------------------------------
class TestCasparConfigXml(unittest.TestCase):
    def test_defaults_match_plan(self):
        cfg = casparcg_adapter.default_config()
        self.assertEqual(cfg["engine_mode"], "native")          # 기본은 기존 자체 엔진
        self.assertTrue(cfg["auto_start"])                      # 자동 실행 기본 ON
        self.assertTrue(cfg["keep_alive_on_close"])             # 24시간 모드 기본 ON
        self.assertEqual(cfg["daily_restart_time"], "")         # 새벽 재기동 기본 OFF
        self.assertEqual(cfg["amcp_host"], "127.0.0.1")
        self.assertEqual(cfg["amcp_port"], 5250)
        self.assertEqual(cfg["format"], "1080i59.94")
        self.assertEqual(cfg["decklink_channels"], 1)
        self.assertEqual(cfg["decklink_ports"][0], {"fill": "1", "key": "2"})
        self.assertEqual(cfg["decklink_ports"][1], {"fill": "3", "key": "4"})
        self.assertEqual(casparcg_adapter.LAYERS, {"subtitle": 10, "scroll": 20, "logo": 30, "clock_weather": 40})
        self.assertEqual(casparcg_adapter.LAYERS_KO, {"자막": 10, "스크롤": 20, "로고": 30, "시계/날씨": 40})
        self.assertEqual(casparcg_adapter.layer_for("자막"), 10)
        self.assertEqual(casparcg_adapter.layer_for("scroll"), 20)
        self.assertEqual(casparcg_adapter.layer_for("로고"), 30)
        self.assertEqual(casparcg_adapter.layer_for("clock_weather"), 40)

    def test_normalize_rejects_bad_values(self):
        cfg = casparcg_adapter.normalize_config({
            "engine_mode": "weird", "amcp_port": "nope", "amcp_host": "bad host!",
            "format": "9999i", "decklink_channels": 9, "daily_restart_time": "25:99",
            "buffer_depth": -5, "latency": "turbo",
            "decklink_ports": [{"fill": "0", "key": "1"}],
        })
        self.assertEqual(cfg["engine_mode"], "native")
        self.assertEqual(cfg["amcp_port"], 5250)
        self.assertEqual(cfg["amcp_host"], "127.0.0.1")
        self.assertEqual(cfg["format"], "1080i59.94")
        self.assertEqual(cfg["decklink_channels"], 2)
        self.assertEqual(cfg["daily_restart_time"], "")
        self.assertEqual(cfg["buffer_depth"], 1)
        self.assertEqual(cfg["latency"], "normal")
        # 잘못된 fill 0 → 기본 1, key 1 == fill → 단일 장치(key "")
        self.assertEqual(cfg["decklink_ports"][0], {"fill": "1", "key": ""})

        ok = casparcg_adapter.normalize_config({"daily_restart_time": "4:05"})
        self.assertEqual(ok["daily_restart_time"], "")   # HH:MM 두 자리만 인식
        ok2 = casparcg_adapter.normalize_config({"daily_restart_time": "04:05"})
        self.assertEqual(ok2["daily_restart_time"], "04:05")

    def _xml(self, **cfg):
        xml = casparcg_adapter.build_casparcg_config_xml(cfg)
        root = ET.fromstring(xml)   # 표준 ElementTree 파싱 유효성
        self.assertEqual(root.tag, "configuration")
        return root, xml

    def test_xml_formats_and_single_channel_2ports(self):
        for fmt, mode in (("1080i59.94", "1080i5994"), ("1080p59.94", "1080p5994"),
                          ("2160p59.94", "2160p5994")):
            root, _ = self._xml(format=fmt, decklink_channels=1, amcp_port=5250)
            self.assertEqual(root.find("./channels/channel/video-mode").text, mode)
            chans = root.findall("./channels/channel")
            self.assertEqual(len(chans), 1)
            dl = chans[0].find("./consumers/decklink")
            self.assertEqual(dl.find("device").text, "1")
            self.assertEqual(dl.find("key-device").text, "2")
            self.assertEqual(dl.find("keyer").text, "external_separate_device")
            self.assertEqual(dl.find("embedded-audio").text, "true")
            self.assertEqual(dl.find("latency").text, "normal")
            self.assertEqual(dl.find("buffer-depth").text, "3")
            self.assertEqual(root.find("./controllers/tcp/port").text, "5250")
            self.assertEqual(root.find("./controllers/tcp/protocol").text, "AMCP")
            self.assertEqual(root.find("./paths/media-path").text, "media/")
            self.assertEqual(root.find("./paths/template-path").text, "templates/")

    def test_xml_two_channels_4ports_custom_port(self):
        root, _ = self._xml(format="1080p59.94", decklink_channels=2, amcp_port=5260,
                            decklink_ports=[{"fill": "1", "key": "2"}, {"fill": "3", "key": "4"}])
        chans = root.findall("./channels/channel")
        self.assertEqual(len(chans), 2)
        d1 = chans[0].find("./consumers/decklink")
        d2 = chans[1].find("./consumers/decklink")
        self.assertEqual((d1.find("device").text, d1.find("key-device").text), ("1", "2"))
        self.assertEqual((d2.find("device").text, d2.find("key-device").text), ("3", "4"))
        self.assertEqual(chans[1].find("video-mode").text, "1080p5994")
        self.assertEqual(root.find("./controllers/tcp/port").text, "5260")

    def test_xml_single_device_without_key_uses_default_keyer(self):
        root, _ = self._xml(format="2160p59.94", decklink_channels=1,
                            decklink_ports=[{"fill": "1", "key": ""}])
        dl = root.find("./channels/channel/consumers/decklink")
        self.assertEqual(dl.find("device").text, "1")
        self.assertIsNone(dl.find("key-device"))
        self.assertEqual(dl.find("keyer").text, "default")

    def test_save_config_writes_xml_and_settings(self):
        td = tempfile.mkdtemp(prefix="casparcfg_")
        try:
            ad = casparcg_adapter.CasparCgAdapter(data_root_fn=lambda: Path(td))
            res = ad.save_config({"engine_mode": "casparcg", "format": "2160p59.94",
                                  "decklink_channels": 2, "amcp_port": 5251,
                                  "daily_restart_time": "04:00"})
            self.assertTrue(res["ok"], res)
            fp = Path(td) / "casparcg" / "casparcg.config"
            self.assertTrue(fp.exists())
            xml = fp.read_text(encoding="utf-8")
            root = ET.fromstring(xml)
            self.assertEqual(root.find("./channels/channel/video-mode").text, "2160p5994")
            self.assertEqual(len(root.findall("./channels/channel")), 2)
            self.assertEqual(root.find("./controllers/tcp/port").text, "5251")
            saved = json.loads((Path(td) / "settings.json").read_text(encoding="utf-8"))
            self.assertEqual(saved["casparcg"]["engine_mode"], "casparcg")
            self.assertEqual(saved["casparcg"]["amcp_port"], 5251)
            # preview-xml 은 파일을 바꾸지 않는다
            prev = ad.preview_xml({"format": "1080i59.94", "decklink_channels": 1})
            self.assertEqual(prev["video_mode"], "1080i5994")
            self.assertIn("1080i5994", prev["xml"])
            self.assertEqual(fp.read_text(encoding="utf-8"), xml)
            # 잘못된 시각은 경고 + 꺼짐으로 저장
            warn = ad.save_config({"daily_restart_time": "4시"})
            self.assertTrue(warn["ok"])
            self.assertEqual(warn["config"]["daily_restart_time"], "")
            self.assertTrue(warn["warnings"])
        finally:
            shutil.rmtree(td, ignore_errors=True)


# ---------------------------------------------------------------------------
# 2. casparcg.exe 자동 탐색
# ---------------------------------------------------------------------------
class TestAutoDetectExe(unittest.TestCase):
    def test_app_folder_beside_casparcg_exe(self):
        td = Path(tempfile.mkdtemp(prefix="casparapp_"))
        try:
            exe = td / "casparcg" / "casparcg.exe"
            exe.parent.mkdir(parents=True)
            exe.write_bytes(b"MZ")
            got = casparcg_adapter.auto_detect_casparcg_exe(app_dir=td, env={}, which=lambda n: None)
            self.assertEqual(got, str(exe))
            info = casparcg_adapter.resolve_casparcg_exe({"exe_path": ""}, app_dir=td, env={}, which=lambda n: None)
            self.assertTrue(info["found"])
            self.assertEqual(info["source"], "app_folder")
            self.assertEqual(info["auto_detected"], str(exe))
        finally:
            shutil.rmtree(td, ignore_errors=True)

    def test_windows_common_paths(self):
        fake = {r"C:\CasparCG\Server\casparcg.exe", r"C:\Program Files\CasparCG\casparcg.exe"}
        got = casparcg_adapter.auto_detect_casparcg_exe(
            app_dir="/nonexistent-app", env={}, which=lambda n: None,
            exists=lambda p: p in fake)
        self.assertEqual(got, r"C:\CasparCG\Server\casparcg.exe")
        info = casparcg_adapter.resolve_casparcg_exe({}, app_dir="/nonexistent-app", env={},
                                                     which=lambda n: None, exists=lambda p: p in fake)
        self.assertEqual(info["source"], "casparcg_dir")
        # Program Files 만 있을 때
        fake2 = {r"C:\Program Files\CasparCG\casparcg.exe"}
        self.assertEqual(casparcg_adapter.auto_detect_casparcg_exe(
            app_dir="/nonexistent-app", env={}, which=lambda n: None, exists=lambda p: p in fake2),
            r"C:\Program Files\CasparCG\casparcg.exe")

    def test_path_env_and_configured(self):
        self.assertEqual(casparcg_adapter.auto_detect_casparcg_exe(
            app_dir="/nonexistent-app", env={}, which=lambda n: r"D:\tools\casparcg.exe" if n == "casparcg.exe" else None,
            exists=lambda p: False), r"D:\tools\casparcg.exe")
        # 환경변수 우선
        self.assertEqual(casparcg_adapter.auto_detect_casparcg_exe(
            app_dir="/nonexistent-app", env={"PHOTOSHOP_CASPARCG_EXE": r"E:\ccg\casparcg.exe"},
            which=lambda n: None, exists=lambda p: p == r"E:\ccg\casparcg.exe"), r"E:\ccg\casparcg.exe")
        # 설정 경로가 유효하면 settings 출처
        info = casparcg_adapter.resolve_casparcg_exe(
            {"exe_path": r"F:\my\casparcg.exe"}, app_dir="/nonexistent-app", env={}, which=lambda n: None,
            exists=lambda p: p == r"F:\my\casparcg.exe")
        self.assertEqual(info["source"], "settings")
        self.assertEqual(info["path"], r"F:\my\casparcg.exe")
        # 설정 경로가 잘못돼도 자동 탐색으로 폴백
        info2 = casparcg_adapter.resolve_casparcg_exe(
            {"exe_path": r"F:\wrong\casparcg.exe"}, app_dir="/nonexistent-app", env={},
            which=lambda n: None, exists=lambda p: p == r"C:\CasparCG\Server\casparcg.exe")
        self.assertTrue(info2["found"])
        self.assertTrue(info2["invalid_configured"])
        self.assertEqual(info2["source"], "casparcg_dir")
        # 아무것도 없으면 not found
        info3 = casparcg_adapter.resolve_casparcg_exe({}, app_dir="/nonexistent-app", env={},
                                                      which=lambda n: None, exists=lambda p: False)
        self.assertFalse(info3["found"])
        self.assertEqual(info3["path"], "")

    def test_adapter_detect_exe(self):
        td = Path(tempfile.mkdtemp(prefix="casparapp2_"))
        try:
            exe = td / "casparcg" / "casparcg.exe"
            exe.parent.mkdir(parents=True)
            exe.write_bytes(b"MZ")
            ad = casparcg_adapter.CasparCgAdapter(data_root_fn=lambda: td, app_dir=td, env={},
                                                  which=lambda n: None)
            res = ad.detect_exe()
            self.assertTrue(res["ok"])
            self.assertTrue(res["found"])
            self.assertEqual(res["path"], str(exe))
            self.assertIn("자동 탐색 완료", res["message"])
        finally:
            shutil.rmtree(td, ignore_errors=True)


# ---------------------------------------------------------------------------
# 3. AMCP TCP 클라이언트
# ---------------------------------------------------------------------------
class TestAmcpClient(unittest.TestCase):
    def test_commands_against_fake_amcp_server(self):
        with _fake_amcp() as (srv, port):
            c = casparcg_adapter.AmcpClient("127.0.0.1", port, connect_timeout=1.0, read_timeout=1.0)
            try:
                v = c.version()
                self.assertTrue(v["ok"], v)
                self.assertEqual(v["version"], "2.4.0")
                self.assertEqual(v["code"], 201)
                self.assertEqual(v["status"], "201 VERSION OK")

                self.assertTrue(c.play("AMB", channel=1, layer=casparcg_adapter.LAYERS["subtitle"])["ok"])
                self.assertTrue(c.play("ticker.mp4", channel=1, layer=20, loop=True)["ok"])
                self.assertTrue(c.stop(channel=1, layer=10)["ok"])
                self.assertTrue(c.clear(channel=1)["ok"])
                self.assertTrue(c.cg_add(1, "subtitle", "lower3rd", 1, True)["ok"])
                self.assertTrue(c.cg_update(1, "logo", "logo_set", 2)["ok"])
                self.assertTrue(c.cg_stop(1, "scroll")["ok"])
                self.assertTrue(c.mixer_opacity(1, "logo", 0.5, 25)["ok"])
            finally:
                c.close()
            cmds = srv.commands
            self.assertIn("VERSION", cmds)
            self.assertIn('PLAY 1-10 "AMB"', cmds)
            self.assertIn('PLAY 1-20 "ticker.mp4" LOOP', cmds)
            self.assertIn("STOP 1-10", cmds)
            self.assertIn("CLEAR 1", cmds)
            self.assertIn('CG 1-10 ADD 1 "lower3rd" 1', cmds)
            self.assertIn('CG 1-10 UPDATE 2 "logo_set"'.replace("1-10", "1-30"), cmds)
            self.assertIn("CG 1-20 STOP", cmds)
            self.assertIn("MIXER 1-30 OPACITY 0.500 25", cmds)

    def test_error_response_is_reported_not_raised(self):
        with _fake_amcp() as (srv, port):
            c = casparcg_adapter.AmcpClient("127.0.0.1", port, connect_timeout=1.0, read_timeout=1.0)
            try:
                res = c.send("BOGUS COMMAND")
            finally:
                c.close()
            self.assertFalse(res["ok"])
            self.assertEqual(res["code"], 400)
            self.assertIn("CasparCG 오류", res["error"])

    def test_connection_refused_returns_clear_error(self):
        port = _closed_port()
        c = casparcg_adapter.AmcpClient("127.0.0.1", port, connect_timeout=0.5, read_timeout=0.5)
        t0 = time.monotonic()
        res = c.version()
        self.assertFalse(res["ok"])
        self.assertIn("CasparCG AMCP 연결 실패", res["error"])
        self.assertIn(str(port), res["error"])
        self.assertLess(time.monotonic() - t0, 4.0)

    def test_reconnect_after_server_drops_connection(self):
        with _fake_amcp() as (srv, port):
            c = casparcg_adapter.AmcpClient("127.0.0.1", port, connect_timeout=1.0, read_timeout=1.0)
            try:
                r1 = c.play("DROP-CONN", channel=1)
                self.assertTrue(r1["ok"], r1)
                r2 = c.stop(channel=1)
                self.assertTrue(r2["ok"], r2)
            finally:
                c.close()
            self.assertGreaterEqual(sum(1 for x in srv.commands if x.startswith("PLAY ")), 1)
            self.assertIn("STOP 1", srv.commands)

    def test_timeout_returns_error_within_bounded_time(self):
        with _fake_amcp(silent=True) as (srv, port):
            c = casparcg_adapter.AmcpClient("127.0.0.1", port, connect_timeout=0.5, read_timeout=0.2)
            t0 = time.monotonic()
            res = c.version()
            elapsed = time.monotonic() - t0
            c.close()
            self.assertFalse(res["ok"])
            self.assertIn("CasparCG AMCP 연결 실패", res["error"])
            self.assertLess(elapsed, 2.5)

    def test_adapter_test_connection_success_and_failure(self):
        with _fake_amcp() as (srv, port):
            ad = casparcg_adapter.CasparCgAdapter(data_root_fn=lambda: Path(tempfile.gettempdir()),
                                                  app_dir="/nonexistent-app", env={}, which=lambda n: None)
            res = ad.test_connection("127.0.0.1", port, timeout=1.0)
            self.assertTrue(res["ok"], res)
            self.assertEqual(res["version"], "2.4.0")
            self.assertIn("AMCP 연결 성공", res["message"])
            self.assertEqual(res["host"], "127.0.0.1")
        bad = ad.test_connection("127.0.0.1", _closed_port(), timeout=0.5)
        self.assertFalse(bad["ok"])
        self.assertIn("CasparCG가 실행 중인지", bad["message"])
        invalid = ad.test_connection("bad host!", 5250)
        self.assertFalse(invalid["ok"])
        self.assertIn("호스트", invalid["error"])


# ---------------------------------------------------------------------------
# 4. 프로세스 라이프사이클 (모의 프로세스)
# ---------------------------------------------------------------------------
class _FakeProc:
    def __init__(self, pid, alive, svc=None, exit_code=None, cmd=None, cwd=None):
        self.pid = pid
        self.alive = alive
        self.svc = svc
        self.cmd = cmd
        self.cwd = cwd
        self.returncode = exit_code
        self.terminated = False
        self.killed = False
        if exit_code is None:
            alive.add(pid)

    def poll(self):
        return self.returncode

    def terminate(self):
        self.terminated = True
        if self.returncode is None:
            self.returncode = 0
        self.alive.discard(self.pid)
        if self.svc is not None:
            self.svc["connected"] = False

    def kill(self):
        self.killed = True
        self.returncode = -9
        self.alive.discard(self.pid)
        if self.svc is not None:
            self.svc["connected"] = False

    def wait(self, timeout=None):
        return self.returncode


class _FakeAmcp:
    def __init__(self, svc, host=None, port=None, timeout=None):
        self.svc = svc

    def version(self):
        if not self.svc["connected"]:
            return {"ok": False, "error": "CasparCG AMCP 연결 실패 (127.0.0.1:5250): 연결 거부",
                    "version": "", "code": None, "status": ""}
        return {"ok": True, "version": "2.4.0", "code": 201, "status": "201 VERSION OK"}

    def close(self):
        pass


class TestProcessLifecycle(unittest.TestCase):
    def setUp(self):
        self.td = Path(tempfile.mkdtemp(prefix="casparlife_"))
        self.exe = self.td / "casparcg.exe"
        self.exe.write_bytes(b"MZ")
        self.svc = {"connected": False, "next_pid": 43210}
        self.alive = set()
        self.spawns = []
        self.procs = []

        def spawn(cmd, cwd):
            self.spawns.append({"cmd": list(cmd), "cwd": cwd})
            p = _FakeProc(self.svc["next_pid"], self.alive, svc=self.svc, cmd=cmd, cwd=cwd)
            self.svc["next_pid"] += 1
            self.svc["connected"] = True
            self.procs.append(p)
            return p

        def term(pid, timeout=2.5):
            self.svc["connected"] = False
            if pid in self.alive:
                self.alive.discard(pid)
                return True
            return False

        self.ad = casparcg_adapter.CasparCgAdapter(
            data_root_fn=lambda: self.td,
            spawn=spawn,
            client_factory=lambda h, p, t: _FakeAmcp(self.svc),
            pid_alive_fn=lambda pid: pid in self.alive,
            terminate_pid_fn=term,
            wait_ready_sec=1.0,
            probe_cache_ms=0,
            sleep_fn=lambda s: None,
        )
        self._mono = 0.0
        self._mono_step = 1.0

    def _fake_mono(self):
        self._mono += self._mono_step
        return self._mono

    def tearDown(self):
        try:
            self.ad.stop_background_threads()
        except Exception:
            pass
        shutil.rmtree(self.td, ignore_errors=True)

    def _enable(self, **extra):
        cfg = {"engine_mode": "casparcg", "exe_path": str(self.exe)}
        cfg.update(extra)
        res = self.ad.save_config(cfg)
        self.assertTrue(res["ok"], res)
        return res

    def test_native_mode_blocks_start(self):
        res = self.ad.start()
        self.assertFalse(res["ok"])
        self.assertEqual(res["code"], "engine_mode_native")
        self.assertEqual(len(self.spawns), 0)
        skip = self.ad.on_app_start()
        self.assertTrue(skip["skipped"])
        self.assertEqual(skip["reason"], "engine_mode_native")

    def test_auto_detect_exe_when_path_empty(self):
        app = self.td / "app"
        (app / "casparcg").mkdir(parents=True)
        auto_exe = app / "casparcg" / "casparcg.exe"
        auto_exe.write_bytes(b"MZ")
        ad = casparcg_adapter.CasparCgAdapter(
            data_root_fn=lambda: self.td / "data2",
            spawn=lambda cmd, cwd: self._spawn_via(app, auto_exe, cmd, cwd),
            client_factory=lambda h, p, t: _FakeAmcp(self.svc),
            pid_alive_fn=lambda pid: pid in self.alive,
            terminate_pid_fn=lambda pid, timeout=2.5: self.alive.discard(pid) or True,
            app_dir=app, env={}, which=lambda n: None,
            wait_ready_sec=0, probe_cache_ms=0)
        ad.save_config({"engine_mode": "casparcg", "exe_path": ""})
        res = ad.start()
        self.assertTrue(res["ok"], res)
        self.assertEqual(res["exe"], str(auto_exe))
        self.assertEqual(res["exe_source"], "app_folder")
        self.assertEqual(self.spawns[-1]["cmd"][0], str(auto_exe))

    def _spawn_via(self, app, auto_exe, cmd, cwd):
        self.spawns.append({"cmd": list(cmd), "cwd": cwd})
        p = _FakeProc(self.svc["next_pid"], self.alive, svc=self.svc, cmd=cmd, cwd=cwd)
        self.svc["next_pid"] += 1
        self.svc["connected"] = True
        self.procs.append(p)
        return p

    def test_start_creates_config_pid_and_is_ready(self):
        self._enable()
        res = self.ad.start()
        self.assertTrue(res["ok"], res)
        self.assertTrue(res["started"])
        self.assertTrue(res["ready"])
        self.assertEqual(res["pid"], 43210)
        self.assertEqual(res["version"], "2.4.0")
        cfg_path = self.td / "casparcg" / "casparcg.config"
        self.assertTrue(cfg_path.exists())
        self.assertEqual(self.spawns[0]["cmd"], [str(self.exe), str(cfg_path)])
        self.assertEqual(self.spawns[0]["cwd"], str(cfg_path.parent))
        pid_file = self.td / "casparcg" / "casparcg.pid"
        pid_info = json.loads(pid_file.read_text(encoding="utf-8"))
        self.assertEqual(pid_info["pid"], 43210)
        self.assertEqual(pid_info["exe"], str(self.exe))
        self.assertEqual(pid_info["format"], "1080i59.94")
        st = self.ad.status()
        self.assertTrue(st["running"])
        self.assertTrue(st["managed"])
        self.assertEqual(st["pid"], 43210)
        self.assertEqual(st["state"], "running")
        self.assertEqual(st["version"], "2.4.0")
        self.assertEqual(st["config"]["engine_mode"], "casparcg")

    def test_start_adopts_already_running_without_duplicate_spawn(self):
        self._enable()
        self.svc["connected"] = True
        res = self.ad.start()
        self.assertTrue(res["ok"], res)
        self.assertTrue(res["already_running"])
        self.assertTrue(res["adopted"])
        self.assertFalse(res["started"])
        self.assertEqual(len(self.spawns), 0)
        st = self.ad.status()
        self.assertTrue(st["running"])
        self.assertTrue(st["adopted"])
        self.assertEqual(st["state"], "adopted")

    def test_duplicate_start_while_pid_alive_does_not_spawn_again(self):
        self._enable()
        self.ad.write_pid_file({"pid": 43210, "exe": str(self.exe)})
        self.alive.add(43210)
        self.svc["connected"] = False   # 아직 AMCP 응답 전(부팅 중)
        res = self.ad.start()
        self.assertTrue(res["ok"])
        self.assertTrue(res["already_running"])
        self.assertFalse(res["started"])
        self.assertEqual(len(self.spawns), 0)

    def test_stale_pid_file_is_cleaned_by_status(self):
        self._enable()
        self.ad.write_pid_file({"pid": 999999, "exe": str(self.exe)})
        st = self.ad.status()
        self.assertEqual(st["stale_pid_removed"], 999999)
        self.assertFalse(st["running"])
        self.assertEqual(st["state"], "stopped")
        self.assertFalse((self.td / "casparcg" / "casparcg.pid").exists())

    def test_explicit_stop_terminates_and_cleans_pid(self):
        self._enable()
        self.ad.start()
        self.assertIn(43210, self.alive)
        res = self.ad.stop()
        self.assertTrue(res["ok"], res)
        self.assertTrue(res["stopped"])
        self.assertEqual(res["pid"], 43210)
        self.assertNotIn(43210, self.alive)
        self.assertTrue(self.procs[0].terminated)
        self.assertFalse((self.td / "casparcg" / "casparcg.pid").exists())
        st = self.ad.status()
        self.assertFalse(st["running"])
        self.assertEqual(st["state"], "stopped")
        again = self.ad.stop()
        self.assertTrue(again["ok"])
        self.assertTrue(again["already_stopped"])

    def test_stop_refuses_unmanaged_external_instance(self):
        self._enable()
        self.svc["connected"] = True
        self.ad._probe_fresh()   # 외부 인스턴스에 붙은 상태
        res = self.ad.stop()
        self.assertFalse(res["ok"])
        self.assertEqual(res["code"], "not_managed")

    def test_keep_alive_on_close_default_keeps_process_on_shutdown(self):
        self._enable()   # keep_alive_on_close 기본 True
        self.ad.start()
        res = self.ad.on_app_shutdown()
        self.assertTrue(res["kept_alive"])
        self.assertFalse(res["stopped"])
        self.assertIn(43210, self.alive)
        self.assertTrue((self.td / "casparcg" / "casparcg.pid").exists())

    def test_keep_alive_off_stops_on_app_shutdown(self):
        self._enable(keep_alive_on_close=False, daily_restart_time="04:00")
        self.ad.start()
        res = self.ad.on_app_shutdown()
        self.assertFalse(res["kept_alive"])
        self.assertTrue(res["stopped"])
        self.assertNotIn(43210, self.alive)

    def test_auto_start_default_on_and_off(self):
        self._enable()   # auto_start 미지정 → 기본 True
        self.assertEqual(self.ad.get_config()["auto_start"], True)
        res = self.ad.on_app_start()
        self.assertTrue(res["ok"], res)
        self.assertTrue(res["started"])
        self.assertEqual(len(self.spawns), 1)

        self.ad.stop()
        self._enable(auto_start=False)
        skip = self.ad.on_app_start()
        self.assertTrue(skip["skipped"])
        self.assertEqual(skip["reason"], "auto_start_off")
        self.assertEqual(len(self.spawns), 1)

    def test_exe_not_found(self):
        ad = casparcg_adapter.CasparCgAdapter(data_root_fn=lambda: self.td,
                                              app_dir="/nonexistent-app", env={}, which=lambda n: None)
        ad.save_config({"engine_mode": "casparcg", "exe_path": ""})
        res = ad.start()
        self.assertFalse(res["ok"])
        self.assertEqual(res["code"], "exe_not_found")
        self.assertIn("casparcg.exe를 찾지 못했습니다", res["error"])

    def test_exited_immediately_cleans_pid_and_reports(self):
        self._enable()
        dead = _FakeProc(50001, self.alive, exit_code=3)
        self.ad._spawn = lambda cmd, cwd: dead
        res = self.ad.start()
        self.assertFalse(res["ok"])
        self.assertEqual(res["code"], "exited_immediately")
        self.assertIn("바로 종료", res["error"])
        self.assertFalse((self.td / "casparcg" / "casparcg.pid").exists())

    def test_daily_restart_once_per_day(self):
        self._enable(daily_restart_time="04:00")
        self.ad.start()
        self.assertEqual(len(self.procs), 1)
        # 04:00 이 아니면 아무것도 안 한다
        r0 = self.ad.maybe_daily_restart(datetime.datetime(2026, 12, 29, 3, 59))
        self.assertFalse(r0["restarted"])
        self.assertEqual(r0["reason"], "not_time")
        # 04:00 → 한 번 재기동(중지 → 다시 시작)
        r1 = self.ad.maybe_daily_restart(datetime.datetime(2026, 12, 29, 4, 0, 5))
        self.assertTrue(r1["restarted"], r1)
        self.assertEqual(r1["date"], "2026-12-29")
        self.assertTrue(self.procs[0].terminated)
        self.assertEqual(len(self.procs), 2)
        self.assertEqual(self.ad.status()["pid"], 43211)
        # 같은 날 두 번째 호출은 건너뛴다
        r2 = self.ad.maybe_daily_restart(datetime.datetime(2026, 12, 29, 4, 0, 30))
        self.assertFalse(r2["restarted"])
        self.assertEqual(r2["reason"], "already_done")
        # 다음 날 04:00 → 다시 재기동
        r3 = self.ad.maybe_daily_restart(datetime.datetime(2026, 12, 30, 4, 0, 1))
        self.assertTrue(r3["restarted"])
        self.assertEqual(len(self.procs), 3)

    def test_daily_restart_disabled_by_default(self):
        self._enable()
        self.ad.start()
        r = self.ad.maybe_daily_restart(datetime.datetime(2026, 12, 29, 4, 0))
        self.assertFalse(r["restarted"])
        self.assertEqual(r["reason"], "disabled")

    def test_status_clock_sync_uses_engine_when_attached(self):
        clock = {"ms": 1_000_000_100}
        eng = cg_engine.CgEngine(clock=lambda: clock["ms"])
        ad = casparcg_adapter.CasparCgAdapter(data_root_fn=lambda: self.td, engine=eng,
                                              clock_ms=lambda: clock["ms"], probe_cache_ms=0)
        ad.save_config({"engine_mode": "casparcg", "exe_path": str(self.exe)})
        eng.sync_clock(reference_epoch_ms=1_000_000_950, now_ms=1_000_000_000)
        st = ad.status()
        cs = st["clock_sync"]
        self.assertTrue(cs["synced"])
        self.assertEqual(cs["offset_ms"], 950)
        self.assertEqual(cs["synced_at"], 1_000_000_000)
        # clock_now = 1_000_001_050 → 다음 정각(1_000_002_000)까지 950ms
        self.assertEqual(cs["next_second_in_ms"], 950)
        self.assertEqual(cs["next_second_epoch_ms"], 1_000_002_000)


# ---------------------------------------------------------------------------
# 5. clock_sync 정각 정렬
# ---------------------------------------------------------------------------
class TestClockSync(unittest.TestCase):
    def test_next_second_math(self):
        self.assertEqual(cg_engine.next_second_delay_ms(1234), 766)
        self.assertEqual(cg_engine.next_second_delay_ms(1000), 1000)
        self.assertEqual(cg_engine.next_second_delay_ms(0), 1000)
        self.assertEqual(cg_engine.next_second_delay_ms(999), 1)
        self.assertEqual(cg_engine.next_second_align_ms(1234), 2000)
        self.assertEqual(cg_engine.next_second_align_ms(2000), 3000)
        for now in (0, 1, 999, 1000, 1001, 1234, 1_700_000_000_123):
            aligned = cg_engine.next_second_align_ms(now)
            self.assertEqual(aligned % 1000, 0)
            self.assertTrue(0 < cg_engine.next_second_delay_ms(now) <= 1000)

    def test_engine_sync_clock_and_api_state(self):
        clock = {"ms": 1_700_000_000_100}
        eng = cg_engine.CgEngine(clock=lambda: clock["ms"])
        # 동기화 전
        s0 = eng.clock_sync_state(now=1234)
        self.assertFalse(s0["synced"])
        self.assertEqual(s0["offset_ms"], 0)
        self.assertEqual(s0["next_second_in_ms"], 766)
        # 기준 시각 1_700_000_000_500, 로컬 1_700_000_000_000 → 오프셋 +500ms
        s1 = eng.sync_clock(reference_epoch_ms=1_700_000_000_500, now_ms=1_700_000_000_000, source="naver")
        self.assertTrue(s1["synced"])
        self.assertEqual(s1["offset_ms"], 500)
        self.assertEqual(s1["synced_at"], 1_700_000_000_000)
        self.assertEqual(s1["source"], "naver")
        # 로컬 100ms → 기준 600ms → 다음 정각까지 400ms
        s2 = eng.clock_sync_state(now=1_700_000_000_100)
        self.assertEqual(s2["clock_now_ms"], 1_700_000_000_600)
        self.assertEqual(s2["next_second_in_ms"], 400)
        self.assertEqual(s2["next_second_epoch_ms"], 1_700_000_001_000)
        # cg_state · lite_state 에도 clock_sync 가 실린다
        clock["ms"] = 1_700_000_000_100
        cg_st = eng.cg_state()
        self.assertIn("clock_sync", cg_st)
        self.assertEqual(cg_st["clock_sync"]["offset_ms"], 500)
        lite = eng.lite_state()
        self.assertIn("clock_sync", lite)
        self.assertTrue(lite["clock_sync"]["synced"])

    def test_adapter_wait_for_next_second_and_local_fallback(self):
        t = {"ms": 1500}
        slept = []

        def sleep_fn(sec):
            slept.append(sec)
            t["ms"] += int(round(sec * 1000))

        ad = casparcg_adapter.CasparCgAdapter(data_root_fn=lambda: Path(tempfile.gettempdir()),
                                              clock_ms=lambda: t["ms"], sleep_fn=sleep_fn)
        st = ad.status(probe=False)
        self.assertEqual(st["clock_sync"]["next_second_in_ms"], 500)
        self.assertEqual(st["clock_sync"]["next_second_epoch_ms"], 2000)
        res = ad.wait_for_next_second()
        self.assertEqual(res["waited_ms"], 500)
        self.assertEqual(res["aligned_epoch_ms"], 2000)
        self.assertEqual(slept, [0.5])
        self.assertEqual(t["ms"], 2000)

    def test_adapter_wait_uses_engine_offset(self):
        clock = {"ms": 1_000_000_100}
        slept = []

        def sleep_fn(sec):
            slept.append(sec)
            clock["ms"] += int(round(sec * 1000))

        eng = cg_engine.CgEngine(clock=lambda: clock["ms"])
        eng.sync_clock(reference_epoch_ms=1_000_000_950, now_ms=1_000_000_000)
        ad = casparcg_adapter.CasparCgAdapter(data_root_fn=lambda: Path(tempfile.gettempdir()),
                                              engine=eng, clock_ms=lambda: clock["ms"],
                                              sleep_fn=sleep_fn)
        res = ad.wait_for_next_second()
        self.assertEqual(res["waited_ms"], 950)
        self.assertEqual(res["aligned_epoch_ms"], 1_000_002_000)
        self.assertEqual(slept, [0.95])


# ---------------------------------------------------------------------------
# 6. HTTP API
# ---------------------------------------------------------------------------
def _http(url, data=None, token=None, raw=False):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["X-LiveCG-Token"] = token
    req = urllib.request.Request(url, data=None if data is None else json.dumps(data).encode("utf-8"),
                                 headers=headers, method="POST" if data is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            body = r.read().decode("utf-8")
            return r.status, (body if raw else json.loads(body))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8")
        try:
            return e.code, json.loads(body)
        except Exception:
            return e.code, body


@contextlib.contextmanager
def _live_server():
    old_data = os.environ.get("PHOTOSHOP_DATA")
    td = Path(tempfile.mkdtemp(prefix="pscaspar_http_"))
    os.environ["PHOTOSHOP_DATA"] = str(td)
    srv = None
    try:
        srv = server.make_server(0)
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        for _ in range(50):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1)
                break
            except Exception:
                time.sleep(0.1)
        yield srv, port, td
    finally:
        if srv is not None:
            try:
                srv.shutdown()
            except Exception:
                pass
        if old_data is None:
            os.environ.pop("PHOTOSHOP_DATA", None)
        else:
            os.environ["PHOTOSHOP_DATA"] = old_data
        shutil.rmtree(td, ignore_errors=True)


class TestCasparApi(unittest.TestCase):
    def test_status_defaults_and_clock_sync(self):
        with _live_server() as (srv, port, td):
            code, st = _http(f"http://127.0.0.1:{port}/api/engine/caspar/status")
            self.assertEqual(code, 200)
            self.assertTrue(st["ok"])
            self.assertFalse(st["enabled"])
            self.assertEqual(st["state"], "disabled")
            self.assertEqual(st["engine_mode"], "native")
            self.assertEqual(st["config"]["auto_start"], True)
            self.assertEqual(st["config"]["keep_alive_on_close"], True)
            self.assertEqual(st["config"]["daily_restart_time"], "")
            self.assertEqual(st["layers"], {"subtitle": 10, "scroll": 20, "logo": 30, "clock_weather": 40})
            self.assertEqual(st["pid_file"], str(td / "PhotoShop" / "casparcg" / "casparcg.pid"))
            cs = st["clock_sync"]
            self.assertTrue(1 <= cs["next_second_in_ms"] <= 1000)
            self.assertIn("synced", cs)
            self.assertIn("offset_ms", cs)
            self.assertIn("synced_at", cs)
            # 엔진 clock_sync 를 동기화하면 status 에 그대로 반영된다
            srv.engine.sync_clock(reference_epoch_ms=int(time.time() * 1000) + 123, source="server")
            code2, st2 = _http(f"http://127.0.0.1:{port}/api/engine/caspar/status")
            self.assertEqual(code2, 200)
            self.assertTrue(st2["clock_sync"]["synced"])
            self.assertEqual(st2["clock_sync"]["offset_ms"], 123)

    def test_config_save_regenerates_xml_and_preview_does_not_write(self):
        with _live_server() as (srv, port, td):
            base = f"http://127.0.0.1:{port}"
            token = server.SESSION_TOKEN
            body = {
                "engine_mode": "casparcg", "exe_path": "",
                "auto_start": True, "keep_alive_on_close": False,
                "amcp_host": "127.0.0.1", "amcp_port": 5251,
                "format": "2160p59.94", "decklink_channels": 2,
                "decklink_ports": [{"fill": "1", "key": "2"}, {"fill": "3", "key": "4"}],
                "daily_restart_time": "04:30",
            }
            code, res = _http(base + "/api/engine/caspar/config", body, token=token)
            self.assertEqual(code, 200)
            self.assertTrue(res["ok"], res)
            cfg_path = Path(res["config_path"])
            self.assertTrue(cfg_path.exists())
            self.assertIn(str(td), str(cfg_path))
            root = ET.fromstring(cfg_path.read_text(encoding="utf-8"))
            self.assertEqual(root.find("./channels/channel/video-mode").text, "2160p5994")
            self.assertEqual(len(root.findall("./channels/channel")), 2)
            self.assertEqual(root.find("./controllers/tcp/port").text, "5251")
            xml_saved = cfg_path.read_text(encoding="utf-8")

            # status → 저장된 설정 복원
            _, st = _http(base + "/api/engine/caspar/status")
            self.assertTrue(st["enabled"])
            self.assertEqual(st["engine_mode"], "casparcg")
            self.assertEqual(st["config"]["format"], "2160p59.94")
            self.assertEqual(st["config"]["amcp_port"], 5251)
            self.assertFalse(st["config"]["keep_alive_on_close"])
            self.assertEqual(st["config"]["daily_restart_time"], "04:30")

            # preview-xml 은 저장 파일을 바꾸지 않는다
            code, prev = _http(base + "/api/engine/caspar/preview-xml",
                               {"format": "1080p59.94", "decklink_channels": 1}, token=token)
            self.assertEqual(code, 200)
            self.assertTrue(prev["ok"])
            self.assertIn("1080p5994", prev["xml"])
            self.assertEqual(prev["video_mode"], "1080p5994")
            self.assertEqual(cfg_path.read_text(encoding="utf-8"), xml_saved)

            # 토큰 없으면 403
            code, denied = _http(base + "/api/engine/caspar/config", body)
            self.assertEqual(code, 403)

    def test_test_endpoint_with_fake_amcp_and_failure(self):
        with _live_server() as (srv, port, td):
            base = f"http://127.0.0.1:{port}"
            token = server.SESSION_TOKEN
            with _fake_amcp() as (fsrv, fport):
                code, res = _http(base + "/api/engine/caspar/test", {"host": "127.0.0.1", "port": fport}, token=token)
                self.assertEqual(code, 200)
                self.assertTrue(res["ok"], res)
                self.assertEqual(res["version"], "2.4.0")
                self.assertIn("AMCP 연결 성공", res["message"])
            code, bad = _http(base + "/api/engine/caspar/test", {"host": "127.0.0.1", "port": _closed_port()}, token=token)
            self.assertEqual(code, 200)
            self.assertFalse(bad["ok"])
            self.assertIn("CasparCG가 실행 중인지", bad["message"])

    def test_detect_endpoint(self):
        with _live_server() as (srv, port, td):
            code, res = _http(f"http://127.0.0.1:{port}/api/engine/caspar/detect", {}, token=server.SESSION_TOKEN)
            self.assertEqual(code, 200)
            self.assertTrue(res["ok"])
            self.assertIn("found", res)
            self.assertIn("path", res)
            self.assertIn("message", res)

    def test_start_stop_over_http_with_fake_process(self):
        with _live_server() as (srv, port, td):
            base = f"http://127.0.0.1:{port}"
            token = server.SESSION_TOKEN
            root = td / "PhotoShop"
            exe = root / "fake-casparcg.exe"
            exe.parent.mkdir(parents=True, exist_ok=True)
            exe.write_bytes(b"MZ")
            svc = {"connected": False, "next_pid": 61001}
            alive = set()
            spawns = []

            def spawn(cmd, cwd):
                spawns.append(list(cmd))
                p = _FakeProc(svc["next_pid"], alive, svc=svc, cmd=cmd, cwd=cwd)
                svc["next_pid"] += 1
                svc["connected"] = True
                return p

            fake = casparcg_adapter.CasparCgAdapter(
                data_root_fn=server.data_root_dir, load_settings_fn=server.load_app_settings,
                save_settings_fn=server.save_app_settings, engine=srv.engine,
                spawn=spawn, client_factory=lambda h, p, t: _FakeAmcp(svc),
                pid_alive_fn=lambda pid: pid in alive,
                terminate_pid_fn=lambda pid, timeout=2.5: (alive.discard(pid) or True),
                wait_ready_sec=1.0, probe_cache_ms=0, sleep_fn=lambda s: None)
            srv.caspar = fake

            code, res = _http(base + "/api/engine/caspar/config",
                              {"engine_mode": "casparcg", "exe_path": str(exe), "format": "1080i59.94"},
                              token=token)
            self.assertTrue(res["ok"], res)

            code, started = _http(base + "/api/engine/caspar/start", {}, token=token)
            self.assertEqual(code, 200)
            self.assertTrue(started["ok"], started)
            self.assertTrue(started["started"])
            self.assertEqual(started["pid"], 61001)
            self.assertEqual(spawns[0][1], str(root / "casparcg" / "casparcg.config"))

            _, st = _http(base + "/api/engine/caspar/status")
            self.assertTrue(st["running"])
            self.assertEqual(st["pid"], 61001)
            self.assertEqual(st["state"], "running")

            code, stopped = _http(base + "/api/engine/caspar/stop", {}, token=token)
            self.assertEqual(code, 200)
            self.assertTrue(stopped["ok"], stopped)
            self.assertTrue(stopped["stopped"])
            self.assertNotIn(61001, alive)
            _, st2 = _http(base + "/api/engine/caspar/status")
            self.assertFalse(st2["running"])
            self.assertEqual(st2["state"], "stopped")

    def test_make_server_auto_starts_caspar_on_boot_when_enabled(self):
        """LiveCG Studio 기동 시 casparcg 모드 + auto_start → 별도 실행 없이 자동으로 백그라운드 실행."""
        old_data = os.environ.get("PHOTOSHOP_DATA")
        td = Path(tempfile.mkdtemp(prefix="pscaspar_boot_"))
        os.environ["PHOTOSHOP_DATA"] = str(td)
        root = td / "PhotoShop"
        exe = root / "casparcg" / "casparcg.exe"
        exe.parent.mkdir(parents=True)
        exe.write_bytes(b"MZ")
        (root / "settings.json").write_text(json.dumps({
            "casparcg": {"engine_mode": "casparcg", "exe_path": "", "auto_start": True,
                         "keep_alive_on_close": True, "format": "1080p59.94"}}), encoding="utf-8")

        orig_spawn = casparcg_adapter._default_spawn
        orig_version = casparcg_adapter.AmcpClient.version
        orig_app_base = server.app_base_dir
        server.app_base_dir = lambda: root   # 앱 폴더 옆 casparcg/casparcg.exe 자동 탐색 시나리오
        state = {"spawned": False, "spawns": [], "pid": os.getpid()}
        proc = _FakeProc(state["pid"], set(), exit_code=None)

        def fake_spawn(cmd, cwd):
            state["spawns"].append({"cmd": list(cmd), "cwd": cwd})
            state["spawned"] = True
            return proc

        def fake_version(self):
            if not state["spawned"]:
                return {"ok": False, "error": "CasparCG AMCP 연결 실패: 연결 거부", "version": ""}
            return {"ok": True, "version": "2.4.0", "code": 201, "status": "201 VERSION OK"}

        casparcg_adapter._default_spawn = fake_spawn
        casparcg_adapter.AmcpClient.version = fake_version
        srv = None
        try:
            srv = server.make_server(0)
            port = srv.server_address[1]
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            deadline = time.time() + 5.0
            st = None
            while time.time() < deadline:
                _, st = _http(f"http://127.0.0.1:{port}/api/engine/caspar/status")
                if st.get("running"):
                    break
                time.sleep(0.1)
            self.assertIsNotNone(st)
            self.assertTrue(st["running"], st)
            self.assertTrue(st["managed"])
            self.assertEqual(st["pid"], os.getpid())
            self.assertEqual(st["version"], "2.4.0")
            self.assertEqual(st["state"], "running")
            self.assertEqual(len(state["spawns"]), 1)
            cfg_path = root / "casparcg" / "casparcg.config"
            self.assertEqual(state["spawns"][0]["cmd"], [str(exe), str(cfg_path)])
            self.assertEqual(state["spawns"][0]["cwd"], str(cfg_path.parent))
            self.assertTrue(cfg_path.exists())
            self.assertIn("1080p5994", cfg_path.read_text(encoding="utf-8"))
        finally:
            try:
                if srv is not None:
                    srv.caspar._proc = None
                    try:
                        (root / "casparcg" / "casparcg.pid").unlink()
                    except OSError:
                        pass
                    srv.shutdown()
            except Exception:
                pass
            casparcg_adapter._default_spawn = orig_spawn
            casparcg_adapter.AmcpClient.version = orig_version
            server.app_base_dir = orig_app_base
            if old_data is None:
                os.environ.pop("PHOTOSHOP_DATA", None)
            else:
                os.environ["PHOTOSHOP_DATA"] = old_data
            shutil.rmtree(td, ignore_errors=True)


# ---------------------------------------------------------------------------
# 7. 정적 UI · 문서
# ---------------------------------------------------------------------------
def _app_js():
    html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
    parts = []
    import re
    for m in re.finditer(r'<script src="([^"]+\.js)(?:\?[^"]*)?"></script>', html):
        src = m.group(1)
        if src.endswith("live-data-overlay.js"):
            continue
        fp = ROOT / "static" / src.lstrip("/")
        if fp.exists():
            parts.append(fp.read_text(encoding="utf-8"))
    return "\n".join(parts)


class TestCasparStaticUi(unittest.TestCase):
    def test_index_settings_section_tokens(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        for tok in [
            'id="setEngine"', "🎬 송출 엔진 (자체 / CasparCG)",
            'id="casparEngineMode"', 'value="native"', 'value="casparcg"',
            "자체 DeckLink 엔진 (기본)", "CasparCG 백그라운드 연동",
            'id="casparExePath"', 'id="btnCasparDetect"', "🔍 경로 자동 찾기",
            'id="casparExeInfo"', 'id="casparAutoStart"', "자동 실행 (별도 실행 불필요)",
            'id="casparKeepAlive"', "창 닫아도 송출 유지 (24/7)",
            'id="casparDailyRestart"', 'id="casparAmcpHost"', 'id="casparAmcpPort"',
            'id="casparFormat"', 'value="1080i59.94"', 'value="1080p59.94"', 'value="2160p59.94"',
            'id="casparDeckChannels"', 'id="casparCh1Fill"', 'id="casparCh1Key"',
            'id="casparCh2Fill"', 'id="casparCh2Key"',
            'id="btnCasparSave"', 'id="btnCasparPreviewXml"', 'id="btnCasparTest"',
            'id="btnCasparStart"', 'id="btnCasparStop"', 'id="casparChip"',
            'id="casparStatus"', 'id="casparClockSync"', 'id="casparXmlPreview"',
            "10=자막 · 20=스크롤 · 30=로고 · 40=시계/날씨",
            ".caspar-xml{", "#setEngine{grid-column:1/-1}",
        ]:
            self.assertIn(tok, html, tok)
        # 기존 6모듈 구조 유지 (새 script 태그 추가 금지)
        import re
        scripts = re.findall(r'<script src="(js/[^"?]+\.js)', html)
        self.assertEqual(scripts, ["js/core.js", "js/editor.js", "js/broadcast.js",
                                   "js/scroll.js", "js/logo.js", "js/boot.js"])

    def test_boot_js_caspar_wiring_no_duplicates(self):
        import re
        js = _app_js()
        for tok in ["initV180CasparUI", "function casparFormConfig", "function casparApplyConfig",
                    "function casparRenderStatus", "function casparGetStatus", "function casparPost",
                    "/api/engine/caspar/status", "/api/engine/caspar/config",
                    "/api/engine/caspar/preview-xml", "/api/engine/caspar/test",
                    "/api/engine/caspar/detect", "/api/engine/caspar/start", "/api/engine/caspar/stop",
                    "casparDailyRestart", "casparKeepAlive", "casparAutoStart"]:
            self.assertIn(tok, js, tok)
        for fn in ("casparFormConfig", "casparApplyConfig", "casparRenderStatus", "casparPost", "casparGetStatus"):
            self.assertEqual(len(re.findall(r"function\s+%s\s*\(" % fn, js)), 1, fn)

    def test_server_wires_caspar_routes(self):
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        for tok in ["import casparcg_adapter", "def caspar(self)", "server.caspar = caspar",
                    "/api/engine/caspar/status", "/api/engine/caspar/config",
                    "/api/engine/caspar/start", "/api/engine/caspar/stop",
                    "/api/engine/caspar/test", "/api/engine/caspar/preview-xml",
                    "/api/engine/caspar/detect", "caspar.on_app_start", "on_app_shutdown"]:
            self.assertIn(tok, src, tok)

    def test_docs_v180_exists(self):
        doc = (ROOT / "docs" / "v1.8.0-casparcg.md").read_text(encoding="utf-8")
        for tok in ["GPLv3", "1080i59.94", "1080p59.94", "2160p59.94", "DeckLink Duo 2",
                    "8K Pro", "24시간", "절전", "Windows 업데이트", "레이어", "auto_detect_casparcg_exe",
                    "keep_alive_on_close", "daily_restart_time", "clock_sync"]:
            self.assertIn(tok, doc, tok)


# ---------------------------------------------------------------------------
# 8. 헤드리스 Chromium E2E — 설정 섹션 · 저장 · 새로고침 복원 · XML 미리보기 · 스크린샷
# ---------------------------------------------------------------------------
def _pw_libdirs():
    for libdir in ("/workspace/.libs/usr/lib/x86_64-linux-gnu",
                   "/workspace/.pwlibs/root/usr/lib/x86_64-linux-gnu"):
        if os.path.isdir(libdir):
            cur = os.environ.get("LD_LIBRARY_PATH", "")
            if libdir not in cur:
                os.environ["LD_LIBRARY_PATH"] = libdir + (":" + cur if cur else "")


class TestV180CasparE2E(unittest.TestCase):
    def test_settings_tab_caspar_save_reload_preview_and_screenshot(self):
        try:
            _pw_libdirs()
            from playwright.sync_api import sync_playwright
        except Exception as exc:
            self.skipTest("playwright 없음: %s" % exc)

        old_data = os.environ.get("PHOTOSHOP_DATA")
        td = Path(tempfile.mkdtemp(prefix="pscaspar_e2e_"))
        os.environ["PHOTOSHOP_DATA"] = str(td)
        srv = None
        pw = browser = None
        try:
            srv = server.make_server(0)
            port = srv.server_address[1]
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            for _ in range(60):
                try:
                    urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1)
                    break
                except Exception:
                    time.sleep(0.2)
            try:
                pw = sync_playwright().start()
                browser = pw.chromium.launch(headless=True)
            except Exception as exc:
                self.skipTest("chromium 실행 불가: %s" % exc)
            page = browser.new_page(viewport={"width": 1920, "height": 1080})
            errs = []
            page.on("pageerror", lambda e: errs.append(str(e)))
            page.goto(f"http://127.0.0.1:{port}/", wait_until="load")
            page.wait_for_timeout(900)

            # ⚙ 설정 탭 → CasparCG 섹션 보임
            page.click('#tabs button[data-page="settings"]')
            page.wait_for_selector("#setEngine", state="visible", timeout=8000)
            self.assertTrue(page.is_visible("#casparEngineMode"))
            self.assertIn("송출 엔진", page.inner_text("#setEngine"))
            self.assertEqual(page.input_value("#casparEngineMode"), "native")
            self.assertTrue(page.is_checked("#casparAutoStart"))
            self.assertTrue(page.is_checked("#casparKeepAlive"))

            # 설정 변경
            page.select_option("#casparEngineMode", "casparcg")
            page.fill("#casparExePath", r"C:\CasparCG\Server\casparcg.exe")
            page.select_option("#casparFormat", "2160p59.94")
            page.select_option("#casparDeckChannels", "2")
            page.fill("#casparCh1Fill", "1")
            page.fill("#casparCh1Key", "2")
            page.fill("#casparCh2Fill", "3")
            page.fill("#casparCh2Key", "4")
            page.fill("#casparAmcpPort", "5251")
            page.fill("#casparDailyRestart", "04:00")
            page.uncheck("#casparKeepAlive")

            # 저장
            page.click("#btnCasparSave")
            page.wait_for_function(
                "() => { const el=document.getElementById('casparChip'); return el && el.textContent.includes('자체 엔진')===false; }",
                timeout=5000)
            _, st = _http(f"http://127.0.0.1:{port}/api/engine/caspar/status")
            self.assertEqual(st["engine_mode"], "casparcg")
            self.assertEqual(st["config"]["format"], "2160p59.94")
            self.assertEqual(st["config"]["decklink_channels"], 2)
            self.assertEqual(st["config"]["amcp_port"], 5251)
            self.assertEqual(st["config"]["daily_restart_time"], "04:00")
            self.assertFalse(st["config"]["keep_alive_on_close"])
            self.assertEqual(st["config"]["exe_path"], r"C:\CasparCG\Server\casparcg.exe")
            cfg_path = Path(st["config_path"])
            self.assertTrue(cfg_path.exists())
            self.assertIn("2160p5994", cfg_path.read_text(encoding="utf-8"))

            # XML 미리보기 (저장 전 폼 값 기준, 파일은 그대로)
            page.click("#btnCasparPreviewXml")
            page.wait_for_function(
                "() => { const p=document.getElementById('casparXmlPreview'); return p && !p.hidden && p.textContent.includes('2160p5994'); }",
                timeout=5000)
            xml = page.inner_text("#casparXmlPreview")
            self.assertIn('<video-mode>2160p5994</video-mode>', xml)
            self.assertIn("<port>5251</port>", xml)
            self.assertEqual(xml.count("<channel>"), 2)
            self.assertIn("<key-device>4</key-device>", xml)
            self.assertEqual(cfg_path.read_text(encoding="utf-8"), xml)

            # 새로고침 복원
            page.reload(wait_until="load")
            page.wait_for_timeout(900)
            page.click('#tabs button[data-page="settings"]')
            page.wait_for_selector("#setEngine", state="visible", timeout=8000)
            page.wait_for_function(
                "() => document.getElementById('casparFormat').value === '2160p59.94' && document.getElementById('casparEngineMode').value === 'casparcg'",
                timeout=5000)
            self.assertEqual(page.input_value("#casparExePath"), r"C:\CasparCG\Server\casparcg.exe")
            self.assertEqual(page.input_value("#casparDeckChannels"), "2")
            self.assertEqual(page.input_value("#casparAmcpPort"), "5251")
            self.assertEqual(page.input_value("#casparDailyRestart"), "04:00")
            self.assertFalse(page.is_checked("#casparKeepAlive"))
            self.assertTrue(page.is_checked("#casparAutoStart"))
            self.assertEqual(page.input_value("#casparCh2Key"), "4")

            # 스크린샷 (downloads/livecg_v180_settings_casparcg.png)
            shot_dir = Path(os.environ.get("LIVECG_SHOT_DIR") or (ROOT.parent / "downloads"))
            shot_dir.mkdir(parents=True, exist_ok=True)
            shot = shot_dir / "livecg_v180_settings_casparcg.png"
            page.eval_on_selector("#setEngine", "el => el.scrollIntoView({block:'start'})")
            page.wait_for_timeout(200)
            page.screenshot(path=str(shot))
            self.assertTrue(shot.exists())
            self.assertGreater(shot.stat().st_size, 10000)

            self.assertEqual(errs, [], "page errors: %s" % errs)
        finally:
            try:
                if browser:
                    browser.close()
            except Exception:
                pass
            try:
                if pw:
                    pw.stop()
            except Exception:
                pass
            try:
                if srv is not None:
                    srv.shutdown()
            except Exception:
                pass
            if old_data is None:
                os.environ.pop("PHOTOSHOP_DATA", None)
            else:
                os.environ["PHOTOSHOP_DATA"] = old_data
            shutil.rmtree(td, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
