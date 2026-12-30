"""LiveCG Studio v1.8.1 — CasparCG 실송출 경로(레이어 10/20/30/40) 검증.

  1. HTML 템플릿 4종(casparcg_templates/livecg_*.html) — CasparCG 표준 JS 인터페이스
     (play · stop · next · update) + URL-encoded/JSON payload 파싱 + 설정 시 자동 복사(sync_templates)
  2. 템플릿 4종을 헤드리스 Chromium 에 실제로 올려 update() 가 DOM(이미지·문구·위치·시계)에 반영되는지
  3. CasparOutputBridge — 가짜 AMCP TCP 서버로 실제 CG <ch>-10/20/30/40 ADD · UPDATE · STOP · CLEAR · MIXER 명령 확인
       자막 TAKE/CLEAR · 스크롤 대기→재생→정지 · 로고 ON(영역 크롭 PNG)→페이드 OFF · 시계/날씨 ON(clock_sync)→OFF
  4. HTTP API — casparcg 모드에서 자체 DeckLink FFmpeg 기동 차단(casparcg_active, 호출 0건),
       /api/cg/frame → PNG 자산, /api/engine/caspar/status 의 output(마지막 명령·에러·레이어 상태)
  5. 헤드리스 Chromium E2E — 실제 화면 조작(송출 시작 → 자막 TAKE → 비우기 → 스크롤 TAKE/재생/정지 →
       로고 ON → 시계/날씨 ON/OFF → 로고 OFF)으로 같은 AMCP 명령이 서버에 도착하는지 + 스크린샷 1장
"""
import contextlib
import json
import os
import shutil
import socketserver
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import casparcg_adapter  # noqa: E402
import cg_engine  # noqa: E402
import server  # noqa: E402

FW, FH = 1920, 1080
FRAME_BYTES = FW * FH * 4


def _wait_until(fn, timeout=6.0, step=0.03):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        v = fn()
        if v:
            return v
        time.sleep(step)
    return None


def _closed_port():
    import socket
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


# ---------------------------------------------------------------------------
# 가짜 AMCP TCP 서버 (명령 원문을 그대로 기록)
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
            up = cmd.upper()
            fail = getattr(srv, "fail_prefix", "")
            if fail and up.startswith(fail.upper()):
                resp = b"400 ERROR\r\n"
            elif up == "VERSION":
                resp = b"2.4.0\r\n201 VERSION OK\r\n"
            elif up.startswith("CG "):
                resp = b"202 CG OK\r\n"
            elif up.startswith("CLEAR "):
                resp = b"202 CLEAR OK\r\n"
            elif up.startswith("MIXER "):
                resp = b"202 MIXER OK\r\n"
            elif up.startswith("PLAY ") or up.startswith("STOP "):
                resp = b"202 OK\r\n"
            else:
                resp = b"400 ERROR\r\n"
            try:
                self.wfile.write(resp)
                self.wfile.flush()
            except Exception:
                break


class _AmcpServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, addr, handler):
        super().__init__(addr, handler)
        self.commands = []
        self.fail_prefix = ""


@contextlib.contextmanager
def fake_amcp():
    srv = _AmcpServer(("127.0.0.1", 0), _AmcpHandler)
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


def layer_cmds(commands, layer):
    """레이어(10/20/30/40) 별 CG · CLEAR · MIXER 명령만 추린다."""
    out = []
    for c in commands:
        up = c.upper()
        if up.startswith("CG ") or up.startswith("CLEAR ") or up.startswith("MIXER "):
            parts = c.split()
            if len(parts) >= 2 and parts[1] == "1-%d" % layer:
                out.append(c)
    return out


def _png_frame(rect=(100, 100, 400, 200)):
    """투명 바탕에 불투명 빨강 사각형 하나가 그려진 RGBA 프레임(로고 크롭 확인용)."""
    from PIL import Image
    img = Image.new("RGBA", (FW, FH), (0, 0, 0, 0))
    x, y, w, h = rect
    img.paste((255, 0, 0, 255), (x, y, x + w, y + h))
    return img.tobytes()


# ---------------------------------------------------------------------------
# 1. 템플릿 · 자산 · 인코딩
# ---------------------------------------------------------------------------
class TestCasparTemplatesAndAssets(unittest.TestCase):
    TEMPLATES = ["livecg_subtitle.html", "livecg_scroll.html", "livecg_logo.html", "livecg_clock_weather.html"]

    def test_four_templates_exist_with_caspar_js_interface(self):
        src = ROOT / "casparcg_templates"
        self.assertTrue(src.is_dir(), src)
        for name in self.TEMPLATES:
            fp = src / name
            self.assertTrue(fp.is_file(), name)
            html = fp.read_text(encoding="utf-8")
            self.assertIn("window.play", html, name)
            self.assertIn("window.stop", html, name)
            self.assertIn("window.next", html, name)
            self.assertIn("window.update", html, name)
            self.assertIn("decodeURIComponent", html, name)   # URL-encoded payload 파서
            self.assertIn("JSON.parse", html, name)            # JSON 문자열/항목 파서
            self.assertNotIn("http://", html.replace("http://www.w3.org", ""), name)  # 외부 리소스 없음(단일 파일)

    def test_save_config_syncs_templates_into_template_path(self):
        td = Path(tempfile.mkdtemp(prefix="caspar_tpl_"))
        try:
            ad = casparcg_adapter.CasparCgAdapter(data_root_fn=lambda: td, app_dir=td, env={}, which=lambda n: None)
            res = ad.save_config({"engine_mode": "casparcg", "template_path": "templates/"})
            self.assertTrue(res["ok"], res)
            dest = td / "casparcg" / "templates"
            for name in self.TEMPLATES:
                fp = dest / name
                self.assertTrue(fp.is_file(), name)
                self.assertEqual(fp.read_bytes(), (ROOT / "casparcg_templates" / name).read_bytes(), name)
            sync = ad._templates_sync
            self.assertTrue(sync["ok"], sync)
            self.assertEqual(sync["count"], 4)
            self.assertEqual(sync["missing"], [])
            # 다시 저장해도 내용이 같으면 다시 쓰지 않는다
            res2 = ad.save_config({"engine_mode": "casparcg"})
            self.assertTrue(res2["ok"])
            self.assertEqual(ad._templates_sync["copied"], [])
        finally:
            shutil.rmtree(td, ignore_errors=True)

    def test_encode_png_and_crop(self):
        from PIL import Image
        import io
        frame = _png_frame((100, 100, 400, 200))
        png = casparcg_adapter.encode_rgba_png(frame)
        self.assertTrue(png and png[:8] == b"\x89PNG\r\n\x1a\n")
        self.assertEqual(Image.open(io.BytesIO(png)).size, (FW, FH))
        crop = casparcg_adapter.crop_rgba_png(frame, (100, 100, 500, 300))
        img = Image.open(io.BytesIO(crop))
        self.assertEqual(img.size, (400, 200))
        self.assertEqual(img.getpixel((10, 10))[:3], (255, 0, 0))
        self.assertEqual(casparcg_adapter.crop_rgba_png(frame, (100, 100, 100, 300)), None)
        self.assertEqual(casparcg_adapter.encode_rgba_png(b"short"), None)

    def test_template_data_encoding_is_safe_for_amcp(self):
        params = {"kind": "scroll", "text": '울산 "속보" & 100% 상승\n둘째 줄', "bg": "#0a1a33",
                  "w": json.dumps([["울산", "3.2℃", "맑음", "☀️"]], ensure_ascii=False)}
        data = casparcg_adapter.encode_template_data(params)
        for bad in ('"', "\n", "\r", "\\"):
            self.assertNotIn(bad, data)
        # 다시 k=v&... 로 풀면 원래 값이 나온다 (템플릿 파서와 같은 규칙)
        parsed = {}
        for kv in data.split("&"):
            k, v = kv.split("=", 1)
            parsed[k] = urllib.parse.unquote(v)
        self.assertEqual(parsed["text"], params["text"])
        self.assertEqual(parsed["bg"], "#0a1a33")
        self.assertEqual(json.loads(parsed["w"]), json.loads(params["w"]))
        # 긴 한글 문구도 AMCP 한 줄 상한 안에 들어간다
        long_data = casparcg_adapter.encode_template_data({"text": "가나다라마바사 " * 60})
        self.assertLess(len(long_data), casparcg_adapter.AMCP_MAX_COMMAND)
        quoted = casparcg_adapter.quote_amcp_data(long_data)
        self.assertTrue(quoted.startswith('"') and quoted.endswith('"'))

    def test_asset_url_and_safe_asset_name(self):
        td = Path(tempfile.mkdtemp(prefix="caspar_asset_"))
        try:
            ad = casparcg_adapter.CasparCgAdapter(data_root_fn=lambda: td, app_dir=td, env={}, which=lambda n: None)
            ad.asset_base_url = "http://127.0.0.1:8795"
            self.assertEqual(ad.asset_url("subtitle.png"), "http://127.0.0.1:8795/api/engine/caspar/asset/subtitle.png")
            ad.write_asset("subtitle.png", b"abc")
            self.assertTrue((td / "casparcg" / "assets" / "subtitle.png").is_file())
            self.assertIsNone(ad.asset_file("../secret.png"))
            self.assertIsNone(ad.asset_file("x.txt"))
            with self.assertRaises(ValueError):
                ad.write_asset("../evil.png", b"x")
        finally:
            shutil.rmtree(td, ignore_errors=True)


# ---------------------------------------------------------------------------
# 2. 템플릿을 Chromium 에 올려 실제 동작 확인
# ---------------------------------------------------------------------------
def _pw_libdirs():
    for libdir in ("/workspace/.libs/usr/lib/x86_64-linux-gnu",
                   "/workspace/.pwlibs/root/usr/lib/x86_64-linux-gnu"):
        if os.path.isdir(libdir):
            cur = os.environ.get("LD_LIBRARY_PATH", "")
            if libdir not in cur:
                os.environ["LD_LIBRARY_PATH"] = libdir + (":" + cur if cur else "")


class TestCasparTemplatesInChromium(unittest.TestCase):
    def test_templates_update_dom(self):
        try:
            _pw_libdirs()
            from playwright.sync_api import sync_playwright
        except Exception as exc:
            self.skipTest("playwright 없음: %s" % exc)
        pw = browser = None
        try:
            pw = sync_playwright().start()
            browser = pw.chromium.launch(headless=True)
        except Exception as exc:
            if pw:
                pw.stop()
            self.skipTest("chromium 실행 불가: %s" % exc)
        try:
            page = browser.new_page(viewport={"width": 1920, "height": 1080})
            errs = []
            page.on("pageerror", lambda e: errs.append(str(e)))
            tpl = ROOT / "casparcg_templates"

            # 자막 — 이미지 URL · 위치 · 투명도 · 텍스트 대체
            page.set_content((tpl / "livecg_subtitle.html").read_text(encoding="utf-8"))
            r = page.evaluate("""() => {
              window.play();
              window.update("kind=subtitle&image=http://127.0.0.1:1/subtitle.png%3Fv%3D1&x=0&y=0&w=1920&h=1080&opacity=1&text=%EC%9E%90%EB%A7%89");
              const img=document.getElementById('fg');
              const a={src:img.getAttribute('src'), disp:img.style.display, op:document.getElementById('root').style.opacity};
              window.update(JSON.stringify({image:"", text:"텍스트만"}));
              a.textDisp=document.getElementById('txt').style.display;
              a.text=document.getElementById('txt').textContent;
              window.stop(); a.afterStop=document.getElementById('root').style.opacity;
              return a;
            }""")
            self.assertEqual(r["src"], "http://127.0.0.1:1/subtitle.png?v=1")
            self.assertEqual(r["disp"], "block")
            self.assertEqual(r["op"], "1")
            self.assertEqual(r["textDisp"], "block")
            self.assertEqual(r["text"], "텍스트만")
            self.assertEqual(r["afterStop"], "0")

            # 스크롤 — lead 는 문구 숨김, playing 은 문구가 흐른다
            page.set_content((tpl / "livecg_scroll.html").read_text(encoding="utf-8"))
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              window.play();
              window.update("kind=scroll&text=%EC%86%8D%EB%B3%B4+%EB%AC%B8%EA%B5%AC&label=%EB%89%B4%EC%8A%A4&bg=%230a1a33&color=%23ffffff&accent=%230b4ea2&size=56&speed_px=380&repeats=2&dir=left&phase=lead&started_at="+(Date.now()+40));
              const band=document.getElementById('band'), tk=document.getElementById('ticker');
              const a={leadBand:band.style.display, leadTicker:tk.style.display, label:document.getElementById('labelText').textContent};
              window.update("kind=scroll&text=%EC%86%8D%EB%B3%B4+%EB%AC%B8%EA%B5%AC&label=%EB%89%B4%EC%8A%A4&bg=%230a1a33&color=%23ffffff&accent=%230b4ea2&size=56&speed_px=380&repeats=2&dir=left&phase=playing&started_at="+(Date.now()+20));
              await wait(120);
              a.playTicker=tk.style.display; a.left1=tk.style.transform; a.leftStyle=tk.style.left; a.text=tk.textContent;
              await wait(250);
              a.left2=tk.style.transform;
              window.stop(); a.stopBand=band.style.display;
              return a;
            }""")
            self.assertEqual(r["leadBand"], "block")
            self.assertEqual(r["leadTicker"], "none")
            self.assertEqual(r["label"], "뉴스")
            self.assertEqual(r["playTicker"], "block")
            self.assertEqual(r["text"], "속보 문구")
            self.assertNotEqual(r["left1"], r["left2"], "스크롤 문구가 움직여야 한다")
            self.assertIn("translate3d", r["left1"] or "", "v1.8.4: GPU 합성 transform 으로 이동")
            self.assertEqual(r["leftStyle"], "", "v1.8.4: left 레이아웃 속성은 매 프레임 바꾸지 않는다")
            self.assertEqual(r["stopBand"], "none")

            # 로고 — 위치·크기·투명도·이미지
            page.set_content((tpl / "livecg_logo.html").read_text(encoding="utf-8"))
            r = page.evaluate("""() => {
              window.play();
              window.update("kind=logo&image=http://127.0.0.1:1/logo.png%3Fv%3D2&x=100&y=100&w=400&h=200&opacity=0.8&fade_ms=50");
              const el=document.getElementById('logo');
              const a={src:el.getAttribute('src'), left:el.style.left, top:el.style.top, w:el.style.width, h:el.style.height, op:el.style.opacity};
              window.stop(); a.after=el.style.display;
              return a;
            }""")
            self.assertEqual(r["src"], "http://127.0.0.1:1/logo.png?v=2")
            self.assertEqual((r["left"], r["top"], r["w"], r["h"]), ("100px", "100px", "400px", "200px"))
            self.assertEqual(r["op"], "0.8")
            self.assertEqual(r["after"], "none")

            # 시계·날씨 — clock_sync 오프셋 · 위치 · 날씨 항목
            page.set_content((tpl / "livecg_clock_weather.html").read_text(encoding="utf-8"))
            wjson = json.dumps([["울산", "3.2℃", "맑음", "☀️"]], ensure_ascii=False)
            data = casparcg_adapter.encode_template_data({
                "kind": "clock_weather", "clock": 1, "weather": 1, "clock_offset_ms": 3600000,
                "cx": 1572, "cy": 40, "cw": 300, "ch": 120, "wx": 48, "wy": 40, "ww": 420, "wh": 120,
                "c_size": 54, "c_color": "#ffffff", "c_bg": "#081428", "c_bg_alpha": 90, "c_border": 1,
                "c_radius": 16, "c_format": "hms24", "c_date": 1, "c_weekday": 1, "w_size": 44,
                "w_color": "#ffffff", "w_bg": "#06203a", "w_bg_alpha": 88, "w_border": 1, "w_radius": 16,
                "w_layout": "twoline", "w_mode": "fixed", "w_city": "ulsan", "w_cityname": "울산",
                "w_rot": 4, "w": wjson,
            })
            r = page.evaluate("""(data) => {
              window.play();
              window.update(data);
              const c=document.getElementById('clock'), w=document.getElementById('weather');
              return {clockDisp:c.style.display, weatherDisp:w.style.display, left:c.style.left, top:c.style.top,
                      wleft:w.style.left, time:document.getElementById('ctime').textContent,
                      city:document.getElementById('wname').textContent, temp:document.getElementById('wtemp').textContent};
            }""", data)
            self.assertEqual(r["clockDisp"], "block")
            self.assertEqual(r["weatherDisp"], "block")
            self.assertEqual((r["left"], r["top"]), ("1572px", "40px"))
            self.assertEqual(r["wleft"], "48px")
            self.assertRegex(r["time"], r"^\d{2}:\d{2}:\d{2}$")
            self.assertEqual(r["city"], "울산")
            self.assertEqual(r["temp"], "3.2℃")
            self.assertEqual(errs, [], "page errors: %s" % errs)
        finally:
            try:
                browser.close()
            except Exception:
                pass
            try:
                pw.stop()
            except Exception:
                pass


# ---------------------------------------------------------------------------
# 3. CasparOutputBridge — 가짜 AMCP 서버가 실제로 받은 명령
# ---------------------------------------------------------------------------
class _BridgeBase(unittest.TestCase):
    def setUp(self):
        self.td = Path(tempfile.mkdtemp(prefix="casparout_"))
        self.amcp = _AmcpServer(("127.0.0.1", 0), _AmcpHandler)
        self.port = self.amcp.server_address[1]
        threading.Thread(target=self.amcp.serve_forever, daemon=True).start()
        self.clock = {"ms": 1_700_000_000_100}
        self.engine = cg_engine.CgEngine(clock=lambda: self.clock["ms"])
        self.ad = casparcg_adapter.CasparCgAdapter(
            data_root_fn=lambda: self.td, engine=self.engine, app_dir=self.td,
            probe_cache_ms=0, clock_ms=lambda: self.clock["ms"], env={}, which=lambda n: None)
        self.ad.asset_base_url = "http://127.0.0.1:8795"
        res = self.ad.save_config({"engine_mode": "casparcg", "amcp_port": self.port})
        self.assertTrue(res["ok"], res)
        self.engine.set_output_notify(self.ad.output.notify)

    def tearDown(self):
        try:
            self.ad.stop_output_bridge()
        except Exception:
            pass
        try:
            self.amcp.shutdown()
        except Exception:
            pass
        try:
            self.amcp.server_close()
        except Exception:
            pass
        shutil.rmtree(self.td, ignore_errors=True)

    # ----- 입력 도우미 -----
    NEWS = {"id": "s1", "type": "news", "tpl": "news_3", "fields": {"nTitle": "울산시 신형 전기버스 도입", "nLabel": "뉴스"}}
    NEWS2 = {"id": "s2", "type": "fun", "tpl": "runningman", "fields": {"fText": "다음 장면"}}
    SCROLL = {"id": "sc1", "type": "scroll", "tpl": "scroll_lower",
              "fields": {"scLabel": "뉴스", "ovTickerText": "울산시 신형 전기버스 도입 소식입니다", "scBg": "#0a1a33",
                         "scColor": "#ffffff", "scAccent": "#0b4ea2", "scSize": "56", "scSpeed": "10",
                         "scDir": "left", "scRepeat": "2"}}

    def _cg(self, scene=None, running=True, fade=0, scroll=None, scenes=None):
        sc = scroll or {"scene_id": None, "phase": "idle", "started_at": 0, "repeats": 2, "span": 0, "speed_px": 0}
        return {"cg": {"running": running, "pgm_scene_id": scene["id"] if scene else None, "pgm_scene": scene,
                       "fade_ms": fade, "scenes": scenes or [], "scroll": sc}}

    def _logo(self, on_air=True, running=True, crossfade=0.05, clock_on=False, weather_on=False, pgm_id="l1"):
        return {"logo": {
            "on_air": on_air, "running": running, "force_air": False,
            "output_state": "decklink" if running else "off", "master": True, "overlap": False, "overlap_cleared": False,
            "pgm_id": pgm_id, "selected_id": pgm_id,
            "items": [{"id": "l1", "name": "UBC 로고", "on": True, "duration": 0, "kind": "image", "clock": False,
                       "live": False, "x": 100, "y": 100, "w": 400, "h": 200, "blank": False},
                      {"id": "l2", "name": "화면해설 고지", "on": True, "duration": 0, "kind": "notice", "clock": False,
                       "live": False, "x": 900, "y": 700, "w": 900, "h": 170, "blank": False}],
            "playlist": {"playing": False, "idx": -1, "cur_id": None, "started_at": 0, "last_tick_at": 0,
                         "loop": False, "mode": "all", "section_ids": None, "manual": True},
            "edit_mode": False, "edit_target": "logo", "crossfade_sec": crossfade,
            "clock_on": clock_on, "weather_on": weather_on,
            "overlay": {"clockOffset": 0, "clockSource": "naver",
                        "clockRect": {"x": 1572, "y": 40, "w": 300, "h": 120},
                        "weatherRect": {"x": 48, "y": 40, "w": 420, "h": 120},
                        "clockDesign": {"size": 54, "color": "#ffffff", "bg": "#081428", "bgAlpha": 0.9, "radius": 16,
                                        "format": "hms24", "showDate": True, "border": True, "showWeekday": True},
                        "weatherDesign": {"weatherSize": 44, "weatherColor": "#ffffff", "weatherBg": "#06203a",
                                          "weatherBgAlpha": 0.88, "weatherRadius": 16, "weatherBorder": True,
                                          "weatherLayout": "twoline"},
                        "weatherMode": "rotate", "weatherCity": "ulsan", "weatherCityName": "울산", "weatherRotateSec": 4,
                        "weatherItems": [["울산", "3.2℃", "맑음", "☀️"], ["부산", "5.1℃", "구름 조금", "⛅"]]},
        }}

    def _all_layer_cmds(self):
        return [c for c in self.amcp.commands
                if c.upper().startswith(("CG ", "CLEAR ", "MIXER "))]


class TestBridgeSubtitle(_BridgeBase):
    def test_subtitle_take_update_clear(self):
        self.ad.set_output_on("broadcast", True)
        self.engine.sync(self._cg(self.NEWS, fade=0))
        ok, msg = self.ad.push_subtitle_frame(bytes(FRAME_BYTES), 0)
        self.assertTrue(ok, msg)
        self.ad.output.push_once()

        cmds = layer_cmds(self.amcp.commands, 10)
        self.assertEqual(cmds[0], 'CG 1-10 ADD 1 "livecg_subtitle" 1')
        self.assertTrue(cmds[1].startswith('CG 1-10 UPDATE 1 "'), cmds[1])
        upd = cmds[1]
        for tok in ("kind=subtitle", "image=http://127.0.0.1:8795/api/engine/caspar/asset/subtitle.png?v=1",
                    "scene=s1", "type=news", "x=0", "y=0", "w=1920", "h=1080"):
            self.assertIn(tok, upd)
        self.assertIn("text=울산시%20신형%20전기버스%20도입", upd)
        asset = self.td / "casparcg" / "assets" / "subtitle.png"
        self.assertTrue(asset.is_file())
        self.assertEqual(asset.read_bytes()[:8], b"\x89PNG\r\n\x1a\n")

        # 같은 상태를 다시 밀어도 중복 명령이 없다(차분) — VERSION 프로브는 제외하고 레이어 명령만 센다
        n = len(layer_cmds(self.amcp.commands, 10))
        self.ad.output.push_once()
        self.ad.output.push_once()
        self.assertEqual(len(layer_cmds(self.amcp.commands, 10)), n)

        # 새 프레임(같은 장면, 글자만 바뀜) → UPDATE 한 번 (ADD 는 다시 안 함)
        ok, _ = self.ad.push_subtitle_frame(bytes(FRAME_BYTES), 0)
        self.assertTrue(ok)
        self.ad.output.push_once()
        cmds = layer_cmds(self.amcp.commands, 10)
        self.assertEqual(len(cmds), 3)
        self.assertTrue(cmds[2].startswith("CG 1-10 UPDATE 1 "))
        self.assertIn("subtitle.png?v=2", cmds[2])

        # 비우기 / Esc / CLEAR → CG 1-10 STOP + CLEAR 1-10
        self.engine.request_clear("cg")
        self.ad.output.push_once()
        cmds = layer_cmds(self.amcp.commands, 10)
        self.assertEqual(cmds[-2:], ["CG 1-10 STOP", "CLEAR 1-10"])
        st = self.ad.status()["output"]
        self.assertFalse(st["layers"]["10"]["active"])
        self.assertEqual(st["last_command"], "CLEAR 1-10")

    def test_late_sync_after_clear_does_not_resurrect_subtitle(self):
        """비우기 직후 아직 날라오는 이전 sync 가 방금 내린 레이어 10 을 되살리지 않는다(새 TAKE 는 정상)."""
        self.ad.set_output_on("broadcast", True)
        self.engine.sync(self._cg(self.NEWS))
        self.ad.push_subtitle_frame(bytes(FRAME_BYTES), 0)
        self.ad.output.push_once()
        self.ad.note_clear("cg")
        self.engine.request_clear("cg")
        self.ad.output.push_once()
        cmds = layer_cmds(self.amcp.commands, 10)
        self.assertEqual(cmds[-2:], ["CG 1-10 STOP", "CLEAR 1-10"])
        # 낡은 sync(같은 장면 · 같은 프레임)가 다시 들어와도 다시 ADD 하지 않는다
        self.engine.sync(self._cg(self.NEWS))
        self.ad.output.push_once()
        self.ad.output.push_once()
        self.assertEqual(len(layer_cmds(self.amcp.commands, 10)), 4, layer_cmds(self.amcp.commands, 10))
        # 새 TAKE(새 프레임)는 정상 송출
        self.ad.push_subtitle_frame(bytes(FRAME_BYTES), 0)
        self.ad.output.push_once()
        cmds = layer_cmds(self.amcp.commands, 10)
        self.assertEqual(cmds[-2], 'CG 1-10 ADD 1 "livecg_subtitle" 1')
        self.assertIn("subtitle.png?v=2", cmds[-1])

    def test_scroll_pgm_does_not_touch_layer_10(self):
        self.ad.set_output_on("broadcast", True)
        sc = self.SCROLL
        scroll = {"scene_id": "sc1", "phase": "lead", "started_at": 1_700_000_000_000, "repeats": 2,
                  "span": 2600, "speed_px": 380}
        self.engine.sync(self._cg(sc, scroll=scroll))
        ok, _ = self.ad.push_subtitle_frame(bytes(FRAME_BYTES), 0)   # 스크롤 장면 프레임은 레이어 10 이 아니다
        self.assertTrue(ok)
        self.ad.output.push_once()
        self.assertEqual(layer_cmds(self.amcp.commands, 10), [])
        self.assertEqual(layer_cmds(self.amcp.commands, 20)[0], 'CG 1-20 ADD 1 "livecg_scroll" 1')

    def test_no_output_when_broadcast_switch_off(self):
        # /api/cg/start 를 누르지 않은 상태(출력 스위치 OFF)에서는 프레임이 와도 송출하지 않는다
        self.engine.sync(self._cg(self.NEWS))
        self.ad.push_subtitle_frame(bytes(FRAME_BYTES), 0)
        self.ad.output.push_once()
        self.assertEqual(self._all_layer_cmds(), [])

    def test_take_switches_scene_and_clears_old(self):
        self.ad.set_output_on("broadcast", True)
        self.engine.sync(self._cg(self.NEWS))
        self.ad.push_subtitle_frame(bytes(FRAME_BYTES), 0)
        self.ad.output.push_once()
        cmds = layer_cmds(self.amcp.commands, 10)
        self.assertEqual([c.split(" ")[2] for c in cmds[:2]], ["ADD", "UPDATE"])
        # 다음 장면 TAKE — 새 프레임 + 새 장면 → 같은 레이어에 UPDATE (STOP 없이)
        self.ad.push_subtitle_frame(bytes(FRAME_BYTES), 0)
        self.engine.sync(self._cg(self.NEWS2, fade=300))
        self.ad.output.push_once()
        cmds = layer_cmds(self.amcp.commands, 10)
        self.assertEqual(len(cmds), 3)
        self.assertIn("scene=s2", cmds[2])
        self.assertIn("fade_ms=300", cmds[2])

    def test_scroll_lead_playing_stop(self):
        self.ad.set_output_on("broadcast", True)
        sc = self.SCROLL
        scroll = {"scene_id": "sc1", "phase": "lead", "started_at": 1_700_000_000_000, "repeats": 2,
                  "span": 2600, "speed_px": 380}
        self.engine.sync(self._cg(sc, scroll=scroll))
        self.ad.output.push_once()
        cmds = layer_cmds(self.amcp.commands, 20)
        self.assertEqual(cmds[0], 'CG 1-20 ADD 1 "livecg_scroll" 1')
        for tok in ("kind=scroll", "phase=lead", "speed_px=380", "repeats=2", "span=2600",
                    "text=울산시%20신형%20전기버스%20도입%20소식입니다", "label=뉴스", "bg=%230a1a33",
                    "color=%23ffffff", "accent=%230b4ea2", "size=56", "dir=left", "started_at=1700000000000"):
            self.assertIn(tok, cmds[1])

        # ▶ 스크롤 재생 → phase=playing UPDATE
        scroll2 = dict(scroll, phase="playing", started_at=1_700_000_000_500)
        self.engine.sync(self._cg(sc, scroll=scroll2))
        self.ad.output.push_once()
        cmds = layer_cmds(self.amcp.commands, 20)
        self.assertEqual(len(cmds), 3)
        self.assertIn("phase=playing", cmds[2])
        self.assertIn("started_at=1700000000500", cmds[2])

        # 자동 아웃/정지 → CG 1-20 STOP
        self.engine.sync(self._cg(None, scroll={"scene_id": None, "phase": "idle", "started_at": 0,
                                                 "repeats": 2, "span": 0, "speed_px": 0}))
        self.ad.output.push_once()
        self.assertEqual(layer_cmds(self.amcp.commands, 20)[-1], "CG 1-20 STOP")
        self.assertFalse(self.ad.status()["output"]["layers"]["20"]["active"])


class TestV183ClearRaceGuard(_BridgeBase):
    """v1.8.3: 비운 자막 부활 경합 — 뒤바뀐 sync 순번 · 비우기 기준선(sync_seq)."""

    SCROLL = _BridgeBase.SCROLL
    NEWS = _BridgeBase.NEWS
    NEWS2 = _BridgeBase.NEWS2

    def _sync(self, payload_cg, seq, cid="c1"):
        p = dict(payload_cg)
        p["client_id"] = cid
        if seq is not None:
            p["seq"] = seq
        return self.engine.sync(p)

    def test_late_stale_sync_after_clear_and_scroll_take_does_not_resurrect_layer10(self):
        """비우기 → 스크롤 TAKE 뒤에 도착한 '비우기 전' 자막 스냅샷이 레이어 10을 되살리지 않는다."""
        self.ad.set_output_on("broadcast", True)
        self._sync(self._cg(self.NEWS), seq=1)
        self.ad.push_subtitle_frame(bytes(FRAME_BYTES), 0)
        self.ad.output.push_once()
        self.assertEqual([c.split(" ")[2] for c in layer_cmds(self.amcp.commands, 10)[:2]], ["ADD", "UPDATE"])

        # 비우기 — 엔진 상태를 즉시 비우고 sync 기준선을 1로 올린다
        self.ad.note_clear("cg")
        self.engine.request_clear("cg", sync_seq=1, client="c1")
        self.ad.output.push_once()
        self.assertEqual(layer_cmds(self.amcp.commands, 10)[-2:], ["CG 1-10 STOP", "CLEAR 1-10"])
        self.assertEqual(len([c for c in layer_cmds(self.amcp.commands, 10) if " ADD " in c]), 1)

        # 스크롤 TAKE (더 새로운 스냅샷 seq=2) — 레이어 20 만 켜진다
        scroll = {"scene_id": "sc1", "phase": "lead", "started_at": 1_700_000_000_000, "repeats": 2,
                  "span": 2600, "speed_px": 380}
        r = self._sync(self._cg(self.SCROLL, scroll=scroll), seq=2)
        self.assertFalse(r["stale_ignored"])
        self.ad.output.push_once()
        self.assertEqual(layer_cmds(self.amcp.commands, 20)[0], 'CG 1-20 ADD 1 "livecg_scroll" 1')

        # 뒤늦게 도착한 비우기 전 스냅샷(seq=1, 자막 장면) — 순번이 낡아 엔진이 무시한다
        r = self._sync(self._cg(self.NEWS), seq=1)
        self.assertTrue(r["stale_ignored"])
        self.ad.output.push_once()
        self.ad.output.push_once()
        c10 = layer_cmds(self.amcp.commands, 10)
        self.assertEqual(len([c for c in c10 if " ADD " in c]), 1, c10)
        self.assertFalse(self.ad.status()["output"]["layers"]["10"]["active"])
        with self.engine._lock:
            self.assertEqual(self.engine._cg["pgm_scene_id"], "sc1")

        # 그 다음의 새 TAKE(seq=3)는 정상 반영된다 — 자막 레이어 10 다시 ADD
        self._sync(self._cg(self.NEWS2), seq=3)
        self.ad.push_subtitle_frame(bytes(FRAME_BYTES), 0)
        self.ad.output.push_once()
        self.assertEqual(layer_cmds(self.amcp.commands, 10)[-2], 'CG 1-10 ADD 1 "livecg_subtitle" 1')

    def test_out_of_order_sync_keeps_only_newest_snapshot(self):
        self.ad.set_output_on("broadcast", True)
        self._sync(self._cg(self.NEWS),
                   seq=5)
        with self.engine._lock:
            self.assertEqual(self.engine._cg["pgm_scene_id"], "s1")
        # 나중에 만든(더 큰 순번) 스냅샷이 먼저 도착했으면, 이전 순번은 무시
        r = self._sync(self._cg(self.NEWS), seq=4)
        self.assertTrue(r["stale_ignored"])
        r = self._sync(self._cg(self.NEWS2), seq=6)
        self.assertFalse(r["stale_ignored"])
        with self.engine._lock:
            self.assertEqual(self.engine._cg["pgm_scene_id"], "s2")
        r = self._sync(self._cg(self.NEWS), seq=5)
        self.assertTrue(r["stale_ignored"])
        with self.engine._lock:
            self.assertEqual(self.engine._cg["pgm_scene_id"], "s2")

    def test_new_client_page_resets_sequence_and_seqless_payload_still_applies(self):
        self._sync(self._cg(self.NEWS), seq=9, cid="old")
        # 새 화면(새로고침·다른 창)은 순번을 1부터 새로 시작한다
        r = self._sync(self._cg(self.NEWS2), seq=1, cid="new")
        self.assertFalse(r["stale_ignored"])
        with self.engine._lock:
            self.assertEqual(self.engine._cg["pgm_scene_id"], "s2")
        # 순번 없는 예전 형식은 그대로 반영(하위 호환)
        r = self._sync(self._cg(self.NEWS), seq=None, cid="new")
        self.assertFalse(r["stale_ignored"])
        with self.engine._lock:
            self.assertEqual(self.engine._cg["pgm_scene_id"], "s1")


class TestBridgeLogoAndClock(_BridgeBase):
    def test_logo_on_crop_png_then_fade_off(self):
        self.ad.set_output_on("logo", True)
        ok, msg = self.ad.push_logo_frame(_png_frame((100, 100, 400, 200)), 0)
        self.assertTrue(ok, msg)
        self.engine.sync(self._logo(crossfade=0.05))
        self.ad.output.push_once()

        cmds = layer_cmds(self.amcp.commands, 30)
        self.assertEqual(cmds[0], 'CG 1-30 ADD 1 "livecg_logo" 1')
        self.assertIn("MIXER 1-30 OPACITY 0 0", cmds)
        self.assertIn("MIXER 1-30 OPACITY 1 50", cmds)
        upd = [c for c in cmds if " UPDATE " in c][0]
        for tok in ("kind=logo", "image=http://127.0.0.1:8795/api/engine/caspar/asset/logo.png?v=1",
                    "x=100", "y=100", "w=400", "h=200", "opacity=1", "fade_ms=50"):
            self.assertIn(tok, upd)
        from PIL import Image
        crop = self.td / "casparcg" / "assets" / "logo.png"
        self.assertEqual(Image.open(crop).size, (400, 200))
        # 이 장면 시계·날씨가 꺼져 있으면 레이어 40 은 켜지지 않는다
        self.assertEqual(layer_cmds(self.amcp.commands, 40), [])

        # LOGO 송출 OFF — 페이드 아웃(MIXER OPACITY 0 50) 뒤 CG 1-30 STOP
        self.engine.sync(self._logo(on_air=False, crossfade=0.05))
        self.ad.output.push_once()
        cmds = layer_cmds(self.amcp.commands, 30)
        self.assertEqual(cmds[-1], "MIXER 1-30 OPACITY 0 50")
        self.assertTrue(_wait_until(lambda: "CG 1-30 STOP" in self.amcp.commands, 3.0),
                        self.amcp.commands[-5:])
        self.assertFalse(self.ad.status()["output"]["layers"]["30"]["active"])

    def test_logo_off_hard_cut_when_crossfade_zero(self):
        self.ad.set_output_on("logo", True)
        self.ad.push_logo_frame(_png_frame(), 0)
        self.engine.sync(self._logo(crossfade=0))
        self.ad.output.push_once()
        self.engine.sync(self._logo(on_air=False, crossfade=0))
        self.ad.output.push_once()
        cmds = layer_cmds(self.amcp.commands, 30)
        self.assertEqual(cmds[-1], "CG 1-30 STOP")

    def test_logo_reon_before_fade_stop_does_not_kill_new_layer(self):
        self.ad.set_output_on("logo", True)
        self.ad.push_logo_frame(_png_frame(), 0)
        self.engine.sync(self._logo(crossfade=0.2))
        self.ad.output.push_once()
        self.engine.sync(self._logo(on_air=False, crossfade=0.2))
        self.ad.output.push_once()          # MIXER OPACITY 0 200 → 200ms 뒤 STOP 예약
        self.engine.sync(self._logo(on_air=True, crossfade=0.2))
        self.ad.output.push_once()          # 다시 ON (같은 내용이므로 ADD/UPDATE 없음 → active)
        time.sleep(0.3)
        self.assertNotIn("CG 1-30 STOP", self.amcp.commands[-1:])
        self.assertTrue(self.ad.status()["output"]["layers"]["30"]["active"])

    def test_clock_on_with_clock_sync_offset_and_weather_then_off(self):
        self.ad.set_output_on("logo", True)
        self.ad.push_logo_frame(_png_frame(), 0)
        self.engine.sync(self._logo(clock_on=True))
        self.ad.output.push_once()
        cmds = layer_cmds(self.amcp.commands, 40)
        self.assertEqual(cmds[0], 'CG 1-40 ADD 1 "livecg_clock_weather" 1')
        for tok in ("kind=clock_weather", "clock=1", "weather=0", "clock_offset_ms=0",
                    "cx=1572", "cy=40", "cw=300", "ch=120", "wx=48", "ww=420"):
            self.assertIn(tok, cmds[1])

        # clock_sync 오프셋이 바뀌면 UPDATE
        self.engine.sync_clock(reference_epoch_ms=self.clock["ms"] + 500, now_ms=self.clock["ms"], source="naver")
        self.ad.output.push_once()
        cmds = layer_cmds(self.amcp.commands, 40)
        self.assertEqual(len(cmds), 3)
        self.assertIn("clock_offset_ms=500", cmds[2])

        # 날씨 ON → weather=1 + 도시 항목
        self.engine.sync(self._logo(clock_on=True, weather_on=True))
        self.ad.output.push_once()
        last = layer_cmds(self.amcp.commands, 40)[-1]
        for tok in ("weather=1", "w_cityname=울산", "w_mode=rotate", "w_rot=4", "w=", "3.2"):
            self.assertIn(tok, last)

        # 시계·날씨 OFF → CG 1-40 STOP
        self.engine.sync(self._logo(on_air=True, clock_on=False, weather_on=False))
        self.ad.output.push_once()
        self.assertEqual(layer_cmds(self.amcp.commands, 40)[-1], "CG 1-40 STOP")

    def test_logo_off_stops_clock_weather_too(self):
        self.ad.set_output_on("logo", True)
        self.ad.push_logo_frame(_png_frame(), 0)
        self.engine.sync(self._logo(clock_on=True, weather_on=True, crossfade=0))
        self.ad.output.push_once()
        self.assertTrue(layer_cmds(self.amcp.commands, 40))
        self.engine.sync(self._logo(on_air=False, crossfade=0))
        self.ad.output.push_once()
        self.assertEqual(layer_cmds(self.amcp.commands, 40)[-1], "CG 1-40 STOP")
        self.assertEqual(layer_cmds(self.amcp.commands, 30)[-1], "CG 1-30 STOP")


class TestBridgeMisc(_BridgeBase):
    def test_disconnected_sends_no_commands_and_reports_error(self):
        self.ad.save_config({"amcp_port": _closed_port()})
        self.ad.set_output_on("broadcast", True)
        self.engine.sync(self._cg(self.NEWS))
        self.ad.push_subtitle_frame(bytes(FRAME_BYTES), 0)
        res = self.ad.output.push_once()
        self.assertTrue(res["enabled"])
        self.assertFalse(res["connected"])
        self.assertEqual(res["sent"], 0)
        self.assertEqual(self._all_layer_cmds(), [])
        st = self.ad.status()["output"]
        self.assertIn("미연결", st["last_error"])

    def test_switching_back_to_native_stops_active_layers(self):
        self.ad.set_output_on("broadcast", True)
        self.engine.sync(self._cg(self.NEWS))
        self.ad.push_subtitle_frame(bytes(FRAME_BYTES), 0)
        self.ad.output.push_once()
        self.assertTrue(layer_cmds(self.amcp.commands, 10))
        self.ad.save_config({"engine_mode": "native"})
        self.ad.output.push_once()
        cmds = layer_cmds(self.amcp.commands, 10)
        self.assertEqual(cmds[-2:], ["CG 1-10 STOP", "CLEAR 1-10"])
        self.assertFalse(self.ad.status()["output"]["enabled"])

    def test_amcp_error_is_captured_and_long_commands_truncated_in_log(self):
        self.amcp.fail_prefix = "CG "
        self.ad.set_output_on("broadcast", True)
        long_title = "아주 긴 자막 제목 " * 40
        self.engine.sync(self._cg({"id": "s1", "type": "news", "tpl": "news_3",
                                   "fields": {"nTitle": long_title[:160]}}))
        self.ad.push_subtitle_frame(bytes(FRAME_BYTES), 0)
        self.ad.output.push_once()
        st = self.ad.status()["output"]
        self.assertGreaterEqual(st["error_count"], 1)
        self.assertIn("CasparCG", st["last_error"])
        self.assertFalse(st["layers"]["10"]["active"])
        self.assertTrue(st["recent"])
        for e in st["recent"]:
            self.assertLessEqual(len(e["cmd"]), 240)
            self.assertEqual(set(e.keys()), {"at", "cmd", "ok", "error"})
        log = json.dumps(st, ensure_ascii=False)
        self.assertNotIn("base64", log)
        self.assertLess(len(log), 12000)

    def test_status_summary_fields(self):
        self.ad.set_output_on("broadcast", True)
        self.engine.sync(self._cg(self.NEWS))
        self.ad.push_subtitle_frame(bytes(FRAME_BYTES), 0)
        self.ad.output.push_once()
        st = self.ad.status()["output"]
        self.assertTrue(st["enabled"])
        self.assertTrue(st["connected"])
        self.assertTrue(st["broadcast_on"])
        self.assertFalse(st["logo_on"])
        self.assertEqual(st["channel"], 1)
        self.assertEqual(st["template_names"], {"10": "livecg_subtitle", "20": "livecg_scroll",
                                                 "30": "livecg_logo", "40": "livecg_clock_weather"})
        self.assertTrue(st["layers"]["10"]["active"])
        self.assertTrue(st["layers"]["10"]["template"] == "livecg_subtitle.html")
        self.assertEqual(st["subtitle_asset"]["seq"], 1)
        self.assertEqual(st["subtitle_asset"]["url"],
                         "http://127.0.0.1:8795/api/engine/caspar/asset/subtitle.png")
        self.assertIn("subtitle.png", st["last_command"])
        self.assertTrue(st["templates"]["ok"])
        self.assertEqual(st["templates"]["count"], 4)
        self.assertTrue(st["pillow"])
        self.assertEqual(st["frames_sent"]["broadcast"], 1)


# ---------------------------------------------------------------------------
# 4. HTTP API
# ---------------------------------------------------------------------------
def _http(url, data=None, token=None, raw=False, headers=None):
    h = {"Content-Type": "application/json"}
    if token:
        h["X-LiveCG-Token"] = token
    if headers:
        h.update(headers)
    body = None if data is None else (data if isinstance(data, (bytes, bytearray)) else json.dumps(data).encode("utf-8"))
    req = urllib.request.Request(url, data=body, headers=h, method="POST" if body is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            txt = r.read().decode("utf-8")
            return r.status, (txt if raw else json.loads(txt))
    except urllib.error.HTTPError as e:
        txt = e.read().decode("utf-8")
        try:
            return e.code, json.loads(txt)
        except Exception:
            return e.code, txt


@contextlib.contextmanager
def _live_server():
    old_data = os.environ.get("PHOTOSHOP_DATA")
    td = Path(tempfile.mkdtemp(prefix="pscaspar181_http_"))
    os.environ["PHOTOSHOP_DATA"] = str(td)
    srv = None
    try:
        srv = server.make_server(0)
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        for _ in range(60):
            try:
                urllib.request.urlopen("http://127.0.0.1:%d/api/health" % port, timeout=1)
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


class TestCasparHttpApi(unittest.TestCase):
    def _enable(self, base, port):
        return _http(base + "/api/engine/caspar/config",
                     {"engine_mode": "casparcg", "amcp_port": port, "keep_alive_on_close": True},
                     token=server.SESSION_TOKEN)

    def test_caspar_mode_blocks_native_ffmpeg_and_reports_casparcg_active(self):
        with _live_server() as (srv, port, td), fake_amcp() as (amcp, aport):
            base = "http://127.0.0.1:%d" % port
            tok = server.SESSION_TOKEN
            code, res = self._enable(base, aport)
            self.assertEqual(code, 200)
            self.assertTrue(res["ok"], res)

            calls = {"find_ffmpeg": 0, "cg_start": 0, "logo_start": 0}
            orig_find = server.find_ffmpeg
            orig_cg_start = server.CG.start
            orig_logo_start = server.LOGO_OUT.start

            def spy_find(*a, **k):
                calls["find_ffmpeg"] += 1
                return orig_find(*a, **k)

            def spy_cg(*a, **k):
                calls["cg_start"] += 1
                return True, "should not run"

            def spy_logo(*a, **k):
                calls["logo_start"] += 1
                return True, "should not run"

            server.find_ffmpeg = spy_find
            server.CG.start = spy_cg
            server.LOGO_OUT.start = spy_logo
            try:
                code, st = _http(base + "/api/cg/start", {"fill": "1", "key": "2"}, token=tok)
                self.assertEqual(code, 200)
                self.assertTrue(st["ok"], st)
                self.assertTrue(st["running"])
                self.assertTrue(st["casparcg_active"])
                self.assertEqual(st["code"], "casparcg_active")

                code, lg = _http(base + "/api/logo-out/start", {"fill": "3", "key": "4"}, token=tok)
                self.assertEqual(code, 200)
                self.assertTrue(lg["ok"], lg)
                self.assertTrue(lg["running"])
                self.assertTrue(lg["casparcg_active"])

                # 상태 조회도 casparcg_active 를 유지한다 (3초 폴링이 UI 송출 상태를 덮지 않게)
                _, cst = _http(base + "/api/cg/status")
                self.assertTrue(cst["running"]); self.assertTrue(cst["casparcg_active"])
                self.assertEqual(cst["fill"], "CasparCG"); self.assertEqual(cst["key"], "10/20")
                _, lst = _http(base + "/api/logo-out/status")
                self.assertTrue(lst["running"]); self.assertTrue(lst["casparcg_active"])
                self.assertEqual(lst["key"], "30/40")

                # 끄기
                code, s2 = _http(base + "/api/cg/stop", {}, token=tok)
                self.assertFalse(s2["running"])
                code, l2 = _http(base + "/api/logo-out/stop", {}, token=tok)
                self.assertFalse(l2["running"])
            finally:
                server.find_ffmpeg = orig_find
                server.CG.start = orig_cg_start
                server.LOGO_OUT.start = orig_logo_start
            # 자체 FFmpeg DeckLink 프로세스 호출 0건
            self.assertEqual(calls, {"find_ffmpeg": 0, "cg_start": 0, "logo_start": 0})
            self.assertIsNone(server.CG.proc)
            self.assertIsNone(server.LOGO_OUT.proc)

    def test_cg_frame_and_clear_reach_fake_amcp_server(self):
        with _live_server() as (srv, port, td), fake_amcp() as (amcp, aport):
            base = "http://127.0.0.1:%d" % port
            tok = server.SESSION_TOKEN
            self._enable(base, aport)
            code, st = _http(base + "/api/cg/start", {"fill": "1", "key": "2"}, token=tok)
            self.assertTrue(st["ok"])

            news = {"id": "s1", "type": "news", "tpl": "news_3", "fields": {"nTitle": "HTTP 자막 시험"}}
            code, sync_res = _http(base + "/api/engine/sync", token=tok, data={"cg": {
                "running": True, "pgm_scene_id": "s1", "pgm_scene": news, "fade_ms": 0, "scenes": [],
                "scroll": {"scene_id": None, "phase": "idle", "started_at": 0, "repeats": 2, "span": 0, "speed_px": 0}}})
            self.assertEqual(code, 200)

            code, fr = _http(base + "/api/cg/frame?fade=0&scene_type=news", bytes(FRAME_BYTES), token=tok,
                             headers={"Content-Type": "application/octet-stream"})
            self.assertEqual(code, 200, fr)
            self.assertTrue(fr["ok"], fr)
            self.assertTrue(fr["casparcg_active"])

            self.assertTrue(_wait_until(lambda: 'CG 1-10 ADD 1 "livecg_subtitle" 1' in amcp.commands, 5.0),
                            amcp.commands[-8:])
            self.assertTrue(_wait_until(lambda: any(c.startswith("CG 1-10 UPDATE 1 ") for c in amcp.commands), 5.0))
            upd = [c for c in amcp.commands if c.startswith("CG 1-10 UPDATE 1 ")][0]
            self.assertIn("image=http://127.0.0.1:%d/api/engine/caspar/asset/subtitle.png?v=1" % port, upd)
            self.assertIn("text=HTTP%20자막%20시험", upd)

            # 템플릿이 실제로 받아야 할 위치 — 설정의 template-path(설정 폴더 기준)으로 복사돼 있다
            tpl_dir = td / "PhotoShop" / "casparcg" / "templates"
            for name in TestCasparTemplatesAndAssets.TEMPLATES:
                self.assertTrue((tpl_dir / name).is_file(), name)
            # 자산 URL 은 토큰 없이 GET 200 + PNG
            with urllib.request.urlopen("http://127.0.0.1:%d/api/engine/caspar/asset/subtitle.png" % port,
                                        timeout=5) as r:
                body = r.read()
                self.assertEqual(r.status, 200)
                self.assertEqual(r.headers.get("Content-Type"), "image/png")
                self.assertEqual(body[:8], b"\x89PNG\r\n\x1a\n")
            # 이상한 자산 이름은 404
            try:
                urllib.request.urlopen("http://127.0.0.1:%d/api/engine/caspar/asset/..%%2Fsettings.json" % port, timeout=5)
                self.fail("경로 탈출 자산이 열렸습니다")
            except urllib.error.HTTPError as e:
                self.assertEqual(e.code, 404)

            # 비우기 → CG 1-10 STOP + CLEAR 1-10
            code, cl = _http(base + "/api/cg/clear", {"fade": 0}, token=tok)
            self.assertEqual(code, 200)
            self.assertTrue(cl["ok"])
            self.assertTrue(_wait_until(lambda: "CG 1-10 STOP" in amcp.commands and "CLEAR 1-10" in amcp.commands, 5.0),
                            amcp.commands[-6:])

            # /api/engine/caspar/status 에 마지막 명령·레이어 상태 요약
            code, cs = _http(base + "/api/engine/caspar/status")
            self.assertEqual(code, 200)
            out = cs["output"]
            self.assertTrue(out["enabled"])
            self.assertTrue(out["connected"])
            self.assertEqual(out["last_command"], "CLEAR 1-10")
            self.assertFalse(out["layers"]["10"]["active"])
            self.assertTrue(any(e["cmd"] == 'CG 1-10 ADD 1 "livecg_subtitle" 1' for e in out["recent"]))
            self.assertGreaterEqual(out["command_count"], 4)
            self.assertEqual(out["error_count"], 0)

    def test_scroll_frame_type_is_not_encoded_into_layer_10(self):
        with _live_server() as (srv, port, td), fake_amcp() as (amcp, aport):
            base = "http://127.0.0.1:%d" % port
            tok = server.SESSION_TOKEN
            self._enable(base, aport)
            _http(base + "/api/cg/start", {"fill": "1", "key": "2"}, token=tok)
            sc = {"id": "sc1", "type": "scroll", "tpl": "scroll_lower",
                  "fields": {"scLabel": "뉴스", "ovTickerText": "스크롤 문구", "scBg": "#0a1a33", "scColor": "#ffffff",
                             "scAccent": "#0b4ea2", "scSize": "56", "scSpeed": "10", "scDir": "left", "scRepeat": "2"}}
            _http(base + "/api/engine/sync", token=tok, data={"cg": {
                "running": True, "pgm_scene_id": "sc1", "pgm_scene": sc, "fade_ms": 0, "scenes": [],
                "scroll": {"scene_id": "sc1", "phase": "lead", "started_at": int(time.time() * 1000),
                           "repeats": 2, "span": 2600, "speed_px": 380}}})
            code, fr = _http(base + "/api/cg/frame?fade=0&scene_type=scroll", bytes(FRAME_BYTES), token=tok,
                             headers={"Content-Type": "application/octet-stream"})
            self.assertEqual(code, 200)
            self.assertTrue(fr["ok"])
            self.assertTrue(_wait_until(lambda: 'CG 1-20 ADD 1 "livecg_scroll" 1' in amcp.commands, 5.0),
                            amcp.commands[-6:])
            self.assertEqual(layer_cmds(amcp.commands, 10), [])
            self.assertFalse((td / "PhotoShop" / "casparcg" / "assets" / "subtitle.png").exists())

    def test_logo_frame_and_clock_weather_over_http(self):
        with _live_server() as (srv, port, td), fake_amcp() as (amcp, aport):
            base = "http://127.0.0.1:%d" % port
            tok = server.SESSION_TOKEN
            self._enable(base, aport)
            code, lg = _http(base + "/api/logo-out/start", {"fill": "3", "key": "4"}, token=tok)
            self.assertTrue(lg["ok"], lg)

            logo_payload = {
                "on_air": True, "running": True, "force_air": False, "output_state": "decklink", "master": True,
                "overlap": False, "overlap_cleared": False, "pgm_id": "l1", "selected_id": "l1",
                "items": [{"id": "l1", "name": "로고", "on": True, "duration": 0, "kind": "image", "clock": False,
                           "live": False, "x": 100, "y": 100, "w": 400, "h": 200, "blank": False}],
                "playlist": {"playing": False, "idx": -1, "cur_id": None, "started_at": 0, "last_tick_at": 0,
                             "loop": False, "mode": "all", "section_ids": None, "manual": True},
                "crossfade_sec": 0.05, "clock_on": True, "weather_on": False,
                "overlay": {"clockOffset": 0, "clockSource": "naver",
                            "clockRect": {"x": 1572, "y": 40, "w": 300, "h": 120},
                            "weatherRect": {"x": 48, "y": 40, "w": 420, "h": 120},
                            "weatherMode": "rotate", "weatherCity": "ulsan", "weatherCityName": "울산",
                            "weatherRotateSec": 4, "weatherItems": [["울산", "3.2℃", "맑음", "☀️"]]},
            }
            _http(base + "/api/engine/sync", token=tok, data={"logo": logo_payload})
            code, fr = _http(base + "/api/logo-out/frame?fade=0", _png_frame((100, 100, 400, 200)), token=tok,
                             headers={"Content-Type": "application/octet-stream"})
            self.assertEqual(code, 200, fr)
            self.assertTrue(_wait_until(lambda: 'CG 1-30 ADD 1 "livecg_logo" 1' in amcp.commands, 5.0),
                            amcp.commands[-8:])
            self.assertTrue(_wait_until(lambda: 'CG 1-40 ADD 1 "livecg_clock_weather" 1' in amcp.commands, 5.0))
            c40 = [c for c in amcp.commands if c.startswith("CG 1-40 UPDATE 1 ")]
            self.assertTrue(c40)
            self.assertIn("clock=1", c40[-1])
            self.assertIn("울산", c40[-1])
            from PIL import Image
            self.assertEqual(Image.open(td / "PhotoShop" / "casparcg" / "assets" / "logo.png").size, (400, 200))

            # LOGO 송출 OFF(/api/logo-out/clear) → 레이어 30 페이드아웃 + 레이어 40 STOP
            code, cl = _http(base + "/api/logo-out/clear", {"fade": 50}, token=tok)
            self.assertEqual(code, 200)
            self.assertTrue(cl["ok"])
            self.assertTrue(_wait_until(lambda: "CG 1-40 STOP" in amcp.commands, 5.0), amcp.commands[-6:])
            self.assertTrue(_wait_until(lambda: "CG 1-30 STOP" in amcp.commands, 5.0), amcp.commands[-6:])
            self.assertIn("MIXER 1-30 OPACITY 0 50", amcp.commands)

    def test_clock_sync_uses_api_clock(self):
        with _live_server() as (srv, port, td):
            base = "http://127.0.0.1:%d" % port
            code, d = _http(base + "/api/clock")
            self.assertEqual(code, 200)
            self.assertTrue(d["ok"])
            cs = srv.engine.clock_sync_state()
            self.assertTrue(cs["synced"])
            self.assertEqual(cs["source"], d["source"])

    def test_native_mode_response_has_no_caspar_overlay(self):
        with _live_server() as (srv, port, td):
            base = "http://127.0.0.1:%d" % port
            _, st = _http(base + "/api/engine/caspar/status")
            self.assertFalse(st["enabled"])
            self.assertFalse(st["output"]["enabled"])
            self.assertEqual(st["output"]["layers"]["10"]["template"], "livecg_subtitle.html")
            _, cst = _http(base + "/api/cg/status")
            self.assertNotIn("casparcg_active", cst)
            self.assertFalse(cst["running"])


# ---------------------------------------------------------------------------
# 5. 헤드리스 Chromium E2E — 실제 UI 조작 → 가짜 CasparCG 서버가 받은 명령 + 스크린샷
# ---------------------------------------------------------------------------
@contextlib.contextmanager
def _pw_live(viewport=(1920, 1080)):
    try:
        _pw_libdirs()
        from playwright.sync_api import sync_playwright
    except Exception:
        raise unittest.SkipTest("playwright 없음")
    old_data = os.environ.get("PHOTOSHOP_DATA")
    td = Path(tempfile.mkdtemp(prefix="pscaspar181_e2e_"))
    os.environ["PHOTOSHOP_DATA"] = str(td)
    srv = None
    pw = browser = None
    try:
        try:
            server.CG.stop()
            server.LOGO_OUT.stop()
        except Exception:
            pass
        srv = server.make_server(0)
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        for _ in range(60):
            try:
                urllib.request.urlopen("http://127.0.0.1:%d/api/health" % port, timeout=1)
                break
            except Exception:
                time.sleep(0.2)
        try:
            pw = sync_playwright().start()
            browser = pw.chromium.launch(headless=True)
        except Exception as exc:
            raise unittest.SkipTest("chromium 실행 불가: %s" % exc)
        page = browser.new_page(viewport={"width": viewport[0], "height": viewport[1]})
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        page.goto("http://127.0.0.1:%d/" % port, wait_until="load")
        page.wait_for_timeout(900)
        yield page, errs, srv, port, td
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
            server.CG.stop(); server.LOGO_OUT.stop()
        except Exception:
            pass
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


class TestV181CasparE2E(unittest.TestCase):
    def test_full_ui_flow_reaches_fake_casparcg(self):
        with fake_amcp() as (amcp, aport):
            with _pw_live() as (page, errs, srv, port, td):
                base = "http://127.0.0.1:%d" % port
                tok = server.SESSION_TOKEN
                code, res = _http(base + "/api/engine/caspar/config",
                                  {"engine_mode": "casparcg", "amcp_port": aport}, token=tok)
                self.assertEqual(code, 200)
                self.assertTrue(res["ok"], res)

                # 방송송출 탭 → [송출 시작] → casparcg_active 로 켜진다
                page.click('#tabs button[data-page="broadcast"]')
                page.wait_for_timeout(400)
                page.evaluate("() => document.getElementById('btnCgStart').click()")
                self.assertTrue(page.evaluate("() => new Promise((res) => { const t0=Date.now(); const iv=setInterval(()=>{ if(state.cgRunning){clearInterval(iv);res(true);} else if(Date.now()-t0>6000){clearInterval(iv);res(false);} },50); })"))
                self.assertIn("CasparCG", page.inner_text("#cgStatus"))

                # ---------- 자막 TAKE ----------
                r = page.evaluate("""async () => {
                  const wait=ms=>new Promise(r=>setTimeout(r,ms));
                  state.scenes=[];
                  const tpl=state.newsTpl||'news_3';
                  const news={id:newSceneId(),type:'news',tpl,fields:Object.assign({},NEWS_DEFAULTS,
                    {nTitle:'울산시, 신형 전기버스 100대 도입',nSub:'올해 안에 노선 절반 교체',nLabel:'뉴스'})};
                  const sc={id:newSceneId(),type:'scroll',tpl:'scroll_lower',
                    fields:Object.assign({}, scrollFieldsFromTemplate(SCROLL_TEMPLATES[0]),
                      {scLabel:'뉴스',ovTickerText:'울산시 신형 전기버스 도입 소식입니다',scRepeat:'2'})};
                  state.scenes.push(news); state.scenes.push(sc);
                  setCgCursor(0); setCgPreview(0); renderScenes(); drawCgPvw();
                  const ok=await cgTake();
                  await wait(60);
                  return {ok, pgm:state.cgPgmId===news.id, newsId:news.id, scrollId:sc.id, running:state.cgRunning};
                }""")
                self.assertTrue(r["ok"], r)
                self.assertTrue(r["pgm"], r)
                self.assertTrue(r["running"], r)
                self.assertTrue(_wait_until(lambda: any(c.startswith("CG 1-10 UPDATE 1 ") for c in amcp.commands), 6.0),
                                layer_cmds(amcp.commands, 10))
                c10 = layer_cmds(amcp.commands, 10)
                self.assertEqual(c10[0], 'CG 1-10 ADD 1 "livecg_subtitle" 1')
                self.assertIn("image=http://127.0.0.1:%d/api/engine/caspar/asset/subtitle.png" % port, c10[1])
                self.assertIn("type=news", c10[1])
                self.assertIn("scene=" + r["newsId"], c10[1])
                # 템플릿이 읽을 PNG 자산이 실제로 서빙된다
                with urllib.request.urlopen("http://127.0.0.1:%d/api/engine/caspar/asset/subtitle.png" % port,
                                            timeout=5) as resp:
                    png = resp.read()
                self.assertEqual(png[:8], b"\x89PNG\r\n\x1a\n")
                from PIL import Image
                import io
                self.assertEqual(Image.open(io.BytesIO(png)).size, (1920, 1080))

                # 스크린샷 (자막 ON AIR · 상태줄에 CasparCG 표시)
                shot_dir = Path(os.environ.get("LIVECG_SHOT_DIR") or (ROOT.parent / "downloads"))
                shot_dir.mkdir(parents=True, exist_ok=True)
                shot = shot_dir / "livecg_v181_casparcg_wired.png"
                page.wait_for_timeout(250)
                page.screenshot(path=str(shot))
                self.assertTrue(shot.exists())
                self.assertGreater(shot.stat().st_size, 10000)

                # ---------- 자막 비우기 (Esc/CLEAR 버튼) ----------
                page.evaluate("() => document.getElementById('btnCgClear').click()")
                self.assertTrue(_wait_until(lambda: "CG 1-10 STOP" in amcp.commands and "CLEAR 1-10" in amcp.commands, 6.0),
                                layer_cmds(amcp.commands, 10))

                # ---------- 스크롤 TAKE (대기) → 재생 → 정지 ----------
                r = page.evaluate("""async () => {
                  const sc=state.scenes[1];
                  setCgCursor(1); setCgPreview(1); renderScenes(); drawCgPvw();
                  const ok=await cgTake();
                  return {ok, phase:state.scrollSeq.phase, sceneId:state.scrollSeq.sceneId, scrollId:sc.id};
                }""")
                self.assertTrue(r["ok"], r)
                self.assertEqual(r["phase"], "lead")
                self.assertEqual(r["sceneId"], r["scrollId"])
                self.assertTrue(_wait_until(lambda: any("phase=lead" in c and c.startswith("CG 1-20 UPDATE") for c in amcp.commands), 6.0),
                                layer_cmds(amcp.commands, 20))
                c20 = layer_cmds(amcp.commands, 20)
                self.assertEqual(c20[0], 'CG 1-20 ADD 1 "livecg_scroll" 1')
                for tok in ("kind=scroll", "text=울산시%20신형%20전기버스%20도입%20소식입니다", "label=뉴스", "repeats=2"):
                    self.assertIn(tok, c20[1])

                page.click("#btnScrollPlay")
                self.assertTrue(_wait_until(lambda: any("phase=playing" in c for c in layer_cmds(amcp.commands, 20)), 6.0),
                                layer_cmds(amcp.commands, 20))
                # 스크롤 재생 중에도 레이어 10 은 켜지지 않는다
                self.assertEqual([c for c in layer_cmds(amcp.commands, 10) if " ADD " in c].__len__(), 1,
                                 layer_cmds(amcp.commands, 10))

                page.evaluate("() => document.getElementById('btnScrollStop').click()")
                self.assertTrue(_wait_until(lambda: layer_cmds(amcp.commands, 20)[-1] == "CG 1-20 STOP", 6.0),
                                layer_cmds(amcp.commands, 20))

                # ---------- 로고 ON ----------
                page.evaluate("() => openPage('logo')")
                page.wait_for_timeout(350)
                r = page.evaluate("""async () => {
                  const wait=ms=>new Promise(r=>setTimeout(r,ms));
                  state.logoItems=[]; state.logoPgmId=null; state.logoSelected=null; state.logoPresets=[];
                  state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.curId=null; state.logoPlay.manual=false;
                  state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.outputState='off';
                  state.logoOut.lastError=''; state.logoOut.busy=false; state.logoOut.toggling=false; state.logoOut.sending=false;
                  state.logoOut.onPending=false; state.logoOut.pendingPush=null;
                  setLogoCrossfadeSec(0.05);
                  document.getElementById('ovClockOn').checked=false;
                  document.getElementById('ovWeatherOn').checked=false;
                  const it=addLogoItem(makeLogoDataUrl(400,200,(x,w,h)=>{x.fillStyle='#ff2200';x.fillRect(0,0,w,h);}),'테스트로고',{x:100,y:100,w:400,h:200,duration:0});
                  await wait(80);
                  const ok=await logoBroadcastOn();
                  await wait(80);
                  return {ok, onAir:state.logoOut.onAir, running:state.logoOut.running, pgm:state.logoPgmId, id:it.id};
                }""")
                self.assertTrue(r["ok"], r)
                self.assertTrue(r["onAir"], r)
                self.assertTrue(r["running"], r)
                self.assertEqual(r["pgm"], r["id"])
                self.assertTrue(_wait_until(lambda: any(c.startswith("CG 1-30 UPDATE 1 ") for c in amcp.commands), 6.0),
                                layer_cmds(amcp.commands, 30))
                c30 = layer_cmds(amcp.commands, 30)
                self.assertEqual(c30[0], 'CG 1-30 ADD 1 "livecg_logo" 1')
                upd30 = [c for c in c30 if " UPDATE " in c][0]
                for tok in ("kind=logo", "image=http://127.0.0.1:%d/api/engine/caspar/asset/logo.png" % port,
                            "x=100", "y=100", "w=400", "h=200"):
                    self.assertIn(tok, upd30)
                self.assertIn("MIXER 1-30 OPACITY 1 50", c30)
                self.assertEqual(Image.open(td / "PhotoShop" / "casparcg" / "assets" / "logo.png").size, (400, 200))

                # ---------- 시계 · 날씨 ON ----------
                r = page.evaluate("""async () => {
                  const wait=ms=>new Promise(r=>setTimeout(r,ms));
                  toggleLayer('clock'); await wait(60);
                  toggleLayer('weather'); await wait(60);
                  return {clockOn:document.getElementById('ovClockOn').checked, weatherOn:document.getElementById('ovWeatherOn').checked};
                }""")
                self.assertTrue(r["clockOn"]); self.assertTrue(r["weatherOn"])
                self.assertTrue(_wait_until(lambda: any(c.startswith("CG 1-40 UPDATE 1 ") and "clock=1" in c and "weather=1" in c
                                                       for c in amcp.commands), 6.0), layer_cmds(amcp.commands, 40))
                c40 = layer_cmds(amcp.commands, 40)
                self.assertEqual(c40[0], 'CG 1-40 ADD 1 "livecg_clock_weather" 1')
                upd40 = c40[-1]
                for tok in ("kind=clock_weather", "clock=1", "weather=1", "clock_offset_ms=", "cx=", "cy=", "cw=", "ch=",
                            "w=", "w_cityname="):
                    self.assertIn(tok, upd40)

                # 시계·날씨 OFF → CG 1-40 STOP
                page.evaluate("() => { toggleLayer('clock'); toggleLayer('weather'); }")
                self.assertTrue(_wait_until(lambda: layer_cmds(amcp.commands, 40)[-1] == "CG 1-40 STOP", 6.0),
                                layer_cmds(amcp.commands, 40))

                # ---------- 로고 OFF ----------
                page.evaluate("async () => { await logoBroadcastOff(true); }")
                self.assertTrue(_wait_until(lambda: "CG 1-30 STOP" in amcp.commands, 6.0), layer_cmds(amcp.commands, 30))
                self.assertIn("MIXER 1-30 OPACITY 0 50", amcp.commands)

                # 마지막으로 /api/engine/caspar/status 요약 확인
                code, cs = _http(base + "/api/engine/caspar/status")
                self.assertEqual(code, 200)
                self.assertTrue(cs["output"]["enabled"])
                self.assertTrue(cs["output"]["connected"])
                self.assertEqual(cs["output"]["error_count"], 0)
                cmds_all = " ".join(amcp.commands)
                self.assertIn("VERSION", cmds_all)   # VERSION 만 온 것이 아니라
                for lyr in (10, 20, 30, 40):          # 네 레이어 모두 실제 송출 명령이 갔다
                    self.assertIn("CG 1-%d ADD 1 " % lyr, cmds_all)
                    self.assertIn("CG 1-%d UPDATE 1 " % lyr, cmds_all)
                    self.assertIn("CG 1-%d STOP" % lyr, cmds_all)
                self.assertEqual(errs, [], "page errors: %s" % errs)


class TestV183ClearE2E(unittest.TestCase):
    """v1.8.3: 비우기(Esc·[화면 비우기])는 서버 응답을 기다리지 않고 로컬 상태를 먼저 비운다."""

    def test_clear_applies_state_immediately_and_sync_carries_monotonic_seq(self):
        with _pw_live() as (page, errs, srv, port, td):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('broadcast');
              state.cgRunning=false;
              setCgCursor(0); setCgPreview(0); renderScenes(); drawCgPvw();
              const ok=await cgTake();
              const pgmBefore={pgm:state.cgPgm, id:state.cgPgmId};
              // /api/cg/clear 응답을 800ms 늦춘다 — 느린 서버·경합 상황 재현
              const realFetch=window.fetch.bind(window);
              window.__clearBodies=[]; window.__syncs=[];
              window.fetch=(u,o)=>{
                const url=String(u);
                if(url.indexOf('/api/cg/clear')===0){
                  window.__clearBodies.push({t:Date.now(), body:JSON.parse(o.body)});
                  return new Promise(res=>setTimeout(()=>res(realFetch(u,o)),800));
                }
                if(url.indexOf('/api/engine/sync')===0){
                  const b=JSON.parse(o.body);
                  window.__syncs.push({t:Date.now(), seq:b.seq, pgm:(b.cg&&b.cg.pgm_scene_id)||null});
                }
                return realFetch(u,o);
              };
              document.getElementById('btnCgClear').click();
              // 클릭 처리의 동기 구간 직후 = 서버 응답이 아직 오지 않은 시점
              const rightAfter={pgm:state.cgPgm, id:state.cgPgmId, scroll:state.scrollSeq&&state.scrollSeq.phase, t:Date.now()};
              await wait(1150);   // 늦은 응답이 도착한 뒤
              const after={pgm:state.cgPgm, id:state.cgPgmId};
              return {ok, pgmBefore, rightAfter, after, clears:window.__clearBodies, syncs:window.__syncs};
            }""")
            self.assertTrue(r["ok"], r)
            self.assertIsNotNone(r["pgmBefore"]["id"], r)
            # 응답을 기다리지 않고 클릭 직후에 이미 비워져 있다(300ms 기다릴 필요 없음)
            self.assertIsNone(r["rightAfter"]["id"], r)
            self.assertEqual(r["rightAfter"]["pgm"], -1, r)
            self.assertEqual(r["rightAfter"]["scroll"], "idle", r)
            self.assertLess(r["rightAfter"]["t"] - r["clears"][0]["t"], 50, r)
            # 늦은 응답이 와도 상태는 그대로 비어 있다
            self.assertIsNone(r["after"]["id"], r)
            self.assertEqual(r["after"]["pgm"], -1, r)
            body = r["clears"][0]["body"]
            self.assertIn("sync_seq", body)
            self.assertEqual(body["client"], r["clears"][0]["body"]["client"])
            # 비운 뒤의 sync 는 비우기 기준선보다 큰 순번이고 자막 PGM 이 비어 있다
            later = [s for s in r["syncs"] if s["t"] >= r["clears"][0]["t"]]
            self.assertTrue(later, r["syncs"])
            self.assertTrue(all(isinstance(s["seq"], int) and s["seq"] > 0 for s in r["syncs"]), r["syncs"])
            seqs = [s["seq"] for s in r["syncs"]]
            self.assertEqual(seqs, sorted(seqs), seqs)   # 보낸 순번은 항상 증가
            self.assertGreater(later[0]["seq"], body["sync_seq"], (later[0], body))
            self.assertIsNone(later[0]["pgm"], later[0])
            self.assertEqual(errs, [], "page errors: %s" % errs)

    def test_scroll_take_during_pending_clear_response_keeps_new_state(self):
        """비우기 응답을 기다리는 사이 이어서 한 스크롤 TAKE 를 낡은 비우기 결과가 덮어쓰지 않는다."""
        with _pw_live() as (page, errs, srv, port, td):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('broadcast');
              state.cgRunning=false;
              state.scenes=[];
              const news={id:newSceneId(),type:'news',tpl:state.newsTpl||'news_3',
                fields:Object.assign({},NEWS_DEFAULTS,{nTitle:'울산시 신형 전기버스',nLabel:'뉴스'})};
              const sc={id:newSceneId(),type:'scroll',tpl:'scroll_lower',
                fields:Object.assign({},scrollFieldsFromTemplate(SCROLL_TEMPLATES[0]),
                  {scLabel:'뉴스',ovTickerText:'울산시 신형 전기버스 도입 소식입니다',scRepeat:'2'})};
              state.scenes.push(news); state.scenes.push(sc);
              setCgCursor(0); setCgPreview(0); renderScenes(); drawCgPvw();
              const taken=await cgTake();
              const realFetch=window.fetch.bind(window);
              window.__clears=[];
              window.fetch=(u,o)=>{
                const url=String(u);
                if(url.indexOf('/api/cg/clear')===0){
                  window.__clears.push(JSON.parse(o.body));
                  return new Promise(res=>setTimeout(()=>res(realFetch(u,o)),700));
                }
                return realFetch(u,o);
              };
              document.getElementById('btnCgClear').click();
              // 응답이 오기 전에 곧바로 스크롤 TAKE
              setCgCursor(1); setCgPreview(1); renderScenes(); drawCgPvw();
              const scrollTaken=await cgTake();
              const during={pgmId:state.cgPgmId, scroll:state.scrollSeq.phase, t:Date.now()};
              await wait(1100);   // 낡은 비우기 응답이 도착한 뒤
              const after={pgmId:state.cgPgmId, pgm:state.cgPgm, scroll:state.scrollSeq.phase};
              return {taken, scrollTaken, newsId:news.id, scrollId:sc.id, during, after, clears:window.__clears};
            }""")
            self.assertTrue(r["taken"], r)
            self.assertTrue(r["scrollTaken"], r)
            self.assertEqual(r["during"]["pgmId"], r["scrollId"], r)
            self.assertEqual(r["during"]["scroll"], "lead", r)
            # 늦게 도착한 비우기 응답이 방금 올린 스크롤 TAKE 상태를 지우지 않는다
            self.assertEqual(r["after"]["pgmId"], r["scrollId"], r)
            self.assertEqual(r["after"]["scroll"], "lead", r)
            self.assertTrue(r["clears"], r)
            self.assertIn("sync_seq", r["clears"][0])
            self.assertEqual(errs, [], "page errors: %s" % errs)


if __name__ == "__main__":
    unittest.main()
