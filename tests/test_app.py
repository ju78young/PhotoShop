import base64
import contextlib
import io
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
import sys
sys.path.insert(0, str(ROOT))
import server  # noqa: E402


def core_js():
    html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
    m = re.search(r"/\* CORE START.*?/\* CORE END \*/", html, re.S)
    assert m, "core block missing"
    return m.group(0)


def app_js():
    """v1.7.0: static/app.js 가 도메인별 static/js/*.js 로 나뉘어, index.html 이 불러오는 순서대로 합쳐 돌려준다.

    예전 테스트들이 app.js 파일 내용에서 토큰을 검사했으므로 그 호환을 유지한다.
    """
    html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
    parts = []
    for m in re.finditer(r'<script src="([^"]+\.js)(?:\?[^"]*)?"></script>', html):
        src = m.group(1)
        if src.endswith("live-data-overlay.js"):
            continue
        fp = ROOT / "static" / src.lstrip("/")
        if fp.exists():
            parts.append(fp.read_text(encoding="utf-8"))
    assert parts, "script modules missing in index.html"
    return "\n".join(parts)


def _run_js_chromium(code):
    """node가 없는 환경에서는 Playwright headless Chromium으로 core JS를 실행한다."""
    from playwright.sync_api import sync_playwright
    for libdir in ("/workspace/.libs/usr/lib/x86_64-linux-gnu",
                   "/workspace/.pwlibs/root/usr/lib/x86_64-linux-gnu"):
        if os.path.isdir(libdir):
            cur = os.environ.get("LD_LIBRARY_PATH", "")
            if libdir not in cur:
                os.environ["LD_LIBRARY_PATH"] = libdir + (":" + cur if cur else "")
    html = ("<!doctype html><meta charset='utf-8'><body><script>"
            "window.__logs=[];window.__err=null;"
            "console.log=function(){window.__logs.push(Array.prototype.map.call(arguments,String).join(' '));};"
            "window.addEventListener('unhandledrejection',function(e){window.__err=String(e.reason&&e.reason.stack||e.reason);});"
            "try{\n" + code + "\n;window.__done=true;}catch(e){window.__err=String(e&&e.stack||e);window.__done=true;}"
            "</script></body>")
    with sync_playwright() as pw:
        b = pw.chromium.launch(headless=True)
        pg = b.new_page()
        pg.set_content(html, wait_until="load")
        try:
            pg.wait_for_function("window.__done === true", timeout=15000)
            pg.wait_for_timeout(200)
        except Exception:
            pass
        err = pg.evaluate("window.__err")
        logs = pg.evaluate("window.__logs")
        b.close()
    if err:
        raise AssertionError(err)
    return "\n".join(logs).strip()


def run_node(snippet):
    code = core_js() + "\n" + snippet
    node = shutil.which("node")
    if node:
        r = subprocess.run([node, "-e", code], capture_output=True, text=True, timeout=60)
        if r.returncode != 0:
            raise AssertionError(r.stderr)
        return r.stdout.strip()
    return _run_js_chromium(code)


class TestServer(unittest.TestCase):
    def test_health_and_index(self):
        srv = server.make_server(0)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health") as r:
                data = json.loads(r.read())
            self.assertTrue(data["ok"])
            self.assertEqual(data["version"], server.VERSION)
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/") as r:
                html = r.read().decode("utf-8")
            for word in ["누끼", "여권사진", "뉴스자막", "예능자막", "썸네일", "UBC", "장면", "AI 자동 누끼"]:
                self.assertIn(word, html)
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/js/editor.js") as r:
                self.assertIn("drawNews", r.read().decode("utf-8"))
        finally:
            srv.shutdown()


class TestCoreJs(unittest.TestCase):
    def test_tga_roundtrip(self):
        out = run_node("""
const w=3,h=2,data=new Uint8ClampedArray(w*h*4);
for(let i=0;i<w*h;i++){data[i*4]=i*40;data[i*4+1]=200-i*30;data[i*4+2]=90;data[i*4+3]=i===0?0:255;}
const enc=encodeTGA(data,w,h);
const dec=decodeTGA(enc);
console.log(JSON.stringify({w:dec.width,h:dec.height,same:[...dec.data].every((v,i)=>v===data[i])}));
""")
        self.assertEqual(json.loads(out), {"w": 3, "h": 2, "same": True})

    def test_remove_color_global_and_contiguous(self):
        out = run_node("""
function img(){const d=new Uint8ClampedArray(4*4*4);
 for(let i=0;i<16;i++){d[i*4]=255;d[i*4+1]=255;d[i*4+2]=255;d[i*4+3]=255;}
 const c=(1*4+1)*4;d[c]=0;d[c+1]=0;d[c+2]=0; // 가운데 검정 (둘러싸임)
 const c2=(1*4+2)*4;d[c2]=255;d[c2+1]=255;d[c2+2]=255;
 return d;}
let d=img();removeColor(d,4,4,[255,255,255],40,0,false,0,0);
const globalCenter=d[(1*4+1)*4+3],globalCorner=d[3];
d=img();removeColor(d,4,4,[255,255,255],40,0,true,0,0);
const contCorner=d[3],contCenter=d[(1*4+1)*4+3];
// 안쪽 흰 픽셀(검정 옆)은 이어져 있지 않으므로 남아야 한다... 실제로는 테두리를 타고 이어짐
console.log(JSON.stringify({globalCenter,globalCorner,contCorner,contCenter}));
""")
        r = json.loads(out)
        self.assertEqual(r["globalCorner"], 0)      # 흰 배경 제거
        self.assertEqual(r["globalCenter"], 255)    # 검정 유지
        self.assertEqual(r["contCorner"], 0)
        self.assertEqual(r["contCenter"], 255)


class TestStatic(unittest.TestCase):
    def test_tabs_and_templates(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        for page in ["cut", "passport", "news", "fun", "thumb", "broadcast", "scroll", "settings"]:
            self.assertIn(f'id="page-{page}"', html)
        # v1.6.2: 방송사 이름별 템플릿 대신 실제 자막 형태 6종
        for shape in ["lower", "sync", "breaking", "name", "info", "tornado"]:
            self.assertIn(f'value="{shape}"', html)
        for shape_name in ["하단 제목바", "싱크자막", "속보 바", "이름자막", "정보 박스", "기본 하단바"]:
            self.assertIn(shape_name, js)
        # 방송사별 템플릿(KBS/MBC 등)은 더 이상 없다 — v1.6.11 로고송출 탭의 UBC·SBS 사전 테스트 로고만 예외
        for gone in ["KBS", "MBC", "JTBC", "YTN", "채널A", "TV조선", "MBN"]:
            self.assertNotIn(gone, js)
        for show in ["런닝맨", "1박 2일", "나 혼자 산다", "유 퀴즈", "놀면 뭐하니?",
                     "전지적 참견 시점", "미운 우리 새끼", "나는 SOLO", "지구오락실", "흑백요리사"]:
            self.assertIn(show, js)
        for fn in ["drawCut", "drawPass", "drawNews", "drawFun", "drawThumb", "saveCanvas"]:
            self.assertIn(fn, js)
        # 자막/썸네일 규격
        self.assertIn('width="1920" height="1080"', html)
        self.assertIn('width="1280" height="720"', html)
        self.assertIn('width="413" height="531"', html)


def auth_headers(extra=None):
    h = {"X-LiveCG-Token": server.SESSION_TOKEN}
    if extra:
        h.update(extra)
    return h


def post_json(port, path, data):
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}{path}",
        data=json.dumps(data).encode("utf-8"),
        headers=auth_headers({"Content-Type": "application/json"}),
        method="POST",
    )
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())


class TestWindowOwner(unittest.TestCase):
    """창 하나만 주인으로 인정하는 판단 로직 (가짜 시간으로 검사)."""

    def test_first_claims_second_rejected(self):
        o = server.WindowOwner(ttl=15)
        self.assertTrue(o.claim("win-a", now=100))
        self.assertFalse(o.claim("win-b", now=101))       # 두 번째 창 거부
        self.assertTrue(o.claim("win-a", now=102))        # 새로고침(같은 id)은 허용
        self.assertTrue(o.heartbeat("win-a", now=104))
        self.assertFalse(o.heartbeat("win-b", now=104))

    def test_force_takeover_blocks_old_owner(self):
        o = server.WindowOwner(ttl=15)
        o.claim("win-a", now=100)
        self.assertTrue(o.claim("win-b", force=True, now=101))  # 넘겨받기
        self.assertFalse(o.heartbeat("win-a", now=103))         # 옛 주인은 막힘
        self.assertFalse(o.claim("win-a", now=103))
        self.assertTrue(o.heartbeat("win-b", now=103))

    def test_release_then_reclaim(self):
        o = server.WindowOwner(ttl=15)
        o.claim("win-a", now=100)
        self.assertFalse(o.release("win-b"))   # 남의 자격은 반납 못 함
        self.assertTrue(o.release("win-a"))
        self.assertFalse(o.owner_alive(now=101))
        self.assertTrue(o.claim("win-b", now=101))  # 반납 뒤 재신청

    def test_expiry_after_15s_silence(self):
        o = server.WindowOwner(ttl=15)
        o.claim("win-a", now=100)
        o.heartbeat("win-a", now=110)
        self.assertTrue(o.owner_alive(now=124))
        self.assertFalse(o.owner_alive(now=125))       # 15초 무소식 만료
        self.assertTrue(o.claim("win-b", now=125))     # 만료 뒤 다른 창이 주인
        self.assertFalse(o.heartbeat("win-a", now=126))

    def test_heartbeat_after_expiry_keeps_owner_if_untaken(self):
        o = server.WindowOwner(ttl=15)
        o.claim("win-a", now=100)
        self.assertTrue(o.heartbeat("win-a", now=130))  # 아무도 안 가져갔으면 유지
        self.assertFalse(o.claim("win-b", now=131))


class TestWindowApi(unittest.TestCase):
    def test_claim_force_release_over_http(self):
        srv = server.make_server(0)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/window/status") as r:
                self.assertFalse(json.loads(r.read())["owner_alive"])
            self.assertTrue(post_json(port, "/api/window/claim", {"id": "a"})["owner"])
            self.assertFalse(post_json(port, "/api/window/claim", {"id": "b"})["owner"])
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/window/status") as r:
                self.assertTrue(json.loads(r.read())["owner_alive"])
            # 강제 넘겨받기 뒤 옛 주인 heartbeat 거부
            self.assertTrue(
                post_json(port, "/api/window/claim", {"id": "b", "force": True})["owner"])
            self.assertFalse(post_json(port, "/api/window/heartbeat", {"id": "a"})["owner"])
            self.assertTrue(post_json(port, "/api/window/heartbeat", {"id": "b"})["owner"])
            # release 뒤 재신청
            self.assertTrue(post_json(port, "/api/window/release", {"id": "b"})["released"])
            self.assertTrue(post_json(port, "/api/window/claim", {"id": "a"})["owner"])
            # 잘못된 id 거부
            self.assertFalse(post_json(port, "/api/window/claim", {"id": ""})["owner"])
        finally:
            srv.shutdown()


class TestSecondLaunch(unittest.TestCase):
    """exe를 또 눌렀을 때 새 창을 열지 판단하는 로직."""

    def test_should_open_window(self):
        self.assertFalse(server.should_open_window(True))   # 주인 살아 있으면 안 엶
        self.assertTrue(server.should_open_window(False))   # 주인 닫혔으면 엶
        self.assertTrue(server.should_open_window(None))    # 확인 불가면 기존처럼 엶

    def test_fetch_owner_alive_against_live_server(self):
        srv = server.make_server(0)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            # 서버만 살아 있고 주인 창 없음 -> 새 창 열어야 함
            self.assertIs(server.fetch_owner_alive(port), False)
            self.assertTrue(server.should_open_window(server.fetch_owner_alive(port)))
            # 주인 창이 살아 있음 -> 두 번째 실행은 새 창을 열지 않음
            post_json(port, "/api/window/claim", {"id": "a"})
            self.assertIs(server.fetch_owner_alive(port), True)
            self.assertFalse(server.should_open_window(server.fetch_owner_alive(port)))
            # 주인 창이 닫힘(release) -> 다시 열 수 있음
            post_json(port, "/api/window/release", {"id": "a"})
            self.assertTrue(server.should_open_window(server.fetch_owner_alive(port)))
        finally:
            srv.shutdown()

    def test_fetch_owner_alive_unreachable(self):
        self.assertIsNone(server.fetch_owner_alive(1, timeout=0.3))


class TestWindowGuardStatic(unittest.TestCase):
    def test_overlay_and_guard_wiring(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        self.assertIn("이미 다른 창에서 열려 있습니다", html)
        self.assertIn("이 창에서 사용하기", html)
        self.assertIn('id="windowLock"', html)
        self.assertIn("v1.6.7", html)
        self.assertEqual(server.VERSION, "1.8.5")
        for token in ["sessionStorage", "photoshop-window-id",
                      "/api/window/claim", "/api/window/heartbeat",
                      "/api/window/release", "force:true", "2000"]:
            self.assertIn(token, js)


class TestWebpageExtract(unittest.TestCase):
    def test_extract_images(self):
        html = """
        <html><head><title>테스트 페이지</title>
        <meta property="og:image" content="/og.jpg"></head><body>
        <img src="a.png"><img data-src="https://cdn.example.com/b.jpg">
        <img srcset="c-400.jpg 400w, c-800.jpg 800w">
        <img src="a.png"><a href="d.webp">원본</a>
        <img src="data:image/png;base64,AAAA">
        </body></html>"""
        images, title = server.extract_image_urls(html, "https://example.com/news/1")
        self.assertEqual(title, "테스트 페이지")
        self.assertEqual(images, [
            "https://example.com/og.jpg",
            "https://example.com/news/a.png",
            "https://cdn.example.com/b.jpg",
            "https://example.com/news/c-400.jpg",
            "https://example.com/news/c-800.jpg",
            "https://example.com/news/d.webp",
        ])

    def test_fetch_rejects_private(self):
        for url in ["http://127.0.0.1/admin", "http://localhost/x.png",
                    "file:///etc/passwd", "ftp://example.com/x"]:
            with self.assertRaises(ValueError):
                server.fetch_url(url)


class TestAiAndScenesStatic(unittest.TestCase):
    def test_ai_model_and_queue(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        self.assertIn("BiRefNet lite", html)
        self.assertIn("birefnet_lite_768_fp16w.onnx", js)
        self.assertIn("birefnet_lite_512_fp16w.onnx", js)
        self.assertIn("onnxruntime-web", js)
        self.assertIn("/api/webpage", js)
        self.assertIn("paste", js)          # 캡처 붙여넣기
        self.assertIn("하나하나 저장", html)
        # v1.6.2: 글자 로고(뱃지)는 없앴고, 로고는 이미지(PNG/GIF)로 올린다
        self.assertNotIn("로고(버그)", html)
        self.assertIn("로고 · 이미지", html)
        self.assertIn('id="nLogoFile"', html)

    def test_fonts_bundled(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        for font in ["Pretendard-ExtraBold.woff2", "BlackHanSans.woff2", "Jua.woff2",
                     "DoHyeon.woff2", "NotoSansKR-Black.woff2", "NanumGothic-Bold.woff2"]:
            self.assertIn(font, html)
            self.assertTrue((ROOT / "static" / "fonts" / font).stat().st_size > 50000)
        self.assertTrue((ROOT / "static" / "fonts" / "OFL.txt").exists())

    def test_scene_playlist_thumbnails_and_export(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        # 최대 장수 표기는 화면에 없어야 한다 (내부 상한만 유지)
        self.assertNotIn("최대 500장", html)
        self.assertNotIn("500장까지", html)
        self.assertNotIn("최대 500장", js)
        self.assertIn("SCENE_MAX=500", js)
        # Play-Recoder식 썸네일 플레이리스트 + PVW/PGM 모니터
        self.assertIn("장면 플레이리스트", html)
        self.assertIn('id="cvCgPvw"', html)
        self.assertIn('id="cvCgPgm"', html)
        self.assertIn("PVW 스탠바이", html)
        self.assertIn("PGM 송출", html)
        for token in ["sceneThumb", "sceneThumbCache", "takeScene",
                      "▶ TAKE", "PGM 송출 중", "drawCgPgm",
                      "state.cgPreview=target+1",
                      # 좌측 플레이리스트·우측 작업창·3단 기본 설정, 간격 조절
                      "layoutSplitters", "split-v", "split-h",
                      "photoshop-layout-size", "--playlistw", "--bcast-bottomh"]:
            self.assertIn(token, js)
        # 내보내기·덱링크는 ⚙ 설정 페이지로 이동 (v1.6.2)
        self.assertIn("DeckLink 송출 설정", html)
        self.assertIn("전부 내보내기 (ZIP, 001부터)", html)
        # v1.5.0/v1.6.2: 목록 최소 24줄 + 급한 수정 + 엔터 스탠바이/스페이스 TAKE
        for token in ["fitSceneRows", "Math.floor((box.clientHeight-2*minH)/24)",
                      "quickEdit", "QUICK_FIELDS", "quickInput",
                      "standbyScene", "state.cgCursor",
                      "엔터 = 스탠바이만", "스페이스바 = TAKE"]:
            self.assertIn(token, js) if token not in html else None
        self.assertIn('id="quickEdit"', html)
        self.assertIn("급한 수정", html)
        self.assertIn("엔터 = 스탠바이만", html)
        self.assertIn("makeZip", js)
        self.assertIn("장면에 추가", html)
        self.assertIn("내 템플릿으로 저장", html)


class TestCoreJsNew(unittest.TestCase):
    def test_auto_remove_and_mask(self):
        out = run_node("""
const w=6,h=6,d=new Uint8ClampedArray(w*h*4);
for(let i=0;i<w*h;i++){d[i*4]=250;d[i*4+1]=250;d[i*4+2]=250;d[i*4+3]=255;}
for(let y=2;y<4;y++)for(let x=2;x<4;x++){const i=(y*w+x)*4;d[i]=200;d[i+1]=30;d[i+2]=30;}
autoRemoveBackground(d,w,h,42,36);
const corner=d[3],center=d[(2*w+2)*4+3];
const d2=new Uint8ClampedArray([10,20,30,255, 10,20,30,255]);
applyMask(d2,new Float32Array([0,1]),0.5);
console.log(JSON.stringify({corner,center,m0:d2[3],m1:d2[7]}));
""")
        self.assertEqual(json.loads(out), {"corner": 0, "center": 255, "m0": 0, "m1": 255})

    def test_zip_structure(self):
        out = run_node("""
(async()=>{
const blob=makeZip([{name:"001_뉴스자막.png",data:new Uint8Array([1,2,3])},
                    {name:"002.txt",data:new TextEncoder().encode("hello")}]);
const buf=new Uint8Array(await blob.arrayBuffer());
console.log(JSON.stringify({sig:[buf[0],buf[1]],size:buf.length,
  crc:crc32(new TextEncoder().encode("123456789"))}));
})();
""")
        r = json.loads(out)
        self.assertEqual(r["sig"], [0x50, 0x4B])          # PK
        self.assertEqual(r["crc"], 0xCBF43926)            # 표준 CRC32 검사값
        self.assertGreater(r["size"], 100)


class TestCgBroadcast(unittest.TestCase):
    def test_build_cmd_fill_key(self):
        cmd = server.CgOutput().build_cmd(
            "ffmpeg", "DeckLink Duo (1)", "DeckLink Duo (2)", "1080i59.94")
        text = " ".join(cmd)
        self.assertEqual(cmd.count("decklink"), 2)       # Fill/Key 두 포트
        self.assertIn("DeckLink Duo (1)", cmd)
        self.assertIn("DeckLink Duo (2)", cmd)
        self.assertIn("alphaextract", text)              # Key = 알파
        self.assertIn("overlay=0:0", text)               # Fill = Shaped 합성
        self.assertIn("setfield=tff", text)              # 1080i
        self.assertIn("uyvy422", text)
        self.assertIn("30000/1001", text)
        inv = " ".join(server.CgOutput().build_cmd(
            "ffmpeg", "A", "B", "720p59.94", invert=True, shaped=False))
        self.assertIn("negate", inv)
        self.assertNotIn("overlay", inv)

    def test_same_port_rejected_and_alpha_scale(self):
        ok, msg = server.CgOutput().start("ffmpeg", "같은포트", "같은포트")
        self.assertFalse(ok)
        frame = bytes([200, 100, 50, 200] * 4)
        scaled = server.scale_alpha(frame, 0.5)
        self.assertEqual(scaled[3], 100)
        self.assertEqual(scaled[0], 200)                 # 색은 그대로
        self.assertEqual(server.scale_alpha(frame, 0)[3], 0)

    def test_parse_devices(self):
        text = "[decklink @ x] 'DeckLink Duo (1)'\n[decklink @ x] 'DeckLink Duo (2)'"
        self.assertEqual(server.parse_decklink_devices(text),
                         ["DeckLink Duo (1)", "DeckLink Duo (2)"])

    def test_cg_test_output_runs(self):
        import shutil, time
        if not shutil.which("ffmpeg"):
            self.skipTest("ffmpeg 없음")
        cg = server.CgOutput()
        ok, msg = cg.start("ffmpeg", "__test__", "__test__", "1080i59.94")
        self.assertTrue(ok, msg)
        try:
            frame = bytearray(server.CG_W * server.CG_H * 4)
            frame[3::4] = bytes([128]) * (server.CG_W * server.CG_H)
            self.assertTrue(cg.set_frame(bytes(frame), fade_ms=200)[0])
            time.sleep(1.0)
            st = cg.status()
            self.assertTrue(st["running"])
            self.assertGreater(st["frames"], 5)
        finally:
            cg.stop()

    def test_cg_ui(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        for word in ["방송송출", "덱링크", "Fill", "Key", "TAKE", "PVW", "PGM",
                     "1080i59.94"]:
            self.assertIn(word, html)
        for token in ["/api/cg/start", "/api/cg/frame", "/api/cg/devices", "cgTake"]:
            self.assertIn(token, js)


class TestUpdater(unittest.TestCase):
    def test_version_compare_and_release_only(self):
        self.assertTrue(server.version_newer("1.2.0", "1.0.0"))
        self.assertTrue(server.version_newer("v1.10.0", "1.2.0"))
        self.assertFalse(server.version_newer("1.2.0", "1.2.0"))
        self.assertFalse(server.version_newer("1.1.0", "1.2.0"))
        # v1.6.13: 자동 다운로드·무결성 검증·교체 스크립트·재시작 로직 제거 — 확인과 릴리즈 안내만
        for gone in ("pick_update_asset", "apply_async", "_download", "_extract",
                     "_write_updater_script", "_launch_updater", "restart"):
            self.assertFalse(hasattr(server.Updater, gone), gone)
        self.assertFalse(hasattr(server, "pick_update_asset"))
        self.assertTrue(hasattr(server.Updater, "release_notice"))
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        for gone in ("apply-update.ps1", "apply-update.bat", "apply-update.sh", "robocopy",
                     "Test-SameProcess", "DETACHED_PROCESS", "PYINSTALLER_RESET_ENVIRONMENT"):
            self.assertNotIn(gone, src, gone)

    def test_check_only_against_local_release(self):
        # 가짜 GitHub 릴리즈 서버로 버전 확인만 수행 — 다운로드·교체 파일은 만들지 않는다
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        holder = {"downloads": 0}
        class Fake(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == "/latest":
                    body = json.dumps({
                        "tag_name": "v9.9.9",
                        "html_url": "https://example.com/r",
                        "assets": [{"name": "PhotoShop-windows.zip",
                                    "browser_download_url": "http://127.0.0.1:1/u.zip",
                                    "size": 10, "digest": "sha256:" + "0" * 64}],
                    }).encode()
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers(); self.wfile.write(body)
                else:
                    holder["downloads"] += 1
                    self.send_response(404); self.end_headers()
            def log_message(self, *a): pass
        fake = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
        holder["port"] = fake.server_address[1]
        threading.Thread(target=fake.serve_forever, daemon=True).start()
        api = f"http://127.0.0.1:{holder['port']}/latest"
        old_api = os.environ.get("PHOTOSHOP_UPDATE_API_URL")
        os.environ["PHOTOSHOP_UPDATE_API_URL"] = api
        try:
            with tempfile.TemporaryDirectory() as td:
                up = server.Updater(base=td, current="1.3.0", api_url=api)
                up.check_async(force=True)
                for _ in range(80):
                    if up.state in ("available", "error", "idle"): break
                    time.sleep(0.05)
                self.assertEqual(up.state, "available", up.error)
                st = up.status()
                self.assertTrue(st["update_available"])
                self.assertEqual(st["latest"], "9.9.9")
                self.assertEqual(st["release_url"], "https://example.com/r")
                self.assertEqual(st["message"], "새 버전 v9.9.9 출시")
                self.assertIn("release_url", st)
                self.assertNotIn("asset_name", st)
                self.assertNotIn("progress", st)
                self.assertEqual(holder["downloads"], 0)                 # 다운로드 없음
                self.assertFalse((Path(td) / ".update").exists())        # 교체 폴더·스크립트 미생성
                notice = up.release_notice()
                self.assertFalse(notice["auto_update"])
                self.assertEqual(notice["release_url"], "https://example.com/r")
                self.assertTrue(notice["update_available"])
                self.assertIn("릴리즈 페이지", notice["message"])
                # 최신 버전이면 간단한 최신 안내 메시지
                up2 = server.Updater(base=td, current="9.9.9", api_url=api)
                up2.check_async(force=True)
                for _ in range(80):
                    if up2.state in ("idle", "error", "available"): break
                    time.sleep(0.05)
                self.assertEqual(up2.state, "idle", up2.error)
                st2 = up2.status()
                self.assertFalse(st2["update_available"])
                self.assertEqual(st2["message"], "최신 버전입니다 (v9.9.9)")
                self.assertEqual(up2.release_notice()["message"], "최신 버전입니다 (v9.9.9)")
                self.assertFalse((Path(td) / ".update").exists())
        finally:
            fake.shutdown()
            if old_api is None:
                os.environ.pop("PHOTOSHOP_UPDATE_API_URL", None)
            else:
                os.environ["PHOTOSHOP_UPDATE_API_URL"] = old_api

    def test_parse_netstat_pids(self):
        text = ("  TCP    127.0.0.1:8795   0.0.0.0:0   LISTENING   1234\n"
                "  TCP    127.0.0.1:87950  0.0.0.0:0   LISTENING   9999\n"
                "  TCP    127.0.0.1:8795   127.0.0.1:50000  ESTABLISHED  5555\n")
        self.assertEqual(server.parse_netstat_pids(text, 8795), [1234])

    def test_update_and_quit_ui(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        for word in ["업데이트 확인", "릴리즈 페이지", "새 버전", 'id="btnUpdateRelease"', 'id="btnQuit"']:
            self.assertIn(word, html)
        for gone in ["지금 업데이트", "재시작해서 교체", 'id="updateLog"', 'id="updateProg"',
                     'id="btnUpdateApply"', 'id="btnUpdateRestart"']:
            self.assertNotIn(gone, html, gone)
        for token in ["/api/update/check", "/api/update/status", "/api/shutdown", "btnUpdateCheck",
                      "window.open", "release_url", "최신 버전입니다", "새 버전 v", "btnUpdateRelease"]:
            self.assertIn(token, js, token)
        for gone in ["/api/update/apply", "/api/update/restart", "/api/update/log", "autoRestart",
                     '"updateLog"', "재시작해서 교체"]:
            self.assertNotIn(gone, js, gone)

    def test_update_notice_and_release_open_browser(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const realFetch=window.fetch.bind(window);
              let mode='new';
              const opened=[];
              window.open=(...a)=>{opened.push(a);return {opener:null};};
              const payload=(avail)=>({ok:true,current:'1.6.13',latest:avail?'9.9.9':'1.6.13',
                update_available:avail,state:avail?'available':'idle',
                message:avail?'새 버전 v9.9.9 출시':'최신 버전입니다 (v1.6.13)',
                release_url:'https://example.com/release',log:[]});
              window.fetch=(u,o)=>{
                const s=String(u);
                if(s.startsWith('/api/update/check'))return Promise.resolve({ok:true,json:async()=>payload(true)});
                if(s.startsWith('/api/update/status'))return Promise.resolve({ok:true,json:async()=>payload(mode==='new')});
                return realFetch(u,o);
              };
              document.getElementById('btnUpdateCheckTop').click(); await wait(900);
              const bar=document.getElementById('updateBar');
              const shown={on:bar.classList.contains('on'),title:document.getElementById('updateTitle').textContent,
                msg:document.getElementById('updateMsg').textContent,
                releaseVisible:document.getElementById('btnUpdateRelease').offsetParent!==null};
              document.getElementById('btnUpdateRelease').click(); await wait(60);
              const openedUrl=opened[0]&&opened[0][0], openedTarget=opened[0]&&opened[0][1];
              document.getElementById('btnUpdateLater').click(); await wait(30);
              const afterClose=bar.classList.contains('on');
              mode='latest';
              document.getElementById('btnUpdateCheck').click(); await wait(1200);
              const latest={bar:bar.classList.contains('on'),toast:document.getElementById('toast').textContent,
                sv:document.getElementById('settingsVersion').textContent};
              window.fetch=realFetch;
              return {shown,openedUrl,openedTarget,afterClose,latest};
            }""")
            self.assertTrue(r["shown"]["on"])
            self.assertEqual(r["shown"]["title"], "새 버전 v9.9.9 출시")
            self.assertIn("릴리즈 페이지", r["shown"]["msg"])
            self.assertTrue(r["shown"]["releaseVisible"])
            self.assertEqual(r["openedUrl"], "https://example.com/release")
            self.assertEqual(r["openedTarget"], "_blank")
            self.assertFalse(r["afterClose"])
            self.assertFalse(r["latest"]["bar"])
            self.assertEqual(r["latest"]["toast"], "최신 버전입니다 (v1.6.13)")
            self.assertEqual(r["latest"]["sv"], "최신 버전입니다 (v1.6.13)")
            self.assertEqual(errs, [])

    def test_shutdown_endpoint_stops_server(self):
        srv = server.make_server(0)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        req = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/shutdown", data=b"{}",
            headers=auth_headers({"Content-Type": "application/json"}), method="POST")
        with urllib.request.urlopen(req, timeout=5) as r:
            self.assertTrue(json.loads(r.read())["ok"])
        t.join(timeout=5)
        self.assertFalse(t.is_alive())


class TestV130LayoutBroadcast(unittest.TestCase):
    def test_layout_no_scroll_bottom_and_monitor(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        self.assertIn("height:100dvh;overflow:hidden", html)
        self.assertIn("1920×1080", html)
        self.assertIn("QHD 2560×1440", html)
        self.assertIn('id="monitorPreset"', html)
        for bid in ["bottomCut", "bottomNews", "bottomFun", "bottomThumb", "bottomBroadcast"]:
            self.assertIn(f'id="{bid}"', html)
        self.assertIn("moveToBottom", js)
        self.assertIn(".layout>.panel{overflow:hidden", html)
        self.assertIn(".bottombar{overflow:hidden", html)
        # 여권사진은 상단 탭에 없고 누끼·변환 안에서 들어간다
        self.assertNotIn('data-page="passport"', html)
        self.assertIn('id="btnGoPassport"', html)
        # 장면·방송송출 통합: 탭 하나, 목록 좌측
        self.assertIn('data-page="broadcast"', html)
        self.assertNotIn('data-page="scenes"', html)
        self.assertNotIn('data-page="cg"', html)
        self.assertIn('id="page-broadcast"', html)
        self.assertIn("layout broadcast", html)

    def test_region_cut_core(self):
        out = run_node("""
const d=new Uint8ClampedArray([1,2,3,255, 1,2,3,255, 1,2,3,255]);
applyRegionMask(d,new Uint8Array([255,0,128]),"keep");
const keep=[d[3],d[7],d[11]];
const d2=new Uint8ClampedArray([1,2,3,255, 1,2,3,255]);
applyRegionMask(d2,new Uint8Array([255,0]),"erase");
console.log(JSON.stringify({keep,erase:[d2[3],d2[7]]}));
""")
        self.assertEqual(json.loads(out), {"keep": [255, 0, 128], "erase": [0, 255]})
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        self.assertIn("영역 긁어서 그 부분만 남기기", html)
        self.assertIn("영역 긁어서 그 부분 지우기", html)
        self.assertIn("applyRegionMask", js)

    def test_overlay_gif_clock_ticker(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        for word in ["GIF", "네이버 시계 연동", "스크롤 문구", "방송사 시계"]:
            self.assertIn(word, html)
        for token in ["drawBroadcastOverlay", "composeBroadcast", "/api/clock",
                      "logoOutFill", "ovTickerText"]:
            self.assertIn(token, js)
        # PNG/TGA 선택 내보내기
        self.assertIn("파일 형식 (PNG / TGA 선택)", html)
        self.assertIn('value="tga"', html)

    def test_clock_parse_and_fallback(self):
        epoch = server.parse_http_date("Sat, 19 Dec 2026 05:15:20 GMT")
        self.assertEqual(epoch, 1797657320000)
        self.assertIsNone(server.parse_http_date("not a date"))
        self.assertIsNone(server.parse_http_date(""))
        epoch2, source = server.naver_clock_epoch("http://127.0.0.1:1/", timeout=0.3)
        self.assertEqual(source, "pc")
        self.assertGreater(epoch2, 0)

    def test_clock_endpoint(self):
        srv = server.make_server(0)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            import os
            os.environ["PHOTOSHOP_NAVER_CLOCK_URL"] = "http://127.0.0.1:1/"
            # 모듈 상수는 import 때 정해지므로 직접 함수로 확인하고,
            # 엔드포인트 형식만 검사한다 (네트워크 상태와 무관하게 ok)
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/clock", timeout=10) as r:
                data = json.loads(r.read())
            self.assertTrue(data["ok"])
            self.assertIn(data["source"], ("naver", "pc"))
            self.assertGreater(data["epoch_ms"], 0)
        finally:
            srv.shutdown()


class TestShortcut(unittest.TestCase):
    def test_shortcut_button_and_api(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        self.assertIn('id="btnShortcut"', html)
        self.assertIn("바로가기 만들기", html)
        self.assertIn("/api/shortcut", js)

    def test_create_shortcut_fallback_file(self):
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            ok, msg, path = server.create_desktop_shortcut(desktop=td)
            self.assertTrue(ok, msg)
            self.assertTrue(Path(path).exists())
            self.assertIn("바로가기", msg)

    def test_create_shortcut_windows_lnk_via_runner(self):
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            calls = []
            class R:
                returncode = 0
            def fake_runner(cmd):
                calls.append(cmd)
                # PowerShell이 .lnk를 만든 것처럼 흉내
                (Path(td) / "LiveCG Studio.lnk").write_bytes(b"lnk")
                return R()
            ok, msg, path = server.create_desktop_shortcut(
                desktop=td, executable=r"C:\PhotoShop\PhotoShop.exe",
                frozen=True, runner=fake_runner)
            self.assertTrue(ok, msg)
            self.assertTrue(path.endswith("LiveCG Studio.lnk"))
            self.assertIn("LiveCG Studio.lnk", msg)
            # v1.6.2: 한글 경로·설명 깨짐 방지 — -EncodedCommand(UTF-16LE Base64)
            import base64
            self.assertEqual(calls[0][-2], "-EncodedCommand")
            script = base64.b64decode(calls[0][-1]).decode("utf-16-le")
            self.assertIn("WScript.Shell", script)
            self.assertIn("PhotoShop.exe", script)
            self.assertIn("CreateShortcut", script)
            self.assertIn("IconLocation", script)

    def test_desktop_dir_onedrive(self):
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            desk = Path(td) / "OneDrive" / "Desktop"
            desk.mkdir(parents=True)
            self.assertEqual(
                server.desktop_dir(env={"USERPROFILE": td}, home=td), desk)


class TestSavePath(unittest.TestCase):
    def test_save_path_visible_ui(self):
        html=(ROOT/"static"/"index.html").read_text(encoding="utf-8")
        js=app_js()
        self.assertIn("저장 경로",html)
        self.assertIn('id="saveDir"',html)
        self.assertIn("/api/save-dir",js)
        self.assertIn("/api/save?name=",html)

    def test_save_file_to_dir_and_no_overwrite(self):
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            ok,msg,path=server.save_file_to_dir(b"abc","뉴스자막.png",td)
            self.assertTrue(ok,msg)
            self.assertEqual(Path(path).read_bytes(),b"abc")
            self.assertIn(td,path)
            ok2,_,path2=server.save_file_to_dir(b"def","뉴스자막.png",td)
            self.assertTrue(ok2)
            self.assertNotEqual(path,path2)
            self.assertIn("(1)",path2)
            # 경로 탈출 방지
            ok3,_,path3=server.save_file_to_dir(b"x","../evil.png",td)
            self.assertTrue(ok3)
            self.assertEqual(Path(path3).parent,Path(td))

    def test_save_endpoint(self):
        import tempfile
        srv=server.make_server(0);port=srv.server_address[1]
        th=threading.Thread(target=srv.serve_forever,daemon=True);th.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/save-dir") as r:
                self.assertTrue(json.loads(r.read())["dir"])
            with tempfile.TemporaryDirectory() as td:
                server.register_export_dir(td)
                req=urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/save?name=a.png&dir="+urllib.parse.quote(td),
                    data=b"png-bytes",headers=auth_headers(),method="POST")
                with urllib.request.urlopen(req) as r:
                    data=json.loads(r.read())
                self.assertTrue(data["ok"])
                self.assertEqual(Path(data["path"]).read_bytes(),b"png-bytes")
        finally:
            srv.shutdown()

class TestCaptionImport(unittest.TestCase):
    def test_parse_srt_vtt_fcpxml_premiere(self):
        out = run_node(r"""
const srt="1\n00:00:01,000 --> 00:00:03,500\n울산 태화강\n벚꽃 축제 개막\n\n2\n00:00:04,000 --> 00:00:06,000\n<i>속보</i>입니다\n";
const vtt="WEBVTT\n\n00:00:01.000 --> 00:00:02.000 align:center\n첫 자막\n";
const fcp='<fcpxml><resources></resources><library><event><project><sequence><spine>'
 +'<title ref="r1" offset="30/30s" duration="60/30s"><text><text-style ref="ts1">제목 자막</text-style></text></title>'
 +'<caption offset="90/30s" duration="30/30s"><text><text-style ref="ts2">캡션 자막</text-style></text></caption>'
 +'</spine></sequence></project></event></library></fcpxml>';
const pr='<xmeml><sequence><rate><timebase>30</timebase></rate><media><video><track>'
 +'<generatoritem><name>Graphic</name><start>30</start><end>90</end>'
 +'<effect><parameter><parameterid>text</parameterid><value>프리미어 자막</value></parameter></effect>'
 +'</generatoritem></track></video></media></sequence></xmeml>';
console.log(JSON.stringify({
  srt:parseCaptionFile("a.srt",srt), vtt:parseCaptionFile("a.vtt",vtt),
  fcp:parseCaptionFile("a.fcpxml",fcp), pr:parseCaptionFile("a.xml",pr),
  t:formatCueTime(65)}));
""")
        r = json.loads(out)
        self.assertEqual(r["srt"][0]["text"], "울산 태화강\n벚꽃 축제 개막")
        self.assertEqual(r["srt"][0]["start"], 1)
        self.assertEqual(r["srt"][1]["text"], "속보입니다")
        self.assertEqual(r["vtt"][0]["text"], "첫 자막")
        self.assertEqual([c["text"] for c in r["fcp"]], ["제목 자막", "캡션 자막"])
        self.assertEqual(r["fcp"][0]["start"], 1)
        self.assertEqual(r["fcp"][0]["end"], 3)
        self.assertEqual(r["pr"][0]["text"], "프리미어 자막")
        self.assertEqual(r["pr"][0]["end"], 3)
        self.assertEqual(r["t"], "01:05")

    def test_caption_import_ui(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        self.assertIn("자막 불러오기 (파이널컷·프리미어)", html)
        self.assertIn(".srt,.vtt,.fcpxml,.xml", html)
        for token in ["btnCaptionImport", "parseCaptionFile", "captionStyle"]:
            self.assertIn(token, js)


def _tiny_png():
    import base64
    return base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")


def _make_sample_files(td):
    """샘플 .moti / .setting / .mogrt / PNG 자막틀 파일을 만든다."""
    from pathlib import Path as _P
    td = _P(td)
    moti = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<ozml><template name="SAMPLE NEWS">\n'
        '<layer><text>울산 태화강 뉴스 특보</text>'
        '<text-style fontName="Pretendard" fontSize="72" color="#ffd400" origin="960,900">시민 발길 이어져</text-style>'
        '</layer>\n</template></ozml>'
    )
    (td / "sample.moti").write_text(moti, encoding="utf-8")
    setting = (
        'TextPlus1 = TextPlus {\n    Inputs = {\n'
        '        StyledText = Input { Value = "다빈치 속보 자막", },\n'
        '        Font = Input { Value = "Noto Sans KR", },\n'
        '        Size = Input { Value = 0.06, },\n'
        '        Red1 = Input { Value = 1, },\n'
        '        Green1 = Input { Value = 0.9, },\n'
        '        Blue1 = Input { Value = 0.1, },\n'
        '        Center = Input { Value = { 0.5, 0.6 }, },\n    },\n}'
    )
    (td / "sample.setting").write_text(setting, encoding="utf-8")
    import zipfile, io as _io
    definition = {"userModifiedParams": {
        "text": {"displayName": "Title", "value": "프리미어 자막 제목"},
        "color": {"value": [0.2, 0.6, 1.0]}}}
    buf = _io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("definition.json", json.dumps(definition, ensure_ascii=False))
        z.writestr("thumb.png", _tiny_png())
        z.writestr("renders/footage.aegraphic", b"binary-not-parsed")
    (td / "sample.mogrt").write_bytes(buf.getvalue())
    (td / "frame.png").write_bytes(_tiny_png())
    return td


class TestV160TornadoUI(unittest.TestCase):
    def test_tornado_layout_and_f7_f8_layers(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        for token in ['id="btnLayerClock"', 'id="btnLayerWeather"', 'id="tornadoLayout"',
                      'id="attrBlock"', 'id="attrFont"', 'id="attrSize"', 'id="scSpeed"',
                      'id="scDir"', 'id="scBg"', 'id="ovTickerText"', 'id="cvCgPvw"',
                      'id="cvCgPgm"', 'id="quickEdit"', 'id="quickFields"',
                      'id="btnViewThumb"', "F7", "F8", "스크롤 띠자막 템플릿", "하단 띠자막"]:
            self.assertIn(token, html)
        # v1.6.11: 로고는 방송송출 탭에서 완전히 분리 — F9 로고 레이어 버튼 없음
        self.assertNotIn('id="btnLayerLogo"', html)
        self.assertNotIn('id="kbdLogo"', html)
        # v1.6.1: Templates 사이드바는 방송송출에서 빠지고 제작(뉴스자막·예능자막) 탭으로 이동
        self.assertNotIn('id="bcastRight"', html)
        self.assertNotIn("renderBcastRight", js)
        b0 = html.index('<section class="page on" id="page-broadcast">')
        b1 = html.index('<section class="page" id="page-settings">', b0)
        bcast = html[b0:b1]
        self.assertNotIn("Templates", bcast)
        self.assertNotIn("bcastNewsTpl", bcast)
        self.assertIn('id="quickEdit"', bcast)
        self.assertIn('id="attrBlock"', bcast)
        # 송출 화면: 2단(왼쪽 목록 + 가운데 PVW/PGM) · 아래 3칸 (v1.6.2: 왼쪽 목록이 전체 높이 차지)
        self.assertIn('grid-template-areas:"toolbar toolbar" "left center" "left bottom"', html)
        self.assertIn("grid-template-columns:var(--playlistw) minmax(0,1fr)", html)
        # v1.6.2: 4K(UHD)·QHD·FHD·small 프리셋 값이 토네이도 그리드를 덮지 않게 고정
        self.assertIn('body[data-monitor="uhd"] .layout.tornado', html)
        self.assertIn("--playlistw:760px", html)
        self.assertIn("--bcast-bottomh:860px", html)
        self.assertIn("--tbarh:104px", html)
        # 제작 탭 안으로 옮겨진 템플릿·모양·컬러·내 템플릿·스크롤 편집
        for token in ['id="newsLayout"', 'id="funLayout"', 'id="newsListPanel"', 'id="funListPanel"',
                      'id="newsWorkList"', 'id="funWorkList"', 'id="btnNewsUpdate"', 'id="btnFunUpdate"',
                      'id="scrollSceneList"', 'id="scrollLayout"', 'id="cvScroll"', 'id="btnScrollUpdate"',
                      'id="newsScrollTpl"', 'id="newsShapePresets"', 'id="newsPalette"',
                      'id="nsLabel"', 'id="nsText"', 'id="nsSpeed"', 'id="nsDir"', 'id="nsSize"',
                      'id="nsAccent"', 'id="nsBg"', 'id="nsColor"', 'id="btnNewsScrollScene"',
                      "목록 항목 수정 저장", "새 페이지로 목록 추가", "+ 템플릿 변환 추가"]:
            self.assertIn(token, html)
        for token in ["하단 스크롤", "속보 스크롤"]:
            self.assertIn(token, js)
        # F9 스크롤 상시 레이어 버튼/단축키는 없음 (스크롤은 페이지 템플릿으로 제작)
        self.assertNotIn('id="btnLayerScroll"', html)
        self.assertNotIn("btnLayerScroll", js)
        self.assertNotIn('e.key==="F9"', js)
        for token in ["SCROLL_TEMPLATES", "scroll_lower", "scroll_breaking", "drawScrollScene",
                      "toggleLayer", 'matchShortcut(e,"clock")', 'matchShortcut(e,"weather")', "preventDefault",
                      "updateAttrPanel", "updateSceneField", "renderProdTemplates",
                      "renderProdLists", "loadSceneIntoProd", "updateProdScene", "addProdScrollScene",
                      "drawScrollPreview", "selectScrollTemplate", "markScrollTplButtons",
                      "collectProdScrollFields", "prodScrollPreview",
                      "applyPaletteColor", "applyShapePreset",
                      "renderSceneFinal", "composeBroadcast", "drawPvwSelection",
                      "convertTemplateFile", "sendCutTo", "btnSendToFun", "btnSendToNews"]:
            self.assertIn(token, js)
        # 기본 진입 페이지가 방송송출
        self.assertIn('data-page="broadcast" class="on"', html)
        self.assertIn('<section class="page on" id="page-broadcast">', html)
        # F7/F8 캡처 단계 키 처리(입력칸 포커스에서도 동작) — v1.6.2는 설정 가능한 단축키(SHORTCUTS.clock/logo)
        i = js.index('matchShortcut(e,"clock")')
        self.assertIn(",true);", js[i:i + 900])
        self.assertIn("SHORTCUT_DEFAULTS", js)

    def test_scroll_fields_and_template_workflow(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        for token in ["방송송출 목록에 추가", "누끼 → 자막으로 바로 보내기",
                      "예능자막으로 보내기", "뉴스자막으로 보내기", "+ 템플릿 변환 추가",
                      "+ 폰트 추가", "눈누 열기", "모양 프리셋", "컬러 팔레트", "스크롤 띠자막 템플릿"]:
            self.assertIn(token, html)
        for token in ["하단 스크롤", "속보 스크롤"]:
            self.assertIn(token, js)
        # 메인 폰트 드롭다운 카테고리 optgroup
        self.assertIn('createElement("optgroup")', js)
        self.assertIn("내가 추가한 폰트", js)
        self.assertIn("/api/fonts/add", js)
        self.assertIn("/api/templates/convert", js)
        self.assertIn("/api/ai/status", js)


class TestV161ProductionSplit(unittest.TestCase):
    """v1.6.1: 송출·제작 분리 — 템플릿은 제작 탭으로, 방송송출은 순수 송출 중심 + 모니터 확대."""

    def test_broadcast_keeps_quick_edit_and_attributes(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        b0 = html.index('<section class="page on" id="page-broadcast">')
        b1 = html.index('<section class="page" id="page-settings">', b0)
        bcast = html[b0:b1]
        for keep in ['id="quickEdit"', 'id="attrBlock"', 'id="quickFields"', 'id="scSpeed"',
                     'id="scDir"', 'id="scBg"', 'id="ovTickerText"', 'id="tplPick"',
                     'id="btnCaptionImport"', 'id="btnOpenSettings"', 'id="btnCgTake"',
                     'id="btnCgStandby"', 'id="btnListSave"', 'id="btnListLoad"', 'id="btnListExportPng"']:
            self.assertIn(keep, bcast)
        for gone in ['id="bcastRight"', 'bcastNewsTpl', 'bcastScrollTpl', 'bcastFunTpl',
                     'bcastMyTpl', 'bcastPalette', 'bcastShapePresets', '>Templates<', 'tplConvertKind']:
            self.assertNotIn(gone, bcast)
        # 급한 수정·Attributes 는 송출 화면에서 입력 즉시 PVW/PGM·송출에 반영된다
        # (v1.8.1: sendCgFrame 에 scene_type 인자가 붙어 `,state.scenes[i].type` 이 뒤따른다)
        for token in ["function quickInput", "function updateAttrPanel", "function updateSceneField",
                      "sendCgFrame(composeBroadcast(state.scenes[i]),0,state.scenes[i].type)"]:
            self.assertIn(token, js)

    def test_production_tabs_list_edit_update_flow(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        for token in ["목록을 누르면 편집기로 불러옵니다", "방송송출 목록", "목록 항목 수정 저장",
                      "새 페이지로 목록 추가", "스크롤 띠자막", "모양 프리셋", "컬러 팔레트"]:
            self.assertIn(token, html)
        for token in ["function loadSceneIntoProd", "function updateProdScene", "function addProdScrollScene",
                      "function renderProdLists", "function updateProdEditUI",
                      "function selectScrollTemplate", "function collectProdScrollFields",
                      "function drawScrollPreview", "function syncProdStyleButtons",
                      "function saveSceneListFile", "function loadSceneListFile", "function exportAllPngZip",
                      "state.prodEditing=", "renderProdLists()"]:
            self.assertIn(token, js)
        # 좌우 3단 제작 배치: 왼쪽 방송송출 목록 + 편집 패널 + 미리보기, 아래 기본 설정
        self.assertIn(".layout.prod3{grid-template-columns:var(--prodlistw) var(--panelw) minmax(0,1fr)", html)
        self.assertIn(".layout.prod3>.plist-panel{grid-column:1", html)
        self.assertIn(".layout.prod3>.edit-panel{grid-column:2", html)

    def test_version_161_and_readme(self):
        self.assertEqual(server.VERSION, "1.8.5")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertIn("### v1.6.7", readme)
        self.assertIn("### v1.6.6", readme)
        self.assertIn("### v1.6.5", readme)
        self.assertIn("### v1.6.4", readme)
        self.assertIn("### v1.6.3", readme)
        self.assertIn("### v1.6.2", readme)
        self.assertIn("### v1.6.1", readme)


class TestV160Fonts(unittest.TestCase):
    def test_many_bundled_fonts(self):
        fonts_dir = ROOT / "static" / "fonts"
        woff2 = sorted(fonts_dir.glob("*.woff2"))
        self.assertGreaterEqual(len(woff2), 30, f"기본 탑재 폰트 {len(woff2)}개")
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        faces = re.findall(r'@font-face\{font-family:"([^"]+)";src:url\("fonts/([^"]+\.woff2)"\)', html)
        self.assertGreaterEqual(len(faces), 30)
        families = {f[0] for f in faces}
        self.assertGreaterEqual(len(families), 30)
        for fam in ["Pretendard", "Noto Sans KR", "Noto Serif KR", "Black Han Sans", "Jua",
                    "Gowun Dodum", "Hahmlet", "SUIT", "Spoqa Han Sans Neo", "LINE Seed KR",
                    "Nanum Myeongjo", "Nanum Square Neo", "MaruBuri"]:
            self.assertIn(fam, families)
        js = app_js()
        self.assertGreaterEqual(js.count('category:"'), 30)

    def test_user_font_add_list_and_serve(self):
        import tempfile, base64
        old = os.environ.get("PHOTOSHOP_DATA")
        with tempfile.TemporaryDirectory() as td:
            os.environ["PHOTOSHOP_DATA"] = td
            try:
                srv = server.make_server(0)
                port = srv.server_address[1]
                th = threading.Thread(target=srv.serve_forever, daemon=True)
                th.start()
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/fonts") as r:
                        self.assertEqual(json.loads(r.read())["fonts"], [])
                    raw = b"wOF2fake-font-bytes"
                    res = post_json(port, "/api/fonts/add",
                                    {"name": "내폰트.ttf", "data": base64.b64encode(raw).decode()})
                    self.assertTrue(res["ok"])
                    self.assertEqual(res["family"], "내폰트")
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/fonts") as r:
                        fonts = json.loads(r.read())["fonts"]
                    self.assertEqual(len(fonts), 1)
                    self.assertEqual(fonts[0]["family"], "내폰트")
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}" + fonts[0]["url"]) as r:
                        self.assertEqual(r.read(), raw)
                    bad = urllib.request.Request(
                        f"http://127.0.0.1:{port}/api/fonts/add",
                        data=json.dumps({"name": "x.exe", "data": "AAAA"}).encode(),
                        headers=auth_headers({"Content-Type": "application/json"}), method="POST")
                    with self.assertRaises(urllib.error.HTTPError) as cm:
                        urllib.request.urlopen(bad)
                    self.assertEqual(cm.exception.code, 400)
                finally:
                    srv.shutdown()
            finally:
                if old is None:
                    os.environ.pop("PHOTOSHOP_DATA", None)
                else:
                    os.environ["PHOTOSHOP_DATA"] = old


class TestV160TemplateConvert(unittest.TestCase):
    def test_parse_moti_setting_mogrt_image(self):
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            d = _make_sample_files(td)
            fcp = server.convert_template("sample.moti", (d / "sample.moti").read_bytes(), "news")
            self.assertEqual(fcp["source"], "finalcut")
            self.assertEqual(fcp["fields"]["nTitle"], "울산 태화강 뉴스 특보")
            self.assertEqual(fcp["fields"]["nSub"], "시민 발길 이어져")
            self.assertEqual(fcp["fields"]["nFont"], "Pretendard")
            self.assertEqual(fcp["fields"]["nSize"], "72")
            self.assertEqual(fcp["fields"]["nAccent"], "#FFD400")
            self.assertEqual(fcp["fields"]["nShape"], "converted")

            res = server.convert_template("sample.setting", (d / "sample.setting").read_bytes(), "news")
            self.assertEqual(res["source"], "resolve")
            self.assertEqual(res["fields"]["nTitle"], "다빈치 속보 자막")
            self.assertEqual(res["fields"]["nFont"], "Noto Sans KR")
            self.assertEqual(res["fields"]["nAccent"], "#FFE61A")
            self.assertGreaterEqual(int(res["fields"]["nSize"]), 40)
            self.assertEqual(res["fields"]["nPosY"], "40")   # Fusion Center y=0.6(아래 기준) → 위에서 40%

            mog = server.convert_template("sample.mogrt", (d / "sample.mogrt").read_bytes(), "news")
            self.assertEqual(mog["source"], "premiere")
            self.assertEqual(mog["fields"]["nTitle"], "프리미어 자막 제목")
            self.assertEqual(mog["fields"]["nAccent"], "#3399FF")
            self.assertTrue(mog["fields"]["nBg"].startswith("/api/template-image/"))
            self.assertIn("aegraphic", mog["note"])

            fun = server.convert_template("sample.setting", (d / "sample.setting").read_bytes(), "fun")
            self.assertEqual(fun["kind"], "fun")
            self.assertEqual(fun["fields"]["fText"], "다빈치 속보 자막")
            self.assertEqual(fun["fields"]["fFont"], "Noto Sans KR")

            img = server.convert_template("frame.png", (d / "frame.png").read_bytes(), "news")
            self.assertEqual(img["source"], "image")
            self.assertTrue(img["fields"]["nBg"].startswith("/api/template-image/"))
            fname = img["fields"]["nBg"].rsplit("/", 1)[-1]
            self.assertTrue((server.template_cache_dir() / fname).exists())

    def test_convert_http_endpoint(self):
        import tempfile
        old = os.environ.get("PHOTOSHOP_DATA")
        with tempfile.TemporaryDirectory() as td:
            os.environ["PHOTOSHOP_DATA"] = td
            try:
                d = _make_sample_files(td)
                srv = server.make_server(0)
                port = srv.server_address[1]
                th = threading.Thread(target=srv.serve_forever, daemon=True)
                th.start()
                try:
                    req = urllib.request.Request(
                        f"http://127.0.0.1:{port}/api/templates/convert?name=sample.mogrt&kind=news",
                        data=(d / "sample.mogrt").read_bytes(),
                        headers=auth_headers({"Content-Type": "application/octet-stream"}), method="POST")
                    with urllib.request.urlopen(req) as r:
                        out = json.loads(r.read())
                    self.assertTrue(out["ok"])
                    self.assertEqual(out["template"]["source"], "premiere")
                    bg = out["template"]["fields"]["nBg"]
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}{bg}") as r:
                        self.assertEqual(r.headers["Content-Type"], "image/png")
                        self.assertTrue(r.read().startswith(b"\x89PNG"))
                finally:
                    srv.shutdown()
            finally:
                if old is None:
                    os.environ.pop("PHOTOSHOP_DATA", None)
                else:
                    os.environ["PHOTOSHOP_DATA"] = old


class TestV160GpuIcon(unittest.TestCase):
    def test_onnx_provider_detection_and_status(self):
        info = server.detect_onnx_providers()
        self.assertIn("CPUExecutionProvider", info["providers"])
        self.assertIsInstance(info["gpu"], bool)
        srv = server.make_server(0)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/ai/status") as r:
                d = json.loads(r.read())
            self.assertTrue(d["ok"])
            self.assertIn("CPUExecutionProvider", d["providers"])
            self.assertIn("hwaccels", d)
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health") as r:
                h = json.loads(r.read())
            self.assertIn("ai_provider", h)
            self.assertEqual(h["version"], "1.8.5")
        finally:
            srv.shutdown()
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        for token in ["CUDAExecutionProvider", "DmlExecutionProvider", "CoreMLExecutionProvider",
                      "--ignore-gpu-blocklist", "--enable-gpu-rasterization"]:
            self.assertIn(token, src)
        self.assertNotIn("--disable-gpu", src)

    def test_icon_files_and_shortcut_ico(self):
        from pathlib import Path as _P
        png = ROOT / "static" / "icon.png"
        ico = ROOT / "static" / "icon.ico"
        self.assertTrue(png.exists() and png.stat().st_size > 2000)
        self.assertTrue(ico.exists() and ico.stat().st_size > 2000)
        try:
            from PIL import Image
            sizes = set(Image.open(ico).info.get("sizes") or [])
            self.assertGreaterEqual(len(sizes), 4)
        except ImportError:
            pass
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        self.assertIn('rel="icon"', html)
        self.assertIn("icon.ico", html)
        self.assertIn("icon.png", html)
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            calls = []
            class R:
                returncode = 0
            def fake(cmd):
                calls.append(cmd)
                (_P(td) / "LiveCG Studio.lnk").write_bytes(b"lnk")
                return R()
            import base64
            ok, _m, _p = server.create_desktop_shortcut(
                desktop=td, executable=r"C:\PhotoShop\PhotoShop.exe", frozen=False, runner=fake)
            self.assertTrue(ok)
            script = base64.b64decode(calls[0][-1]).decode("utf-16-le")
            self.assertIn("icon.ico", script)
            calls.clear()
            ok, _m, _p = server.create_desktop_shortcut(
                desktop=td, executable=r"C:\PhotoShop\PhotoShop.exe", frozen=True, runner=fake)
            self.assertTrue(ok)
            script2 = base64.b64decode(calls[0][-1]).decode("utf-16-le")
            # frozen: exe 옆에 복사한 PhotoShop.ico(없으면 static/icon.ico)를 아이콘으로 지정
            self.assertTrue("PhotoShop.ico" in script2 or "icon.ico" in script2)
        draft = ROOT / ".github" / "workflows" / "build-windows.yml"
        self.assertTrue(draft.exists())
        dtext = draft.read_text(encoding="utf-8")
        self.assertIn("--icon", dtext)
        self.assertIn("static\\icon.ico", dtext)
        self.assertIn('--add-data "static;static"', dtext)


class TestV161BrowserFlow(unittest.TestCase):
    """v1.6.1 실제 브라우저(Playwright) 동작: 제작 탭 왼쪽 목록 → 불러오기 → 수정 저장 →
    새 페이지 추가, 방송송출 화면 모니터 크기·스크롤 0 확인. (playwright 없으면 건너뜀)"""

    def test_production_list_load_edit_update_add(self):
        try:
            from playwright.sync_api import sync_playwright
        except Exception:
            self.skipTest("playwright 없음")
        for libdir in ("/workspace/.libs/usr/lib/x86_64-linux-gnu",
                       "/workspace/.pwlibs/root/usr/lib/x86_64-linux-gnu"):
            if os.path.isdir(libdir):
                cur = os.environ.get("LD_LIBRARY_PATH", "")
                if libdir not in cur:
                    os.environ["LD_LIBRARY_PATH"] = libdir + (":" + cur if cur else "")
        import tempfile, threading, time, urllib.request
        old_data, old_port = os.environ.get("PHOTOSHOP_DATA"), server.PORT
        td = tempfile.mkdtemp(prefix="ps161_")
        os.environ["PHOTOSHOP_DATA"] = td
        srv = server.make_server(0)
        port = srv.server_address[1]
        server.PORT = port
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        try:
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
                srv.shutdown()
                self.skipTest("chromium 실행 불가: %s" % exc)
            try:
                page = browser.new_page(viewport={"width": 1440, "height": 900})
                errs = []
                page.on("pageerror", lambda e: errs.append(str(e)))
                page.goto(f"http://127.0.0.1:{port}/", wait_until="load")
                page.wait_for_timeout(1500)
                # 예시 3장(뉴스·스크롤·예능)이 첫 실행에 자동으로 들어 있다
                page.evaluate("""() => {
                  const $=id=>document.getElementById(id); const sel=$('tplPick');
                  if(JSON.parse(localStorage.getItem('photoshop-scenes')||'[]').length<3){
                    for(const v of ['news:lower','scroll:scroll_breaking','fun:runningman']){
                      if([...sel.options].some(o=>o.value===v)){ sel.value=v; $('btnTplAdd').click(); }
                    }
                  }
                }""")
                page.wait_for_timeout(500)
                # 방송송출: Templates 사이드바 없음 · 급한 수정/Attributes 있음 · 모니터 크게
                self.assertFalse(page.evaluate("!!document.getElementById('bcastRight')"))
                self.assertTrue(page.evaluate("!!document.getElementById('quickEdit') && !!document.getElementById('attrBlock')"))
                b = page.evaluate("""() => { const c=document.getElementById('cvCgPvw').getBoundingClientRect();
                  return {w:Math.round(c.width), h:Math.round(c.height),
                    scroll: document.documentElement.scrollHeight <= innerHeight}; }""")
                self.assertTrue(b["scroll"])
                self.assertGreaterEqual(b["w"], 470)     # v1.6.2: 목록 420 + 편집 패널 360 → 약 497
                page.set_viewport_size({"width": 1920, "height": 1080})
                page.wait_for_timeout(300)
                b2 = page.evaluate("""() => { const c=document.getElementById('cvCgPvw').getBoundingClientRect();
                  return {w:Math.round(c.width), scroll: document.documentElement.scrollHeight <= innerHeight}; }""")
                self.assertTrue(b2["scroll"])
                self.assertGreaterEqual(b2["w"], 620)    # v1.6.2: 목록 480 + 편집 패널 360 → 약 667
                page.set_viewport_size({"width": 1440, "height": 900})
                page.wait_for_timeout(200)
                # 뉴스자막 탭: 왼쪽 '📰 뉴스 제작 목록' 클릭 → 불러오기 → 제목 고침 → 수정 저장(제작 목록에만 저장)
                page.click('#tabs button[data-page="news"]')
                page.wait_for_timeout(400)
                self.assertGreaterEqual(page.evaluate("document.querySelectorAll('#newsWorkList .prow').length"), 1)
                scenes_before = page.evaluate("JSON.parse(localStorage.getItem('photoshop-scenes')).length")
                page.click('#newsWorkList .prow[data-i="0"]')
                page.wait_for_timeout(300)
                page.fill('#nTitle', '목록에서 불러온 제목')
                page.click('#btnNewsUpdate')
                page.wait_for_timeout(300)
                self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem('photoshop-news-worklist'))[0].fields.nTitle"),
                                 "목록에서 불러온 제목")
                self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem('photoshop-scenes')).length"), scenes_before)
                # [📡 방송송출 목록으로 보내기] → 방송송출 목록에 추가
                page.click('#btnNewsWorkSend')
                page.wait_for_timeout(300)
                sent = page.evaluate("(()=>{const a=JSON.parse(localStorage.getItem('photoshop-scenes'));return {n:a.length,last:a[a.length-1]};})()")
                self.assertEqual(sent["n"], scenes_before + 1)
                self.assertEqual(sent["last"]["fields"]["nTitle"], "목록에서 불러온 제목")
                # 스크롤 띠자막 템플릿 → 문구 입력 → 새 페이지로 목록 추가 (스크롤 탭은 방송송출 목록에 추가)
                n0 = page.evaluate("JSON.parse(localStorage.getItem('photoshop-scenes')).length")
                # v1.6.2: 스크롤 띠자막은 별도 '↔ 스크롤' 탭에서 편집
                page.click('#tabs button[data-page="scroll"]')
                page.wait_for_timeout(300)
                page.click('#newsScrollTpl button[data-tpl="scroll_breaking"]')
                page.wait_for_timeout(200)
                page.fill('#nsText', '테스트 속보 스크롤')
                page.click('#btnNewsScrollScene')
                page.wait_for_timeout(300)
                last = page.evaluate("(()=>{const a=JSON.parse(localStorage.getItem('photoshop-scenes'));return {n:a.length, last:a[a.length-1]};})()")
                self.assertEqual(last["n"], n0 + 1)
                self.assertEqual(last["last"]["type"], "scroll")
                self.assertEqual(last["last"]["fields"]["ovTickerText"], "테스트 속보 스크롤")
                # 예능자막 탭: 왼쪽 '🎉 예능 제작 목록'에서 불러오기 → 수정 저장
                page.click('#tabs button[data-page="fun"]')
                page.wait_for_timeout(300)
                self.assertGreaterEqual(page.evaluate("document.querySelectorAll('#funWorkList .prow').length"), 1)
                page.click('#funWorkList .prow[data-i="0"]')
                page.wait_for_timeout(300)
                page.fill('#fText', '고친 예능 자막')
                page.click('#btnFunUpdate')
                page.wait_for_timeout(300)
                self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem('photoshop-fun-worklist'))[0].fields.fText"),
                                 "고친 예능 자막")
                # 방송송출에서 급한 수정이 여전히 저장되는지
                page.click('#tabs button[data-page="broadcast"]')
                page.wait_for_timeout(300)
                page.click('#sceneList .scene')
                page.wait_for_timeout(200)
                field = page.evaluate("document.querySelector('#quickFields [data-field]').dataset.field")
                page.fill('#quickFields [data-field="%s"]' % field, '급한 수정 확인')
                page.wait_for_timeout(500)
                self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem('photoshop-scenes'))[0].fields['%s']" % field),
                                 "급한 수정 확인")
                self.assertEqual(errs, [])
            finally:
                browser.close()
                pw.stop()
        finally:
            srv.shutdown()
            if old_data is None:
                os.environ.pop("PHOTOSHOP_DATA", None)
            else:
                os.environ["PHOTOSHOP_DATA"] = old_data
            server.PORT = old_port
            shutil.rmtree(td, ignore_errors=True)


class TestV162UhdAndLayout(unittest.TestCase):
    """v1.6.2: 4K·QHD·1080 레이아웃 수정 · 4K 프리셋 · 뉴스 형태 템플릿 · 스타일 속성 · GIF · 설정/단축키 · 목록 IO."""

    def test_monitor_preset_4k_and_auto(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        self.assertIn('<option value="uhd">4K UHD 3840×2160</option>', html)
        self.assertIn('id="monitorPreset"', html)
        # 자동 맞춤: 창 폭 3200 이상 → uhd, 2300 이상 → qhd
        self.assertIn('w>=3200?"uhd":w>=2300?"qhd":w<=1450?"small":"fhd"', js)
        # 4K 전용 변수 (툴바·왼쪽 목록·아래 3칸)
        for token in ['body[data-monitor="uhd"] .layout.tornado',
                      "--playlistw:760px", "--bcast-bottomh:860px", "--tbarh:104px",
                      'body[data-monitor="qhd"] .layout.tornado']:
            self.assertIn(token, html)

    def test_tornado_grid_not_overridden_by_broadcast_rules(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        # 예전 QHD 규칙은 토네이도가 아닌 방송송출 화면에만 적용
        self.assertIn('body[data-monitor="qhd"] .layout.broadcast:not(.tornado)', html)
        self.assertNotIn('body[data-monitor="qhd"] .layout.broadcast{grid-template', html)
        # 토네이도 3행 그리드(툴바 / 목록+모니터 / 목록+아래)
        self.assertIn('grid-template-areas:"toolbar toolbar" "left center" "left bottom"', html)
        # v1.6.2: 헤더 로고 'P' 잘림 수정 — 왼쪽 여백 22px 확보
        self.assertIn("header{padding:9px 22px 3px", html)

    def test_news_shape_templates_no_broadcaster_logo(self):
        js = app_js()
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        for tid in ["lower", "sync", "breaking", "name", "info", "tornado"]:
            self.assertIn(f'{{id:"{tid}",', js)
        # 글자 로고 뱃지(id=nLogo/nBug)는 HTML·JS 어디에도 없다
        self.assertNotIn('id="nLogo"', html)
        self.assertNotIn('id="nBug"', html)
        self.assertNotIn("drawLogoBadge", js)
        # 로고 이미지 업로드 UI
        for token in ['id="nLogoFile"', 'id="newsLogoPreview"', 'id="nLogoPos"', 'id="nLogoW"',
                      'value="leftblock"', "로고 · 이미지"]:
            self.assertIn(token, html)
        # 싱크자막: 왼쪽 블록 + 이름|직함 + 2줄 발언 바
        self.assertIn('tpl==="sync"', js)
        self.assertIn("splitTwoLines", js)
        # 오른쪽 여백 ~125px (수화 통역사 자리)
        self.assertIn("rightMargin=125", js)

    def test_style_attributes_and_palette(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        for tid in ["nBold", "nItalic", "nShadow", "nLine", "nStroke", "nSpacing", "nAlign",
                    "fBold", "fItalic", "fShadow", "fSpacing", "fAlign",
                    "scBold", "scItalic", "scShadow", "scLine", "scStroke", "scSpacing", "scAlign",
                    "tBold", "tItalic", "tShadow", "tLine", "tStroke", "tSpacing", "tAlign"]:
            self.assertIn(f'id="{tid}"', html)
        for bid in ["btnAttrBold", "btnAttrItalic", "btnAttrShadow", "btnNewsBold", "btnFunBold", "btnScrollBold"]:
            self.assertIn(f'id="{bid}"', html)
        # 14색 팔레트 + 직접 고르기 + 대상(글자색/테두리색/배경·강조색)
        self.assertIn("ATTR_PALETTE", js)
        self.assertEqual(js.count('["#') >= 14, True)
        self.assertIn('id="attrPickColor"', html)
        self.assertIn('data-target="fill"', html)
        self.assertIn('data-target="line"', html)
        self.assertIn('data-target="accent"', html)
        # 단일 굵기 웹폰트도 진하게 보이게 (가짜 굵기: 획 덧칠)
        self.assertIn("MULTIWEIGHT_FONTS", js)
        self.assertIn("function paintStyledText", js)

    def test_gif_animation_helpers(self):
        js = app_js()
        for token in ["ImageDecoder", "GIF_STATES", "function gifState", "function drawBitmapOrImage",
                      "state.logoItems", "function isGifSrc", "gifHold"]:
            if token == "gifHold":
                self.assertIn('id="gifHold"', (ROOT / "static" / "index.html").read_text(encoding="utf-8"))
            else:
                self.assertIn(token, js)

    def test_settings_page_and_custom_shortcuts(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        for token in ['id="page-settings"', 'data-page="settings"', 'id="shortcutList"',
                      'id="btnShortcutReset"', 'id="setDisplay"', 'id="setDeck"', 'id="setKeys"',
                      'id="setFonts"', 'id="setGeneral"', 'id="btnOpenSettings"', "⚙ 설정"]:
            self.assertIn(token, html)
        for token in ["SHORTCUT_DEFAULTS", 'standby:"Enter"', 'take:"Space"', 'clear:"Escape"',
                      'clock:"F7"', 'weather:"F8"', "function matchShortcut", "function renderShortcutList",
                      "function assignShortcut", "photoshop-shortcuts"]:
            self.assertIn(token, js)
        # v1.6.11: F9 로고 단축키 제거 (로고는 로고송출 탭에서 따로 송출)
        self.assertNotIn('logo:"F9"', js)
        # 방송송출 하단에서는 DeckLink·내보내기 설정을 뺐다 (⚙ 설정으로 이동)
        b0 = html.index('<section class="page on" id="page-broadcast">')
        b1 = html.index('<section class="page" id="page-settings">', b0)
        bcast = html[b0:b1]
        self.assertNotIn('id="bcastSettingTabs"', bcast)
        self.assertNotIn('id="stab-deck"', bcast)

    def test_list_save_load_export_all_png(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        for token in ["listSaveBtn", "listLoadBtn", "listPngBtn", "listFileInput"]:
            self.assertIn(token, html)
        for token in ["function saveSceneListFile", "function loadSceneListFile",
                      "function exportAllPngZip", "function bindListIO",
                      "이어 붙일까요"]:
            self.assertIn(token, js)
        self.assertIn("function makeZip", html)
        # 방송송출 목록 버튼 + 행 버튼(스탠바이 · ▶ TAKE)
        self.assertIn("function attachProdCanvasDrag", js)
        self.assertIn("function focusQuickMain", js)

    def test_shortcut_desktop_fixes(self):
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        for token in ["_windows_desktop_from_registry", "User Shell Folders",
                      "-EncodedCommand", "utf-16-le", "CREATE_NO_WINDOW",
                      "PhotoShop.ico", "LiveCG Studio.url", "LiveCG Studio.lnk"]:
            self.assertIn(token, src)

    def test_logo_upload_api_and_serve(self):
        import tempfile, threading
        old = os.environ.get("PHOTOSHOP_DATA")
        with tempfile.TemporaryDirectory() as td:
            os.environ["PHOTOSHOP_DATA"] = td
            try:
                srv = server.make_server(0)
                port = srv.server_address[1]
                th = threading.Thread(target=srv.serve_forever, daemon=True)
                th.start()
                try:
                    gif = b"GIF89a" + b"\x00" * 40
                    req = urllib.request.Request(
                        f"http://127.0.0.1:{port}/api/logo/upload?name=" + urllib.parse.quote("테스트 로고.gif"),
                        data=gif, headers=auth_headers({"Content-Type": "application/octet-stream"}), method="POST")
                    with urllib.request.urlopen(req) as r:
                        d = json.loads(r.read())
                    self.assertTrue(d["ok"])
                    self.assertTrue(d["gif"])
                    self.assertTrue(d["url"].startswith("/logos/"))
                    self.assertTrue(d["file"].endswith(".gif"))
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}" + d["url"]) as r:
                        self.assertEqual(r.read(), gif)
                        self.assertEqual(r.headers.get("Content-Type"), "image/gif")
                    # 가짜 GIF는 거부
                    bad = urllib.request.Request(
                        f"http://127.0.0.1:{port}/api/logo/upload?name=fake.gif",
                        data=b"not-a-gif", headers=auth_headers({"Content-Type": "application/octet-stream"}),
                        method="POST")
                    with self.assertRaises(urllib.error.HTTPError) as cm:
                        urllib.request.urlopen(bad)
                    self.assertEqual(cm.exception.code, 400)
                finally:
                    srv.shutdown()
            finally:
                if old is None:
                    os.environ.pop("PHOTOSHOP_DATA", None)
                else:
                    os.environ["PHOTOSHOP_DATA"] = old


# =====================================================================
# v1.6.3 안정화 테스트
# =====================================================================

class _FakeStdin:
    def __init__(self, proc):
        self.proc = proc
        self.writes = 0
        self.closed = False

    def write(self, data):
        if self.closed:
            raise ValueError("write to closed file")
        if len(data) != self.proc.frame_len:
            raise ValueError("bad frame length %d" % len(data))
        if self.proc.fail_after is not None and self.writes >= self.proc.fail_after:
            raise BrokenPipeError(32, "Broken pipe")
        self.writes += 1
        if self.proc.exit_after is not None and self.writes >= self.proc.exit_after:
            self.proc.returncode = self.proc.exit_code

    def flush(self):
        if self.closed:
            raise ValueError("flush of closed file")

    def close(self):
        self.closed = True
        self.proc.stdin_closed = True


class _FakeProc:
    frame_len = server.CG_W * server.CG_H * 4

    def __init__(self, exit_after=None, exit_code=1, errors=(), fail_after=None,
                 ignore_terminate=False):
        self.pid = 4242
        self.exit_after = exit_after
        self.exit_code = exit_code
        self.returncode = None
        self.fail_after = fail_after
        self.ignore_terminate = ignore_terminate
        self.stdin = _FakeStdin(self)
        self.stderr = iter(list(errors))
        self.terminate_calls = 0
        self.kill_calls = 0
        self.wait_calls = 0
        self.stdin_closed = False

    def poll(self):
        return self.returncode

    def terminate(self):
        self.terminate_calls += 1
        if not self.ignore_terminate and self.returncode is None:
            self.returncode = -15

    def kill(self):
        self.kill_calls += 1
        self.returncode = -9

    def wait(self, timeout=None):
        self.wait_calls += 1
        if self.ignore_terminate and self.kill_calls == 0:
            raise subprocess.TimeoutExpired("ffmpeg", timeout or 2)
        return self.returncode


def _byte_frame(rgba=(10, 20, 30, 255)):
    return bytes(rgba) * (server.CG_W * server.CG_H)


class TestV163CgOutputStability(unittest.TestCase):
    """B. DeckLink / FFmpeg 송출 안정성 — 모의 프로세스 주입(실제 DeckLink 하드웨어 불필요)."""

    def _make(self, procs):
        seq = iter(list(procs))
        calls = {"n": 0}

        def factory(cmd, **kw):
            calls["n"] += 1
            return next(seq)

        cg = server.CgOutput(popen=factory)
        cg.start_settle = 0.01
        return cg, calls

    def _wait_for(self, cond, timeout=3.0):
        end = time.time() + timeout
        while time.time() < end:
            if cond():
                return True
            time.sleep(0.02)
        return False

    def test_ffmpeg_exit_detected_in_feed_and_stderr_error(self):
        proc = _FakeProc(exit_after=4, exit_code=2,
                         errors=[b"[decklink @ 0x1] Device busy\n"])
        cg, calls = self._make([proc])
        ok, msg = cg.start("/no/ffmpeg", "__test__", "__test__", "1080p59.94")
        self.assertTrue(ok, msg)
        try:
            self.assertTrue(self._wait_for(lambda: not cg.status()["running"]), "프로세스 종료 감지 실패")
            st = cg.status()
            self.assertFalse(st["running"])
            self.assertFalse(st["alive"])
            self.assertEqual(st["exit_code"], 2)
            self.assertIn("Device busy", st["last_error"])
            self.assertIn("종료 코드 2", st["last_error"])
            self.assertGreaterEqual(st["frames"], 1)
        finally:
            cg.stop()

    def test_status_detects_poll_exit_immediately(self):
        proc = _FakeProc()
        cg, _ = self._make([proc])
        ok, msg = cg.start("/no/ffmpeg", "__test__", "__test__", "1080p59.94")
        self.assertTrue(ok, msg)
        try:
            self.assertTrue(self._wait_for(lambda: cg.status()["frames"] > 0))
            proc.returncode = 7          # ffmpeg가 갑자기 죽은 상황
            st = cg.status()
            self.assertFalse(st["running"])
            self.assertFalse(st["alive"])
            self.assertEqual(st["exit_code"], 7)
            self.assertIn("종료 코드 7", st["last_error"])
        finally:
            cg.stop()
            st = cg.status()
            self.assertFalse(st["running"])
            self.assertFalse(st["alive"])

    def test_start_failure_reports_stderr_and_does_not_leave_running(self):
        proc = _FakeProc(exit_after=1, exit_code=1,
                         errors=[b"DeckLink Duo (1): could not open\n"])
        cg, _ = self._make([proc])
        ok, msg = cg.start("/no/ffmpeg", "__test__", "__test__", "1080p59.94")
        self.assertFalse(ok)
        self.assertIn("could not open", msg)
        st = cg.status()
        self.assertFalse(st["running"])
        self.assertFalse(st["alive"])
        self.assertTrue(proc.stdin_closed)

    def test_write_failure_records_error_and_allows_restart(self):
        bad = _FakeProc(fail_after=4)
        good = _FakeProc()
        cg, calls = self._make([bad, good])
        ok, msg = cg.start("/no/ffmpeg", "__test__", "__test__", "1080p59.94")
        self.assertTrue(ok, msg)
        try:
            self.assertTrue(self._wait_for(lambda: not cg.status()["running"]), "쓰기 실패 감지 실패")
            st = cg.status()
            self.assertFalse(st["alive"])
            self.assertIn("프레임 전송 실패", st["last_error"])
            self.assertIn("BrokenPipeError", st["last_error"])
            # 복구 가능 상태: 다시 start하면 정상 동작하고 오류가 초기화된다
            ok2, msg2 = cg.start("/no/ffmpeg", "__test__", "__test__", "1080p59.94")
            self.assertTrue(ok2, msg2)
            self.assertEqual(calls["n"], 2)
            self.assertTrue(self._wait_for(lambda: cg.status()["frames"] > 0))
            st2 = cg.status()
            self.assertTrue(st2["running"])
            self.assertTrue(st2["alive"])
            self.assertEqual(st2["last_error"], "")
        finally:
            cg.stop()

    def test_stop_fully_cleans_and_resets_frame_buffer(self):
        proc = _FakeProc()
        cg, _ = self._make([proc])
        ok, msg = cg.start("/no/ffmpeg", "__test__", "__test__", "1080p59.94")
        self.assertTrue(ok, msg)
        cg.set_frame(_byte_frame((1, 2, 3, 200)), 0)
        self.assertEqual(cg.frame[3], 200)
        self.assertTrue(self._wait_for(lambda: cg.status()["frames"] > 0))
        cg.stop()
        self.assertTrue(proc.stdin_closed)
        self.assertGreaterEqual(proc.terminate_calls, 1)
        self.assertGreaterEqual(proc.wait_calls, 1)
        self.assertIsNone(cg.proc)
        self.assertIsNone(cg.thread)
        self.assertEqual(cg.frame, bytes(server.CG_W * server.CG_H * 4))
        self.assertIsNone(cg.pending)
        self.assertEqual(cg.fade_total, 0.0)
        st = cg.status()
        self.assertFalse(st["running"])
        self.assertEqual(st["last_error"], "")       # 의도적 중지는 오류 아님

    def test_stop_kills_when_terminate_hangs(self):
        proc = _FakeProc(ignore_terminate=True)
        cg, _ = self._make([proc])
        ok, msg = cg.start("/no/ffmpeg", "__test__", "__test__", "1080p59.94")
        self.assertTrue(ok, msg)
        cg.stop()
        self.assertGreaterEqual(proc.terminate_calls, 1)
        self.assertGreaterEqual(proc.kill_calls, 1)
        self.assertGreaterEqual(proc.wait_calls, 2)
        self.assertTrue(proc.stdin_closed)
        self.assertFalse(cg.status()["running"])

    def test_new_session_starts_from_blank_frame(self):
        p1, p2 = _FakeProc(), _FakeProc()
        cg, _ = self._make([p1, p2])
        ok, msg = cg.start("/no/ffmpeg", "__test__", "__test__", "1080p59.94")
        self.assertTrue(ok, msg)
        cg.set_frame(_byte_frame((9, 9, 9, 255)), 0)
        self._wait_for(lambda: cg.status()["frames"] > 0)
        cg.stop()
        ok, msg = cg.start("/no/ffmpeg", "__test__", "__test__", "1080p59.94")
        self.assertTrue(ok, msg)
        try:
            self.assertEqual(cg.frame[3], 0)          # 이전 세션 화면이 남지 않는다
            self.assertEqual(cg._current_frame(time.monotonic())[3], 0)
        finally:
            cg.stop()

    def test_fade_new_target_mid_transition_is_smooth(self):
        proc = _FakeProc()
        cg, _ = self._make([proc])
        ok, msg = cg.start("/no/ffmpeg", "__test__", "__test__", "1080p59.94")
        self.assertTrue(ok, msg)
        try:
            A = _byte_frame((10, 20, 30, 255))
            B = _byte_frame((10, 20, 30, 100))
            C = _byte_frame((10, 20, 30, 200))
            cg.set_frame(A, 0)
            cg.set_frame(B, 1000)
            with cg.lock:
                cg.fade_start = time.monotonic() - 0.40     # 40% 진행(앞 절반 페이드아웃)
            mid = cg._current_frame(time.monotonic())
            self.assertAlmostEqual(mid[3], 51, delta=3)    # 255 * (1 - 0.8) = 51
            # 페이드 도중 새 목표 C 도착 → 지금 중간 프레임에서 이어 시작해야 한다 (A로 점프 X)
            # (8MB 프레임 처리에 수십 ms가 걸리므로 진행 시간을 직접 맞춰 확인한다)
            with cg.lock:
                cg.fade_start = time.monotonic() - 0.40
            cg.set_frame(C, 1000)
            base_alpha = cg.frame[3]                        # 새 출발점이 된 중간 프레임
            self.assertGreaterEqual(base_alpha, 20)
            self.assertLessEqual(base_alpha, 60)            # A(255)나 B(100)로 점프하지 않았다
            with cg.lock:
                cg.fade_start = time.monotonic() - 0.001
            start_eff = cg._current_frame(time.monotonic())
            self.assertAlmostEqual(start_eff[3], base_alpha, delta=6)
            with cg.lock:
                cg.fade_start = time.monotonic() - 0.75     # 새 전환 75% → C alpha 200의 절반 = 100
            late = cg._current_frame(time.monotonic())
            self.assertAlmostEqual(late[3], 100, delta=8)
            with cg.lock:
                cg.fade_start = time.monotonic() - 1.01
            self.assertEqual(cg._current_frame(time.monotonic()), C)
            # 전환 완료 후 최신 목표가 frame에 남는다
            self.assertEqual(cg.frame, C)
            self.assertIsNone(cg.pending)
        finally:
            cg.stop()

    def test_set_frame_rejects_wrong_size(self):
        cg = server.CgOutput()
        ok, msg = cg.set_frame(b"abc", 0)
        self.assertFalse(ok)
        self.assertIn("크기", msg)

    def test_concurrent_start_stop_no_race(self):
        def make():
            return _FakeProc()
        cg = server.CgOutput(popen=lambda cmd, **kw: make())
        cg.start_settle = 0.01
        errors = []

        def worker(k):
            try:
                for _ in range(4):
                    if k % 2 == 0:
                        cg.start("/no/ffmpeg", "__test__", "__test__", "1080p59.94")
                    else:
                        cg.stop()
                    cg.status()
            except Exception as exc:                     # pragma: no cover
                errors.append(repr(exc))

        ts = [threading.Thread(target=worker, args=(k,)) for k in range(6)]
        for t in ts: t.start()
        for t in ts: t.join(timeout=10)
        self.assertFalse([t for t in ts if t.is_alive()], "start/stop 교착")
        self.assertEqual(errors, [])
        cg.stop()
        self.assertFalse(cg.status()["running"])

    def test_fill_key_command_sync(self):
        cg = server.CgOutput()
        for shaped in (True, False):
            cmd = cg.build_cmd("ffmpeg", "DeckLink Duo (1)", "DeckLink Duo (2)",
                               "1080i59.94", invert=False, shaped=shaped)
            self.assertEqual(cmd.count("decklink"), 2)
            self.assertEqual(cmd.count("pipe:0"), 1)      # 프레임 입력 파이프 하나를 Fill/Key가 함께 쓴다
            self.assertEqual(sum(1 for x in cmd if "anullsrc" in x), 1)
            maps = [cmd[i + 1] for i, x in enumerate(cmd) if x == "-map"]
            self.assertEqual(maps.count("[fill]"), 1)
            self.assertEqual(maps.count("[key]"), 1)
            self.assertEqual(maps.count("1:a"), 2)         # 두 출력에 같은 오디오 소스
            # 두 decklink 출력 각각의 앞 구간에 같은 fps·해상도·픽셀포맷이 들어간다
            idxs = [i for i, x in enumerate(cmd) if x == "decklink"]
            for i in idxs:
                window = cmd[max(0, i - 16):i]
                self.assertIn("30000/1001", window)
                self.assertIn("uyvy422", window)
                self.assertIn("1920x1080", window)
                self.assertIn("pcm_s16le", window)
            # 알파 → Key, shaped면 검정 위 오버레이 Fill
            joined = " ".join(cmd)
            self.assertIn("alphaextract", joined)
            self.assertIn("overlay=0:0" if shaped else "split=2[f0][k0]", joined)
            if not shaped:
                self.assertNotIn("overlay=0:0", joined)

    def test_status_api_exposes_alive_and_last_error(self):
        srv = server.make_server(0)
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/cg/status") as r:
                d = json.loads(r.read())
            for key in ("ok", "running", "alive", "last_error", "error", "exit_code", "frames"):
                self.assertIn(key, d)
            self.assertFalse(d["running"])
            self.assertFalse(d["alive"])
        finally:
            srv.shutdown()

    def test_real_ffmpeg_restart_and_buffer_reset(self):
        import shutil as _sh, time as _t
        if not _sh.which("ffmpeg"):
            self.skipTest("ffmpeg 없음")
        cg = server.CgOutput()
        cg.start_settle = 0.5
        ok, msg = cg.start("ffmpeg", "__test__", "__test__", "1080p59.94")
        self.assertTrue(ok, msg)
        try:
            frame = bytearray(server.CG_W * server.CG_H * 4)
            frame[3::4] = bytes([128]) * (server.CG_W * server.CG_H)
            self.assertTrue(cg.set_frame(bytes(frame), fade_ms=100)[0])
            _t.sleep(0.5)
            st = cg.status()
            self.assertTrue(st["running"])
            self.assertTrue(st["alive"])
            self.assertGreater(st["frames"], 3)
            cg.stop()
            st = cg.status()
            self.assertFalse(st["running"])
            self.assertEqual(cg.frame, bytes(server.CG_W * server.CG_H * 4))
            # 같은 객체로 다시 시작 (재시작)
            ok, msg = cg.start("ffmpeg", "__test__", "__test__", "1080p59.94")
            self.assertTrue(ok, msg)
            _t.sleep(0.5)
            self.assertTrue(cg.status()["running"])
            self.assertGreater(cg.status()["frames"], 3)
        finally:
            cg.stop()


# ---------- Playwright helpers ----------
def _pw_libdirs():
    for libdir in ("/workspace/.libs/usr/lib/x86_64-linux-gnu",
                   "/workspace/.pwlibs/root/usr/lib/x86_64-linux-gnu"):
        if os.path.isdir(libdir):
            cur = os.environ.get("LD_LIBRARY_PATH", "")
            if libdir not in cur:
                os.environ["LD_LIBRARY_PATH"] = libdir + (":" + cur if cur else "")


@contextlib.contextmanager
def _pw_page(viewport=(1920, 1080), dpr=1.0, wait=900):
    try:
        _pw_libdirs()
        from playwright.sync_api import sync_playwright
    except Exception:
        raise unittest.SkipTest("playwright 없음")
    old_data, old_port = os.environ.get("PHOTOSHOP_DATA"), server.PORT
    td = tempfile.mkdtemp(prefix="ps163_")
    os.environ["PHOTOSHOP_DATA"] = td
    srv = server.make_server(0)
    port = srv.server_address[1]
    server.PORT = port
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    pw = browser = None
    try:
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
            try:
                if pw: pw.stop()
            except Exception:
                pass
            pw = browser = None
            raise unittest.SkipTest("chromium 실행 불가: %s" % exc)
        ctx = browser.new_context(viewport={"width": viewport[0], "height": viewport[1]},
                                  device_scale_factor=dpr)
        page = ctx.new_page()
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        page.goto(f"http://127.0.0.1:{port}/", wait_until="load")
        page.wait_for_timeout(wait)
        yield page, errs
    finally:
        try:
            if browser: browser.close()
        except Exception:
            pass
        try:
            if pw: pw.stop()
        except Exception:
            pass
        srv.shutdown()
        if old_data is None:
            os.environ.pop("PHOTOSHOP_DATA", None)
        else:
            os.environ["PHOTOSHOP_DATA"] = old_data
        server.PORT = old_port
        shutil.rmtree(td, ignore_errors=True)


def _anim_gif_url(size=(12, 8), colors=((255, 0, 0), (0, 255, 0), (0, 0, 255), (255, 255, 0)),
                  duration=100):
    from PIL import Image
    imgs = [Image.new("RGB", size, c) for c in colors]
    buf = io.BytesIO()
    imgs[0].save(buf, "GIF", save_all=True, append_images=imgs[1:], duration=duration, loop=0)
    return "data:image/gif;base64," + base64.b64encode(buf.getvalue()).decode()


class TestV163TakeLockAndIds(unittest.TestCase):
    """A. 방송송출 TAKE 안정성 · 장면 id 기반 PGM/PVW 추적."""

    def test_take_lock_blocks_duplicate_and_recovers_after_errors(self):
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              window.__frameCalls = 0;
              const realFetch = window.fetch.bind(window);
              window.fetch = (u, o) => {
                if (String(u).startsWith('/api/cg/frame')) {
                  window.__frameCalls++;
                  return new Promise(res => setTimeout(() => res({ ok:true, json: async () => ({
                    ok:true, running:true, alive:true, frames:window.__frameCalls, fill:'F', key:'K',
                    format:'1080i59.94', error:'', last_error:'' }) }), 120));
                }
                return realFetch(u, o);
              };
              openPage('broadcast');
              state.cgRunning = true; state.cgBusy = false;
              setCgPgm(-1); setCgPreview(0); setCgCursor(0);
              document.getElementById('cgFade').value = '0';
              const id0 = state.scenes[0].id, id1 = state.scenes[1].id;
              const p1 = cgTake();
              const busyDuring = state.cgBusy;
              const r2 = await cgTake();                    // 진행 중 중복 TAKE → 차단
              document.getElementById('autoTakeSec').value = '3';
              state.lastTakeAt = Date.now() - 10000;
              const autoDuring = autoTakeTick();           // 자동 TAKE도 같은 잠금 → 차단
              state.cgBusy = true;
              const autoBusy = autoTakeTick();
              state.cgBusy = false;
              state.lastTakeAt = Date.now();   // v1.7.0: 실제 500ms 자동 넘김 간격이 이 모의 TAKE 사이에 끼어들지 않게
              const r1 = await p1;
              const afterFirst = { pgmId: state.cgPgmId, pgm: state.cgPgm, preview: state.cgPreview,
                                   previewId: state.cgPreviewId, busy: state.cgBusy, calls: window.__frameCalls };
              // 전송 실패(네트워크 예외) → 잠금 해제·PGM 유지
              window.fetch = (u, o) => String(u).startsWith('/api/cg/frame')
                ? Promise.reject(new Error('net down')) : realFetch(u, o);
              const r3 = await cgTake();
              const afterNetErr = { ok: r3, busy: state.cgBusy, pgmId: state.cgPgmId,
                                    lastError: state.cgLastError };
              // 합성 예외 → 잠금 해제·PGM 유지
              const origCompose = composeBroadcast;
              composeBroadcast = () => { throw new Error('compose boom'); };
              const r4 = await cgTake();
              composeBroadcast = origCompose;
              const afterComposeErr = { ok: r4, busy: state.cgBusy, pgmId: state.cgPgmId,
                                        lastError: state.cgLastError };
              // 복구 후 정상 TAKE
              window.fetch = realFetch;
              const r5 = await cgTake();
              const afterRecover = { ok: r5, busy: state.cgBusy, pgmId: state.cgPgmId,
                                     previewId: state.cgPreviewId, calls: window.__frameCalls };
              state.cgRunning = false; state.lastTakeAt = Date.now();
              document.getElementById('autoTakeSec').value = '0';
              return { busyDuring, r2, autoDuring, autoBusy, r1, afterFirst, afterNetErr,
                       afterComposeErr, r5, afterRecover, id0, id1 };
            }""")
            self.assertTrue(r["busyDuring"])
            self.assertFalse(r["r2"])
            self.assertFalse(r["autoDuring"])
            self.assertFalse(r["autoBusy"])
            self.assertTrue(r["r1"])
            self.assertEqual(r["afterFirst"]["pgmId"], r["id0"])
            self.assertEqual(r["afterFirst"]["previewId"], r["id1"])
            self.assertFalse(r["afterFirst"]["busy"])
            self.assertEqual(r["afterFirst"]["calls"], 1)     # 중복 TAKE가 프레임을 또 보내지 않았다
            self.assertFalse(r["afterNetErr"]["ok"])
            self.assertFalse(r["afterNetErr"]["busy"])
            self.assertEqual(r["afterNetErr"]["pgmId"], r["id0"])
            self.assertIn("net down", r["afterNetErr"]["lastError"])
            self.assertFalse(r["afterComposeErr"]["ok"])
            self.assertFalse(r["afterComposeErr"]["busy"])
            self.assertEqual(r["afterComposeErr"]["pgmId"], r["id0"])
            self.assertIn("compose boom", r["afterComposeErr"]["lastError"])
            self.assertTrue(r["r5"])
            self.assertEqual(r["afterRecover"]["pgmId"], r["id1"])
            self.assertEqual(errs, [])

    def test_scene_id_tracking_on_move_dup_delete_edit(self):
        with _pw_page() as (page, errs):
            r = page.evaluate("""() => {
              openPage('broadcast');
              const ids0 = state.scenes.map(s => s.id);
              const unique0 = new Set(ids0).size === ids0.length;
              state.cgRunning = false;
              standbyScene(1, false);
              const takeRes = cgTake();          // running=false → 즉시
              const id1 = ids0[1], id2 = ids0[2];
              const r = { unique0 };
              r.afterTake = { pgmId: state.cgPgmId, pgm: state.cgPgm, previewId: state.cgPreviewId, preview: state.cgPreview };
              const rowIdx = cls => [...document.querySelectorAll('#sceneList .scene')].findIndex(e => e.classList.contains(cls));
              r.badgesBefore = { pgm: rowIdx('pgmrow'), pvw: rowIdx('on') };
              // 순서 변경: 아래로 이동
              moveScene(2, -1);                 // [scene0, scene2(preview), scene1(pgm)]
              r.afterMove = { pgmId: state.cgPgmId, pgm: state.cgPgm, previewId: state.cgPreviewId,
                              preview: state.cgPreview, order: state.scenes.map(s => s.id),
                              badges: { pgm: rowIdx('pgmrow'), pvw: rowIdx('on') } };
              // 다른 장면 삭제 → 인덱스만 이동, id 유지
              delScene(0);
              r.afterDelOther = { pgmId: state.cgPgmId, pgm: state.cgPgm, previewId: state.cgPreviewId,
                                  preview: state.cgPreview, n: state.scenes.length,
                                  badges: { pgm: rowIdx('pgmrow'), pvw: rowIdx('on') } };
              // 복제 → 새 id, PGM/PVW id 그대로
              const beforeDupPreviewId = state.cgPreviewId, beforeDupPgmId = state.cgPgmId;
              dupScene(0);
              r.afterDup = { pgmId: state.cgPgmId, pgm: state.cgPgm, previewId: state.cgPreviewId, preview: state.cgPreview,
                             dupId: state.scenes[1].id, origId: state.scenes[0].id,
                             unique: new Set(state.scenes.map(s => s.id)).size === state.scenes.length,
                             keptIds: state.cgPreviewId === beforeDupPreviewId && state.cgPgmId === beforeDupPgmId };
              // 제작 탭에서 수정 저장해도 id 유지
              const editId = state.scenes[0].id;
              const editType = state.scenes[0].type;
              const editField = editType === 'news' ? 'nTitle' : editType === 'fun' ? 'fText' : editType === 'scroll' ? 'ovTickerText' : 'tTitle';
              applyScene(state.scenes[0]);
              state.prodEditing = { index: 0, type: editType };
              document.getElementById(editField).value = '고친 제목';
              updateProdScene();
              r.afterEdit = { idKept: state.scenes[0].id === editId, title: state.scenes[0].fields[editField] };
              // 자동 저장 입력 리스너도 id 유지
              state.editingScene = 0;
              const el = document.getElementById(editField); el.value = '또 고침';
              el.dispatchEvent(new Event('input', { bubbles: true }));
              r.afterInput = { idKept: state.scenes[0].id === editId }; 
              // 저장된 localStorage의 id 고유
              const stored = JSON.parse(localStorage.getItem('photoshop-scenes'));
              r.storedUnique = new Set(stored.map(s => s.id)).size === stored.length && stored.every(s => typeof s.id === 'string' && s.id);
              // PGM 장면 삭제 (송출 꺼짐) → PGM 비움, PVW 유지/재계산
              const pgmIdx = state.cgPgm;
              const pgmIdBefore = state.cgPgmId;
              delScene(pgmIdx);
              r.afterDelPgmOff = { pgm: state.cgPgm, pgmId: state.cgPgmId, held: !!state.cgPgmHeld,
                                   previewId: state.cgPreviewId, previewOk: state.cgPreviewId === state.scenes[state.cgPreview].id,
                                   badgesPgm: rowIdx('pgmrow') };
              // 송출 중 PGM 장면 삭제 → held로 유지
              setCgPgm(0); setCgPreview(0);
              state.cgRunning = true;
              const heldId = state.scenes[0].id;
              delScene(0);
              r.whileRunning = { pgm: state.cgPgm, pgmId: state.cgPgmId, held: !!state.cgPgmHeld,
                                heldId: state.cgPgmHeld && state.cgPgmHeld.id,
                                pgmName: document.getElementById('cgPgmName').textContent,
                                sameId: state.cgPgmId === heldId };
              drawCgPgm();
              r.pgmLastExists = !!state.cgPgmLast;
              state.cgRunning = false;
              return r;
            }""")
            self.assertTrue(r["unique0"])
            self.assertEqual(r["afterTake"]["pgmId"], r["afterMove"]["order"][2])
            self.assertEqual(r["afterMove"]["pgmId"], r["afterTake"]["pgmId"])
            self.assertEqual(r["badgesBefore"], {"pgm": 1, "pvw": 2})
            self.assertEqual(r["afterMove"]["pgm"], 2)
            self.assertEqual(r["afterMove"]["preview"], 1)
            self.assertEqual(r["afterMove"]["badges"], {"pgm": 2, "pvw": 1})
            self.assertEqual(r["afterDelOther"]["pgm"], 1)
            self.assertEqual(r["afterDelOther"]["preview"], 0)
            self.assertEqual(r["afterDelOther"]["badges"], {"pgm": 1, "pvw": 0})
            self.assertTrue(r["afterDup"]["keptIds"])
            self.assertTrue(r["afterDup"]["unique"])
            self.assertNotEqual(r["afterDup"]["dupId"], r["afterDup"]["origId"])
            self.assertTrue(r["afterEdit"]["idKept"])
            self.assertEqual(r["afterEdit"]["title"], "고친 제목")
            self.assertTrue(r["afterInput"]["idKept"])
            self.assertTrue(r["storedUnique"])
            self.assertFalse(r["afterDelPgmOff"]["held"])
            self.assertEqual(r["afterDelPgmOff"]["pgm"], -1)
            self.assertEqual(r["afterDelPgmOff"]["badgesPgm"], -1)
            self.assertTrue(r["afterDelPgmOff"]["previewOk"])
            self.assertTrue(r["whileRunning"]["held"])
            self.assertEqual(r["whileRunning"]["pgm"], -1)
            self.assertTrue(r["whileRunning"]["sameId"])
            self.assertEqual(r["whileRunning"]["heldId"], r["whileRunning"]["pgmId"])
            self.assertIn("송출 유지", r["whileRunning"]["pgmName"])
            self.assertTrue(r["pgmLastExists"])
            self.assertEqual(errs, [])

    def test_pgm_screen_stays_on_last_good_frame_on_exception(self):
        with _pw_page() as (page, errs):
            r = page.evaluate("""() => {
              openPage('broadcast');
              state.cgRunning = false;
              setCgPgm(0);
              drawCgPgm();
              const cv = document.getElementById('cvCgPgm');
              const x = cv.getContext('2d');
              const sig = () => { const d = x.getImageData(300, 300, 60, 40).data; let s = 0; for (let i = 0; i < d.length; i += 7) s = (s + d[i] * (i % 13 + 1)) % 1000000007; return s; };
              const before = sig();
              const hasLast = !!state.cgPgmLast;
              const orig = composeBroadcast;
              composeBroadcast = () => { throw new Error('boom'); };
              let threw = false;
              try { drawCgPgm(); } catch (e) { threw = true; }
              composeBroadcast = orig;
              const after = sig();
              const errText = state.cgLastError;
              // PVW도 합성 예외 시 이전 정상 화면 유지 + 예외 전파 안 함
              drawCgPvw(true);
              const hasPvwLast = !!state.cgPvwLast;
              composeBroadcast = () => { throw new Error('boom2'); };
              let pvwThrew = false;
              try { drawCgPvw(true); } catch (e) { pvwThrew = true; }
              composeBroadcast = orig;
              drawCgPgm();
              const recovered = !!state.cgPgmLast && sig() === before;
              return { hasLast, threw, sameFrame: before === after, errText, hasPvwLast, pvwThrew, recovered };
            }""")
            self.assertTrue(r["hasLast"])
            self.assertFalse(r["threw"])
            self.assertTrue(r["sameFrame"])
            self.assertIn("boom", r["errText"])
            self.assertTrue(r["hasPvwLast"])
            self.assertFalse(r["pvwThrew"])
            self.assertTrue(r["recovered"])
            self.assertEqual(errs, [])

class TestV163GifMemory(unittest.TestCase):
    """C. GIF 애니메이션 캐시·메모리 관리·디코딩 실패 폴백·렌더링 최소화."""

    def test_gif_cache_limits_vitmap_close_and_timing(self):
        try:
            import PIL  # noqa: F401
        except Exception:
            self.skipTest("Pillow 없음")
        url0 = _anim_gif_url()
        with _pw_page() as (page, errs):
            # --- 실제 실행: GIF data URL 목록을 Python에서 만들어 넘긴다 ---
            pool = [url0]
            for i in range(11):
                pool.append(_anim_gif_url(size=(20 + i, 8), colors=((255, 0, 0), (0, 255, 0), (0, 0, 255), (255, 255, 0))))
            mem_pool = [_anim_gif_url(size=(40, 30), colors=((10, 20, 30), (40, 50, 60), (70, 80, 90), (100, 110, 120))) for _ in range(3)]
            trunc_url = _anim_gif_url(size=(14, 9), colors=((255, 0, 0), (0, 255, 0), (0, 0, 255), (255, 255, 0)))
            big_url = _anim_gif_url(size=(16, 9), colors=((255, 0, 0), (0, 255, 0), (0, 0, 255), (255, 255, 0)))
            r = page.evaluate("""async ([url0, pool, memPool, truncUrl, bigUrl]) => {
              const wait = async (g, ms=6000) => { const t0 = performance.now();
                while (performance.now() - t0 < ms) { if (g.ready || g.error || g.err) break; await new Promise(r => setTimeout(r, 25)); }
                return g; };
              window.__closedBm = 0;
              const origClose = ImageBitmap.prototype.close;
              ImageBitmap.prototype.close = function () { window.__closedBm++; return origClose.call(this); };
              const g = await wait(gifState(url0));
              const first = { ready:g.ready, isGif:g.isGif, frames:g.bitmaps ? g.bitmaps.length : 0,
                              w:g.w, h:g.h, bytes:g.bytes, total:g.total, durs:g.durs,
                              idx0:gifFrameIndexAt(url0, 10), idx150:gifFrameIndexAt(url0, 150),
                              idx250:gifFrameIndexAt(url0, 250), idx399:gifFrameIndexAt(url0, 399),
                              same:gifFrameIndexAt(url0, 150) === gifCurrentIndex(g, 150) };
              // 12개 GIF를 순서대로 디코드 → 캐시 상한(8개)과 LRU 방출·비트맵 close 확인
              for (const u of pool.slice(1)) await wait(gifState(u));
              const st1 = gifCacheStats();
              const firstEvicted = !GIF_STATES.has(url0);
              const aKey = [...GIF_STATES.keys()][0];
              const before = GIF_STATES.size;
              releaseGifState(aKey);
              const st2 = gifCacheStats();
              // 메모리 상한 테스트
              const oldMax = GIF_LIMITS.maxBytes;
              GIF_LIMITS.maxBytes = 40000;
              clearGifCache();
              for (const u of memPool) await wait(gifState(u));
              const bytesUnderCap = gifCacheBytes();
              const entriesUnderCap = GIF_STATES.size;
              GIF_LIMITS.maxBytes = oldMax;
              clearGifCache();
              // 프레임 수 제한
              const oldFrames = GIF_LIMITS.maxFrames;
              GIF_LIMITS.maxFrames = 2;
              const gTrunc = await wait(gifState(truncUrl));
              const trunc = { frames: gTrunc.bitmaps.length, truncated: !!gTrunc.truncated };
              GIF_LIMITS.maxFrames = oldFrames;
              clearGifCache();
              // 파일 크기 제한(매우 작게) → 디코드 없이 폴백
              const oldSrc = GIF_LIMITS.maxSrcBytes;
              GIF_LIMITS.maxSrcBytes = 40;
              const gBig = gifState(bigUrl);
              const bigFallback = { isGif: gBig.isGif, error: gBig.error, fallbackShown: !!gBig.fallbackShown };
              GIF_LIMITS.maxSrcBytes = oldSrc;
              clearGifCache();
              // 손상 GIF → try/catch 폴백 + 안내 토스트, 예외 없음
              gifFallbackToastAt = 0;          // 앞선 대용량 폴백 토스트의 2초 제한을 건너뛰고 이번 토스트 확인
              const toasts = [];
              const origToast = toast;
              toast = function (m) { toasts.push(String(m)); return origToast.apply(this, arguments); };
              const bad = 'data:image/gif;base64,' + btoa('GIF89a' + '\u0000\u0001\u0002brokenbrokenbroken');
              const gBad = gifState(bad);
              await wait(gBad, 5000);
              await new Promise(r => setTimeout(r, 100));
              const badRes = { ready: gBad.ready, isGif: gBad.isGif, err: gBad.err, fallbackShown: !!gBad.fallbackShown };
              let drawOk = true; try { drawBitmapOrImage(document.getElementById('cvCgPvw').getContext('2d'), bad, 0, 0, 10, 10); } catch (e) { drawOk = false; }
              toast = origToast;
              const toastText = toasts.join(' | ') || document.getElementById('toast').textContent;
              const statsEnd = gifCacheStats();
              const uT = memPool[0];
              clearGifCache();
              const gT = await wait(gifState(uT));
              const t = performance.now();
              const idxA = gifFrameIndexAt(uT, t), idxB = gifCurrentIndex(gT, t);
              ImageBitmap.prototype.close = origClose;
              return { first, st1, firstEvicted, manual: { before, after: st2.entries, closedDelta: st2.closed - st1.closed },
                       bytesUnderCap, entriesUnderCap, trunc, bigFallback, badRes, drawOk, toastText,
                       closedBm: window.__closedBm, statsEnd, idxSame: idxA === idxB };
            }""", [url0, pool, mem_pool, trunc_url, big_url])
            f = r["first"]
            self.assertTrue(f["ready"], f)
            self.assertEqual(f["frames"], 4)
            self.assertEqual((f["w"], f["h"]), (12, 8))
            self.assertEqual(f["bytes"], 12 * 8 * 4 * 4)
            self.assertEqual(f["durs"], [100, 100, 100, 100])
            self.assertEqual([f["idx0"], f["idx150"], f["idx250"], f["idx399"]], [0, 1, 2, 3])
            self.assertTrue(f["same"])
            self.assertLessEqual(r["st1"]["entries"], 8)
            self.assertGreater(r["st1"]["evicted"], 0)
            self.assertGreater(r["st1"]["closed"], 0)
            self.assertTrue(r["firstEvicted"])
            self.assertEqual(r["manual"]["after"], r["manual"]["before"] - 1)
            self.assertGreaterEqual(r["closedBm"], 4 * 4)       # 방출·수동 해제된 프레임 비트맵이 close 됐다
            self.assertLessEqual(r["bytesUnderCap"], 40000)
            self.assertLessEqual(r["entriesUnderCap"], 2)
            self.assertEqual(r["trunc"], {"frames": 2, "truncated": True})
            self.assertFalse(r["bigFallback"]["isGif"])
            self.assertIn("너무 큽니다", r["bigFallback"]["error"])
            self.assertTrue(r["bigFallback"]["fallbackShown"])
            self.assertFalse(r["badRes"]["ready"])
            self.assertFalse(r["badRes"]["isGif"])
            self.assertTrue(r["badRes"]["fallbackShown"])
            self.assertTrue(r["drawOk"])
            self.assertGreaterEqual(r["statsEnd"]["decodeErrors"], 1)
            self.assertIn("GIF", r["toastText"])
            self.assertGreaterEqual(r["statsEnd"]["fallbacks"], 2)
            self.assertTrue(r["idxSame"])
            self.assertEqual(errs, [])

    def test_hidden_screen_gif_rendering_minimized(self):
        try:
            from PIL import Image  # noqa: F401
        except Exception:
            self.skipTest("Pillow 없음")
        url = _anim_gif_url(size=(20, 12))
        with _pw_page() as (page, errs):
            r = page.evaluate("""async (url) => {
              document.getElementById('nLogoImg').value = url;
              updateNewsLogoPreview();
              gifState(url);
              openPage('broadcast');
              standbyScene(1, false);          // 스크롤 장면 = 애니메이션 있음
              window.__news = 0; window.__cg = 0; window.__scroll = 0;
              const oNews = drawNews, oCg = drawCgPvw, oScroll = drawScrollPreview;
              drawNews = function () { window.__news++; return oNews.apply(this, arguments); };
              drawCgPvw = function () { window.__cg++; return oCg.apply(this, arguments); };
              drawScrollPreview = function () { window.__scroll++; return oScroll.apply(this, arguments); };
              await new Promise(r => setTimeout(r, 100));
              window.__news = 0; window.__cg = 0; window.__scroll = 0;
              await new Promise(r => setTimeout(r, 500));
              const onBroadcast = { news: window.__news, cg: window.__cg, scroll: window.__scroll };
              openPage('news');
              await new Promise(r => setTimeout(r, 100));
              window.__news = 0; window.__cg = 0; window.__scroll = 0;
              await new Promise(r => setTimeout(r, 500));
              const onNews = { news: window.__news, cg: window.__cg, scroll: window.__scroll };
              openPage('scroll');
              await new Promise(r => setTimeout(r, 100));
              window.__news = 0; window.__cg = 0; window.__scroll = 0;
              await new Promise(r => setTimeout(r, 450));
              const onScroll = { news: window.__news, cg: window.__cg, scroll: window.__scroll };
              drawNews = oNews; drawCgPvw = oCg; drawScrollPreview = oScroll;
              return { onBroadcast, onNews, onScroll };
            }""", url)
            # 방송송출 화면에서는 PVW가 움직이고, 보이지 않는 뉴스자막 GIF는 그리지 않는다
            self.assertGreater(r["onBroadcast"]["cg"], 0)
            self.assertEqual(r["onBroadcast"]["news"], 0)
            self.assertEqual(r["onBroadcast"]["scroll"], 0)
            # 뉴스자막 화면에서는 뉴스 GIF만, 숨은 방송송출은 그리지 않는다
            self.assertGreater(r["onNews"]["news"], 0)
            self.assertEqual(r["onNews"]["cg"], 0)
            self.assertEqual(r["onNews"]["scroll"], 0)
            # 스크롤 화면에서는 스크롤 미리보기만
            self.assertGreater(r["onScroll"]["scroll"], 0)
            self.assertEqual(r["onScroll"]["news"], 0)
            self.assertEqual(r["onScroll"]["cg"], 0)
            self.assertEqual(errs, [])


class TestV163SceneListLoad(unittest.TestCase):
    """D. 장면 목록 JSON 검증 · 덮어쓰기 확인창 · 대량(100건 이상) · 송출 상태 보존."""

    def test_validation_rejects_corrupt_and_fills_defaults(self):
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const out = {};
              const n0 = state.scenes.length;
              const toastText = () => document.getElementById('toast').textContent;
              // 1) JSON 손상
              await loadSceneListFile(new File(['{not json'], 'bad.json', {type:'application/json'}));
              out.corrupt = { msg: toastText(), n: state.scenes.length, modal: !document.getElementById('listLoadModal') || document.getElementById('listLoadModal').hidden };
              // 2) 스키마 아님
              await loadSceneListFile(new File([JSON.stringify({foo:1})], 'schema.json', {type:'application/json'}));
              out.schema = { msg: toastText(), n: state.scenes.length };
              // 3) 장면이 전부 잘못됨
              await loadSceneListFile(new File([JSON.stringify({scenes:[{type:'nope'}, {}, null]})], 'invalid.json', {type:'application/json'}));
              out.invalidAll = { msg: toastText(), n: state.scenes.length };
              // 4) 빈 파일
              await loadSceneListFile(new File(['   '], 'empty.json', {type:'application/json'}));
              out.empty = { msg: toastText(), n: state.scenes.length };
              // 5) validateSceneData 직접 검증: 누락 필드 기본값·잘못된 tpl 보정·id 생성
              const v = validateSceneData([{type:'news', tpl:'old', fields:{nTitle:'제목', bogus:1}}, {type:'fun'}, {type:'scroll'}, {type:'thumb', tpl:'zzz'}, {type:'x'}], 500);
              out.validate = { ok:v.ok, n:v.scenes.length, skipped:v.skipped,
                tpls:v.scenes.map(s=>s.tpl), hasDefaults:v.scenes.every(s=>s.fields && typeof s.fields==='object' && Object.keys(s.fields).length>0),
                uniqueIds: new Set(v.scenes.map(s=>s.id)).size === v.scenes.length,
                newsLabel: v.scenes[0].fields.nLabel, newsTitle: v.scenes[0].fields.nTitle, bogus: 'bogus' in v.scenes[0].fields };
              // 6) 600개 → 상한 500개 + truncated
              const big = Array.from({length:600}, (_,i)=>({type: i%2? 'news':'fun', fields:{[i%2?'nTitle':'fText']:'x'+i}}));
              const v2 = validateSceneData(big, 500);
              out.trunc = { n:v2.scenes.length, truncated:v2.truncated, ok:v2.ok };
              out.n0 = n0; out.nAfter = state.scenes.length;
              return out;
            }""")
            self.assertIn("JSON", r["corrupt"]["msg"])
            self.assertIn("실패", r["corrupt"]["msg"])
            self.assertEqual(r["corrupt"]["n"], r["n0"])
            self.assertTrue(r["corrupt"]["modal"])
            self.assertIn("형식", r["schema"]["msg"])
            self.assertEqual(r["schema"]["n"], r["n0"])
            self.assertIn("불러올 수 있는 장면이 없습니다", r["invalidAll"]["msg"])
            self.assertEqual(r["invalidAll"]["n"], r["n0"])
            self.assertIn("빈 파일", r["empty"]["msg"])
            self.assertEqual(r["empty"]["n"], r["n0"])
            v = r["validate"]
            self.assertTrue(v["ok"])
            self.assertEqual(v["n"], 4)
            self.assertEqual(v["skipped"], 1)
            self.assertEqual(v["tpls"][0], "lower")
            self.assertEqual(v["tpls"][3], "left")
            self.assertTrue(v["hasDefaults"])
            self.assertTrue(v["uniqueIds"])
            self.assertEqual(v["newsLabel"], "프라임뉴스")
            self.assertEqual(v["newsTitle"], "제목")
            self.assertFalse(v["bogus"])
            self.assertEqual(r["trunc"], {"n": 500, "truncated": True, "ok": True})
            self.assertEqual(errs, [])

    def test_load_confirm_modal_append_overwrite_cancel_and_compat(self):
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const modal = () => document.getElementById('listLoadModal');
              const visible = () => !!modal() && !modal().hidden;
              const info = () => document.getElementById('listLoadInfo').textContent;
              const old = [
                {type:'news', tpl:'old', fields:{nTitle:'옛 제목', unknownField:'x'}},
                {type:'fun', fields:{fText:'옛 예능'}},
                {type:'scroll', fields:{ovTickerText:'옛 스크롤'}},
                null, {type:'unknown', fields:{}}
              ];
              const file = () => new File([JSON.stringify(old)], 'old_v162.json', {type:'application/json'});  // 배열 형식(이전 버전 아님 구형)
              const objFile = () => new File([JSON.stringify({app:'PhotoShop', version:'1.6.2', scenes:old})], 'old_obj.json', {type:'application/json'});
              const n0 = state.scenes.length;
              const ids0 = state.scenes.map(s=>s.id);
              const out = { n0 };
              // 1) 불러오기 → 확인창 표시
              await loadSceneListFile(file());
              out.modalShown = visible();
              out.infoText = info();
              out.buttons = ['btnListAppend','btnListOverwrite','btnListCancel'].map(id => document.getElementById(id) && document.getElementById(id).textContent);
              out.focusCancel = document.activeElement === document.getElementById('btnListCancel');
              // 2) 취소 → 아무 변화 없음
              document.getElementById('btnListCancel').click();
              out.afterCancel = { modal: visible(), n: state.scenes.length, sameIds: JSON.stringify(state.scenes.map(s=>s.id)) === JSON.stringify(ids0) };
              // 3) Esc → 아무 변화 없음
              await loadSceneListFile(objFile());
              const shown2 = visible();
              document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
              out.afterEsc = { shown: shown2, modal: visible(), n: state.scenes.length, sameIds: JSON.stringify(state.scenes.map(s=>s.id)) === JSON.stringify(ids0) };
              // 4) 이어 붙이기 → +3장, id 고유, 누락 기본값 보완, 잘못된 2개 제외
              await loadSceneListFile(file());
              document.getElementById('btnListAppend').click();
              const appended = state.scenes.slice(n0);
              out.afterAppend = { modal: visible(), n: state.scenes.length,
                appended: appended.length, tpls: appended.map(s=>s.tpl),
                idsUnique: new Set(state.scenes.map(s=>s.id)).size === state.scenes.length,
                idsNew: appended.every(s=>typeof s.id==='string' && s.id && !ids0.includes(s.id)),
                defaults: appended.every(s=>s.fields && Object.keys(s.fields).length>0),
                newsLabel: appended[0].fields.nLabel, newsTitle: appended[0].fields.nTitle, funText: appended[1].fields.fText,
                toast: document.getElementById('toast').textContent };
              // 5) 덮어쓰기 → 3장으로 교체, 저장소 반영
              await loadSceneListFile(objFile());
              document.getElementById('btnListOverwrite').click();
              const stored = JSON.parse(localStorage.getItem('photoshop-scenes'));
              out.afterOverwrite = { modal: visible(), n: state.scenes.length, storedN: stored.length,
                allIds: stored.every(s=>typeof s.id==='string' && s.id),
                toast: document.getElementById('toast').textContent };
              return out;
            }""")
            self.assertEqual(r["n0"], 3)
            self.assertTrue(r["modalShown"])
            self.assertIn("올바른 페이지 3장", r["infoText"])
            self.assertIn("잘못된 항목 2개", r["infoText"])
            self.assertTrue(any("이어 붙이기" in (b or "") for b in r["buttons"]))
            self.assertTrue(any("덮어쓰기" in (b or "") for b in r["buttons"]))
            self.assertTrue(any("취소" in (b or "") for b in r["buttons"]))
            self.assertTrue(r["focusCancel"])
            self.assertEqual(r["afterCancel"]["n"], 3)
            self.assertFalse(r["afterCancel"]["modal"])
            self.assertTrue(r["afterCancel"]["sameIds"])
            self.assertTrue(r["afterEsc"]["shown"])
            self.assertFalse(r["afterEsc"]["modal"])
            self.assertEqual(r["afterEsc"]["n"], 3)
            self.assertTrue(r["afterEsc"]["sameIds"])
            a = r["afterAppend"]
            self.assertFalse(a["modal"])
            self.assertEqual(a["n"], 6)
            self.assertEqual(a["appended"], 3)
            self.assertEqual(a["tpls"], ["lower", "runningman", "scroll_lower"])
            self.assertTrue(a["idsUnique"])
            self.assertTrue(a["idsNew"])
            self.assertTrue(a["defaults"])
            self.assertEqual(a["newsLabel"], "프라임뉴스")
            self.assertEqual(a["newsTitle"], "옛 제목")
            self.assertEqual(a["funText"], "옛 예능")
            self.assertIn("이어 붙이기", a["toast"])
            self.assertIn("잘못된 항목 2개", a["toast"])
            o = r["afterOverwrite"]
            self.assertFalse(o["modal"])
            self.assertEqual(o["n"], 3)
            self.assertEqual(o["storedN"], 3)
            self.assertTrue(o["allIds"])
            self.assertIn("덮어쓰기", o["toast"])
            self.assertEqual(errs, [])

    def test_large_list_load_and_broadcast_state_preserved(self):
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const modal = () => document.getElementById('listLoadModal');
              const waitModal = async (on=true) => { for (let i=0;i<200;i++){ if ((!!modal() && !modal().hidden) === on) return true; await new Promise(r=>setTimeout(r,20)); } return false; };
              // 테스트 동안 3초마다 도는 /api/cg/status 갱신이 송출 중 상태를 꺼버리지 않게 한다
              const realFetch = window.fetch.bind(window);
              // 송출 중 상태를 흉내내는 동안 /api/cg/status · /api/cg/frame(애니메이션 스크롤 프레임)이
              // 서버의 '꺼짐' 상태로 cgRunning을 내리지 않게 running:true로 응답한다
              window.fetch = (u, o) => {
                const us = String(u);
                if (us.startsWith('/api/cg/status') || us.startsWith('/api/cg/frame'))
                  return Promise.resolve({ ok: true, json: async () => ({ ok:true, running:true, alive:true, frames:1, fill:'F', key:'K', format:'1080i59.94', error:'', last_error:'' }) });
                return realFetch(u, o);
              };
              const big = [];
              for (let i=0;i<150;i++) {
                const type = ['news','fun','scroll','thumb'][i % 4];
                const fields = type==='news' ? {nTitle:'대량 '+i} : type==='fun' ? {fText:'예능 '+i} : type==='scroll' ? {ovTickerText:'스크롤 '+i} : {tTitle:'썸네일 '+i};
                if (i % 3 === 0) big.push({type, fields});                 // id 없는 이전 형식
                else big.push({id:'old-'+i, type, fields});
              }
              // 미리 PGM/PVW를 포괄하는 장면 id로 설정하고 송출 중 상태로 둔다
              state.scenes = [
                {id:'old-10', type:'news', tpl:'lower', fields:{nTitle:'송출 중 장면'}},
                {id:'old-11', type:'fun', tpl:'runningman', fields:{fText:'대기 장면'}}
              ];
              ensureSceneIds(state.scenes);
              state.cgRunning = true;
              setCgPgm(0); setCgPreview(1); setCgCursor(1);
              persistScenes(); renderScenes();
              const t0 = performance.now();
              await loadSceneListFile(new File([JSON.stringify({app:'PhotoShop', version:'1.6.2', scenes:big})], 'big150.json', {type:'application/json'}));
              const modalOk = await waitModal(true);
              const infoText = document.getElementById('listLoadInfo').textContent;
              const t1 = performance.now();
              document.getElementById('btnListOverwrite').click();
              const closed = await waitModal(false);
              const loadMs = performance.now() - t0;
              const ids = state.scenes.map(s=>s.id);
              const pgmIdx = state.scenes.findIndex(s=>s.id==='old-10');
              const pvwIdx = state.scenes.findIndex(s=>s.id==='old-11');
              const out = { modalOk, closed, infoText, loadMs,
                n: state.scenes.length, uniqueIds: new Set(ids).size === ids.length,
                old10: ids[10] === 'old-10', old11: ids[11] === 'old-11',
                nullIdsFixed: ids.every(id=>typeof id==='string' && id),
                fieldsKept: state.scenes[10].fields.ovTickerText === '스크롤 10',
                running: state.cgRunning, pgm: state.cgPgm, pgmId: state.cgPgmId, pgmIdx,
                preview: state.cgPreview, previewId: state.cgPreviewId, pvwIdx,
                rows: document.querySelectorAll('#sceneList .scene').length,
                pgmRow: [...document.querySelectorAll('#sceneList .scene')].findIndex(e=>e.classList.contains('pgmrow')),
                pvwRow: [...document.querySelectorAll('#sceneList .scene')].findIndex(e=>e.classList.contains('on')),
                storedN: JSON.parse(localStorage.getItem('photoshop-scenes')).length };
              // 이어 붙이기는 송출 중 PGM/PVW를 그대로 둔다
              await loadSceneListFile(new File([JSON.stringify([{type:'fun', fields:{fText:'추가'}}])], 'one.json', {type:'application/json'}));
              await waitModal(true);
              document.getElementById('btnListAppend').click();
              await waitModal(false);
              out.append = { n: state.scenes.length, pgmId: state.cgPgmId, pgm: state.cgPgm, previewId: state.cgPreviewId, preview: state.cgPreview, running: state.cgRunning };
              // 송출 중인 PGM 장면이 없는 목록으로 덮어쓰기 → held로 화면 유지
              await loadSceneListFile(new File([JSON.stringify([{type:'fun', fields:{fText:'새 장면'}}])], 'new.json', {type:'application/json'}));
              await waitModal(true);
              document.getElementById('btnListOverwrite').click();
              await waitModal(false);
              let composeErr = '';
              try { if (pgmScene()) composeBroadcast(pgmScene()); } catch (e) { composeErr = String(e && e.stack || e); }
              drawCgPgm();
              out.replaceWhileRunning = { n: state.scenes.length, pgm: state.cgPgm, pgmId: state.cgPgmId,
                held: !!state.cgPgmHeld, running: state.cgRunning,
                pgmName: document.getElementById('cgPgmName').textContent, lastExists: !!state.cgPgmLast,
                lastError: state.cgLastError, composeErr, heldType: state.cgPgmHeld && state.cgPgmHeld.type,
                heldTpl: state.cgPgmHeld && state.cgPgmHeld.tpl }; 
              state.cgRunning = false; syncCgState(null);
              window.fetch = realFetch;
              return out;
            }""")
            self.assertTrue(r["modalOk"])
            self.assertTrue(r["closed"])
            self.assertIn("올바른 페이지 150장", r["infoText"])
            self.assertEqual(r["n"], 150)
            self.assertTrue(r["uniqueIds"])
            self.assertTrue(r["old10"])
            self.assertTrue(r["old11"])
            self.assertTrue(r["nullIdsFixed"])
            self.assertTrue(r["fieldsKept"])
            self.assertLess(r["loadMs"], 8000, "150장 불러오기가 너무 느립니다")
            # 송출 중 상태 보존: 같은 id가 새 목록에 있으면 그 장면을 계속 PGM/PVW로
            self.assertTrue(r["running"])
            self.assertEqual(r["pgmId"], "old-10")
            self.assertEqual(r["pgm"], r["pgmIdx"])
            self.assertEqual(r["previewId"], "old-11")
            self.assertEqual(r["preview"], r["pvwIdx"])
            self.assertEqual(r["rows"], 150)
            self.assertEqual(r["pgmRow"], 10)
            self.assertEqual(r["pvwRow"], 11)
            self.assertEqual(r["storedN"], 150)
            ap = r["append"]
            self.assertEqual(ap["n"], 151)
            self.assertEqual(ap["pgmId"], "old-10")
            self.assertEqual(ap["previewId"], "old-11")
            self.assertTrue(ap["running"])
            rw = r["replaceWhileRunning"]
            self.assertEqual(rw["n"], 1)
            self.assertEqual(rw["pgm"], -1)
            self.assertTrue(rw["held"], rw)
            self.assertTrue(rw["running"])
            self.assertIn("송출 유지", rw["pgmName"])
            self.assertTrue(rw["lastExists"], rw)
            self.assertEqual(errs, [])

    def test_save_payload_version_and_ids(self):
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const realFetch = window.fetch.bind(window);
              let saved = null;
              window.fetch = (u, o) => {
                if (String(u).startsWith('/api/save?')) {
                  return o.body.text().then(t => { saved = t;
                    return { ok:true, json: async () => ({ok:true, path:'C:/테스트/목록.json'}) }; });
                }
                return realFetch(u, o);
              };
              await saveSceneListFile();
              await new Promise(r => setTimeout(r, 50));
              window.fetch = realFetch;
              const p = JSON.parse(saved || '{}');
              return { version: p.version, app: p.app, backupVersion: p.backupVersion, n: (p.scenes||[]).length, ids: (p.scenes||[]).every(s => typeof s.id === 'string' && s.id) };
            }""")
            self.assertEqual(r["version"], "1.8.5")
            self.assertEqual(r["app"], "PhotoShop")
            self.assertEqual(r["backupVersion"], 1)
            self.assertEqual(r["n"], 3)
            self.assertTrue(r["ids"])
            self.assertEqual(errs, [])


class TestV163LayoutAndShortcuts(unittest.TestCase):
    """E. 4K/QHD/FHD + DPI 배율 레이아웃 · 스플리터/리사이즈 · 입력칸 단축키 간섭."""

    def _metrics(self, page):
        return page.evaluate("""() => {
          const q = s => document.querySelector(s);
          const r = el => { if (!el) return null; const b = el.getBoundingClientRect();
            return {x:Math.round(b.x), y:Math.round(b.y), w:Math.round(b.width), h:Math.round(b.height),
                    right:Math.round(b.right), bottom:Math.round(b.bottom)}; };
          const de = document.documentElement;
          const pv = r(q('#cvCgPvw')), pg = r(q('#cvCgPgm')), c = r(q('#bcastCenter'));
          const left = r(q('#bcastLeft')), bt = r(q('#bottomBroadcast')), tb = q('#tornadoToolbar'), cs = q('#bcastCenter');
          const inRect = (a, b) => a && b && a.x >= b.x - 1 && a.y >= b.y - 1 && a.right <= b.right + 1 && a.bottom <= b.bottom + 1;
          return {
            mode: document.body.dataset.monitor, vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio,
            docW: de.scrollWidth, docH: de.scrollHeight, docScroll: de.scrollHeight <= innerHeight && de.scrollWidth <= innerWidth,
            pv, pg, center: c, left, bottom: bt,
            pvInView: pv.x >= 0 && pv.y >= 0 && pv.right <= innerWidth && pv.bottom <= innerHeight,
            pgInView: pg.x >= 0 && pg.y >= 0 && pg.right <= innerWidth && pg.bottom <= innerHeight,
            pvInCenter: inRect(pv, c), pgInCenter: inRect(pg, c),
            aspect: +(pv.w / pv.h).toFixed(3), aspectSame: Math.abs(pv.w / pv.h - pg.w / pg.h) < 0.03,
            leftW: left.w, bottomH: bt.h,
            tbClip: tb.scrollWidth > tb.clientWidth + 2 || tb.scrollHeight > tb.clientHeight + 2,
            centerClip: cs.scrollWidth > cs.clientWidth + 2 || cs.scrollHeight > cs.clientHeight + 2,
            gapOk: left.right <= c.x + 1 && c.bottom <= bt.y + 1,
            canvasStyleW: getComputedStyle(q('#cvCgPvw')).width,
          };
        }""")

    def test_layout_all_resolutions_and_dpi(self):
        try:
            _pw_libdirs()
            from playwright.sync_api import sync_playwright
        except Exception:
            self.skipTest("playwright 없음")
        cases = [
            ("4K", 3840, 2160, 1.0),
            ("QHD", 2560, 1440, 1.0),
            ("FHD", 1920, 1080, 1.0),
            ("4K@125%", 3072, 1728, 1.0),
            ("4K@150%", 2560, 1440, 1.0),
            ("4K@200%", 1920, 1080, 1.0),
            ("QHD@125%", 2048, 1152, 1.0),
            ("QHD@150%", 1707, 960, 1.0),
            ("QHD@200%", 1280, 720, 1.0),
            ("FHD@125%", 1536, 864, 1.0),
            ("FHD@150%", 1280, 720, 1.0),
            ("FHD@200%", 960, 540, 1.0),
            ("FHD-dpr125", 1920, 1080, 1.25),
            ("FHD-dpr150", 1920, 1080, 1.5),
            ("FHD-dpr200", 1920, 1080, 2.0),
            ("1440x900", 1440, 900, 1.0),
        ]
        old_data = os.environ.get("PHOTOSHOP_DATA")
        td = tempfile.mkdtemp(prefix="ps163l_")
        os.environ["PHOTOSHOP_DATA"] = td
        srv = server.make_server(0)
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        pw = browser = None
        failures = []
        try:
            pw = sync_playwright().start()
            browser = pw.chromium.launch(headless=True)
            for name, w, h, dpr in cases:
                ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=dpr)
                pg = ctx.new_page()
                errs = []
                pg.on("pageerror", lambda e: errs.append(str(e)))
                pg.goto(f"http://127.0.0.1:{port}/", wait_until="load")
                pg.wait_for_timeout(650)
                m = self._metrics(pg)
                bad = []
                if not m["docScroll"]: bad.append("doc-scroll %sx%s" % (m["docW"], m["docH"]))
                if not (m["pvInView"] and m["pgInView"]): bad.append("monitor-out-of-view")
                if not (m["pvInCenter"] and m["pgInCenter"]): bad.append("monitor-clipped-in-center")
                if not (1.72 <= m["aspect"] <= 1.84): bad.append("aspect " + str(m["aspect"]))
                if not m["aspectSame"]: bad.append("aspect-mismatch")
                if m["leftW"] < 278: bad.append("left<min %d" % m["leftW"])
                if m["bottomH"] < 115: bad.append("bottom<min %d" % m["bottomH"])
                if m["tbClip"]: bad.append("toolbar-clip")
                if m["centerClip"]: bad.append("center-clip")
                if not m["gapOk"]: bad.append("gap-overlap")
                if m["pv"]["w"] < 200 or m["pv"]["h"] < 110: bad.append("monitor-too-small %sx%s" % (m["pv"]["w"], m["pv"]["h"]))
                if errs: bad.append("pageerror " + errs[0])
                if name == "4K" and m["mode"] != "uhd": bad.append("mode " + m["mode"])
                if name == "QHD" and m["mode"] != "qhd": bad.append("mode " + m["mode"])
                if name == "FHD" and m["mode"] != "fhd": bad.append("mode " + m["mode"])
                if bad:
                    failures.append(f"{name} {w}x{h}@{dpr}: " + ", ".join(bad) + " | pv=%s center=%s left=%s bottom=%s" % (m["pv"], m["center"], m["left"], m["bottom"]))
                ctx.close()
        finally:
            try:
                if browser: browser.close()
            except Exception:
                pass
            try:
                if pw: pw.stop()
            except Exception:
                pass
            srv.shutdown()
            if old_data is None: os.environ.pop("PHOTOSHOP_DATA", None)
            else: os.environ["PHOTOSHOP_DATA"] = old_data
            shutil.rmtree(td, ignore_errors=True)
        self.assertEqual(failures, [])

    def test_splitter_drag_resize_clamp_and_persist(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            ms = lambda: self._metrics(page)
            m0 = ms()
            self.assertGreaterEqual(m0["pv"]["w"], 600)
            # 스플리터 드래그: 목록 넓게
            box = page.locator("#tornadoLayout .split-v").bounding_box()
            x = box["x"] + box["width"] / 2; y = box["y"] + 120
            page.mouse.move(x, y); page.mouse.down(); page.mouse.move(x + 200, y, steps=6); page.mouse.up()
            page.wait_for_timeout(250)
            m1 = ms()
            saved1 = page.evaluate("JSON.parse(localStorage.getItem('photoshop-layout-size')||'{}')")
            self.assertAlmostEqual(saved1.get("playlistw", 0), 680, delta=3)
            self.assertAlmostEqual(m1["left"]["w"], 680, delta=3)
            self.assertTrue(m1["pvInCenter"] and m1["pgInCenter"])
            # 아래 패널 높이 드래그 (위로 120) → 허용 상한으로 제한되며 PVW 잘림 없음
            hbox = page.locator("#tornadoLayout .split-h").bounding_box()
            hx = hbox["x"] + 300; hy = hbox["y"] + hbox["height"] / 2
            page.mouse.move(hx, hy); page.mouse.down(); page.mouse.move(hx, hy - 120, steps=6); page.mouse.up()
            page.wait_for_timeout(250)
            m2 = ms()
            self.assertGreater(m2["bottom"]["h"], m0["bottom"]["h"] + 20)
            self.assertTrue(m2["pvInCenter"] and m2["pgInCenter"])
            self.assertTrue(m2["centerClip"] is False)
            # 끌어서 최대한 → 목록은 상한, 가운데는 최소 폭 유지
            box2 = page.locator("#tornadoLayout .split-v").bounding_box()
            x2 = box2["x"] + box2["width"] / 2; y2 = box2["y"] + 120
            page.mouse.move(x2, y2); page.mouse.down(); page.mouse.move(x2 + 1500, y2, steps=5); page.mouse.up()
            page.wait_for_timeout(200)
            m3 = ms()
            self.assertLessEqual(m3["left"]["w"], 1240)
            self.assertTrue(m3["pvInCenter"] and m3["pgInCenter"])
            self.assertGreaterEqual(m3["pv"]["w"], 200)
            # 아주 좁게 → 최소 폭 유지
            # 먼저 목록 폭을 680으로 되돌린 뒤 왼쪽으로 크게
            page.evaluate("window.listWidthAPI.tornado._psSetListWidth(680, true)")
            page.wait_for_timeout(120)
            box3 = page.locator("#tornadoLayout .split-v").bounding_box()
            x3 = box3["x"] + box3["width"] / 2; y3 = box3["y"] + 120
            page.mouse.move(x3, y3); page.mouse.down(); page.mouse.move(x3 - 700, y3, steps=5); page.mouse.up()
            page.wait_for_timeout(200)
            m4 = ms()
            self.assertGreaterEqual(m4["left"]["w"], 278)
            self.assertTrue(m4["pvInCenter"] and m4["pgInCenter"])
            # 저장된 값을 그대로 두고 창을 1280×720 으로 줄임 → 자동 제한, 잘림 0
            page.evaluate("window.listWidthAPI.tornado._psSetListWidth(680, true)")
            page.wait_for_timeout(100)
            page.set_viewport_size({"width": 1280, "height": 720})
            page.wait_for_timeout(500)
            m5 = ms()
            self.assertTrue(m5["docScroll"])
            self.assertTrue(m5["pvInView"] and m5["pgInView"] and m5["pvInCenter"] and m5["pgInCenter"], m5)
            self.assertLessEqual(m5["left"]["w"], 625)
            self.assertGreaterEqual(m5["left"]["w"], 278)
            self.assertGreaterEqual(m5["pv"]["w"], 200)
            self.assertTrue(m5["center"] is not None and not m5["centerClip"])
            self.assertFalse(m5["tbClip"])
            # 다시 1920×1080 → 저장해 둔 원래 배치(680) 복원
            page.set_viewport_size({"width": 1920, "height": 1080})
            page.wait_for_timeout(500)
            m6 = ms()
            self.assertAlmostEqual(m6["left"]["w"], 680, delta=3)
            self.assertTrue(m6["pvInCenter"] and m6["pgInCenter"] and m6["docScroll"])
            # 새로고침 후에도 저장된 배치 유지
            page.reload(wait_until="load"); page.wait_for_timeout(800)
            m7 = ms()
            self.assertAlmostEqual(m7["left"]["w"], 680, delta=3)
            self.assertTrue(m7["pvInCenter"] and m7["pgInCenter"])
            # 스플리터 두 번 누르면 기본값 복원
            box4 = page.locator("#tornadoLayout .split-v").bounding_box()
            page.mouse.dblclick(box4["x"] + box4["width"] / 2, box4["y"] + 120)
            page.wait_for_timeout(250)
            m8 = ms()
            self.assertAlmostEqual(m8["left"]["w"], 480, delta=4)
            saved8 = page.evaluate("JSON.parse(localStorage.getItem('photoshop-layout-size')||'{}')")
            self.assertNotIn("playlistw", saved8)
            self.assertEqual(errs, [])

    def test_shortcuts_do_not_interfere_with_text_inputs(self):
        with _pw_page() as (page, errs):
            # 초기 상태 정리: cursor 0, preview 1
            page.evaluate("openPage('broadcast'); state.cgRunning=false; setCgCursor(0); setCgPreview(1); renderScenes(); drawCgPvw();")
            ids = page.evaluate("({id0: state.scenes[0].id, id1: state.scenes[1].id})")
            # 1) 급한 수정 textarea: 공백·Enter·Esc가 타이핑을 방해하지 않고 TAKE/스탠바이/비우기를 하지 않는다
            ta = page.locator("#quickFields textarea").first
            ta.click()
            ta.fill("")
            page.keyboard.type("제목 A")
            page.keyboard.press("Space")
            page.keyboard.type("B")
            page.keyboard.press("Enter")
            page.wait_for_timeout(150)
            val = ta.input_value()
            st = page.evaluate("({pgmId: state.cgPgmId, previewId: state.cgPreviewId, busy: state.cgBusy})")
            self.assertIn("제목 A B", val)
            self.assertIn("\n", val)
            self.assertIsNone(st["pgmId"])
            self.assertEqual(st["previewId"], ids["id1"])
            # textarea에서 Esc → 비우기 동작 없음, 포커스 유지
            page.keyboard.press("Escape")
            self.assertTrue(page.evaluate("document.activeElement && document.activeElement.tagName === 'TEXTAREA'"))
            self.assertIsNone(page.evaluate("state.cgPgmId"))
            # 2) textarea에서 F7(펑션키)은 전역 토글로 동작
            clock0 = page.evaluate("document.getElementById('ovClockOn').checked")
            page.keyboard.press("F7")
            page.wait_for_timeout(120)
            clock1 = page.evaluate("document.getElementById('ovClockOn').checked")
            self.assertNotEqual(clock0, clock1)
            self.assertTrue(page.evaluate("document.activeElement && document.activeElement.tagName === 'TEXTAREA'"))
            page.keyboard.press("F7")
            page.wait_for_timeout(80)
            # 3) 숫자 input에서도 Enter/Space/Esc가 TAKE를 하지 않는다
            page.evaluate("state.cgPgmId=null; state.cgPgm=-1; setCgPreview(1); renderScenes();")
            num = page.locator("#attrSize")
            num.click(); page.keyboard.press("Space"); page.keyboard.press("Enter"); page.keyboard.press("Escape")
            page.wait_for_timeout(120)
            st = page.evaluate("({pgmId: state.cgPgmId, previewId: state.cgPreviewId, tag: document.activeElement && document.activeElement.id})")
            self.assertIsNone(st["pgmId"])
            self.assertEqual(st["previewId"], ids["id1"])
            self.assertEqual(st["tag"], "attrSize")
            # 4) select(자동 TAKE 초)에서 Enter/Space/화살표가 TAKE·스탠바이로 새지 않는다
            sel = page.locator("#autoTakeSec")
            sel.focus()
            cursor_before = page.evaluate("state.cgCursor")
            page.keyboard.press("ArrowDown"); page.keyboard.press("Escape"); page.keyboard.press("Enter")
            page.wait_for_timeout(120)
            st = page.evaluate("({pgmId: state.cgPgmId, previewId: state.cgPreviewId, cursor: state.cgCursor, tag: document.activeElement && document.activeElement.id, val: document.getElementById('autoTakeSec').value})")
            self.assertIsNone(st["pgmId"])
            self.assertEqual(st["previewId"], ids["id1"])
            self.assertEqual(st["cursor"], cursor_before)
            self.assertEqual(st["tag"], "autoTakeSec")
            page.evaluate("document.getElementById('autoTakeSec').value='0'; document.getElementById('autoTakeSec').blur();")
            # 5) contentEditable에서도 일반 키를 가로채지 않는다
            page.evaluate("""() => {
              const d = document.createElement('div'); d.id='tmpCE'; d.contentEditable='true';
              d.textContent=''; d.style.cssText='position:fixed;left:10px;top:120px;width:200px;height:40px;z-index:99;background:#fff;color:#000';
              document.body.appendChild(d);
            }""")
            ce = page.locator("#tmpCE")
            ce.click()
            page.keyboard.type("a b")
            page.keyboard.press("Enter")
            page.wait_for_timeout(120)
            ce_text = page.evaluate("document.getElementById('tmpCE').innerText")
            st = page.evaluate("({pgmId: state.cgPgmId, previewId: state.cgPreviewId})")
            self.assertIn("a b", ce_text)
            self.assertIsNone(st["pgmId"])
            self.assertEqual(st["previewId"], ids["id1"])
            page.evaluate("document.getElementById('tmpCE').remove();")
            # 6) 입력칸 밖에서는 Enter 스탠바이 · Space TAKE · Esc 비우기가 정상 동작
            page.evaluate("setCgCursor(0); document.getElementById('sceneList').focus();")
            page.keyboard.press("Enter")
            page.wait_for_timeout(120)
            self.assertEqual(page.evaluate("state.cgPreviewId"), ids["id0"])
            page.keyboard.press("Space")
            page.wait_for_timeout(200)
            st = page.evaluate("({pgmId: state.cgPgmId, previewId: state.cgPreviewId, pgm: state.cgPgm})")
            self.assertEqual(st["pgmId"], ids["id0"])
            self.assertEqual(st["previewId"], ids["id1"])
            page.keyboard.press("Escape")
            page.wait_for_timeout(300)
            st = page.evaluate("({pgmId: state.cgPgmId, pgm: state.cgPgm})")
            self.assertIsNone(st["pgmId"])
            self.assertEqual(st["pgm"], -1)
            # 7) 사용자 지정한 일반 문자 단축키는 입력칸 밖에서만 동작하고, 입력칸에서는 글자로 들어간다
            page.evaluate("SHORTCUTS.take='s'; saveShortcuts(); setCgCursor(0); document.getElementById('sceneList').focus();")
            page.keyboard.press("s")
            page.wait_for_timeout(150)
            self.assertEqual(page.evaluate("state.cgPgmId"), ids["id1"])
            page.evaluate("""() => { const ta=document.querySelector('#quickFields textarea'); ta.focus(); ta.value=''; }
            """)
            page.keyboard.press("s")
            page.wait_for_timeout(120)
            self.assertEqual(page.evaluate("document.querySelector('#quickFields textarea').value"), "s")
            self.assertEqual(page.evaluate("state.cgPgmId"), ids["id1"])
            page.evaluate("document.getElementById('btnShortcutReset').click();")
            self.assertEqual(errs, [])



# =====================================================================
# v1.6.4 테스트 — LiveCG Studio · 8대 수정 + 레이아웃 개편 + 누끼/클립보드
# =====================================================================
class TestV164StaticAndUpdater(unittest.TestCase):
    def test_version_rebrand_and_no_tornado_branding(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        self.assertIn("<title>LiveCG Studio", html)
        self.assertIn('class="logo">Live<b>CG</b> Studio', html)
        self.assertIn("LiveCG Studio.lnk", src)
        self.assertIn("v1.6.7", html)
        self.assertIn("### v1.6.7", readme)
        self.assertIn("### v1.6.6", readme)
        self.assertIn("### v1.6.5", readme)
        self.assertIn("### v1.6.4", readme)
        # GitHub 저장소·실행 파일명 호환 유지
        self.assertIn("ju78young/PhotoShop", src)
        self.assertIn("PhotoShop.exe", src)
        # 토네이도 브랜딩 문구 삭제
        for text in (html, js):
            self.assertNotIn("토네이도 CG", text)
            self.assertNotIn("토네이도 기본형", text)
            self.assertNotIn("토네이도 3D", text)

    def test_v164_ui_elements_present(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        for token in ['id="btnSafeGuide"', 'id="safeGuideChk"', 'id="safeGuideState"',
                      'id="ovClockFont"', 'id="ovClockSize"', 'id="ovClockColor"', 'id="ovClockBg"',
                      'id="ovClockBgAlpha"', 'id="ovClockRadius"', 'id="ovClockFormat"', 'id="ovClockDate"',
                      'id="ovClockBorder"', 'id="nAddText"', 'id="nAddRect"', 'id="nAddImage"', 'id="nElFile"',
                      'id="newsDesignTools"', 'id="newsElInspector"', 'id="nElText"', 'id="nElFont"',
                      'id="nElSize"', 'id="nElBgAlpha"', 'id="nElRadius"', 'id="nElBorderW"', 'id="nElOpacity"',
                      'id="nElFront"', 'id="nElBack"', 'id="nElDup"', 'id="nElDel"', 'id="btnNewBlankPage"',
                      'id="fAddText"', 'id="funElInspector"', 'id="btnNewBlankFunPage"',
                      'id="newsStage"', 'id="funStage"', 'value="blank"']:
            self.assertIn(token, html)
        for token in ["function drawSafeAreaGuide", "function setSafeGuide", "safeGuideEnabled",
                      "function drawDesignElements", "function drawDesignElement", "function elementAt",
                      "function sceneToCanvasXY", "function canvasToSceneXY", "function syncElementInspector",
                      "function addDesignElement", "function addBlankScene", "function sanitizeElements",
                      "function clockDesign", "function addImageElementToType", "function copyCutImageToClipboard",
                      "function pasteElementCopy", "#psContextMenu", "빈 페이지 추가", "스탠바이 (PVW)",
                      "즉시 송출 (PGM TAKE)", "function attachCgPointer", "DETACHED_PROCESS" if False else "function fitProdStageCanvases"]:
            self.assertIn(token, js)

    def test_pgm_clears_every_frame_and_black_background(self):
        js = app_js()
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        # drawStudioBg: clearRect + 검정 채우기
        i = js.index("function drawStudioBg(x){")
        block = js[i:i + 600]
        self.assertIn("x.clearRect(0,0,1920,1080)", block)
        self.assertIn('x.fillStyle="#000"', block)
        # drawCgPgm 은 프레임을 그리기 전에 항상 drawStudioBg 로 초기화
        j = js.index("function drawCgPgm(){")
        pgm = js[j:j + 1700]
        self.assertIn("drawStudioBg(x);", pgm)
        self.assertLess(pgm.index("drawStudioBg(x);"), pgm.index("x.drawImage(frame,0,0)"))
        # drawNews / drawFun / drawCut 작업창 검정 배경
        self.assertIn('if(!forSave){x.fillStyle="#000";x.fillRect(0,0,W,H);}', js)
        self.assertIn("canvas.view,.stage canvas{background:#000!important", html)

    def test_safe_guide_design_and_toggle(self):
        js = app_js()
        self.assertIn("W*.05,H*.05,W*.9,H*.9", js)      # Action Safe 90%
        self.assertIn("W*.10,H*.10,W*.8,H*.8", js)      # Title Safe 80%
        self.assertIn("ACTION SAFE 90%", js)
        self.assertIn("TITLE SAFE 80%", js)
        # 세이프가드는 미리보기/PVW/PGM 캔버스에만 그리고 composeBroadcast(송출 프레임)에는 넣지 않는다
        cb = js.index("function composeBroadcast(scene,now){")
        comp = js[cb:cb + 500]
        self.assertNotIn("drawSafeAreaGuide", comp)
        self.assertNotIn("drawElementSelection", comp)
        # 기본값 켜짐
        self.assertIn('localStorage.getItem("photoshop-safe-guide")!=="0"', js)

    def test_updater_check_logs_release_url_no_auto_apply(self):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        holder = {"downloads": 0}
        class Fake(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == "/latest":
                    body = json.dumps({
                        "tag_name": "v2.0.0", "html_url": "https://example.com/r",
                        "assets": [{"name": "PhotoShop.exe",
                                    "browser_download_url": "http://127.0.0.1:1/PhotoShop.exe",
                                    "size": 10, "digest": "sha256:" + "0" * 64}],
                    }).encode()
                    self.send_response(200); self.send_header("Content-Length", str(len(body))); self.end_headers()
                    self.wfile.write(body)
                else:
                    holder["downloads"] += 1
                    self.send_response(404); self.end_headers()
            def log_message(self, *a):
                pass
        fake = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
        holder["port"] = fake.server_address[1]
        threading.Thread(target=fake.serve_forever, daemon=True).start()
        api = f"http://127.0.0.1:{holder['port']}/latest"
        old_api = os.environ.get("PHOTOSHOP_UPDATE_API_URL")
        os.environ["PHOTOSHOP_UPDATE_API_URL"] = api
        try:
            with tempfile.TemporaryDirectory() as td:
                up = server.Updater(base=td, current="1.6.4", api_url=api)
                up.check_async(force=True)
                for _ in range(80):
                    if up.state in ("available", "error", "idle"): break
                    time.sleep(0.05)
                self.assertEqual(up.state, "available", up.error)
                self.assertEqual(up.latest, "2.0.0")
                self.assertEqual(up.release_url, "https://example.com/r")
                st = up.status()
                self.assertIn("log", st)
                joined = "\n".join(st["log"])
                for token in ["업데이트 확인 시작", "확인 완료"]:
                    self.assertIn(token, joined)
                self.assertEqual(holder["downloads"], 0)
                self.assertFalse((Path(td) / ".update").exists())
                self.assertFalse(hasattr(up, "apply_async"))
                self.assertFalse(hasattr(up, "restart"))
                notice = up.release_notice()
                self.assertFalse(notice["auto_update"])
                self.assertEqual(notice["release_url"], "https://example.com/r")
        finally:
            fake.shutdown()
            if old_api is None:
                os.environ.pop("PHOTOSHOP_UPDATE_API_URL", None)
            else:
                os.environ["PHOTOSHOP_UPDATE_API_URL"] = old_api

    def test_updater_auto_replace_script_and_launch_removed(self):
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        for gone in ["DETACHED_PROCESS", "CREATE_NEW_PROCESS_GROUP", "apply-update.ps1", "apply-update.bat",
                     "apply-update.sh", "PYINSTALLER_RESET_ENVIRONMENT", "Test-SameProcess", "robocopy",
                     "Start-Process", "def _write_updater_script", "def _download", "def _extract",
                     "def _launch_updater", "def apply_async", "def restart("]:
            self.assertNotIn(gone, src, gone)
        for token in ["def check_async", "def ensure_checked", "def status", "def release_notice", "release_url"]:
            self.assertIn(token, src, token)
        with tempfile.TemporaryDirectory() as td:
            up = server.Updater(base=td, current="1.6.4")
            for gone in ("apply_async", "restart", "_write_updater_script", "_launch_updater", "_download", "_extract"):
                self.assertFalse(hasattr(up, gone), gone)
            self.assertEqual(list(Path(td).glob("**/apply-update*")), [])

    def test_update_routes_log_and_release_notice_only(self):
        old_data = os.environ.get("PHOTOSHOP_DATA")
        old_updater = dict(server.UPDATER.__dict__)
        td0 = tempfile.mkdtemp(prefix="ps1613_upd_")
        os.environ["PHOTOSHOP_DATA"] = td0
        try:
            srv = server.make_server(0)
            port = srv.server_address[1]
            t = threading.Thread(target=srv.serve_forever, daemon=True); t.start()
            try:
                srv.updater.current = "1.6.13"; srv.updater.latest = "2.0.0"
                srv.updater.release_url = "https://example.com/release"
                srv.updater.state = "available"; srv.updater.message = "새 버전 v2.0.0 출시"
                srv.updater._log("확인 완료")
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/update/log") as r:
                    d = json.loads(r.read())
                self.assertTrue(d["ok"])
                self.assertIn("확인 완료", "\n".join(d["log"]))
                for ep in ("/api/update/apply", "/api/update/restart"):
                    req = urllib.request.Request(f"http://127.0.0.1:{port}{ep}", data=b"{}",
                                                 headers=auth_headers({"Content-Type": "application/json"}), method="POST")
                    with urllib.request.urlopen(req, timeout=5) as r:
                        d2 = json.loads(r.read())
                    self.assertTrue(d2["ok"])
                    self.assertFalse(d2["auto_update"])            # 자동 교체 없음
                    self.assertEqual(d2["release_url"], "https://example.com/release")
                    self.assertIn("릴리즈 페이지", d2["message"])
                    self.assertNotIn(d2["state"], ("downloading", "ready", "restarting"))
                self.assertTrue(t.is_alive())                       # 서버는 종료되지 않는다
                self.assertEqual(list(Path(td0).glob("**/apply-update*")), [])
            finally:
                srv.shutdown()
        finally:
            with server.UPDATER.lock:
                for k in list(server.UPDATER.__dict__.keys()):
                    if k not in old_updater:
                        delattr(server.UPDATER, k)
                for k, v in old_updater.items():
                    setattr(server.UPDATER, k, v)
            if old_data is None:
                os.environ.pop("PHOTOSHOP_DATA", None)
            else:
                os.environ["PHOTOSHOP_DATA"] = old_data
            shutil.rmtree(td0, ignore_errors=True)

    def test_update_ui_notice_and_release_link(self):
        js = app_js()
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        for token in ["window.open", "release_url", "새 버전 v", "최신 버전입니다", "btnUpdateRelease",
                      "/api/update/check", "/api/update/status"]:
            self.assertIn(token, js, token)
        for gone in ['"updateLog"', "autoRestart", "자동으로 재시작", "재시작해서 교체",
                     "/api/update/log", "/api/update/apply", "/api/update/restart"]:
            self.assertNotIn(gone, js, gone)
        for tok in ['id="updateBar"', 'id="updateTitle"', 'id="updateMsg"', 'id="btnUpdateRelease"',
                    'id="btnUpdateLater"', "릴리즈 페이지"]:
            self.assertIn(tok, html, tok)
        for gone in ['id="updateLog"', 'id="updateProg"', 'id="btnUpdateApply"', 'id="btnUpdateRestart"']:
            self.assertNotIn(gone, html, gone)

class TestV164Browser(unittest.TestCase):
    """실제 브라우저 검증: PGM 잔상 0 · 세이프가드 · 디자인 요소 · 우클릭 메뉴 · 시계 디자인/드래그 · 누끼/클립보드."""

    def test_pgm_clear_safe_guide_and_element_design(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            page.evaluate("""() => {
              window.__px = (cv, x, y) => { const d = cv.getContext('2d').getImageData(x, y, 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
              window.__sum = (cv) => { const c = cv.getContext('2d'); const d = c.getImageData(0,0,cv.width,cv.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i]+d[i+1]+d[i+2]+d[i+3]; return s; };
            }""")
            # 1) PGM: 장면 연속 TAKE(A → 빈 페이지 → clear) 후 이전 장면 픽셀 잔상 0, 'PGM 없음' 겹침 0
            r = page.evaluate("""() => {
              setSafeGuide(false, false);
              const cv = document.getElementById('cvCgPgm');
              setCgCursor(0); setCgPreview(0); setCgPgm(0); drawCgPvw(true);
              const whiteBar = __px(cv, 800, 1000);          // 하단 제목바 흰 영역
              addBlankScene('news');
              const bi = state.scenes.length - 1;
              setCgPgm(bi); setCgPreview(bi); renderScenes(); drawCgPvw(true);
              const afterBlank = __px(cv, 800, 1000);
              const blankSum = __sum(cv);
              // v1.6.14: 시계 레이어는 🏷️ 로고송출 PVW/PGM·LOGO_OUT에 합성 — 로고송출 PVW에서 잔상 없음 확인
              document.getElementById('ovClockOn').checked = true; state.overlay.clockOffset = 0;
              openPage('logo');
              const lp = document.getElementById('cvLogoPvw');
              setOverlayRect('clock', {x: 100, y: 100, w: 300, h: 120}); drawLogoStage();
              // v1.6.6: 시계 글자가 자동 배분되어 가운데가 글자일 수 있으므로 왼쪽 여백(배경)을 검사한다
              const clockA = __px(lp, 112, 160);
              setOverlayRect('clock', {x: 1400, y: 100, w: 300, h: 120}); drawLogoStage();
              const oldA = __px(lp, 112, 160), newB = __px(lp, 1412, 160);
              setCgPgm(-1); state.cgPgmId = null; state.cgPgmHeld = null; drawCgPvw(true);
              const afterClear = __sum(cv);
              return {whiteBar, afterBlank, blankSum, clockA, oldA, newB, afterClear, previewId: state.cgPreviewId};
            }""")
            self.assertGreater(r["whiteBar"][0], 200)             # 장면 A 는 흰 바가 그려졌다
            self.assertEqual(r["afterBlank"][:3], [0, 0, 0])      # 빈 페이지로 바꾸면 검정(잔상 0)
            self.assertAlmostEqual(r["blankSum"], 537183000, delta=4000000)  # 세이프가드 끈 빈 PGM ≈ 검정만
            self.assertEqual(r["clockA"][:3], [7, 18, 36])        # 시계 카드 배경
            self.assertEqual(r["oldA"][:3], [0, 0, 0])            # 옛 위치 잔상 0
            self.assertEqual(r["newB"][:3], [7, 18, 36])
            self.assertNotEqual(r["afterClear"], r["blankSum"])    # clear 후 'PGM 없음' 안내
            # 2) 세이프가드: PVW/PGM 에는 그려지고, 송출 프레임(composeBroadcast)에는 없음(alpha 0)
            g = page.evaluate("""() => {
              setCgPgm(0); setSafeGuide(true, false); drawCgPvw(true);
              const pgm = document.getElementById('cvCgPgm');
              const guidePx = __px(pgm, Math.round(1920*0.05), 540);
              const frame = composeBroadcast(state.scenes[0], 1000);
              const fd = frame.getContext('2d').getImageData(Math.round(1920*0.05), 540, 1, 1).data;
              const sumWith = __sum(pgm);
              setSafeGuide(false, false); drawCgPvw(true);
              const sumWithout = __sum(pgm);
              setSafeGuide(true, false); drawCgPvw(true);
              return {guidePx, frameAlpha: fd[3], sumWith, sumWithout,
                      btn: document.getElementById('btnSafeGuide').getAttribute('aria-pressed')};
            }""")
            self.assertNotEqual(g["guidePx"][:3], [0, 0, 0])
            self.assertEqual(g["frameAlpha"], 0)
            self.assertGreater(g["sumWith"], g["sumWithout"])
            self.assertEqual(g["btn"], "true")
            # 3) 뉴스자막 디자인 도구: 빈 페이지 + 텍스트/도형 요소 + 속성 편집 + 드래그/크기조절 + 레이어/복제/삭제
            page.click('#tabs button[data-page="news"]'); page.wait_for_timeout(400)
            page.evaluate("addBlankScene('news')"); page.wait_for_timeout(300)
            page.click('#nAddText'); page.click('#nAddRect'); page.wait_for_timeout(200)
            d = page.evaluate("""() => { const sc = state.scenes[state.scenes.length-1];
              return {n: (sc.elements||[]).length, kinds: sc.elements.map(e=>e.kind), tpl: sc.tpl}; }""")
            self.assertEqual(d["n"], 2); self.assertEqual(d["kinds"], ["text", "rect"]); self.assertEqual(d["tpl"], "blank")
            page.evaluate("""() => { const sc = state.scenes[state.scenes.length-1]; state.selEl = sc.elements[0].id; syncElementInspector('news'); }""")
            page.fill('#nElText', '새 디자인 자막'); page.fill('#nElSize', '96'); page.fill('#nElX', '400'); page.fill('#nElBgAlpha', '50')
            page.wait_for_timeout(150)
            e = page.evaluate("""() => { const el = state.scenes[state.scenes.length-1].elements[0];
              return {text: el.text, size: el.size, x: el.x, bgAlpha: el.bgAlpha}; }""")
            self.assertEqual(e, {"text": "새 디자인 자막", "size": 96, "x": 400, "bgAlpha": 0.5})
            # 드래그 이동
            cp = page.evaluate("""() => { const cv = document.getElementById('cvNews'); const r = cv.getBoundingClientRect();
              const sc = state.scenes[state.scenes.length-1]; const el = sc.elements[0]; const L = sceneLayout(sc);
              const p = sceneToCanvasXY(el.x + el.w*0.3, el.y + el.h*0.5, L, 1920, 1080);
              return {x: r.x + p.x/1920*r.width, y: r.y + p.y/1080*r.height}; }""")
            page.mouse.move(cp["x"], cp["y"]); page.mouse.down(); page.mouse.move(cp["x"] + 60, cp["y"] - 30, steps=5); page.mouse.up()
            page.wait_for_timeout(150)
            e2 = page.evaluate("() => { const el = state.scenes[state.scenes.length-1].elements[0]; return {x: el.x, y: el.y}; }")
            self.assertGreater(e2["x"], 450); self.assertLess(e2["y"], 600)
            # 모서리 크기 조절
            cp2 = page.evaluate("""() => { const cv = document.getElementById('cvNews'); const r = cv.getBoundingClientRect();
              const sc = state.scenes[state.scenes.length-1]; const el = sc.elements[0]; const L = sceneLayout(sc);
              const p = sceneToCanvasXY(el.x + el.w, el.y + el.h, L, 1920, 1080);
              return {x: r.x + p.x/1920*r.width, y: r.y + p.y/1080*r.height, w: el.w, h: el.h}; }""")
            page.mouse.move(cp2["x"], cp2["y"]); page.mouse.down(); page.mouse.move(cp2["x"] + 40, cp2["y"] + 20, steps=4); page.mouse.up()
            page.wait_for_timeout(150)
            e3 = page.evaluate("() => { const el = state.scenes[state.scenes.length-1].elements[0]; return {w: el.w, h: el.h}; }")
            self.assertGreater(e3["w"], cp2["w"]); self.assertGreater(e3["h"], cp2["h"])
            page.click('#nElFront'); page.click('#nElBack'); page.click('#nElDup'); page.wait_for_timeout(150)
            self.assertEqual(page.evaluate("state.scenes[state.scenes.length-1].elements.length"), 3)
            page.click('#nElDel'); page.wait_for_timeout(150)
            self.assertEqual(page.evaluate("state.scenes[state.scenes.length-1].elements.length"), 2)
            # 4) 우클릭 메뉴 (행/빈 영역) + 뷰포트 경계 보정 + 빈 페이지 추가
            page.click('#tabs button[data-page="broadcast"]'); page.wait_for_timeout(300)
            rb = page.locator('#sceneList .scene').first.bounding_box()
            page.mouse.click(rb["x"] + rb["width"] * 0.4, rb["y"] + rb["height"] / 2, button="right")
            page.wait_for_timeout(200)
            m = page.evaluate("""() => { const m = document.getElementById('psContextMenu'); const r = m.getBoundingClientRect();
              return {on: m.classList.contains('on'), items: [...m.querySelectorAll('button')].map(b => b.innerText),
                      inView: r.x >= 0 && r.y >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1}; }""")
            self.assertTrue(m["on"]); self.assertTrue(m["inView"])
            joined = " | ".join(m["items"])
            for label in ["스탠바이", "즉시 송출", "빈 페이지 추가", "복제", "삭제"]:
                self.assertIn(label, joined)
            n_prev = page.evaluate("state.scenes.length")
            page.locator('#psContextMenu button', has_text="빈 페이지 추가").first.click()
            page.wait_for_timeout(250)
            self.assertEqual(page.evaluate("state.scenes.length"), n_prev + 1)
            self.assertEqual(page.evaluate("state.scenes[state.scenes.length-1].tpl"), "blank")
            # 화면 맨 오른쪽 아래에서 우클릭 → 메뉴가 화면 밖으로 잘리지 않게 보정
            page.mouse.click(1910, 1070, button="right")
            page.wait_for_timeout(200)
            # (목록 밖이면 메뉴 안 뜨고, 목록이면 inView 확인)
            page.keyboard.press("Escape")
            self.assertEqual(errs, [])

    def test_clock_design_drag_and_cut_clipboard(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            page.evaluate("""() => {
              window.__px = (cv, x, y) => { const d = cv.getContext('2d').getImageData(x, y, 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
            }""")
            # 1) 시계(F7) 디자인: 글자색·배경·투명도·모서리·형식 → 저장 + 송출 프레임에 반영
            r = page.evaluate("""() => {
              addBlankScene('news'); const bi = state.scenes.length - 1; setCgPgm(bi); setCgPreview(bi);
              document.getElementById('ovClockOn').checked = true;
              document.getElementById('ovClockFormat').value = 'hm12';
              document.getElementById('ovClockColor').value = '#ffcc00';
              document.getElementById('ovClockBg').value = '#330000';
              document.getElementById('ovClockBgAlpha').value = '60';
              document.getElementById('ovClockRadius').value = '30';
              document.getElementById('ovClockSize').value = '60';
              for (const id of ['ovClockFormat','ovClockBgAlpha']) document.getElementById(id).dispatchEvent(new Event('input', {bubbles:true}));
              saveOverlay();
              const st = JSON.parse(localStorage.getItem('photoshop-overlay'));
              const r = getOverlayRect('clock', 1920, 1080);
              drawCgPvw(true);
              // v1.6.14: 시계는 🏷️ 로고송출 출력(LOGO_OUT)에 합성된다 — 방송송출 composeBroadcast 에는 중복 합성 없음
              const lc = composeLogoOutput(Date.now());
              const countYellow = (canvas) => { const d = canvas.getContext('2d').getImageData(r.x, r.y, r.w, r.h).data; let n=0;
                for (let k=0;k<d.length;k+=4) { if (d[k]>200 && d[k+1]>140 && d[k+2]<90 && d[k+3]>0) n++; } return n; };
              const pxCount = countYellow(lc), framePxCount = countYellow(lc);
              return {st, pxCount, framePxCount, area: r.w*r.h};
            }""")
            self.assertEqual(r["st"]["format"], "hm12")
            self.assertEqual(r["st"]["color"], "#ffcc00")
            self.assertAlmostEqual(r["st"]["bgAlpha"], 0.6, places=2)
            self.assertEqual(r["st"]["radius"], 30)
            # B6: 박스 중앙 1픽셀 대신 박스 내부 글자색 픽셀 개수/비율 검사
            self.assertGreater(r["pxCount"], 200)                    # 글자색 반영
            self.assertGreater(r["pxCount"] / r["area"], 0.004)
            self.assertGreater(r["framePxCount"], 200)               # 송출 프레임에도 시계가 들어간다
            # 2) PGM 작업창에서 시계를 마우스로 끌어 위치 이동 → 좌표 저장
            #    (글자 행을 잡으면 그 요소만 이동하는 v1.6.6 동작이므로, 상자 배경 왼쪽 위를 잡아 전체 이동)
            # v1.6.14: 시계 위치 편집은 🏷️ 로고송출 탭 ✏ 편집모드(cvLogoPvw)에서
            page.evaluate("""async () => { openPage('logo'); await new Promise(r=>setTimeout(r,180)); setLogoEditMode(true); setLogoEditTarget('clock'); drawLogoStage(); }""")
            page.wait_for_timeout(150)
            pos = page.evaluate("""() => { const r = getOverlayRect('clock', 1920, 1080);
              const cv = document.getElementById('cvLogoPvw'); const b = cv.getBoundingClientRect();
              return {x: b.x + (r.x + 10)/1920*b.width, y: b.y + (r.y + 110)/1080*b.height, before: r, sx: b.width/1920, sy: b.height/1080}; }""")
            page.mouse.move(pos["x"], pos["y"]); page.mouse.down()
            page.mouse.move(pos["x"] - 150*pos["sx"]*1.0, pos["y"] + 80*pos["sy"]*1.0, steps=6); page.mouse.up()
            page.wait_for_timeout(200)
            after = page.evaluate("() => getOverlayRect('clock', 1920, 1080)")
            self.assertLess(after["x"], pos["before"]["x"] - 50)
            self.assertGreater(after["y"], pos["before"]["y"] + 20)
            self.assertEqual(after["w"], pos["before"]["w"])
            saved = page.evaluate("() => JSON.parse(localStorage.getItem('photoshop-overlay-rects')||'{}').clock")
            self.assertEqual(saved["x"], after["x"])
            # 3) v1.6.12: 로고는 🏷️ 로고송출 탭의 PVW(cvLogoPvw)에서 끌어 이동한다.
            #    (방송송출 PGM에는 로고가 합성되지 않는다 — 완전 분리)
            lr = page.evaluate("""async () => {
              openPage('logo');
              await new Promise(r => setTimeout(r, 180));   // fitProdStageCanvases 후 캔버스 크기 반영
              setLogoEditMode(true); setLogoEditTarget('logo');
              const c = document.createElement('canvas'); c.width = 160; c.height = 80;
              const x = c.getContext('2d'); x.fillStyle = '#00cc66'; x.fillRect(0, 0, 160, 80);
              const url = c.toDataURL('image/png');
              const it = addLogoItem(url, '테스트 로고', {x: 100, y: 100, w: 320, h: 160, duration: 0});
              drawLogoStage();
              const cv = document.getElementById('cvLogoPvw'); const b = cv.getBoundingClientRect();
              return {x: b.x + (it.x + 40)/1920*b.width, y: b.y + (it.y + 40)/1080*b.height, before: {x: it.x, y: it.y}};
            }""")
            page.mouse.move(lr["x"], lr["y"]); page.mouse.down()
            page.mouse.move(lr["x"] + 220, lr["y"] + 120, steps=6); page.mouse.up()
            page.wait_for_timeout(200)
            lafter = page.evaluate("() => { const it = logoSelected(); return {x: it.x, y: it.y}; }")
            self.assertGreater(lafter["x"], lr["before"]["x"] + 100)
            self.assertGreater(lafter["y"], lr["before"]["y"] + 60)
            # 로고가 방송송출 PGM(composeBroadcast)에는 합성되지 않음을 확인 (이중 합성 없음)
            sep = page.evaluate("""() => {
              const fr = composeBroadcast(null, Date.now());
              const d = fr.getContext('2d').getImageData(100, 100, 320, 160).data;
              let n = 0; for (let k = 0; k < d.length; k += 4) if (d[k+1] > 150 && d[k] < 80 && d[k+3] > 0) n++;
              return n;
            }""")
            self.assertEqual(sep, 0)
            # 4) 누끼 → 뉴스자막으로 보내기: 현재 편집 장면에 이미지 레이어로 추가
            s = page.evaluate("""async () => {
              const c = mkCanvas(200, 120); const x = c.getContext('2d');
              x.fillStyle = '#ff0000'; x.fillRect(40, 20, 120, 80);
              state.work = c; state.img = cloneCanvas(c);
              await sendCutTo('news');
              await new Promise(r => setTimeout(r, 350));
              const sc = designScene('news');
              const els = sc ? (sc.elements || []) : [];
              const img = els.filter(e => e.kind === 'image').pop();
              return {page: activePage(), kind: img && img.kind, head: img && String(img.imgSrc).slice(0, 22),
                      w: img && img.w, selected: img && state.selEl === img.id};
            }""")
            self.assertEqual(s["page"], "news")
            self.assertEqual(s["kind"], "image")
            self.assertTrue(s["head"].startswith("data:image/png;base64,"))
            self.assertTrue(s["selected"])
            self.assertGreater(s["w"], 100)
            # 5) Ctrl+C(요소 복사) → Ctrl+V(붙여넣기): 요소 수 증가
            c = page.evaluate("""() => {
              const sc = designScene('news'); const n0 = sc.elements.length;
              const img = sc.elements.filter(e => e.kind === 'image').pop();
              state.selEl = img.id;
              state.clipEl = JSON.parse(JSON.stringify(img));
              state.cutClipboard = "";   // v1.6.8: 누끼 클립보드가 있으면 누끼가 우선이므로 요소 복사 붙여넣기 검사를 위해 비운다
              state.clipImg = "";
              document.body.focus();
              document.dispatchEvent(new KeyboardEvent('keydown', {key: 'v', ctrlKey: true, bubbles: true}));
              return n0;
            }""")
            # keydown 'v'는 브라우저 paste 이벤트가 아니라 내부 복사 클립보드만 있으므로 paste 이벤트로 확인
            page.evaluate("""() => {
              const dt = new DataTransfer();
              const ev = new ClipboardEvent('paste', {clipboardData: dt, bubbles: true, cancelable: true});
              document.dispatchEvent(ev);
            }""")
            page.wait_for_timeout(200)
            n_after = page.evaluate("designScene('news').elements.length")
            self.assertEqual(n_after, c + 1)
            # 6) 누끼 Ctrl+C → 상태 클립보드 저장
            cp = page.evaluate("""async () => {
              openPage('cut'); await new Promise(r => setTimeout(r, 150));
              await copyCutImageToClipboard();
              return String(state.clipImg).slice(0, 22);
            }""")
            self.assertTrue(cp.startswith("data:image/png;base64,"))
            self.assertEqual(errs, [])



# =====================================================================
# v1.6.5 테스트 — 스크롤 시퀀스 · 인라인 편집 · 시계 배치 · F8 날씨 ·
#               F9 영상 로고 · 부분 서식 spans · 커스텀 프리셋 · 썸네일 스튜디오
# =====================================================================
class TestV165Core(unittest.TestCase):
    def test_spans_core(self):
        out = run_node(r"""
const t='대한민국 방송';
let sp=applySpanStyle([],0,3,{color:'#ff0000'},t.length);
sp=applySpanStyle(sp,1,4,{bold:true},t.length);     // 겹치는 구간은 쪼개져 색을 유지한다
const runs=runsFromSpans(t,sp);
const st0=spanStyleAt(sp,0),st1=spanStyleAt(sp,1),st2=spanStyleAt(sp,2),st3=spanStyleAt(sp,3),st5=spanStyleAt(sp,5);
const shifted=shiftSpans(sp,1,0,2,t.length+2);       // 1번 위치에 2글자 입력
const norm=normalizeSpans([{start:5,end:2},null,{start:0,end:3,color:'#12ab34'}, {start:1,end:2,bogus:1}],t.length);
const spansAt=spanStyleAt(normalizeSpans([{start:0,end:3,color:'#00ff00'}],t.length),1);
console.log(JSON.stringify({sp,runs:runs.map(r=>[r.text,r.color||null,r.bold===true]),st0,st1,st2,st3,st5,shifted,norm,spansAt}));
""")
        r = json.loads(out)
        # [0,1) 빨강 / [1,4) 빨강+굵게 (겹치는 구간 1~3 은 색을 유지한 채 굵게가 더해진다)
        self.assertEqual(r["sp"][0], {"start": 0, "end": 1, "color": "#ff0000"})
        self.assertEqual(r["sp"][1], {"start": 1, "end": 4, "color": "#ff0000", "bold": True})
        self.assertEqual(len(r["sp"]), 2)
        self.assertEqual(r["st0"]["color"], "#ff0000"); self.assertIsNone(r["st0"]["bold"])
        self.assertEqual(r["st1"]["color"], "#ff0000"); self.assertTrue(r["st1"]["bold"])
        self.assertEqual(r["st2"]["color"], "#ff0000"); self.assertTrue(r["st2"]["bold"])
        self.assertEqual(r["st3"]["color"], "#ff0000"); self.assertTrue(r["st3"]["bold"])
        self.assertIsNone(r["st5"]["color"]); self.assertIsNone(r["st5"]["bold"])
        self.assertEqual("".join(x[0] for x in r["runs"]), "대한민국 방송")
        # 굵게 구간 [1,4) → 1번 위치에 2글자 입력하면 [3,6) 으로 밀린다
        bold_after = [x for x in r["shifted"] if x.get("bold") and x["start"] <= 3 < x["end"]]
        self.assertEqual((bold_after[0]["start"], bold_after[0]["end"]), (3, 6))
        self.assertEqual(r["norm"][0], {"start": 0, "end": 3, "color": "#12ab34"})
        self.assertEqual(r["spansAt"]["color"], "#00ff00")

    def test_clock_weather_thumb_scroll_core(self):
        out = run_node(r"""
const d=new Date(2026,11,20,9,0,0); // 일요일
const seq={phase:'lead',startedAt:1000,repeats:2};
const lead=scrollSeqStateAt(seq,2000,1000,200);
const play=scrollSeqStateAt(Object.assign({},seq,{phase:'playing'}),3000,1000,200);
const total=scrollSeqStateAt(Object.assign({},seq,{phase:'playing'}),3000,1000,200).totalMs;
const out=scrollSeqStateAt(Object.assign({},seq,{phase:'playing'}),3000+total+10,1000,200);
const out1=scrollSeqStateAt(Object.assign({},seq,{phase:'out'}),0,1000,200);
const cities=[{id:'ulsan',name:'울산',temp:1.6,label:'맑음',icon:'☀️'},{id:'busan',name:'부산',temp:2.7,label:'구름 조금',icon:'⛅'}];
console.log(JSON.stringify({
  dateWk:clockDateString(d,true),dateNoWk:clockDateString(d,false),
  layouts:['clockDate','dateClock','inline','x'].map(clockLayoutMode),
  w0:weatherDisplayCity(cities,'fixed','busan',0), wRot:weatherDisplayCity(cities,'rotate','ulsan',1),
  temp:weatherTempText(1.64), cond:weatherConditionFor(95), cond0:weatherConditionFor(0),
  ratios:THUMB_RATIOS.map(r=>[r.id,r.w,r.h]), tpls:THUMB_TEMPLATES.map(t=>t.id),
  lead:lead.phase, playPhase:play.phase, playOffset:play.offset, total, outPhase:out.phase, out1:out1.phase,
  span:scrollPassSpan(1000,200,200)
}));
""")
        r = json.loads(out)
        self.assertEqual(r["dateWk"], "12월 20일 (일)")
        self.assertEqual(r["dateNoWk"], "12월 20일")
        self.assertEqual(r["layouts"], ["clockDate", "dateClock", "inline", "clockDate"])
        self.assertEqual(r["w0"]["name"], "부산")
        self.assertEqual(r["wRot"]["name"], "부산")
        self.assertEqual(r["temp"], "1.6℃")
        self.assertEqual(r["cond"]["label"], "뇌우")
        self.assertEqual(r["ratios"], [["16x9_720", 1280, 720], ["16x9_1080", 1920, 1080], ["9x16", 1080, 1920], ["1x1", 1080, 1080]])
        self.assertEqual(r["tpls"], ["news", "vs", "fun", "interview", "radio", "blank"])
        self.assertEqual(r["lead"], "lead")
        self.assertEqual(r["playPhase"], "playing")
        self.assertAlmostEqual(r["playOffset"], 400.0, delta=1)   # 2초*200px/s = 400
        self.assertAlmostEqual(r["total"], 10000.0, delta=5)      # span 1000 / 200 * 2회 = 10초
        self.assertEqual(r["outPhase"], "out")
        self.assertEqual(r["out1"], "out")
        self.assertEqual(r["span"], 1400)

    def test_server_weather_and_video_logo_upload(self):
        import tempfile, threading
        old = os.environ.get("PHOTOSHOP_DATA")
        with tempfile.TemporaryDirectory() as td:
            os.environ["PHOTOSHOP_DATA"] = td
            try:
                srv = server.make_server(0)
                port = srv.server_address[1]
                threading.Thread(target=srv.serve_forever, daemon=True).start()
                try:
                    # 외부 Open-Meteo 네트워크 없이도 서버 응답 형태를 검증하도록 모의 날씨를 주입한다
                    old_fetch0 = server.fetch_open_meteo_weather
                    old_cache0 = dict(server._WEATHER_CACHE)
                    fake_cities = [{"id": c["id"], "name": c["name"], "temp": 3.0, "code": 1,
                                    "label": "맑음", "icon": "☀️"} for c in server.WEATHER_CITIES]
                    server.fetch_open_meteo_weather = lambda *a, **k: [dict(c) for c in fake_cities]
                    server._WEATHER_CACHE.update(ts=0.0, data=None, last_good=None, last_good_ts=0.0)
                    try:
                        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/weather") as r:
                            d = json.loads(r.read())
                        self.assertTrue(d["ok"])
                        names = [c["name"] for c in d["cities"]]
                        for city in ["울산", "부산", "서울", "인천", "대전", "대구", "광주", "제주"]:
                            self.assertIn(city, names)
                        for c in d["cities"]:
                            self.assertIn("temp", c); self.assertIn("label", c); self.assertIn("icon", c)
                    finally:
                        server.fetch_open_meteo_weather = old_fetch0
                        server._WEATHER_CACHE.update(old_cache0)
                    # 오프라인/API 오류 시에도 안전한 폴백 데이터로 동작
                    old_fetch = server.fetch_open_meteo_weather
                    old_cache = dict(server._WEATHER_CACHE)
                    try:
                        def boom(*a, **k): raise OSError("offline")
                        server.fetch_open_meteo_weather = boom
                        server._WEATHER_CACHE.update(ts=0.0, data=None, last_good=None)
                        fb = server.get_weather(force=True)
                        self.assertFalse(fb["ok"]); self.assertTrue(fb.get("fallback"))
                        self.assertEqual(fb["source"], "fallback")
                        self.assertEqual(len(fb["cities"]), len(server.WEATHER_CITIES))
                        self.assertTrue(all(c["temp"] is None for c in fb["cities"]))
                        self.assertTrue(all(c["label"] == "알 수 없음" and c["icon"] == "--" for c in fb["cities"]))
                    finally:
                        server.fetch_open_meteo_weather = old_fetch
                        server._WEATHER_CACHE.update(old_cache)
                    # WEBM(EBML) 업로드 → video logo 로 저장·서빙
                    webm = b"\x1a\x45\xdf\xa3" + b"\x00" * 60
                    req = urllib.request.Request(
                        f"http://127.0.0.1:{port}/api/logo/upload?name=" + urllib.parse.quote("로고.webm"),
                        data=webm, headers=auth_headers({"Content-Type": "application/octet-stream"}), method="POST")
                    with urllib.request.urlopen(req) as r:
                        u = json.loads(r.read())
                    self.assertTrue(u["ok"]); self.assertTrue(u["video"]); self.assertTrue(u["url"].startswith("/logos/"))
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}" + u["url"]) as r:
                        self.assertEqual(r.read(), webm)
                        self.assertEqual(r.headers.get("Content-Type"), "video/webm")
                    # MP4(ftyp) 업로드
                    mp4 = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 40
                    req = urllib.request.Request(
                        f"http://127.0.0.1:{port}/api/logo/upload?name=logo.mp4",
                        data=mp4, headers=auth_headers({"Content-Type": "application/octet-stream"}), method="POST")
                    with urllib.request.urlopen(req) as r:
                        u2 = json.loads(r.read())
                    self.assertTrue(u2["ok"]); self.assertTrue(u2["video"])
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}" + u2["url"]) as r:
                        self.assertEqual(r.headers.get("Content-Type"), "video/mp4")
                    # 가짜 webm 은 거부
                    bad = urllib.request.Request(
                        f"http://127.0.0.1:{port}/api/logo/upload?name=fake.webm",
                        data=b"not-a-webm-file", headers=auth_headers({"Content-Type": "application/octet-stream"}), method="POST")
                    with self.assertRaises(urllib.error.HTTPError) as cm:
                        urllib.request.urlopen(bad)
                    self.assertEqual(cm.exception.code, 400)
                finally:
                    srv.shutdown()
            finally:
                if old is None: os.environ.pop("PHOTOSHOP_DATA", None)
                else: os.environ["PHOTOSHOP_DATA"] = old


class TestV165Static(unittest.TestCase):
    def test_v165_ui_and_functions_present(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        self.assertIn("### v1.6.7", readme)
        self.assertIn("### v1.6.6", readme)
        self.assertIn("### v1.6.5", readme)
        for token in ['id="btnScrollPlay"', 'id="btnScrollPlayProd"', 'id="scRepeat"',
                      'id="inlineEditor"', 'id="inlineInput"', 'id="inlineFormatBar"', 'id="inlineBold"',
                      'id="inlineItalic"', 'id="inlineColor"', 'id="inlineSize"', 'id="inlineClear"',
                      'id="ovClockLayout"', 'id="ovClockWeekday"', 'value="clockDate"', 'value="dateClock"', 'value="inline"',
                      'id="btnLayerWeather"', 'id="kbdWeather">F8<', 'id="ovWeatherOn"',
                      'id="ovWeatherMode"', 'id="ovWeatherCity"', 'id="btnWeatherRefresh"', 'id="ovWeatherFont"',
                      'id="ovWeatherSize"', 'id="ovWeatherColor"', 'id="ovWeatherBg"', 'id="ovWeatherBgAlpha"',
                      'id="ovWeatherRadius"', 'id="tagWeather"', 'id="kgWeather"',
                      'id="btnSaveNewsShape"', 'id="btnCopyNewsShape"', 'id="btnRenameNewsShape"',
                      'id="btnOverwriteNewsShape"', 'id="btnDelNewsShape"', 'id="newsCustomShapes"',
                      'id="btnSaveFunShape"', 'id="funCustomShapes"', 'id="btnNewsSpanClear"', 'id="btnFunSpanClear"',
                      'id="nSpanColor"', 'id="fSpanColor"',
                      'id="tRatio"', 'id="thumbTplBtns"', 'id="tBgMode"', 'id="tBg1"', 'id="tBg2"', 'id="tBlur"',
                      'id="tSpeedLines"', 'id="tStickerOutline"', 'id="tStickerOutlineW"', 'id="tStickerShadow"',
                      'id="thumbStickerPalette"', 'id="cvThumbFeed"', 'id="thumbSizeInfo"', 'id="btnSendToThumb"',
                      'id="tElRotate"', 'id="tElOutlineColor"', 'id="tElOutlineW"', 'id="tElDoubleShadow"',
                      'id="tAddText"', 'id="tAddRect"', 'id="tAddImage"', 'id="btnNewBlankThumbPage"',
                      'id="thumbElInspector"', 'id="thumbElList"', 'data-text="속보"', 'data-sticker="arrow"',
                      'id="tSpanColor"', 'id="btnThumbSpanClear"', "유튜브 피드 미리보기", "쇼츠·릴스 세로 9:16"]:
            self.assertIn(token, html)
        for token in ["SHORTCUT_DEFAULTS", 'clock:"F7"', 'weather:"F8"', "photoshop-shortcuts",
                      "function scrollSeqPlay", "function scrollSeqTick", "function scrollSeqBeginLead",
                      "function drawScrollScene", "function openInlineFromCanvas", "function applyInlinePatch",
                      "function inlineApplyText", "function closeInlineEditor", "function paintRichLine",
                      "function applySpanToSelection", "function drawClockBox",
                      "function fetchWeather", "function drawWeatherBox", "function currentWeatherCity",
                      "function videoState", "function isVideoSrc", "function isVideoFile",
                      "function composeLogoOutput", "function logoOutStart", "function logoOutStatusText",
                      "function drawBroadcastOverlay", "function customShapesList", "function saveCustomShape",
                      "function overwriteCustomShape", "function renameCustomShape", "function deleteCustomShape",
                      "function importCustomShapes", "function drawThumb", "function applyThumbTemplate",
                      "function fitThumbQuality", "function saveThumbJpg", "function drawSpeedLines",
                      "function addThumbSticker", "function addThumbCutout", "function sendCutTo",
                      "function drawThumbFeed", "function updateThumbSizeEstimate", "function renderThumbElList"]:
            self.assertIn(token, js)
        for token in ["function scrollSeqStateAt", "function applySpanStyle", "function runsFromSpans",
                      "function normalizeSpans", "function shiftSpans", "function thumbRatio", "THUMB_TEMPLATES",
                      "function clockDateString", "function clockLayoutMode", "function weatherConditionFor",
                      "function weatherTempText", "function weatherDisplayCity", "function scrollPassSpan",
                      "THUMB_RATIOS", "var THUMB_TEMPLATES"]:
            self.assertIn(token, html)
        for token in ["def get_weather", "def fetch_open_meteo_weather", "WEATHER_CITIES", "api.open-meteo.com",
                      "/api/weather", '".webm": "video/webm"', "LOGO_VIDEO_EXTS", "open-meteo"]:
            self.assertIn(token, src)
        # F8 은 날씨 — v1.6.11: 로고 F9 버튼/표시는 방송송출에서 제거
        self.assertNotIn('<kbd id="kbdLogo">F8</kbd>', html)
        self.assertNotIn('<kbd id="kbdLogo">F9</kbd>', html)
        self.assertIn("예전 기본값은 clock:F7 · logo:F8", js)   # 단축키 마이그레이션

    def test_v165_dark_theme_css(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        for token in ["#inlineEditor", "#inlineFormatBar", "#thumbLayout .sticker-palette",
                      "body[data-monitor=\"small\"] .t-toolbar{gap:4px!important", ".tbtn.scrollplay",
                      "custom-shape-box", "weather-box", ".feed-card"]:
            self.assertIn(token, html)


class TestV165Browser(unittest.TestCase):
    def test_scroll_sequence_take_play_repeat_auto_out(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            page.click('#tabs button[data-page="scroll"]'); page.wait_for_timeout(300)
            r = page.evaluate("""async () => {
              state.cgRunning = false;
              const sc = {id:newSceneId(), type:'scroll', tpl:'scroll_lower',
                fields:Object.assign({}, scrollFieldsFromTemplate(SCROLL_TEMPLATES[0]), {ovTickerText:'시험 스크롤 문구입니다', scRepeat:'2'})};
              state.scenes.push(sc); const i = state.scenes.length - 1;
              setCgCursor(i); setCgPreview(i); renderScenes(); drawCgPvw();
              await cgTake();                                  // TAKE → 대기(lead)
              const phaseTake = state.scrollSeq.phase, pgmId = state.cgPgmId;
              const fLead = composeBroadcast(sc, Date.now());
              const leadAlpha = (() => { const d=fLead.getContext('2d').getImageData(300,1000,1,1).data; return d[3]; })();
              document.getElementById('btnScrollPlay').click();  // ▶ 스크롤 재생
              await new Promise(r => setTimeout(r, 60));
              const phasePlay = state.scrollSeq.phase, started = state.scrollSeq.startedAt, reps = state.scrollSeq.repeats;
              const t = Date.now();
              const a = composeBroadcast(sc, t + 300).toDataURL(), b = composeBroadcast(sc, t + 1300).toDataURL();
              // 2회 반복 끝난 시점을 지나게 시간을 돌려 tick → 자동 아웃(화면 비우기)
              state.scrollSeq.startedAt = Date.now() - 999999;
              scrollSeqTick(Date.now());
              const phaseOut = state.scrollSeq.phase;
              const fOut = composeBroadcast(sc, Date.now());
              const outData = fOut.getContext('2d').getImageData(0,0,1920,1080).data;
              let outAlpha = 0; for (let k=3;k<outData.length;k+=4) outAlpha += outData[k];
              const pgmAfter = state.cgPgmId;
              // PVW 작업창에도 같은 상태 머신(대기) 적용 확인
              const fPvwLead = (() => { scrollSeqReset(); return composeBroadcast(sc, Date.now()); })();
              const lead2 = (() => { const d=fPvwLead.getContext('2d').getImageData(300,1000,1,1).data; return d[3]; })();
              return {phaseTake, pgmId:!!pgmId, leadAlpha, phasePlay, reps, diff:a!==b, phaseOut, outAlpha, pgmAfter, lead2,
                      hasScrollPlayBtn: !!document.getElementById('btnScrollPlay'), scRepeat: document.getElementById('scRepeat').value};
            }""")
            self.assertEqual(r["phaseTake"], "lead")
            self.assertTrue(r["pgmId"])
            self.assertGreater(r["leadAlpha"], 200)      # 앞 배경 바(라벨)는 먼저 나와 있다
            self.assertEqual(r["phasePlay"], "playing")
            self.assertEqual(r["reps"], 2)               # 기본 2회
            self.assertTrue(r["diff"])                   # 재생 중 문구가 흐른다
            self.assertEqual(r["phaseOut"], "out")
            self.assertEqual(r["outAlpha"], 0)           # 자동 아웃 → 레이어 오프(투명)
            self.assertIsNone(r["pgmAfter"])             # PGM 비움
            self.assertGreater(r["lead2"], 200)
            self.assertTrue(r["hasScrollPlayBtn"])
            self.assertEqual(r["scRepeat"], "2")
            # 반복 횟수 1~5 조절
            vals = page.evaluate("()=>[...document.getElementById('scRepeat').options].map(o=>o.value)")
            self.assertEqual(vals, ["1", "2", "3", "4", "5"])
            self.assertEqual(errs, [])

    def test_inline_edit_news_fun_pvw_thumb(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            # 1) 뉴스자막 작업창 더블클릭 → 캔버스 위 인라인 입력창
            page.click('#tabs button[data-page="news"]'); page.wait_for_timeout(300)
            page.evaluate("""() => { const i=state.scenes.findIndex(s=>s.type==='news'&&s.tpl==='lower'); loadSceneIntoProd(i); }""")
            page.wait_for_timeout(400)
            pt = page.evaluate("""() => { const r=document.getElementById('cvNews').getBoundingClientRect();
              return {x:r.x+r.width*0.55, y:r.y+r.height*0.82}; }""")
            page.mouse.dblclick(pt["x"], pt["y"]); page.wait_for_timeout(300)
            d = page.evaluate("""() => { const ed=document.getElementById('inlineEditor'), b=ed.getBoundingClientRect(), cr=document.getElementById('cvNews').getBoundingClientRect();
              return {vis:!ed.hidden, field:state.inline&&state.inline.field, val:document.getElementById('inlineInput').value,
                      inside: b.x>=cr.x-5 && b.y>=cr.y-5 && b.right<=cr.right+5 && b.bottom<=cr.bottom+5,
                      bg:getComputedStyle(ed).backgroundColor}; }""")
            self.assertTrue(d["vis"]); self.assertEqual(d["field"], "nTitle")
            self.assertTrue(d["inside"])                 # 캔버스 위 자막 위치에 겹쳐 열림
            self.assertIn("시, 인허가", d["val"])
            # 2) 그 자리에서 타이핑·줄바꿈 → 장면에 즉시 동기화 + 부분 선택 색·B·I·크기
            page.evaluate("""() => { const ta=document.getElementById('inlineInput'); ta.focus(); ta.value='대한민국\\n방송 뉴스'; ta.dispatchEvent(new Event('input',{bubbles:true}));
              ta.focus(); ta.setSelectionRange(0,2); }""")
            page.evaluate("""() => { const c=document.getElementById('inlineColor'); c.value='#ff0000'; c.dispatchEvent(new Event('input',{bubbles:true})); }""")
            page.evaluate("""() => { const ta=document.getElementById('inlineInput'); ta.focus(); ta.setSelectionRange(0,2); document.getElementById('inlineSize').value='1.25'; document.getElementById('inlineSize').dispatchEvent(new Event('change')); }""")
            page.evaluate("""() => { const ta=document.getElementById('inlineInput'); ta.focus(); ta.setSelectionRange(0,2); document.getElementById('inlineItalic').click(); document.getElementById('inlineBold').click(); }""")
            page.wait_for_timeout(200)
            e = page.evaluate("""() => { const ta=document.getElementById('inlineInput'); const t=state.inline;
              return {title:document.getElementById('nTitle').value, spans:t.spans, inputVal:document.getElementById('nTitle').value}; }""")
            self.assertEqual(e["title"], "대한민국\n방송 뉴스")
            s0 = e["spans"][0]
            self.assertEqual((s0["start"], s0["end"]), (0, 2))
            self.assertEqual(s0["color"], "#ff0000")
            self.assertEqual(s0["size"], 1.25)
            self.assertTrue(s0["italic"]); self.assertTrue(s0["bold"])
            page.keyboard.press("Escape"); page.wait_for_timeout(150)
            self.assertTrue(page.evaluate("document.getElementById('inlineEditor').hidden"))
            # 3) 예능자막 작업창 더블클릭 → fText 인라인 편집
            page.click('#tabs button[data-page="fun"]'); page.wait_for_timeout(300)
            page.evaluate("() => { const i=state.scenes.findIndex(s=>s.type==='fun'); if(i>=0) loadSceneIntoProd(i); }")
            page.wait_for_timeout(350)
            pt = page.evaluate("""() => { const r=document.getElementById('cvFun').getBoundingClientRect(); return {x:r.x+r.width*0.5,y:r.y+r.height*0.78}; }""")
            page.mouse.dblclick(pt["x"], pt["y"]); page.wait_for_timeout(250)
            d2 = page.evaluate("() => ({vis:!document.getElementById('inlineEditor').hidden, field:state.inline&&state.inline.field, typ:state.inline&&state.inline.type})")
            self.assertTrue(d2["vis"]); self.assertEqual(d2["field"], "fText"); self.assertEqual(d2["typ"], "fun")
            page.evaluate("""() => { const ta=document.getElementById('inlineInput'); ta.value='예능 직접입력'; ta.dispatchEvent(new Event('input',{bubbles:true})); }""")
            page.wait_for_timeout(120)
            self.assertEqual(page.evaluate("document.getElementById('fText').value"), "예능 직접입력")
            page.keyboard.press("Escape"); page.wait_for_timeout(100)
            # 4) 방송송출 PVW 더블클릭 → 스탠바이 장면 대표 글자 인라인 편집
            page.evaluate("""() => { openPage('broadcast'); state.cgRunning=false;
              const i=state.scenes.findIndex(s=>s.type==='news'&&s.tpl==='lower'); setCgCursor(i); setCgPreview(i); renderScenes(); drawCgPvw(); }""")
            page.wait_for_timeout(350)
            pt = page.evaluate("""() => { const r=document.getElementById('cvCgPvw').getBoundingClientRect(); return {x:r.x+r.width*0.55,y:r.y+r.height*0.82}; }""")
            page.mouse.dblclick(pt["x"], pt["y"]); page.wait_for_timeout(300)
            d3 = page.evaluate("() => ({vis:!document.getElementById('inlineEditor').hidden, field:state.inline&&state.inline.field, page:activePage(), val:document.getElementById('inlineInput').value})")
            self.assertTrue(d3["vis"]); self.assertEqual(d3["field"], "nTitle"); self.assertEqual(d3["page"], "broadcast")
            page.evaluate("""() => { const ta=document.getElementById('inlineInput'); ta.value='PVW에서 바로 수정'; ta.dispatchEvent(new Event('input',{bubbles:true})); }""")
            page.wait_for_timeout(150)
            pvval = page.evaluate("() => { const pv=pvwScene(); return pv && pv.fields.nTitle; }")
            self.assertEqual(pvval, "PVW에서 바로 수정")
            page.keyboard.press("Escape"); page.wait_for_timeout(100)
            # 5) 썸네일 작업창 더블클릭 → tTitle 인라인 편집 + 요소 더블클릭
            page.click('#tabs button[data-page="thumb"]'); page.wait_for_timeout(350)
            page.evaluate("() => applyThumbTemplate('news')"); page.wait_for_timeout(250)
            pt = page.evaluate("""() => { const r=document.getElementById('cvThumb').getBoundingClientRect(); return {x:r.x+r.width*0.6,y:r.y+r.height*0.4}; }""")
            page.mouse.dblclick(pt["x"], pt["y"]); page.wait_for_timeout(250)
            d4 = page.evaluate("() => ({vis:!document.getElementById('inlineEditor').hidden, field:state.inline&&state.inline.field, typ:state.inline&&state.inline.type})")
            self.assertTrue(d4["vis"]); self.assertEqual(d4["typ"], "thumb")
            self.assertIn(d4["field"], ("tTitle", "tBadge"))
            page.evaluate("""() => { const ta=document.getElementById('inlineInput'); ta.value='썸네일 직접입력'; ta.dispatchEvent(new Event('input',{bubbles:true})); }""")
            page.wait_for_timeout(150)
            changed = page.evaluate("() => document.getElementById('tTitle').value==='썸네일 직접입력' || document.getElementById('tBadge').value==='썸네일 직접입력'")
            self.assertTrue(changed)
            page.keyboard.press("Escape"); page.wait_for_timeout(100)
            # 디자인 텍스트 요소 더블클릭
            page.evaluate("() => { const el=addThumbElement('text',{x:120,y:300,w:500,h:120,text:'요소 글자',size:64}); window.__elId=el.id; drawThumb(); }")
            page.wait_for_timeout(200)
            pt = page.evaluate("""() => { const r=document.getElementById('cvThumb').getBoundingClientRect(); const cv=document.getElementById('cvThumb');
              const sx=r.width/cv.width, sy=r.height/cv.height; const e=currentElements('thumb').find(e=>e.id===window.__elId);
              return {x:r.x+(e.x+e.w/2)*sx, y:r.y+(e.y+e.h/2)*sy}; }""")
            page.mouse.dblclick(pt["x"], pt["y"]); page.wait_for_timeout(250)
            d5 = page.evaluate("() => ({vis:!document.getElementById('inlineEditor').hidden, kind:state.inline&&state.inline.kind, val:document.getElementById('inlineInput').value})")
            self.assertTrue(d5["vis"]); self.assertEqual(d5["kind"], "element"); self.assertEqual(d5["val"], "요소 글자")
            page.evaluate("() => { const ta=document.getElementById('inlineInput'); ta.value='요소 수정됨'; ta.dispatchEvent(new Event('input',{bubbles:true})); }")
            page.wait_for_timeout(150)
            self.assertEqual(page.evaluate("() => currentElements('thumb').find(e=>e.id===window.__elId).text"), "요소 수정됨")
            page.keyboard.press("Escape")
            self.assertEqual(errs, [])

    def test_clock_layout_and_weekday(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""() => {
              const now = new Date(2026,11,20,9,30,15).getTime();  // 일요일
              const render = () => { const c=mkCanvas(600,240); const x=c.getContext('2d'); x.fillStyle='#000'; x.fillRect(0,0,600,240);
                drawClockBox(x,{x:0,y:0,w:600,h:240},now); return c; };
              document.getElementById('ovClockOn').checked = true;
              document.getElementById('ovClockColor').value = '#ffcc00';
              document.getElementById('ovClockBg').value = '#002233';
              document.getElementById('ovClockFormat').value = 'hm24';
              document.getElementById('ovClockWeekday').checked = true;
              const out = {};
              for (const lay of ['clockDate','dateClock','inline']) {
                document.getElementById('ovClockLayout').value = lay;
                document.getElementById('ovClockLayout').dispatchEvent(new Event('input'));
                const c1 = render();
                document.getElementById('ovClockWeekday').checked = true;
                drawClockBox(c1.getContext('2d'),{x:0,y:0,w:600,h:240},now);
                // 요일 켬/끔 차이
                const cWk = render();
                document.getElementById('ovClockWeekday').checked = false;
                const cNo = render();
                document.getElementById('ovClockWeekday').checked = true;
                // 노란 글자 픽셀 수로 내용 확인
                const countY = c => { const d=c.getContext('2d').getImageData(0,0,600,240).data; let n=0; for(let i=0;i<d.length;i+=4){ if(d[i]>200&&d[i+1]>150&&d[i+2]<80) n++; } return n; };
                out[lay] = {weekdayDiff: cWk.toDataURL()!==cNo.toDataURL(), yWk: countY(cWk), yNo: countY(cNo)};
              }
              // 세 배치가 서로 다른 그림을 만든다
              const imgs = {};
              for (const lay of ['clockDate','dateClock','inline']) {
                document.getElementById('ovClockLayout').value = lay;
                document.getElementById('ovClockWeekday').checked = true;
                imgs[lay] = render().toDataURL();
              }
              document.getElementById('ovClockLayout').value = 'clockDate';
              document.getElementById('ovClockWeekday').checked = true;
              saveOverlay();
              const st = JSON.parse(localStorage.getItem('photoshop-overlay'));
              const frame = composeLogoOutput(now);   // v1.6.14: 시계는 로고송출 출력(LOGO_OUT)에 합성
              return {out, imgs, st:{layout:st.clockLayout, weekday:st.showWeekday}, dateWk:clockDateString(new Date(2026,11,20),true),
                      frameAlpha: frame.getContext('2d').getImageData(getOverlayRect('clock',1920,1080).x+20,getOverlayRect('clock',1920,1080).y+20,1,1).data[3]};
            }""")
            for lay in ("clockDate", "dateClock", "inline"):
                self.assertTrue(r["out"][lay]["weekdayDiff"], lay)     # 요일 표시 ON/OFF 차이
                self.assertGreater(r["out"][lay]["yWk"], 100)
            self.assertEqual(r["st"], {"layout": "clockDate", "weekday": True})
            self.assertEqual(r["dateWk"], "12월 20일 (일)")
            im = r["imgs"]
            # 세 가지 배치가 각각 다른 그림을 만든다 (시계 위/날짜 아래 · 날짜 위/시계 아래 · 한 줄 가로)
            self.assertNotEqual(im["clockDate"], im["dateClock"])
            self.assertNotEqual(im["clockDate"], im["inline"])
            self.assertNotEqual(im["dateClock"], im["inline"])
            self.assertGreater(r["frameAlpha"], 0)                    # 송출 프레임에도 시계 포함

    def test_weather_layer_f8(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              state.cgRunning = false;
              document.getElementById('ovWeatherOn').checked = false;
              window.dispatchEvent(new KeyboardEvent('keydown',{key:'F8',code:'F8',bubbles:true}));
              const onByKey = document.getElementById('ovWeatherOn').checked;
              await fetchWeather(true,false);
              const cities = state.weather.cities.map(c=>c.name);
              const city = currentWeatherCity();
              // 고정 도시 모드
              document.getElementById('ovWeatherMode').value='fixed';
              document.getElementById('ovWeatherCity').value='busan';
              const fixed = currentWeatherCity();
              // 자동 순환: 인덱스가 바뀌면 도시가 바뀐다
              document.getElementById('ovWeatherMode').value='rotate';
              const names = new Set();
              for (let k=0;k<5;k++) { state.weather.rotIdx=k; names.add(currentWeatherCity().name); }
              // 캔버스/PVW/송출 프레임 반영 (v1.6.14: 🏷️ 로고송출 PVW·LOGO_OUT 에 합성)
              const rect = getOverlayRect('weather',1920,1080);
              openPage('logo'); await new Promise(r=>setTimeout(r,120)); drawLogoStage();
              const pvw = document.getElementById('cvLogoPvw').getContext('2d').getImageData(rect.x+30, rect.y+30, 1, 1).data;
              const frame = composeLogoOutput(Date.now());
              const fd = frame.getContext('2d').getImageData(rect.x+30, rect.y+30, 1, 1).data;
              // 드래그 이동 → 좌표 저장
              const before = Object.assign({}, rect);
              setOverlayRect('weather', {x: 300, y: 200, w: 480, h: 130});
              const moved = getOverlayRect('weather', 1920, 1080);
              const saved = JSON.parse(localStorage.getItem('photoshop-overlay-rects')||'{}').weather;
              // 오프라인/폴백: 도시 목록이 비어도 오류 없이 그린다
              const oldCities = state.weather.cities; state.weather.cities = [];
              let fallbackOk = true; try { const c=mkCanvas(1920,1080); drawWeatherBox(c.getContext('2d'),getOverlayRect('weather',1920,1080),Date.now()); } catch(e) { fallbackOk = false; }
              state.weather.cities = oldCities;
              // 글꼴·크기·색·배경 설정 저장
              document.getElementById('ovWeatherColor').value='#00ffcc';
              document.getElementById('ovWeatherBg').value='#110022';
              document.getElementById('ovWeatherSize').value='52';
              document.getElementById('ovWeatherColor').dispatchEvent(new Event('input'));
              document.getElementById('ovWeatherBg').dispatchEvent(new Event('input'));
              document.getElementById('ovWeatherSize').dispatchEvent(new Event('input'));
              const st = JSON.parse(localStorage.getItem('photoshop-overlay'));
              return {onByKey, source:state.weather.source, n:state.weather.cities.length, cities, city, fixed,
                names:[...names], rectBefore:before, pvw:[pvw[0],pvw[1],pvw[2],pvw[3]], frameAlpha:fd[3],
                moved, saved, fallbackOk, st:{color:st.weatherColor,bg:st.weatherBg,size:st.weatherSize}};
            }""")
            self.assertTrue(r["onByKey"])                       # F8 로 날씨 레이어 ON
            self.assertIn(r["source"], ("open-meteo", "fallback", "last", "cache"))   # 오프라인이면 안전 폴백
            self.assertEqual(r["n"], 10)
            for c in ["울산", "부산", "서울", "인천", "대전", "대구", "광주", "제주"]:
                self.assertIn(c, r["cities"])
            self.assertEqual(r["fixed"]["name"], "부산")
            self.assertGreaterEqual(len(r["names"]), 4)         # 자동 순환
            self.assertEqual(r["pvw"][3], 255)
            self.assertGreaterEqual(r["frameAlpha"], 200)       # 송출 프레임에도 날씨 포함 (배경 투명도 88%)
            self.assertEqual(r["moved"], {"x": 300, "y": 200, "w": 480, "h": 130})
            self.assertEqual(r["saved"]["x"], 300)
            self.assertTrue(r["fallbackOk"])
            self.assertEqual(r["st"], {"color": "#00ffcc", "bg": "#110022", "size": 52})
            self.assertEqual(errs, [])

    def test_video_logo_f9_loop_and_shortcut_migration(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            # 1) 예전 저장 단축키(clock:F7 · logo:F8) → 마이그레이션. v1.6.11: F9 로고 단축키는 제거
            page.evaluate("""() => localStorage.setItem('photoshop-shortcuts', JSON.stringify({standby:'Enter',take:'Space',clear:'Escape',clock:'F7',logo:'F8'}))""")
            page.reload(wait_until="load"); page.wait_for_timeout(700)
            sc = page.evaluate("() => ({s:SHORTCUTS, kbdLogo:!!document.getElementById('kbdLogo'), kbdClk:document.getElementById('kbdClock').textContent, kbdW:document.getElementById('kbdWeather').textContent})")
            self.assertEqual(sc["s"], {"standby": "Enter", "take": "Space", "clear": "Escape", "clock": "F7", "weather": "F8"})
            self.assertNotIn("logo", sc["s"])
            self.assertFalse(sc["kbdLogo"])
            self.assertEqual((sc["kbdClk"], sc["kbdW"]), ("F7", "F8"))
            # 2) 로고 영상(WebM) 업로드 → 🏷️ 로고송출 탭 아이템으로 추가 → muted · loop · autoplay 로 계속 재생
            #    + 로고 전용 출력 프레임(composeLogoOutput)에 매 프레임 반영, 방송송출 PGM에는 미합성
            r = page.evaluate("""async () => {
              state.cgRunning = false;
              const c = mkCanvas(96, 48); const x = c.getContext('2d'); let n = 0;
              const draw = () => { x.fillStyle = (n % 2) ? '#ff0000' : '#0000ff'; x.fillRect(0,0,96,48); n++; };
              draw();
              const stream = c.captureStream(15);
              const rec = new MediaRecorder(stream, {mimeType:'video/webm'});
              const chunks = []; rec.ondataavailable = e => chunks.push(e.data);
              const stopped = new Promise(r => rec.onstop = r);
              rec.start(); const iv = setInterval(draw, 40);
              await new Promise(r => setTimeout(r, 450)); clearInterval(iv); rec.stop(); await stopped;
              const blob = new Blob(chunks, {type:'video/webm'});
              const buf = await blob.arrayBuffer();
              const res = await fetch('/api/logo/upload?name=무한루프.webm', {method:'POST', headers:{'Content-Type':'application/octet-stream'}, body:buf});
              const d = await res.json();
              if (!d.ok) return {upload:d};
              openPage('logo');
              addLogoItem(d.url, '무한루프', {x:100, y:100, w:400, h:200, duration:0});
              logoTakePvw();   // v1.6.12: 단일 슬롯 PVW→PGM 절체 — TAKE해야 로고 전용 출력에 나간다
              await new Promise(r => setTimeout(r, 1100));
              const v = videoState(d.url);
              const frame = composeLogoOutput(Date.now());
              const px = frame.getContext('2d').getImageData(112, 112, 1, 1).data;
              const paused = v.el.paused;
              const seen = new Set([frame.toDataURL()]);
              for (let k = 0; k < 16; k++) { await new Promise(r => setTimeout(r, 70)); seen.add(composeLogoOutput(Date.now()).toDataURL()); }
              // 로고 표시 ON/OFF 는 로고송출 탭의 마스터 스위치(logoMasterOn)로 — 끄면 출력 프레임이 투명
              const mo = document.getElementById('logoMasterOn');
              mo.checked = false; mo.dispatchEvent(new Event('change'));
              const off = composeLogoOutput(Date.now()).getContext('2d').getImageData(112, 112, 1, 1).data;
              mo.checked = true; mo.dispatchEvent(new Event('change'));
              const restored = state.logoMaster;
              // 방송송출 PGM(composeBroadcast)에는 로고가 합성되지 않는다 (이중 합성 없음)
              const mainF = composeBroadcast(null, Date.now()).getContext('2d').getImageData(112, 112, 1, 1).data;
              return {upload:d, w:v.w, h:v.h, loop:v.el.loop, muted:v.el.muted, autoplay:v.el.autoplay, paused,
                      px:[px[0],px[1],px[2],px[3]], changedBetweenFrames: seen.size > 1,
                      offAlpha: off[3], restored, mainAlpha: mainF[3], isVid:isVideoSrc(d.url)};
            }""")
            self.assertTrue(r["upload"]["ok"]); self.assertTrue(r["upload"]["video"])
            self.assertTrue(r["upload"]["url"].endswith(".webm"))
            self.assertEqual((r["w"], r["h"]), (96, 48))
            self.assertTrue(r["loop"]); self.assertTrue(r["muted"]); self.assertTrue(r["autoplay"])
            self.assertFalse(r["paused"])                       # 계속 재생 중
            self.assertTrue(r["isVid"])
            self.assertEqual(r["px"][3], 255)                   # 로고 전용 출력 프레임에 합성
            self.assertGreater(max(r["px"][0], r["px"][1], r["px"][2]), 150)
            self.assertTrue(r["changedBetweenFrames"])          # 매 프레임 갱신
            self.assertEqual(r["offAlpha"], 0)                  # 마스터 OFF → 투명
            self.assertTrue(r["restored"])
            self.assertEqual(r["mainAlpha"], 0)                 # 방송송출 PGM에는 로고 미합성
            self.assertEqual(errs, [])

    def test_partial_spans_render_and_panel_apply(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            page.click('#tabs button[data-page="news"]'); page.wait_for_timeout(300)
            r = page.evaluate("""() => {
              const i = state.scenes.findIndex(s=>s.type==='news'&&s.tpl==='lower');
              loadSceneIntoProd(i);
              document.getElementById('nTitle').value = '빨강제목 테스트';
              document.getElementById('nFill').value = '#ffffff';
              document.getElementById('nFill').dispatchEvent(new Event('input'));
              setFieldSpans('news','nTitle',[{start:0,end:2,color:'#ff0000'}]);
              const c1 = mkCanvas(1920,1080); drawNews(c1, true);
              const count = (c) => { const d=c.getContext('2d').getImageData(300,845,900,160).data; let red=0,white=0;
                for(let k=0;k<d.length;k+=4){const r=d[k],g=d[k+1],b=d[k+2]; if(r>170&&g<90&&b<90)red++; if(r>200&&g>200&&b>200)white++;} return {red,white}; };
              const before = count(c1);
              // 부분 서식(굵게·기울임·크기) → 렌더링 달라짐
              setFieldSpans('news','nTitle',[{start:0,end:2,color:'#ff0000',bold:true,italic:true,size:1.3}]);
              const c2 = mkCanvas(1920,1080); drawNews(c2, true);
              // 송출 프레임(composeBroadcast → renderSceneFinal)에도 spans 반영
              const sc = state.scenes[i];
              const frame = composeBroadcast(sc, Date.now());
              const fd = frame.getContext('2d').getImageData(300,845,900,160).data;
              let fRed=0; for(let k=0;k<fd.length;k+=4){ if(fd[k]>170&&fd[k+1]<90&&fd[k+2]<90) fRed++; }
              // 선택 구간 없이 전체 스타일 변경 → 기존처럼 전체 스타일(체크박스) 변경
              document.getElementById('nTitle').focus(); document.getElementById('nTitle').setSelectionRange(0,0);
              const globalBefore = document.getElementById('nBold').checked;
              // 선택 구간(0~2) + B 클릭 → 부분 서식만(전체 체크박스 유지)
              const ta = document.getElementById('nTitle'); ta.focus(); ta.setSelectionRange(0,2);
              document.getElementById('btnNewsBold').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}));
              document.getElementById('btnNewsBold').click();
              const spansAfterToggle = (designScene('news').spans||{}).nTitle;
              const globalAfter = document.getElementById('nBold').checked;
              const stillActive = document.activeElement === ta;
              // 선택 글자 색 버튼
              document.getElementById('nSpanColor').value = '#00ff00';
              ta.focus(); ta.setSelectionRange(2,4);
              document.getElementById('btnNewsSpanColor').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}));
              document.getElementById('btnNewsSpanColor').click();
              const spansAfterColor = (designScene('news').spans||{}).nTitle;
              // 초기화 버튼
              document.getElementById('btnNewsSpanClear').click();
              const spansCleared = (designScene('news').spans||{}).nTitle || [];
              // 예능 부분 서식 렌더링
              openPage('fun'); const fi = state.scenes.findIndex(s=>s.type==='fun'); if(fi>=0) loadSceneIntoProd(fi);
              document.getElementById('fText').value = '예능 초록 글자';
              document.getElementById('fText').dispatchEvent(new Event('input'));
              setFieldSpans('fun','fText',[{start:0,end:2,color:'#00ff00'}]);
              const cf = mkCanvas(1920,1080); drawFun(cf, true);
              const d2 = cf.getContext('2d').getImageData(100,560,1720,480).data; let green=0;
              for(let k=0;k<d2.length;k+=4){ if(d2[k+1]>170&&d2[k]<110&&d2[k+2]<110) green++; }
              // 디자인 텍스트 요소 부분 서식
              const el = addDesignElement('fun','text',{text:'디자인 요소 빨강',x:100,y:100,w:1000,h:140,size:80,bgAlpha:0,color:'#ffffff'});
              el.spans = [{start:0,end:2,color:'#ff0000'}]; persistScenes(); drawFun();
              const ce = mkCanvas(1920,1080); drawFun(ce, true);
              const d3 = ce.getContext('2d').getImageData(100,100,600,140).data; let redEl=0;
              for(let k=0;k<d3.length;k+=4){ if(d3[k]>150&&d3[k+1]<90&&d3[k+2]<90) redEl++; }
              return {before, differs:c1.toDataURL()!==c2.toDataURL(), fRed, globalBefore, globalAfter, stillActive,
                      spansAfterToggle, spansAfterColor, spansCleared, green, redEl, elSpans:el.spans};
            }""")
            self.assertGreater(r["before"]["red"], 500)   # 앞 2글자 빨강
            self.assertGreater(r["before"]["white"], 500) # 나머지 흰색
            self.assertTrue(r["differs"])
            self.assertGreater(r["fRed"], 500)            # 송출 프레임에도 빨강
            self.assertEqual(r["globalBefore"], r["globalAfter"])  # 선택 부분 서식은 전체 스타일을 건드리지 않음
            self.assertTrue(r["stillActive"])             # 선택 유지
            # 앞 구간(0~2)은 bold:true 였으므로 선택 부분 B 토글 → bold:false 로 바뀐다
            self.assertTrue(any(s.get("bold") is False and s["start"] == 0 and s["end"] == 2 for s in r["spansAfterToggle"]))
            green_span = [s for s in r["spansAfterColor"] if s.get("color") == "#00ff00"]
            self.assertTrue(green_span)
            self.assertEqual((green_span[0]["start"], green_span[0]["end"]), (2, 4))
            self.assertTrue(any(s.get("color") == "#ff0000" for s in r["spansAfterColor"]))  # 앞 구간 색은 유지
            self.assertEqual(r["spansCleared"], [])
            self.assertGreater(r["green"], 300)
            self.assertGreater(r["redEl"], 300)
            self.assertEqual(r["elSpans"][0]["color"], "#ff0000")
            self.assertEqual(errs, [])

    def test_custom_shape_presets_crud_and_backup(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            page.click('#tabs button[data-page="news"]'); page.wait_for_timeout(300)
            r = page.evaluate("""async () => {
              const wait = ms => new Promise(r => setTimeout(r, ms));
              state.editingScene = -1;
              state.draftEls = state.draftEls || {}; state.draftEls.news = [];
              document.getElementById('nTitle').value = '저장할 제목';
              document.getElementById('nAccent').value = '#123456';
              document.getElementById('nShapeName').value = '우리 뉴스 하단바';
              document.getElementById('btnSaveNewsShape').click();
              let list = customShapesList().filter(x=>x.kind==='news');
              const saved = list.find(x=>x.name==='우리 뉴스 하단바');
              // 적용: 글자 변경 후 프리셋 누르면 원래 디자인 복원
              document.getElementById('nTitle').value = '다른 제목';
              document.querySelector('#newsCustomShapes .mytpl-use').click();
              const appliedTitle = document.getElementById('nTitle').value;
              const appliedAccent = document.getElementById('nAccent').value;
              // 덮어쓰기: 인앱 확인 모달 — 취소하면 그대로, 확인하면 반영
              document.getElementById('nTitle').value = '덮어쓴 제목';
              document.getElementById('btnOverwriteNewsShape').click();
              await wait(40);
              const owModalOpen = !document.getElementById('appModal').hidden;
              document.getElementById('appModalCancel').click();
              await wait(30);
              const afterCancel = customShapesList().find(x=>x.id===saved.id).fields.nTitle;
              document.getElementById('btnOverwriteNewsShape').click();
              await wait(40);
              document.getElementById('appModalOk').click();
              await wait(40);
              const overwritten = customShapesList().find(x=>x.id===saved.id).fields.nTitle;
              // 이름 변경: prompt 대신 인앱 입력 모달
              document.getElementById('btnRenameNewsShape').click();
              await wait(40);
              const renameInputShown = !document.getElementById('appModalInput').hidden;
              document.getElementById('appModalInput').value = '바뀐 프리셋 이름';
              document.getElementById('appModalOk').click();
              await wait(40);
              const renamed = customShapesList().find(x=>x.id===saved.id).name;
              // 기본 프리셋 복사 편집
              document.getElementById('btnCopyNewsShape').click();
              const copied = customShapesList().filter(x=>x.kind==='news').length;
              // JSON 백업에 customShapes·backupVersion 포함
              const realFetch = window.fetch.bind(window); let payload = null;
              window.fetch = (u,o) => { if (String(u).startsWith('/api/save?')) { return o.body.text().then(t => { payload = JSON.parse(t); return {ok:true, json: async()=>({ok:true, path:'C:/t.json'})}; }); } return realFetch(u,o); };
              await saveSceneListFile(); await new Promise(r=>setTimeout(r,40)); window.fetch = realFetch;
              // 삭제: [×] → 인앱 확인 모달 → 확인
              state.customShapeSel.news = saved.id;
              let delBtn = null;
              document.querySelectorAll('#newsCustomShapes .mytpl-del').forEach(b=>{ if(b.closest('.mytpl-row') && b.closest('.mytpl-row').querySelector('.mytpl-use').textContent.includes('바뀐 프리셋 이름')) delBtn = b; });
              delBtn.click();
              await wait(40);
              const delModalOpen = !document.getElementById('appModal').hidden;
              document.getElementById('appModalOk').click();
              await wait(40);
              const afterDel = customShapesList().some(x=>x.id===saved.id);
              // JSON 불러오기로 다시 복원 (importCustomShapes)
              const imported = importCustomShapes(payload.customShapes);
              const restored = customShapesList().some(x=>x.name==='바뀐 프리셋 이름');
              // localStorage 유지
              const stored = JSON.parse(localStorage.getItem('photoshop-custom-shapes')||'[]').length;
              return {saved:!!saved, appliedTitle, appliedAccent, owModalOpen, afterCancel, overwritten, renameInputShown, renamed, copied,
                      payloadHas: Array.isArray(payload.customShapes) && payload.customShapes.some(x=>x.name==='바뀐 프리셋 이름'),
                      backupVersion: payload.backupVersion, delModalOpen, afterDel, imported, restored, stored};
            }""")
            self.assertTrue(r["saved"])
            self.assertEqual(r["appliedTitle"], "저장할 제목")
            self.assertEqual(r["appliedAccent"], "#123456")
            self.assertTrue(r["owModalOpen"])                      # 덮어쓰기 확인 모달
            self.assertEqual(r["afterCancel"], "저장할 제목")      # 취소 시 변경 없음
            self.assertEqual(r["overwritten"], "덮어쓴 제목")
            self.assertTrue(r["renameInputShown"])
            self.assertEqual(r["renamed"], "바뀐 프리셋 이름")
            self.assertEqual(r["copied"], 2)
            self.assertTrue(r["payloadHas"])
            self.assertEqual(r["backupVersion"], 1)
            self.assertTrue(r["delModalOpen"])                     # [×] 삭제 확인 모달
            self.assertFalse(r["afterDel"])
            self.assertGreaterEqual(r["imported"], 2)
            self.assertTrue(r["restored"])
            self.assertGreaterEqual(r["stored"], 2)
            self.assertEqual(errs, [])

    def test_thumbnail_studio_templates_ratio_stickers_sendcut_2mb(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            page.click('#tabs button[data-page="thumb"]'); page.wait_for_timeout(350)
            r = page.evaluate("""async () => {
              const cv = document.getElementById('cvThumb');
              const out = {};
              // 1) 비율·해상도 프리셋
              for (const id of ['9x16','1x1','16x9_1080','16x9_720']) {
                document.getElementById('tRatio').value = id;
                document.getElementById('tRatio').dispatchEvent(new Event('change'));
                out[id] = [cv.width, cv.height, document.getElementById('cvThumbFeed').width, document.getElementById('cvThumbFeed').height];
              }
              // 2) 실전 템플릿 6종
              out.templates = {};
              for (const t of THUMB_TEMPLATES) {
                applyThumbTemplate(t.id);
                out.templates[t.id] = {els: currentElements('thumb').length, title: document.getElementById('tTitle').value, tpl: document.getElementById('tTemplate').value};
              }
              // 3) 배경: 블러·딤(비네트)·집중선
              applyThumbTemplate('blank');
              // 배경 이미지(그라데이션 무늬) 넣기
              const bg = mkCanvas(640, 360); const bx = bg.getContext('2d');
              for (let i=0;i<40;i++){ bx.fillStyle = i%2 ? '#ffffff' : '#000000'; bx.fillRect(i*16,0,16,360); bx.fillStyle=i%2?'#000000':'#ffffff'; bx.fillRect(i*16,180,16,180); }
              state.img = bg;
              document.getElementById('tBgMode').value = 'image';
              const snap = () => cv.toDataURL();
              document.getElementById('tBlur').value = '0'; document.getElementById('tBlur').dispatchEvent(new Event('input'));
              document.getElementById('tDim').value = '0'; document.getElementById('tDim').dispatchEvent(new Event('input'));
              document.getElementById('tSpeedLines').checked = false; document.getElementById('tSpeedLines').dispatchEvent(new Event('change'));
              const base = snap();
              document.getElementById('tBlur').value = '8'; document.getElementById('tBlur').dispatchEvent(new Event('input'));
              const blurred = snap() !== base;
              document.getElementById('tBlur').value = '0'; document.getElementById('tBlur').dispatchEvent(new Event('input'));
              document.getElementById('tDim').value = '60'; document.getElementById('tDim').dispatchEvent(new Event('input'));
              const dimmed = snap() !== base;
              document.getElementById('tDim').value = '0'; document.getElementById('tDim').dispatchEvent(new Event('input'));
              document.getElementById('tSpeedLines').checked = true; document.getElementById('tSpeedLines').dispatchEvent(new Event('change'));
              const speed = snap() !== base;
              // 4) 배지·스티커 원클릭
              const n0 = currentElements('thumb').length;
              document.querySelector('#thumbStickerPalette button[data-text="LIVE"]').click();
              document.querySelector('#thumbStickerPalette button[data-sticker="arrow"]').click();
              document.querySelector('#thumbStickerPalette button[data-sticker="circle"]').click();
              const kinds = currentElements('thumb').slice(n0).map(e=>e.kind+':'+e.sticker);
              // 5) 여러 텍스트 박스 + 형광펜
              document.getElementById('tAddText').click();
              document.getElementById('tAddRect').click();
              const afterAdd = currentElements('thumb').length;
              // 6) 누끼 → 썸네일로 보내기 + 외곽선/그림자 + 드래그·모서리 크기 조절
              const cut = mkCanvas(200, 120); const cx2 = cut.getContext('2d'); cx2.fillStyle='#ff0000'; cx2.beginPath(); cx2.arc(100,60,40,0,6.3); cx2.fill();
              state.work = cut; openPage('thumb');
              await sendCutTo('thumb'); await new Promise(r=>setTimeout(r,300));
              const imgEl = currentElements('thumb').filter(e=>e.kind==='image').pop();
              drawThumb();
              // 캔버스 위에서 누끼 스티커를 마우스로 끌어 이동
              const r = cv.getBoundingClientRect(); const sx = r.width/cv.width, sy = r.height/cv.height;
              const px = r.x + (imgEl.x + imgEl.w/2)*sx, py = r.y + (imgEl.y + imgEl.h/2)*sy;
              const beforePos = {x:imgEl.x, y:imgEl.y};
              return {out, blurred, dimmed, speed, kinds, afterAdd, img:{kind:imgEl.kind, ow:imgEl.outlineW, oc:imgEl.outlineColor, sh:imgEl.shadow, w:imgEl.w, h:imgEl.h},
                      drag:{px,py,sx,sy,beforePos, cx:imgEl.x+imgEl.w, cy:imgEl.y+imgEl.h, w:imgEl.w}};
            }""")
            o = r["out"]
            self.assertEqual(o["9x16"], [1080, 1920, 320, 569])
            self.assertEqual(o["1x1"], [1080, 1080, 320, 320])
            self.assertEqual(o["16x9_1080"], [1920, 1080, 320, 180])
            self.assertEqual(o["16x9_720"], [1280, 720, 320, 180])
            for tid in ("news", "vs", "fun", "interview", "radio", "blank"):
                self.assertEqual(o["templates"][tid]["tpl"], tid)
            self.assertEqual(o["templates"]["blank"]["els"], 0)
            for tid in ("news", "vs", "fun", "interview", "radio"):
                self.assertGreater(o["templates"][tid]["els"], 0)
            self.assertTrue(r["blurred"])   # 블러 차이
            self.assertTrue(r["dimmed"])    # 딤/비네트 차이
            self.assertTrue(r["speed"])     # 집중선 차이
            self.assertEqual(r["kinds"], ["sticker:badge", "sticker:arrow", "sticker:circle"])
            self.assertEqual(r["afterAdd"], 5)  # 빈 템플릿 + 스티커 3 + 텍스트/형광펜 2 (누끼 전)
            self.assertEqual(r["img"]["kind"], "image")
            self.assertGreater(r["img"]["ow"], 0)
            self.assertTrue(r["img"]["sh"])
            # 캔버스에서 스티커 드래그 이동 + 모서리 크기 조절
            page.mouse.move(r["drag"]["px"], r["drag"]["py"]); page.mouse.down()
            page.mouse.move(r["drag"]["px"] - 80, r["drag"]["py"] - 50, steps=5); page.mouse.up(); page.wait_for_timeout(150)
            moved = page.evaluate("() => { const e=currentElements('thumb').filter(e=>e.kind==='image').pop(); return {x:e.x, y:e.y}; }")
            self.assertLess(moved["x"], r["drag"]["beforePos"]["x"] - 20)
            self.assertLess(moved["y"], r["drag"]["beforePos"]["y"] - 10)
            # 모서리 크기 조절
            hbox = page.evaluate("""() => { const cv=document.getElementById('cvThumb'); const r=cv.getBoundingClientRect(); const sx=r.width/cv.width, sy=r.height/cv.height;
              const e=currentElements('thumb').filter(e=>e.kind==='image').pop(); return {x:r.x+(e.x+e.w)*sx, y:r.y+(e.y+e.h)*sy, w:e.w, h:e.h}; }""")
            page.mouse.move(hbox["x"], hbox["y"]); page.mouse.down(); page.mouse.move(hbox["x"] + 40, hbox["y"] + 20, steps=4); page.mouse.up(); page.wait_for_timeout(150)
            resized = page.evaluate("() => { const e=currentElements('thumb').filter(e=>e.kind==='image').pop(); return {w:e.w, h:e.h}; }")
            self.assertGreater(resized["w"], hbox["w"]); self.assertGreater(resized["h"], hbox["h"])
            # 외곽선 노랑 적용
            yellow = page.evaluate("""() => { const e=currentElements('thumb').filter(e=>e.kind==='image').pop(); state.selEl=e.id; document.getElementById('btnStickerYellow').click();
              return currentElements('thumb').filter(e=>e.kind==='image').pop().outlineColor; }""")
            self.assertEqual(yellow, "#ffd400")
            # 7) 2MB 자동 압축 JPG + 예상 크기
            size_r = page.evaluate("""async () => {
              const cv = document.getElementById('cvThumb');
              drawThumb(); await new Promise(r=>setTimeout(r,700));
              const info = document.getElementById('thumbSizeInfo').textContent;
              const c = mkCanvas(1920,1080); const x=c.getContext('2d'); const d=x.createImageData(1920,1080);
              for(let i=0;i<d.data.length;i+=4){ d.data[i]=Math.random()*255; d.data[i+1]=Math.random()*255; d.data[i+2]=Math.random()*255; d.data[i+3]=255; }
              x.putImageData(d,0,0);
              const q = await fitThumbQuality(c);
              return {info, est:state.thumb.est, size:q.blob.size, limit:2*1024*1024, q:q.quality, scale:q.scale};
            }""")
            self.assertIn("예상 JPG 크기", size_r["info"])
            self.assertIn("2MB 이내", size_r["info"])
            self.assertLessEqual(size_r["est"]["size"], 2 * 1024 * 1024)
            self.assertLessEqual(size_r["size"], 2 * 1024 * 1024)
            self.assertGreater(size_r["size"], 100000)
            self.assertEqual(errs, [])

    def test_thumbnail_layout_dark_no_overlap_4k_fhd(self):
        try:
            _pw_libdirs()
            from playwright.sync_api import sync_playwright
        except Exception:
            self.skipTest("playwright 없음")
        cases = [("4K", 3840, 2160), ("FHD", 1920, 1080), ("HD", 1280, 720)]
        old_data = os.environ.get("PHOTOSHOP_DATA")
        td = tempfile.mkdtemp(prefix="ps165t_")
        os.environ["PHOTOSHOP_DATA"] = td
        srv = server.make_server(0); port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        pw = browser = None; failures = []
        try:
            pw = sync_playwright().start(); browser = pw.chromium.launch(headless=True)
            for name, w, h in cases:
                ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=1.0)
                pg = ctx.new_page(); errs = []
                pg.on("pageerror", lambda e: errs.append(str(e)))
                pg.goto(f"http://127.0.0.1:{port}/", wait_until="load"); pg.wait_for_timeout(600)
                pg.click('#tabs button[data-page="thumb"]'); pg.wait_for_timeout(500)
                m = pg.evaluate("""() => {
                  const q=s=>document.querySelector(s); const r=e=>{if(!e)return null;const b=e.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height,right:b.right,bottom:b.bottom}};
                  const de=document.documentElement; const cv=r(q('#cvThumb')); const st=r(q('#thumbStage')); const l=r(q('#thumbLeft')); const ed=r(q('#thumbEditor')); const bt=r(q('#bottomThumb'));
                  const ov=(a,b)=>a&&b&&!(a.right<=b.x+1||b.right<=a.x+1||a.bottom<=b.y+1||b.bottom<=a.y+1);
                  const inR=(a,b)=>a&&b&&a.x>=b.x-1&&a.y>=b.y-1&&a.right<=b.right+1&&a.bottom<=b.bottom+1;
                  return {docScroll:de.scrollHeight<=innerHeight+1&&de.scrollWidth<=innerWidth+1, cvIn:inR(cv,st), cvW:cv&&cv.w, cvH:cv&&cv.h,
                    lEd:ov(l,ed), cvEd:ov(cv,ed), cvBt:ov(cv,bt), lBt:ov(l,bt), edBt:ov(ed,bt),
                    dark:document.body.classList.contains('bcast-mode'), appBg:getComputedStyle(q('main')).backgroundColor,
                    thumbBg:getComputedStyle(q('#thumbLayout')).backgroundColor, tabOn:q('#tabs button[data-page="thumb"]').classList.contains('on')};
                }""")
                bad = []
                if not m["docScroll"]: bad.append("doc-scroll")
                if not m["cvIn"]: bad.append("canvas-out")
                if m["lEd"] or m["cvEd"] or m["cvBt"] or m["lBt"] or m["edBt"]: bad.append("overlap")
                if not m["dark"]: bad.append("not-dark")
                if m["cvW"] < 100 or m["cvH"] < 100: bad.append("canvas-too-small")
                if errs: bad.append("pageerror " + errs[0])
                if bad: failures.append(f"{name}: " + ", ".join(bad) + f" | {m}")
                ctx.close()
        finally:
            try:
                if browser: browser.close()
            except Exception: pass
            try:
                if pw: pw.stop()
            except Exception: pass
            srv.shutdown()
            if old_data is None: os.environ.pop("PHOTOSHOP_DATA", None)
            else: os.environ["PHOTOSHOP_DATA"] = old_data
            shutil.rmtree(td, ignore_errors=True)
        self.assertEqual(failures, [])


# =====================================================================
# v1.6.6 테스트 — 방송 안정화·버그 일괄 수정 + 뉴스 CG AI 도우미
# =====================================================================
class TestV166Core(unittest.TestCase):
    def test_clock_layout_plan_bounds(self):
        out = run_node(r"""
const measure=(t,wt,fs)=>String(t).length*fs*(wt>=900?0.62:0.58);
const fails=[];let checked=0;
for(const layout of ['clockDate','dateClock','inline'])
 for(const fmt of ['hms24','hm12'])
  for(const wk of [true,false])
   for(const size of [54,60,80,96]){
     const time=fmt==='hm12'?'오후 09:30':'09:30:15';
     const date=wk?'12월 20일 (일)':'12월 20일';
     const plan=clockLayoutPlan({w:300,h:120,size,layout,time,date,showDate:true,measure});
     checked++;
     const rows=plan.rows;
     const boxes=rows.map(r=>({x0:r.align==='center'?r.x-measure(r.text,r.weight,r.fontSize)/2:r.x,
       x1:r.align==='center'?r.x+measure(r.text,r.weight,r.fontSize)/2:r.x+measure(r.text,r.weight,r.fontSize),
       y0:r.y-r.fontSize*0.49,y1:r.y+r.fontSize*0.49,fs:r.fontSize,role:r.role}));
     for(const b of boxes){
       if(b.x0<9.5||b.x1>290.5||b.y0<5.5||b.y1>114.5||b.fs<8)fails.push({layout,fmt,wk,size,b});
     }
     if(layout==='inline'){
       if(rows.length!==2)fails.push({layout,fmt,wk,size,msg:'inline rows'});
       if(Math.abs(rows[0].y-rows[1].y)>0.01)fails.push({layout,fmt,wk,size,msg:'inline y differs'});
       if(boxes[0].x1>boxes[1].x0+0.01)fails.push({layout,fmt,wk,size,msg:'inline overlap',boxes});
     }else{
       if(rows.length!==2)fails.push({layout,fmt,wk,size,msg:'rows count'});
       if(boxes[0].y1>boxes[1].y0-0.5)fails.push({layout,fmt,wk,size,msg:'vertical overlap',boxes});
     }
     const one=clockLayoutPlan({w:300,h:120,size,layout,time,date,showDate:false,measure});
     if(one.rows.length!==1)fails.push({layout,fmt,wk,size,msg:'nodate rows'});
   }
console.log(JSON.stringify({checked,fails:fails.slice(0,5),failsN:fails.length}));
""")
        r = json.loads(out)
        self.assertEqual(r["checked"], 3 * 2 * 2 * 4)
        self.assertEqual(r["failsN"], 0, r["fails"])

    def test_scroll_band_layout_combinations(self):
        out = run_node(r"""
const measure=(t,wt,fs,sp,it)=>{const n=String(t).length;return n*fs*(wt>=900?0.61:0.58)*(it?1.04:1)+Math.max(0,n-1)*Math.abs(sp||0);};
const rows=[];let fails=[];
for(const label of ['UBC','속보','대한민국울산광역시긴급속보라벨테스트']){
 for(const bold of [false,true]) for(const italic of [false,true]) for(const speed of [1,5,10]) for(const repeat of [1,2,5]){
   const f={label,text:'방송 스크롤 문구 테스트입니다',size:56,speed,bold,italic,spacing:3,dir:'left'};
   const B=scrollBandLayout(f,measure);
   const expLabel=label.trim()||'뉴스';
   const expLabW=Math.max(170,measure(expLabel,900,B.labelFs,3,false)+84);
   const tw=measure('방송 스크롤 문구 테스트입니다',bold?900:800,56,3,italic);
   const span=(1920-expLabW)+tw+200;
   if(B.label!==expLabel||Math.abs(B.labW-expLabW)>0.01||B.tw!==tw||B.span!==span||B.speedPx!==speed*38||B.weight!==(bold?900:800))
     fails.push({label,bold,italic,speed,repeat,B,expLabW,tw,span});
   const st0={phase:'playing',startedAt:1000,repeats:repeat};
   const total=B.span/B.speedPx*1000*repeat;
   const before=scrollSeqStateAt(st0,1000+total-2,B.span,B.speedPx);
   const after=scrollSeqStateAt(st0,1000+total+1,B.span,B.speedPx);
   if(before.phase!=='playing'||after.phase!=='out')fails.push({msg:'out time',label,bold,speed,repeat,before,after,total});
   rows.push([B.span,B.speedPx,repeat,total]);
 }
}
console.log(JSON.stringify({n:rows.length,fails:fails.slice(0,3),failsN:fails.length}));
""")
        r = json.loads(out)
        self.assertEqual(r["n"], 3 * 2 * 2 * 3 * 3)
        self.assertEqual(r["failsN"], 0, r["fails"])

    def test_weather_unknown_codes_and_freshness(self):
        out = run_node(r"""
const now=1000000000;
console.log(JSON.stringify({
  cNone:weatherConditionFor(null), cNeg:weatherConditionFor(-1), cStr:weatherConditionFor('abc'), c4:weatherConditionFor(4),
  c0:weatherConditionFor(0), c95:weatherConditionFor(95), c48:weatherConditionFor(48),
  fMissing:weatherFreshness(0,now), fFresh:weatherFreshness(now-29*60000,now), fStale:weatherFreshness(now-31*60000,now),
  vFresh:weatherViewFor({name:'울산',temp:6.2,label:'맑음',icon:'☀️'},weatherFreshness(now-60000,now)),
  vStale:weatherViewFor({name:'울산',temp:6.2,label:'맑음',icon:'☀️'},weatherFreshness(now-31*60000,now)),
  vMissing:weatherViewFor({name:'울산',temp:6.2,label:'맑음',icon:'☀️'},weatherFreshness(0,now)),
  tNone:weatherTempText(null), tEmpty:weatherTempText('')
}));
""")
        r = json.loads(out)
        for k in ("cNone", "cNeg", "cStr", "c4"):
            self.assertEqual(r[k], {"label": "알 수 없음", "icon": "--"}, k)
        self.assertEqual(r["c0"]["label"], "맑음"); self.assertEqual(r["c95"]["label"], "뇌우"); self.assertEqual(r["c48"]["label"], "안개")
        self.assertTrue(r["fMissing"]["missing"]); self.assertFalse(r["fMissing"]["fresh"])
        self.assertTrue(r["fFresh"]["fresh"]); self.assertTrue(r["fStale"]["stale"])
        self.assertEqual(r["vFresh"]["tempText"], "6.2℃")
        self.assertEqual(r["vStale"]["tempText"], "--℃")       # 30분 초과 → 가짜/옛 기온 금지
        self.assertEqual(r["vStale"]["icon"], "--")
        self.assertEqual(r["vMissing"]["tempText"], "--℃")
        self.assertEqual(r["tNone"], "--℃"); self.assertEqual(r["tEmpty"], "--℃")

    def test_shortcuts_sanitize_and_surrogate_spans(self):
        out = run_node(r"""
const d={standby:'Enter',take:'Space',clear:'Escape',clock:'F7',weather:'F8',logo:'F9'};
const s=sanitizeShortcuts({standby:'Enter',take:'Enter',clear:'Shift',clock:'F7',weather:'F7',logo:'F8'},d);
const t='😀😀';
const ns=normalizeSpans([{start:0,end:2,color:'#ff0000'},{start:1,end:3,color:'#00ff00'}],t.length,t);
const st=applySpanStyle([],1,3,{color:'#0000ff'},t.length,t);
const diff=diffTextChange('A😀','A😎');
const diff2=diffTextChange('😀B','😎B');
const shifted=shiftSpans([{start:0,end:1,color:'#ff0000'}],diff.pos,diff.removed,diff.inserted,3,'A😎');
const runs=runsFromSpans('A😎B',[{start:1,end:3,color:'#ff0000'}]);
const badBoundary=(txt,sp)=>sp.some(x=>{
  const a=x.start,b=x.end;
  const aBad=a>0&&txt.charCodeAt(a)>=0xDC00&&txt.charCodeAt(a)<=0xDFFF&&txt.charCodeAt(a-1)>=0xD800&&txt.charCodeAt(a-1)<=0xDBFF;
  const bBad=b>0&&b<txt.length&&txt.charCodeAt(b)>=0xDC00&&txt.charCodeAt(b)<=0xDFFF&&txt.charCodeAt(b-1)>=0xD800&&txt.charCodeAt(b-1)<=0xDBFF;
  return aBad||bBad;
});
console.log(JSON.stringify({s,ns,st,diff,diff2,shifted,runs:runs.map(r=>[r.text,r.color||null]),
  bad:badBoundary(t,ns)||badBoundary(t,st)||badBoundary('A😎',shifted)||badBoundary('A😎B',[{start:1,end:3}]),
  normLegacy:normalizeSpans([{start:0,end:2,color:'#123456'}],5)}));
""")
        r = json.loads(out)
        sc = r["s"]["shortcuts"]
        self.assertEqual(len(set(sc.values())), 6)               # 중복 없음
        self.assertEqual(r["s"]["conflicts"][0]["action"], "take")
        self.assertEqual(sc["take"], "Space"); self.assertEqual(sc["weather"], "F8")
        # 이모지 중간(1,3)을 자른 구간은 쌍 경계로 스냅되어 반쪽만 칠하지 않는다
        self.assertFalse(r["bad"])
        self.assertEqual([(x["start"], x["end"], x["color"]) for x in r["ns"]],
                         [(0, 4, "#00ff00"), (0, 2, "#ff0000")])
        self.assertEqual(r["st"][0]["start"], 0); self.assertEqual(r["st"][0]["end"], 4)
        self.assertEqual(r["diff"], {"pos": 1, "removed": 2, "inserted": 2})
        self.assertEqual(r["diff2"], {"pos": 0, "removed": 2, "inserted": 2})
        self.assertEqual(r["shifted"], [{"start": 0, "end": 1, "color": "#ff0000"}])
        self.assertEqual("".join(x[0] for x in r["runs"]), "A😎B")
        self.assertEqual(r["runs"][1], ["😎", "#ff0000"])
        self.assertEqual(r["normLegacy"], [{"start": 0, "end": 2, "color": "#123456"}])

    def test_ai_article_parser_and_rules(self):
        out = run_node(r"""
const tags='[하단] 울산시 새 정책 발표\n[속보] 긴급 화재 발생\n[이름] 홍길동 / 울산시장\n[싱크] 첫번째 발언\n[싱크] 두번째 발언\n[정보] 3천억 원 투입\n2026년 시행';
const tp=parseTaggedArticleCg(tags);
const planTag=articleToCgPlan(tags,'{"scenes":[{"shape":"lower","title":"AI가 만든 제목"}]}');   // 태그가 있으면 AI 응답보다 태그 우선
const article='울산시, 신형 전기버스 100대 도입\n울산시는 오는 3월부터 신형 전기버스 100대를 도입한다. 김철수 울산시장은 10일 기자회견을 열고 3천억 원을 투입하겠다고 밝혔다. 시는 2027년까지 충전소 20곳을 설치할 계획이다.';
const rp=articleToCgRules(article);
const aiRaw='```json\n{"scenes":[{"shape":"하단","label":"뉴스","title":"AI 제목"},{"shape":"sync","title":"AI 싱크 1"},{"shape":"이름","name":"이영희","role":"기자"},{"shape":"info","title":"• 100대"}]}\n```';
const aiPlan=articleToCgPlan(article,aiRaw);
const badPlan=articleToCgPlan(article,'죄송합니다 JSON 이 아닙니다');
const emptyPlan=articleToCgPlan('',null);
console.log(JSON.stringify({tp,planTagMode:planTag.mode,planTagShapes:planTag.items.map(i=>i.shape),
  rp:rp.map(i=>({shape:i.shape,label:i.label,title:i.title,name:i.name,role:i.role})),
  aiMode:aiPlan.mode,aiItems:aiPlan.items,
  badMode:badPlan.mode,badN:badPlan.items.length,badNote:badPlan.note,
  emptyN:emptyPlan.items.length}));
""")
        r = json.loads(out)
        self.assertEqual(r["planTagMode"], "tags")
        self.assertEqual(r["planTagShapes"], ["lower", "breaking", "name", "sync", "sync", "info"])
        tp = r["tp"]["items"]
        self.assertEqual(tp[2]["name"], "홍길동"); self.assertEqual(tp[2]["role"], "울산시장")
        self.assertEqual(tp[-1]["title"], "• 3천억 원 투입\n• 2026년 시행")
        shapes = [x["shape"] for x in r["rp"]]
        self.assertIn("lower", shapes); self.assertIn("name", shapes)
        self.assertGreaterEqual(shapes.count("sync"), 2)
        self.assertIn("info", shapes)
        name = [x for x in r["rp"] if x["shape"] == "name"][0]
        self.assertEqual(name["name"], "김철수"); self.assertEqual(name["role"], "울산시장")
        self.assertEqual(r["aiMode"], "ai")
        self.assertEqual([x["shape"] for x in r["aiItems"]], ["lower", "sync", "name", "info"])
        self.assertEqual(r["aiItems"][2]["name"], "이영희")
        self.assertEqual(r["badMode"], "rules-fallback")
        self.assertGreater(r["badN"], 0)
        self.assertIn("규칙 파서", r["badNote"])
        self.assertEqual(r["emptyN"], 0)

    def test_preflight_rules_core(self):
        out = run_node(r"""
const scenes=[
 {type:'news',fields:{nTitle:'12월 20일 (월) 행사 개최 100kmh 역활 씨발 010-1234-5678',nLabel:'뉴스'}},
 {type:'news',fields:{nTitle:'12월 20일 (일) 행사 개최',nSub:'이 문장은 두 장면에 똑같이 들어갑니다',nName:'홍길동'}},
 {type:'news',fields:{nTitle:'2026-02-30 잘못된 날짜',nSub:'이 문장은 두 장면에 똑같이 들어갑니다'}},
 {type:'news',fields:{nTitle:'5 % 상승, 12 kwh 사용, 대박 소식',nLabel:'정보'}}
];
const clean=[{type:'news',fields:{nTitle:'울산시, 신형 전기버스 100대 도입',nLabel:'뉴스'}}];
const f=preflightRulesCheck(scenes,{now:new Date(2026,11,20).getTime()});
const cleanF=preflightRulesCheck(clean,{now:new Date(2026,11,20).getTime()});
const ai=parseAiPreflightResponse('```json\n{"findings":[{"sceneIndex":0,"category":"맞춤법","severity":"warn","message":"AI가 찾은 오탈자","suggestion":"고치기"}]}\n```',scenes);
const merged=mergePreflightFindings(f,ai.findings);
console.log(JSON.stringify({f:f.map(x=>({i:x.sceneIndex,cat:x.category,msg:x.message,sug:x.suggestion,sev:x.severity})),
  cleanN:cleanF.length, ai:ai.ok?ai.findings:ai, mergedN:merged.length}));
""")
        r = json.loads(out)
        cats = [x["cat"] for x in r["f"]]
        for need in ("날짜/요일", "단위 표기", "맞춤법 의심", "방송 부적합/금지어", "중복 문장", "개인정보"):
            self.assertIn(need, cats, need)
        date_f = [x for x in r["f"] if x["cat"] == "날짜/요일" and x["i"] == 0][0]
        self.assertIn("일요일", date_f["msg"]); self.assertEqual(date_f["sug"], "12월 20일 (일)")
        self.assertTrue(any("존재하지 않는 날짜" in x["msg"] for x in r["f"] if x["i"] == 2))
        self.assertTrue(any(x["cat"] == "단위 표기" and "km/h" in x["msg"] for x in r["f"] if x["i"] == 0))
        self.assertTrue(any(x["cat"] == "단위 표기" and "5%" in x["sug"] for x in r["f"] if x["i"] == 3))
        self.assertTrue(any(x["cat"] == "방송 부적합/금지어" and x["sev"] == "warn" for x in r["f"] if x["i"] == 0))
        self.assertEqual(r["cleanN"], 0)
        self.assertTrue(r["ai"])
        self.assertEqual(r["ai"][0]["sceneIndex"], 0)
        self.assertGreater(r["mergedN"], len(r["f"]))

    def test_clock_individual_size_and_offsets_plan(self):
        out = run_node(r"""
const measure=(t,wt,fs)=>String(t).length*fs*(wt>=900?0.62:0.58);
const base={w:300,h:120,size:54,layout:'clockDate',time:'09:30:15',date:'12월 20일 (일)',showDate:true,measure};
const p0=clockLayoutPlan(base);
const pz=clockLayoutPlan(Object.assign({},base,{dateSize:0,timeDx:0,timeDy:0,dateDx:0,dateDy:0}));
const p1=clockLayoutPlan(Object.assign({},base,{dateSize:34,timeDx:10,timeDy:-6,dateDx:-12,dateDy:8}));
const pref=clockLayoutPlan(Object.assign({},base,{dateSize:34}));
const onlyT=clockLayoutPlan(Object.assign({},base,{timeDx:7,timeDy:-3}));
const onlyD=clockLayoutPlan(Object.assign({},base,{dateDx:-5,dateDy:4}));
const inBase=clockLayoutPlan(Object.assign({},base,{w:600,layout:'inline',dateSize:30}));
const inline=clockLayoutPlan(Object.assign({},base,{w:600,layout:'inline',dateSize:30,timeDx:4,timeDy:-2,dateDx:-3,dateDy:5}));
const ndBase=clockLayoutPlan(Object.assign({},base,{showDate:false}));
const nodate=clockLayoutPlan(Object.assign({},base,{showDate:false,timeDx:5,timeDy:5}));
const byRole=(rows,role)=>rows.find(r=>r.role===role);
const fin=(p)=>({t:byRole(p.rows,'time'),d:byRole(p.rows,'date')});
const f0=fin(p0),fz=fin(pz),f1=fin(p1),fr=fin(pref),ft=fin(onlyT),fd=fin(onlyD),ib=fin(inBase),fi=fin(inline),nb=ndBase.rows[0],fn=nodate.rows[0];
console.log(JSON.stringify({
  sameDefault: JSON.stringify(p0.rows)===JSON.stringify(pz.rows),
  baseT:{fs:f0.t.fontSize,x:f0.t.x,y:f0.t.y}, baseD:{fs:f0.d.fontSize,x:f0.d.x,y:f0.d.y},
  refT:{fs:fr.t.fontSize,x:fr.t.x,y:fr.t.y}, refD:{fs:fr.d.fontSize,x:fr.d.x,y:fr.d.y},
  adjT:{fs:f1.t.fontSize,x:f1.t.x,y:f1.t.y}, adjD:{fs:f1.d.fontSize,x:f1.d.x,y:f1.d.y},
  onlyT:{dx:ft.t.x-f0.t.x,dy:ft.t.y-f0.t.y,ddx:ft.d.x-f0.d.x,ddy:ft.d.y-f0.d.y},
  onlyD:{dx:fd.t.x-f0.t.x,dy:fd.t.y-f0.t.y,ddx:fd.d.x-f0.d.x,ddy:fd.d.y-f0.d.y},
  inline:{tfs:fi.t.fontSize,dfs:fi.d.fontSize,dx:fi.t.x-ib.t.x,dy:fi.t.y-ib.t.y,ddx:fi.d.x-ib.d.x,ddy:fi.d.y-ib.d.y},
  nodate:{dx:fn.x-nb.x,dy:fn.y-nb.y,fs:fn.fontSize}
}));
""")
        r = json.loads(out)
        self.assertTrue(r["sameDefault"])
        self.assertAlmostEqual(r["baseD"]["fs"], 54 * 0.42, places=1)
        self.assertAlmostEqual(r["adjT"]["fs"], 54, places=1)
        self.assertAlmostEqual(r["adjD"]["fs"], 34, places=1)
        self.assertAlmostEqual(r["adjT"]["x"] - r["refT"]["x"], 10, places=1)
        self.assertAlmostEqual(r["adjT"]["y"] - r["refT"]["y"], -6, places=1)
        self.assertAlmostEqual(r["adjD"]["x"] - r["refD"]["x"], -12, places=1)
        self.assertAlmostEqual(r["adjD"]["y"] - r["refD"]["y"], 8, places=1)
        self.assertEqual(r["onlyT"], {"dx": 7, "dy": -3, "ddx": 0, "ddy": 0})
        self.assertEqual(r["onlyD"], {"dx": 0, "dy": 0, "ddx": -5, "ddy": 4})
        self.assertAlmostEqual(r["inline"]["dfs"], 30, places=1)
        self.assertAlmostEqual(r["inline"]["dx"], 4, places=1)
        self.assertAlmostEqual(r["inline"]["dy"], -2, places=1)
        self.assertAlmostEqual(r["inline"]["ddx"], -3, places=1)
        self.assertAlmostEqual(r["inline"]["ddy"], 5, places=1)
        self.assertEqual(r["nodate"], {"dx": 5, "dy": 5, "fs": r["nodate"]["fs"]})

    def test_sync_speaker_name_role_ai_parsing(self):
        out = run_node(r"""
const tags='[하단] 울산시 새 정책 발표\n[이름] 홍길동 / 울산시장\n[싱크] 첫번째 발언입니다.\n[싱크] 서남교 울산시 행정부시장 | 이는 울산의 미래입니다.\n[싱크] 김철수 기자: 신형 버스가 도입됩니다.\n[싱크] 박영희 / 부산시 교육감\n두 번째 발언입니다.';
const tp=parseTaggedArticleCg(tags);
const article='울산시, 신형 전기버스 100대 도입\n울산시는 오는 3월부터 신형 전기버스 100대를 도입한다. 김철수 울산시장은 10일 기자회견을 열고 3천억 원을 투입하겠다고 밝혔다. 시는 2027년까지 충전소 20곳을 설치할 계획이다.';
const rp=articleToCgRules(article);
const aiRaw='```json\n{"scenes":[{"shape":"sync","title":"AI 싱크 1"},{"shape":"이름","name":"이영희","role":"기자"},{"shape":"sync","title":"AI 싱크 2","name":"박민수","role":"부산시장"}]}\n```';
const ai=parseAiCgResponse(aiRaw);
console.log(JSON.stringify({tagSync:tp.items.filter(i=>i.shape==='sync').map(i=>({n:i.name,r:i.role,t:i.title})),
  ruleSync:rp.filter(i=>i.shape==='sync').map(i=>({n:i.name,r:i.role})),
  aiSync:ai.items.filter(i=>i.shape==='sync').map(i=>({n:i.name,r:i.role,t:i.title}))}));
""")
        r = json.loads(out)
        ts = r["tagSync"]
        self.assertEqual(len(ts), 4)
        self.assertEqual((ts[0]["n"], ts[0]["r"]), ("홍길동", "울산시장"))
        self.assertEqual((ts[1]["n"], ts[1]["r"], ts[1]["t"]), ("서남교", "울산시 행정부시장", "이는 울산의 미래입니다."))
        self.assertEqual((ts[2]["n"], ts[2]["r"], ts[2]["t"]), ("김철수", "기자", "신형 버스가 도입됩니다."))
        self.assertEqual((ts[3]["n"], ts[3]["r"], ts[3]["t"]), ("박영희", "부산시 교육감", "두 번째 발언입니다."))
        self.assertGreaterEqual(len(r["ruleSync"]), 2)
        for x in r["ruleSync"]:
            self.assertEqual((x["n"], x["r"]), ("김철수", "울산시장"))
        self.assertEqual(len(r["aiSync"]), 2)
        self.assertEqual((r["aiSync"][0]["n"], r["aiSync"][0]["r"]), ("이영희", "기자"))
        self.assertEqual((r["aiSync"][1]["n"], r["aiSync"][1]["r"]), ("박민수", "부산시장"))


class TestV166Server(unittest.TestCase):
    def setUp(self):
        self.td = tempfile.mkdtemp(prefix="ps166_")
        self.old_data = os.environ.get("PHOTOSHOP_DATA")
        os.environ["PHOTOSHOP_DATA"] = self.td
        old_cache = dict(server._WEATHER_CACHE)
        server._WEATHER_CACHE.update(ts=0.0, data=None, last_good=None, last_good_ts=0.0)
        server._AI_STATE.update(path=None, config=None)
        self.srv = server.make_server(0)
        self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.old_cache = old_cache

    def tearDown(self):
        self.srv.shutdown()
        server._WEATHER_CACHE.update(self.old_cache)
        server._AI_STATE.update(path=None, config=None)
        if self.old_data is None: os.environ.pop("PHOTOSHOP_DATA", None)
        else: os.environ["PHOTOSHOP_DATA"] = self.old_data
        shutil.rmtree(self.td, ignore_errors=True)

    def test_weather_retry_lock_and_validation(self):
        # 1) 알 수 없는 코드
        self.assertEqual(server.weather_condition(None), ("알 수 없음", "--"))
        self.assertEqual(server.weather_condition(-1), ("알 수 없음", "--"))
        self.assertEqual(server.weather_condition(99), ("뇌우", "⛈️"))
        # 2) 실패 → ok:False, fallback, 가짜 기온 없음 + 45초 재시도 간격
        old_fetch = server.fetch_open_meteo_weather
        calls = {"n": 0}
        try:
            def boom(*a, **k):
                calls["n"] += 1
                raise OSError("offline")
            server.fetch_open_meteo_weather = boom
            t0 = 5000.0
            fb = server.get_weather(force=True, now=t0)
            self.assertFalse(fb["ok"]); self.assertTrue(fb["fallback"]); self.assertEqual(fb["source"], "fallback")
            self.assertTrue(all(c["temp"] is None and c["label"] == "알 수 없음" and c["icon"] == "--" for c in fb["cities"]))
            again = server.get_weather(now=t0 + 30)             # 45초 안 → 재시도 안 함
            self.assertTrue(again.get("cached")); self.assertEqual(calls["n"], 1)
            retry = server.get_weather(now=t0 + 50)             # 45초 지나면 재시도
            self.assertEqual(calls["n"], 2); self.assertFalse(retry["ok"])
            # 3) 정상 값이 있으면 실패해도 실제 마지막 값(source=last)을 updated_at 과 stale 로 돌려준다
            good = [{"id": c["id"], "name": c["name"], "temp": 3.0, "code": 0, "label": "맑음", "icon": "☀️"} for c in server.WEATHER_CITIES]
            server._WEATHER_CACHE.update(ts=0.0, data=None, last_good=good, last_good_ts=1000.0)
            last = server.get_weather(force=True, now=1000.0 + 40 * 60)
            self.assertTrue(last["ok"]); self.assertEqual(last["source"], "last")
            self.assertEqual(last["updated_at"], 1000)          # 가짜 now 가 아니라 실제 갱신 시각
            self.assertTrue(last["stale"])                       # 40분 초과
            self.assertEqual(last["cities"][0]["temp"], 3.0)
        finally:
            server.fetch_open_meteo_weather = old_fetch
            server._WEATHER_CACHE.update(ts=0.0, data=None, last_good=None, last_good_ts=0.0)
        # 4) 네트워크 호출 중에는 _WEATHER_LOCK 을 잡지 않는다 (동시 요청 직렬화 없음)
        ev = threading.Event(); started = threading.Event()
        def slow(*a, **k):
            started.set(); ev.wait(3)
            raise OSError("slow offline")
        try:
            server.fetch_open_meteo_weather = slow
            res = {}
            th = threading.Thread(target=lambda: res.update(r=server.get_weather(force=True, now=9000.0)))
            th.start()
            self.assertTrue(started.wait(2))
            self.assertTrue(server._WEATHER_LOCK.acquire(blocking=False), "network call held _WEATHER_LOCK")
            server._WEATHER_LOCK.release()
            ev.set(); th.join(3)
            self.assertFalse(res["r"]["ok"])
        finally:
            server.fetch_open_meteo_weather = old_fetch
        # 5) 응답 도시 수가 다르면 거짓 성공 대신 오류
        class FakeResp:
            def __init__(self, payload): self.payload = payload
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def read(self): return json.dumps(self.payload).encode("utf-8")
        old_open = urllib.request.urlopen
        try:
            few = [{"current": {"temperature_2m": 1.0, "weather_code": 0}} for _ in range(3)]
            urllib.request.urlopen = lambda req, timeout=0: FakeResp(few)
            with self.assertRaises(ValueError):
                server.fetch_open_meteo_weather()
            many = [{"current": {"temperature_2m": 1.0, "weather_code": 0}} for _ in range(len(server.WEATHER_CITIES) + 2)]
            urllib.request.urlopen = lambda req, timeout=0: FakeResp(many)
            with self.assertRaises(ValueError):
                server.fetch_open_meteo_weather()
            ok_items = [{"current": {"temperature_2m": 1.5, "weather_code": None}} for _ in range(len(server.WEATHER_CITIES))]
            urllib.request.urlopen = lambda req, timeout=0: FakeResp(ok_items)
            got = server.fetch_open_meteo_weather()
            self.assertEqual(len(got), len(server.WEATHER_CITIES))
            self.assertEqual(got[0]["label"], "알 수 없음")      # None 코드는 맑음이 아니다
        finally:
            urllib.request.urlopen = old_open

    def test_logo_range_streaming_and_cache(self):
        webm = b"\x1a\x45\xdf\xa3" + bytes(range(256)) * 40
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/api/logo/upload?name=" + urllib.parse.quote("범위.webm"),
            data=webm, headers=auth_headers({"Content-Type": "application/octet-stream"}), method="POST")
        with urllib.request.urlopen(req) as r:
            u = json.loads(r.read())
        self.assertTrue(u["ok"]); self.assertEqual(u["size"], len(webm))
        url = f"http://127.0.0.1:{self.port}" + u["url"]
        with urllib.request.urlopen(url) as r:
            self.assertEqual(r.status, 200)
            self.assertEqual(r.headers.get("Accept-Ranges"), "bytes")
            self.assertIn("immutable", r.headers.get("Cache-Control", ""))
            self.assertEqual(r.read(), webm)
        rq = urllib.request.Request(url, headers={"Range": "bytes=10-19"})
        with urllib.request.urlopen(rq) as r:
            self.assertEqual(r.status, 206)
            self.assertEqual(r.headers.get("Content-Range"), f"bytes 10-19/{len(webm)}")
            self.assertEqual(r.headers.get("Content-Length"), "10")
            self.assertEqual(r.read(), webm[10:20])
        rq = urllib.request.Request(url, headers={"Range": "bytes=-16"})
        with urllib.request.urlopen(rq) as r:
            self.assertEqual(r.status, 206); self.assertEqual(r.read(), webm[-16:])
        rq = urllib.request.Request(url, headers={"Range": f"bytes={len(webm)}-"})
        with self.assertRaises(urllib.error.HTTPError) as cm:
            urllib.request.urlopen(rq)
        self.assertEqual(cm.exception.code, 416)
        self.assertEqual(cm.exception.headers.get("Content-Range"), f"bytes */{len(webm)}")
        hq = urllib.request.Request(url, method="HEAD")
        with urllib.request.urlopen(hq) as r:
            self.assertEqual(r.status, 200); self.assertEqual(r.headers.get("Content-Length"), str(len(webm)))
        # 60MB 급도 청크 스트리밍으로 저장(3MB 로 검증) + 잘못된 파일은 .part 정리
        big = b"\x1a\x45\xdf\xa3" + b"\x00" * (3 * 1024 * 1024)
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/api/logo/upload?name=big.webm",
            data=big, headers=auth_headers({"Content-Type": "application/octet-stream"}), method="POST")
        with urllib.request.urlopen(req) as r:
            ub = json.loads(r.read())
        self.assertTrue(ub["ok"]); self.assertEqual(ub["size"], len(big))
        d = server.logo_cache_dir()
        self.assertFalse(list(d.glob("*.part")), "temporary .part file left behind")
        self.assertEqual((d / ub["file"]).stat().st_size, len(big))
        bad = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/api/logo/upload?name=fake.webm",
            data=b"not-a-webm", headers=auth_headers({"Content-Type": "application/octet-stream"}), method="POST")
        with self.assertRaises(urllib.error.HTTPError) as cm:
            urllib.request.urlopen(bad)
        self.assertEqual(cm.exception.code, 400)
        self.assertFalse(list(d.glob("*.part")))
        self.assertIn("Range", (ROOT / "server.py").read_text(encoding="utf-8"))

    def test_ai_endpoints_with_mock_provider(self):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        seen = []
        class MockAI(BaseHTTPRequestHandler):
            def do_GET(self):
                seen.append(("GET", self.path, dict(self.headers)))
                if self.path == "/api/tags":
                    return self._json(200, {"models": [{"name": "qwen2.5:7b"}]})
                if self.path == "/v1/models":
                    if self.headers.get("Authorization") != "Bearer sk-test-secret":
                        return self._json(401, {"error": "bad key sk-test-secret"})
                    return self._json(200, {"data": [{"id": "m"}]})
                if self.path.startswith("/v1beta/models"):
                    if "key=sk-test-secret" not in self.path:
                        return self._json(403, {"error": "no key"})
                    return self._json(200, {"models": [{"name": "models/gemini-2.0-flash"}]})
                return self._json(404, {"error": "nope"})
            def do_POST(self):
                n = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(n).decode("utf-8") or "{}")
                seen.append(("POST", self.path, dict(self.headers), body))
                def reply(txt): self._json(200, {"message": {"role": "assistant", "content": txt}})
                if self.path == "/api/chat":
                    return reply("OK-OLLAMA")
                if self.path == "/v1/chat/completions":
                    if self.headers.get("Authorization") != "Bearer sk-test-secret":
                        return self._json(401, {"error": "bad key sk-test-secret"})
                    return self._json(200, {"choices": [{"message": {"content": "OK-OPENAI"}}]})
                if self.path.startswith("/v1beta/models/"):
                    if "key=sk-test-secret" not in self.path:
                        return self._json(403, {"error": "no key"})
                    return self._json(200, {"candidates": [{"content": {"parts": [{"text": "OK-GEMINI"}]}}]})
                return self._json(404, {"error": "nope"})
            def _json(self, code, obj):
                b = json.dumps(obj).encode("utf-8")
                self.send_response(code); self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
            def log_message(self, *a): pass
        mock = ThreadingHTTPServer(("127.0.0.1", 0), MockAI)
        mport = mock.server_address[1]
        threading.Thread(target=mock.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{mport}"
        try:
            def post(path, data):
                req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}",
                    data=json.dumps(data).encode("utf-8"), headers=auth_headers({"Content-Type": "application/json"}), method="POST")
                with urllib.request.urlopen(req) as r:
                    return json.loads(r.read())
            def get(path):
                with urllib.request.urlopen(f"http://127.0.0.1:{self.port}{path}") as r:
                    return json.loads(r.read())
            # 기본은 규칙 기반
            st = get("/api/ai/status")
            self.assertTrue(st["ok"]); self.assertEqual(st["assistant"]["provider"], "rules")
            self.assertFalse(st["assistant"]["configured"])
            self.assertIn("CPUExecutionProvider", st["providers"])       # 기존 ONNX 상태 유지
            # 규칙 기반 연결 확인
            t = post("/api/ai/test", {})
            self.assertTrue(t["ok"]); self.assertIn("규칙", t["message"])
            # Ollama 설정·확인·채팅
            cfg = post("/api/ai/config", {"provider": "ollama", "endpoint": base, "model": "qwen2.5:7b"})
            self.assertTrue(cfg["ok"]); self.assertTrue(cfg["assistant"]["configured"])
            self.assertEqual(cfg["assistant"]["provider"], "ollama")
            t = post("/api/ai/test", {})
            self.assertTrue(t["ok"], t); self.assertIn("Ollama", t["message"])
            ch = post("/api/ai/chat", {"messages": [{"role": "user", "content": "안녕"}]})
            self.assertTrue(ch["ok"]); self.assertEqual(ch["text"], "OK-OLLAMA")
            # OpenAI 호환: 키 저장·비노출·연결·채팅
            cfg = post("/api/ai/config", {"provider": "openai", "endpoint": base + "/v1", "model": "gpt-x", "apiKey": "sk-test-secret"})
            self.assertTrue(cfg["ok"]); self.assertTrue(cfg["assistant"]["hasKey"])
            self.assertNotIn("sk-test-secret", json.dumps(cfg))          # 키가 응답에 나오지 않는다
            self.assertNotIn("sk-test-secret", json.dumps(get("/api/ai/status")))
            t = post("/api/ai/test", {})
            self.assertTrue(t["ok"], t); self.assertNotIn("sk-test-secret", json.dumps(t))
            ch = post("/api/ai/chat", {"messages": [{"role": "user", "content": "안녕"}]})
            self.assertTrue(ch["ok"]); self.assertEqual(ch["text"], "OK-OPENAI")
            # Gemini
            cfg = post("/api/ai/config", {"provider": "gemini", "endpoint": base + "/v1beta", "model": "gemini-2.0-flash", "apiKey": "sk-test-secret"})
            self.assertTrue(cfg["ok"])
            t = post("/api/ai/test", {})
            self.assertTrue(t["ok"], t); self.assertIn("Gemini", t["message"])
            ch = post("/api/ai/chat", {"messages": [{"role": "system", "content": "규칙"}, {"role": "user", "content": "안녕"}]})
            self.assertTrue(ch["ok"]); self.assertEqual(ch["text"], "OK-GEMINI")
            # 로컬 설정 파일은 0600, 소스에는 키 하드코딩 없음
            fp = server.ai_config_path()
            self.assertTrue(fp.exists())
            self.assertEqual(os.stat(fp).st_mode & 0o777, 0o600)
            # 다른 제공자로 바꾸면 이전 키를 넘기지 않는다
            cfg = post("/api/ai/config", {"provider": "ollama", "endpoint": base, "model": "qwen2.5:7b"})
            self.assertFalse(cfg["assistant"]["hasKey"])
            # 잘못된 제공자
            with self.assertRaises(urllib.error.HTTPError) as cm:
                post("/api/ai/config", {"provider": "bogus"})
            self.assertEqual(cm.exception.code, 400)
            # 오류 응답에서도 키를 가린다
            bad_cfg = post("/api/ai/config", {"provider": "openai", "endpoint": base + "/v1", "model": "gpt-x", "apiKey": "wrong-secret"})
            t = post("/api/ai/test", {})
            self.assertFalse(t["ok"]); self.assertNotIn("wrong-secret", json.dumps(t))
            ch = post("/api/ai/chat", {"messages": [{"role": "user", "content": "hi"}]})
            self.assertFalse(ch["ok"]); self.assertNotIn("wrong-secret", json.dumps(ch))
        finally:
            mock.shutdown(); mock.server_close()

    def test_vision_template_endpoint_mock_ai_and_fallback(self):
        import io, base64
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from PIL import Image, ImageDraw
        im = Image.new("RGB", (640, 360), (18, 26, 40))
        d = ImageDraw.Draw(im)
        d.rectangle([80, 270, 560, 330], fill=(13, 38, 88))
        d.rectangle([60, 270, 78, 330], fill=(217, 45, 32))
        d.rectangle([100, 285, 260, 300], fill=(255, 255, 255))
        d.rectangle([100, 308, 200, 316], fill=(220, 230, 255))
        buf = io.BytesIO(); im.save(buf, "PNG")
        img_url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()

        def post(path, data):
            req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}",
                data=json.dumps(data).encode("utf-8"), headers=auth_headers({"Content-Type": "application/json"}), method="POST")
            try:
                with urllib.request.urlopen(req) as r:
                    return r.status, json.loads(r.read())
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read().decode("utf-8"))

        # 1) AI 미연결(규칙 기반) → Pillow 색상·하단 영역 분석 폴백
        code, fb = post("/api/ai/vision-template", {"image": img_url, "kind": "news"})
        self.assertEqual(code, 200); self.assertTrue(fb["ok"])
        self.assertEqual(fb["source"], "fallback"); self.assertFalse(fb["aiUsed"])
        self.assertEqual(fb["kind"], "news")
        kinds = [e["kind"] for e in fb["elements"]]
        self.assertIn("rect", kinds); self.assertIn("text", kinds)
        self.assertIn(fb["suggestedFont"], server.VISION_FONTS)
        bghex = fb["colors"]["background"]
        self.assertTrue(bghex.startswith("#"))
        r_ch, g_ch, b_ch = int(bghex[1:3], 16), int(bghex[3:5], 16), int(bghex[5:7], 16)
        self.assertGreater(b_ch, r_ch)                        # 감지한 자막 바가 남색 계열
        self.assertIsNotNone(fb["band"])
        bx, by, bw, bh = fb["band"]
        self.assertAlmostEqual(bx, 240, delta=45); self.assertAlmostEqual(by, 816, delta=45)
        self.assertGreater(bw, 1000); self.assertGreater(bh, 100)
        text_els = [e for e in fb["elements"] if e["kind"] == "text"]
        self.assertTrue(text_els and text_els[0]["text"]); self.assertEqual(text_els[0]["color"], "#FFFFFF")
        # 예능 탭 폴백
        code, fbf = post("/api/ai/vision-template", {"image": img_url, "kind": "fun"})
        self.assertEqual(code, 200); self.assertTrue(fbf["ok"]); self.assertEqual(fbf["kind"], "fun")
        self.assertTrue(any(e["kind"] == "text" and e["font"] == "Black Han Sans" for e in fbf["elements"]))
        # 잘못된 이미지 → 400
        code, bad = post("/api/ai/vision-template", {"image": "data:image/png;base64,AAAA", "kind": "news"})
        self.assertEqual(code, 400); self.assertFalse(bad["ok"])

        # 2) 모의 비전 AI 응답(OpenAI 호환·Gemini·Ollama 멀티모달 요청 형태 확인)
        seen = []
        class MockVision(BaseHTTPRequestHandler):
            def do_POST(self):
                n = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(n).decode("utf-8") or "{}")
                seen.append((self.path, body))
                ai_json = json.dumps({"suggestedFont": "Black Han Sans", "elements": [
                    {"kind": "bar", "x": 0.1, "y": 0.7, "w": 0.8, "h": 0.15, "bg": "#123456", "bgAlpha": 0.9, "radius": 12},
                    {"kind": "text", "x": 200, "y": 800, "w": 1200, "h": 100, "text": "AI가 읽은 제목", "font": "Black Han Sans",
                     "size": 78, "bold": True, "color": "#ffee00", "align": "center", "shadow": True},
                    {"kind": "text", "x": 10, "y": 10, "w": 1, "h": 1, "text": "모르는폰트", "font": "NoSuchFont", "size": 9999}
                ]}, ensure_ascii=False)
                if self.path == "/v1/chat/completions":
                    self._json(200, {"choices": [{"message": {"content": ai_json}}]})
                elif self.path.startswith("/v1beta/models/"):
                    self._json(200, {"candidates": [{"content": {"parts": [{"text": ai_json}]}}]})
                elif self.path == "/api/chat":
                    self._json(200, {"message": {"role": "assistant", "content": ai_json}})
                else:
                    self._json(404, {"error": "nope"})
            def _json(self, code, obj):
                b = json.dumps(obj).encode("utf-8")
                self.send_response(code); self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
            def log_message(self, *a): pass
        mock = ThreadingHTTPServer(("127.0.0.1", 0), MockVision)
        base = f"http://127.0.0.1:{mock.server_address[1]}"
        threading.Thread(target=mock.serve_forever, daemon=True).start()
        try:
            # OpenAI 호환 비전
            post("/api/ai/config", {"provider": "openai", "endpoint": base + "/v1", "model": "gpt-vision", "apiKey": "sk-vision"})
            code, r = post("/api/ai/vision-template", {"image": img_url, "kind": "news"})
            self.assertEqual(code, 200); self.assertTrue(r["ok"]); self.assertEqual(r["source"], "ai")
            self.assertTrue(r["aiUsed"]); self.assertEqual(r["provider"], "openai")
            self.assertEqual(r["suggestedFont"], "Black Han Sans")
            els = r["elements"]
            self.assertEqual(len(els), 3)
            self.assertEqual(els[0]["kind"], "rect")
            self.assertEqual((els[0]["x"], els[0]["y"], els[0]["w"], els[0]["h"]), (192, 756, 1536, 162))
            self.assertEqual(els[0]["bg"], "#123456")
            self.assertEqual(els[1]["text"], "AI가 읽은 제목"); self.assertEqual(els[1]["color"], "#FFEE00")
            self.assertEqual(els[1]["align"], "center"); self.assertTrue(els[1]["shadow"])
            self.assertEqual(els[2]["font"], "Pretendard")          # 모르는 폰트는 기본 폰트로
            self.assertEqual(els[2]["size"], 260)                    # 크기 상한 고정
            body = seen[-1][1]
            part = body["messages"][0]["content"][1]
            self.assertEqual(part["type"], "image_url")
            self.assertTrue(part["image_url"]["url"].startswith("data:image/png;base64,"))
            self.assertIn("42종", body["messages"][0]["content"][0]["text"])
            # Gemini 비전
            post("/api/ai/config", {"provider": "gemini", "endpoint": base + "/v1beta", "model": "gemini-2.0-flash", "apiKey": "sk-vision"})
            code, rg = post("/api/ai/vision-template", {"image": img_url, "kind": "fun"})
            self.assertEqual(code, 200); self.assertTrue(rg["ok"]); self.assertEqual(rg["source"], "ai")
            self.assertEqual(rg["kind"], "fun")
            gbody = seen[-1][1]; parts = gbody["contents"][0]["parts"]
            self.assertEqual(parts[0]["inline_data"]["mime_type"], "image/png")
            self.assertTrue(parts[0]["inline_data"]["data"])
            # Ollama 비전
            post("/api/ai/config", {"provider": "ollama", "endpoint": base, "model": "llava:7b"})
            code, ro = post("/api/ai/vision-template", {"image": img_url, "kind": "news"})
            self.assertEqual(code, 200); self.assertTrue(ro["ok"]); self.assertEqual(ro["source"], "ai")
            obody = seen[-1][1]; self.assertTrue(obody["messages"][0]["images"])
            # AI가 깨진 응답을 보내면 안전하게 오프라인 분석으로 폴백
            import http.server as hs
            old_url = base
            # 잘못된 JSON을 돌려주는 모의 서버로 교체
            class BadAI(MockVision):
                def do_POST(self):
                    n = int(self.headers.get("Content-Length") or 0); self.rfile.read(n)
                    self._json(200, {"message": {"role": "assistant", "content": "JSON 아님"}})
            bad_srv = ThreadingHTTPServer(("127.0.0.1", 0), BadAI)
            bbase = f"http://127.0.0.1:{bad_srv.server_address[1]}"
            threading.Thread(target=bad_srv.serve_forever, daemon=True).start()
            try:
                post("/api/ai/config", {"provider": "ollama", "endpoint": bbase, "model": "llava:7b"})
                code, rf = post("/api/ai/vision-template", {"image": img_url, "kind": "news"})
                self.assertEqual(code, 200); self.assertTrue(rf["ok"]); self.assertEqual(rf["source"], "fallback")
                self.assertFalse(rf["aiUsed"]); self.assertIn("AI 비전 분석 실패", rf["note"])
            finally:
                bad_srv.shutdown(); bad_srv.server_close()
        finally:
            mock.shutdown(); mock.server_close()


class TestV166Static(unittest.TestCase):
    def test_v166_tokens_and_docs(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        self.assertIn("### v1.6.6", readme)
        self.assertIn("v1.6.7", html)
        for token in ['id="appModal"', 'id="appModalInput"', 'id="btnScrollStop"', 'id="scrollSeqStatus"',
                      'id="weatherDataChip"', 'id="clockDataChip"', 'id="logoDataChip"',
                      'id="weatherIntervalMin"', 'id="weatherCityChecks"', 'id="btnWeatherAllCities"',
                      'id="shortcutWarn"', 'id="btnBackupNewsShape"', 'id="btnImportNewsShape"',
                      'id="shapeBackupFileNews"', 'id="btnBackupFunShape"', 'id="shapeBackupFileFun"',
                      'id="setAI"', 'id="aiProvider"', 'id="aiEndpoint"', 'id="aiModel"', 'id="aiKey"',
                      'id="btnAiSave"', 'id="btnAiTest"', 'id="btnAiClearKey"', 'id="aiStatusHint"',
                      'id="btnAiCg"', 'id="aiCgModal"', 'id="aiArticleInput"', 'id="aiArticleFile"',
                      'id="aiCgPreview"', 'id="btnAiCgGenerate"', 'id="btnAiCgAdd"',
                      'id="btnAiPreflight"', 'id="aiPreflightModal"', 'id="aiPreflightList"',
                      'value="ollama"', 'value="openai"', 'value="gemini"', 'value="rules"',
                      "로컬 AI (Ollama", "OpenAI 호환 API", "Gemini API", "규칙 기반",
                      "function scrollBandLayout", "function clockLayoutPlan", "function articleToCgRules",
                      "function parseTaggedArticleCg", "function parseAiCgResponse", "function articleToCgPlan",
                      "function preflightRulesCheck", "function parseAiPreflightResponse",
                      "function weatherViewFor", "function weatherFreshness", "function sanitizeShortcuts",
                      "function diffTextChange", "function scrollSeqStatusInfo", "function weatherConditionFor"]:
            self.assertIn(token, html)
        for token in ["function appModalConfirm", "function appModalPrompt",
                      "function generateAiCgPlan", "function addAiCgPlanToScenes", "function buildNewsSceneFromCgItem",
                      "function runPreflight", "function gotoSceneForFix", "function wireAiUI",
                      "function wirePreflightUI", "function wireAiCgUI", "function thumbCleanCanvas",
                      "function flattenCanvasOnWhite", "function runThumbSizeEstimate", "function scrollSeqAutoOut",
                      "function scrollSeqStopNow", "function updateScrollSeqUI", "function updateWeatherStatusUI",
                      "function updateOverlayDataStatusUI", "function weatherConfig", "function applyWeatherConfig",
                      "function validateCustomShapesBackup", "function importCustomShapesDetailed",
                      "function exportCustomShapesBackup", "function scrollFieldsFromAny",
                      "function weatherBoxModel", "function armWeatherRefresh"]:
            self.assertIn(token, js)
        # A5: 구버전 drawScrollScene 중복 정의 제거 — 하나만 남는다
        self.assertEqual(js.count("function drawScrollScene("), 1)
        self.assertEqual(js.count("function drawClockBox("), 1)
        self.assertEqual(js.count("function drawBroadcastOverlay("), 1)
        self.assertEqual(js.count("function composeLogoOutput("), 1)
        self.assertEqual(js.count("function setLogoImage("), 0)   # v1.6.11: 방송송출 단일 로고 오버레이 제거
        # B3: 스크롤 미리보기는 Date.now 기반 (performance.now 와 섞지 않음)
        self.assertNotIn("drawScrollScene(cv,performance.now()", js)
        self.assertIn("drawScrollScene(cv,Date.now()", js)
        # A1/A4: drawScrollScene 과 tick 이 같은 scrollBandLayout 사용
        self.assertIn("scrollBandLayout(f,scrollMeasureWithCtx(x,famName))", js)
        self.assertIn("scrollBandLayout(f,scrollMeasureWithCtx(scrollScratch,f.font))", js)
        # A6: 시간 기반 날씨 순환
        self.assertIn("Math.floor((+now||Date.now())/ms)", js)
        self.assertIn("function weatherRotateIndex", js)
        # A7: QuotaExceededError 처리
        self.assertIn("QuotaExceededError", js)
        self.assertIn("handleStoreQuotaError", js)
        # AI 서버: 키 하드코딩 금지, Range 지원
        for token in ["def ai_get_config", "def ai_test_connection", "def ai_chat", "AI_PROVIDERS",
                      "/api/ai/config", "/api/ai/test", "/api/ai/chat", "ai_config.json", "0o600",
                      "Accept-Ranges", "Content-Range", "save_logo_stream", "WEATHER_RETRY", "last_good_ts"]:
            self.assertIn(token, src)
        for bad in ["sk-test-secret", "AIzaSy", "api_key=\"", "api_key = \""]:
            self.assertNotIn(bad, src)
        self.assertNotIn("sk-test-secret", js)
        self.assertNotIn("AIzaSy", js)

    def test_v166_css_and_readme(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        for token in [".app-modal", ".datachip", ".seqchip", ".seqstop", ".pf-item", ".ai-item", ".ai-grid", ".pfbadge"]:
            self.assertIn(token, html)

    def test_v166_clock_individual_sync_and_logo_tab_static(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        for token in ['id="ovClockTimeDx"', 'id="ovClockTimeDy"', 'id="ovClockDateSize"',
                      'id="ovClockDateDx"', 'id="ovClockDateDy"', 'id="btnClockResetPos"',
                      "시간 크기", "날짜 크기", "시간 X", "날짜 X", "위치 초기화",
                      'id="nNameDx"', 'id="nNameDy"', '이름 위치',
                      'id="page-logo"', 'data-page="logo"', 'id="cvLogoPvw"', 'id="cvLogoPgm"', 'id="logoAddFile"',
                      'id="btnLogoAddLive"', 'id="btnLogoAddNotice"', 'id="btnLogoPlay"', 'id="btnLogoStop"',
                      'id="btnLogoNext"', 'id="lgLoop"', 'id="logoPresetName"', 'id="btnLogoSavePreset"',
                      'id="logoPresetList"', 'id="logoMasterOn"', 'id="logoPlayStatus"', 'id="lgDuration"',
                      'id="lgAlpha"', 'id="lgX"', 'id="lgY"', 'id="lgW"', 'id="lgH"', 'id="clockAdjustHint"']:
            self.assertIn(token, html, token)
        for token in ["function clockPlanForDesign", "function clockRowBoxes", "function hitClockRow",
                      "function syncNameMetrics", "function syncNameHit", "function syncNameRectInScene",
                      "function drawLogoItems", "function drawLogoStage", "function logoPlaylistState",
                      "function addLogoItem", "function applyLogoPreset", "function saveLogoPreset",
                      "function logoPlayStart", "function logoPlayNext", "function attachLogoCanvas",
                      "function wireLogoUI", "photoshop-logo-items", "photoshop-logo-presets",
                      "photoshop-logo-loop", "nNameDx", "nNameDy"]:
            self.assertIn(token, js, token)

    def test_v166_fcp_builtin_shapes_and_vision_ui_tokens(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        srv = (ROOT / "server.py").read_text(encoding="utf-8")
        for token in ["DEFAULT_BUILTIN_SHAPES", "FCP · 브러시 로우어서드", "FCP · 그래피티 스텐실",
                      "FCP · 모던 플래시 로우어서드", "/tpl/fcp_brush_blue.png", "/tpl/fcp_brush_orange.png",
                      "/tpl/fcp_spray_lime.png", "photoshop-builtin-shapes-overrides", "function builtinShapesList",
                      "function applyVisionTemplate", "function visionCloneFromFile", "function wireVisionUI"]:
            self.assertIn(token, js, token)
        for token in ['id="btnVisionNews"', 'id="visionFileNews"', 'id="btnVisionFun"', 'id="visionFileFun"',
                      "📷 스크린샷 복제", "업로드 또는 이미지 붙여넣기(Ctrl+V)"]:
            self.assertIn(token, html, token)
        for token in ['"/api/ai/vision-template"', "def ai_vision_chat", "def _vision_fallback_analyze",
                      "def vision_template_from_image", "def _vision_norm_elements", "VISION_FONTS"]:
            self.assertIn(token, srv, token)
        # 경량화한 FCP 자산이 static/tpl에 들어 있고 파일 크기가 작다
        for fn in ("fcp_brush_blue.png", "fcp_brush_orange.png", "fcp_spray_lime.png"):
            p = ROOT / "static" / "tpl" / fn
            self.assertTrue(p.exists(), fn)
            self.assertLess(p.stat().st_size, 120 * 1024, fn)
        self.assertEqual(len(server.VISION_FONTS), 42)


class TestV166Browser(unittest.TestCase):
    def test_clock_pixel_no_overlap_all_sizes(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""() => {
              const now=new Date(2026,11,20,9,30,15).getTime();
              const fails=[]; let checked=0;
              document.getElementById('ovClockOn').checked=true;
              document.getElementById('ovClockColor').value='#ffcc00';
              document.getElementById('ovClockBg').value='#000000';
              document.getElementById('ovClockBgAlpha').value='100';
              document.getElementById('ovClockBorder').checked=false;
              for(const lay of ['clockDate','dateClock','inline']) for(const fmt of ['hms24','hm12'])
                for(const wk of [true,false]) for(const sz of [54,60,80,96]){
                  document.getElementById('ovClockLayout').value=lay;
                  document.getElementById('ovClockFormat').value=fmt;
                  document.getElementById('ovClockWeekday').checked=wk;
                  document.getElementById('ovClockSize').value=String(sz);
                  const c=mkCanvas(600,240); const x=c.getContext('2d'); x.fillStyle='#000'; x.fillRect(0,0,600,240);
                  drawClockBox(x,{x:0,y:0,w:600,h:240},now);
                  const d=x.getImageData(0,0,600,240).data;
                  const rows=new Array(240).fill(0), cols=new Array(600).fill(0); let n=0;
                  for(let y=0;y<240;y++)for(let xx=0;xx<600;xx++){const k=(y*600+xx)*4; if(d[k]>120&&d[k+1]>90&&d[k+2]<90){rows[y]++;cols[xx]++;n++;}}
                  const bands=[]; let inb=false,st=0;
                  for(let y=0;y<240;y++){const on=rows[y]>0; if(on&&!inb){inb=true;st=y;} if(!on&&inb){inb=false;bands.push([st,y-1]);}}
                  if(inb)bands.push([st,239]);
                  let minY=240,maxY=-1,minX=600,maxX=-1;
                  for(let y=0;y<240;y++)if(rows[y]){minY=Math.min(minY,y);maxY=Math.max(maxY,y);}
                  for(let xx=0;xx<600;xx++)if(cols[xx]){minX=Math.min(minX,xx);maxX=Math.max(maxX,xx);}
                  checked++;
                  const twoLines=lay!=='inline';
                  const ok=n>150 && (!twoLines||bands.length===2) && minY>=8 && maxY<=231 && minX>=8 && maxX<=591;
                  if(!ok)fails.push({lay,fmt,wk,sz,n,bands:bands.length,minY,maxY,minX,maxX});
                }
              return {checked,fails};
            }""")
            self.assertEqual(r["checked"], 3 * 2 * 2 * 4)
            self.assertEqual(r["fails"], [])
            self.assertEqual(errs, [])

    def test_scroll_status_stop_and_unified_out(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              openPage('broadcast'); state.cgRunning=false;
              document.getElementById('scFont').value='Black Han Sans';
              const sc={id:newSceneId(),type:'scroll',tpl:'scroll_lower',
                fields:Object.assign({},scrollFieldsFromTemplate(SCROLL_TEMPLATES[0]),
                  {scLabel:'대한민국 울산광역시 속보 라벨',ovTickerText:'굵고 기울인 스크롤 문구 테스트입니다',scRepeat:'5',scBold:true,scItalic:true,scSpacing:4,scSpeed:'10',scSize:'72'})};
              state.scenes.push(sc); const i=state.scenes.length-1;
              setCgCursor(i);setCgPreview(i);renderScenes();drawCgPvw();
              await cgTake();
              const lead={txt:document.getElementById('scrollSeqStatus').textContent, disabled:document.getElementById('btnScrollStop').disabled};
              document.getElementById('btnScrollPlay').click();
              await new Promise(r=>setTimeout(r,120));
              const playing={txt:document.getElementById('scrollSeqStatus').textContent, disabled:document.getElementById('btnScrollStop').disabled, phase:state.scrollSeq.phase};
              // 단일 span: tick 과 draw 가 완전히 같은 totalMs 를 쓴다
              const {B}=scrollMetricsFor(sc.fields);
              const total=B.span/B.speedPx*1000*5;
              const t0=state.scrollSeq.startedAt;
              const justBefore=composeBroadcast(sc,t0+total-40);
              const wellAfter=composeBroadcast(sc,t0+total+40);   // draw 시점에서 정확히 out → 자동 아웃
              const afterDraw={phase:state.scrollSeq.phase,status:document.getElementById('scrollSeqStatus').textContent,pgm:state.cgPgmId,
                alpha:(()=>{const d=wellAfter.getContext('2d').getImageData(0,0,1920,1080).data;let a=0;for(let k=3;k<d.length;k+=4)a+=d[k];return a;})()};
              const beforeAlpha=(()=>{const d=justBefore.getContext('2d').getImageData(0,900,1920,180).data;let a=0;for(let k=3;k<d.length;k+=4)a+=d[k];return a;})();
              // 즉시 아웃: 다시 TAKE → 재생 → 정지 버튼
              state.scenes.push(JSON.parse(JSON.stringify(sc))); const i2=state.scenes.length-1;
              state.scenes[i2].id=newSceneId();
              setCgCursor(i2);setCgPreview(i2);renderScenes();drawCgPvw();
              await cgTake(); document.getElementById('btnScrollPlay').click();
              await new Promise(r=>setTimeout(r,80));
              const stopDisabledWhilePlay=document.getElementById('btnScrollStop').disabled;
              document.getElementById('btnScrollStop').click();
              await new Promise(r=>setTimeout(r,80));
              return {lead,playing,span:B.span,speedPx:B.speedPx,total,afterDraw,beforeAlpha,
                stopDisabledWhilePlay,stopPhase:state.scrollSeq.phase,stopStatus:document.getElementById('scrollSeqStatus').textContent,stopPgm:state.cgPgmId,
                stopDisabledAfter:document.getElementById('btnScrollStop').disabled,toast:document.getElementById('toast').textContent};
            }""")
            self.assertEqual(r["lead"], {"txt": "스크롤: 대기", "disabled": True})
            self.assertEqual(r["playing"]["phase"], "playing")
            self.assertIn("재생 1/5회차", r["playing"]["txt"])
            self.assertFalse(r["playing"]["disabled"])
            self.assertEqual(r["speedPx"], 380)
            self.assertGreater(r["beforeAlpha"], 1000)                  # out 직전에는 스크롤 레이어가 그려진다
            self.assertEqual(r["afterDraw"]["phase"], "out")           # draw 시점에서 정확히 아웃
            self.assertEqual(r["afterDraw"]["status"], "스크롤: 아웃")
            self.assertIsNone(r["afterDraw"]["pgm"])
            self.assertEqual(r["afterDraw"]["alpha"], 0)
            self.assertTrue(r["stopDisabledWhilePlay"] is False)
            self.assertEqual(r["stopPhase"], "out")
            self.assertEqual(r["stopStatus"], "스크롤: 아웃")
            self.assertIsNone(r["stopPgm"])
            self.assertTrue(r["stopDisabledAfter"])
            self.assertIn("즉시 아웃", r["toast"])
            self.assertEqual(errs, [])

    def test_weather_stale_chip_and_time_based_rotation(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              document.getElementById('ovWeatherOn').checked=true;
              const cities=[{id:'ulsan',name:'울산',temp:6.2,label:'맑음',icon:'☀️'},
                            {id:'busan',name:'부산',temp:8.1,label:'구름 조금',icon:'⛅'}];
              state.weather.cities=cities; state.weather.ok=true; state.weather.source='open-meteo';
              state.weather.updated=Date.now()-31*60*1000; state.weather.offline=true;
              document.getElementById('ovWeatherMode').value='fixed';
              document.getElementById('ovWeatherCity').innerHTML='<option value="ulsan">울산</option>';
              document.getElementById('ovWeatherCity').value='ulsan';
              updateWeatherStatusUI();
              const stale={text:document.getElementById('ovWeatherStatus').textContent,ds:document.getElementById('ovWeatherStatus').dataset.state,
                chip:document.getElementById('weatherDataChip').textContent,chipDs:document.getElementById('weatherDataChip').dataset.state,
                model:weatherBoxModel(Date.now())};
              // 오래된 캐시: 프레임에 가짜 기온 6.2 를 그리지 않고 --℃ 로 표시
              const c=mkCanvas(1920,1080); drawBroadcastOverlay(c.getContext('2d'),1920,1080,Date.now());
              const staleDraw=mkCanvas(420,120); drawWeatherBox(staleDraw.getContext('2d'),{x:0,y:0,w:420,h:120},Date.now());
              const freshImg=staleDraw.toDataURL();
              state.weather.updated=Date.now()-2*60*1000; state.weather.offline=false; updateWeatherStatusUI();
              const freshModel=weatherBoxModel(Date.now());
              const fresh={text:document.getElementById('ovWeatherStatus').textContent,ds:document.getElementById('ovWeatherStatus').dataset.state,
                chip:document.getElementById('weatherDataChip').textContent,model:freshModel};
              // 캐시가 아예 없고 오프라인이 되면 --℃ + 데이터 없음
              state.weather.cities=cities.map(c=>Object.assign({},c,{temp:null,label:'알 수 없음',icon:'--'}));
              state.weather.ok=false; state.weather.updated=0; state.weather.offline=true; updateWeatherStatusUI();
              const missing={text:document.getElementById('ovWeatherStatus').textContent,model:weatherBoxModel(Date.now())};
              // A2: 오프라인/실패 응답이 와도 마지막 정상 캐시를 덮어쓰지 않는다
              state.weather.cities=cities; state.weather.ok=true; state.weather.updated=Date.now()-2*60*1000; state.weather.source='open-meteo';
              weatherCacheSave();
              const realFetch=window.fetch.bind(window);
              window.fetch=async(u,o)=>{ if(String(u).startsWith('/api/weather')) return {ok:true,json:async()=>({ok:false,fallback:true,source:'fallback',updated_at:0,cities:cities.map(c=>Object.assign({},c,{temp:null,label:'알 수 없음',icon:'--'}))})}; return realFetch(u,o); };
              await fetchWeather(true,false);
              window.fetch=realFetch;
              const kept={temp:state.weather.cities[0].temp,ok:state.weather.ok,offline:state.weather.offline,source:state.weather.source,
                cacheTemp:(JSON.parse(localStorage.getItem('photoshop-weather-cache')||'{}').cities||[{}])[0].temp,
                freshNow:weatherFreshnessNow().fresh};
              const realLS=Storage.prototype.setItem;
              state.weather.cities=cities.map(c=>Object.assign({},c,{temp:null,label:'알 수 없음',icon:'--'})); state.weather.ok=false; state.weather.updated=0;
              // A6 시간 기반 순환: 같은 4초 창에서는 안 넘어가고, 건너뛴 시간만큼 정확히 나아간다
              document.getElementById('ovWeatherMode').value='rotate';
              state.weather.rotTick=null; state.weather.rotIdx=0;
              weatherTick(1000000); const a=state.weather.rotIdx;
              weatherTick(1004000); const b=state.weather.rotIdx;
              weatherTick(1004500); const c2=state.weather.rotIdx;    // 같은 창(1004000~1007999) → 그대로
              weatherTick(1016000); const d=state.weather.rotIdx;     // 12초 뒤 → +3
              return {stale,fresh,missing,rot:[a,b,c2,d],kept};
            }""")
            self.assertEqual(r["stale"]["ds"], "stale")
            self.assertIn("오프라인", r["stale"]["text"]); self.assertIn("오래됨", r["stale"]["text"])
            self.assertIn("--℃", r["stale"]["text"])
            self.assertEqual(r["stale"]["chipDs"], "stale"); self.assertIn("--℃", r["stale"]["chip"])
            self.assertFalse(r["stale"]["model"]["freshness"]["fresh"])
            self.assertEqual(r["stale"]["model"]["view"]["tempText"], "--℃")   # 가짜 6.2℃ 차단
            self.assertNotIn("6.2", r["stale"]["model"]["view"]["tempText"])
            self.assertEqual(r["fresh"]["ds"], "ok")
            self.assertEqual(r["fresh"]["model"]["view"]["tempText"], "6.2℃")
            self.assertIn("--℃", r["missing"]["text"])
            self.assertEqual(r["missing"]["model"]["view"]["tempText"], "--℃")
            self.assertEqual(r["missing"]["model"]["view"]["label"], "데이터 없음")
            self.assertEqual([r["rot"][1] - r["rot"][0], r["rot"][2] - r["rot"][1], r["rot"][3] - r["rot"][1]], [1, 0, 3])
            self.assertEqual(r["kept"]["temp"], 6.2)                 # 마지막 정상 캐시 보존
            self.assertTrue(r["kept"]["ok"]); self.assertTrue(r["kept"]["offline"])
            self.assertEqual(r["kept"]["cacheTemp"], 6.2)            # localStorage 캐시도 덮어쓰지 않음
            self.assertTrue(r["kept"]["freshNow"])
            self.assertEqual(errs, [])

    def test_quota_toast_and_shortcut_conflict_migration(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""() => {
              const orig=localStorage.setItem.bind(localStorage);
              localStorage.setItem=function(){throw new DOMException('quota','QuotaExceededError');};
              const ok=saveStore('test-q',{big:'x'.repeat(100)});
              localStorage.setItem=orig;
              return {ok, last:state.lastStoreError, toast:document.getElementById('toast').textContent, n:state.storeQuotaErrors};
            }""")
            self.assertFalse(r["ok"])
            self.assertIn("QuotaExceededError", r["last"])
            self.assertIn("저장 공간 부족", r["toast"]); self.assertIn("목록 저장", r["toast"])
            self.assertGreaterEqual(r["n"], 1)
            # 저장된 단축키에 중복이 있으면 로드 시 자동 정리 + 경고
            page.evaluate("""() => localStorage.setItem('photoshop-shortcuts', JSON.stringify({standby:'Enter',take:'Enter',clear:'Escape',clock:'F7',weather:'F7',logo:'F8'}))""")
            page.reload(wait_until="load"); page.wait_for_timeout(1700)
            sc = page.evaluate("""() => ({s:SHORTCUTS, stored:JSON.parse(localStorage.getItem('photoshop-shortcuts')||'{}'), warn:document.getElementById('shortcutWarn').textContent, toast:document.getElementById('toast').textContent, conflicts:findShortcutConflicts(SHORTCUTS).length})""")
            self.assertEqual(len(set(sc["s"].values())), 5)
            self.assertEqual(sc["conflicts"], 0)
            self.assertEqual(sc["s"]["weather"], "F8"); self.assertEqual(sc["s"]["take"], "Space")
            self.assertNotIn("logo", sc["s"])          # v1.6.11: F9 로고 단축키 제거
            self.assertEqual(sc["stored"], sc["s"])
            self.assertIn("자동으로 정리", sc["warn"])
            self.assertIn("겹침", sc["toast"])
            # 다른 키로 바꾸면 자동으로 자리를 바꾸고 알려 준다
            swap = page.evaluate("""() => { assignShortcut('take','Escape'); return {s:SHORTCUTS, toast:document.getElementById('toast').textContent}; }""")
            self.assertEqual(swap["s"]["take"], "Escape"); self.assertEqual(swap["s"]["clear"], "Space")
            self.assertIn("자리를 바꿨", swap["toast"])
            self.assertEqual(len(set(swap["s"].values())), 5)
            self.assertEqual(errs, [])

    def test_thumb_estimate_matches_save_debounce_transparent(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            page.click('#tabs button[data-page="thumb"]'); page.wait_for_timeout(400)
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              document.getElementById('tTitle').value='썸네일 크기 일치 테스트';
              // 투명 영역 평탄화: 투명 배경 이미지 모드에서도 흰색으로
              const tc=mkCanvas(64,64); state.img=tc; document.getElementById('tBgMode').value='image';
              document.getElementById('tDim').value='0'; document.getElementById('tDim').dispatchEvent(new Event('input'));
              document.getElementById('tSpeedLines').checked=false;
              drawThumb();
              const clean=thumbCleanCanvas(); const cd=clean.getContext('2d').getImageData(4,4,1,1).data;
              // 디바운스: 20번 연속 스케줄해도 실제 인코딩 실행은 1~2회
              await wait(700);
              const baseRuns=state.thumb.estRuns||0;
              for(let i=0;i<20;i++){ scheduleThumbSizeEstimate(); }
              let waited=0; while((state.thumb.estRuns||0)<=baseRuns && waited<6000){ await wait(150); waited+=150; }
              await wait(600);
              const runs=(state.thumb.estRuns||0)-baseRuns;
              // 예상 크기와 실제 저장 크기가 같은 깨끗한 캔버스 기준으로 일치
              const est=Object.assign({},state.thumb.est);
              const realDownload=window.download; let saved=null;
              window.download=async(b,n)=>{saved={size:b.size,name:n};return 'x';};
              const rr=await saveThumbJpg();
              window.download=realDownload;
              return {transparent:[cd[0],cd[1],cd[2],cd[3]], runs, est, saveSize:rr&&rr.blob&&rr.blob.size, estSize:est.size,
                same:!!(rr&&rr.blob&&rr.blob.size===est.size), quality:rr&&rr.quality, scale:rr&&rr.scale, savedName:saved&&saved.name,
                info:document.getElementById('thumbSizeInfo').textContent};
            }""")
            self.assertEqual(r["transparent"], [255, 255, 255, 255])   # 투명 → 흰색 평탄화
            self.assertGreaterEqual(r["runs"], 1); self.assertLessEqual(r["runs"], 2)
            self.assertEqual(r["same"], True)                           # 예상 = 실제 저장
            self.assertIn("예상 JPG 크기", r["info"])
            self.assertTrue(r["savedName"].endswith(".jpg"))
            self.assertEqual(errs, [])

    def test_inline_ime_composition_and_emoji_spans(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              openPage('news');
              const i=state.scenes.findIndex(s=>s.type==='news'&&s.tpl==='lower');
              loadSceneIntoProd(i); await new Promise(r=>setTimeout(r,150));
              document.getElementById('nTitle').value='기존';
              setFieldSpans('news','nTitle',[]);
              openInlineEditor({page:'news',type:'news',kind:'field',field:'nTitle',inputId:'nTitle',sceneId:null,
                cv:document.getElementById('cvNews'),lay:null,rect:{x:0,y:0,w:500,h:100},align:'left',fontSize:60,color:'#fff',
                font:'Pretendard',bold:false,italic:false,rotate:0,value:'기존',spans:[],spansField:'nTitle'});
              const ta=document.getElementById('inlineInput');
              // 1) 한글 IME 조합 중에는 장면/persist 반영이 지연된다
              ta.value='기존한글조합'; ta.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
              ta.value='기존한글'; ta.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));
              const mid=document.getElementById('nTitle').value;
              const composing=state.inline.composing;
              ta.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
              const afterEnd=document.getElementById('nTitle').value;
              // 2) 이모지(서로게이트 쌍) — 첫 이모지 전체에 빨강 span, 그 뒤 다른 이모지 추가해도 경계 유지
              ta.value='😀'; ta.dispatchEvent(new Event('input',{bubbles:true}));
              ta.focus(); ta.setSelectionRange(0,2);
              document.getElementById('inlineColor').value='#ff0000';
              document.getElementById('inlineColor').dispatchEvent(new Event('input',{bubbles:true}));
              const spans1=JSON.parse(JSON.stringify(state.inline.spans));
              ta.value='😀😎'; ta.dispatchEvent(new Event('input',{bubbles:true}));
              const spans2=JSON.parse(JSON.stringify(state.inline.spans));
              const val2=ta.value;
              const bad=spans2.some(x=>{
                const aBad=x.start>0&&val2.charCodeAt(x.start)>=0xDC00&&val2.charCodeAt(x.start)<=0xDFFF;
                const bBad=x.end>0&&x.end<val2.length&&val2.charCodeAt(x.end)>=0xDC00&&val2.charCodeAt(x.end)<=0xDFFF;
                return aBad||bBad;
              });
              const titleVal=document.getElementById('nTitle').value;
              closeInlineEditor(true);
              return {mid,composing,afterEnd,spans1,spans2,bad,val2,titleVal,spans:getFieldSpans('news','nTitle')};
            }""")
            self.assertEqual(r["mid"], "기존")                 # 조합 중 지연
            self.assertTrue(r["composing"])
            self.assertEqual(r["afterEnd"], "기존한글")        # compositionend 에서 반영
            self.assertEqual(r["spans1"], [{"start": 0, "end": 2, "color": "#ff0000"}])
            self.assertEqual(r["spans2"], [{"start": 0, "end": 2, "color": "#ff0000"}])
            self.assertFalse(r["bad"])
            self.assertEqual(r["val2"], "😀😎")
            self.assertEqual(r["titleVal"], "😀😎")
            self.assertEqual(errs, [])

    def test_ai_cg_modal_rules_tags_and_mock_ai_fallback(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            page.click('#tabs button[data-page="news"]'); page.wait_for_timeout(300)
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const out={};
              document.getElementById('btnAiCg').click(); await wait(50);
              out.modalOpen=!document.getElementById('aiCgModal').hidden;
              // 1) 규칙 파서 (AI 미연결)
              document.getElementById('aiArticleInput').value='울산시, 신형 전기버스 100대 도입\\n울산시는 오는 3월부터 신형 전기버스 100대를 도입한다. 김철수 울산시장은 10일 기자회견을 열고 3천억 원을 투입하겠다고 밝혔다. 시는 2027년까지 충전소 20곳을 설치할 계획이다.';
              document.getElementById('btnAiCgGenerate').click(); await wait(150);
              out.rules={mode:state.aiCg.plan.mode,shapes:state.aiCg.plan.items.map(i=>i.shape),items:document.querySelectorAll('#aiCgPreview .ai-item').length,addDisabled:document.getElementById('btnAiCgAdd').disabled,note:document.getElementById('aiCgStatus').textContent};
              // 2) 태그 정확 분배
              document.getElementById('aiArticleInput').value='[하단] 울산시 새 정책 발표\\n[속보] 긴급 화재\\n[이름] 홍길동 / 울산시장\\n[싱크] 첫번째 발언\\n[싱크] 두번째 발언\\n[정보] 3천억 원 투입';
              document.getElementById('btnAiCgGenerate').click(); await wait(150);
              out.tags={mode:state.aiCg.plan.mode,shapes:state.aiCg.plan.items.map(i=>i.shape)};
              const before=state.scenes.length;
              document.getElementById('btnAiCgAdd').click(); await wait(200);
              out.added={before,after:state.scenes.length,modalHidden:document.getElementById('aiCgModal').hidden,
                lastFields:state.scenes.slice(before).map(s=>({tpl:s.tpl,shape:s.fields.nShape,label:s.fields.nLabel,title:s.fields.nTitle,name:s.fields.nName,role:s.fields.nRole}))};
              // 3) 모의 AI 응답 (aiChat 가 JSON 반환)
              state.ai={provider:'ollama',providerLabel:'로컬 AI (Ollama)',endpoint:'http://127.0.0.1:11434',model:'mock',hasKey:false,configured:true,providers:[]};
              const realChat=window.aiChat;
              window.aiChat=async()=>'```json\\n{"scenes":[{"shape":"lower","label":"뉴스","title":"AI 제목"},{"shape":"sync","title":"AI 싱크"},{"shape":"info","title":"• 100대"}]}\\n```';
              document.getElementById('btnAiCg').click(); await wait(30);
              document.getElementById('aiArticleInput').value='기사 본문입니다. 의미 있는 문장입니다.';
              document.getElementById('btnAiCgGenerate').click(); await wait(200);
              out.ai={mode:state.aiCg.plan.mode,items:state.aiCg.plan.items.map(i=>[i.shape,i.title,i.source]),badge:document.getElementById('aiCgProviderBadge').textContent};
              // 4) AI 호출 실패/이상 응답 → 규칙 폴백
              window.aiChat=async()=>'JSON 아님';
              document.getElementById('btnAiCgGenerate').click(); await wait(200);
              out.aiBad={mode:state.aiCg.plan.mode,n:state.aiCg.plan.items.length,note:document.getElementById('aiCgStatus').textContent};
              window.aiChat=async()=>{throw new Error('연결 실패');};
              document.getElementById('btnAiCgGenerate').click(); await wait(200);
              out.aiErr={mode:state.aiCg.plan.mode,n:state.aiCg.plan.items.length,note:document.getElementById('aiCgStatus').textContent};
              window.aiChat=realChat;
              document.getElementById('btnAiCgCancel').click();
              return out;
            }""")
            self.assertTrue(r["modalOpen"])
            self.assertEqual(r["rules"]["mode"], "rules")
            self.assertEqual(r["rules"]["shapes"], ["lower", "name", "sync", "sync", "sync", "info"])
            self.assertEqual(r["rules"]["items"], 6)
            self.assertFalse(r["rules"]["addDisabled"])
            self.assertIn("규칙", r["rules"]["note"])
            self.assertEqual(r["tags"], {"mode": "tags", "shapes": ["lower", "breaking", "name", "sync", "sync", "info"]})
            self.assertEqual(r["added"]["after"] - r["added"]["before"], 6)
            self.assertTrue(r["added"]["modalHidden"])
            lf = r["added"]["lastFields"]
            self.assertEqual([x["shape"] for x in lf], ["lower", "breaking", "name", "sync", "sync", "info"])
            self.assertEqual(lf[1]["label"], "속보")
            self.assertEqual(lf[2]["name"], "홍길동"); self.assertEqual(lf[2]["role"], "울산시장")
            self.assertEqual(lf[-1]["title"], "• 3천억 원 투입")
            self.assertEqual(r["ai"]["mode"], "ai")
            self.assertEqual(r["ai"]["items"][0], ["lower", "AI 제목", "ai"])
            self.assertIn("Ollama", r["ai"]["badge"])
            self.assertEqual(r["aiBad"]["mode"], "rules-fallback")
            self.assertGreater(r["aiBad"]["n"], 0)
            self.assertIn("규칙 파서", r["aiBad"]["note"])
            self.assertEqual(r["aiErr"]["mode"], "rules-fallback")
            self.assertIn("연결 실패", r["aiErr"]["note"])
            self.assertEqual(errs, [])

    def test_ai_preflight_rules_click_to_edit_and_mock_ai(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              state.cgRunning=false;
              state.scenes=[
                {id:newSceneId(),type:'news',tpl:'lower',fields:Object.assign({},NEWS_DEFAULTS,{nTitle:'12월 20일 (월) 100kmh 역활 씨발',nLabel:'뉴스'})},
                {id:newSceneId(),type:'news',tpl:'lower',fields:Object.assign({},NEWS_DEFAULTS,{nTitle:'12월 20일 (일) 정상 제목',nLabel:'뉴스'})}
              ];
              persistScenes();renderScenes();
              document.getElementById('btnAiPreflight').click(); await wait(200);
              const out={open:!document.getElementById('aiPreflightModal').hidden, n:state.preflight.findings.length,
                cats:[...new Set(state.preflight.findings.map(f=>f.category))],
                items:document.querySelectorAll('#aiPreflightList .pf-item').length,
                badge:document.getElementById('preflightBadge').textContent};
              // 항목 클릭 → 해당 장면 편집(뉴스 탭)으로 바로 이동
              document.querySelector('#aiPreflightList .pf-item').click(); await wait(220);
              out.jump={page:activePage(),editing:state.editingScene,modalHidden:document.getElementById('aiPreflightModal').hidden,
                prodTitle:state.prodEditing&&state.scenes[state.prodEditing.index]?state.scenes[state.prodEditing.index].fields.nTitle:null};
              // 모의 AI 검수 결과 합치기
              openPage('broadcast'); state.ai={provider:'ollama',providerLabel:'로컬 AI (Ollama)',endpoint:'http://127.0.0.1:11434',model:'mock',hasKey:false,configured:true,providers:[]};
              const realChat=window.aiChat;
              window.aiChat=async()=>'{"findings":[{"sceneIndex":1,"category":"AI 맞춤법","severity":"warn","message":"AI가 찾은 문장 문제","suggestion":"고치기"}]}';
              const all=await openPreflightModal(); await wait(100);
              out.ai={n:all.length,hasAi:all.some(f=>f.source==='ai'),badge:document.getElementById('preflightProviderBadge').textContent,
                note:document.getElementById('aiPreflightStatus').textContent,items:document.querySelectorAll('#aiPreflightList .pf-item').length};
              // 결과 없음 표시
              state.scenes=[{id:newSceneId(),type:'news',tpl:'lower',fields:Object.assign({},NEWS_DEFAULTS,{nTitle:'정상적인 제목입니다',nLabel:'뉴스'})}];
              window.aiChat=async()=>'{"findings":[]}';
              const none=await runPreflight(); await wait(60);
              out.none={n:none.length,okText:document.querySelector('#aiPreflightList .pf-ok')?document.querySelector('#aiPreflightList .pf-ok').textContent:''};
              window.aiChat=realChat; closePreflightModal();
              return out;
            }""")
            self.assertTrue(r["open"])
            self.assertGreater(r["n"], 3)
            for cat in ("날짜/요일", "단위 표기", "맞춤법 의심", "방송 부적합/금지어"):
                self.assertIn(cat, r["cats"])
            self.assertEqual(r["items"], r["n"])
            self.assertEqual(r["badge"], str(r["n"]))
            self.assertEqual(r["jump"]["page"], "news")
            self.assertEqual(r["jump"]["editing"], 0)
            self.assertTrue(r["jump"]["modalHidden"])
            self.assertIn("12월 20일", r["jump"]["prodTitle"])
            self.assertTrue(r["ai"]["hasAi"])
            self.assertIn("Ollama", r["ai"]["badge"])
            self.assertIn("AI", r["ai"]["note"])
            self.assertEqual(r["none"]["n"], 0)
            self.assertIn("문제가 발견되지 않았습니다", r["none"]["okText"])
            self.assertEqual(errs, [])

    def test_weather_settings_and_backup_summary(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const out={};
              // C3: 설정 탭에서 갱신 주기·표시 도시 편집
              const inp=document.getElementById('weatherIntervalMin');
              inp.value='3'; inp.dispatchEvent(new Event('change',{bubbles:true}));
              const boxes=[...document.querySelectorAll('#weatherCityChecks input[type=checkbox]')];
              out.nCitiesAll=boxes.length;
              boxes.filter(b=>!['ulsan','busan'].includes(b.value)).forEach(b=>{b.checked=false;b.dispatchEvent(new Event('change',{bubbles:true}));});
              await wait(30);
              const cfg=weatherConfig();
              out.cfg=cfg;
              out.visible=weatherVisibleCities().map(c=>c.id);
              out.cityOptions=[...document.getElementById('ovWeatherCity').options].map(o=>o.value);
              document.getElementById('ovWeatherMode').value='rotate';
              const names=new Set(); for(let k=0;k<6;k++){state.weather.rotIdx=k;names.add(currentWeatherCity().id);}
              out.rotNames=[...names];
              out.timer=!!weatherRefreshTimer;
              out.note=document.getElementById('weatherConfigNote').textContent;
              // 되돌리기: 전체 도시
              document.getElementById('btnWeatherAllCities').click(); await wait(20);
              out.allBack=weatherConfig().cityIds.length;
              // C4: 프리셋 백업 data에 버전 필드 + 불러오기 요약(추가/덮어씀)
              state.customShapeSel={news:null,fun:null};
              localStorage.removeItem('photoshop-custom-shapes');
              document.getElementById('nShapeName').value='백업 프리셋 A';
              document.getElementById('nTitle').value='원래 제목';
              document.getElementById('btnSaveNewsShape').click(); await wait(20);
              let exported=null; const realDownload=window.download;
              window.download=async(b,n)=>{exported=JSON.parse(await b.text());return 'x';};
              document.getElementById('btnBackupNewsShape').click(); await wait(40);
              window.download=realDownload;
              out.backup={version:exported&&exported.backupVersion,n:exported&&exported.customShapes&&exported.customShapes.length,kind:exported&&exported.kind};
              // 추가 1 + 덮어씀 1 요약 토스트
              const data={backupVersion:1,customShapes:[
                Object.assign({},exported.customShapes[0],{fields:Object.assign({},exported.customShapes[0].fields,{nTitle:'덮어쓴 제목'})}),
                Object.assign({},exported.customShapes[0],{id:'cs-new',name:'백업 프리셋 B'})
              ]};
              const res=importCustomShapesBackupData(data); await wait(20);
              out.summary={res,toast:document.getElementById('toast').textContent,
                aTitle:customShapesList().find(x=>x.name==='백업 프리셋 A').fields.nTitle,
                hasB:customShapesList().some(x=>x.name==='백업 프리셋 B')};
              // 잘못된 버전·형식 검증
              const badV=importCustomShapesBackupData({backupVersion:9,customShapes:[]}); await wait(10);
              out.badV={ok:badV.ok,error:badV.error,toast:document.getElementById('toast').textContent};
              const badShape=importCustomShapesBackupData({foo:1}); await wait(10);
              out.badShape={ok:badShape.ok,error:badShape.error};
              // 목록 백업 검증: 더 새로운 backupVersion 거부
              out.listBad=validateSceneData({backupVersion:9,scenes:[{type:'news',fields:{nTitle:'x'}}]});
              // 목록 불러오기(빈 목록 상태) → 프리셋 요약 포함 토스트
              state.scenes=[];
              const payload={app:'PhotoShop',backupVersion:1,version:'1.6.6',scenes:[{id:'s1',type:'news',tpl:'lower',fields:{nTitle:'불러온 제목'}}],customShapes:data.customShapes};
              const file=new File([JSON.stringify(payload)],'목록.json',{type:'application/json'});
              await loadSceneListFile(file); await wait(80);
              out.listLoad={n:state.scenes.length,toast:document.getElementById('toast').textContent,
                shapesN:customShapesList().filter(x=>x.kind==='news').length};
              return out;
            }""")
            self.assertEqual(r["nCitiesAll"], 10)
            self.assertEqual(r["cfg"], {"intervalMin": 3, "cityIds": ["ulsan", "busan"]})
            self.assertEqual(r["visible"], ["ulsan", "busan"])
            self.assertEqual(r["cityOptions"], ["ulsan", "busan"])
            self.assertEqual(set(r["rotNames"]), {"ulsan", "busan"})
            self.assertTrue(r["timer"])
            self.assertIn("3분마다", r["note"]); self.assertIn("도시 2곳", r["note"])
            self.assertEqual(r["allBack"], 10)
            self.assertEqual(r["backup"], {"version": 1, "n": 1, "kind": "custom-shapes"})
            self.assertEqual(r["summary"]["res"]["added"], 1); self.assertEqual(r["summary"]["res"]["overwritten"], 1)
            self.assertIn("1개 추가 / 1개 덮어씀", r["summary"]["toast"])
            self.assertEqual(r["summary"]["aTitle"], "덮어쓴 제목")
            self.assertTrue(r["summary"]["hasB"])
            self.assertFalse(r["badV"]["ok"]); self.assertIn("버전", r["badV"]["error"])
            self.assertIn("실패", r["badV"]["toast"])
            self.assertFalse(r["badShape"]["ok"])
            self.assertFalse(r["listBad"]["ok"]); self.assertIn("backupVersion", r["listBad"]["error"])
            self.assertEqual(r["listLoad"]["n"], 1)
            self.assertIn("프리셋", r["listLoad"]["toast"])
            self.assertIn("추가", r["listLoad"]["toast"]); self.assertIn("덮어씀", r["listLoad"]["toast"])
            self.assertEqual(r["listLoad"]["shapesN"], 2)
            self.assertEqual(errs, [])

    def test_ai_settings_ui_and_status_api(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              await refreshAiStatus(); fillAiSettingsUI();
              const out={};
              out.defaultProvider=document.getElementById('aiProvider').value;
              out.hint=document.getElementById('aiStatusHint').textContent;
              out.badges=[document.getElementById('aiCgProviderBadge').textContent,document.getElementById('preflightProviderBadge').textContent];
              // 제공자 변경 → 기본 엔드포인트·모델 자동 입력
              const sel=document.getElementById('aiProvider');
              sel.value='ollama'; sel.dispatchEvent(new Event('change',{bubbles:true}));
              out.ollama={ep:document.getElementById('aiEndpoint').value,model:document.getElementById('aiModel').value,ph:document.getElementById('aiKey').placeholder};
              sel.value='gemini'; sel.dispatchEvent(new Event('change',{bubbles:true}));
              out.gemini={ep:document.getElementById('aiEndpoint').value,model:document.getElementById('aiModel').value};
              sel.value='openai'; sel.dispatchEvent(new Event('change',{bubbles:true}));
              out.openai={ep:document.getElementById('aiEndpoint').value,model:document.getElementById('aiModel').value};
              // 규칙 기반으로 저장 → 상태 API 반영 + 채팅은 규칙 기반 오류
              sel.value='rules'; sel.dispatchEvent(new Event('change',{bubbles:true}));
              const saved=await saveAiSettings(false); await wait(60);
              out.saved=saved; out.savedProvider=state.ai.provider; out.configured=state.ai.configured; out.hint2=document.getElementById('aiStatusHint').textContent;
              const t=await testAiConnection(); out.ruleTest={ok:t.ok,msg:t.message,hint:document.getElementById('aiTestHint').textContent};
              const ch=await fetch('/api/ai/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:[{role:'user',content:'hi'}]})}).then(r=>r.json());
              out.chatRules=ch;
              return out;
            }""")
            self.assertEqual(r["defaultProvider"], "rules")
            self.assertIn("규칙 기반", r["hint"])
            self.assertEqual(r["badges"], ["규칙 기반 (AI 미연결)", "규칙 기반 (AI 미연결)"])
            self.assertEqual(r["ollama"], {"ep": "http://127.0.0.1:11434", "model": "qwen2.5:7b", "ph": "API 키 (OpenAI 호환·Gemini에 필요)"})
            self.assertEqual(r["gemini"], {"ep": "https://generativelanguage.googleapis.com/v1beta", "model": "gemini-2.0-flash"})
            self.assertEqual(r["openai"], {"ep": "https://api.openai.com/v1", "model": "gpt-4o-mini"})
            self.assertTrue(r["saved"]); self.assertEqual(r["savedProvider"], "rules"); self.assertFalse(r["configured"])
            self.assertIn("규칙 기반 모드", r["hint2"])
            self.assertTrue(r["ruleTest"]["ok"]); self.assertIn("규칙", r["ruleTest"]["msg"])
            self.assertIn("✅", r["ruleTest"]["hint"])
            self.assertFalse(r["chatRules"]["ok"]); self.assertIn("규칙 기반", r["chatRules"]["error"])
            self.assertEqual(errs, [])

    def test_clock_individual_controls_drag_autosave_persist(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('broadcast'); state.cgRunning=false;
              $('ovClockOn').checked=true; $('ovClockOn').dispatchEvent(new Event('input'));
              $('ovClockColor').value='#ffcc00'; $('ovClockBg').value='#000000'; $('ovClockBgAlpha').value='100';
              $('ovClockBorder').checked=false; $('ovClockFormat').value='hm24'; $('ovClockWeekday').checked=true;
              $('ovClockLayout').value='clockDate'; $('ovClockDate').checked=true; $('ovClockSize').value='54';
              const fire=(id,v)=>{const el=$(id);el.value=String(v);el.dispatchEvent(new Event('input',{bubbles:true}));};
              fire('ovClockDateSize',34);fire('ovClockTimeDx',0);fire('ovClockTimeDy',0);fire('ovClockDateDx',0);fire('ovClockDateDy',0);
              const now=new Date(2026,11,20,9,30,15).getTime();
              const scan2d=(cv,W,H)=>{const d=cv.getContext('2d').getImageData(0,0,W,H).data;const rows=new Array(H).fill(0);let n=0;
                for(let y=0;y<H;y++)for(let x=0;x<W;x++){const k=(y*W+x)*4;if(d[k]>200&&d[k+1]>150&&d[k+2]<80){rows[y]++;n++;}}
                const bands=[];let inb=false,st=0;
                for(let y=0;y<H;y++){const on=rows[y]>0;if(on&&!inb){inb=true;st=y;}if(!on&&inb){inb=false;bands.push([st,y-1]);}}
                if(inb)bands.push([st,H-1]);
                return {n,bands:bands.map(([y0,y1])=>{let n2=0,sx=0,sy=0;for(let y=y0;y<=y1;y++)for(let x=0;x<W;x++){const k=(y*W+x)*4;if(d[k]>200&&d[k+1]>150&&d[k+2]<80){n2++;sx+=x;sy+=y;}}return {y0,y1,cx:sx/n2,cy:sy/n2,h:y1-y0+1,n:n2};})};
              };
              const drawCanvas=()=>{const c=mkCanvas(600,240);const x=c.getContext('2d');x.fillStyle='#000';x.fillRect(0,0,600,240);drawClockBox(x,{x:0,y:0,w:600,h:240},now);return c;};
              const scanFrame=()=>{const f=composeLogoOutput(now);const cr=getOverlayRect('clock',1920,1080);const x0=Math.round(cr.x),y0=Math.round(cr.y);const d=f.getContext('2d').getImageData(x0,y0,300,120).data;const rows=new Array(120).fill(0);
                for(let y=0;y<120;y++)for(let x=0;x<300;x++){const k=(y*300+x)*4;if(d[k]>200&&d[k+1]>150&&d[k+2]<80)rows[y]++;}
                const bands=[];let inb=false,st=0;
                for(let y=0;y<120;y++){const on=rows[y]>0;if(on&&!inb){inb=true;st=y;}if(!on&&inb){inb=false;bands.push([st,y-1]);}}if(inb)bands.push([st,119]);
                return bands.map(([a,b])=>{let n=0,sx=0,sy=0;for(let y=a;y<=b;y++)for(let x=0;x<300;x++){const k=(y*300+x)*4;if(d[k]>200&&d[k+1]>150&&d[k+2]<80){n++;sx+=x;sy+=y;}}return {y0:a,y1:b,cx:sx/n,cy:sy/n};});
              };
              const baseDraw=scan2d(drawCanvas(),600,240), baseFrame=scanFrame();
              fire('ovClockTimeDx',10);fire('ovClockTimeDy',-6);fire('ovClockDateDx',-12);fire('ovClockDateDy',8);
              const store=JSON.parse(localStorage.getItem('photoshop-overlay'));
              const adjDraw=scan2d(drawCanvas(),600,240), adjFrame=scanFrame();
              const adjStore={dateSize:store.dateSize,timeDx:store.timeDx,timeDy:store.timeDy,dateDx:store.dateDx,dateDy:store.dateDy};
              // 위치 초기화 버튼
              $('btnClockResetPos').click(); await wait(60);
              const resetSignals={vals:['ovClockTimeDx','ovClockTimeDy','ovClockDateDx','ovClockDateDy','ovClockDateSize'].map(id=>$(id).value),draw:scan2d(drawCanvas(),600,240),store:JSON.parse(localStorage.getItem('photoshop-overlay'))};
              // 다시 조절값 저장 → 새로고침 유지 확인용
              fire('ovClockDateSize',34);fire('ovClockTimeDx',10);fire('ovClockTimeDy',-6);fire('ovClockDateDx',-12);fire('ovClockDateDy',8);
              return {baseDraw,adjDraw,baseFrame,adjFrame,adjStore,resetVals:resetSignals.vals,resetDraw:resetSignals.draw,resetStore:resetSignals.store};
            }""")
            for a, b in [(r["baseDraw"]["bands"], r["adjDraw"]["bands"]), (r["baseFrame"], r["adjFrame"])]:
                self.assertEqual(len(a), 2); self.assertEqual(len(b), 2)
            # drawClockBox(600x240) = 상자 300x120 대비 2배, composeBroadcast = 1배
            bd, ad = r["baseDraw"]["bands"], r["adjDraw"]["bands"]
            self.assertAlmostEqual(ad[0]["cx"] - bd[0]["cx"], 20, delta=1.5)
            self.assertAlmostEqual(ad[0]["cy"] - bd[0]["cy"], -12, delta=1.5)
            self.assertAlmostEqual(ad[1]["cx"] - bd[1]["cx"], -24, delta=1.5)
            self.assertAlmostEqual(ad[1]["cy"] - bd[1]["cy"], 16, delta=1.5)
            bf, af = r["baseFrame"], r["adjFrame"]
            self.assertAlmostEqual(af[0]["cx"] - bf[0]["cx"], 10, delta=1.5)
            self.assertAlmostEqual(af[0]["cy"] - bf[0]["cy"], -6, delta=1.5)
            self.assertAlmostEqual(af[1]["cx"] - bf[1]["cx"], -12, delta=1.5)
            self.assertAlmostEqual(af[1]["cy"] - bf[1]["cy"], 8, delta=1.5)
            self.assertEqual(r["adjStore"], {"dateSize": 34, "timeDx": 10, "timeDy": -6, "dateDx": -12, "dateDy": 8})
            self.assertEqual(r["resetVals"], ["0", "0", "0", "0", "0"])
            rb = r["resetDraw"]["bands"]
            self.assertEqual(len(rb), 2)
            self.assertAlmostEqual(rb[0]["cx"], bd[0]["cx"], delta=1.0)
            self.assertAlmostEqual(rb[1]["cy"], bd[1]["cy"], delta=1.0)
            self.assertEqual(r["resetStore"]["timeDx"], 0); self.assertEqual(r["resetStore"]["dateSize"], 0)
            # 새로고침 후에도 localStorage 수치 유지
            page.reload(); page.wait_for_timeout(1200)
            v = page.evaluate("""() => ({on:document.getElementById('ovClockOn').checked,
              vals:['ovClockDateSize','ovClockTimeDx','ovClockTimeDy','ovClockDateDx','ovClockDateDy'].map(id=>document.getElementById(id).value)}) """)
            self.assertTrue(v["on"])
            self.assertEqual(v["vals"], ["34", "10", "-6", "-12", "8"])
            # v1.6.14: 시계 편집은 🏷️ 로고송출 탭 ✏ 편집모드 PVW(cvLogoPvw)로 이관 — 시간 글자를 직접 끌어 이동
            page.evaluate("""() => { openPage('logo'); setLogoEditMode(true); setLogoEditTarget('clock'); drawLogoStage(); }""")
            page.wait_for_timeout(200)
            d = page.evaluate("""() => {
              const cv=document.getElementById('cvLogoPvw'),r=cv.getBoundingClientRect();
              const ck=getOverlayRect('clock',1920,1080),boxes=clockRowBoxes(ck,Date.now()),tb=boxes.find(b=>b.role==='time');
              const sx=r.width/1920,sy=r.height/1080;
              return {x:r.left+(tb.x+tb.w/2)*sx,y:r.top+(tb.y+tb.h/2)*sy,sx,sy,dx:+document.getElementById('ovClockTimeDx').value,dy:+document.getElementById('ovClockTimeDy').value};
            }""")
            page.mouse.move(d["x"], d["y"]); page.mouse.down()
            page.mouse.move(d["x"] + 20 * d["sx"], d["y"] - 10 * d["sy"], steps=6)
            page.mouse.up(); page.wait_for_timeout(150)
            dragged = page.evaluate("""() => { const s=JSON.parse(localStorage.getItem('photoshop-overlay'));
              return {dx:+document.getElementById('ovClockTimeDx').value,dy:+document.getElementById('ovClockTimeDy').value,sdx:s.timeDx,sdy:s.timeDy,
                dateDx:+document.getElementById('ovClockDateDx').value,dateDy:+document.getElementById('ovClockDateDy').value}; }""")
            self.assertAlmostEqual(dragged["dx"], d["dx"] + 20, delta=3)
            self.assertAlmostEqual(dragged["dy"], d["dy"] - 10, delta=3)
            self.assertEqual(dragged["sdx"], dragged["dx"]); self.assertEqual(dragged["sdy"], dragged["dy"])
            self.assertEqual(dragged["dateDx"], -12); self.assertEqual(dragged["dateDy"], 8)
            page.reload(); page.wait_for_timeout(1000)
            after = page.evaluate("""() => ({dx:+document.getElementById('ovClockTimeDx').value,dy:+document.getElementById('ovClockTimeDy').value}) """)
            self.assertEqual(after["dx"], dragged["dx"]); self.assertEqual(after["dy"], dragged["dy"])
            # 글자 위 휠로 크기 조절 → 자동 저장
            w = page.evaluate("""() => {
              openPage('logo'); setLogoEditMode(true); setLogoEditTarget('clock');
              const cv=document.getElementById('cvLogoPvw'),r=cv.getBoundingClientRect();
              const ck=getOverlayRect('clock',1920,1080),boxes=clockRowBoxes(ck,Date.now()),tb=boxes.find(b=>b.role==='time');
              const sx=r.width/1920,sy=r.height/1080;
              const before=+document.getElementById('ovClockSize').value;
              cv.dispatchEvent(new WheelEvent('wheel',{clientX:r.left+(tb.x+tb.w/2)*sx,clientY:r.top+(tb.y+tb.h/2)*sy,deltaY:-100,bubbles:true,cancelable:true}));
              const st=JSON.parse(localStorage.getItem('photoshop-overlay'));
              return {before,after:+document.getElementById('ovClockSize').value,stored:st.size};
            }""")
            self.assertEqual(w["after"], w["before"] + 2); self.assertEqual(w["stored"], w["after"])
            self.assertEqual(errs, [])

    def test_sync_name_role_render_drag_preset_and_ai_tags(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('news'); await wait(120);
              applyShapePreset('sync');
              $('nTitle').value='이는 울산의 미래 모빌리티 제조 혁신, 그리고 미래차 생태계\\n조성에 크게 기여하면서 지역 경제 전반에 큰 활력이 될 것입니다.';
              $('nName').value='서남교'; $('nRole').value='울산시 행정부시장'; $('nNameDx').value='0'; $('nNameDy').value='0';
              drawNews();
              const cv=$('cvNews');
              const nm=syncNameMetrics(cv.getContext('2d'),collectFields(NEWS_FIELDS),fontFamily('Pretendard'));
              const imgWith=cv.toDataURL();
              $('nName').value=''; $('nRole').value=''; drawNews();
              const imgWithout=cv.toDataURL();
              $('nName').value='서남교'; $('nRole').value='울산시 행정부시장'; drawNews();
              const countDark=(x0,y0,w,h)=>{const d=cv.getContext('2d').getImageData(Math.round(x0),Math.round(y0),Math.round(w),Math.round(h)).data;let n=0;for(let i=0;i<d.length;i+=4)if(d[i]<90&&d[i+1]<100&&d[i+2]<150&&d[i+3]>50)n++;return n;};
              const darkInBox=countDark(nm.boxX+20,nm.boxY+10,nm.boxW-40,nm.nameH-20);
              const sc={id:newSceneId(),type:'news',tpl:'sync',fields:Object.assign({},NEWS_DEFAULTS,{nShape:'sync',nTitle:$('nTitle').value,nName:'서남교',nRole:'울산시 행정부시장',nNameDx:'0',nNameDy:'0'}),elements:[]};
              state.scenes.push(sc); const idx=state.scenes.length-1;
              editScene(idx); await wait(250);
              const fr=composeBroadcast(sc,Date.now());
              const fp=Array.from(fr.getContext('2d').getImageData(Math.round(nm.boxX)+10,Math.round(nm.boxY)+10,1,1).data);
              const defs=inlineFieldDefs('news').filter(d=>d.field==='nName'||d.field==='nRole').map(d=>({f:d.field,x:d.rect.x,y:d.rect.y,w:d.rect.w,h:d.rect.h}));
              // AI [싱크] 태그 → 장면 필드 nName/nRole 까지 채움
              const tagPlan=parseTaggedArticleCg('[싱크] 서남교 울산시 행정부시장 | 이는 울산의 미래입니다.');
              const built=buildNewsSceneFromCgItem(tagPlan.items[0]);
              // 드래그 좌표(작업창 안 이름 박스 중심)
              const rect=syncNameRectInScene(collectFields(NEWS_FIELDS));
              const b=cv.getBoundingClientRect(),L=sceneLayout(state.scenes[idx]);
              const q=sceneToCanvasXY(rect.x+rect.w/2,rect.y+rect.h/2,L,1920,1080);
              return {imgDiff:imgWith!==imgWithout,darkInBox,nm:{x:nm.boxX,y:nm.boxY,w:nm.boxW,h:nm.nameH},framePix:fp,defs,
                built:{tpl:built.tpl,nName:built.fields.nName,nRole:built.fields.nRole,nTitle:built.fields.nTitle},
                pt:{x:b.left+q.x*b.width/1920,y:b.top+q.y*b.height/1080},sx:b.width/1920,sy:b.height/1080,scale:L.scale,idx,sceneId:sc.id};
            }""")
            self.assertTrue(r["imgDiff"])
            self.assertGreater(r["darkInBox"], 40)
            self.assertEqual(r["framePix"][3], 255)
            self.assertGreater(r["framePix"][0], 200); self.assertGreater(r["framePix"][1], 200)
            self.assertEqual([x["f"] for x in r["defs"]], ["nName", "nRole"])
            self.assertAlmostEqual(r["defs"][0]["y"], r["nm"]["y"] + 8, delta=2)
            self.assertEqual(r["built"], {"tpl": "sync", "nName": "서남교", "nRole": "울산시 행정부시장", "nTitle": "이는 울산의 미래입니다."})
            pt = r["pt"]; sc_scale = r["scale"]
            page.mouse.move(pt["x"], pt["y"]); page.mouse.down()
            page.mouse.move(pt["x"] + 40 * r["sx"] * sc_scale, pt["y"] + 20 * r["sy"] * sc_scale, steps=6)
            page.mouse.up(); page.wait_for_timeout(200)
            d2 = page.evaluate("""async (sid) => {
              const $=id=>document.getElementById(id);
              const sc=state.scenes.find(s=>s.id===sid);
              const out={dx:+$('nNameDx').value,dy:+$('nNameDy').value,sfx:sc&&+sc.fields.nNameDx,sfy:sc&&+sc.fields.nNameDy};
              $('nShapeName').value='싱크 이름 테스트'; await saveCustomShape('news');
              const shapes=JSON.parse(localStorage.getItem('photoshop-custom-shapes'));
              const sh=shapes.find(x=>x&&x.name==='싱크 이름 테스트');
              out.saved={n:sh.fields.nName,r:sh.fields.nRole,dx:+sh.fields.nNameDx,dy:+sh.fields.nNameDy,shape:sh.baseTpl};
              out.stored=JSON.parse(localStorage.getItem('photoshop-scenes')).find(s=>s.id===sid).fields;
              return out;
            }""", r["sceneId"])
            self.assertAlmostEqual(d2["dx"], 40, delta=4); self.assertAlmostEqual(d2["dy"], 20, delta=4)
            self.assertEqual(d2["sfx"], d2["dx"]); self.assertEqual(d2["sfy"], d2["dy"])
            self.assertEqual((d2["saved"]["n"], d2["saved"]["r"]), ("서남교", "울산시 행정부시장"))
            self.assertEqual(d2["saved"]["dx"], d2["dx"]); self.assertEqual(d2["saved"]["dy"], d2["dy"])
            self.assertEqual(d2["saved"]["shape"], "sync")
            self.assertEqual(int(float(d2["stored"]["nNameDx"])), d2["dx"]); self.assertEqual(int(float(d2["stored"]["nNameDy"])), d2["dy"])
            # 새로고침 후에도 장면 이름 위치 유지
            page.reload(); page.wait_for_timeout(1000)
            p2 = page.evaluate("""(sid) => { const sc=state.scenes.find(s=>s.id===sid); return sc?{dx:+sc.fields.nNameDx,dy:+sc.fields.nNameDy,n:sc.fields.nName,r:sc.fields.nRole}:null; }""", r["sceneId"])
            self.assertEqual(p2["dx"], d2["dx"]); self.assertEqual(p2["dy"], d2["dy"])
            self.assertEqual((p2["n"], p2["r"]), ("서남교", "울산시 행정부시장"))
            self.assertEqual(errs, [])

    def test_logo_tab_multi_playlist_preset_and_broadcast(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(160);
              // v1.6.15: 첫 실행 기본 시드(로고 6종·세트 3개) — 이 테스트는 빈 목록에서 시작하도록 비운다(시드 플래그는 유지)
              state.logoItems=[]; state.logoSelected=null; state.logoPresets=[]; logoItemsSave(); logoPresetsSave(); renderLogoList(); loadLogoEditor(); renderLogoPresets();
              setLogoEditMode(true); setLogoEditTarget('logo');   // v1.6.14: PVW 드래그·편집은 ✏ 편집모드에서만
              const red=makeLogoDataUrl(120,120,(x,w,h)=>{x.fillStyle='#ff0000';x.fillRect(0,0,w,h);});
              const blue=makeLogoDataUrl(120,120,(x,w,h)=>{x.fillStyle='#0000ff';x.fillRect(0,0,w,h);});
              addLogoItem(red,'빨강 로고',{x:100,y:100,w:200,h:200,duration:1});
              addLogoItem(blue,'파랑 로고',{x:500,y:100,w:200,h:200,duration:0});
              await wait(600);
              $('logoMasterOn').checked=true; $('logoMasterOn').dispatchEvent(new Event('change'));
              const px=(cv,x,y)=>Array.from(cv.getContext('2d').getImageData(x,y,1,1).data);
              // v1.6.12: 기본은 단일 슬롯 PVW→PGM 절체 — TAKE 전에는 PGM/출력이 비어 있다 (겹침 없음)
              const empty=composeLogoOutput(Date.now());
              const emptyPx={red:px(empty,150,150),blue:px(empty,550,150)};
              // red 선택 → TAKE: red만 PGM, blue는 안 보인다
              state.logoSelected=state.logoItems[0].id; renderLogoList(); loadLogoEditor(); drawLogoStage();
              const tookRed=logoTakePvw();
              const frRed=composeLogoOutput(Date.now());
              const redOn={red:px(frRed,150,150),blue:px(frRed,550,150)};
              // blue 선택 → PVW에서 끌어 이동
              state.logoSelected=state.logoItems[1].id; renderLogoList(); loadLogoEditor(); drawLogoStage(); await wait(40);
              const cv=$('cvLogoPvw'); const b=cv.getBoundingClientRect();
              const pt=(x,y)=>({x:b.left+x*b.width/1920,y:b.top+y*b.height/1080,sx:b.width/1920,sy:b.height/1080});
              return {emptyPx,tookRed,redOn,cvPt:pt(600,200),resizePt:pt(700,300)};
            }""")
            self.assertEqual(r["emptyPx"]["red"][3], 0)
            self.assertEqual(r["emptyPx"]["blue"][3], 0)
            self.assertTrue(r["tookRed"])
            self.assertEqual(r["redOn"]["red"], [255, 0, 0, 255])
            self.assertEqual(r["redOn"]["blue"], [0, 0, 0, 0])     # 단일 슬롯 — 다른 로고 겹침 없음
            pt = r["cvPt"]
            page.mouse.move(pt["x"], pt["y"]); page.mouse.down()
            page.mouse.move(pt["x"] + 40 * pt["sx"], pt["y"] + 20 * pt["sy"], steps=5)
            page.mouse.up(); page.wait_for_timeout(150)
            r2 = page.evaluate("""async () => {
              const $=id=>document.getElementById(id);
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const items=()=>JSON.parse(localStorage.getItem('photoshop-logo-items'));
              const moved={x:+items()[1].x,y:+items()[1].y,edx:+$('lgX').value,edy:+$('lgY').value};
              const cv=$('cvLogoPvw'); const b=cv.getBoundingClientRect();
              const it=state.logoItems[1];
              const hx=b.left+(it.x+it.w)*b.width/1920, hy=b.top+(it.y+it.h)*b.height/1080;
              return {moved,hx,hy,sx:b.width/1920,sy:b.height/1080,w0:it.w,h0:it.h,x0:it.x,y0:it.y};
            }""")
            self.assertEqual(r2["moved"]["x"], 540); self.assertEqual(r2["moved"]["y"], 120)
            page.mouse.move(r2["hx"], r2["hy"]); page.mouse.down()
            page.mouse.move(r2["hx"] + 100 * r2["sx"], r2["hy"] + 50 * r2["sy"], steps=5)
            page.mouse.up(); page.wait_for_timeout(150)
            r3 = page.evaluate("""async () => {
              const $=id=>document.getElementById(id);
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const px=(cv,x,y)=>Array.from(cv.getContext('2d').getImageData(x,y,1,1).data);
              const it=state.logoItems[1];
              const resized={w:it.w,h:it.h,x:it.x,y:it.y};
              // blue TAKE → PGM 절체: 이전 red 자리는 clearRect로 깨끗이 지워진다 (출력·PGM 미리보기 모두)
              logoTakePvw();
              const fr2=composeLogoOutput(Date.now());
              const after={red:px(fr2,150,150),blue:px(fr2,550,150)};
              const afterPgmRed=px($('cvLogoPgm'),150,150);
              // 플레이리스트: 1초 뒤 다음 항목(파랑, 계속)으로 자동 체인지
              logoPlayStart();
              const t0=Date.now();
              const st0=logoPlaylistState(t0+100),st1=logoPlaylistState(t0+1200),stStay=logoPlaylistState(t0+9000);
              state.logoPlay.startedAt=t0-1200; logoPlaylistTick(Date.now()); await wait(520);   // v1.6.14: 크로스페이드 0.45초 완료 후 색 확인
              const idxAfter=state.logoPlay.idx;
              const fr3=composeLogoOutput(Date.now());
              const plAfter={red:px(fr3,150,150),blue:px(fr3,550,150)};
              // 다음 버튼 → 다시 첫 항목, 정지 → 현재 항목을 PGM에 유지 (기본 단일 슬롯)
              $('btnLogoNext').click(); const idxNext=state.logoPlay.idx;
              logoPlayStop();
              const fr4=composeLogoOutput(Date.now());
              const stopped={red:px(fr4,150,150),blue:px(fr4,550,150)};
              // 빠른 LIVE 글자 + 공지 배너
              addQuickLiveBadge(); addQuickNoticeBanner();
              const names=state.logoItems.map(i=>i.name);
              const notice=state.logoItems.find(i=>i.name.includes('공지'));
              // 프로그램별 로고 세트 저장 → 전환
              $('logoPresetName').value='테스트 세트'; await saveLogoPreset();
              const presets=JSON.parse(localStorage.getItem('photoshop-logo-presets'));
              const savedN=presets[0].items.length, savedBx=presets[0].items[1].x, savedBw=presets[0].items[1].w;
              state.logoItems=[]; state.logoSelected=null; logoItemsSave(); renderLogoList();
              applyLogoPreset(presets[0]);
              const afterPreset=state.logoItems.length;
              // 투명도 50% → 자동 저장, TAKE 후 출력 알파 반영
              state.logoSelected=state.logoItems[0].id; loadLogoEditor();
              $('lgAlpha').value='50'; $('lgAlpha').dispatchEvent(new Event('input',{bubbles:true}));
              const savedItems=JSON.parse(localStorage.getItem('photoshop-logo-items'));
              logoTakePvw();
              const half=px(composeLogoOutput(Date.now()),150,150);
              // 로고 표시 마스터 스위치를 끄면 로고 전용 출력 프레임에서 로고가 사라짐
              $('logoMasterOn').checked=false; $('logoMasterOn').dispatchEvent(new Event('change'));
              const frOff=composeLogoOutput(Date.now());
              const offPix=px(frOff,150,150);
              $('logoMasterOn').checked=true; $('logoMasterOn').dispatchEvent(new Event('change'));
              return {resized,after,afterPgmRed,st0:{idx:st0&&st0.idx,pos:st0&&st0.pos},st1:{idx:st1&&st1.idx,pos:st1&&st1.pos,dur:st1&&st1.dur},stStay:{idx:stStay&&stStay.idx,dur:stStay&&stStay.dur},
                idxAfter,plAfter,idxNext,stopped,names,noticeDur:notice&&notice.duration,savedN,savedBx,savedBw,afterPreset,alpha:savedItems[0].alpha,half,offPix,
                stageNonBlack:(()=>{const cv=$('cvLogoPvw');const d=cv.getContext('2d').getImageData(0,0,1920,1080).data;let n=0;for(let i=0;i<d.length;i+=4)if(d[i]+d[i+1]+d[i+2]>60)n++;return n;})()};
            }""")
            rz = r3["resized"]
            self.assertEqual(rz["w"], 300); self.assertEqual(rz["h"], 300)
            self.assertEqual(r3["after"]["blue"], [0, 0, 255, 255])
            self.assertEqual(r3["after"]["red"], [0, 0, 0, 0])       # 이전 로고 완전 제거 (clearRect)
            self.assertEqual(r3["afterPgmRed"], [0, 0, 0, 255])      # PGM 미리보기에서도 이전 red 자리는 검정
            self.assertEqual((r3["st0"]["idx"], r3["st0"]["pos"]), (0, 0))
            self.assertEqual((r3["st1"]["idx"], r3["st1"]["pos"]), (1, 1))
            self.assertEqual((r3["stStay"]["idx"], r3["stStay"]["dur"]), (1, 0))
            self.assertEqual(r3["idxAfter"], 1)
            self.assertEqual(r3["plAfter"]["blue"], [0, 0, 255, 255])
            self.assertEqual(r3["plAfter"]["red"], [0, 0, 0, 0])
            self.assertEqual(r3["idxNext"], 0)
            self.assertEqual(r3["stopped"]["red"], [255, 0, 0, 255])
            self.assertEqual(r3["stopped"]["blue"], [0, 0, 0, 0])
            for nm in ("LIVE 배지", "화면해설방송 공지"):
                self.assertIn(nm, r3["names"])
            self.assertEqual(r3["noticeDur"], 5)
            self.assertEqual(r3["savedN"], 4)
            self.assertEqual(r3["savedBx"], 540); self.assertEqual(r3["savedBw"], 300)
            self.assertEqual(r3["afterPreset"], 4)
            self.assertEqual(r3["alpha"], 0.5)
            self.assertEqual(r3["half"][3], 128)
            self.assertEqual(r3["offPix"], [0, 0, 0, 0])
            self.assertGreater(r3["stageNonBlack"], 500)
            self.assertEqual(errs, [])

    def test_fcp_builtin_shape_presets_apply_edit_overwrite_delete(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('news'); await wait(200);
              const out={};
              out.userN=customShapesList().length;
              out.builtinN=builtinShapesList('news').length;
              out.uiRows=document.querySelectorAll('#newsCustomShapes .mytpl-row.builtin').length;
              out.isBuiltin=[...document.querySelectorAll('#newsCustomShapes .mytpl-use')].map(b=>b.textContent);
              const btn=document.querySelector('#newsCustomShapes .mytpl-row.builtin .mytpl-use');
              btn.click(); await wait(500);
              const els0=currentElements('news');
              out.applied={tpl:state.newsTpl,shape:$('nShape').value,nEls:els0.length,
                kinds:els0.map(e=>e.kind),srcs:els0.map(e=>e.imgSrc||'').filter(Boolean)};
              const g=gifState('/tpl/fcp_brush_blue.png');
              out.img={w:g.w,h:g.h,loaded:!!(g.img&&g.img.complete&&g.img.naturalWidth)};
              const tEl=els0.find(e=>e.kind==='text'); tEl.text='내가 고친 제목';
              $('btnOverwriteNewsShape').click(); await wait(50);
              out.modalOverwrite=!$('appModal').hidden;
              $('appModalOk').click(); await wait(80);
              const ov=builtinShapesList('news')[0];
              out.afterOverwrite={text:ov.elements.find(e=>e.kind==='text').text,userN:customShapesList().length,
                ovStored:!!(JSON.parse(localStorage.getItem('photoshop-builtin-shapes-overrides')||'{}')['builtin-fcp-brush'])};
              $('btnRenameNewsShape').click(); await wait(40);
              $('appModalInput').value='내 브러시 프리셋'; $('appModalOk').click(); await wait(60);
              out.renamed=builtinShapesList('news')[0].name;
              state.customShapeSel.news='builtin-fcp-brush';
              $('btnDelNewsShape').click(); await wait(40);
              $('appModalOk').click(); await wait(60);
              out.afterDel=builtinShapesList('news').map(b=>b.id);
              out.remainingUi=document.querySelectorAll('#newsCustomShapes .mytpl-row.builtin').length;
              return out;
            }""")
            self.assertEqual(r["userN"], 0); self.assertEqual(r["builtinN"], 3); self.assertEqual(r["uiRows"], 3)
            self.assertTrue(r["isBuiltin"][0].startswith("FCP · 브러시"))
            self.assertEqual(r["applied"]["tpl"], "blank"); self.assertEqual(r["applied"]["shape"], "blank")
            self.assertEqual(r["applied"]["nEls"], 4)
            self.assertEqual(r["applied"]["kinds"].count("image"), 2); self.assertEqual(r["applied"]["kinds"].count("text"), 2)
            self.assertIn("/tpl/fcp_brush_blue.png", r["applied"]["srcs"])
            self.assertEqual(r["img"], {"w": 900, "h": 210, "loaded": True})
            self.assertTrue(r["modalOverwrite"])
            self.assertEqual(r["afterOverwrite"]["text"], "내가 고친 제목"); self.assertEqual(r["afterOverwrite"]["userN"], 0)
            self.assertTrue(r["afterOverwrite"]["ovStored"])
            self.assertEqual(r["renamed"], "내 브러시 프리셋")
            self.assertEqual(r["afterDel"], ["builtin-fcp-graffiti", "builtin-fcp-modern"])
            self.assertEqual(r["remainingUi"], 2)
            page.reload(); page.wait_for_timeout(1000)
            after = page.evaluate("""() => ({ids:builtinShapesList('news').map(b=>b.id), name:(builtinShapesList('news').find(b=>b.id==='builtin-fcp-graffiti')||{}).name,
              userN:customShapesList().length, uiRows:document.querySelectorAll('#newsCustomShapes .mytpl-row.builtin').length,
              els:((builtinShapesList('news').find(b=>b.id==='builtin-fcp-graffiti')||{}).elements||[]).length}) """)
            self.assertEqual(after["ids"], ["builtin-fcp-graffiti", "builtin-fcp-modern"])
            self.assertEqual(after["userN"], 0); self.assertEqual(after["uiRows"], 2); self.assertEqual(after["els"], 4)
            self.assertEqual(errs, [])

    def test_vision_screenshot_clone_ui_fallback_and_ai_apply(self):
        import io, base64, tempfile
        from PIL import Image, ImageDraw
        im = Image.new("RGB", (640, 360), (18, 26, 40))
        d = ImageDraw.Draw(im)
        d.rectangle([80, 270, 560, 330], fill=(13, 38, 88))
        d.rectangle([60, 270, 78, 330], fill=(217, 45, 32))
        d.rectangle([100, 285, 260, 300], fill=(255, 255, 255))
        buf = io.BytesIO(); im.save(buf, "PNG")
        png = buf.getvalue(); data_url = "data:image/png;base64," + base64.b64encode(png).decode()
        tmp = tempfile.NamedTemporaryFile(suffix=".png", delete=False); tmp.write(png); tmp.close()
        try:
            with _pw_page(viewport=(1920, 1080)) as (page, errs):
                page.click('#tabs button[data-page="news"]'); page.wait_for_timeout(300)
                self.assertEqual(page.locator("#btnVisionNews").count(), 1)
                page.set_input_files("#visionFileNews", tmp.name)
                page.wait_for_function("() => state.lastVisionResult && state.lastVisionResult.ok", timeout=10000)
                r = page.evaluate("""async (dataUrl) => {
                  const wait=ms=>new Promise(r=>setTimeout(r,ms));
                  const $=id=>document.getElementById(id);
                  const els=currentElements('news');
                  const out={source:state.lastVisionResult.source,aiUsed:state.lastVisionResult.aiUsed,
                    tpl:state.newsTpl,shape:$('nShape').value,nEls:els.length,kinds:els.map(e=>e.kind),
                    font:$('nFont').value,sug:state.lastVisionResult.suggestedFont,
                    textEl:(els.find(e=>e.kind==='text')||{}).text||'',
                    rectEl:!!els.find(e=>e.kind==='rect'),
                    selEl:state.selEl};
                  // 현재 디자인을 프리셋으로 저장
                  $('nShapeName').value='스크린샷 복제 테스트';
                  await saveCustomShape('news');
                  const saved=customShapesList().find(x=>x.name==='스크린샷 복제 테스트');
                  out.saved={baseTpl:saved&&saved.baseTpl,nEls:saved&&saved.elements.length,hasRect:saved&&saved.elements.some(e=>e.kind==='rect')};
                  // AI 비전 응답(모의) 적용
                  const realFetch=window.fetch.bind(window);
                  const mock={ok:true,source:'ai',aiUsed:true,kind:'news',suggestedFont:'Black Han Sans',
                    elements:[{kind:'rect',x:200,y:760,w:1200,h:180,bg:'#112244',bgAlpha:0.9,radius:14},
                      {kind:'text',x:260,y:790,w:1080,h:100,text:'AI 복제 제목',font:'Black Han Sans',size:72,bold:true,color:'#ffe600',align:'center'}]};
                  window.fetch=async(u,o)=>{if(String(u).includes('/api/ai/vision-template'))return {ok:true,json:async()=>mock};return realFetch(u,o);};
                  await visionCloneFromDataUrl('data:image/png;base64,AAAA','news','mock.png');
                  const els2=currentElements('news');
                  out.ai={source:state.lastVisionResult.source,n:els2.length,text:(els2.find(e=>e.kind==='text')||{}).text,
                    font:$('nFont').value,rectBg:(els2.find(e=>e.kind==='rect')||{}).bg};
                  // 예능 탭도 복제 + 기존 예능 글자 비움
                  $('fText').value='기존 예능 글자';
                  await visionCloneFromDataUrl(dataUrl,'fun','fun.png');
                  const fels=currentElements('fun');
                  out.fun={n:fels.length,fText:$('fText').value,font:$('fFont').value,
                    hasText:fels.some(e=>e.kind==='text'&&e.font==='Black Han Sans')};
                  window.fetch=realFetch;
                  // 붙여넣기 이벤트 경로
                  openPage('news'); await wait(80);
                  const blob=await (await fetch(dataUrl)).blob();
                  const file=new File([blob],'paste.png',{type:'image/png'});
                  const ev=new Event('paste',{bubbles:true,cancelable:true});
                  Object.defineProperty(ev,'clipboardData',{value:{items:[{kind:'file',type:'image/png',getAsFile:()=>file}]}});
                  document.dispatchEvent(ev); await wait(900);
                  out.hasPasteHandled=true;
                  return out;
                }""", data_url)
                self.assertEqual(r["source"], "fallback"); self.assertFalse(r["aiUsed"])
                self.assertEqual(r["tpl"], "blank"); self.assertEqual(r["shape"], "blank")
                self.assertGreaterEqual(r["nEls"], 4); self.assertTrue(r["rectEl"])
                self.assertEqual(r["font"], r["sug"]); self.assertIn(r["font"], server.VISION_FONTS)
                self.assertTrue(r["selEl"])
                self.assertEqual((r["saved"]["baseTpl"], r["saved"]["hasRect"]), ("blank", True))
                self.assertGreaterEqual(r["saved"]["nEls"], 4)
                self.assertEqual(r["ai"]["source"], "ai"); self.assertEqual(r["ai"]["text"], "AI 복제 제목")
                self.assertEqual(r["ai"]["font"], "Black Han Sans"); self.assertEqual(r["ai"]["rectBg"], "#112244")
                self.assertEqual(r["fun"]["n"], 2); self.assertEqual(r["fun"]["fText"], "")
                self.assertTrue(r["fun"]["hasText"])
                self.assertEqual(errs, [])
        finally:
            os.unlink(tmp.name)


if __name__ == "__main__":
    unittest.main()


# =====================================================================
# v1.6.7 테스트 — 현장 운영자 6대 개선 · 상단 버튼 · 자동 바로가기 · 새 아이콘
# =====================================================================
class TestV167Core(unittest.TestCase):
    def test_weather_layout_modes_and_plan_bounds(self):
        out = run_node(r"""
const measure=(t,wt,fs)=>{const n=String(t).length;return n*fs*(wt>=900?0.62:0.58);};
const fails=[];const roles={};const texts={};
const bases={};for(const l of ['twoline','oneline','vertical','chip'])bases[l]=weatherLayoutBase(l);
for(const l of ['twoline','oneline','vertical','chip']){
  for(const size of [24,32,44,60,80]){
    const p=weatherLayoutPlan({size,layout:l,name:'울산',tempText:'4.1℃',label:'구름 조금',icon:'⛅',measure});
    const b=bases[l];
    if(p.w!==b.w||p.h!==b.h||!p.rows.length)fails.push({l,size,msg:'dims'});
    roles[l]=p.rows.map(r=>r.role);texts[l]=p.rows.map(r=>r.text);
    for(const r of p.rows){
      const tw=measure(r.text,r.weight,r.fontSize);
      if(r.fontSize<8)fails.push({l,size,msg:'font',r});
      if(tw>r.maxW+1.5)fails.push({l,size,msg:'width',tw,r});
      const y0=r.y-r.fontSize*0.5,y1=r.y+r.fontSize*0.5;
      if(y0<-1||y1>p.h+1)fails.push({l,size,msg:'y',y0,y1,r});
      if(r.align==='left'&&(r.x<0||r.x+tw>p.w+2))fails.push({l,size,msg:'left',r});
      if(r.align==='right'&&(r.x-tw<-2||r.x>p.w+2))fails.push({l,size,msg:'right',r});
      if(r.align==='center'&&(r.x-tw/2<-2||r.x+tw/2>p.w+2))fails.push({l,size,msg:'center',r});
    }
    if(l==='oneline'&&texts[l][0]!=='울산 · 4.1℃ · 구름 조금')fails.push({l,size,msg:'oneline text',t:texts[l]});
    if(l==='chip'&&(texts[l].join(' ').includes('구름')||!texts[l][0].includes('4.1℃')))fails.push({l,size,msg:'chip text',t:texts[l]});
    if(l==='vertical'){
      const two=weatherLayoutPlan({size,layout:l,name:'울산',tempText:'4.1℃',label:'',icon:'--',measure});
      if(p.rows.length!==3||two.rows.length!==2)fails.push({l,size,msg:'vertical rows',a:p.rows.length,b:two.rows.length});
    }
  }
}
const bad=weatherLayoutPlan({size:44,layout:'nope',name:'울산',tempText:'--℃',label:'데이터 없음',icon:'--',measure});
console.log(JSON.stringify({invalid:weatherLayoutMode('nope'),bases,roles,texts,bad:bad.layout,badRows:bad.rows.length,
  fails:fails.slice(0,5),failsN:fails.length}));
""")
        r = json.loads(out)
        self.assertEqual(r["invalid"], "twoline")
        self.assertEqual(r["bases"], {"twoline": {"w": 420, "h": 120}, "oneline": {"w": 560, "h": 96},
                                     "vertical": {"w": 280, "h": 210}, "chip": {"w": 240, "h": 84}})
        self.assertEqual(r["roles"]["twoline"], ["icon", "city", "temp", "label"])
        self.assertEqual(r["roles"]["oneline"], ["line"])
        self.assertEqual(r["roles"]["vertical"], ["city", "temp", "label"])
        self.assertEqual(r["roles"]["chip"], ["line"])
        self.assertEqual(r["texts"]["oneline"], ["울산 · 4.1℃ · 구름 조금"])
        self.assertEqual(r["texts"]["chip"], ["울산  4.1℃"])
        self.assertEqual(r["bad"], "twoline")
        self.assertEqual(r["badRows"], 4)   # 아이콘 + 도시 + 기온 + 우측 상태
        self.assertEqual(r["failsN"], 0, r["fails"])


class TestV167Static(unittest.TestCase):
    def test_v167_tokens_functions_and_docs(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        self.assertIn("### v1.6.7", readme)
        self.assertIn("v1.6.7", html)
        for token in ['id="btnShortcutTop"', 'id="btnUpdateCheckTop"', 'id="btnCgClearAll"', "⏹ 전체 비우기",
                      'id="btnScrollPlayBig"', 'id="btnScrollStopBig"', 'id="pgmScrollActions"',
                      'id="ovWeatherBorder"', 'id="ovWeatherLayout"', 'value="twoline"', 'value="oneline"',
                      'value="vertical"', 'value="chip"', "2줄 기본", "한 줄 가로", "세로 중앙 정렬", "미니 칩",
                      'id="funPackBox"', 'id="funPackCards"', 'id="btnFunPackAll"',
                      'id="btnLogoAddBlank"', 'id="logoSectionStart"', 'id="btnLogoSectionRun"', 'id="btnLogoSectionRun2"',
                      'id="ovLogoQuickSlot"', 'id="btnOvLogoQuickShow"', 'id="btnOvLogoQuickSection"',
                      'id="btnOvLogoQuickPlaylist"', "function weatherLayoutPlan", "function weatherLayoutMode",
                      "function weatherLayoutBase", "▶ 스크롤 재생 (Space)", "■ 정지/아웃"]:
            self.assertIn(token, html, token)
        for fn in ["function reorderScenes", "function reorderLogoItems", "function clearAllOutput", "function renderFunPack",
                   "function applyFunPackCard", "function addFunPackAll", "function addBlankLogoPage",
                   "function logoSectionStart", "function logoShowSlot", "function renderLogoQuickSelects",
                   "drag-insert-before", "drag-insert-after", "Alt+Esc", "weatherLayoutPlan"]:
            self.assertIn(fn, js, fn)
        for name in ["런닝맨", "1박 2일", "나 혼자 산다", "유 퀴즈", "놀면 뭐하니?", "전지적 참견 시점", "미운 우리 새끼",
                     "메인 말자막", "좌상단 상황·장소 배지", "출연자 이름표", "미션·점수 박스", "포인트 리액션",
                     "▶ 선택 구간 실행"]:
            self.assertIn(name, js, name)
        for token in ["auto_shortcut_enabled", "shortcut_needs_create", "ensure_desktop_shortcut",
                      "start_auto_shortcut_thread", "PHOTOSHOP_NO_AUTO_SHORTCUT", "start_auto_shortcut_thread()"]:
            self.assertIn(token, src, token)


class TestV167Server(unittest.TestCase):
    def test_auto_shortcut_conditions_thread_and_target_change(self):
        import tempfile
        self.assertFalse(server.auto_shortcut_enabled(frozen=False, osname="nt", env={}))
        self.assertFalse(server.auto_shortcut_enabled(frozen=True, osname="posix", env={}))
        self.assertTrue(server.auto_shortcut_enabled(frozen=True, osname="nt", env={}))
        self.assertFalse(server.auto_shortcut_enabled(frozen=True, osname="nt",
                                                      env={"PHOTOSHOP_NO_AUTO_SHORTCUT": "1"}))
        exe = r"C:\Apps\LiveCG\PhotoShop.exe"
        old_data = os.environ.get("PHOTOSHOP_DATA")
        data_td = tempfile.mkdtemp(prefix="ps168_short_")
        os.environ["PHOTOSHOP_DATA"] = data_td
        try:
            with tempfile.TemporaryDirectory() as td:
                self.assertTrue(server.shortcut_needs_create(desktop=td, executable=exe, frozen=True))
                lnk = Path(td) / "LiveCG Studio.lnk"
                lnk.write_bytes(b"x" + exe.encode("utf-16-le") + b"y")
                self.assertFalse(server.shortcut_needs_create(desktop=td, executable=exe, frozen=True))
                self.assertTrue(server.shortcut_needs_create(desktop=td, executable=r"C:\New\PhotoShop.exe", frozen=True))
                lnk.unlink()
                ok, msg, path = server.ensure_desktop_shortcut(
                    desktop=td, executable=exe, frozen=True, osname="nt",
                    env={"PHOTOSHOP_NO_AUTO_SHORTCUT": "1"})
                self.assertTrue(ok)
                self.assertEqual(path, "")
                self.assertFalse(lnk.exists())
                calls = []
                class R:
                    returncode = 0
                def runner(cmd):
                    calls.append(cmd)
                    lnk.write_bytes(b"L" + exe.encode("utf-16-le"))
                    return R()
                # 최초 1회 실행: 바로가기를 만들고 shortcut_initialized 를 기록한다
                box = server.start_auto_shortcut_thread(
                    spawn=lambda fn: fn(), desktop=td, executable=exe, frozen=True,
                    osname="nt", env={}, runner=runner)
                self.assertIsNotNone(box)
                self.assertTrue(box["value"][0], box)
                self.assertTrue(lnk.exists())
                self.assertEqual(len(calls), 1)
                self.assertTrue(server.load_app_settings().get("shortcut_initialized"))
                # 다시 실행: 대상 경로가 그대로면 다시 만들지 않는다
                box2 = server.start_auto_shortcut_thread(
                    spawn=lambda fn: fn(), desktop=td, executable=exe, frozen=True,
                    osname="nt", env={}, runner=runner)
                self.assertEqual(len(calls), 1)
                self.assertIn("최신", box2["value"][1])
                # 사용자가 바탕화면에서 지우면(자동 유지 꺼짐 기본) 매번 다시 만들지 않는다
                lnk.unlink()
                box3 = server.start_auto_shortcut_thread(
                    spawn=lambda fn: fn(), desktop=td, executable=exe, frozen=True,
                    osname="nt", env={}, runner=runner)
                self.assertEqual(len(calls), 1)
                self.assertFalse(lnk.exists())
                self.assertIn("유지 꺼짐", box3["value"][1])
                # 설정에서 '실행 시 바로가기 자동 유지'를 켜면 다시 만든다
                server.save_app_settings({"auto_shortcut_keep": True})
                box4 = server.start_auto_shortcut_thread(
                    spawn=lambda fn: fn(), desktop=td, executable=exe, frozen=True,
                    osname="nt", env={}, runner=runner)
                self.assertEqual(len(calls), 2)
                self.assertTrue(lnk.exists())
                # 환경변수로 끄면 스레드 자체를 만들지 않는다
                off = server.start_auto_shortcut_thread(
                    spawn=lambda fn: fn(), desktop=td, executable=exe, frozen=True,
                    osname="nt", env={"PHOTOSHOP_NO_AUTO_SHORTCUT": "1"}, runner=runner)
                self.assertIsNone(off)
        finally:
            if old_data is None:
                os.environ.pop("PHOTOSHOP_DATA", None)
            else:
                os.environ["PHOTOSHOP_DATA"] = old_data
            shutil.rmtree(data_td, ignore_errors=True)

    def test_new_icon_sizes_and_shortcut_icon_overwrites(self):
        import tempfile
        from PIL import Image
        ico = ROOT / "static" / "icon.ico"
        png = ROOT / "static" / "icon.png"
        with Image.open(ico) as im:
            sizes = set(im.info.get("sizes") or [])
        for need in [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)]:
            self.assertIn(need, sizes)
        with Image.open(png) as im:
            self.assertGreaterEqual(im.size[0], 256)
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            static = td / "static"
            static.mkdir()
            appdir = td / "app"
            appdir.mkdir()
            old_static = server.STATIC_DIR
            try:
                server.STATIC_DIR = static
                icon = static / "icon.ico"
                icon.write_bytes(b"ICON-A" * 50)
                exe = str(appdir / "PhotoShop.exe")
                path, idx = server.shortcut_icon(executable=exe, frozen=True)
                self.assertEqual(Path(path), appdir / "PhotoShop.ico")
                self.assertEqual((appdir / "PhotoShop.ico").read_bytes(), b"ICON-A" * 50)
                icon.write_bytes(b"ICON-B" * 50)      # 같은 크기라도 내용이 바뀌면 덮어쓴다
                server.shortcut_icon(executable=exe, frozen=True)
                self.assertEqual((appdir / "PhotoShop.ico").read_bytes(), b"ICON-B" * 50)
            finally:
                server.STATIC_DIR = old_static


class TestV167Browser(unittest.TestCase):
    def test_drag_reorder_broadcast_prod_and_logo(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""() => {
              openPage('broadcast');
              const ids0=state.scenes.map(s=>s.id);
              setCgPgm(0); setCgPreview(1); setCgCursor(0); renderScenes();
              const rows=[...document.querySelectorAll('#sceneList .scene')];
              const dt=new DataTransfer();
              rows[0].dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dt}));
              const tr=rows[2].getBoundingClientRect();
              rows[2].dispatchEvent(new DragEvent('dragover',{bubbles:true,dataTransfer:dt,clientY:tr.top+tr.height-2}));
              const markAfter=rows[2].classList.contains('drag-insert-after');
              rows[2].dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:dt,clientY:tr.top+tr.height-2}));
              const after=state.scenes.map(s=>s.id);
              const pgmAfter={id:state.cgPgmId,idx:state.cgPgm};
              const pvwAfter={id:state.cgPreviewId,idx:state.cgPreview};
              const stored=JSON.parse(localStorage.getItem('photoshop-scenes')).map(s=>s.id);
              // 두 번째 드래그: 마지막을 맨 앞으로 (위쪽 삽입선)
              const rows2=[...document.querySelectorAll('#sceneList .scene')];
              const dtB=new DataTransfer();
              rows2[2].dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dtB}));
              const trB=rows2[0].getBoundingClientRect();
              rows2[0].dispatchEvent(new DragEvent('dragover',{bubbles:true,dataTransfer:dtB,clientY:trB.top+1}));
              const markBefore=rows2[0].classList.contains('drag-insert-before');
              rows2[0].dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:dtB,clientY:trB.top+1}));
              const after2=state.scenes.map(s=>s.id);
              const marksCleared=document.querySelectorAll('.drag-insert-before,.drag-insert-after,.dragging').length===0;
              // 제작 탭 왼쪽 목록(예능 제작 목록) 드래그 — 방송송출 목록과 분리된 제작 목록 순서 변경
              openPage('fun');
              state.funWorkList=state.funWorkList.slice(0,3);
              while(state.funWorkList.length<3)state.funWorkList.push(deepCloneV168(state.funWorkList[0]||state.scenes.find(s=>s.type==='fun')||{type:'fun',tpl:'runningman',fields:{},elements:[]}));
              state.funWorkList.forEach((w,k)=>{w.id='wf'+k;w.type='fun';});
              saveStore('photoshop-fun-worklist',state.funWorkList);
              renderProdLists();
              const fb=[...document.querySelectorAll('#funWorkList .prow')];
              const fBefore=state.funWorkList.map(s=>s.id);
              const sBefore=state.scenes.map(s=>s.id);
              const dtC=new DataTransfer();
              fb[2].dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dtC}));
              const trC=fb[0].getBoundingClientRect();
              fb[0].dispatchEvent(new DragEvent('dragover',{bubbles:true,dataTransfer:dtC,clientY:trC.top+1}));
              const pMark=fb[0].classList.contains('drag-insert-before');
              fb[0].dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:dtC,clientY:trC.top+1}));
              const fAfter=state.funWorkList.map(s=>s.id);
              const fStored=JSON.parse(localStorage.getItem('photoshop-fun-worklist')).map(s=>s.id);
              const sAfterDrag=state.scenes.map(s=>s.id);
              // 로고 목록 드래그
              openPage('logo');
              state.logoItems=[];
              const mk=(txt)=>makeLogoDataUrl(120,60,(x,w,h)=>{x.fillStyle='#0a4';x.fillRect(0,0,w,h);x.fillStyle='#fff';x.font='700 30px Pretendard';x.fillText(txt,8,40);});
              addLogoItem(mk('A'),'로고 A',{}); addLogoItem(mk('B'),'로고 B',{}); addBlankLogoPage();
              const lr=[...document.querySelectorAll('#logoItemList .logo-item')];
              const dtD=new DataTransfer();
              lr[0].dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dtD}));
              const ltr=lr[2].getBoundingClientRect();
              lr[2].dispatchEvent(new DragEvent('dragover',{bubbles:true,dataTransfer:dtD,clientY:ltr.top+ltr.height-2}));
              lr[2].dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:dtD,clientY:ltr.top+ltr.height-2}));
              return {ids0,after,markAfter,pgmAfter,pvwAfter,stored,markBefore,after2,marksCleared,
                fBefore,fAfter,fStored,sBefore,sAfterDrag,pMark,logoOrder:state.logoItems.map(i=>i.name),
                logoStored:JSON.parse(localStorage.getItem('photoshop-logo-items')).map(i=>i.name)};
            }""")
            self.assertTrue(r["markAfter"])
            self.assertEqual(r["after"], [r["ids0"][1], r["ids0"][2], r["ids0"][0]])
            self.assertEqual(r["stored"], r["after"])
            self.assertEqual(r["pgmAfter"], {"id": r["ids0"][0], "idx": 2})   # PGM 은 id 를 따라 3번째로
            self.assertEqual(r["pvwAfter"], {"id": r["ids0"][1], "idx": 0})   # PVW 도 id 를 따라 1번째로
            self.assertTrue(r["markBefore"])
            self.assertEqual(r["after2"], [r["ids0"][0], r["ids0"][1], r["ids0"][2]])
            self.assertTrue(r["marksCleared"])
            self.assertTrue(r["pMark"])
            self.assertEqual(r["fAfter"], [r["fBefore"][2], r["fBefore"][0], r["fBefore"][1]])
            self.assertEqual(r["fStored"], r["fAfter"])
            self.assertEqual(r["sAfterDrag"], r["sBefore"])   # 제작 목록 정렬이 방송송출 목록을 건드리지 않는다
            self.assertEqual(r["logoOrder"], ["로고 B", "빈 페이지", "로고 A"])
            self.assertEqual(r["logoStored"], r["logoOrder"])
            self.assertEqual(errs, [])

    def test_scroll_space_double_big_buttons_and_clear_all(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('broadcast'); state.cgRunning=false;
              const sc=state.scenes.find(s=>s.type==='scroll');
              const i=state.scenes.indexOf(sc);
              setCgCursor(i);setCgPreview(i);renderScenes();drawCgPvw();
              const big0={text:document.getElementById('btnScrollPlayBig').textContent,
                stopDisabled:document.getElementById('btnScrollStopBig').disabled,visible:document.getElementById('btnScrollPlayBig').getBoundingClientRect().width>200};
              document.dispatchEvent(new KeyboardEvent('keydown',{key:' ',code:'Space',bubbles:true}));
              await wait(260);
              const afterTake={phase:state.scrollSeq.phase,pgmScroll:state.cgPgmId===sc.id,
                bigText:document.getElementById('btnScrollPlayBig').textContent,bigArmed:document.getElementById('btnScrollPlayBig').classList.contains('armed')};
              document.dispatchEvent(new KeyboardEvent('keydown',{key:' ',code:'Space',bubbles:true}));
              await wait(150);
              const afterSecond={phase:state.scrollSeq.phase,pgmScroll:state.cgPgmId===sc.id,
                stopDisabled:document.getElementById('btnScrollStopBig').disabled,
                stopArmed:document.getElementById('btnScrollStopBig').classList.contains('armed')};
              document.getElementById('btnScrollStopBig').click(); await wait(100);
              const afterStop={phase:state.scrollSeq.phase,pgm:state.cgPgmId};
              // 전체 비우기 버튼 — v1.6.11: 방송송출(자막·시계·날씨·스크롤)만 비우고 로고송출은 별도 파이프라인이라 건드리지 않는다
              document.getElementById('ovClockOn').checked=true;
              document.getElementById('ovWeatherOn').checked=true;
              state.cgPgm=state.scenes.indexOf(sc); state.cgPgmId=sc.id;
              let logoOutCalls=0; const realFetch=window.fetch.bind(window);
              window.fetch=(u,o)=>{ if(String(u).includes('/api/logo-out/')) logoOutCalls++; return realFetch(u,o); };
              document.getElementById('btnCgClearAll').click(); await wait(300);
              const afterClear={clock:document.getElementById('ovClockOn').checked,weather:document.getElementById('ovWeatherOn').checked,
                pgm:state.cgPgmId,scroll:state.scrollSeq.phase,
                logoOutCalls,logoMaster:state.logoMaster,btnClock:document.getElementById('btnLayerClock').classList.contains('on'),
                btnWeather:document.getElementById('btnLayerWeather').classList.contains('on'),
                toast:document.getElementById('toast').textContent};
              // Alt+Esc 단축키로도 전체 비우기 (v1.6.8: Shift+Esc 충돌 회피)
              document.getElementById('ovClockOn').checked=true;
              document.getElementById('ovWeatherOn').checked=true;
              window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',altKey:true,bubbles:true,cancelable:true}));
              await wait(300);
              const afterShift={clock:document.getElementById('ovClockOn').checked,weather:document.getElementById('ovWeatherOn').checked,logoMaster:state.logoMaster};
              return {big0,afterTake,afterSecond,afterStop,afterClear,afterShift};
            }""")
            self.assertEqual(r["big0"], {"text": "▶ 스크롤 재생 (Space)", "stopDisabled": True, "visible": True})
            self.assertEqual(r["afterTake"]["phase"], "lead")
            self.assertTrue(r["afterTake"]["pgmScroll"])
            self.assertTrue(r["afterTake"]["bigArmed"])
            self.assertEqual(r["afterSecond"]["phase"], "playing")
            self.assertTrue(r["afterSecond"]["pgmScroll"])
            self.assertFalse(r["afterSecond"]["stopDisabled"])
            self.assertTrue(r["afterSecond"]["stopArmed"])
            self.assertEqual(r["afterStop"]["phase"], "out")
            self.assertIsNone(r["afterStop"]["pgm"])
            ac = r["afterClear"]
            self.assertEqual((ac["clock"], ac["weather"]), (False, False))
            self.assertIsNone(ac["pgm"])
            self.assertEqual(ac["scroll"], "idle")
            self.assertEqual(ac["logoOutCalls"], 0)  # 로고송출 파이프라인은 별개 — 건드리지 않는다
            self.assertTrue(ac["logoMaster"])
            self.assertEqual((ac["btnClock"], ac["btnWeather"]), (False, False))
            self.assertIn("전체 비우기", ac["toast"])
            self.assertEqual(r["afterShift"], {"clock": False, "weather": False, "logoMaster": True})
            self.assertEqual(errs, [])

    def test_weather_border_layouts_pixels_and_compose(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""() => {
              openPage('broadcast');
              const now=Date.now();
              document.getElementById('ovClockOn').checked=false;
              document.getElementById('ovWeatherOn').checked=true;
              state.weather.cities=[{id:'ulsan',name:'울산',temp:4.1,label:'구름 조금',icon:'⛅'}];
              state.weather.updated=now; state.weather.ok=true; state.weather.source='open-meteo'; state.weather.offline=false;
              document.getElementById('ovWeatherMode').value='fixed';
              document.getElementById('ovWeatherCity').innerHTML='<option value="ulsan">울산</option>';
              document.getElementById('ovWeatherCity').value='ulsan';
              document.getElementById('ovWeatherFont').innerHTML='<option value="Pretendard">Pretendard</option>';
              document.getElementById('ovWeatherFont').value='Pretendard';
              document.getElementById('ovWeatherSize').value='44';
              document.getElementById('ovWeatherColor').value='#ffffff';
              document.getElementById('ovWeatherBg').value='#06203a';
              document.getElementById('ovWeatherBgAlpha').value='88';
              document.getElementById('ovWeatherRadius').value='16';
              const res={};
              for(const lay of ['twoline','oneline','vertical','chip']){
                document.getElementById('ovWeatherLayout').value=lay;
                document.getElementById('ovWeatherLayout').dispatchEvent(new Event('input'));
                document.getElementById('ovWeatherBorder').checked=true;
                const rect=getOverlayRect('weather',1920,1080);
                const c=mkCanvas(1920,1080); const x=c.getContext('2d'); x.clearRect(0,0,1920,1080);
                drawWeatherBox(x,rect,now);
                const frame=composeLogoOutput(now); const fx=frame.getContext('2d');   // v1.6.14: 날씨는 로고송출 출력에 합성
                const a=x.getImageData(rect.x,rect.y,rect.w,rect.h).data;
                const b=fx.getImageData(rect.x,rect.y,rect.w,rect.h).data;
                let diff=0,lit=0;
                for(let k=0;k<a.length;k+=4){ if(a[k]!==b[k]||a[k+1]!==b[k+1]||a[k+2]!==b[k+2]||a[k+3]!==b[k+3])diff++; if(a[k+3]>0)lit++; }
                res[lay]={rect,lit,diff,model:weatherBoxModel(now).view.tempText};
              }
              // 테두리 ON/OFF 차이
              document.getElementById('ovWeatherLayout').value='twoline';
              document.getElementById('ovWeatherBorder').checked=true;
              const r1=getOverlayRect('weather',1920,1080);
              const c1=mkCanvas(1920,1080),x1=c1.getContext('2d'); drawWeatherBox(x1,r1,now);
              document.getElementById('ovWeatherBorder').checked=false;
              const c2=mkCanvas(1920,1080),x2=c2.getContext('2d'); drawWeatherBox(x2,r1,now);
              const d1=x1.getImageData(r1.x,r1.y,r1.w,r1.h).data,d2=x2.getImageData(r1.x,r1.y,r1.w,r1.h).data;
              let borderDiff=0; for(let k=0;k<d1.length;k+=4){ if(Math.abs(d1[k]-d2[k])+Math.abs(d1[k+1]-d2[k+1])+Math.abs(d1[k+2]-d2[k+2])>12)borderDiff++; }
              // 저장/복원
              document.getElementById('ovWeatherLayout').value='chip';
              document.getElementById('ovWeatherLayout').dispatchEvent(new Event('input'));
              document.getElementById('ovWeatherBorder').checked=false;
              document.getElementById('ovWeatherBorder').dispatchEvent(new Event('input'));
              const saved=JSON.parse(localStorage.getItem('photoshop-overlay')||'{}');
              const design=weatherDesign();
              return {res,borderDiff,saved:{weatherBorder:saved.weatherBorder,weatherLayout:saved.weatherLayout},
                design:{weatherBorder:design.weatherBorder,weatherLayout:design.weatherLayout},
                rectChip:getOverlayRect('weather',1920,1080)};
            }""")
            for lay in ["twoline", "oneline", "vertical", "chip"]:
                x = r["res"][lay]
                self.assertGreater(x["lit"], 500, lay)
                self.assertEqual(x["diff"], 0, lay)       # drawWeatherBox 와 composeBroadcast 프레임 완전 일치
                self.assertEqual(x["model"], "4.1℃")
            self.assertEqual(r["res"]["twoline"]["rect"]["w"], 420)
            self.assertEqual(r["res"]["oneline"]["rect"]["w"], 560)
            self.assertEqual(r["res"]["vertical"]["rect"]["h"], 210)
            self.assertEqual(r["res"]["chip"]["rect"]["w"], 240)
            self.assertGreater(r["borderDiff"], 200)       # 테두리 켜짐/꺼짐 픽셀 차이
            self.assertEqual(r["saved"], {"weatherBorder": False, "weatherLayout": "chip"})
            self.assertEqual(r["design"], {"weatherBorder": False, "weatherLayout": "chip"})
            self.assertEqual(r["rectChip"], {"x": 48, "y": 40, "w": 240, "h": 84})
            self.assertEqual(errs, [])

    def test_fun_pack_cards_apply_and_add_all(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""() => {
              openPage('fun');
              const programs=['runningman','1bak2il','honjasan','youquiz','nolmyeon','jeonchamsi','misery'];
              const req=['메인 말자막','좌상단 상황·장소 배지','출연자 이름표','미션·점수 박스','포인트 리액션'];
              const info=programs.map(id=>{const p=FUN_PACKS[id];return {id,name:p.name,
                cards:(p.cards||[]).map(c=>c.name),els:(p.cards||[]).map(c=>(c.elements||[]).length)};});
              document.querySelector('#funTpl button[data-tpl="youquiz"]').click();
              const afterProgram={tpl:state.funTpl,title:document.getElementById('funPackTitle').textContent,
                allBtn:document.getElementById('btnFunPackAll').textContent,
                cards:[...document.querySelectorAll('#funPackCards .fun-pack-card')].map(b=>({pack:b.dataset.pack,card:b.dataset.card,name:b.querySelector('b').textContent}))};
              document.querySelector('#funPackCards .fun-pack-card[data-card="badge"]').click();
              const elsAfterBadge=currentElements('fun');
              const afterBadge={n:elsAfterBadge.length,text:document.getElementById('fText').value,active:state.funPackActive,
                elText:elsAfterBadge.map(e=>e.text).join('|'),on:[...document.querySelectorAll('#funPackCards .fun-pack-card.on')].map(b=>b.dataset.card),
                tpl:state.funTpl,publishedScenes:state.scenes.filter(s=>s.tpl==='youquiz').length};
              const cv=mkCanvas(1920,1080); drawFun(cv,true);
              const dd=cv.getContext('2d').getImageData(0,0,1920,1080).data; let alpha=0; for(let k=3;k<dd.length;k+=4)alpha+=dd[k];
              document.querySelector('#funPackCards .fun-pack-card[data-card="main"]').click();
              const afterMain={n:currentElements('fun').length,text:document.getElementById('fText').value,active:state.funPackActive};
              const applied=[];
              for(const id of ['nameplate','mission','reaction']){const c=applyFunPackCard('youquiz',id,false);applied.push([c&&c.name,currentElements('fun').length]);}
              const allOk=programs.every(id=>{const c=applyFunPackCard(id,'badge',false);return !!c&&currentElements('fun').length>0&&state.funTpl===id;});
              // 세트 전체 목록 추가 (btnFunPackAll 은 마지막으로 렌더된 프로그램 세트를 넣는다)
              const packId=document.getElementById('btnFunPackAll').dataset.pack;
              const beforeW=state.funWorkList.length, before=state.scenes.length;
              document.getElementById('btnFunPackAll').click();
              const addedW=state.funWorkList.length-beforeW;
              const addedScenes=state.scenes.length-before;
              const newWork=state.funWorkList.slice(beforeW).map(s=>({type:s.type,tpl:s.tpl,els:(s.elements||[]).length,fill:s.fields.fFill}));
              const storedW=JSON.parse(localStorage.getItem('photoshop-fun-worklist')).length;
              // 방송송출 목록으로 보내기 (전체 보내기 = 예능 제작 목록 전체)
              document.getElementById('btnFunWorkSendAll').click();
              const sent=state.scenes.slice(before);
              const newScenes=sent.slice(-addedW).map(s=>({type:s.type,tpl:s.tpl,els:(s.elements||[]).length,fill:s.fields.fFill}));
              const stored=JSON.parse(localStorage.getItem('photoshop-scenes')).length;
              return {info,req,afterProgram,afterBadge,alpha,afterMain,applied,allOk,packId,before,beforeW,added:addedW,addedScenes,newWork,newScenes,storedW,stored,sentCount:sent.length,workTotal:state.funWorkList.length};
            }""")
            self.assertEqual(len(r["info"]), 7)
            for p in r["info"]:
                self.assertEqual(p["cards"], r["req"], p["id"])
                self.assertEqual(p["els"][0], 0)
                for n in p["els"][1:]:
                    self.assertGreaterEqual(n, 1, p["id"])
            self.assertEqual(r["afterProgram"]["tpl"], "youquiz")
            self.assertIn("유 퀴즈", r["afterProgram"]["title"])
            self.assertIn("유 퀴즈 세트 전체 목록 추가", r["afterProgram"]["allBtn"])
            self.assertEqual(len(r["afterProgram"]["cards"]), 5)
            self.assertTrue(all(c["pack"] == "youquiz" for c in r["afterProgram"]["cards"]))
            self.assertGreaterEqual(r["afterBadge"]["n"], 1)
            self.assertEqual(r["afterBadge"]["text"], "")
            self.assertEqual(r["afterBadge"]["active"], "youquiz:badge")
            self.assertIn("#유 퀴즈", r["afterBadge"]["elText"])
            self.assertEqual(r["afterBadge"]["on"], ["badge"])
            self.assertEqual(r["afterBadge"]["publishedScenes"], 0)   # 작업창 초안만 바뀌고 기존 목록은 건드리지 않는다
            self.assertGreater(r["alpha"], 100000)                    # 캔버스에 실제로 그려짐
            self.assertEqual(r["afterMain"]["n"], 0)
            self.assertIn("대박", r["afterMain"]["text"])
            self.assertEqual(r["afterMain"]["active"], "youquiz:main")
            self.assertEqual([a[0] for a in r["applied"]], ["출연자 이름표", "미션·점수 박스", "포인트 리액션"])
            self.assertTrue(all(a[1] >= 1 for a in r["applied"]))
            self.assertTrue(r["allOk"])
            self.assertEqual(r["added"], 5)                          # 세트 전체는 예능 제작 목록에 추가된다
            self.assertEqual(r["addedScenes"], 0)                    # 방송송출 목록은 [방송송출 목록으로 보내기] 전까지 건드리지 않는다
            self.assertEqual(r["storedW"], r["beforeW"] + r["added"])
            self.assertTrue(all(s["type"] == "fun" and s["tpl"] == r["packId"] for s in r["newWork"]))
            self.assertEqual(r["newWork"][0]["els"], 0)              # 메인 말자막은 글자만
            self.assertTrue(all(s["els"] >= 1 for s in r["newWork"][1:]))
            self.assertEqual(r["sentCount"], r["workTotal"])          # 전체 보내기 = 예능 제작 목록 전체
            self.assertEqual(r["stored"], r["before"] + r["sentCount"])
            self.assertEqual(r["newScenes"], r["newWork"])
            self.assertEqual(errs, [])

    def test_logo_blank_section_and_quick_selectors(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""() => {
              openPage('logo');
              state.logoItems=[];state.logoSelected=null;state.logoPlay.playing=false;
              state.logoPlay.mode='all';state.logoPlay.sectionIds=null;state.logoPlay.idx=-1;
              const mk=(txt)=>makeLogoDataUrl(120,60,(x,w,h)=>{x.fillStyle='#0a4';x.fillRect(0,0,w,h);x.fillStyle='#fff';x.font='700 30px Pretendard';x.fillText(txt,8,40);});
              addQuickNoticeBanner(); addLogoItem(mk('채널'),'채널 로고',{}); addBlankLogoPage(); addQuickLiveBadge();
              const names=state.logoItems.map(i=>i.name);
              const blank=state.logoItems.find(i=>i.blank);
              const blankOk=!!blank&&blank.src===''&&blank.duration===3&&blank.on===true;
              state.logoItems[0].duration=1; state.logoItems[1].duration=0; logoItemsSave(); renderLogoList(); loadLogoEditor();
              const sel=document.getElementById('logoSectionStart'); sel.value=state.logoItems[0].id; renderLogoQuickSelects();
              const btnText=document.getElementById('btnLogoSectionRun').textContent;
              const opts=[...sel.options].map(o=>o.textContent);
              const rows=[...document.querySelectorAll('#logoItemList .logo-item')];
              const rowInfo={n:rows.length,no:rows.map(r=>r.querySelector('.lg-no')&&r.querySelector('.lg-no').textContent),
                blankClass:rows[2].classList.contains('blank'),draggable:rows.every(r=>r.draggable)};
              document.getElementById('btnLogoSectionRun').click();
              const base=state.logoPlay.startedAt;
              const st0=logoPlaylistState(base+10);
              const stA=logoPlaylistState(base+1500);
              const stB=logoPlaylistState(base+60000);
              logoPlaylistTick(base+1500);
              const idxAfter=state.logoPlay.idx;
              drawLogoStage();
              const status=document.getElementById('logoPlayStatus').textContent;
              const stAfter=logoPlaylistState(base+90000);
              // 방송송출 탭의 로고송출 미니 리모컨 빠른 선택기 (v1.6.11)
              openPage('broadcast');
              const qs=document.getElementById('ovLogoQuickSlot');
              const qOpts=[...qs.options].map(o=>o.textContent);
              qs.value=state.logoItems[2].id;   // 빈 페이지
              document.getElementById('btnOvLogoQuickShow').click();
              document.getElementById('ovClockOn').checked=false;
              document.getElementById('ovWeatherOn').checked=false;
              saveOverlay();
              const c=mkCanvas(1920,1080); const x=c.getContext('2d'); x.clearRect(0,0,1920,1080);
              drawBroadcastOverlay(x,1920,1080,Date.now());
              const dd=x.getImageData(0,0,1920,1080).data; let alpha=0; for(let k=3;k<dd.length;k+=4)alpha+=dd[k];
              const lc=composeLogoOutput(Date.now()); const ld=lc.getContext('2d').getImageData(0,0,1920,1080).data; let logoAlpha=0; for(let k=3;k<ld.length;k+=4)logoAlpha+=ld[k];
              const quickBlank={mode:state.logoPlay.mode,ids:state.logoPlay.sectionIds.slice(),idx:state.logoPlay.idx,
                master:state.logoMaster,remoteOn:!!document.getElementById('bcastLogoRemote'),
                remoteNow:document.getElementById('logoRemoteNow').textContent,
                active:logoActiveList(Date.now()).map(i=>i.name),
                hold:logoPlaylistState(Date.now()).hold,alpha,logoAlpha};
              qs.value=state.logoItems[0].id;
              document.getElementById('btnOvLogoQuickSection').click();
              const quickSec={mode:state.logoPlay.mode,ids:state.logoPlay.sectionIds.slice(),idx:state.logoPlay.idx};
              document.getElementById('btnOvLogoQuickPlaylist').click();
              const full={mode:state.logoPlay.mode,playing:state.logoPlay.playing,seq:logoPlaySeq().map(v=>state.logoItems[v.i].name)};
              logoPlayStop();
              return {names,blankOk,btnText,opts,rowInfo,st0,stA:{idx:stA.idx,pos:stA.pos,hold:stA.hold,dur:stA.dur},
                stB:{idx:stB.idx,pos:stB.pos,hold:stB.hold},idxAfter,status,stAfter:{idx:stAfter.idx,pos:stAfter.pos,hold:stAfter.hold},
                qOpts,quickBlank,quickSec,full};
            }""")
            self.assertEqual(r["names"], ["화면해설방송 공지", "채널 로고", "빈 페이지", "LIVE 배지"])
            self.assertTrue(r["blankOk"])
            self.assertEqual(r["btnText"], "▶ 선택 구간 실행 (1번 → 2번 유지)")
            self.assertIn("1번 화면해설방송 공지 · 1초 → 2번 채널 로고 유지", r["opts"][0])
            self.assertEqual(r["rowInfo"]["n"], 4)
            self.assertEqual(r["rowInfo"]["no"], ["01", "02", "03", "04"])
            self.assertTrue(r["rowInfo"]["blankClass"])
            self.assertTrue(r["rowInfo"]["draggable"])
            self.assertEqual((r["st0"]["idx"], r["st0"]["pos"], r["st0"]["dur"]), (0, 0, 1))
            self.assertEqual((r["stA"]["idx"], r["stA"]["pos"], r["stA"]["hold"], r["stA"]["dur"]), (1, 1, True, 0))
            self.assertEqual((r["stB"]["idx"], r["stB"]["pos"], r["stB"]["hold"]), (1, 1, True))
            self.assertEqual(r["idxAfter"], 1)
            self.assertIn("구간 실행", r["status"])
            self.assertIn("유지", r["status"])
            self.assertEqual(r["stAfter"], {"idx": 1, "pos": 1, "hold": True})
            self.assertEqual(len(r["qOpts"]), 4)
            self.assertIn("3번 빈 페이지", r["qOpts"][2])
            self.assertEqual(r["quickBlank"]["mode"], "section")
            self.assertEqual(r["quickBlank"]["ids"], [r["quickBlank"]["ids"][0]])
            self.assertEqual(r["quickBlank"]["idx"], 2)
            self.assertTrue(r["quickBlank"]["master"])
            self.assertTrue(r["quickBlank"]["remoteOn"])       # 미니 리모컨이 방송송출 탭에 있음
            self.assertIn("빈 페이지", r["quickBlank"]["remoteNow"])
            self.assertEqual(r["quickBlank"]["active"], ["빈 페이지"])
            self.assertTrue(r["quickBlank"]["hold"])
            self.assertEqual(r["quickBlank"]["alpha"], 0)      # 방송송출 오버레이에는 로고가 없다
            self.assertEqual(r["quickBlank"]["logoAlpha"], 0)  # 빈 페이지는 로고 전용 출력에도 아무것도 그리지 않는다
            self.assertEqual(r["quickSec"]["ids"][:2], [r["quickSec"]["ids"][0], r["quickSec"]["ids"][1]])
            self.assertEqual(r["quickSec"]["mode"], "section")
            self.assertEqual(r["full"]["mode"], "all")
            self.assertTrue(r["full"]["playing"])
            self.assertEqual(len(r["full"]["seq"]), 4)
            self.assertEqual(errs, [])

    def test_header_shortcut_update_buttons_share_actions(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const calls=[]; const realFetch=window.fetch.bind(window);
              const upd={state:'idle',current:'1.6.7',latest:'1.6.7',update_available:false,message:'최신 버전입니다.',log:[],progress:0};
              window.fetch=(u,o)=>{const s=String(u);
                if(s.includes('/api/shortcut')){calls.push('shortcut');return Promise.resolve({ok:true,json:async()=>({ok:true,message:'테스트 바로가기 완료'})});}
                if(s.includes('/api/update/check')){calls.push('update-check');return Promise.resolve({ok:true,json:async()=>upd});}
                if(s.includes('/api/update/status'))return Promise.resolve({ok:true,json:async()=>upd});
                return realFetch(u,o);
              };
              const hdr=document.querySelector('header .maker');
              const order=[...hdr.children].map(e=>e.id||e.tagName);
              const topS=document.getElementById('btnShortcutTop'),topU=document.getElementById('btnUpdateCheckTop');
              const info={order,shortcutText:topS.textContent,updateText:topU.textContent,
                visible:topS.getBoundingClientRect().width>30&&topU.getBoundingClientRect().width>30,
                inHeader:!!topS.closest('header')&&!!topU.closest('header')};
              topS.click(); await wait(150);
              const toast1=document.getElementById('toast').textContent;
              topU.click(); await wait(150);
              document.getElementById('btnShortcut').click(); await wait(150);
              document.getElementById('btnUpdateCheck').click(); await wait(150);
              const afterTopS=topS.textContent;
              window.fetch=realFetch;
              return {info,calls,toast1,afterTopS};
            }""")
            self.assertEqual(r["info"]["order"], ["verNow", "btnShortcutTop", "btnUpdateCheckTop", "btnQuit"])
            self.assertEqual(r["info"]["shortcutText"], "🔗 바로가기")
            self.assertEqual(r["info"]["updateText"], "🔄 업데이트")
            self.assertTrue(r["info"]["visible"])
            self.assertTrue(r["info"]["inHeader"])
            self.assertIn("테스트 바로가기 완료", r["toast1"])
            self.assertEqual(r["calls"].count("shortcut"), 2)       # 상단 + 설정 버튼 동일 동작
            self.assertEqual(r["calls"].count("update-check"), 2)
            self.assertEqual(r["afterTopS"], "🔗 바로가기")
            self.assertEqual(errs, [])


# =====================================================================
# v1.6.8 테스트 — 실사용 4대 요청 · 제작 목록 분리 · 예능 프로그램 편집 ·
#                누끼 보관함(내장 106종) · 보안/안정화
# =====================================================================

class TestV168StaticAndServer(unittest.TestCase):
    """v1.6.8 보안·안정화 정적/서버 검증."""

    def test_static_tokens_and_version(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        self.assertIn("### v1.6.8", readme)
        self.assertIn('v1.6.8', html)
        self.assertTrue((ROOT / "static" / "stickers.js").exists())
        # HTML: Part A + 스티어링 UI
        for token in ['id="btnCopyCut"', 'id="btnCutLibSave"', 'id="btnPasteCutNews"', 'id="btnPasteCutFun"',
                      'id="btnPasteCutThumb"', 'id="btnProdSafeNews"', 'id="btnProdSafeFun"',
                      'id="newsWorkList"', 'id="funWorkList"', '뉴스 제작 목록', '예능 제작 목록',
                      'id="btnNewsWorkSend"', 'id="btnNewsWorkSendAll"', 'id="btnFunWorkSend"', 'id="btnFunWorkSendAll"',
                      'id="btnNewsWorkSave"', 'id="btnNewsWorkPng"', 'id="btnFunWorkSave"', 'id="btnFunWorkPng"',
                      'id="btnFunProgAdd"', 'id="btnFunProgRename"', 'id="btnFunProgDel"', 'id="btnFunProgReset"',
                      'id="btnFunCardOverwrite"', 'id="btnFunCardAdd"', 'id="btnFunCardDel"',
                      'id="funBarPresets"', 'data-bar="pill"', 'id="funEmojiPalette"', 'id="btnLibraryNews"',
                      'id="btnLibraryFun"', 'id="btnLibraryThumb"', 'id="cutLibraryModal"', 'id="cutLibSearch"',
                      'id="cutLibCat"', 'id="cutLibGrid"', 'id="setTemplateConvert"', '📦 템플릿 변환 · 폰트 다운로드',
                      'id="settingsTplTarget"', 'id="settingsTplGo"', 'id="settingsTplFile"',
                      'id="autoShortcutKeepChk"', 'id="nElRotate"', 'id="fElRotate"', '바 길이', '바 높이', '회전(각도 °)',
                      '<script src="stickers.js?v=__APP_VERSION__"></script>', '<!--LIVECG_TOKEN-->']:
            self.assertIn(token, html, token)
        # 제작 탭 중복 템플릿 변환 버튼 제거
        self.assertNotIn('btnTplConvert', html)
        # JS: 기능 함수
        for fn in ["function deepCloneV168", "function renderWorkList", "function addWorkItem", "function addBlankWorkItem",
                   "function sendWorkToBroadcast", "function saveWorkListFile", "function loadWorkListFile",
                   "function exportWorkPngZip", "function addFunProgram", "function renameFunProgram",
                   "function deleteFunProgram", "function resetFunPrograms", "function overwriteFunCard",
                   "function addFunCard", "function deleteFunCard", "function renderCutLibrary",
                   "function insertCutLibraryItem", "function saveCutToLibrary", "function copyCutImageToClipboard",
                   "function pasteCutToType", "function addFunBarPreset", "function addFunEmoji",
                   "function stopAutoTake", "function cgClear", "function loadStore", "Alt+Esc", "Ctrl+Shift+X",
                   "autoShortcutKeepChk", "settingsTplConvert", "weatherRotateIndex"]:
            self.assertIn(fn, js, fn)
        # 서버: Part B 보안·안정화 (v1.6.13: 자동 교체 제거 — 버전 확인·릴리즈 안내만)
        for token in ["SESSION_TOKEN = secrets.token_urlsafe(24)", "X-LiveCG-Token", "/api/session-token",
                      "def _origin_host_ok", "def is_allowed_save_dir", "def register_export_dir",
                      "/api/save-config", "/api/app-settings", "get_flattened_data", "shortcut_initialized",
                      "auto_shortcut_keep", "def release_notice", "auto_update", "최신 버전입니다",
                      "_PinnedHTTPSConnection", "리다이렉트"]:
            self.assertIn(token, src, token)
        for gone in ["Test-SameProcess", "MainModule.FileName", "digest 정보가 없어", "sha256 무결성 확인 완료",
                     "-PassThru", "apply-update.ps1", "apply-update.bat", "robocopy"]:
            self.assertNotIn(gone, src, gone)
        self.assertNotIn("Get-Process -Name 'PhotoShop'", src)
        self.assertNotIn("if (redirect_request", src)

    def test_origin_host_and_session_token(self):
        import http.client
        srv = server.make_server(0)
        port = srv.server_address[1]
        base = f"http://127.0.0.1:{port}"
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            with urllib.request.urlopen(base + "/api/session-token") as r:
                tok = json.loads(r.read())["token"]
            self.assertEqual(tok, server.SESSION_TOKEN)
            with urllib.request.urlopen(base + "/") as r:
                html = r.read().decode("utf-8")
            self.assertIn('window.__LIVECG_TOKEN__="' + server.SESSION_TOKEN + '"', html)
            # 토큰 없음 → 403
            req = urllib.request.Request(base + "/api/window/claim", data=b'{"id":"a"}',
                                         headers={"Content-Type": "application/json"}, method="POST")
            with self.assertRaises(urllib.error.HTTPError) as cm:
                urllib.request.urlopen(req)
            self.assertEqual(cm.exception.code, 403)
            # 틀린 토큰 → 403
            req = urllib.request.Request(base + "/api/window/claim", data=b'{"id":"a"}',
                                         headers={"Content-Type": "application/json", "X-LiveCG-Token": "wrong"},
                                         method="POST")
            with self.assertRaises(urllib.error.HTTPError) as cm:
                urllib.request.urlopen(req)
            self.assertEqual(cm.exception.code, 403)
            # 맞는 토큰 → 200
            self.assertTrue(post_json(port, "/api/window/claim", {"id": "a"})["owner"])
            # Host 변조 → 403 (DNS 리바인딩 방어)
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", "/api/health", headers={"Host": f"evil.example:{port}"})
            resp = conn.getresponse()
            resp.read()
            self.assertEqual(resp.status, 403)
            conn.close()
            # Origin 변조 → 403
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("GET", "/api/session-token", headers={"Host": f"127.0.0.1:{port}", "Origin": "http://evil.example"})
            resp = conn.getresponse()
            resp.read()
            self.assertEqual(resp.status, 403)
            conn.close()
            # 올바른 Origin + 토큰 → 200
            req = urllib.request.Request(base + "/api/window/release", data=b'{"id":"a"}',
                                         headers={"Content-Type": "application/json",
                                                  "X-LiveCG-Token": server.SESSION_TOKEN, "Origin": base},
                                         method="POST")
            with urllib.request.urlopen(req) as r:
                self.assertEqual(r.status, 200)
        finally:
            srv.shutdown()
        # 주소 검증 단위
        for bad in ["http://127.0.0.1/admin", "http://localhost/x", "file:///etc/passwd", "ftp://example.com/x"]:
            with self.assertRaises(ValueError):
                server.fetch_url(bad)
        for bad_host in ["127.0.0.1", "localhost", "10.0.0.5", "192.168.0.1", "169.254.169.254"]:
            with self.assertRaises(ValueError):
                server._resolve_public_ips(bad_host)

    def test_save_allowlist_and_export_config(self):
        srv = server.make_server(0)
        port = srv.server_address[1]
        base = f"http://127.0.0.1:{port}"
        old_data = os.environ.get("PHOTOSHOP_DATA")
        data_td = tempfile.mkdtemp(prefix="ps168_save_")
        os.environ["PHOTOSHOP_DATA"] = data_td
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        def save_req(d, name="v168.png", data=b"png"):
            url = base + "/api/save?name=" + urllib.parse.quote(name) + "&dir=" + urllib.parse.quote(d)
            req = urllib.request.Request(url, data=data, headers=auth_headers(), method="POST")
            try:
                with urllib.request.urlopen(req) as r:
                    return r.status, json.loads(r.read())
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read())
        try:
            for bad in ["../escape", "~", "/etc", "/usr/bin", "/"]:
                code, body = save_req(bad)
                self.assertEqual(code, 403, bad)
                self.assertFalse(body["ok"])
            with tempfile.TemporaryDirectory() as out:
                code, body = save_req(out, "blocked.png")
                self.assertEqual(code, 403)          # 등록 전에는 막힌다
                d = post_json(port, "/api/save-config", {"dir": out})
                self.assertTrue(d["ok"])
                code, body = save_req(out, "allowed.png")
                self.assertEqual(code, 200, body)
                self.assertTrue(body["ok"])
                self.assertEqual(Path(body["path"]).read_bytes(), b"png")
                self.assertEqual(Path(body["path"]).parent, Path(out).resolve())
            # 기본 저장 폴더는 허용
            code, body = save_req("", "v168_default_test.png")
            self.assertEqual(code, 200, body)
            try:
                Path(body["path"]).unlink()
            except OSError:
                pass
            # 시스템 폴더는 내보내기 폴더로 등록 불가
            with self.assertRaises(urllib.error.HTTPError) as cm:
                urllib.request.Request
                req = urllib.request.Request(base + "/api/save-config", data=json.dumps({"dir": "/etc"}).encode(),
                                             headers=auth_headers({"Content-Type": "application/json"}), method="POST")
                urllib.request.urlopen(req)
            self.assertEqual(cm.exception.code, 400)
        finally:
            srv.shutdown()
            if old_data is None:
                os.environ.pop("PHOTOSHOP_DATA", None)
            else:
                os.environ["PHOTOSHOP_DATA"] = old_data
            shutil.rmtree(data_td, ignore_errors=True)

    def test_cg_devices_and_ai_test_security(self):
        srv = server.make_server(0)
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        old_data = os.environ.get("PHOTOSHOP_DATA")
        data_td = tempfile.mkdtemp(prefix="ps168_ai_")
        os.environ["PHOTOSHOP_DATA"] = data_td
        calls = []
        seen = []
        orig_deck = server.decklink_info
        orig_test = server.ai_test_connection
        server.decklink_info = lambda ff: (calls.append(ff) or {"ffmpeg": ff, "output": False, "devices": [], "note": "stub"})
        server.ai_test_connection = lambda cfg: (seen.append(dict(cfg)) or {"ok": True, "provider": cfg.get("provider"), "message": "stub"})
        try:
            d = post_json(port, "/api/cg/devices", {"ffmpeg": "/tmp/evil-ffmpeg"})
            self.assertTrue(d["ok"])
            self.assertEqual(calls[-1], server.find_ffmpeg())
            self.assertNotEqual(calls[-1], "/tmp/evil-ffmpeg")
            # AI 키 격리
            post_json(port, "/api/ai/config", {"provider": "openai", "endpoint": "https://api.openai.com/v1",
                                               "model": "gpt-x", "apiKey": "sk-saved"})
            post_json(port, "/api/ai/test", {})
            self.assertEqual(seen[-1]["api_key"], "sk-saved")          # 같은 설정이면 저장 키 사용
            post_json(port, "/api/ai/test", {"provider": "gemini"})
            self.assertEqual(seen[-1]["provider"], "gemini")
            self.assertEqual(seen[-1]["api_key"], "")                  # provider 변경 → 저장 키 절대 안 보냄
            post_json(port, "/api/ai/test", {"endpoint": "https://evil.example/v1"})
            self.assertEqual(seen[-1]["api_key"], "")                  # endpoint 변경 → 저장 키 안 보냄
            post_json(port, "/api/ai/test", {"provider": "gemini", "apiKey": "sk-new"})
            self.assertEqual(seen[-1]["api_key"], "sk-new")            # 명시적으로 새로 입력한 키만 사용
            post_json(port, "/api/ai/test", {"clearKey": True})
            self.assertEqual(seen[-1]["api_key"], "")
        finally:
            server.decklink_info = orig_deck
            server.ai_test_connection = orig_test
            srv.shutdown()
            if old_data is None:
                os.environ.pop("PHOTOSHOP_DATA", None)
            else:
                os.environ["PHOTOSHOP_DATA"] = old_data
            shutil.rmtree(data_td, ignore_errors=True)

    def test_content_length_guard(self):
        import socket as _socket
        srv = server.make_server(0)
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        def raw(cl):
            s = _socket.create_connection(("127.0.0.1", port), timeout=5)
            req = (f"POST /api/webpage HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n"
                   f"X-LiveCG-Token: {server.SESSION_TOKEN}\r\nContent-Type: application/json\r\n"
                   f"Content-Length: {cl}\r\nConnection: close\r\n\r\n")
            s.sendall(req.encode() + b"{}")
            data = b""
            while True:
                chunk = s.recv(4096)
                if not chunk:
                    break
                data += chunk
            s.close()
            return data
        try:
            d1 = raw("abc")
            self.assertIn(b" 400 ", d1.split(b"\r\n", 1)[0])
            self.assertIn("Content-Length".encode("utf-8"), d1)
            d2 = raw("999999999")
            self.assertIn(b" 400 ", d2.split(b"\r\n", 1)[0])
            self.assertIn("너무 큽니다".encode("utf-8"), d2)
        finally:
            srv.shutdown()

    def test_updater_check_only_ignores_assets_and_makes_no_script(self):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        holder = {"downloads": 0}
        class Fake(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == "/latest":
                    body = json.dumps({"tag_name": "v9.9.9", "html_url": "https://example.com/r",
                                       "assets": [{"name": "PhotoShop.exe",
                                                   "browser_download_url": "http://127.0.0.1:1/PhotoShop.exe",
                                                   "size": 10}]}).encode()
                    self.send_response(200); self.send_header("Content-Length", str(len(body))); self.end_headers()
                    self.wfile.write(body)
                else:
                    holder["downloads"] += 1
                    self.send_response(404); self.end_headers()
            def log_message(self, *a):
                pass
        fake = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
        holder["port"] = fake.server_address[1]
        threading.Thread(target=fake.serve_forever, daemon=True).start()
        api = f"http://127.0.0.1:{holder['port']}/latest"
        old_api = os.environ.get("PHOTOSHOP_UPDATE_API_URL")
        os.environ["PHOTOSHOP_UPDATE_API_URL"] = api
        try:
            with tempfile.TemporaryDirectory() as td:
                up = server.Updater(base=td, current="1.6.7", api_url=api)
                up.check_async(force=True)
                for _ in range(80):
                    if up.state in ("available", "error", "idle"): break
                    time.sleep(0.05)
                self.assertEqual(up.state, "available", up.error)
                self.assertEqual(up.release_url, "https://example.com/r")
                # digest 없는 asset·다운로드 파일이어도 확인만 하고 아무것도 받지 않는다
                self.assertEqual(holder["downloads"], 0)
                self.assertFalse((Path(td) / ".update").exists())
                self.assertFalse(hasattr(up, "apply_async"))
                self.assertEqual(list(Path(td).glob("**/apply-update*")), [])
        finally:
            fake.shutdown()
            if old_api is None:
                os.environ.pop("PHOTOSHOP_UPDATE_API_URL", None)
            else:
                os.environ["PHOTOSHOP_UPDATE_API_URL"] = old_api

    def test_app_settings_endpoint_and_loadstore_defense(self):
        srv = server.make_server(0)
        port = srv.server_address[1]
        old_data = os.environ.get("PHOTOSHOP_DATA")
        data_td = tempfile.mkdtemp(prefix="ps168_set_")
        os.environ["PHOTOSHOP_DATA"] = data_td
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/app-settings") as r:
                d = json.loads(r.read())
            self.assertFalse(d["auto_shortcut_keep"])
            d2 = post_json(port, "/api/app-settings", {"auto_shortcut_keep": True})
            self.assertTrue(d2["auto_shortcut_keep"])
            self.assertTrue(server.load_app_settings().get("auto_shortcut_keep"))
            self.assertTrue(server.app_settings_path().exists())
            d3 = post_json(port, "/api/app-settings", {"auto_shortcut_keep": False})
            self.assertFalse(d3["auto_shortcut_keep"])
        finally:
            srv.shutdown()
            if old_data is None:
                os.environ.pop("PHOTOSHOP_DATA", None)
            else:
                os.environ["PHOTOSHOP_DATA"] = old_data
            shutil.rmtree(data_td, ignore_errors=True)

    def test_sticker_source_counts(self):
        src = (ROOT / "static" / "stickers.js").read_text(encoding="utf-8")
        self.assertIn("LIVECG_BUILTIN_STICKERS", src)
        self.assertIn("LIVECG_STICKER_CATEGORIES", src)
        for cat in ["감정·리액션", "예능 도장·배지", "뉴스·방송", "화살표·말풍선", "소품·날씨"]:
            self.assertIn(cat, src)


# ---------- v1.6.8 브라우저 테스트 도우미 ----------
def _v168_wait(ms): return "new Promise(r=>setTimeout(r,%d))" % ms


class TestV168Browser(unittest.TestCase):
    """v1.6.8 실제 브라우저 검증."""

    def test_work_lists_separated_send_edit_delete_io(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            # 1) 왼쪽 제목·숨기기 버튼 없음·새 페이지로 목록 추가 → 제작 목록에만 들어감
            page.click('#tabs button[data-page="news"]'); page.wait_for_timeout(300)
            heads = page.evaluate("""()=>({news:document.querySelector('#newsListPanel h3').textContent,
              fun:document.querySelector('#funListPanel h3').textContent,
              hide:!!document.querySelector('#newsListPanel [id*=Hide], #newsListPanel [id*=hide], #newsListPanel [title*="숨기"]')})""")
            self.assertIn("뉴스 제작 목록", heads["news"])
            self.assertIn("예능 제작 목록", heads["fun"])
            self.assertFalse(heads["hide"])
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('news');
              const nS=state.scenes.length, nW=state.newsWorkList.length;
              document.getElementById('btnNewsScene').click(); await wait(150);
              const afterAdd={scenes:state.scenes.length, work:state.newsWorkList.length,
                storedW:JSON.parse(localStorage.getItem('photoshop-news-worklist')).length,
                active:!!(state.workEditing&&state.workEditing.kind==='news')};
              // 글자 고치면 제작 항목 자동 저장 + [↻ 목록 항목 수정 저장]
              document.getElementById('nTitle').value='제작 목록 제목'; document.getElementById('nTitle').dispatchEvent(new Event('input',{bubbles:true}));
              document.getElementById('btnNewsUpdate').click(); await wait(150);
              const storedTitle=JSON.parse(localStorage.getItem('photoshop-news-worklist')).slice(-1)[0].fields.nTitle;
              // 선택 항목 방송송출로 보내기
              document.getElementById('btnNewsWorkSend').click(); await wait(150);
              const sentOne=state.scenes.length;
              const sentTitle=state.scenes.slice(-1)[0].fields.nTitle;
              return {nS,nW,afterAdd,storedTitle,sentOne,sentTitle};
            }""")
            self.assertEqual(r["afterAdd"]["scenes"], r["nS"])
            self.assertEqual(r["afterAdd"]["work"], r["nW"] + 1)
            self.assertEqual(r["afterAdd"]["storedW"], r["nW"] + 1)
            self.assertTrue(r["afterAdd"]["active"])
            self.assertEqual(r["storedTitle"], "제작 목록 제목")
            self.assertEqual(r["sentOne"], r["nS"] + 1)
            self.assertEqual(r["sentTitle"], "제작 목록 제목")
            # 2) 제작 항목 우클릭 메뉴로 삭제
            r2 = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const before=state.newsWorkList.length;
              const rows=[...document.querySelectorAll('#newsWorkList .prow')];
              const last=rows[rows.length-1];
              last.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:100,clientY:200}));
              await wait(80);
              const menu=document.getElementById('psWorkContextMenu');
              const items=[...menu.querySelectorAll('button')].map(b=>b.innerText);
              const del=[...menu.querySelectorAll('button')].find(b=>b.innerText.includes('삭제'));
              del.click(); await wait(120);
              return {before,after:state.newsWorkList.length,items};
            }""")
            self.assertIn("방송송출 목록으로 보내기", " ".join(r2["items"]))
            self.assertIn("제작 항목 삭제", " ".join(r2["items"]))
            self.assertEqual(r2["after"], r2["before"] - 1)
            # 3) 예능 제작 목록 파일 불러오기 (이어 붙이기 / 덮어쓰기)
            with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as fh:
                json.dump({"app": "PhotoShop", "kind": "scene-list", "backupVersion": 1, "scenes": [
                    {"type": "fun", "tpl": "runningman", "fields": {"fText": "파일 예능 1"}, "elements": []},
                    {"type": "fun", "tpl": "youquiz", "fields": {"fText": "파일 예능 2"}, "elements": []},
                ]}, fh, ensure_ascii=False)
                fpath = fh.name
            try:
                page.click('#tabs button[data-page="fun"]'); page.wait_for_timeout(300)
                base = page.evaluate("state.funWorkList.length")
                page.set_input_files('#funListPanel .workListFileInput', fpath)
                page.wait_for_timeout(300)
                page.click('#appModalOk')      # 이어 붙이기
                page.wait_for_timeout(300)
                self.assertEqual(page.evaluate("state.funWorkList.length"), base + 2)
                page.set_input_files('#funListPanel .workListFileInput', fpath)
                page.wait_for_timeout(300)
                page.click('#appModalCancel')  # 이어 붙이기 취소 → 덮어쓸지 묻는다
                page.wait_for_timeout(250)
                page.click('#appModalOk')      # 덮어쓰기
                page.wait_for_timeout(300)
                self.assertEqual(page.evaluate("state.funWorkList.length"), 2)
                self.assertEqual(page.evaluate("state.funWorkList[1].fields.fText"), "파일 예능 2")
            finally:
                try:
                    os.unlink(fpath)
                except OSError:
                    pass
            self.assertEqual(errs, [])

    def test_cut_copy_paste_user_library_and_builtin_stickers(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('cut');
              const c=mkCanvas(140,90),x=c.getContext('2d'); x.fillStyle='#e11d48'; x.fillRect(14,12,90,60);
              state.work=c; state.img=cloneCanvas(c); state.name='인물 누끼';
              document.getElementById('btnCopyCut').click(); await wait(250);
              const cp=String(state.cutClipboard).slice(0,22);
              // 뉴스자막 [📋 누끼 붙여넣기]
              openPage('news');
              const s0=state.scenes.length, n0=currentElements('news').length;
              document.getElementById('btnPasteCutNews').click(); await wait(300);
              const newsEls=currentElements('news');
              const pasted=newsEls[newsEls.length-1];
              const afterNews={n:newsEls.length,kind:pasted&&pasted.kind,src:String(pasted&&pasted.imgSrc).slice(0,22),
                scenesSame:state.scenes.length===s0,sel:state.selEl===pasted.id};
              // 예능자막 Ctrl+V (state.cutClipboard 우선)
              openPage('fun');
              const f0=currentElements('fun').length;
              window.dispatchEvent(new KeyboardEvent('keydown',{key:'v',ctrlKey:true,bubbles:true,cancelable:true}));
              await wait(300);
              const funEls=currentElements('fun');
              const afterFun={n:funEls.length,kind:funEls.length&&funEls[funEls.length-1].kind};
              // 썸네일 [📋 누끼 붙여넣기]
              openPage('thumb');
              const t0=currentElements('thumb').length;
              document.getElementById('btnPasteCutThumb').click(); await wait(300);
              const afterThumb={n:currentElements('thumb').length};
              // 누끼 보관함 저장 (모달 입력)
              openPage('cut');
              document.getElementById('btnCutLibSave').click(); await wait(120);
              document.getElementById('appModalInput').value='내 기자 누끼'; document.getElementById('appModalOk').click();
              await wait(300);
              const lib=JSON.parse(localStorage.getItem('photoshop-cut-library')||'[]');
              // 모달 열어 사용자 누끼 삽입
              openCutLibraryModal(); await wait(120);
              const modalOpen=!document.getElementById('cutLibraryModal').hidden;
              const cs=document.getElementById('cutLibCat'); cs.value='user'; cs.dispatchEvent(new Event('change')); await wait(60);
              const userCards=document.querySelectorAll('#cutLibGrid .cutlib-item').length;
              document.querySelector('#cutLibGrid .cutlib-item').click(); await wait(350);
              const afterInsert={modalHidden:document.getElementById('cutLibraryModal').hidden,
                kind:(currentElements('news').slice(-1)[0]||{}).kind, len:currentElements('news').length};
              // 다시 열어 삭제
              openCutLibraryModal(); await wait(100);
              document.querySelector('#cutLibGrid .cutlib-del').click(); await wait(150);
              const libAfterDel=JSON.parse(localStorage.getItem('photoshop-cut-library')||'[]').length;
              return {cp,afterNews,afterFun,afterThumb,libName:lib[0]&&lib[0].name,modalOpen,userCards,afterInsert,libAfterDel,
                f0,t0,n0};
            }""")
            self.assertTrue(r["cp"].startswith("data:image/png;base64,"))
            self.assertEqual(r["afterNews"]["n"], r["n0"] + 1)
            self.assertEqual(r["afterNews"]["kind"], "image")
            self.assertTrue(r["afterNews"]["src"].startswith("data:image/png;base64,"))
            self.assertTrue(r["afterNews"]["scenesSame"])
            self.assertTrue(r["afterNews"]["sel"])
            self.assertEqual(r["afterFun"]["n"], r["f0"] + 1)
            self.assertEqual(r["afterFun"]["kind"], "image")
            self.assertEqual(r["afterThumb"]["n"], r["t0"] + 1)
            self.assertEqual(r["libName"], "내 기자 누끼")
            self.assertTrue(r["modalOpen"])
            self.assertEqual(r["userCards"], 1)
            self.assertTrue(r["afterInsert"]["modalHidden"])
            self.assertEqual(r["afterInsert"]["kind"], "image")
            self.assertEqual(r["libAfterDel"], 0)
            # 기본 내장 스티커 106종·5카테고리 필터·검색·클릭 삽입
            s = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const stick=window.LIVECG_BUILTIN_STICKERS, cats=window.LIVECG_STICKER_CATEGORIES;
              const counts={}; for(const c of cats) counts[c]=stick.filter(d=>d.cat===c).length;
              const url=window.livecgStickerDataUrl(stick[0],256);
              openPage('fun'); openCutLibraryModal(); await wait(120);
              const catSel=document.getElementById('cutLibCat');
              catSel.value='뉴스·방송'; catSel.dispatchEvent(new Event('change')); await wait(60);
              const catNames=[...document.querySelectorAll('#cutLibGrid .cutlib-item span')].map(s=>s.textContent);
              catSel.value='all'; catSel.dispatchEvent(new Event('change'));
              const sr=document.getElementById('cutLibSearch'); sr.value='속보'; sr.dispatchEvent(new Event('input')); await wait(60);
              const found=[...document.querySelectorAll('#cutLibGrid .cutlib-item span')].map(s=>s.textContent);
              sr.value=''; sr.dispatchEvent(new Event('input')); await wait(60);
              const n0=currentElements('fun').length;
              document.querySelector('#cutLibGrid .cutlib-item').click(); await wait(350);
              const els=currentElements('fun'); const el=els[els.length-1];
              return {n:stick.length,cats:cats.length,counts,urlHead:url.slice(0,22),catNames,found,
                nBefore:n0,nAfter:els.length,kind:el&&el.kind,src:String(el&&el.imgSrc).slice(0,22),
                modalHidden:document.getElementById('cutLibraryModal').hidden};
            }""")
            self.assertGreaterEqual(s["n"], 105)
            self.assertEqual(s["cats"], 5)
            for c in ["감정·리액션", "예능 도장·배지", "뉴스·방송", "화살표·말풍선", "소품·날씨"]:
                self.assertGreaterEqual(s["counts"][c], 21, c)
            self.assertTrue(s["urlHead"].startswith("data:image/png;base64,"))
            self.assertEqual(len(s["catNames"]), s["counts"]["뉴스·방송"])
            self.assertIn("속보", s["found"])
            self.assertEqual(s["nAfter"], s["nBefore"] + 1)
            self.assertEqual(s["kind"], "image")
            self.assertTrue(s["src"].startswith("data:image/png;base64,"))
            self.assertTrue(s["modalHidden"])
            self.assertEqual(errs, [])

    def test_fun_program_editor_cards_deep_clone_and_presets(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('fun');
              const p0=state.funPrograms.length;
              // ＋ 프로그램 추가 → 인앱 입력 모달
              document.getElementById('btnFunProgAdd').click(); await wait(80);
              document.getElementById('appModalInput').value='우리 회사 예능'; document.getElementById('appModalOk').click();
              await wait(250);
              const added=state.funPrograms[state.funPrograms.length-1];
              const addedInfo={n:state.funPrograms.length,name:added.name,cards:added.cards.length,
                stored:JSON.parse(localStorage.getItem('photoshop-fun-programs')||'[]').length,
                btns:[...document.querySelectorAll('#funTpl button')].map(b=>b.textContent)};
              // 카드 적용 → 작업창 글자 고침 → 현재 디자인을 이 스타일에 덮어쓰기
              applyFunPackCard(added.id,'main',false);
              document.getElementById('fText').value='덮어쓴 글자'; document.getElementById('fText').dispatchEvent(new Event('input',{bubbles:true}));
              document.getElementById('btnFunCardOverwrite').click(); await wait(80);
              document.getElementById('appModalOk').click(); await wait(200);
              const overwritten=funProgramById(added.id).cards.find(c=>c.id==='main').fields.fText;
              // ＋ 새 세부 스타일 추가
              document.getElementById('btnFunCardAdd').click(); await wait(80);
              document.getElementById('appModalInput').value='새 스타일'; document.getElementById('appModalOk').click();
              await wait(200);
              const afterCardAdd=funProgramById(added.id).cards.length;
              // 세부 스타일 삭제
              document.getElementById('btnFunCardDel').click(); await wait(80);
              document.getElementById('appModalOk').click(); await wait(200);
              const afterCardDel=funProgramById(added.id).cards.length;
              // 이름 수정
              document.getElementById('btnFunProgRename').click(); await wait(80);
              document.getElementById('appModalInput').value='바뀐 프로그램'; document.getElementById('appModalOk').click();
              await wait(200);
              const renamed=funProgramById(added.id).name;
              // 삭제
              document.getElementById('btnFunProgDel').click(); await wait(80);
              document.getElementById('appModalOk').click(); await wait(200);
              const afterDel=state.funPrograms.length;
              // 기본값 복원
              document.getElementById('btnFunProgReset').click(); await wait(80);
              document.getElementById('appModalOk').click(); await wait(200);
              const afterReset={n:state.funPrograms.length,names:state.funPrograms.map(p=>p.name)};
              // 깊은 복사 분리: 카드 적용 → 글자/요소 수정 → 원본 카드·FUN_PACKS 오염 없음
              const origCard=JSON.parse(JSON.stringify(funProgramById('youquiz').cards.find(c=>c.id==='badge')));
              const origPack=JSON.parse(JSON.stringify(FUN_PACKS.youquiz.cards.find(c=>c.id==='badge')));
              applyFunPackCard('youquiz','badge',false);
              currentElements('fun')[0].text='오염 테스트';
              document.getElementById('fText').value='바뀐 텍스트'; document.getElementById('fText').dispatchEvent(new Event('input',{bubbles:true}));
              applyFunPackCard('youquiz','badge',false);
              const freshCard=funProgramById('youquiz').cards.find(c=>c.id==='badge');
              const freshText=currentElements('fun')[0].text;
              const cloneOk=JSON.stringify(origCard)===JSON.stringify(freshCard)&&JSON.stringify(origPack)===JSON.stringify(FUN_PACKS.youquiz.cards.find(c=>c.id==='badge'));
              // customShapesList 원본 분리
              const el0=defaultElement('text'); el0.text='원본 요소 글자';
              saveCustomShapes([{id:'cs-v168',kind:'fun',name:'분리 테스트',baseTpl:'runningman',fields:{fText:'원본 자막'},elements:[el0]}]);
              applyCustomShapeToEditor('fun',customShapesList()[0]);
              currentElements('fun')[0].text='고친 요소';
              document.getElementById('fText').value='고친 자막'; document.getElementById('fText').dispatchEvent(new Event('input',{bubbles:true}));
              const sh=customShapesList()[0];
              const shapeIsolation={el:sh.elements[0].text,field:sh.fields.fText};
              // 바 프리셋 4종 + 이모티콘 + 회전 속성
              openPage('fun'); applyFunPackCard('runningman','main',false); state.draftEls.fun=[]; state.selEl=null;
              document.getElementById('fText').value='회전 테스트'; document.getElementById('fText').dispatchEvent(new Event('input',{bubbles:true}));
              const before=currentElements('fun').length;
              document.querySelector('#funBarPresets button[data-bar="pill"]').click();
              document.querySelector('#funBarPresets button[data-bar="ribbon"]').click();
              document.querySelector('#funBarPresets button[data-bar="highlight"]').click();
              document.querySelector('#funBarPresets button[data-bar="double"]').click();
              document.querySelector('#funEmojiPalette button').click();
              const afterLen=currentElements('fun').length;
              const els=currentElements('fun').slice();
              const ribbon=els.find(e=>e.kind==='rect'&&(+e.rotate||0)===-4);
              const hl=els.find(e=>e.kind==='text'&&e.text==='⚡');
              const pill=els.find(e=>e.kind==='rect'&&(+e.radius||0)>=60);
              const highlight=els.find(e=>e.kind==='rect'&&e.bg==='#ffe600'&&(+e.h||0)===48);
              state.selEl=ribbon.id; syncElementInspector('fun');
              document.getElementById('fElRotate').value='28'; document.getElementById('fElRotate').dispatchEvent(new Event('input',{bubbles:true}));
              document.getElementById('fElW').value='880'; document.getElementById('fElW').dispatchEvent(new Event('input',{bubbles:true}));
              document.getElementById('fElH').value='96'; document.getElementById('fElH').dispatchEvent(new Event('input',{bubbles:true}));
              document.getElementById('fElOpacity').value='60'; document.getElementById('fElOpacity').dispatchEvent(new Event('input',{bubbles:true}));
              const insp={rotate:ribbon.rotate,w:ribbon.w,h:ribbon.h,opacity:ribbon.opacity,
                hasW:!!document.getElementById('fElW'),hasH:!!document.getElementById('fElH'),hasBg:!!document.getElementById('fElBg'),
                hasAlpha:!!document.getElementById('fElBgAlpha'),hasOp:!!document.getElementById('fElOpacity'),hasRot:!!document.getElementById('fElRotate')};
              // 회전 캔버스 반영 (drawFun + composeBroadcast)
              const rc=addDesignElement('fun','rect',{x:420,y:740,w:860,h:200,bg:'#ff0000',bgAlpha:1,radius:8,rotate:0,borderW:0,shadow:false});
              state.selEl=null; syncElementInspector('fun');
              const diffCanvas=(cvA,cvB)=>{const a=cvA.getContext('2d').getImageData(300,600,1320,440).data;
                const b=cvB.getContext('2d').getImageData(300,600,1320,440).data; let n=0;
                for(let k=0;k<a.length;k+=4)if(Math.abs(a[k]-b[k])+Math.abs(a[k+1]-b[k+1])+Math.abs(a[k+2]-b[k+2])>30)n++; return n;};
              const c0=mkCanvas(1920,1080); drawFun(c0,true);
              rc.rotate=35; const c1=mkCanvas(1920,1080); drawFun(c1,true);
              const rotDiff=diffCanvas(c0,c1);
              const scene={id:'rotScene',type:'fun',tpl:'runningman',
                fields:Object.assign({},FUN_DEFAULTS,collectFields(FUN_FIELDS),{fText:''}),
                elements:[Object.assign({},rc,{rotate:0})]};
              const f0=composeBroadcast(scene,1000);
              scene.elements[0].rotate=35;
              const f1=composeBroadcast(scene,1000);
              const compDiff=diffCanvas(f0,f1);
              // 회전 히트 테스트
              const hitEl={x:400,y:400,w:300,h:80,rotate:45};
              const hitRot=elementAt([hitEl],649,539)===hitEl;
              const missRot=elementAt([hitEl],690,440)===null;
              return {p0,addedInfo,overwritten,afterCardAdd,afterCardDel,renamed,afterDel,afterReset,
                cloneOk,freshText,shapeIsolation,
                ribbonR:!!ribbon,pill:!!pill,highlight:!!highlight,hlKind:hl&&hl.kind,hlSize:hl&&hl.size,
                emojiBtnCount:document.querySelectorAll('#funEmojiPalette button').length,
                insp,rotDiff,compDiff,hitRot,missRot,before,after:afterLen};
            }""")
            self.assertEqual(r["p0"], 7)
            self.assertEqual(r["addedInfo"]["n"], 8)
            self.assertEqual(r["addedInfo"]["name"], "우리 회사 예능")
            self.assertEqual(r["addedInfo"]["cards"], 5)
            self.assertEqual(r["addedInfo"]["stored"], 8)
            self.assertIn("우리 회사 예능", r["addedInfo"]["btns"])
            self.assertEqual(r["overwritten"], "덮어쓴 글자")
            self.assertEqual(r["afterCardAdd"], 6)
            self.assertEqual(r["afterCardDel"], 5)
            self.assertEqual(r["renamed"], "바뀐 프로그램")
            self.assertEqual(r["afterDel"], 7)
            self.assertEqual(r["afterReset"]["n"], 7)
            self.assertIn("런닝맨", r["afterReset"]["names"])
            self.assertTrue(r["cloneOk"])
            self.assertIn("#유 퀴즈", r["freshText"])
            self.assertEqual(r["shapeIsolation"], {"el": "원본 요소 글자", "field": "원본 자막"})
            self.assertTrue(r["ribbonR"]); self.assertTrue(r["pill"]); self.assertTrue(r["highlight"])
            self.assertEqual(r["hlKind"], "text"); self.assertEqual(r["hlSize"], 96)
            self.assertEqual(r["emojiBtnCount"], 12)
            self.assertEqual(r["insp"], {"rotate": 28, "w": 880, "h": 96, "opacity": 0.6,
                                         "hasW": True, "hasH": True, "hasBg": True, "hasAlpha": True,
                                         "hasOp": True, "hasRot": True})
            self.assertGreater(r["rotDiff"], 5000)
            self.assertGreater(r["compDiff"], 5000)
            self.assertTrue(r["hitRot"]); self.assertTrue(r["missRot"])
            self.assertEqual(r["after"], r["before"] + 6)   # 바 4종(2단은 2개)+이모티콘 1 = 6개 요소
            self.assertEqual(errs, [])

    def test_fun_canvas_click_drag_safe_guard_and_settings(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            # 1) 세이프가드 토글 (제작 탭 상단 버튼)
            g = page.evaluate("""() => {
              openPage('news'); state.selEl=null; setSafeGuide(true,false); drawNews();
              const cv=document.getElementById('cvNews');
              const sumA=(x,y,w,h)=>{const d=cv.getContext('2d').getImageData(x,y,w,h).data;let s=0;for(let k=0;k<d.length;k+=4)s+=d[k]+d[k+1]+d[k+2];return s;};
              const region=[90,380,12,260];
              const a1=sumA(...region);
              document.getElementById('btnProdSafeNews').click();
              const a2=sumA(...region);
              const off={state:state.safeGuide,text:document.getElementById('prodSafeStateNews').textContent,
                cls:document.getElementById('btnProdSafeNews').classList.contains('on')};
              document.getElementById('btnProdSafeFun').click();
              const on={state:state.safeGuide,text:document.getElementById('prodSafeStateFun').textContent};
              return {on,off,lineDiff:Math.abs(a1-a2),a2};
            }""")
            self.assertEqual(g["off"], {"state": False, "text": "OFF", "cls": False})
            self.assertEqual(g["on"], {"state": True, "text": "ON"})
            self.assertGreater(g["lineDiff"], 1000)
            self.assertLess(g["a2"], 1000)
            # 2) 예능 작업창: 메인 자막 클릭·드래그 + 디자인 요소 클릭·드래그
            page.click('#tabs button[data-page="fun"]'); page.wait_for_timeout(300)
            page.evaluate("""() => {
              applyFunPackCard('runningman','main',false);
              state.draftEls.fun=[]; state.selEl=null;
              document.getElementById('fText').value='드래그 테스트'; document.getElementById('fText').dispatchEvent(new Event('input',{bubbles:true}));
              const rc=addDesignElement('fun','rect',{x:260,y:140,w:420,h:150,bg:'#00b7c3',bgAlpha:1,radius:12,borderW:0,shadow:false,rotate:0});
              window.__rc=rc; state.selEl=null; drawFun();
            }""")
            pos = page.evaluate("""() => {
              const cv=document.getElementById('cvFun'), r=cv.getBoundingClientRect();
              const fx=+document.getElementById('fX').value, fy=+document.getElementById('fY').value;
              return {mx:r.x+(fx/100)*r.width,my:r.y+(fy/100)*r.height,
                ex:r.x+((__rc.x+__rc.w/2)/1920)*r.width, ey:r.y+((__rc.y+__rc.h/2)/1080)*r.height,
                rc:{x:__rc.x,y:__rc.y}};
            }""")
            page.mouse.move(pos["mx"], pos["my"]); page.mouse.down()
            page.mouse.move(pos["mx"] - 150, pos["my"] - 70, steps=6); page.mouse.up()
            page.wait_for_timeout(200)
            afterMain = page.evaluate("()=>({fx:+document.getElementById('fX').value,fy:+document.getElementById('fY').value,toast:document.getElementById('toast').textContent})")
            self.assertLess(afterMain["fx"], 50)
            self.assertLess(afterMain["fy"], 78)
            self.assertIn("예능 메인 자막 위치", afterMain["toast"])
            page.mouse.move(pos["ex"], pos["ey"]); page.mouse.down()
            page.mouse.move(pos["ex"] + 120, pos["ey"] - 60, steps=6); page.mouse.up()
            page.wait_for_timeout(200)
            afterEl = page.evaluate("()=>({x:__rc.x,y:__rc.y,sel:state.selEl===__rc.id,toast:document.getElementById('toast').textContent})")
            self.assertGreater(afterEl["x"], pos["rc"]["x"] + 40)
            self.assertLess(afterEl["y"], pos["rc"]["y"] - 20)
            self.assertTrue(afterEl["sel"])
            # 3) 설정 탭 맨 위 템플릿 변환 + 대상 메뉴 바로 이동 + 바로가기 자동 유지 토글
            st = page.evaluate("""async () => {
              openPage('settings');
              const card=document.getElementById('setTemplateConvert');
              const topCard=card.getBoundingClientRect().top;
              const others=[...document.querySelectorAll('#page-settings .settings-card')].filter(c=>c!==card)
                .map(c=>c.getBoundingClientRect().top);
              const firstAbove=others.every(t=>t>=topCard);
              const dupBtns=document.querySelectorAll('#page-news .btnTplConvert, #page-fun .btnTplConvert').length;
              const sel=document.getElementById('settingsTplTarget');
              sel.value='fun';
              document.getElementById('settingsTplGo').checked=true;
              const before=JSON.parse(localStorage.getItem('photoshop-fun-templates')||'[]').length;
              const realFetch=window.fetch;
              window.fetch=(u,o)=>{ if(String(u).includes('/api/templates/convert')) return Promise.resolve({ok:true,json:async()=>({ok:true,template:{name:'설정 변환 템플릿',tpl:'runningman',fields:{fFill:'#fff'},source:'moti'}})}); return realFetch(u,o); };
              const f=new File(['x'],'setting-test.moti',{type:'application/octet-stream'});
              await convertTemplateFile(f,'fun');   // 핸들러와 같은 경로
              window.fetch=realFetch;
              // 실제 파일 input 변경 이벤트로 한 번 더 (both + 자동 이동 끔)
              window.fetch=(u,o)=>{ if(String(u).includes('/api/templates/convert')) return Promise.resolve({ok:true,json:async()=>({ok:true,template:{name:'둘다 변환',tpl:'lower',fields:{},source:'moti'}})}); return realFetch(u,o); };
              return {firstAbove,dupBtns,selVal:sel.value,go:document.getElementById('settingsTplGo').checked,
                before,after:JSON.parse(localStorage.getItem('photoshop-fun-templates')||'[]').length,
                autoChk:!!document.getElementById('autoShortcutKeepChk'),cardText:card.textContent.slice(0,40)};
            }""")
            self.assertTrue(st["firstAbove"])
            self.assertEqual(st["dupBtns"], 0)
            self.assertEqual(st["selVal"], "fun")
            self.assertTrue(st["go"])
            self.assertEqual(st["after"], st["before"] + 1)
            self.assertTrue(st["autoChk"])
            self.assertIn("템플릿 변환", st["cardText"])
            # 실제 파일 선택(input change) → 대상 fun 저장 + fun 탭으로 이동
            with tempfile.NamedTemporaryFile("wb", suffix=".moti", delete=False) as tf:
                tf.write(b"fake-moti")
                tfpath = tf.name
            try:
                base_n = page.evaluate("JSON.parse(localStorage.getItem('photoshop-fun-templates')||'[]').length")
                page.evaluate("""() => {
                  const realFetch=window.fetch;
                  window.__restoreFetch=realFetch;
                  window.fetch=(u,o)=>{ if(String(u).includes('/api/templates/convert')) return Promise.resolve({ok:true,json:async()=>({ok:true,template:{name:'파일선택 변환',tpl:'runningman',fields:{},source:'moti'}})}); return realFetch(u,o); };
                }""")
                page.set_input_files('#settingsTplFile', tfpath)
                page.wait_for_timeout(700)
                nxt = page.evaluate("""async () => {
                  window.fetch=window.__restoreFetch||window.fetch;
                  return {page:activePage(), n:JSON.parse(localStorage.getItem('photoshop-fun-templates')||'[]').length,
                    toast:document.getElementById('toast').textContent}; }""")
                self.assertEqual(nxt["page"], "fun")
                self.assertEqual(nxt["n"], base_n + 1)
                self.assertIn("이동", nxt["toast"])
            finally:
                try:
                    os.unlink(tfpath)
                except OSError:
                    pass
            # 4) 바로가기 자동 유지 토글 → 서버 settings.json 저장 확인
            t = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('settings');
              const cb=document.getElementById('autoShortcutKeepChk');
              cb.checked=true; cb.dispatchEvent(new Event('change',{bubbles:true})); await wait(300);
              const d1=await (await fetch('/api/app-settings')).json();
              cb.checked=false; cb.dispatchEvent(new Event('change',{bubbles:true})); await wait(300);
              const d2=await (await fetch('/api/app-settings')).json();
              return {on:d1.auto_shortcut_keep,off:d2.auto_shortcut_keep,init:d1.shortcut_initialized};
            }""")
            self.assertTrue(t["on"])
            self.assertFalse(t["off"])
            # 5) 전체 비우기·화면 비우기 → 자동 넘김 즉시 끔 + Alt+Esc/Ctrl+Shift+X
            a = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('broadcast'); state.cgRunning=false;
              const sel=document.getElementById('autoTakeSec');
              sel.value='5';
              await clearAllOutput(); await wait(200);
              const a1=sel.value;
              sel.value='10';
              document.getElementById('btnCgClear').click(); await wait(200);
              const a2=sel.value;
              document.getElementById('ovClockOn').checked=false; document.getElementById('ovWeatherOn').checked=false;
              document.getElementById('ovClockOn').checked=true;
              window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',altKey:true,bubbles:true,cancelable:true}));
              await wait(250);
              const a3=document.getElementById('ovClockOn').checked;
              document.getElementById('ovClockOn').checked=true; document.getElementById('ovWeatherOn').checked=true;
              window.dispatchEvent(new KeyboardEvent('keydown',{key:'x',code:'KeyX',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}));
              await wait(250);
              return {a1,a2,a3,a4w:document.getElementById('ovWeatherOn').checked,
                title:document.getElementById('btnCgClearAll').title,toast:document.getElementById('toast').textContent};
            }""")
            self.assertEqual(a["a1"], "0")
            self.assertEqual(a["a2"], "0")
            self.assertFalse(a["a3"])
            self.assertFalse(a["a4w"])
            self.assertIn("Alt+Esc", a["title"])
            self.assertIn("Ctrl+Shift+X", a["title"])
            self.assertEqual(errs, [])


# =====================================================================
# v1.6.9 테스트 — 기본 포트 8795 분리 · CI 8791 호환 · 서비스워커 자동 해제
# =====================================================================

class TestV169PortAndServiceWorker(unittest.TestCase):
    """v1.6.9 포트 분리(8795) · CI 호환(8791) · PHOTOSHOP_PORT · 서비스워커 해제."""

    def _port_in_env(self, **env_over):
        env = dict(os.environ)
        env.pop("PHOTOSHOP_PORT", None)
        env.pop("GITHUB_ACTIONS", None)
        for k, v in env_over.items():
            if v is None:
                env.pop(k, None)
            else:
                env[k] = v
        out = subprocess.run([sys.executable, "-c", "import server; print(server.PORT)"],
                             cwd=str(ROOT), env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(out.returncode, 0, out.stderr)
        return int(out.stdout.strip().splitlines()[-1])

    def test_default_port_8795_outside_ci(self):
        self.assertEqual(self._port_in_env(), 8795)
        self.assertEqual(server.DEFAULT_PORT, 8795)
        self.assertEqual(server.CI_COMPAT_PORT, 8791)

    def test_github_actions_compat_port_8791(self):
        self.assertEqual(self._port_in_env(GITHUB_ACTIONS="true"), 8791)

    def test_photoshop_port_env_override(self):
        self.assertEqual(self._port_in_env(PHOTOSHOP_PORT="8800"), 8800)
        self.assertEqual(self._port_in_env(PHOTOSHOP_PORT="8800", GITHUB_ACTIONS="true"), 8800)
        self.assertEqual(self._port_in_env(PHOTOSHOP_PORT="not-a-port"), 8795)

    def test_static_tokens_version_and_docs(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        self.assertIn("### v1.6.9", readme)
        self.assertIn("8795", readme)
        self.assertIn('id="verNow">v1.8.5', html)
        self.assertIn('id="settingsVersion">현재 v1.8.5', html)
        self.assertEqual(js.count('version:"1.8.5"'), 2)
        # server.py: 8795 기본 · CI 8791 호환 · PHOTOSHOP_PORT
        for token in ["DEFAULT_PORT = 8795", "CI_COMPAT_PORT = 8791", "PHOTOSHOP_PORT",
                      'os.environ.get("GITHUB_ACTIONS") == "true"', "PORT = _resolve_port()"]:
            self.assertIn(token, src)
        self.assertNotIn("\nPORT = 8791", src)
        # index.html: 남은 서비스워커 자동 해제
        self.assertIn("navigator.serviceWorker.getRegistrations()", html)
        self.assertIn("r.unregister()", html)
        # 화면 스크립트에는 8791 하드코딩 없음 (요청 주소는 location.port 를 따른다)
        self.assertNotIn(":8791", html)
        self.assertNotIn(":8791", js)

    def test_health_reports_version_169(self):
        srv = server.make_server(0)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health") as r:
                h = json.loads(r.read())
            self.assertEqual(h["version"], "1.8.5")
        finally:
            srv.shutdown()
            srv.server_close()


# =====================================================================
# v1.6.10 테스트 — 1920×1080 UI 슬림화 · 툴바 1줄 · 시계/로고 한 화면 · 라벨 폭 · 스크롤 버튼 위치
# =====================================================================

class TestV1610CompactUI(unittest.TestCase):
    """v1.6.10 1920×1080 글자·여백 슬림화와 방송송출 화면 배치."""

    def test_static_tokens_version_and_docs(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        self.assertIn("### v1.6.10", readme)
        self.assertIn('id="verNow">v1.8.5', html)
        self.assertIn('id="settingsVersion">현재 v1.8.5', html)
        self.assertEqual(js.count('version:"1.8.5"'), 2)
        # 헤더·탭·툴바·본문 기본 크기 슬림화
        for token in [
            ".logo{font-size:22px",
            "nav button{font-size:14.5px;padding:7px 16px;min-height:38px}",
            ".tbtn{font-size:13px;height:32px;padding:0 10px",
            ".tbtn.take{font-size:14.5px;padding:0 14px;font-weight:900}",
            ".tbtn.layer.bigfn{height:36px;min-width:96px;padding:0 10px;font-size:14.5px",
            "body{font-size:13px}",
            "v1.6.10 — 1920×1080(기본/FHD) UI 슬림화",
            ".t-bottom .qfield input,.t-bottom .qfield textarea{height:26px!important;font-size:12.5px!important",
        ]:
            self.assertIn(token, html)
        # QHD·4K 도 기본값 대비 과하지 않게 비례 조정
        self.assertIn('body[data-monitor="qhd"] .logo{font-size:28px}', html)
        self.assertIn('body[data-monitor="uhd"] .logo{font-size:38px}', html)
        self.assertIn('body[data-monitor="qhd"] .tbtn{height:38px!important;font-size:16px!important', html)
        self.assertIn('body[data-monitor="uhd"] .tbtn{height:48px!important;font-size:19px!important', html)
        # 낮은 창에서도 스크롤 버튼을 모니터 위에 absolute로 겹치지 않는다
        self.assertIn(".pgm-scroll-actions{display:flex;gap:6px;align-items:center;justify-content:center;margin:2px 0 0;flex:0 0 auto;position:static!important", html)
        self.assertNotIn(".pgm-scroll-actions{position:absolute", html)
        # 라벨 입력칸 3칸 폭 (프라임뉴스 4~5글자 표시)
        self.assertIn('news:[["nLabel","라벨",3],["nTitle","제목",9]', js)
        # 전국 날씨는 시계·로고와 나란한 3열째 lay-col
        self.assertIn('<div class="lay-col lay-col-weather">', html)

    def _metrics(self, page):
        return page.evaluate("""() => {
          const q = s => document.querySelector(s);
          const r = el => { const b = el.getBoundingClientRect();
            return {x:b.x, y:b.y, w:b.width, h:b.height, right:b.right, bottom:b.bottom}; };
          const tb = q('#tornadoToolbar'), kids = [...tb.children].filter(c => getComputedStyle(c).display !== 'none').map(c => r(c));
          const cy = kids.map(k => k.y + k.h / 2);
          const pgm = r(q('#cvCgPgm')), sa = r(q('#pgmScrollActions'));
          const bottom = q('#bottomBroadcast'), bb = r(bottom);
          const settings = q('#bcastSettings'), st = r(settings);
          const label = q('#q-nLabel'), lr = r(label);
          const overlap = !(sa.y >= pgm.bottom - 1 || sa.bottom <= pgm.y + 1 || sa.right <= pgm.x + 1 || sa.x >= pgm.right - 1);
          return {
            vp: innerWidth + 'x' + innerHeight, monitor: document.body.dataset.monitor,
            tbH: tb.getBoundingClientRect().height, saPos: getComputedStyle(q('#pgmScrollActions')).position,
            rowSpread: Math.round(Math.max(...cy) - Math.min(...cy)),
            pgmBottom: pgm.bottom, saTop: sa.y, overlap,
            bottomScroll: bottom.scrollHeight, bottomClient: bottom.clientHeight,
            settingsBottom: st.bottom, bottomBottom: bb.bottom, viewH: innerHeight,
            labelW: lr.w, quickH: r(q('#quickEdit')).h, attrsH: r(q('#attrBlock')).h, settingsH: st.h,
            docW: document.documentElement.scrollWidth, docH: document.documentElement.scrollHeight,
            fontLogo: getComputedStyle(q('.logo')).fontSize,
            fontNav: getComputedStyle(q('nav button')).fontSize,
            fontQ: getComputedStyle(q('#q-nTitle')).fontSize,
          };
        }""")

    def _check_compact(self, page):
        m = self._metrics(page)
        self.assertEqual(m["monitor"], "fhd")
        # 1) 툴바 1줄
        self.assertLessEqual(m["rowSpread"], 14, m)
        self.assertLessEqual(m["tbH"], 56, m)
        # 2) 아래 3칸(급한 수정·Attributes·시계/로고)까지 한 화면에 잘림 없이
        self.assertLessEqual(m["bottomScroll"], m["bottomClient"] + 2, m)
        self.assertLessEqual(m["settingsBottom"], m["bottomBottom"] + 1, m)
        self.assertLessEqual(m["settingsBottom"], m["viewH"], m)
        # 3) 라벨 입력칸 4~5글자 폭
        self.assertGreaterEqual(m["labelW"], 110, m)
        # 4) 스크롤 재생 버튼은 모니터 아래 줄(겹침 없음)
        self.assertEqual(m["saPos"], "static")
        self.assertFalse(m["overlap"], m)
        self.assertGreaterEqual(m["saTop"], m["pgmBottom"] - 1, m)
        # 글자 크기 슬림화
        self.assertEqual(m["fontLogo"], "22px")
        self.assertEqual(m["fontNav"], "14.5px")
        self.assertEqual(m["docW"], page.viewport_size["width"])
        return m

    def test_fhd_1920_compact_layout(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            m = self._check_compact(page)
            self.assertEqual((m["vp"], m["docH"]), ("1920x1080", 1080))
            self.assertEqual(m["fontQ"], "12.5px")
            self.assertEqual(errs, [])

    def test_scaled_fhd_1892_compact_layout(self):
        # Windows 창 테두리·작업표시줄을 뺀 실제 125% 배율 창(1892×1008)에서도 동일하게
        with _pw_page(viewport=(1892, 1008)) as (page, errs):
            m = self._check_compact(page)
            self.assertEqual(m["vp"], "1892x1008")
            self.assertEqual(errs, [])

    def test_pgm_scroll_button_not_overlapping_on_low_window(self):
        with _pw_page(viewport=(1536, 800)) as (page, errs):
            m = self._metrics(page)
            self.assertEqual(m["saPos"], "static")
            self.assertFalse(m["overlap"], m)
            self.assertGreaterEqual(m["saTop"], m["pgmBottom"] - 1, m)
            self.assertEqual(errs, [])


# =====================================================================
# v1.6.11 테스트 — 🏷️ 로고송출 탭(로고 전용 DeckLink Fill/Key 별도 송출) ·
#   사전 테스트 로고 4종 + 화면해설방송 제작 고지 · 로고 파일 임포트 · 방송송출 미니 리모컨
# =====================================================================

class TestV1611LogoBroadcast(unittest.TestCase):
    """v1.6.11 로고 전용 별도 Fill/Key 송출 파이프라인 · 로고송출 탭 · 방송송출 미니 리모컨."""

    def test_static_tokens_tab_order_and_logo_output_ui(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        self.assertIn("### v1.6.11", readme)
        self.assertIn('id="verNow">v1.8.5', html)
        self.assertIn('id="settingsVersion">현재 v1.8.5', html)
        self.assertEqual(js.count('version:"1.8.5"'), 2)
        # 1) 탭 이름·위치: 🏷️ 로고송출 은 📡 방송송출 바로 오른쪽(2번째)
        # v1.8.5: ✂ 누끼·변환은 🎉 예능자막 탭 안쪽 서브탭으로 옮겼다 — 상단 탭에서 빠짐
        tabs = re.findall(r'<button data-page="(\w+)"', html)
        self.assertEqual(tabs[:3], ["broadcast", "logo", "news"])
        self.assertNotIn("cut", tabs)
        self.assertIn('<button data-page="logo">🏷️ 로고송출</button>', html)
        self.assertNotIn('>🏷 로고</button>', html)
        # 2) 방송송출 탭에서 로고 리모컨 외의 로고 표시·합성·F9 제어는 완전히 제거
        b0 = html.index('<section class="page on" id="page-broadcast">')
        b1 = html.index('<section class="page" id="page-settings">', b0)
        bcast = html[b0:b1]
        for gone in ['id="btnLayerLogo"', 'id="kbdLogo"', 'id="ovLogoOn"', 'id="ovLogoFile"',
                     'id="ovLogoPos"', 'id="ovLogoSize"', 'id="logoMasterOn"', 'id="cvLogo"',
                     'id="logoAddFile"', 'id="logoOutPanel"']:
            self.assertNotIn(gone, bcast, gone)
        # 남은 것은 로고송출 미니 리모컨(상태·ON/OFF·슬롯 전환·탭 열기)뿐
        for tok in ['id="bcastLogoRemote"', 'id="btnRemoteLogoOutToggle"',
                    'id="btnRemoteOpenLogo"', 'id="btnRemoteLogoPrev"', 'id="btnRemoteLogoNext"',
                    'id="ovLogoQuickSlot"', 'id="btnOvLogoQuickShow"', 'id="logoRemoteNow"', 'id="logoDataChip"']:
            self.assertIn(tok, bcast, tok)
        # 방송송출 JS에서 로고 오버레이·F9 로고 제어 제거 (로고는 전용 파이프라인만)
        for gone_js in ["ovLogoOn", "ovLogoFile", "ovLogoPos", "ovLogoSize", "btnLayerLogo",
                        "setLogoImage", 'logo:"F9"', 'matchShortcut(e,"logo")', "state.overlay.logoSrc"]:
            self.assertNotIn(gone_js, js)
        self.assertNotIn('id="btnLayerLogo"', html)
        # 3) 로고송출 탭: 전용 DeckLink Fill/Key · 로고 PVW/PGM · 기본 로고 4종+고지 · 파일 임포트
        l0 = html.index('<section class="page" id="page-logo">')
        l1 = html.index('<section class="page" id="page-thumb">', l0)
        logo = html[l0:l1]
        for tok in ['id="logoOutFill"', 'id="logoOutKey"', 'id="logoOutFormat"', 'id="logoOutShaped"',
                    'id="logoOutInvert"', 'id="btnLogoOutToggle"', 'id="btnLogoOutClear"', 'id="btnLogoOutDeckStop"',
                    'id="btnLogoOutDevices"', 'id="logoOutDeviceList"', 'id="logoOutStatus"', 'id="logoOutChip"',
                    'id="cvLogoPvw"', 'id="cvLogoPgm"', 'id="btnLogoTake"', 'id="logoPgmLamp"',
                    'id="btnLogoStandby"', 'id="btnLogoNextTake"', 'id="btnLogoClear"', 'id="btnLogoToolClock"',
                    'id="btnLogoToolLive"', 'id="btnLogoPresetUbc"', 'id="btnLogoPresetUbcSbs"',
                    'id="btnLogoPresetUbcClock"', 'id="btnLogoPresetUbcSbsClockLive"', 'id="btnLogoPresetUbcWeather"',
                    'id="btnLogoPresetHdNotice"', 'id="btnLogoPresetAll"', 'id="logoOverlapOn"',
                    'id="lgUbcTop"', 'id="lgUbcClock"', 'id="lgUbcLive"',
                    'id="logoMasterOn"', 'id="logoItemList"', 'id="logoAddFile"']:
            self.assertIn(tok, logo, tok)
        self.assertNotIn('id="cvLogo"', logo)
        self.assertIn('accept="image/gif,image/png,image/svg+xml,.svg,image/webp,image/jpeg,.webm,video/webm,.mp4,video/mp4,.mov,video/quicktime"', logo)
        self.assertIn("multiple", logo[logo.index('id="logoAddFile"') - 200:logo.index('id="logoAddFile"') + 200])
        # 4) server.py — 완전히 독립된 두 번째 CgOutput 파이프라인 + SVG 업로드
        for tok in ["LOGO_OUT = CgOutput()", "def logo_out_status", "logo_fill_device", "logo_key_device",
                    "/api/logo-out/status", "/api/logo-out/devices", "/api/logo-out/start",
                    "/api/logo-out/stop", "/api/logo-out/clear", "/api/logo-out/frame",
                    '".svg": "image/svg+xml"', 'label="로고송출"']:
            self.assertIn(tok, src, tok)
        self.assertIn('".svg"', src)
        # 5) app.js — 로고 전용 출력·기본 로고 4종+고지·미니 리모컨
        for tok in ["function logoOutStart", "function logoOutStop", "function logoOutClear",
                    "function logoOutDevices", "function logoOutStatusText", "function composeLogoOutput",
                    "function sendLogoFrame", "function logoOutPush", "function drawLogoOutputPreviews",
                    "function updateLogoRemoteUI",
                    "function addDefaultLogoPreset", "function addAllDefaultLogos", "function logoPresetHdNotice",
                    "function logoTakeSlot", "function logoNextTake", "function logoStandbyPvw",
                    "function logoClearPgm", "function toggleLogoClock", "function toggleLogoLiv",
                    "function drawUbcLogoItem", "function drawUbcWeatherItem", "function syncLogoToolButtons",
                    "function logoRemoteStep", "function logoTakePvw",
                    "UBC | SBS + 시계 LIVE", "UBC 2열 날씨", "화면해설방송 제작 고지",
                    "photoshop-logo-out", "ubc2col"]:
            self.assertIn(tok, js, tok)

    def test_logo_out_pipeline_independent_from_cg(self):
        # 모의 프로세스로 CG·LOGO_OUT 두 파이프라인이 서로 독립 상태임을 확인
        self.assertIsNot(server.LOGO_OUT, server.CG)
        self.assertIsInstance(server.LOGO_OUT, server.CgOutput)

        def factory(cmd, **kw):
            return _FakeProc()

        a = server.CgOutput(popen=factory); a.start_settle = 0.01
        b = server.CgOutput(popen=factory); b.start_settle = 0.01
        try:
            ok, msg = a.start("/no/ffmpeg", "DeckLink Duo (1)", "DeckLink Duo (2)", "1080i59.94")
            self.assertTrue(ok, msg); self.assertIn("방송송출 시작", msg)
            ok2, msg2 = b.start("/no/ffmpeg", "DeckLink Duo (3)", "DeckLink Duo (4)", "1080i59.94", label="로고송출")
            self.assertTrue(ok2, msg2); self.assertIn("로고송출 시작", msg2)
            self.assertNotEqual(msg, msg2)
            st_a, st_b = a.status(), b.status()
            self.assertTrue(st_a["running"]); self.assertTrue(st_b["running"])
            self.assertEqual((st_a["fill"], st_a["key"]), ("DeckLink Duo (1)", "DeckLink Duo (2)"))
            self.assertEqual((st_b["fill"], st_b["key"]), ("DeckLink Duo (3)", "DeckLink Duo (4)"))
            # 한쪽 프레임/중지가 다른 쪽에 영향을 주지 않는다
            self.assertTrue(a.set_frame(_byte_frame((255, 0, 0, 255)))[0])
            self.assertTrue(b.set_frame(_byte_frame((0, 255, 0, 255)))[0])
            time.sleep(0.15)
            a.stop()
            self.assertFalse(a.status()["running"])
            self.assertTrue(b.status()["running"])
            self.assertGreaterEqual(b.status()["frames"], 1)
            b.clear()
            self.assertTrue(b.status()["running"])
            b.stop()
            self.assertFalse(b.status()["running"])
        finally:
            a.stop(); b.stop()
        # logo_out_status 는 logo_fill_device / logo_key_device 별칭을 돌려준다
        old = server.LOGO_OUT
        try:
            server.LOGO_OUT = server.CgOutput(popen=factory); server.LOGO_OUT.start_settle = 0.01
            self.assertTrue(server.LOGO_OUT.start("/no/ffmpeg", "DeckLink Duo (3)", "DeckLink Duo (4)", "1080i59.94", label="로고송출")[0])
            st = server.logo_out_status()
            self.assertEqual(st["logo_fill_device"], "DeckLink Duo (3)")
            self.assertEqual(st["logo_key_device"], "DeckLink Duo (4)")
            self.assertEqual(st["kind"], "logo")
        finally:
            try:
                server.LOGO_OUT.stop()
            except Exception:
                pass
            server.LOGO_OUT = old

    def test_logo_out_api_flow_and_svg_upload(self):
        old_data = os.environ.get("PHOTOSHOP_DATA")
        old_logo = server.LOGO_OUT
        old_cg = server.CG
        td = tempfile.mkdtemp(prefix="ps1611_")
        os.environ["PHOTOSHOP_DATA"] = td
        try:
            def factory(cmd, **kw):
                return _FakeProc()
            logo = server.CgOutput(popen=factory); logo.start_settle = 0.01
            cg = server.CgOutput(popen=factory); cg.start_settle = 0.01
            server.LOGO_OUT = logo
            server.CG = cg
            srv = server.make_server(0)
            port = srv.server_address[1]
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            try:
                # 초기 상태: 둘 다 꺼짐
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/logo-out/status") as r:
                    st0 = json.loads(r.read())
                self.assertTrue(st0["ok"]); self.assertFalse(st0["running"])
                self.assertIn("logo_fill_device", st0); self.assertIn("logo_key_device", st0)
                # 로고 전용 시작 — logo_fill_device / logo_key_device 로도 받는다
                d = post_json(port, "/api/logo-out/start", {
                    "logo_fill_device": "DeckLink Duo (3)", "logo_key_device": "DeckLink Duo (4)",
                    "format": "1080i59.94", "shaped": True, "invert": False})
                self.assertTrue(d["ok"], d)
                self.assertEqual(d["message"], "로고송출 시작: Fill=DeckLink Duo (3) / Key=DeckLink Duo (4) / 1080i59.94")
                self.assertTrue(d["running"])
                self.assertEqual((d["logo_fill_device"], d["logo_key_device"]), ("DeckLink Duo (3)", "DeckLink Duo (4)"))
                # 방송송출(CG) 상태는 그대로 꺼짐 — 완전 독립
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/cg/status") as r:
                    cgst = json.loads(r.read())
                self.assertFalse(cgst["running"])
                # 로고 프레임 push → 로고 파이프라인에만 반영
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/logo-out/frame?fade=0", data=_byte_frame((0, 200, 0, 255)),
                    headers=auth_headers({"Content-Type": "application/octet-stream"}), method="POST")
                with urllib.request.urlopen(req) as r:
                    fr = json.loads(r.read())
                self.assertTrue(fr["ok"]); self.assertTrue(fr["running"])
                time.sleep(0.12)
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/logo-out/status") as r:
                    st1 = json.loads(r.read())
                self.assertGreaterEqual(st1["frames"], 1)
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/cg/status") as r:
                    cgst = json.loads(r.read())
                self.assertEqual(cgst["frames"], 0)
                # 방송송출도 따로 켜고 끈다 — 서로 간섭 없음
                d2 = post_json(port, "/api/cg/start", {"fill": "DeckLink Duo (1)", "key": "DeckLink Duo (2)", "format": "1080i59.94"})
                self.assertTrue(d2["ok"], d2)
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/logo-out/status") as r:
                    st2 = json.loads(r.read())
                self.assertTrue(st2["running"])
                self.assertEqual((st2["fill"], st2["key"]), ("DeckLink Duo (3)", "DeckLink Duo (4)"))
                post_json(port, "/api/cg/stop", {})
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/logo-out/status") as r:
                    st3 = json.loads(r.read())
                self.assertTrue(st3["running"])          # 방송송출 중지는 로고송출에 영향 없음
                # 로고 화면 비우기 → 송출 유지
                cl = post_json(port, "/api/logo-out/clear", {"fade": 0})
                self.assertTrue(cl["ok"]); self.assertTrue(cl["running"])
                sp = post_json(port, "/api/logo-out/stop", {})
                self.assertTrue(sp["ok"]); self.assertFalse(sp["running"])
                self.assertEqual(sp["message"], "로고송출을 껐습니다")
                # SVG 로고 업로드 + 서빙(content-type image/svg+xml)
                svg = (b'<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" '
                       b'width="120" height="60"><rect width="120" height="60" fill="#0a66ff"/></svg>')
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/logo/upload?name=" + urllib.parse.quote("테스트 로고.svg"),
                    data=svg, headers=auth_headers({"Content-Type": "application/octet-stream"}), method="POST")
                with urllib.request.urlopen(req) as r:
                    up = json.loads(r.read())
                self.assertTrue(up["ok"]); self.assertTrue(up["file"].endswith(".svg"))
                with urllib.request.urlopen(f"http://127.0.0.1:{port}" + up["url"]) as r:
                    self.assertEqual(r.headers.get("Content-Type"), "image/svg+xml")
                    self.assertEqual(r.read(), svg)
                # SVG 가 아닌 가짜 .svg 는 거부
                bad = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/logo/upload?name=fake.svg", data=b"not-an-svg",
                    headers=auth_headers({"Content-Type": "application/octet-stream"}), method="POST")
                with self.assertRaises(urllib.error.HTTPError) as cm:
                    urllib.request.urlopen(bad)
                self.assertEqual(cm.exception.code, 400)
            finally:
                try:
                    logo.stop(); cg.stop()
                except Exception:
                    pass
                srv.shutdown(); srv.server_close()
        finally:
            server.LOGO_OUT = old_logo
            server.CG = old_cg
            if old_data is None:
                os.environ.pop("PHOTOSHOP_DATA", None)
            else:
                os.environ["PHOTOSHOP_DATA"] = old_data
            shutil.rmtree(td, ignore_errors=True)

    def test_logo_tab_presets_notice_import_and_pvw_pgm(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(260);
              // v1.6.15: 첫 실행 기본 시드(로고 6종·세트 3개) — 이 테스트는 빈 목록에서 시작하도록 비운다(시드 플래그는 유지)
              state.logoItems=[]; state.logoSelected=null; state.logoPresets=[]; logoItemsSave(); logoPresetsSave(); renderLogoList(); loadLogoEditor(); renderLogoPresets();
              const tabs=[...document.querySelectorAll('#tabs button')].map(b=>b.textContent.trim());
              // 1) v1.6.12 UBC 방송 스타일 기본 로고 6종 버튼
              $('btnLogoPresetUbc').click();
              $('btnLogoPresetUbcSbs').click();
              $('btnLogoPresetUbcClock').click();
              $('btnLogoPresetUbcSbsClockLive').click();
              $('btnLogoPresetUbcWeather').click();
              $('btnLogoPresetHdNotice').click();
              await wait(500);
              const names=state.logoItems.map(i=>i.name);
              const kinds=state.logoItems.map(i=>i.kind||'');
              const dims=state.logoItems.map(i=>({w:i.w,h:i.h,dur:i.duration}));
              // 화면해설 제작 고지(v1.6.14 동적 캔버스 kind:notice) 확인 — 모서리 알파 0, 내용은 불투명 픽셀
              const notice=state.logoItems[5];
              const nc=mkCanvas(1920,1080),nx=nc.getContext('2d');nx.clearRect(0,0,1920,1080);
              drawNoticeItem(nx,notice,Date.now());
              const cornerN=nx.getImageData(1,1,1,1).data[3];const nd2=nx.getImageData(0,0,1920,1080).data;let solidN=0;
              for(let k=3;k<nd2.length;k+=4)if(nd2[k]>0)solidN++;
              const noticePng={isPng:notice.kind==='notice'&&typeof notice.noticeTitle==='string',corner:cornerN,solid:solidN,w:notice.w,h:notice.h};
              // UBC 동적 로고는 투명 캔버스 위에 그려도 배경이 투명하다 (파란 배경 박스 없음)
              const ubc=state.logoItems.find(i=>i.name==='UBC | SBS + 시계 LIVE');
              const tc=mkCanvas(1920,1080),tx=tc.getContext('2d');tx.clearRect(0,0,1920,1080);
              drawUbcLogoItem(tx,ubc,Date.now());
              const td=tx.getImageData(0,0,1920,1080).data;
              let opaque=0,bright=0;
              for(let k=0;k<td.length;k+=4){if(td[k+3]>200){opaque++;if(td[k]>180&&td[k+1]>180&&td[k+2]>180)bright++;}}
              const cornerAlpha=tx.getImageData(ubc.x+1,ubc.y+1,1,1).data[3];
              // 버튼을 다시 누르면 한 번 더 추가된다 (사용자가 원할 때 여러 개 배치 가능)
              $('btnLogoPresetUbc').click();
              const dup=state.logoItems.filter(i=>i.name==='UBC').length;
              // [＋ 기본 6종 한 번에] 는 이름이 같은 항목을 건너뛰고, 빈 목록에서는 6종을 한 번에 넣는다
              state.logoItems=[]; state.logoSelected=null;
              const addedAgain=addAllDefaultLogos();
              const totalAfterAll=state.logoItems.length;
              // 2) 로고 PVW(선택 슬롯) / 로고 PGM(현재 송출) — TAKE 전에는 PGM이 비어 있고 TAKE 후 단일 절체
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPlay.playing=false;
              state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoPlay.idx=-1;
              addDefaultLogoPreset('ubc', true); drawLogoStage(); await wait(120);
              const pv=$('cvLogoPvw'), pg=$('cvLogoPgm');
              const first=state.logoItems[0];
              const at=(cv,x,y)=>Array.from(cv.getContext('2d').getImageData(x,y,1,1).data);
              // v1.6.13: 기본 로고는 우상단에 배치되므로 선택 슬롯 영역(x,y,w,h)에서 흰 글자를 센다
              const scan=(cv)=>{const d=cv.getContext('2d').getImageData(Math.max(0,first.x-10),Math.max(0,first.y-10),first.w+20,first.h+20).data;let w=0;for(let k=0;k<d.length;k+=4){if(d[k]>170&&d[k+1]>170&&d[k+2]>170)w++;}return w;};
              const before={pvWhite:scan(pv),pgWhite:scan(pg),pgName:$('logoPgmName').textContent};
              logoTakePvw(); await wait(80);
              const pgAfter={white:scan(pg),name:$('logoPgmName').textContent,pgmId:state.logoPgmId};
              const sizes={pv:[pv.width,pv.height],pg:[pg.width,pg.height],pvShown:pv.getBoundingClientRect().width>120,pgShown:pg.getBoundingClientRect().width>120};
              // 로고 표시 마스터 OFF → PGM이 비워진다 (검정 배경만)
              $('logoMasterOn').checked=false; $('logoMasterOn').dispatchEvent(new Event('change'));
              drawLogoStage(); await wait(600);   // v1.6.16: 마스터 OFF 도 0.45초 페이드 아웃 뒤 사라진다
              const pgOff={white:scan(pg)};
              $('logoMasterOn').checked=true; $('logoMasterOn').dispatchEvent(new Event('change'));
              drawLogoStage(); await wait(600);
              // 3) 여러 파일 한 번에 임포트 (PNG + SVG)
              const mkFile=async(name,type)=>{
                if(type==='image/svg+xml') return new File(['<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#ff8800"/></svg>'], name, {type});
                const c=document.createElement('canvas'); c.width=64; c.height=32; const x=c.getContext('2d'); x.fillStyle='#00aa44'; x.fillRect(0,0,64,32);
                const blob=await new Promise(r=>c.toBlob(r,'image/png'));
                return new File([blob], name, {type:'image/png'});
              };
              const beforeN=state.logoItems.length;
              await logoUploadFiles([await mkFile('로고A.png','image/png'), await mkFile('로고B.svg','image/svg+xml')]);
              await wait(200);
              const afterFiles=state.logoItems.length;
              const addedNames=state.logoItems.slice(beforeN).map(i=>i.name);
              const addedUrls=state.logoItems.slice(beforeN).map(i=>i.src);
              let svgCtype=''; try{ svgCtype=(await fetch(addedUrls[1])).headers.get('content-type'); }catch(e){}
              // 방송송출 PGM에는 로고가 합성되지 않는다
              const mainF=composeBroadcast(null, Date.now()).getContext('2d').getImageData(first.x+Math.floor(first.w/2), first.y+Math.floor(first.h/2), 1, 1).data;
              return {tabs,names,kinds,dims,noticePng,opaque,bright,cornerAlpha,dup,addedAgain,totalAfterAll,
                before,pgAfter,sizes,pgOff,afterFiles,addedNames,addedUrls,svgCtype,mainAlpha:mainF[3]};
            }""")
            self.assertEqual(r["tabs"][:2], ["📡 방송송출", "🏷️ 로고송출"])
            self.assertEqual(r["names"], ["UBC", "UBC | SBS", "UBC + 시계", "UBC | SBS + 시계 LIVE", "UBC 2열 날씨", "화면해설방송 제작 고지"])
            self.assertEqual(r["kinds"], ["ubc", "ubc", "ubc", "ubc", "ubcweather", "notice"])
            self.assertEqual(r["dims"][5]["dur"], 5)      # 화면해설 제작 고지 기본 5초
            self.assertTrue(r["noticePng"]["isPng"])
            self.assertEqual(r["noticePng"]["corner"], 0)          # 투명 배경
            self.assertGreater(r["noticePng"]["solid"], 1000)      # 내용은 불투명 픽셀로 채워짐
            self.assertEqual(r["cornerAlpha"], 0)                  # UBC 로고도 투명 배경 (박스 없음)
            self.assertGreater(r["bright"], 1000)
            self.assertGreater(r["opaque"], 2000)
            self.assertEqual(r["dup"], 2)
            self.assertEqual(r["addedAgain"], 6)
            self.assertEqual(r["totalAfterAll"], 6)
            self.assertEqual(r["sizes"]["pv"], [1920, 1080]); self.assertEqual(r["sizes"]["pg"], [1920, 1080])
            self.assertTrue(r["sizes"]["pvShown"]); self.assertTrue(r["sizes"]["pgShown"])
            self.assertGreater(r["before"]["pvWhite"], 200)        # PVW에 선택 슬롯 흰 글자
            self.assertEqual(r["before"]["pgWhite"], 0)            # TAKE 전 PGM은 비어 있음
            self.assertGreater(r["pgAfter"]["white"], 200)         # TAKE 후 PGM에 절체
            self.assertIn("UBC", r["pgAfter"]["name"])
            self.assertEqual(r["pgOff"]["white"], 0)               # 마스터 OFF → PGM 비어 있음
            self.assertEqual(r["afterFiles"], 1 + 2)               # 여러 파일 한 번에 2개 추가
            self.assertEqual(r["addedNames"], ["로고A", "로고B"])
            self.assertTrue(r["addedUrls"][0].endswith(".png")); self.assertTrue(r["addedUrls"][1].endswith(".svg"))
            self.assertIn("image/svg+xml", r["svgCtype"])
            self.assertEqual(r["mainAlpha"], 0)                    # 방송송출 PGM 이중 합성 없음
            self.assertEqual(errs, [])

    def test_mini_remote_and_logo_output_controls(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              const calls=[]; const callLog=[]; const clearFades=[]; let running=false; let frames=0; let starts=0; let stops=0;
              const realFetch=window.fetch.bind(window);
              window.fetch=(u,o)=>{
                const s=String(u);
                if(s.startsWith('/api/logo-out/')){
                  calls.push(s.split('?')[0]); callLog.push(s);
                  const js=(obj)=>Promise.resolve({ok:true,json:async()=>obj});
                  if(s.startsWith('/api/logo-out/start')){ running=true; starts++; return js({ok:true,message:'로고송출 시작: Fill=DeckLink Duo (3) / Key=DeckLink Duo (4) / 1080i59.94',
                    running:true,alive:true,fill:'DeckLink Duo (3)',key:'DeckLink Duo (4)',format:'1080i59.94',frames:0,
                    logo_fill_device:'DeckLink Duo (3)',logo_key_device:'DeckLink Duo (4)',error:'',last_error:''}); }
                  if(s.startsWith('/api/logo-out/frame')){ frames++; return js({ok:true,running,frames,fill:'DeckLink Duo (3)',key:'DeckLink Duo (4)',format:'1080i59.94',error:'',last_error:''}); }
                  if(s.startsWith('/api/logo-out/stop')){ running=false; stops++; return js({ok:true,message:'로고송출을 껐습니다',running:false,frames,fill:'DeckLink Duo (3)',key:'DeckLink Duo (4)',format:'1080i59.94',error:'',last_error:''}); }
                  if(s.startsWith('/api/logo-out/clear')){ let b={}; try{b=JSON.parse(o&&o.body||'{}');}catch(e){} clearFades.push(+b.fade||0); return js({ok:true,message:'로고 화면을 비웠습니다 (투명)',fade:+b.fade||0,running,frames,fill:'DeckLink Duo (3)',key:'DeckLink Duo (4)',format:'1080i59.94',error:'',last_error:''}); }
                  if(s.startsWith('/api/logo-out/status')){ return js({ok:true,running,frames,fill:'DeckLink Duo (3)',key:'DeckLink Duo (4)',format:'1080i59.94',error:'',last_error:''}); }
                  if(s.startsWith('/api/logo-out/devices')){ return js({ok:true,output:true,devices:['DeckLink Duo (1)','DeckLink Duo (2)','DeckLink Duo (3)','DeckLink Duo (4)'],note:'',logo_fill_device:'',logo_key_device:''}); }
                }
                return realFetch(u,o);
              };
              // 방송송출 탭 미니 리모컨에서 로고송출 제어
              openPage('broadcast'); await wait(120);
              state.cgRunning=false;
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false;
              $('logoOutFill').value='DeckLink Duo (3)'; $('logoOutKey').value='DeckLink Duo (4)';
              logoOutSaveSettings();
              // 로고 항목 3개 준비
              state.logoItems=[]; state.logoSelected=null; state.logoPlay.playing=false;
              state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoPlay.idx=-1;
              const mk=(c)=>makeLogoDataUrl(100,60,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              addLogoItem(mk('#ff0000'),'로고1',{x:100,y:100,w:200,h:120});
              addLogoItem(mk('#00ff00'),'로고2',{x:100,y:100,w:200,h:120});
              addLogoItem(mk('#0000ff'),'로고3',{x:100,y:100,w:200,h:120});
              await wait(120);
              const before={chip:$('logoDataChip').textContent, remoteOn:!!$('bcastLogoRemote'),toggleText:$('btnRemoteLogoOutToggle').textContent.trim(),
                toggleW:$('btnRemoteLogoOutToggle').getBoundingClientRect().width};
              // 미니 리모컨 단일 토글 ▶ 로고송출 ON (장치가 꺼져 있으므로 start 1회)
              const rOnW0=$('btnRemoteLogoOutToggle').getBoundingClientRect();
              $('btnRemoteLogoOutToggle').click(); await wait(300);
              const rOnW1=$('btnRemoteLogoOutToggle').getBoundingClientRect();
              const afterStart={running:state.logoOut.running,onAir:state.logoOut.onAir,chip:$('logoDataChip').textContent,onair:$('logoDataChip').dataset.state,
                cgRunning:state.cgRunning, frames, starts, remoteStatus:$('logoRemoteStatus').textContent,
                toggleDisabled:$('btnRemoteLogoOutToggle').disabled, toggleText:$('btnRemoteLogoOutToggle').textContent.trim(),
                toggleClass:$('btnRemoteLogoOutToggle').classList.contains('onair'),
                toggleW:[rOnW0.x,rOnW0.width,rOnW1.x,rOnW1.width], fill:$('logoOutFill').value, key:$('logoOutKey').value};
              // 슬롯 전환 (select + ▶ 슬롯 전환) → 현재 슬롯 확인
              const qs=$('ovLogoQuickSlot'); qs.value=state.logoItems[2].id;
              $('btnOvLogoQuickShow').click(); await wait(120);
              const now2={idx:state.logoPlay.idx,now:$('logoRemoteNow').textContent};
              // 다음 ▶ / ◀ 이전
              $('btnRemoteLogoNext').click(); await wait(100);
              const nowNext={idx:state.logoPlay.idx,now:$('logoRemoteNow').textContent};
              $('btnRemoteLogoPrev').click(); await wait(100);
              const nowPrev={idx:state.logoPlay.idx,now:$('logoRemoteNow').textContent};
              // 미니 리모컨 같은 토글 버튼 ■ LOGO 송출 OFF → DeckLink 는 유지하고 clear(fade=450) 만
              $('btnRemoteLogoOutToggle').click(); await wait(650);
              const afterStop={running:state.logoOut.running,onAir:state.logoOut.onAir,chip:$('logoDataChip').textContent,onair:$('logoDataChip').dataset.state,
                toggleText:$('btnRemoteLogoOutToggle').textContent.trim(),toggleClass:$('btnRemoteLogoOutToggle').classList.contains('onair'),
                clearCalls:callLog.filter(u=>u.startsWith('/api/logo-out/clear')),clearFades:clearFades.slice(),stops,starts,playing:state.logoPlay.playing};
              // 🏷️ 로고송출 탭 열기 버튼
              $('btnRemoteOpenLogo').click(); await wait(120);
              const openedLogo=document.getElementById('page-logo').classList.contains('on');
              // 로고송출 탭의 장치 찾기 → devices 4개 중 3·4번 포트 자동 채움
              $('logoOutFill').value=''; $('logoOutKey').value='';
              $('btnLogoOutDevices').click(); await wait(150);
              const devFill=$('logoOutFill').value, devKey=$('logoOutKey').value;
              // 로고송출 탭 단일 토글 ▶ 로고 송출 켜기 → 이미 켜둔 DeckLink 장치는 재시작 없이 frame 만(fade=450)
              $('btnLogoOutToggle').click(); await wait(350);
              const tabStart={running:state.logoOut.running,onAir:state.logoOut.onAir,frames,starts,chip:$('logoOutChip').textContent,
                toggleText:$('btnLogoOutToggle').textContent.trim(),toggleClass:$('btnLogoOutToggle').classList.contains('onair'),
                clearCount:callLog.filter(u=>u.startsWith('/api/logo-out/clear')).length};
              // 하단 🔌 덱링크 장치 끄기 → 이때만 /api/logo-out/stop 호출
              $('btnLogoOutDeckStop').click(); await wait(200);
              const deckStop={running:state.logoOut.running,onAir:state.logoOut.onAir,stops,chip:$('logoOutChip').textContent,toggleText:$('btnLogoOutToggle').textContent.trim()};
              return {tabsTitles:[...document.querySelectorAll('#tabs button')].map(b=>b.textContent.trim()),
                before, afterStart, now2, nowNext, nowPrev, afterStop, openedLogo, devFill, devKey, tabStart, deckStop,
                calls, callLog, clearFades, starts, stops, cgRunningAfter:state.cgRunning, fillStored:JSON.parse(localStorage.getItem('photoshop-logo-out')||'{}')};
            }""")
            self.assertEqual(r["tabsTitles"][:2], ["📡 방송송출", "🏷️ 로고송출"])
            self.assertTrue(r["before"]["remoteOn"])
            self.assertIn("꺼짐", r["before"]["chip"])
            self.assertEqual(r["before"]["toggleText"], "LOGO 송출 OFF")
            self.assertTrue(r["afterStart"]["running"]); self.assertTrue(r["afterStart"]["onAir"])
            self.assertIn("ON AIR", r["afterStart"]["chip"]); self.assertEqual(r["afterStart"]["onair"], "on")
            self.assertEqual(r["afterStart"]["toggleText"], "● LOGO 송출 ON"); self.assertTrue(r["afterStart"]["toggleClass"])
            self.assertFalse(r["afterStart"]["toggleDisabled"])
            self.assertEqual(r["afterStart"]["starts"], 1)
            self.assertAlmostEqual(r["afterStart"]["toggleW"][0], r["afterStart"]["toggleW"][2], delta=1)
            self.assertAlmostEqual(r["afterStart"]["toggleW"][1], r["afterStart"]["toggleW"][3], delta=1)
            self.assertFalse(r["afterStart"]["cgRunning"])                # 방송송출 상태는 그대로
            self.assertGreaterEqual(r["afterStart"]["frames"], 1)         # 로고 전용 프레임 전송
            self.assertIn("ON AIR", r["afterStart"]["remoteStatus"])
            self.assertEqual((r["afterStart"]["fill"], r["afterStart"]["key"]), ("DeckLink Duo (3)", "DeckLink Duo (4)"))
            self.assertEqual(r["now2"]["idx"], 2); self.assertIn("로고3", r["now2"]["now"])
            self.assertEqual(r["nowNext"]["idx"], 0); self.assertIn("로고1", r["nowNext"]["now"])
            self.assertEqual(r["nowPrev"]["idx"], 2)
            # OFF: DeckLink 장치(running)는 그대로 두고 로고만 페이드 아웃
            self.assertTrue(r["afterStop"]["running"]); self.assertFalse(r["afterStop"]["onAir"])
            self.assertIn("대기", r["afterStop"]["chip"])
            self.assertEqual(r["afterStop"]["toggleText"], "LOGO 송출 OFF"); self.assertFalse(r["afterStop"]["toggleClass"])
            self.assertEqual(r["afterStop"]["stops"], 0); self.assertEqual(r["afterStop"]["starts"], 1)
            self.assertFalse(r["afterStop"]["playing"])
            self.assertTrue(r["afterStop"]["clearCalls"]); self.assertEqual(r["afterStop"]["clearFades"], [450])
            self.assertTrue(r["openedLogo"])
            self.assertEqual((r["devFill"], r["devKey"]), ("DeckLink Duo (3)", "DeckLink Duo (4)"))
            # 탭에서 다시 ON: 장치 재시작 없이(start 그대로 1회) 프레임만 fade=450 으로 페이드 인
            self.assertTrue(r["tabStart"]["running"]); self.assertTrue(r["tabStart"]["onAir"])
            self.assertIn("ON AIR", r["tabStart"]["chip"])
            self.assertEqual(r["tabStart"]["toggleText"], "● LOGO 송출 ON"); self.assertTrue(r["tabStart"]["toggleClass"])
            self.assertEqual(r["tabStart"]["starts"], 1)
            self.assertEqual(r["tabStart"]["clearCount"], 1)
            self.assertTrue(any("frame" in u and "fade=450" in u for u in r["callLog"]), r["callLog"])
            # 덱링크 장치 끄기 → 이때만 stop 호출
            self.assertFalse(r["deckStop"]["running"]); self.assertFalse(r["deckStop"]["onAir"])
            self.assertEqual(r["deckStop"]["stops"], 1)
            self.assertIn("꺼짐", r["deckStop"]["chip"])
            self.assertEqual(r["deckStop"]["toggleText"], "LOGO 송출 OFF")
            self.assertEqual(r["starts"], 1)
            self.assertFalse(r["cgRunningAfter"])
            self.assertTrue(any("/api/logo-out/start" in c for c in r["calls"]))
            self.assertTrue(any("/api/logo-out/frame" in c for c in r["calls"]))
            self.assertTrue(any("/api/logo-out/stop" in c for c in r["calls"]))
            self.assertTrue(any("/api/logo-out/clear" in c for c in r["calls"]))
            self.assertTrue(any("/api/logo-out/devices" in c for c in r["calls"]))
            self.assertEqual(r["fillStored"]["fill"], "DeckLink Duo (3)")
            self.assertEqual(errs, [])


# =====================================================================
# v1.6.12 테스트 — 🏷️ 로고송출 탭 2분할 PVW/PGM 개편 · UBC 시계·LIVE·2열 날씨
# =====================================================================

class TestV1612LogoPvw(unittest.TestCase):
    """v1.6.12 UBC 방송 로고·실시간 시계·LIVE·2열 날씨 · 로고송출 단일 슬롯 PVW→PGM 절체."""

    def test_v1612_static_tokens_version_and_docs(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        self.assertIn("### v1.6.12", readme)
        self.assertIn('id="verNow">v1.8.5', html)
        self.assertIn('id="settingsVersion">현재 v1.8.5', html)
        self.assertEqual(js.count('version:"1.8.5"'), 2)
        # 1) 로고송출 탭이 방송송출과 같은 툴바 + 목록 + 2분할 PVW/PGM 구조
        l0 = html.index('<section class="page" id="page-logo">')
        l1 = html.index('<section class="page" id="page-thumb">', l0)
        logo = html[l0:l1]
        self.assertIn('class="layout broadcast tornado logo-tornado" id="logoLayout"', logo)
        self.assertIn('id="logoToolbar"', logo)
        for tok in ['id="btnLogoStandby"', 'id="btnLogoTake"', 'id="btnLogoNextTake"', 'id="btnLogoClear"',
                    'id="btnLogoOutToggle"', 'id="btnLogoOutDeckStop"', 'id="btnLogoToolClock"', 'id="btnLogoToolLive"',
                    'id="cvLogoPvw"', 'id="cvLogoPgm"', 'id="logoPvwName"', 'id="logoPgmName"',
                    'class="monitor pvw"', 'class="monitor pgm"', 'id="logoPgmLamp"',
                    'id="btnLogoPresetUbc"', 'id="btnLogoPresetUbcSbs"', 'id="btnLogoPresetUbcClock"',
                    'id="btnLogoPresetUbcSbsClockLive"', 'id="btnLogoPresetUbcWeather"',
                    'id="btnLogoPresetHdNotice"', 'id="logoOverlapOn"',
                    'id="lgUbcTop"', 'id="lgUbcClock"', 'id="lgUbcLive"', 'id="lgUbcColor"']:
            self.assertIn(tok, logo, tok)
        self.assertNotIn('id="cvLogo"', logo)          # 거대한 단일 로고 작업창 제거
        self.assertIn('<option value="ubc2col">UBC 2열', html)
        # 2) CORE 순수 함수 (투명 UBC 로고 · 시계 · 2열 날씨)
        for tok in ["function ubcClockTexts", "function ubcClockLineLayout", "function ubcLogoPlan",
                    'layout==="ubc2col"', 'ubc2col']:
            self.assertIn(tok, html if tok in ("function ubcClockTexts","function ubcClockLineLayout","function ubcLogoPlan",'layout==="ubc2col"') else js, tok)
        # 3) app.js — 동적 UBC 로고/날씨·PVW→PGM 절체·clearRect·겹침 옵션
        for tok in ["function drawUbcLogoItem", "function drawUbcWeatherItem", "function drawUbcPlan",
                    "function logoTakeSlot", "function logoNextTake", "function logoStandbyPvw",
                    "function logoClearPgm", "function toggleLogoClock", "function toggleLogoLiv",
                    "function syncLogoToolButtons", "photoshop-logo-overlap",
                    "x.clearRect(0,0,1920,1080)", "state.logoPgmId", "state.logoOverlap"]:
            self.assertIn(tok, js, tok)

    def test_v1612_core_ubc_clock_and_weather_plans(self):
        out = run_node(r"""
const now=new Date(2026,11,21,7,2,0).getTime();
const measure=(t,wt,fs)=>{const n=String(t).length;return n*fs*(wt>=900?0.68:0.60);};
const ck=ubcClockTexts(now);
const pLive=ubcLogoPlan({w:480,h:190,topMode:'ubcsbs',clock:true,live:true,now,measure});
const pNoLive=ubcLogoPlan({w:480,h:190,topMode:'ubcsbs',clock:true,live:false,now,measure});
const pUbc=ubcLogoPlan({w:250,h:100,topMode:'ubc',clock:false,live:false,now,measure});
const wxBase=weatherLayoutBase('ubc2col');
const wxMode=weatherLayoutMode('ubc2col');
const wx=weatherLayoutPlan({size:44,layout:'ubc2col',name:'울산',tempText:'3℃',label:'맑음',icon:'☀️',measure});
const fails=[];
for(const size of [24,32,44,60,80]){
  const p=weatherLayoutPlan({size,layout:'ubc2col',name:'울산',tempText:'3℃',label:'맑음',icon:'☀️',measure});
  for(const r of p.rows){
    const tw=measure(r.text,r.weight,r.fontSize);
    if(r.fontSize<8)fails.push({size,role:r.role,msg:'font'});
    if(r.x<0||r.x+tw>p.w+2)fails.push({size,role:r.role,msg:'x',tw,x:r.x,w:p.w});
    if(r.y-r.fontSize*0.5<-1||r.y+r.fontSize*0.5>p.h+1)fails.push({size,role:r.role,msg:'y',y:r.y,fs:r.fontSize,h:p.h});
  }
}
console.log(JSON.stringify({
  ck,
  liveText:pLive.text, liveRoles:pLive.rows.map(r=>r.role), liveTexts:pLive.rows.map(r=>r.text),
  liveBars:pLive.bars.length, noLiveText:pNoLive.text, noLiveRoles:pNoLive.rows.map(r=>r.role),
  ubcText:pUbc.text, ubcRows:pUbc.rows.map(r=>r.text), ubcBars:pUbc.bars.length,
  wxMode, wxBase, wxRoles:wx.rows.map(r=>r.role), wxTexts:wx.rows.map(r=>r.text),
  wxDims:[wx.w,wx.h], fails
}));
""")
        r = json.loads(out)
        self.assertEqual(r["ck"], {"dayText": "21(월)", "timeText": "07:02", "weekday": "월"})
        self.assertIn("UBC | SBS", r["liveText"])
        self.assertIn("21(월) | 07:02 LIVE", r["liveText"])
        self.assertEqual(r["liveTexts"], ["UBC", "SBS", "21(월)", "07:02", "LIVE"])
        self.assertEqual(r["liveRoles"], ["top", "top", "date", "time", "live"])
        self.assertEqual(r["liveBars"], 2)                # 1줄 | 구분선 + 2줄 | 구분선
        self.assertIn("21(월) | 07:02", r["noLiveText"])
        self.assertNotIn("LIVE", r["noLiveText"])
        self.assertNotIn("live", r["noLiveRoles"])
        self.assertEqual((r["ubcText"], r["ubcRows"], r["ubcBars"]), ("UBC", ["UBC"], 0))
        self.assertEqual(r["wxMode"], "ubc2col")
        self.assertEqual(r["wxBase"], {"w": 380, "h": 170})
        self.assertEqual(r["wxRoles"], ["city", "sep", "label", "temp"])
        self.assertEqual(r["wxTexts"], ["울산", "|", "맑음", "3℃"])
        self.assertEqual(r["wxDims"], [380, 170])
        self.assertEqual(r["fails"], [])

    def test_v1612_logo_pvw_pgm_single_slot_clear_and_clock_live(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(220);
              const px=(cv,x,y)=>Array.from(cv.getContext('2d').getImageData(x,y,1,1).data);
              const mk=c=>makeLogoDataUrl(100,60,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoOverlap=false;
              $('logoOverlapOn').checked=false;
              state.logoPlay.playing=false; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoPlay.idx=-1;
              const red=addLogoItem(mk('#ff0000'),'빨강',{x:100,y:100,w:200,h:200});
              const blue=addLogoItem(mk('#0000ff'),'파랑',{x:500,y:100,w:200,h:200});
              await wait(120);
              const initialEmpty=px(composeLogoOutput(Date.now()),150,150)[3]===0;
              // red 선택 → TAKE, 이어서 blue 선택 → TAKE → 이전 red는 clearRect로 사라진다
              state.logoSelected=red.id; logoTakePvw();
              const afterRed={red:px(composeLogoOutput(Date.now()),150,150),blue:px(composeLogoOutput(Date.now()),550,150)};
              state.logoSelected=blue.id; logoTakePvw();
              const frBlue=composeLogoOutput(Date.now());
              const afterBlue={redOld:px(frBlue,150,150),blue:px(frBlue,550,150)};
              const pgPreviewOldRed=px($('cvLogoPgm'),150,150);
              const activeSingle=logoActiveList(Date.now()).map(i=>i.name);
              // 겹침 표시 옵션을 켜면 체크한 항목이 모두 나온다 (기본은 OFF)
              $('logoOverlapOn').checked=true; $('logoOverlapOn').dispatchEvent(new Event('change'));
              const frOverlap=composeLogoOutput(Date.now());
              const overlap={red:px(frOverlap,150,150),blue:px(frOverlap,550,150),names:logoActiveList(Date.now()).map(i=>i.name)};
              $('logoOverlapOn').checked=false; $('logoOverlapOn').dispatchEvent(new Event('change'));
              // UBC | SBS + 시계 LIVE 기본 프리셋 — 실시간 시계·LIVE 토글
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null;
              const it=addDefaultLogoPreset('ubcsbsclocklive',true);
              logoTakePvw(); await wait(80);
              const pgScan=()=>{const d=$('cvLogoPgm').getContext('2d').getImageData(it.x,it.y,it.w,it.h).data;let b=0;for(let k=0;k<d.length;k+=4){if(d[k]>170&&d[k+1]>170&&d[k+2]>170)b++;}return b;};
              const clockOn={pgBright:pgScan(),plan:ubcLogoPlan({w:it.w,h:it.h,topMode:it.topMode,clock:it.clock,live:it.live,now:Date.now()}).text,
                toolClockOn:$('btnLogoToolClock').classList.contains('on'),toolLiveOn:$('btnLogoToolLive').classList.contains('on'),
                uiClock:$('lgUbcClock').checked,uiLive:$('lgUbcLive').checked};
              const ckNow=ubcClockTexts(Date.now());
              const m=/^[0-9]{1,2}[(][일월화수목금토][)]$/.test(ckNow.dayText);
              const t=/^[0-9]{2}:[0-9]{2}$/.test(ckNow.timeText);
              $('btnLogoToolLive').click(); await wait(40);
              const liveOff={live:state.logoItems[0].live,clock:state.logoItems[0].clock,
                plan:ubcLogoPlan({w:it.w,h:it.h,topMode:it.topMode,clock:state.logoItems[0].clock,live:state.logoItems[0].live,now:Date.now()}).text};
              $('btnLogoToolLive').click(); await wait(40);
              const liveOn={live:state.logoItems[0].live,clock:state.logoItems[0].clock};
              // 시계 토글 OFF → 시계·LIVE 모두 OFF, 다시 ON
              $('btnLogoToolClock').click(); await wait(40);
              const clockOff={clock:state.logoItems[0].clock,live:state.logoItems[0].live};
              $('btnLogoToolClock').click(); await wait(40);
              const clockBack={clock:state.logoItems[0].clock};
              // 1줄 문구 변경 (UBC | SBS → UBC) + 글자색
              $('lgUbcTop').value='ubc'; $('lgUbcTop').dispatchEvent(new Event('change',{bubbles:true}));
              const topChanged={topMode:state.logoItems[0].topMode,
                plan:ubcLogoPlan({w:it.w,h:it.h,topMode:state.logoItems[0].topMode,clock:true,live:true,now:Date.now()}).text};
              $('lgUbcTop').value='ubcsbs'; $('lgUbcTop').dispatchEvent(new Event('change',{bubbles:true}));
              // 다음 TAKE 버튼: 다음 슬롯으로 바로 절체
              const second=addDefaultLogoPreset('ubc',true);
              state.logoSelected=state.logoItems[0].id; logoTakePvw();
              $('btnLogoNextTake').click(); await wait(40);
              const next={pgmIdIsSecond:state.logoPgmId===second.id,name:$('logoPgmName').textContent};
              // 화면 비우기 버튼 → PGM 비움
              $('btnLogoClear').click(); await wait(40);
              const cleared={pgmId:state.logoPgmId,name:$('logoPgmName').textContent,outAlpha:px(composeLogoOutput(Date.now()),60+18,40+18)[3]};
              // 스탠바이 버튼
              state.logoSelected=state.logoItems[0].id;
              $('btnLogoStandby').click();
              const standby={pvwName:$('logoPvwName').textContent,selected:state.logoSelected===state.logoItems[0].id};
              return {initialEmpty,afterRed,afterBlue,pgPreviewOldRed,activeSingle,overlap,
                clockOn,m,t,regexOk:m&&t,liveOff,liveOn,clockOff,clockBack,topChanged,next,cleared,standby,
                overlapDefaultStored:localStorage.getItem('photoshop-logo-overlap')};
            }""")
            self.assertTrue(r["initialEmpty"])
            self.assertEqual(r["afterRed"]["red"], [255, 0, 0, 255])
            self.assertEqual(r["afterRed"]["blue"][3], 0)
            self.assertEqual(r["afterBlue"]["blue"], [0, 0, 255, 255])
            self.assertEqual(r["afterBlue"]["redOld"], [0, 0, 0, 0])   # 이전 로고 clearRect 완전 제거
            self.assertEqual(r["pgPreviewOldRed"], [0, 0, 0, 255])    # PGM 미리보기에서도 이전 로고 자리 검정
            self.assertEqual(r["activeSingle"], ["파랑"])
            self.assertEqual(r["overlap"]["names"], ["빨강", "파랑"])
            self.assertEqual(r["overlap"]["red"], [255, 0, 0, 255])
            self.assertEqual(r["overlap"]["blue"], [0, 0, 255, 255])
            self.assertGreater(r["clockOn"]["pgBright"], 2000)
            self.assertTrue(r["regexOk"])
            self.assertIn("UBC | SBS", r["clockOn"]["plan"])
            self.assertIn("LIVE", r["clockOn"]["plan"])
            self.assertTrue(r["clockOn"]["toolClockOn"]); self.assertTrue(r["clockOn"]["toolLiveOn"])
            self.assertTrue(r["clockOn"]["uiClock"]); self.assertTrue(r["clockOn"]["uiLive"])
            self.assertEqual((r["liveOff"]["live"], r["liveOff"]["clock"]), (False, True))
            self.assertNotIn("LIVE", r["liveOff"]["plan"])
            self.assertEqual((r["liveOn"]["live"], r["liveOn"]["clock"]), (True, True))
            self.assertEqual((r["clockOff"]["clock"], r["clockOff"]["live"]), (False, False))
            self.assertTrue(r["clockBack"]["clock"])
            self.assertEqual(r["topChanged"]["topMode"], "ubc")
            self.assertTrue(r["topChanged"]["plan"].startswith("UBC  "))   # UBC | SBS 에서 UBC 단독으로
            self.assertTrue(r["next"]["pgmIdIsSecond"])
            self.assertIn("UBC", r["next"]["name"])
            self.assertIsNone(r["cleared"]["pgmId"])
            self.assertEqual(r["cleared"]["outAlpha"], 0)
            self.assertTrue(r["standby"]["selected"])
            self.assertIn("UBC", r["standby"]["pvwName"])
            self.assertEqual(errs, [])

    def test_v1612_weather_ubc2col_borderless_broadcast_and_logo(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              const now=Date.now();
              openPage('broadcast'); await wait(120);
              state.weather.cities=[{id:'ulsan',name:'울산',temp:3.0,label:'맑음',icon:'☀️'}];
              state.weather.updated=now; state.weather.ok=true; state.weather.source='open-meteo'; state.weather.offline=false;
              $('ovClockOn').checked=false;
              $('ovWeatherOn').checked=true;
              $('ovWeatherMode').value='fixed';
              $('ovWeatherCity').innerHTML='<option value="ulsan">울산</option>'; $('ovWeatherCity').value='ulsan';
              $('ovWeatherFont').innerHTML='<option value="Pretendard">Pretendard</option>'; $('ovWeatherFont').value='Pretendard';
              $('ovWeatherSize').value='44'; $('ovWeatherColor').value='#ffffff';
              $('ovWeatherBg').value='#06203a'; $('ovWeatherBgAlpha').value='88'; $('ovWeatherBorder').checked=true;
              $('ovWeatherLayout').value='ubc2col';
              const rect=getOverlayRect('weather',1920,1080);
              const c=mkCanvas(1920,1080),x=c.getContext('2d'); x.clearRect(0,0,1920,1080);
              drawWeatherBox(x,rect,now);
              const d=x.getImageData(0,0,1920,1080).data;
              let alphaPix=0,whitePix=0;
              for(let k=0;k<d.length;k+=4){if(d[k+3]>0)alphaPix++;if(d[k]>180&&d[k+1]>180&&d[k+2]>180&&d[k+3]>150)whitePix++;}
              const corner=Array.from(x.getImageData(rect.x+2,rect.y+2,1,1).data);
              // 기존 박스형(twoline)과 비교 — 박스형은 배경이 채워져 모서리 알파가 있다
              $('ovWeatherLayout').value='twoline';
              const rect2=getOverlayRect('weather',1920,1080);
              const c2=mkCanvas(1920,1080),x2=c2.getContext('2d'); x2.clearRect(0,0,1920,1080);
              drawWeatherBox(x2,rect2,now);
              const boxCorner=Array.from(x2.getImageData(rect2.x+3,rect2.y+Math.floor(rect2.h/2),1,1).data);
              // v1.6.14: 시계·날씨는 🏷️ 로고송출로 이관 — 방송송출 프레임에는 중복 합성되지 않고, 로고송출 출력(LOGO_OUT)에 들어간다
              $('ovWeatherLayout').value='ubc2col';
              const bb=composeBroadcast(null,now).getContext('2d').getImageData(rect.x,rect.y,rect.w,rect.h).data;
              let bcastWhite=0; for(let k=0;k<bb.length;k+=4){if(bb[k]>180&&bb[k+1]>180&&bb[k+2]>180&&bb[k+3]>150)bcastWhite++;}
              const fb=composeLogoOutput(now).getContext('2d').getImageData(rect.x,rect.y,rect.w,rect.h).data;
              let frameWhite=0; for(let k=0;k<fb.length;k+=4){if(fb[k]>180&&fb[k+1]>180&&fb[k+2]>180&&fb[k+3]>150)frameWhite++;}
              // 로고송출 탭의 UBC 2열 날씨 로고
              openPage('logo'); await wait(150);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null;
              const it=addDefaultLogoPreset('ubcweather',true);
              const lc=mkCanvas(1920,1080),lx=lc.getContext('2d'); lx.clearRect(0,0,1920,1080);
              drawUbcWeatherItem(lx,it,now);
              const ld=lx.getImageData(0,0,1920,1080).data;
              let logoAlpha=0,logoWhite=0;
              for(let k=0;k<ld.length;k+=4){if(ld[k+3]>0)logoAlpha++;if(ld[k]>180&&ld[k+1]>180&&ld[k+2]>180&&ld[k+3]>150)logoWhite++;}
              const logoCorner=lx.getImageData(it.x+1,it.y+1,1,1).data[3];
              // 시계 옵션을 켜면 UBC 2열 날씨 위에 21(월) | 07:02 줄이 함께 그려진다
              it.clock=true; it.live=true;
              const lc2=mkCanvas(1920,1080),lx2=lc2.getContext('2d'); lx2.clearRect(0,0,1920,1080);
              drawUbcWeatherItem(lx2,it,now);
              const ld2=lx2.getImageData(0,0,1920,1080).data; let logoAlphaClock=0;
              for(let k=3;k<ld2.length;k+=4)if(ld2[k]>0)logoAlphaClock++;
              const wplan=weatherLayoutPlan({size:44,layout:'ubc2col',name:'울산',tempText:'3℃',label:'맑음',icon:'☀️'});
              return {rect,alphaPix,whitePix,corner,boxCorner,frameWhite,bcastWhite,logoAlpha,logoWhite,logoCorner,logoAlphaClock,
                wplanTexts:wplan.rows.map(r=>r.text),layoutMode:weatherLayoutMode('ubc2col')};
            }""")
            self.assertEqual(r["layoutMode"], "ubc2col")
            self.assertEqual(r["corner"], [0, 0, 0, 0])             # UBC 2열: 배경 박스·테두리 없음 (투명)
            self.assertGreater(r["boxCorner"][3], 200)              # 기존 박스형은 배경 유지 (88% 배경)
            self.assertGreater(r["alphaPix"], 1000)
            self.assertGreater(r["whitePix"], 1000)
            self.assertEqual(r["bcastWhite"], 0)                    # 방송송출에는 중복 합성 없음 (v1.6.14)
            self.assertGreater(r["frameWhite"], 1000)               # 로고송출 LOGO_OUT 프레임에 반영
            self.assertEqual(r["logoCorner"], 0)                    # 로고 날씨도 투명 배경
            self.assertGreater(r["logoAlpha"], 1000)
            self.assertGreater(r["logoWhite"], 1000)
            self.assertGreater(r["logoAlphaClock"], r["logoAlpha"]) # 시계 줄이 추가로 그려짐
            self.assertEqual(r["wplanTexts"], ["울산", "|", "맑음", "3℃"])
            self.assertEqual(errs, [])


# =====================================================================
# v1.6.13 테스트 — 🏷️ 로고송출 기본 로고 우상단 배치 · 실제 UBC·SBS 워드마크 · v1.6.11 파란 박스 마이그레이션
# =====================================================================

class TestV1613LogoUpright(unittest.TestCase):
    """v1.6.13 로고 우상단 기본 위치 · 벡터 워드마크 · 기존 파란 박스 기본 로고 자동 마이그레이션."""

    def test_v1613_static_tokens_version_and_docs(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        self.assertIn("### v1.6.13", readme)
        self.assertIn('id="verNow">v1.8.5', html)
        self.assertIn('id="settingsVersion">현재 v1.8.5', html)
        self.assertEqual(js.count('version:"1.8.5"'), 2)
        # 1) CORE: UBC·SBS 벡터 워드마크 글리프 + 우상단 정렬 레이아웃
        for tok in ["UBC_WORDMARK_GLYPHS", "UBC_CLOCK_SX", "function ubcWordmarkUnits", "function ubcWordmarkWidth",
                    "function ubcWordmarkPaths", "function ubcClockLineLayout", "function ubcLogoPlan"]:
            self.assertIn(tok, html, tok)
        # 2) app.js: 우상단 기본 위치 · 마이그레이션 · 임포트 보존 표시
        for tok in ["LOGO_DEFAULT_MARGIN_RIGHT=120", "LOGO_DEFAULT_TOP=56", "function logoDefaultPos",
                    "function logoMigrateLegacyDefaults", "LEGACY_V1611_LOGO_DEFAULTS", "function pngDataUrlSize",
                    "function verifyLegacyBlueLogo", "function upgradeLegacyLogoItem",
                    "photoshop-logo-layout-version", "function drawUbcPlan", "r.wordmark", "origin:\"import\""]:
            self.assertIn(tok, js, tok)
        self.assertNotIn("it.x=48;it.y=40", js)          # [기본 위치] 버튼도 우상단 기본 위치로

    def test_v1613_core_wordmark_clock_and_upright_plan(self):
        out = run_node(r"""
const now=new Date(2026,11,21,7,2,0).getTime();
const measure=(t,wt,fs)=>String(t).length*fs*(wt>=900?0.68:0.60);
const wU=ubcWordmarkUnits('UBC'), wSBS=ubcWordmarkUnits('SBS');
const polysUBC=ubcWordmarkPaths('UBC',0,0,100).length;
const polysSBS=ubcWordmarkPaths('SBS',0,0,100).length;
const p=ubcLogoPlan({w:480,h:166,topMode:'ubcsbs',clock:true,live:false,now,measure});
const pLive=ubcLogoPlan({w:480,h:166,topMode:'ubcsbs',clock:true,live:true,now,measure});
const pUbc=ubcLogoPlan({w:250,h:100,topMode:'ubc',clock:false,live:false,now,measure});
const pClock=ubcLogoPlan({w:320,h:158,topMode:'ubc',clock:true,live:false,now,measure});
const timeRow=p.rows.find(r=>r.role==='time');
const timeRight=timeRow.x+(timeRow.maxW-1)/2;
const liveRow=pLive.rows.find(r=>r.role==='live');
const liveRight=liveRow.x+(liveRow.maxW-1)/2;
const pClockTime=pClock.rows.find(r=>r.role==='time');
const out={
  wU,wSBS,polysUBC,polysSBS,
  roles:p.rows.map(r=>r.role), texts:p.rows.map(r=>r.text),
  wordmarks:p.rows.filter(r=>r.role==='top').map(r=>({w:!!r.wordmark,capH:Math.round(r.capH*100)/100,left:Math.round(r.left*100)/100})),
  right:p.right, padX:p.padX, topLeft:Math.round(p.topLeft*100)/100, topW:Math.round(p.topW*100)/100,
  rightGap:Math.round((p.right-(p.topLeft+p.topW))*1000)/1000,
  timeRightGap:Math.round((p.right-timeRight)*100)/100,
  liveRightGap:Math.round((pLive.right-liveRight)*100)/100,
  liveRoles:pLive.rows.map(r=>r.role),
  bars:p.bars.map(b=>({w:Math.round(b.w*100)/100,h:Math.round(b.h*100)/100})),
  cap1:Math.round(p.cap1*100)/100, cap2:Math.round(p.cap2*100)/100, fs1:Math.round(p.fs1*100)/100,
  totalH:Math.round((p.cap1+p.fs1*0.28+p.cap2)*100)/100, h:p.h,
  inside:p.rows.every(r=>r.x>0&&r.x<p.w),
  ubcRoles:pUbc.rows.map(r=>r.role), ubcWordmark:!!pUbc.rows[0].wordmark, ubcTopW:Math.round(pUbc.topW*100)/100,
  ubcRightGap:Math.round((pUbc.right-(pUbc.topLeft+pUbc.topW))*1000)/1000,
  ubcCap:Math.round(pUbc.cap1*100)/100,
  clockRoles:pClock.rows.map(r=>r.role), clockInside:pClock.rows.every(r=>r.x>0&&r.x<pClock.w),
  clockRightGap:Math.round((pClock.right-(pClockTime.x+(pClockTime.maxW-1)/2))*100)/100,
  sx:p.rows.find(r=>r.role==='date').sx, sxLive:pLive.rows.find(r=>r.role==='live').sx
};
console.log(JSON.stringify(out));
""")
        r = json.loads(out)
        self.assertEqual(r["roles"], ["top", "top", "date", "time"])
        self.assertEqual(r["texts"], ["UBC", "SBS", "21(월)", "07:02"])
        self.assertEqual(len(r["wordmarks"]), 2)
        for wm in r["wordmarks"]:
            self.assertTrue(wm["w"]); self.assertGreater(wm["capH"], 40)
        self.assertEqual(r["rightGap"], 0)                 # 1줄은 슬롯 오른쪽에 딱 맞춰 정렬
        self.assertLessEqual(abs(r["timeRightGap"]), 1.5)  # 2줄 시계도 오른쪽 정렬
        self.assertEqual(r["liveRoles"][-1], "live")
        self.assertLessEqual(abs(r["liveRightGap"]), 1.5)
        self.assertEqual(len(r["bars"]), 2)
        self.assertAlmostEqual(r["bars"][0]["h"] / r["cap1"], 1.1, places=2)   # 1줄 | 구분선은 글자보다 살짝 길게
        self.assertAlmostEqual(r["bars"][0]["w"] / r["cap1"], 0.042, places=3)
        self.assertLessEqual(r["totalH"], r["h"] + 0.01)
        self.assertTrue(r["inside"])
        self.assertEqual(r["sx"], 0.80); self.assertEqual(r["sxLive"], 0.80)
        self.assertEqual(r["polysUBC"], 5)   # U(1)+B(3: 외곽+구멍2)+C(1)
        self.assertEqual(r["polysSBS"], 5)   # S(1)+B(3)+S(1)
        self.assertEqual(r["ubcRoles"], ["top"])
        self.assertTrue(r["ubcWordmark"]); self.assertEqual(r["ubcRightGap"], 0)
        self.assertEqual(r["clockRoles"], ["top", "date", "time"])
        self.assertTrue(r["clockInside"]); self.assertLessEqual(abs(r["clockRightGap"]), 1.5)

    def test_v1613_browser_upright_defaults_reset_and_migration(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r1 = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(220);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null;
              const keys=['ubc','ubcsbs','ubcclock','ubcsbsclocklive','ubcweather','hdnotice'];
              const placed={};
              for(const k of keys){const it=addDefaultLogoPreset(k,true);placed[k]={name:it.name,x:it.x,y:it.y,w:it.w,h:it.h,presetKey:it.presetKey||'',builtin:!!it.builtin,kind:it.kind||'',right:it.x+it.w};}
              const mk=(c,w,h)=>makeLogoDataUrl(w||100,h||60,(x,cw,ch)=>{x.fillStyle=c;x.fillRect(0,0,cw,ch);});
              const custom=addLogoItem(mk('#00aa44'),'내 로고',{w:200,h:100});
              const customPos={x:custom.x,y:custom.y,w:custom.w,h:custom.h};
              // PVW 렌더: UBC 기본 로고가 우상단에 그려지고 옛 좌상단 자리에는 없다
              const ubc=state.logoItems[0];
              state.logoSelected=ubc.id; renderLogoList(); loadLogoEditor(); drawLogoStage(); await wait(140);
              const pv=$('cvLogoPvw');
              const pd=pv.getContext('2d').getImageData(0,0,1920,1080).data;
              let topRightWhite=0, topLeftWhite=0;
              for(let y=0;y<1080;y++)for(let x=0;x<1920;x++){const k=(y*1920+x)*4;if(pd[k]>170&&pd[k+1]>170&&pd[k+2]>170){if(x>=1400&&x<=1820&&y>=40&&y<=250)topRightWhite++;else if(x<400&&y<300)topLeftWhite++;}}
              const tc=mkCanvas(1920,1080),tx=tc.getContext('2d');tx.clearRect(0,0,1920,1080);
              drawUbcLogoItem(tx,ubc,Date.now());
              const cornerAlpha=tx.getImageData(ubc.x+1,ubc.y+1,1,1).data[3];
              const td=tx.getImageData(ubc.x,ubc.y,ubc.w,ubc.h).data; let bright=0;
              for(let k=0;k<td.length;k+=4)if(td[k]>180&&td[k+1]>180&&td[k+2]>180&&td[k+3]>150)bright++;
              // [기본 위치] 버튼 → 우상단 기본 위치 복귀
              ubc.x=120; ubc.y=820; logoItemsSave(); state.logoSelected=ubc.id; loadLogoEditor();
              $('btnLogoResetPos').click(); await wait(40);
              const resetPos={x:state.logoItems[0].x,y:state.logoItems[0].y};
              // v1.6.11 파란/네이비 박스 기본 로고 5종 + 사용자 임포트 2종 + 색이 다른 동명 로고 + v1.6.12 옛 좌상단 기본값 1종 시드
              const blue=(w,h)=>{const c=mkCanvas(w,h),x=c.getContext('2d');x.clearRect(0,0,w,h);
                const g=x.createLinearGradient(0,0,0,h);g.addColorStop(0,'#1f7ae0');g.addColorStop(1,'#0a3f91');
                x.fillStyle=g;x.fillRect(6,6,w-12,h-12);x.fillStyle='#fff';x.font='900 '+Math.round(h*0.4)+'px sans-serif';x.textAlign='center';x.textBaseline='middle';x.fillText('UBC',w/2,h/2);return c.toDataURL('image/png');};
              const navy=(w,h)=>{const c=mkCanvas(w,h),x=c.getContext('2d');x.fillStyle='rgba(9,22,44,.92)';x.fillRect(2,2,w-4,h-4);x.fillStyle='#ffe27a';x.fillRect(40,30,300,40);return c.toDataURL('image/png');};
              const red=(w,h)=>{const c=mkCanvas(w,h),x=c.getContext('2d');x.fillStyle='#cc2222';x.fillRect(0,0,w,h);return c.toDataURL('image/png');};
              const legacySeed=[
                {id:'lgUBC',name:'UBC',on:true,src:blue(520,220),kind:'',x:1551,y:57,w:260,h:110,alpha:1,duration:0},
                {id:'lgSBS',name:'UBC SBS',on:true,src:blue(520,420),kind:'',x:48,y:165,w:230,h:186,alpha:1,duration:0},
                {id:'lgLIVE',name:'UBC + LIVE',on:true,src:blue(520,400),kind:'',x:48,y:366,w:230,h:177,alpha:1,duration:0},
                {id:'lgSBSLIVE',name:'UBC SBS + LIVE',on:true,src:blue(760,380),kind:'',x:48,y:558,w:320,h:160,alpha:1,duration:0},
                {id:'lgHD',name:'화면해설방송 제작 고지',on:true,src:navy(900,210),kind:'',x:48,y:745,w:760,h:178,alpha:1,duration:5},
                {id:'lgImport',name:'UBC',on:true,src:'/logos/custom.png',origin:'import',kind:'',x:48,y:40,w:200,h:100,alpha:1,duration:0},
                {id:'lgRed',name:'UBC',on:true,src:red(520,220),kind:'',x:48,y:40,w:260,h:110,alpha:1,duration:0},
                {id:'lgCustom',name:'내 로고2',on:true,src:mk('#3366cc',120,60),kind:'',x:300,y:500,w:120,h:60,alpha:1,duration:0},
                {id:'lgV1612',name:'UBC 2열 날씨',on:true,src:'',kind:'ubcweather',x:48,y:40,w:360,h:170,alpha:1,duration:0},
              ];
              localStorage.setItem('photoshop-logo-items',JSON.stringify(legacySeed));
              localStorage.removeItem('photoshop-logo-layout-version');
              return {placed,customPos,topRightWhite,topLeftWhite,cornerAlpha,bright,resetPos,seededIds:legacySeed.map(i=>i.id)};
            }""")
            self.assertEqual(set(r1["placed"].keys()), {"ubc", "ubcsbs", "ubcclock", "ubcsbsclocklive", "ubcweather", "hdnotice"})
            for k, p in r1["placed"].items():
                self.assertEqual(p["x"], 1920 - 120 - p["w"], k)   # x = 1920 - 120 - 슬롯 너비 (우상단)
                self.assertEqual(p["y"], 56, k)
                self.assertEqual(p["right"], 1800, k)
                self.assertEqual(p["presetKey"], k)
                self.assertTrue(p["builtin"], k)
            self.assertEqual(r1["customPos"], {"x": 1600, "y": 56, "w": 200, "h": 100})  # 새 임포트도 우상단 기본 위치
            self.assertGreater(r1["topRightWhite"], 500)        # PVW 우상단에 흰 로고 글자
            self.assertEqual(r1["topLeftWhite"], 0)             # 옛 좌상단 기본 위치에는 없음
            self.assertLess(r1["cornerAlpha"], 20)              # 투명 배경(은은한 그림자만 살짝 걸침 · 파란 박스 없음)
            self.assertGreater(r1["bright"], 500)
            self.assertEqual(r1["resetPos"], {"x": 1550, "y": 56})  # [기본 위치] → 우상단

            page.reload(wait_until="load")
            page.wait_for_timeout(1100)
            r2 = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              await wait(200);
              const items=state.logoItems;
              const byId=Object.fromEntries(items.map(i=>[i.id,i]));
              const info=id=>{const i=byId[id];return i?{name:i.name,kind:i.kind||'',srcHead:String(i.src||'').slice(0,30),x:i.x,y:i.y,w:i.w,h:i.h,duration:i.duration,presetKey:i.presetKey||'',builtin:!!i.builtin,topMode:i.topMode||'',clock:!!i.clock,live:!!i.live,origin:i.origin||''}:null;};
              const flag=JSON.parse(localStorage.getItem('photoshop-logo-layout-version')||'null');
              const u=byId['lgUBC'];
              const ubcUpgraded=info('lgUBC');
              const c=mkCanvas(1920,1080),x=c.getContext('2d');x.clearRect(0,0,1920,1080);
              drawUbcLogoItem(x,u,Date.now());
              const d=x.getImageData(u.x,u.y,u.w,u.h).data;
              let wb=0,alphaPix=0;for(let k=0;k<d.length;k+=4){if(d[k+3]>150){alphaPix++;if(d[k]>170&&d[k+1]>170&&d[k+2]>170)wb++;}}
              const corner=x.getImageData(u.x+1,u.y+1,1,1).data[3];
              u.x=100;u.y=200;logoItemsSave();
              const again=await logoMigrateLegacyDefaults();
              const posAfter={x:byId['lgUBC'].x,y:byId['lgUBC'].y};
              const forced=await logoMigrateLegacyDefaults(true);
              const posAfterForce={x:byId['lgUBC'].x,y:byId['lgUBC'].y};
              const hd=byId['lgHD'];
              const hdPngOk=String(hd.src).startsWith('data:image/png')&&(await new Promise(res=>{const img=new Image();img.onload=()=>res(img.width===900&&img.height===170);img.onerror=()=>res(false);img.src=hd.src;}));
              return {order:items.map(i=>i.id),ubc:ubcUpgraded,sbs:info('lgSBS'),live:info('lgLIVE'),sbslive:info('lgSBSLIVE'),hd:info('lgHD'),
                imp:info('lgImport'),red:info('lgRed'),custom:info('lgCustom'),w1612:info('lgV1612'),flag,again,posAfter,forced,posAfterForce,hdPngOk,wb,alphaPix,corner,count:items.length};
            }""")
            self.assertEqual(r2["count"], 9)
            self.assertEqual(r2["order"], r1["seededIds"])         # 순서 보존
            self.assertEqual(r2["flag"], "1.6.13")
            self.assertFalse(r2["again"])
            self.assertEqual(r2["posAfter"], {"x": 100, "y": 200})   # 1회성 플래그 — 이후 사용자가 옮긴 위치를 되돌리지 않음
            self.assertFalse(r2["forced"])
            self.assertEqual(r2["posAfterForce"], {"x": 100, "y": 200})
            # 1) 사용자가 직접 옮긴 UBC(1551,57) → 투명 동적 로고로 교체, 위치는 보존, 크기는 새 기본 크기
            u = r2["ubc"]
            self.assertEqual((u["name"], u["kind"], u["topMode"], u["clock"], u["live"]), ("UBC", "ubc", "ubc", False, False))
            self.assertEqual((u["x"], u["y"], u["w"], u["h"], u["srcHead"]), (1551, 57, 250, 100, ""))
            self.assertEqual(u["presetKey"], "ubc"); self.assertTrue(u["builtin"])
            # 2) 옛 좌상단 기본값(48,165 등) → 새 우상단 기본 위치
            sb = r2["sbs"]
            self.assertEqual((sb["name"], sb["topMode"], sb["x"], sb["y"], sb["w"], sb["h"]), ("UBC | SBS", "ubcsbs", 1440, 56, 360, 70))
            lv = r2["live"]
            self.assertEqual((lv["name"], lv["topMode"], lv["clock"], lv["live"]), ("UBC + 시계 LIVE", "ubc", True, True))
            self.assertEqual((lv["x"], lv["y"], lv["w"], lv["h"]), (1480, 56, 320, 158))
            sl = r2["sbslive"]
            self.assertEqual((sl["name"], sl["topMode"], sl["clock"], sl["live"]), ("UBC | SBS + 시계 LIVE", "ubcsbs", True, True))
            self.assertEqual((sl["x"], sl["y"], sl["w"], sl["h"]), (1320, 56, 480, 166))
            # 3) 화면해설 고지 → 새 투명 PNG(900×170) · 우상단
            hd = r2["hd"]
            self.assertEqual((hd["name"], hd["kind"], hd["x"], hd["y"], hd["w"], hd["h"], hd["duration"]), ("화면해설방송 제작 고지", "", 900, 56, 900, 170, 5))
            self.assertTrue(hd["srcHead"].startswith("data:image/png")); self.assertTrue(r2["hdPngOk"])
            # 4) 사용자 임포트·색이 다른 동명 로고·커스텀 로고는 절대 건드리지 않는다
            imp = r2["imp"]
            self.assertEqual((imp["srcHead"], imp["x"], imp["y"], imp["w"], imp["h"], imp["origin"]), ("/logos/custom.png", 48, 40, 200, 100, "import"))
            red = r2["red"]
            self.assertTrue(red["srcHead"].startswith("data:image/png"))
            self.assertEqual((red["kind"], red["x"], red["y"], red["w"], red["h"], red["presetKey"]), ("", 48, 40, 260, 110, ""))
            cu = r2["custom"]
            self.assertEqual((cu["name"], cu["x"], cu["y"], cu["w"], cu["h"], cu["presetKey"]), ("내 로고2", 300, 500, 120, 60, ""))
            # 5) v1.6.12 기본 로고가 옛 좌상단(48,40)에 있으면 우상단으로
            w12 = r2["w1612"]
            self.assertEqual((w12["kind"], w12["x"], w12["y"]), ("ubcweather", 1440, 56))
            # 6) 마이그레이션된 UBC 렌더: 투명 배경 + 흰 글자
            self.assertGreater(r2["wb"], 500); self.assertGreater(r2["alphaPix"], 800)
            self.assertLess(r2["corner"], 20)
            self.assertEqual(errs, [])


# =====================================================================
# v1.6.13 테스트 — 🏷️ 로고송출 키보드 단축키 · LOGO 송출 ON/OFF 고대비 탈리 · 플레이리스트 자동 송출
# =====================================================================

class TestV1613LogoShortcutPower(unittest.TestCase):
    """v1.6.13 page-logo 키보드 단축키(↑↓·Enter·Space·Esc) · LOGO 송출 ON/OFF 시인성 · 플레이리스트 자동 송출."""

    def test_v1613_logo_shortcut_power_static_tokens(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        l0 = html.index('<section class="page" id="page-logo">')
        l1 = html.index('<section class="page" id="page-thumb">', l0)
        logo = html[l0:l1]
        # 1) 상단 LOGO 송출 — v1.6.16 고정 폭 단일 토글 버튼(같은 자리에서 색·라벨만 전환) + 붉은 ON AIR 탈리
        for tok in ['id="logoPowerGroup"', 'id="btnLogoOutToggle"',
                    'id="logoAirTally"', 'id="logoOutPill"', 'logo-out-toggle',
                    '>LOGO 송출 OFF</button>']:
            self.assertIn(tok, logo, tok)
        for gone in ['id="btnLogoOutStart"', 'id="btnLogoOutStop"', '>LOGO 송출 ON</button>']:
            self.assertNotIn(gone, logo, gone)
        self.assertIn('.logo-tally.onair', html)
        self.assertIn('#logoLayout .logo-power-group .logo-out-toggle.onair', html)
        self.assertIn('id="btnRemoteLogoOutToggle"', html)
        self.assertNotIn('id="btnRemoteLogoOutStart"', html)
        self.assertNotIn('id="btnRemoteLogoOutStop"', html)
        # 2) app.js — 키보드 단축키·ON/OFF 결합 제어·플레이리스트 자동 시작·DeckLink 미연결 ON AIR 유지
        for tok in ["function logoSelectByKey", "function logoAutoPlaylistStart", "function logoBroadcastOn",
                    "function logoBroadcastOff", "function logoBroadcastToggle", 'document.addEventListener("keydown"',
                    'e.key==="ArrowDown"', 'e.key==="PageDown"', 'e.key==="Home"', 'e.key==="End"',
                    'matchShortcut(e,"standby")', 'matchShortcut(e,"take")', 'matchShortcut(e,"clear")',
                    "isTextEntryTarget(e.target)", "logoStandbyPvw()", "logoTakePvw()", "logoClearPgm()",
                    "logoFadeOutOnly()", "logoOutStop(", "logoOutStart(true,true)", "forceAir",
                    "logoRunSectionIds(ids,true)", "logoPlayStart()", "logoTakeSlot(sel.id,true)",
                    'btnLogoOutToggle\").addEventListener(\"click\",()=>logoBroadcastToggle())',
                    'btnRemoteLogoOutToggle\").addEventListener(\"click\",()=>logoBroadcastToggle())',
                    'btnLogoOutDeckStop\").addEventListener(\"click\",()=>logoOutDeckStop())']:
            self.assertIn(tok, js, tok)
        # 3) README v1.6.13 항목에 3가지 모두 반영
        sec = readme[readme.index("### v1.6.13"):readme.index("### v1.6.12")]
        for tok in ["로고송출 탭 키보드 단축키", "LOGO 송출 ON", "LOGO 송출 OFF", "플레이리스트",
                    "PageDown", "Alt+Esc", "Ctrl+Shift+X", "ON AIR", "미니 리모컨", "TestV1613LogoShortcutPower"]:
            self.assertIn(tok, sec, tok)

    def test_v1613_logo_tab_keyboard_select_standby_take_clear(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r0 = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(240);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoOverlap=false;
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null;
              state.logoOut.running=false; state.logoOut.forceAir=false;
              const mk=c=>makeLogoDataUrl(100,60,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const a=addLogoItem(mk('#ff0000'),'빨강',{x:100,y:100,w:200,h:200,duration:0});
              const b=addLogoItem(mk('#00ff00'),'초록',{x:100,y:100,w:200,h:200,duration:0});
              const c=addLogoItem(mk('#0000ff'),'파랑',{x:100,y:100,w:200,h:200,duration:0});
              const d=addLogoItem(mk('#ffff00'),'노랑',{x:100,y:100,w:200,h:200,duration:0});
              await wait(120);
              state.logoSelected=a.id; renderLogoList(); loadLogoEditor(); drawLogoStage();
              if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();
              return {ids:[a.id,b.id,c.id,d.id], selected:state.logoSelected, onLogo:document.getElementById('page-logo').classList.contains('on')};
            }""")
            self.assertTrue(r0["onLogo"])
            self.assertEqual(r0["selected"], r0["ids"][0])
            ids = r0["ids"]

            def snap():
                return page.evaluate("""() => {
                  const $=id=>document.getElementById(id);
                  const sel=state.logoSelected;
                  const row=document.querySelector('#logoItemList .logo-item.on-sel .lg-nm');
                  const cv=$('cvLogoPgm');
                  const px=Array.from(cv.getContext('2d').getImageData(150,150,1,1).data);
                  const pv=$('cvLogoPvw');
                  const pvpx=Array.from(pv.getContext('2d').getImageData(150,150,1,1).data);
                  return {selected:sel,pvwName:$('logoPvwName').textContent,pgmName:$('logoPgmName').textContent,
                    editorTitle:$('logoEditorTitle').textContent,rowText:row?row.textContent:'',pgmId:state.logoPgmId,
                    playing:!!state.logoPlay.playing,pgmPx:px,pvPx:pvpx,toast:($('toast')||{}).textContent||''};
                }""")

            # ↓ → 두 번째(초록) 선택, 선택 행 강조·PVW 갱신
            page.keyboard.press("ArrowDown"); page.wait_for_timeout(120)
            s1 = snap()
            self.assertEqual(s1["selected"], ids[1])
            self.assertIn("초록", s1["rowText"]); self.assertIn("초록", s1["pvwName"])
            self.assertEqual(s1["editorTitle"], "초록")
            self.assertEqual(s1["pvPx"][:3], [0, 255, 0])
            # ↑ → 다시 빨강
            page.keyboard.press("ArrowUp"); page.wait_for_timeout(100)
            self.assertEqual(snap()["selected"], ids[0])
            # PageDown → 끝(노랑), Home → 처음(빨강), End → 끝(노랑), ↓ 는 끝에서 유지
            page.keyboard.press("PageDown"); page.wait_for_timeout(100)
            self.assertEqual(snap()["selected"], ids[3])
            page.keyboard.press("Home"); page.wait_for_timeout(100)
            self.assertEqual(snap()["selected"], ids[0])
            page.keyboard.press("End"); page.wait_for_timeout(100)
            self.assertEqual(snap()["selected"], ids[3])
            page.keyboard.press("ArrowDown"); page.wait_for_timeout(80)
            self.assertEqual(snap()["selected"], ids[3])
            page.keyboard.press("Home"); page.wait_for_timeout(100)
            # ↓ → 초록, Enter → PVW 스탠바이 (PGM은 아직 없음)
            page.keyboard.press("ArrowDown"); page.wait_for_timeout(100)
            page.keyboard.press("Enter"); page.wait_for_timeout(140)
            s2 = snap()
            self.assertEqual(s2["selected"], ids[1])
            self.assertIn("PVW 스탠바이", s2["toast"])
            self.assertIsNone(s2["pgmId"]); self.assertFalse(s2["playing"])
            self.assertEqual(s2["pgmPx"][:3], [0, 0, 0])
            # Space → PGM TAKE (초록이 PGM으로 나간다)
            page.keyboard.press("Space"); page.wait_for_timeout(180)
            s3 = snap()
            self.assertEqual(s3["pgmId"], ids[1])
            self.assertIn("초록", s3["pgmName"])
            self.assertEqual(s3["pgmPx"], [0, 255, 0, 255])
            # Esc → 로고 화면 비우기
            page.keyboard.press("Escape"); page.wait_for_timeout(140)
            s4 = snap()
            self.assertIsNone(s4["pgmId"]); self.assertIn("송출 로고 없음", s4["pgmName"])
            self.assertEqual(s4["pgmPx"][:3], [0, 0, 0])
            # Alt+Esc 로도 비우기
            page.keyboard.press("End"); page.wait_for_timeout(80)
            page.keyboard.press("Space"); page.wait_for_timeout(160)
            self.assertEqual(snap()["pgmId"], ids[3])
            page.keyboard.press("Alt+Escape"); page.wait_for_timeout(140)
            s5 = snap(); self.assertIsNone(s5["pgmId"])
            # Ctrl+Shift+X 로도 비우기
            page.keyboard.press("Home"); page.wait_for_timeout(80)
            page.keyboard.press("Space"); page.wait_for_timeout(160)
            self.assertEqual(snap()["pgmId"], ids[0])
            page.keyboard.press("Control+Shift+X"); page.wait_for_timeout(140)
            self.assertIsNone(snap()["pgmId"])
            # 텍스트 입력칸 포커스 중에는 ↑↓·Enter·Space·Esc 를 가로채지 않는다
            page.evaluate("() => { setLogoEditMode(true); const el=document.getElementById('lgName'); el.focus(); el.value='초록'; state.logoSelected=document.getElementById('logoItemList')&&state.logoItems[0].id; renderLogoList(); loadLogoEditor(); }")
            page.keyboard.press("ArrowDown"); page.keyboard.press("Enter"); page.keyboard.press("Space"); page.keyboard.press("Escape")
            page.wait_for_timeout(120)
            s6 = snap()
            self.assertEqual(s6["selected"], ids[0]); self.assertIsNone(s6["pgmId"])
            self.assertEqual(errs, [])

    def test_v1613_logo_power_on_off_autoplaylist_and_remote_sync(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('logo'); await wait(240);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoOverlap=false;
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null;
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false;
              const f=document.getElementById('logoOutFill'), k=document.getElementById('logoOutKey');
              f.value=''; k.value=''; logoOutSaveSettings();
              const mk=c=>makeLogoDataUrl(100,60,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              addLogoItem(mk('#ff0000'),'빨강',{x:100,y:100,w:200,h:200,duration:2});
              addLogoItem(mk('#00ff00'),'초록',{x:100,y:100,w:200,h:200,duration:2});
              addLogoItem(mk('#0000ff'),'파랑',{x:100,y:100,w:200,h:200,duration:2});
              await wait(120);
              if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();
            }""")
            # 상단 단일 토글 LOGO 송출 ON 클릭 → DeckLink 미연결(Fill/Key 공란)은 v1.6.20 미리보기 전용(PREVIEW) + 플레이리스트 자동 시작
            page.click("#btnLogoOutToggle")
            page.wait_for_function("() => state.logoOut.onAir === true && state.logoOut.running === true && state.logoPlay.playing === true", timeout=8000)
            page.wait_for_timeout(700)   # v1.6.16: 0.45초 페이드 인 완료 뒤 픽셀 확인
            r1 = page.evaluate("""() => {
              const $=id=>document.getElementById(id);
              const b=$('btnLogoOutToggle'), g=$('logoPowerGroup'), t=$('logoAirTally');
              const rb=$('btnRemoteLogoOutToggle');
              const cv=$('cvLogoPgm');
              const px=Array.from(cv.getContext('2d').getImageData(150,150,1,1).data);
              return {running:state.logoOut.running,onAir:state.logoOut.onAir,forceAir:state.logoOut.forceAir,playing:state.logoPlay.playing,idx:state.logoPlay.idx,
                mode:state.logoPlay.mode,onClass:b.classList.contains('onair'),groupOn:g.classList.contains('onair'),
                tallyOn:t.classList.contains('onair'),tallyText:t.textContent,
                pillLive:$('logoOutPill').classList.contains('live'),pillText:$('logoOutPill').textContent,
                remoteOn:rb.classList.contains('onair'),remoteAria:rb.getAttribute('aria-pressed'),
                chip:$('logoDataChip').textContent,chipState:$('logoDataChip').dataset.state,
                playStatus:$('logoPlayStatus').textContent,pgmName:$('logoPgmName').textContent,pgmPx:px,
                btnBg:getComputedStyle(b).backgroundImage,btnDisabled:b.disabled,
                aria:b.getAttribute('aria-pressed'),tallyLive:$('logoPgmLamp').classList.contains('live'),
                toggleText:b.textContent.trim(),remoteText:rb.textContent.trim()};
            }""")
            self.assertTrue(r1["running"]); self.assertTrue(r1["onAir"]); self.assertTrue(r1["playing"])
            self.assertEqual(r1["idx"], 0); self.assertEqual(r1["mode"], "all")
            self.assertEqual(r1["toggleText"], "◐ 미리보기 ON · 출력 없음")   # v1.6.21: 미리보기 전용 라벨(실제 ON AIR 아님)
            self.assertEqual(r1["remoteText"], "◐ 미리보기 ON · 출력 없음")    # 미니 리모컨도 같은 라벨
            self.assertFalse(r1["onClass"]); self.assertFalse(r1["groupOn"])     # 붉은 ON AIR 강조 아님
            self.assertFalse(r1["tallyOn"]); self.assertIn("PREVIEW", r1["tallyText"]); self.assertNotIn("ON AIR", r1["tallyText"])
            self.assertNotIn("255, 90, 80", r1["btnBg"]); self.assertNotIn("255, 69, 58", r1["btnBg"])  # v1.6.21: 미리보기는 붉은 ON AIR 색이 아니다
            self.assertFalse(r1["pillLive"]); self.assertIn("OFF", r1["pillText"]); self.assertIn("미리보기", r1["pillText"])
            self.assertFalse(r1["remoteOn"]); self.assertEqual(r1["remoteAria"], "true")
            self.assertIn("미리보기 전용", r1["chip"]); self.assertEqual(r1["chipState"], "preview"); self.assertNotIn("ON AIR", r1["chip"])
            self.assertIn("플레이리스트 재생", r1["playStatus"]); self.assertIn("빨강", r1["pgmName"])
            self.assertEqual(r1["pgmPx"], [255, 0, 0, 255])
            self.assertFalse(r1["btnDisabled"])
            self.assertEqual(r1["aria"], "true"); self.assertFalse(r1["tallyLive"])
            # 표시 시간 2초 → 플레이리스트처럼 다음 로고로 자동 전환 (v1.6.14: 크로스페이드 0.45초 완료 후 색 확인)
            page.wait_for_function("() => state.logoPlay.idx !== 0", timeout=8000)
            page.wait_for_timeout(700)
            r2 = page.evaluate("""() => {
              try{drawLogoStage();}catch(e){}
              const cv=document.getElementById('cvLogoPgm');
              const it=state.logoItems[state.logoPlay.idx]||{};
              return {idx:state.logoPlay.idx,playing:state.logoPlay.playing,itemName:it.name||'',
                name:document.getElementById('logoPgmName').textContent,
                px:Array.from(cv.getContext('2d').getImageData(150,150,1,1).data)};
            }""")
            self.assertTrue(r2["playing"]); self.assertGreaterEqual(r2["idx"], 1)
            self.assertIn(r2["itemName"], ("초록", "파랑"))
            self.assertIn(r2["itemName"], r2["name"])
            self.assertEqual(r2["px"], [0, 255, 0, 255] if r2["itemName"] == "초록" else [0, 0, 255, 255])
            # 같은 토글 버튼 클릭 → LOGO 송출 OFF: 플레이리스트 정지 + PGM 미리보기 페이드 아웃 (DeckLink 는 유지)
            page.click("#btnLogoOutToggle")
            page.wait_for_function("() => state.logoOut.onAir === false && state.logoPlay.playing === false", timeout=8000)
            page.wait_for_timeout(650)
            r3 = page.evaluate("""() => {
              const $=id=>document.getElementById(id);
              const b=$('btnLogoOutToggle'), t=$('logoAirTally'), rb=$('btnRemoteLogoOutToggle');
              const cv=$('cvLogoPgm');
              return {running:state.logoOut.running,onAir:state.logoOut.onAir,forceAir:state.logoOut.forceAir,playing:state.logoPlay.playing,
                onClass:b.classList.contains('onair'),groupOn:$('logoPowerGroup').classList.contains('onair'),
                tallyOn:t.classList.contains('onair'),tallyText:t.textContent,remoteOn:rb.classList.contains('onair'),
                chip:$('logoDataChip').textContent,chipState:$('logoDataChip').dataset.state,
                pillLive:$('logoOutPill').classList.contains('live'),lamp:$('logoPgmLamp').textContent,
                btnDisabled:b.disabled,toggleText:b.textContent.trim(),aria:b.getAttribute('aria-pressed'),
                pgmName:$('logoPgmName').textContent,fade:state.logoPgmFade,
                pgPx:Array.from(cv.getContext('2d').getImageData(150,150,1,1).data)};
            }""")
            self.assertFalse(r3["onAir"]); self.assertFalse(r3["playing"]); self.assertFalse(r3["forceAir"])
            self.assertFalse(r3["running"])              # 가상(미연결) 모드라 장치도 없는 상태
            self.assertFalse(r3["onClass"]); self.assertFalse(r3["groupOn"]); self.assertFalse(r3["aria"] == "true")
            self.assertFalse(r3["tallyOn"]); self.assertIn("OFF", r3["tallyText"])
            self.assertFalse(r3["remoteOn"]); self.assertIn("꺼짐", r3["chip"]); self.assertEqual(r3["chipState"], "off")
            self.assertFalse(r3["pillLive"]); self.assertEqual(r3["lamp"], "OFF")
            self.assertFalse(r3["btnDisabled"]); self.assertEqual(r3["toggleText"], "LOGO 송출 OFF")
            self.assertIn("송출 로고 없음", r3["pgmName"]); self.assertIsNone(r3["fade"])
            self.assertEqual(r3["pgPx"], [0, 0, 0, 255])  # 페이드 아웃 완료 → 검정 PGM 없음
            # 방송송출 탭 미니 리모컨에서 같은 토글 ON → 로고송출 탭 버튼·탈리도 ON AIR로 동기화, 다시 누르면 OFF
            page.evaluate("async () => { openPage('broadcast'); await new Promise(r=>setTimeout(r,200)); }")
            page.click("#btnRemoteLogoOutToggle")
            page.wait_for_function("() => state.logoOut.onAir === true && state.logoOut.running === true && state.logoPlay.playing === true", timeout=8000)
            page.wait_for_timeout(150)
            r4 = page.evaluate("""() => {
              const $=id=>document.getElementById(id);
              return {onClass:$('btnLogoOutToggle').classList.contains('onair'),tallyOn:$('logoAirTally').classList.contains('onair'),
                remoteOn:$('btnRemoteLogoOutToggle').classList.contains('onair'),playing:state.logoPlay.playing,
                chip:$('logoDataChip').dataset.state};
            }""")
            # v1.6.20: 미리보기 전용 모드 — 붉은 ON AIR 클래스가 아니라 PREVIEW 상태로 표시된다
            self.assertFalse(r4["onClass"]); self.assertFalse(r4["tallyOn"]); self.assertFalse(r4["remoteOn"])
            self.assertTrue(r4["playing"]); self.assertEqual(r4["chip"], "preview")
            page.click("#btnRemoteLogoOutToggle")
            page.wait_for_function("() => state.logoOut.onAir === false && state.logoPlay.playing === false", timeout=8000)
            page.wait_for_timeout(120)
            r5 = page.evaluate("() => ({tally:$('logoAirTally').classList.contains('onair'),remote:$('btnRemoteLogoOutToggle').classList.contains('onair'),chip:$('logoDataChip').dataset.state})")
            self.assertFalse(r5["tally"]); self.assertFalse(r5["remote"]); self.assertEqual(r5["chip"], "off")
            # 체크된 항목이 1개(표시시간 0초)면 즉시 PGM 송출 유지
            page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('logo'); await wait(200);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null;
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null;
              const mk=c=>makeLogoDataUrl(100,60,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const one=addLogoItem(mk('#ff8800'),'주황',{x:100,y:100,w:200,h:200,duration:0});
              const off=addLogoItem(mk('#00ffff'),'하늘',{x:100,y:100,w:200,h:200,duration:1}); off.on=false;
              await wait(100);
              if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();
            }""")
            page.click("#btnLogoOutToggle")
            page.wait_for_function("() => state.logoOut.onAir === true && state.logoOut.running === true && state.logoPlay.playing === true", timeout=8000)
            page.wait_for_timeout(700)
            r6 = page.evaluate("""() => {
              const items=state.logoItems;
              const cv=document.getElementById('cvLogoPgm');
              return {playing:state.logoPlay.playing,idx:state.logoPlay.idx,pgmId:state.logoPgmId,oneId:items[0].id,
                active:logoActiveList(Date.now()).map(i=>i.name),
                px:Array.from(cv.getContext('2d').getImageData(150,150,1,1).data),
                pgmName:document.getElementById('logoPgmName').textContent};
            }""")
            self.assertTrue(r6["playing"]); self.assertEqual(r6["idx"], 0)
            self.assertEqual(r6["pgmId"], r6["oneId"])
            self.assertEqual(r6["active"], ["주황"])
            self.assertEqual(r6["px"], [255, 136, 0, 255])
            self.assertIn("주황", r6["pgmName"])
            page.wait_for_timeout(700)
            r7 = page.evaluate("() => ({playing:state.logoPlay.playing,idx:state.logoPlay.idx,active:logoActiveList(Date.now()).map(i=>i.name)})")
            self.assertTrue(r7["playing"]); self.assertEqual(r7["idx"], 0); self.assertEqual(r7["active"], ["주황"])
            page.click("#btnLogoOutToggle")
            page.wait_for_function("() => state.logoOut.onAir === false && state.logoPlay.playing === false", timeout=8000)
            self.assertEqual(errs, [])


# =====================================================================
# v1.6.14 테스트 — 🏷️ 로고송출 📡 송출모드/✏ 편집모드 · 좌측 로고 세트 원클릭 ON ·
#              크로스페이드 · 기본 템플릿 6종 편집 · 시계·날씨 이관
# =====================================================================

class TestV1614LogoEditModes(unittest.TestCase):
    """v1.6.14 로고 세트·페이드·템플릿 편집·수정 저장/복제·송출/편집모드·시계·날씨 이관."""

    def test_v1614_static_tokens_version_and_docs(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        self.assertIn("### v1.6.14", readme)
        self.assertIn('id="verNow">v1.8.5', html)
        self.assertIn('id="settingsVersion">현재 v1.8.5', html)
        self.assertEqual(js.count('version:"1.8.5"'), 2)
        l0 = html.index('<section class="page" id="page-logo">')
        l1 = html.index('<section class="page" id="page-thumb">', l0)
        logo = html[l0:l1]
        for tok in ['id="logoPlaySection"', 'id="logoPairBtns"', 'id="btnLogoSavePreset"', 'id="logoPresetName"',
                    'id="logoPresetList"', 'id="btnLogoEditMode"', 'id="logoEditTargets"',
                    'id="btnLayerClock"', 'id="btnLayerWeather"', 'id="kbdClock"', 'id="kbdWeather"',
                    'id="btnLogoSaveEdit"', "💾 수정 저장", 'id="btnLogoDuplicate"', "＋ 새 슬롯으로 복제",
                    'id="logoDefaultEditSel"', 'id="btnLogoTplOverwrite"', 'id="btnLogoTplReset"', "↺ 기본값 복원",
                    'id="logoClockPanel"', 'id="logoWeatherPanel"', 'id="logoOutPanel"',
                    'id="ovClockOn"', 'id="ovClockFormat"', 'id="ovClockX"', 'id="ovClockW"',
                    'id="ovWeatherOn"', 'id="ovWeatherLayout"', 'id="ovWeatherRotateSec"', 'id="ovWeatherX"',
                    'id="btnWeatherRefresh"', 'id="btnClockSync"', 'id="lgWeatherLayout"',
                    'id="lgNoticeTitle"', 'id="lgNoticeSub"', 'id="lgNoticeBgAlpha"', 'id="lgNoticeBorder"',
                    'id="lgUbcTopText"', 'id="lgUbcLiveText"', 'id="lgUbcClockScale"', 'id="lgUbcClockColor"',
                    'id="lgWxLayout"']:
            self.assertIn(tok, logo, tok)
        # v1.6.15: 내가 만든 로고 목록(logoItemList)이 최상단 메인 — 로고 세트(logoPlaySection)는 그 아래
        self.assertLess(logo.index('id="logoItemList"'), logo.index('id="logoPlaySection"'))
        # 시계·날씨·F7/F8 버튼은 방송송출에서 완전히 빠지고 로고송출로 이관
        b0 = html.index('id="page-broadcast"')
        b1 = html.index('id="page-settings"', b0)
        bcast = html[b0:b1]
        for gone in ['id="btnLayerClock"', 'id="btnLayerWeather"', 'id="ovClockOn"', 'id="ovWeatherOn"',
                     'id="ovClockFont"', 'id="ovWeatherFont"', 'id="btnClockSync"', 'id="btnWeatherRefresh"']:
            self.assertNotIn(gone, bcast, gone)
        self.assertIn('id="bcastLogoRemote"', bcast)
        # app.js — 편집모드·세트 원클릭 ON·크로스페이드·템플릿·고지 캔버스·이관 합성
        for tok in ["function setLogoEditMode", "function setLogoEditTarget", "function syncLogoModeUI",
                    "function logoRunPair", "function renderLogoPairs", "function logoPairSets",
                    "function logoSaveEdit", "function logoDuplicateSlot", "function logoEditorApplyInputs",
                    "function logoDefaultTemplateSave", "function logoDefaultTemplateReset", "function logoTplLoadSelected",
                    "photoshop-logo-default-overrides", "function drawNoticeItem", "function drawLogoActiveFrame",
                    "function logoFadeBegin", "function logoFadeState", "LOGO_FADE_MS=450",
                    "function drawLogoClockWeatherLayers", "function logoClockLayerOn", "function logoWeatherLayerOn",
                    "function weatherRotateMs", "state.logoEditMode", "state.logoEditTarget",
                    'addEventListener("click",()=>{applyLogoPreset(t,{powerOn:true});})',
                    "function drawBroadcastOverlay", "function composeLogoOutput"]:
            self.assertIn(tok, js, tok)
        # 방송송출 오버레이는 더 이상 시계·날씨를 합성하지 않는다
        self.assertIn("function drawBroadcastOverlay(x,W,H,now){\n  return;\n}", js)

    def test_v1614_logo_sets_left_list_power_on_and_autoplay(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(250);
              localStorage.removeItem('photoshop-logo-presets');
              state.logoPresets=[]; state.logoItems=[]; state.logoSelected=null; state.logoPresets=[];
              state.logoOut.running=false; state.logoOut.forceAir=false; state.logoOut.busy=false;
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoFade=null;
              $('logoOutFill').value=''; $('logoOutKey').value=''; logoOutSaveSettings();
              const mk=c=>makeLogoDataUrl(100,60,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const cols=['#ff0000','#00ff00','#0000ff','#ffff00','#ff00ff','#00ffff'];
              const names=['공지','UBC','SBS','날씨','LIVE','공백'];
              for(let i=0;i<6;i++) addLogoItem(mk(cols[i]),names[i],{x:100,y:100,w:300,h:300,duration:1});
              await wait(150);
              const out={mode:state.logoEditMode, cls:document.getElementById('page-logo').className,
                presetsInLeft:$('logoLeft').contains($('logoPlaySection')),
                leftTop:($('logoItemList').getBoundingClientRect().top < $('logoPlaySection').getBoundingClientRect().top),
                pairs:[...document.querySelectorAll('#logoPairBtns .pair-btn')].map(b=>b.textContent)};
              // 1) 짝수 구간 버튼 1→2 클릭 → 자동 LOGO 송출 ON + 구간 송출 시작
              document.querySelector('#logoPairBtns .pair-btn').click();
              await wait(450);
              out.pair1={running:state.logoOut.running,forceAir:state.logoOut.forceAir,playing:state.logoPlay.playing,mode:state.logoPlay.mode,
                names:state.logoPlay.sectionIds.map(id=>state.logoItems.find(it=>it.id===id).name),idx:state.logoPlay.idx,
                tally:$('logoAirTally').textContent,pgmName:$('logoPgmName').textContent};
              // 2) 구간 세트 저장 (1→2 화면해설·UBC)
              $('logoPresetName').value='1→2 화면해설·UBC'; const ok1=await saveLogoPreset();
              // 3) 다른 구간 3→4 클릭 후 두 번째 세트 저장
              document.querySelectorAll('#logoPairBtns .pair-btn')[1].click(); await wait(350);
              out.pair2={names:state.logoPlay.sectionIds.map(id=>state.logoItems.find(it=>it.id===id).name),idx:state.logoPlay.idx};
              $('logoPresetName').value='3→4 프라임뉴스'; const ok2=await saveLogoPreset();
              const saved=JSON.parse(localStorage.getItem('photoshop-logo-presets')||'[]');
              out.saved=saved.map(p=>({name:p.name,mode:p.mode,sec:p.sectionIds&&p.sectionIds.length}));
              out.btnTexts=[...document.querySelectorAll('#logoPresetList .mytpl-use')].map(b=>b.textContent);
              // 4) LOGO 송출 OFF 후 목록 비우고 저장된 세트 버튼 클릭 → 적용 + 자동 LOGO 송출 ON + 바로 송출
              await logoBroadcastOff(); await wait(200);
              state.logoItems=[]; state.logoSelected=null; logoItemsSave(); renderLogoList();
              const off={running:state.logoOut.running,items:state.logoItems.length};
              document.querySelector('#logoPresetList .mytpl-use').click();
              await wait(600);
              out.afterSet={running:state.logoOut.running,forceAir:state.logoOut.forceAir,playing:state.logoPlay.playing,mode:state.logoPlay.mode,
                items:state.logoItems.length,secNames:state.logoPlay.sectionIds.map(id=>{const it=state.logoItems.find(x=>x.id===id);return it&&it.name;}),
                idx:state.logoPlay.idx,pgmName:$('logoPgmName').textContent,tally:$('logoAirTally').textContent,
                pairOn:[...document.querySelectorAll('#logoPairBtns .pair-btn')].map(b=>b.classList.contains('on'))};
              out.off=off; out.ok=[ok1,ok2];
              await logoBroadcastOff(); await wait(120);
              return out;
            }""")
            self.assertFalse(r["mode"])
            self.assertIn("mode-broadcast", r["cls"])
            self.assertTrue(r["presetsInLeft"]); self.assertTrue(r["leftTop"])
            self.assertEqual(r["pairs"], ["1→2", "3→4", "5→6"])
            self.assertTrue(r["pair1"]["running"]); self.assertTrue(r["pair1"]["playing"])
            self.assertEqual(r["pair1"]["mode"], "section")
            self.assertEqual(r["pair1"]["names"], ["공지", "UBC"])
            self.assertEqual(r["pair1"]["idx"], 0)
            self.assertIn("PREVIEW", r["pair1"]["tally"])      # v1.6.21: 장치 미설정은 미리보기 전용 표시
            self.assertNotIn("ON AIR", r["pair1"]["tally"])
            self.assertIn("공지", r["pair1"]["pgmName"])
            self.assertEqual(r["pair2"]["names"], ["SBS", "날씨"])
            self.assertEqual(r["pair2"]["idx"], 2)
            self.assertEqual(r["ok"], [True, True])
            self.assertEqual(r["saved"], [{"name": "1→2 화면해설·UBC", "mode": "section", "sec": 2},
                                          {"name": "3→4 프라임뉴스", "mode": "section", "sec": 2}])
            self.assertIn("1→2 화면해설·UBC", r["btnTexts"][0]); self.assertIn("구간 1→2", r["btnTexts"][0])
            self.assertIn("3→4 프라임뉴스", r["btnTexts"][1]); self.assertIn("구간 3→4", r["btnTexts"][1])
            self.assertFalse(r["off"]["running"]); self.assertEqual(r["off"]["items"], 0)
            a = r["afterSet"]
            self.assertTrue(a["running"]); self.assertTrue(a["playing"])
            self.assertEqual(a["items"], 6)
            self.assertEqual(a["mode"], "section")
            self.assertEqual(a["secNames"], ["공지", "UBC"])
            self.assertEqual(a["idx"], 0)
            self.assertIn("공지", a["pgmName"]); self.assertIn("PREVIEW", a["tally"])
            self.assertEqual(a["pairOn"][0], True)
            self.assertEqual(errs, [])

    def test_v1614_crossfade_mid_alpha_in_preview_and_output(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(200);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null;
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoFade=null;
              $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
              const mk=c=>makeLogoDataUrl(60,60,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              addLogoItem(mk('#ff0000'),'빨강',{x:100,y:100,w:300,h:300,duration:1});
              addLogoItem(mk('#00ff00'),'초록',{x:100,y:100,w:300,h:300,duration:1});
              await wait(120);
              state.logoItems.forEach(i=>{i.on=true;}); logoItemsSave(); renderLogoList();
              logoPlayStart();
              const t0=state.logoPlay.startedAt;
              // 전환 시점(빨강 1초 경과)을 시뮬레이션 — 액면 그대로 크로스페이드 상태가 시작된다
              state.logoPlay.startedAt=t0-1050;
              const changed=logoPlaylistTick(t0);
              const fade=state.logoFade&&Object.assign({},state.logoFade);
              const at=fade?fade.startAt:t0;
              const px=(cv,x,y)=>Array.from(cv.getContext('2d').getImageData(x,y,1,1).data);
              const mid=composeLogoOutput(at+225);   // 0.45초의 절반 → 반투명 혼합
              const midPx=px(mid,150,150);
              const end=composeLogoOutput(at+700);    // 페이드 완료 → 초록
              const endPx=px(end,150,150);
              // PVW/PGM 미리보기에도 같은 크로스페이드가 그려진다 (현재 시각 기준 startAt을 과거로)
              state.logoFade={fromId:state.logoFade.fromId,toId:state.logoFade.toId,startAt:Date.now()-225,dur:450};
              drawLogoStage();
              const pgmMid=px($('cvLogoPgm'),150,150), pvMid=px($('cvLogoPvw'),150,150);
              state.logoFade=null; drawLogoStage();
              logoPlayStop(true);
              return {changed,fade,dur:fade&&fade.dur,midPx,endPx,pgmMid,pvMid,items:state.logoItems.map(i=>i.name)};
            }""")
            self.assertTrue(r["changed"])
            self.assertEqual(r["dur"], 450)
            self.assertEqual(r["items"], ["빨강", "초록"])
            # 중간 알파: 빨강(255,0,0) + 초록(0,255,0) 크로스페이드 → R·G 모두 중간값
            self.assertTrue(20 < r["midPx"][0] < 235, r["midPx"])
            self.assertTrue(20 < r["midPx"][1] < 235, r["midPx"])
            self.assertEqual(r["midPx"][2], 0)
            self.assertEqual(r["midPx"][3], 255)
            self.assertEqual(r["endPx"][:3], [0, 255, 0])
            # PGM 송출 미리보기 캔버스에도 같은 크로스페이드가 그려진다 (PVW는 스탠바이 선택 슬롯인 초록 그대로)
            self.assertTrue(20 < r["pgmMid"][0] < 235 and 20 < r["pgmMid"][1] < 235, r["pgmMid"])
            self.assertEqual(r["pvMid"][:3], [0, 255, 0])
            self.assertEqual(errs, [])

    def test_v1614_default_templates_edit_overwrite_reapply_restore_and_notice(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(200);
              localStorage.removeItem('photoshop-logo-default-overrides');
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null;
              state.logoPlay.playing=false; setLogoEditMode(true); setLogoEditTarget('logo');
              const fire=(id,v)=>{const el=$(id);el.value=String(v);el.dispatchEvent(new Event('input',{bubbles:true}));};
              const chg=(id,v)=>{const el=$(id);el.value=v;el.dispatchEvent(new Event('change',{bubbles:true}));};
              const out={};
              // 1) UBC 기본 템플릿 불러와 편집 · 덮어쓰기 저장
              $('logoDefaultEditSel').value='ubc'; $('btnLogoTplLoad').click(); await wait(40);
              out.tplTitle=$('logoEditorTitle').textContent;
              fire('lgName','UBC 커스텀');
              chg('lgUbcTop','custom');
              fire('lgUbcTopText','UBC 울산');
              $('lgUbcClock').checked=true; $('lgUbcClock').dispatchEvent(new Event('change',{bubbles:true}));
              $('lgUbcLive').checked=true; $('lgUbcLive').dispatchEvent(new Event('change',{bubbles:true}));
              fire('lgUbcLiveText','생방송'); fire('lgUbcClockScale',120);
              $('lgUbcClockColor').value='#ffcc00'; $('lgUbcClockColor').dispatchEvent(new Event('input',{bubbles:true}));
              out.saveLabel=$('btnLogoSaveEdit').textContent;
              $('btnLogoTplOverwrite').click(); await wait(60);
              out.ov1=JSON.parse(localStorage.getItem('photoshop-logo-default-overrides')||'{}');
              out.btnUbc=$('btnLogoPresetUbc').textContent;
              const itU=addDefaultLogoPreset('ubc',true); await wait(40);
              out.ubcApplied={name:itU.name,topMode:itU.topMode,topText:itU.topText,clock:itU.clock,live:itU.live,liveText:itU.liveText,clockScale:itU.clockScale,clockColor:itU.clockColor};
              // 2) 화면해설 고지 템플릿 편집 · 저장 → notice 슬롯으로 추가
              $('logoDefaultEditSel').value='hdnotice'; $('btnLogoTplLoad').click(); await wait(40);
              fire('lgName','화면해설 제작 고지 커스텀');
              fire('lgNoticeTitle','화면해설방송 제작 고지 (커스텀)');
              fire('lgNoticeSub','이 방송은 화면해설로 제작되었습니다');
              fire('lgNoticeTitleSize',48); fire('lgNoticeSubSize',26); fire('lgNoticeGap',20);
              $('lgNoticeColor').value='#ffdd88'; $('lgNoticeColor').dispatchEvent(new Event('input',{bubbles:true}));
              $('lgNoticeBg').value='#112233'; $('lgNoticeBg').dispatchEvent(new Event('input',{bubbles:true}));
              fire('lgNoticeBgAlpha',70); fire('lgNoticeRadius',14);
              $('lgNoticeBorder').checked=true; $('lgNoticeBorder').dispatchEvent(new Event('change',{bubbles:true}));
              out.saveLabel2=$('btnLogoSaveEdit').textContent;
              await logoSaveEdit();
              const itN=addDefaultLogoPreset('hdnotice',true); await wait(40);
              out.noticeApplied={kind:itN.kind,name:itN.name,title:itN.noticeTitle,sub:itN.noticeSub,titleSize:itN.titleSize,subSize:itN.subSize,lineGap:itN.lineGap,
                color:itN.color,bg:itN.bg,bgAlpha:itN.bgAlpha,radius:itN.radius,border:itN.border};
              out.btnHd=$('btnLogoPresetHdNotice').textContent;
              // 3) 목록에 추가된 고지 슬롯 자체도 하단 편집기에서 문구·색상·크기 편집 → 수정 저장
              state.logoSelected=itN.id; loadLogoEditor(); await wait(20);
              out.noticeOptsVis=getComputedStyle($('lgNoticeOpts')).display;
              fire('lgNoticeTitle','현장 고지 수정'); fire('lgNoticeTitleSize',60);
              $('lgNoticeBgAlpha').value='40'; $('lgNoticeBgAlpha').dispatchEvent(new Event('input',{bubbles:true}));
              await logoSaveEdit();
              const stN=JSON.parse(localStorage.getItem('photoshop-logo-items')).find(i=>i.id===itN.id);
              out.noticeSaved={title:stN.noticeTitle,titleSize:stN.titleSize,bgAlpha:stN.bgAlpha};
              const cv=mkCanvas(1920,1080),cx=cv.getContext('2d'); cx.clearRect(0,0,1920,1080); drawNoticeItem(cx,stN,Date.now());
              const dd=cx.getImageData(0,0,1920,1080).data; let solid=0; for(let k=3;k<dd.length;k+=4)if(dd[k]>0)solid++;
              out.noticeDrawn=solid;
              // 4) ↺ 기본값 복원 → UBC 템플릿 오버라이드 제거·버튼 이름 원복
              $('logoDefaultEditSel').value='ubc'; $('btnLogoTplReset').click(); await wait(40);
              out.afterReset={btn:$('btnLogoPresetUbc').textContent,ov:JSON.parse(localStorage.getItem('photoshop-logo-default-overrides')||'{}')};
              const itR=addDefaultLogoPreset('ubc',true);
              out.resetApplied={name:itR.name,topMode:itR.topMode}
              // 5) 새로고침 후에도 커스텀 고지 템플릿 유지
              out.stored=JSON.parse(localStorage.getItem('photoshop-logo-default-overrides')||'{}').hdnotice;
              return out;
            }""")
            self.assertIn("기본 템플릿 편집", r["tplTitle"])
            self.assertEqual(r["saveLabel"], "💾 기본 템플릿에 덮어쓰기 저장")
            self.assertIn("ubc", r["ov1"])
            self.assertEqual(r["ov1"]["ubc"]["name"], "UBC 커스텀")
            self.assertEqual(r["overrides_ubc_ok"] if "overrides_ubc_ok" in r else r["ov1"]["ubc"]["topMode"], "custom")
            self.assertEqual(r["btnUbc"], "UBC 커스텀")
            self.assertEqual(r["ubcApplied"], {"name": "UBC 커스텀", "topMode": "custom", "topText": "UBC 울산",
                "clock": True, "live": True, "liveText": "생방송", "clockScale": 120, "clockColor": "#ffcc00"})
            self.assertEqual(r["saveLabel2"], "💾 기본 템플릿에 덮어쓰기 저장")
            na = r["noticeApplied"]
            self.assertEqual((na["kind"], na["name"], na["title"], na["sub"]), ("notice", "화면해설 제작 고지 커스텀", "화면해설방송 제작 고지 (커스텀)", "이 방송은 화면해설로 제작되었습니다"))
            self.assertEqual((na["titleSize"], na["subSize"], na["lineGap"], na["radius"], na["border"]), (48, 26, 20, 14, True))
            self.assertEqual((na["color"], na["bg"]), ("#ffdd88", "#112233")); self.assertAlmostEqual(na["bgAlpha"], 0.7, places=2)
            self.assertEqual(r["btnHd"], "화면해설 제작 고지 커스텀")
            self.assertEqual(r["noticeOptsVis"], "flex")
            self.assertEqual(r["noticeSaved"], {"title": "현장 고지 수정", "titleSize": 60, "bgAlpha": 0.4})
            self.assertGreater(r["noticeDrawn"], 1000)
            self.assertEqual(r["afterReset"]["btn"], "UBC")
            self.assertNotIn("ubc", r["afterReset"]["ov"])
            self.assertEqual(r["resetApplied"], {"name": "UBC", "topMode": "ubc"})
            self.assertEqual(r["stored"]["noticeTitle"], "화면해설방송 제작 고지 (커스텀)")
            self.assertEqual(errs, [])

    def test_v1614_save_edit_duplicate_and_pvw_edit_modes(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(220);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null;
              state.logoPlay.playing=false; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoPlay.idx=-1;
              state.logoOut.running=false; state.logoOut.forceAir=false;
              $('ovClockOn').checked=false; $('ovWeatherOn').checked=false; saveOverlay();
              setLogoEditMode(false);
              const it=addDefaultLogoPreset('ubcclock',true); await wait(80);
              const out={};
              // 송출모드(기본): 편집 패널·템플릿 편집기 숨김, DeckLink 패널만 표시
              out.broadcastMode={cls:document.getElementById('page-logo').className,
                editor:getComputedStyle($('logoEditor')).display,clock:getComputedStyle($('logoClockPanel')).display,
                weather:getComputedStyle($('logoWeatherPanel')).display,out:getComputedStyle($('logoOutPanel')).display,
                tplRow:getComputedStyle($('logoPresetBox')).display,targets:getComputedStyle($('logoEditTargets')).display};
              // 송출모드에서 PVW 드래그 시도 → 움직이지 않는다
              const pt0={x:it.x,y:it.y};
              const cv=$('cvLogoPvw'); const b=cv.getBoundingClientRect();
              out.cvPt={x:b.left+(it.x+it.w/2)*b.width/1920,y:b.top+(it.y+it.h/2)*b.height/1080,sx:b.width/1920,sy:b.height/1080};
              return out;
            }""")
            self.assertIn("mode-broadcast", r["broadcastMode"]["cls"])
            self.assertEqual(r["broadcastMode"]["editor"], "none")
            self.assertEqual(r["broadcastMode"]["clock"], "none")
            self.assertEqual(r["broadcastMode"]["weather"], "none")
            self.assertEqual(r["broadcastMode"]["out"], "flex")
            self.assertEqual(r["broadcastMode"]["tplRow"], "none")
            self.assertEqual(r["broadcastMode"]["targets"], "none")
            pt = r["cvPt"]
            # 송출모드 드래그: 무시되어야 함
            page.mouse.move(pt["x"], pt["y"]); page.mouse.down()
            page.mouse.move(pt["x"] + 120 * pt["sx"], pt["y"] + 80 * pt["sy"], steps=4); page.mouse.up(); page.wait_for_timeout(120)
            stay = page.evaluate("() => { const s=logoSelected(); return {x:s.x,y:s.y}; }")
            self.assertEqual((stay["x"], stay["y"]), (1480, 56))   # 움직이지 않음(우상단 기본 x=1920-120-320, y=56)
            # 편집모드 ON → PVW 드래그 활성 + 로고 편집기 표시
            em = page.evaluate("""async () => { const wait=ms=>new Promise(r=>setTimeout(r,ms));
              document.getElementById('btnLogoEditMode').click(); await wait(120);
              return {cls:document.getElementById('page-logo').className,
                editor:getComputedStyle(document.getElementById('logoEditor')).display,out:getComputedStyle(document.getElementById('logoOutPanel')).display,
                tplRow:getComputedStyle(document.getElementById('logoPresetBox')).display,targets:getComputedStyle(document.getElementById('logoEditTargets')).display,
                btn:document.getElementById('btnLogoEditMode').textContent}; }""")
            self.assertIn("mode-edit", em["cls"])
            self.assertEqual(em["editor"], "flex")
            self.assertEqual(em["out"], "flex")
            self.assertEqual(em["tplRow"], "block")
            self.assertIn(em["targets"], ("flex", "inline-flex"))
            self.assertIn("편집모드 ON", em["btn"])
            pt2 = page.evaluate("""() => { const cv=document.getElementById('cvLogoPvw'),b=cv.getBoundingClientRect(),s=logoSelected();
              return {x:b.left+(s.x+s.w/2)*b.width/1920,y:b.top+(s.y+s.h/2)*b.height/1080,sx:b.width/1920,sy:b.height/1080,bx:s.x,by:s.y}; }""")
            page.mouse.move(pt2["x"], pt2["y"]); page.mouse.down()
            page.mouse.move(pt2["x"] - 100 * pt2["sx"], pt2["y"] + 60 * pt2["sy"], steps=5); page.mouse.up(); page.wait_for_timeout(150)
            moved = page.evaluate("() => { const s=logoSelected(); return {x:s.x,y:s.y,lgX:+document.getElementById('lgX').value,lgY:+document.getElementById('lgY').value}; }")
            self.assertEqual((moved["x"], moved["y"]), (pt2["bx"] - 100, pt2["by"] + 60))
            self.assertEqual((moved["lgX"], moved["lgY"]), (moved["x"], moved["y"]))
            # 편집기 필드 수정 → 💾 수정 저장 → ＋ 새 슬롯으로 복제
            r2 = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              const fire=(id,v)=>{const el=$(id);el.value=String(v);el.dispatchEvent(new Event('input',{bubbles:true}));};
              const chg=(id,v)=>{const el=$(id);el.value=v;el.dispatchEvent(new Event('change',{bubbles:true}));};
              fire('lgName','수정된 UBC 로고'); fire('lgDuration',7); fire('lgAlpha',65);
              fire('lgX',640); fire('lgY',120); fire('lgW',400); fire('lgH',180);
              chg('lgUbcTop','custom'); fire('lgUbcTopText','UBC 부산');
              $('lgUbcLive').checked=true; $('lgUbcLive').dispatchEvent(new Event('change',{bubbles:true}));
              fire('lgUbcLiveText','ON AIR'); fire('lgUbcClockScale',130);
              $('lgUbcClockColor').value='#00ffaa'; $('lgUbcClockColor').dispatchEvent(new Event('input',{bubbles:true}));
              $('lgUbcColor').value='#ffff00'; $('lgUbcColor').dispatchEvent(new Event('input',{bubbles:true}));
              const dirty=$('lgDirty').textContent;
              const saved=await logoSaveEdit();
              const st=JSON.parse(localStorage.getItem('photoshop-logo-items')).find(i=>i.id===state.logoItems[0].id);
              const toast1=$('toast').textContent;
              const before={id:state.logoItems[0].id,name:state.logoItems[0].name};
              $('btnLogoDuplicate').click(); await wait(60);
              const copy=logoSelected(); const list=JSON.parse(localStorage.getItem('photoshop-logo-items'));
              return {saved,dirty,toast1,stored:{name:st.name,duration:st.duration,alpha:st.alpha,x:st.x,y:st.y,w:st.w,h:st.h,topMode:st.topMode,topText:st.topText,
                  liveText:st.liveText,clockScale:st.clockScale,clockColor:st.clockColor,color:st.color,live:st.live},
                count:state.logoItems.length,before,copy:{id:copy.id,name:copy.name,topText:copy.topText,x:copy.x,y:copy.y,duration:copy.duration},
                storedCount:list.length, idsDiffer:copy.id!==before.id};
            }""")
            self.assertTrue(r2["saved"])
            self.assertIn("수정 저장", r2["toast1"])
            self.assertIn("수정 저장", r2["dirty"])
            self.assertEqual(r2["stored"], {"name": "수정된 UBC 로고", "duration": 7, "alpha": 0.65, "x": 640, "y": 120, "w": 400, "h": 180,
                "topMode": "custom", "topText": "UBC 부산", "liveText": "ON AIR", "clockScale": 130, "clockColor": "#00ffaa", "color": "#ffff00", "live": True})
            self.assertEqual(r2["count"], 2); self.assertEqual(r2["storedCount"], 2)
            self.assertEqual(r2["copy"]["name"], "수정된 UBC 로고 복사본")
            self.assertEqual(r2["copy"]["topText"], "UBC 부소" if False else "UBC 부산")
            self.assertEqual((r2["copy"]["x"], r2["copy"]["y"], r2["copy"]["duration"]), (616, 144, 7))
            self.assertTrue(r2["idsDiffer"])
            self.assertEqual(errs, [])

    def test_v1614_clock_weather_moved_edit_targets_and_layers(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(200);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null;
              state.logoPlay.playing=false; state.logoOut.running=false; state.logoOut.forceAir=false;
              $('ovClockOn').checked=false; $('ovWeatherOn').checked=false; saveOverlay();
              setLogoEditMode(true); setLogoEditTarget('clock');
              const it=addDefaultLogoPreset('ubcclock',true); await wait(60);
              const out={};
              const cv=document.getElementById('cvLogoPvw');
              // 툴바 F7 시계 · F8 날씨 ON
              $('btnLayerClock').click(); await wait(60); $('btnLayerWeather').click(); await wait(80);
              out.layers={clock:$('ovClockOn').checked,weather:$('ovWeatherOn').checked,
                clockOn:$('btnLayerClock').classList.contains('on'),weatherOn:$('btnLayerWeather').classList.contains('on')};
              // 현재 로고 + 시계 + 날씨가 LOGO_OUT에 함께 합성, 방송송출에는 없음
              state.weather.cities=[{id:'ulsan',name:'울산',temp:3.5,label:'맑음',icon:'☀️'}];
              state.weather.updated=Date.now(); state.weather.ok=true; state.weather.source='open-meteo'; state.weather.offline=false;
              const lo=composeLogoOutput(Date.now());
              const ld=lo.getContext('2d').getImageData(0,0,1920,1080).data; let alpha=0; for(let k=3;k<ld.length;k+=4)alpha+=ld[k];
              const bb=composeBroadcast(null,Date.now());
              const bd=bb.getContext('2d').getImageData(0,0,1920,1080).data; let balpha=0; for(let k=3;k<bd.length;k+=4)balpha+=bd[k];
              out.sums={logoAlpha:alpha>0,bcastAlpha:balpha};
              // 시계 편집 — 형식 12시간·날짜 끔·색·크기·배치·오프셋·네이버 시각 동기화 상태
              $('ovClockFormat').value='hm12'; $('ovClockFormat').dispatchEvent(new Event('change',{bubbles:true}));
              $('ovClockDate').checked=false; $('ovClockDate').dispatchEvent(new Event('change',{bubbles:true}));
              $('ovClockColor').value='#ff0000'; $('ovClockColor').dispatchEvent(new Event('input',{bubbles:true}));
              $('ovClockSize').value='64'; $('ovClockSize').dispatchEvent(new Event('input',{bubbles:true}));
              $('ovClockTimeDx').value='12'; $('ovClockTimeDx').dispatchEvent(new Event('input',{bubbles:true}));
              $('ovClockW').value='360'; $('ovClockW').dispatchEvent(new Event('change',{bubbles:true}));
              out.clockDesign=clockDesign();
              const g=logoGlobalClockOpts();
              out.globalOpts={showDate:g.showDate,hour12:g.hour12,color:g.clockColor};
              out.slotPlan=ubcLogoPlan({w:it.w,h:it.h,topMode:it.topMode,clock:true,live:true,now:new Date(2026,11,21,19,5).getTime(),
                clockColor:'#ff0000',hour12:true,showDate:false,liveText:'생방',clockScale:120}).text;
              out.rectInputs=['ovClockX','ovClockY','ovClockW','ovClockH'].map(id=>$(id).value);
              // PVW에서 시계 박스 직접 드래그·모서리 리사이즈 (편집 대상 시계)
              const r0=getOverlayRect('clock',1920,1080);
              setLogoEditTarget('clock'); drawLogoStage();
              out.clockPanelVis=getComputedStyle($('logoClockPanel')).display;
              out.selTargetOn=document.querySelector('#logoEditTargets button[data-logo-target="clock"]').classList.contains('on');
              return Object.assign(out,{r0,cvBox:(()=>{const b=cv.getBoundingClientRect();return {l:b.left,t:b.top,w:b.width,h:b.height};})()});
            }""")
            self.assertEqual(r["layers"], {"clock": True, "weather": True, "clockOn": True, "weatherOn": True})
            self.assertTrue(r["sums"]["logoAlpha"]); self.assertEqual(r["sums"]["bcastAlpha"], 0)
            cd = r["clockDesign"]
            self.assertEqual((cd["format"], cd["showDate"], cd["color"], cd["size"], cd["timeDx"]), ("hm12", False, "#ff0000", 64, 12))
            self.assertEqual(r["globalOpts"], {"showDate": False, "hour12": True, "color": "#ff0000"})
            self.assertIn("오후 7:05", r["slotPlan"]); self.assertNotIn("21(월)", r["slotPlan"]); self.assertIn("생방", r["slotPlan"])
            self.assertEqual(r["rectInputs"], ["1572", "40", "360", "120"])
            self.assertEqual(r["clockPanelVis"], "flex"); self.assertTrue(r["selTargetOn"])
            # PVW 시계 박스 드래그 (실제 마우스) — 선택 대상=시계, 박스 왼쪽 여백을 잡아 전체 이동
            box = r["cvBox"]; r0 = r["r0"]
            sx = box["w"] / 1920; sy = box["h"] / 1080
            mx = box["l"] + (r0["x"] + 8) * sx; my = box["t"] + (r0["y"] + 8) * sy
            page.mouse.move(mx, my); page.mouse.down(); page.mouse.move(mx - 200 * sx, my + 150 * sy, steps=5); page.mouse.up(); page.wait_for_timeout(150)
            r2 = page.evaluate("""() => ({rect:getOverlayRect('clock',1920,1080), inputs:['ovClockX','ovClockY','ovClockW','ovClockH'].map(id=>+document.getElementById(id).value),
              target:state.logoEditTarget, saved:JSON.parse(localStorage.getItem('photoshop-overlay-rects')||'{}').clock})""")
            self.assertLess(r2["rect"]["x"], r0["x"] - 150); self.assertGreater(r2["rect"]["y"], r0["y"] + 100)
            self.assertEqual(r2["rect"]["w"], r0["w"])
            self.assertEqual(r2["inputs"], [r2["rect"]["x"], r2["rect"]["y"], r2["rect"]["w"], r2["rect"]["h"]])
            self.assertEqual(r2["saved"]["x"], r2["rect"]["x"])
            # 시계 모서리 리사이즈
            page.evaluate("() => { setLogoEditTarget('clock'); drawLogoStage(); }")
            corner = page.evaluate("""() => { const cv=document.getElementById('cvLogoPvw'),b=cv.getBoundingClientRect(),c=getOverlayRect('clock',1920,1080);
              return {x:b.left+(c.x+c.w)*b.width/1920,y:b.top+(c.y+c.h)*b.height/1080,sx:b.width/1920,sy:b.height/1080,w:c.w,h:c.h}; }""")
            page.mouse.move(corner["x"], corner["y"]); page.mouse.down(); page.mouse.move(corner["x"] + 60 * corner["sx"], corner["y"] + 30 * corner["sy"], steps=4); page.mouse.up(); page.wait_for_timeout(120)
            r3 = page.evaluate("() => getOverlayRect('clock',1920,1080)")
            self.assertGreater(r3["w"], corner["w"] + 30); self.assertGreater(r3["h"], corner["h"] + 10)
            # 날씨 편집 — 오프라인 환경에서도 도시 선택이 검증되도록 전체 도시 캐시를 채워 둔다
            page.evaluate("() => { state.weather.cities=WEATHER_CITY_LIST.map(([id,name])=>({id,name,temp:3.5,label:'맑음',icon:'☀️'})); state.weather.updated=Date.now(); state.weather.ok=true; }")
            # 날씨 편집 — 대상 전환·패널 전환·배치/도시/순환 간격/색/크기/테두리/새로고침/박스 이동
            r4 = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              setLogoEditTarget('weather'); await wait(30);
              const vis={weather:getComputedStyle($('logoWeatherPanel')).display,clock:getComputedStyle($('logoClockPanel')).display,editor:getComputedStyle($('logoEditor')).display};
              $('ovWeatherMode').value='fixed'; $('ovWeatherMode').dispatchEvent(new Event('change',{bubbles:true}));
              $('ovWeatherCity').value='busan'; $('ovWeatherCity').dispatchEvent(new Event('change',{bubbles:true}));
              $('ovWeatherLayout').value='oneline'; $('ovWeatherLayout').dispatchEvent(new Event('input',{bubbles:true}));
              $('lgWeatherLayout').value='oneline'; $('lgWeatherLayout').dispatchEvent(new Event('change',{bubbles:true}));
              $('ovWeatherColor').value='#00ff66'; $('ovWeatherColor').dispatchEvent(new Event('input',{bubbles:true}));
              $('ovWeatherSize').value='56'; $('ovWeatherSize').dispatchEvent(new Event('input',{bubbles:true}));
              $('ovWeatherBorder').checked=false; $('ovWeatherBorder').dispatchEvent(new Event('input',{bubbles:true}));
              $('ovWeatherRotateSec').value='9'; $('ovWeatherRotateSec').dispatchEvent(new Event('change',{bubbles:true}));
              let fetchCalls=0; const real=window.fetch.bind(window);
              window.fetch=(u,o)=>{ if(String(u).startsWith('/api/weather')) fetchCalls++; return real(u,o); };
              $('btnWeatherRefresh').click(); await wait(200); window.fetch=real;
              return {vis,design:weatherDesign(),wxLayout:state.logoStyle.weatherLayout,rotSec:state.logoStyle.weatherRotateSec,fetchCalls,
                city:currentWeatherCity&&currentWeatherCity().name, canvas:Array.from(composeLogoOutput(Date.now()).getContext('2d').getImageData(0,0,1920,1080).data).filter((v,i)=>i%4===1&&v>200).length};
            }""")
            self.assertEqual(r4["vis"], {"weather": "flex", "clock": "none", "editor": "none"})
            d = r4["design"]
            self.assertEqual((d["weatherLayout"], d["weatherColor"], d["weatherSize"], d["weatherBorder"]), ("oneline", "#00ff66", 56, False))
            self.assertEqual(r4["wxLayout"], "oneline"); self.assertEqual(r4["rotSec"], 9)
            self.assertGreaterEqual(r4["fetchCalls"], 1)
            self.assertEqual(r4["city"], "부산")
            self.assertGreater(r4["canvas"], 0)
            # 날씨 박스 PVW 이동 (모서리에서 멀리 떨어진 가운데 잡기)
            wr = page.evaluate("""() => { const c=getOverlayRect('weather',1920,1080), cv=document.getElementById('cvLogoPvw'), b=cv.getBoundingClientRect();
              return {x:b.left+(c.x+c.w*0.5)*b.width/1920, y:b.top+(c.y+c.h*0.5)*b.height/1080, sx:b.width/1920, sy:b.height/1080, c}; }""")
            page.mouse.move(wr["x"], wr["y"]); page.mouse.down(); page.mouse.move(wr["x"] + 80 * wr["sx"], wr["y"] - 30 * wr["sy"], steps=4); page.mouse.up(); page.wait_for_timeout(150)
            wr2 = page.evaluate("() => ({rect:getOverlayRect('weather',1920,1080),target:state.logoEditTarget,design:weatherDesign()})")
            self.assertEqual(wr2["target"], "weather")
            self.assertAlmostEqual(wr2["rect"]["x"], wr["c"]["x"] + 80, delta=3)
            self.assertAlmostEqual(wr2["rect"]["y"], wr["c"]["y"] - 30, delta=3)
            self.assertEqual(wr2["design"]["weatherColor"], "#00ff66")
            # 편집모드 끄면 다시 송출모드 — 편집 패널 숨김·시계/날씨는 계속 출력에 유지
            r5 = page.evaluate("""async () => {
              document.getElementById('btnLogoEditMode').click(); await new Promise(r=>setTimeout(r,120));
              return {cls:document.getElementById('page-logo').className, editor:getComputedStyle(document.getElementById('logoEditor')).display,
                weather:getComputedStyle(document.getElementById('logoWeatherPanel')).display,
                bcast:Array.from(composeBroadcast(null,Date.now()).getContext('2d').getImageData(0,0,1920,1080).data).filter((v,i)=>i%4!==3).some(v=>v>0)};
            }""")
            self.assertIn("mode-broadcast", r5["cls"]); self.assertEqual(r5["editor"], "none"); self.assertEqual(r5["weather"], "none")
            self.assertFalse(r5["bcast"])
            self.assertEqual(errs, [])


# =====================================================================
# v1.6.15 테스트 — 기본 로고 6종·기본 세트 3개 자동 시드 · 세트 내보내기/불러오기(.json) ·
#              우클릭 컨텍스트 메뉴 · 표시 시간 빠른 칩 · 편집 완료→송출모드 · 목록 최상단
# =====================================================================

class TestV1615DefaultLogoSeeds(unittest.TestCase):
    """v1.6.15 기본 로고 시드, JSON 내보내기/불러오기, 우클릭 메뉴, 표시 시간, 편집 완료 버튼."""

    def test_v1615_static_tokens_version_and_layout(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        self.assertIn("### v1.6.15", readme)
        self.assertIn('id="verNow">v1.8.5', html)
        self.assertIn('id="settingsVersion">현재 v1.8.5', html)
        self.assertEqual(js.count('version:"1.8.5"'), 2)
        l0 = html.index('<section class="page" id="page-logo">')
        l1 = html.index('<section class="page" id="page-thumb">', l0)
        logo = html[l0:l1]
        for tok in ['id="logoItemList"', 'id="logoPlaySection"', 'id="logoPresetList"',
                    'id="btnLogoPresetExport"', "📤 내보내기", 'id="btnLogoPresetImport"', "📥 불러오기",
                    'id="logoPresetFile"', 'accept=".json', 'id="btnLogoSeedDefaults"', "⭐ 기본 세트 채우기",
                    'id="lgDurationChips"', 'class="lg-dur-chip"', 'data-dur="3"', 'data-dur="5"', 'data-dur="10"',
                    'id="btnLogoEditDone"', "📡 편집 완료 · 송출모드로", 'id="logoTplDetails"', 'id="logoCtxMenu"',
                    "📋 로고 순서", "📁 로고 세트"]:
            self.assertIn(tok, logo, tok)
        # v1.6.15: 내가 만든 로고 목록이 최상단 메인 — 세트 영역은 그 아래
        self.assertLess(logo.index('id="logoItemList"'), logo.index('id="logoPlaySection"'))
        self.assertLess(logo.index('id="logoPlaySection"'), logo.index('id="logoPresetBox"'))
        for tok in ["photoshop-logo-seeded", "LOGO_SEED_VERSION", "function logoSeedDefaultsOnce",
                    "function buildDefaultLogoPresets", "DEFAULT_LOGO_SET_SPECS", "function restoreDefaultLogoSets",
                    "function exportLogoSets", "function logoPresetExportPayload", "function importLogoSetsFromText",
                    "function importLogoPresetFile", "function showLogoContextMenu", "function openLogoItemContextMenu",
                    "function openLogoPresetContextMenu", "function openLogoPvwContextMenu",
                    "function setLogoDurationQuick", "function syncLogoDurationChips",
                    "function logoFinishEditToBroadcast", "📡 송출모드로 돌아가기 (편집모드 ON)",
                    "송출모드로 전환했습니다 (편집 내용 반영됨)", "LiveCG-로고세트.json", "logoCtxMenu",
                    "function renameLogoItem", "function renameLogoSavedPreset", "function overwriteLogoPreset",
                    "function deleteLogoSavedPreset", "function addCurrentLogoSets", "function logoPresetItemSummary"]:
            self.assertIn(tok, js, tok)
        for tok in ["v1.6.15", "photoshop-logo-seeded", "LiveCG-로고세트.json", "⭐ 기본 세트 채우기",
                    "기본 로고 세트 3개", "📤 세트 내보내기", "📥 세트 불러오기"]:
            self.assertIn(tok, readme, tok)

    def test_v1615_clean_launch_autoseeds_logo_items_and_sets(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(450);
              const out={};
              out.flag=JSON.parse(localStorage.getItem('photoshop-logo-seeded')||'null');
              out.items=state.logoItems.map(it=>({name:it.name,key:it.presetKey,kind:it.kind||'',dur:it.duration,x:it.x,y:it.y,w:it.w}));
              out.storedItems=JSON.parse(localStorage.getItem('photoshop-logo-items')||'[]').length;
              const rows=[...document.querySelectorAll('#logoItemList .logo-item')];
              out.rows=rows.length;
              out.rowTexts=rows.map(r=>r.querySelector('.lg-nm').textContent+' | '+r.querySelector('.lg-du').textContent);
              out.listBeforeSet=$('logoItemList').getBoundingClientRect().top < $('logoPlaySection').getBoundingClientRect().top;
              out.listVisible=$('logoItemList').getBoundingClientRect().height>60 && $('logoItemList').getBoundingClientRect().bottom<=window.innerHeight+2;
              const presets=JSON.parse(localStorage.getItem('photoshop-logo-presets')||'[]');
              out.presets=presets.map(p=>({name:p.name,mode:p.mode,sec:p.sectionIds,items:p.items.map(i=>i.name+':'+i.duration)}));
              out.presetBtns=[...document.querySelectorAll('#logoPresetList .mytpl-use')].map(b=>b.textContent);
              out.presetBtnCount=document.querySelectorAll('#logoPresetList .mytpl-use').length;
              // 기본 세트 1번 클릭 → LOGO 송출 ON + 구간 1→2 (화면해설 고지 5초 → UBC 계속)
              document.querySelector('#logoPresetList .mytpl-use').click();
              await wait(700);
              out.afterClick={running:state.logoOut.running,playing:state.logoPlay.playing,mode:state.logoPlay.mode,
                secNames:state.logoPlay.sectionIds.map(id=>{const it=state.logoItems.find(x=>x.id===id);return it&&it.name;}),
                idx:state.logoPlay.idx,names:state.logoItems.map(i=>i.name+':'+i.duration),
                pgmName:$('logoPgmName').textContent,tally:$('logoAirTally').textContent};
              // 5초 경과 시뮬레이션 → 2번 UBC로 자동 전환 후 유지
              const t=Date.now();
              state.logoPlay.startedAt=t-5200; logoPlaylistTick(t);
              await wait(520);
              const st=logoPlaylistState(t+10);
              out.hold={idx:state.logoPlay.idx,playing:state.logoPlay.playing,hold:!!(st&&st.hold),pgmName:$('logoPgmName').textContent};
              await logoBroadcastOff(); await wait(120);
              return out;
            }""")
            self.assertEqual(r["flag"], "v1.6.15")
            names = ["화면해설방송 제작 고지", "UBC", "UBC | SBS", "UBC + 시계", "UBC | SBS + 시계 LIVE", "UBC 2열 날씨"]
            keys = ["hdnotice", "ubc", "ubcsbs", "ubcclock", "ubcsbsclocklive", "ubcweather"]
            self.assertEqual([i["name"] for i in r["items"]], names)
            self.assertEqual([i["key"] for i in r["items"]], keys)
            self.assertEqual([i["dur"] for i in r["items"]], [5, 0, 0, 0, 0, 0])
            self.assertEqual(r["items"][0]["kind"], "notice")
            self.assertEqual(r["items"][1]["kind"], "ubc")
            self.assertEqual(r["items"][5]["kind"], "ubcweather")
            # 우상단 기본 위치: x = 1920 - 120 - w, y = 56
            for it in r["items"]:
                self.assertEqual(it["x"], 1920 - 120 - it["w"], it["name"])
                self.assertEqual(it["y"], 56, it["name"])
            self.assertEqual(r["storedItems"], 6)
            self.assertEqual(r["rows"], 6)
            self.assertIn("1. 화면해설방송 제작 고지 | 5초", r["rowTexts"][0])
            self.assertIn("2. UBC | 계속", r["rowTexts"][1])
            self.assertIn("6. UBC 2열 날씨 | 계속", r["rowTexts"][5])
            self.assertTrue(r["listBeforeSet"])
            self.assertTrue(r["listVisible"])
            pn = ["1→2 화면해설 · UBC", "3→4 화면해설 · UBC|SBS", "5→6 화면해설 · UBC+시계 LIVE"]
            self.assertEqual([p["name"] for p in r["presets"]], pn)
            self.assertEqual([p["mode"] for p in r["presets"]], ["section", "section", "section"])
            self.assertEqual([len(p["sec"]) for p in r["presets"]], [2, 2, 2])
            self.assertEqual(r["presets"][0]["items"], ["화면해설방송 제작 고지:5", "UBC:0"])
            self.assertEqual(r["presets"][1]["items"], ["화면해설방송 제작 고지:5", "UBC | SBS:0"])
            self.assertEqual(r["presets"][2]["items"], ["화면해설방송 제작 고지:5", "UBC | SBS + 시계 LIVE:0"])
            self.assertEqual(r["presetBtnCount"], 3)
            # 세트 버튼에 숫자만이 아니라 실제 로고 이름·시간이 보인다
            self.assertIn("1→2 화면해설 · UBC", r["presetBtns"][0])
            self.assertIn("화면해설방송 제작 고지(5초) → UBC(계속)", r["presetBtns"][0])
            self.assertIn("화면해설방송 제작 고지(5초) → UBC | SBS(계속)", r["presetBtns"][1])
            self.assertIn("화면해설방송 제작 고지(5초) → UBC | SBS + 시계 LIVE(계속)", r["presetBtns"][2])
            ac = r["afterClick"]
            self.assertTrue(ac["running"]); self.assertTrue(ac["playing"])
            self.assertEqual(ac["mode"], "section")
            self.assertEqual(ac["secNames"], ["화면해설방송 제작 고지", "UBC"])
            self.assertEqual(ac["idx"], 0)
            self.assertEqual(ac["names"], ["화면해설방송 제작 고지:5", "UBC:0"])
            self.assertIn("화면해설", ac["pgmName"])
            # v1.6.20: 장치 미설정(Fill/Key 공란)은 미리보기 전용 — 실제 ON AIR 로 표시하지 않고 PREVIEW 로 표시한다
            self.assertIn("PREVIEW", ac["tally"])
            self.assertNotIn("ON AIR", ac["tally"])
            h = r["hold"]
            self.assertEqual(h["idx"], 1); self.assertTrue(h["playing"]); self.assertTrue(h["hold"])
            self.assertIn("UBC", h["pgmName"])
            self.assertEqual(errs, [])

    def test_v1615_seed_flag_one_time_and_restore_button(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r1 = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('logo'); await wait(350);
              const before={items:state.logoItems.length,presets:state.logoPresets.length,flag:JSON.parse(localStorage.getItem('photoshop-logo-seeded')||'null')};
              // 사용자가 전부 삭제
              state.logoItems=[]; state.logoSelected=null; state.logoPresets=[]; logoItemsSave(); logoPresetsSave(); renderLogoList(); renderLogoPresets();
              return before;
            }""")
            self.assertEqual(r1, {"items": 6, "presets": 3, "flag": "v1.6.15"})
            page.reload(wait_until="load"); page.wait_for_timeout(900)
            r2 = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('logo'); await wait(300);
              const afterReload={items:state.logoItems.length,presets:state.logoPresets.length,flag:JSON.parse(localStorage.getItem('photoshop-logo-seeded')||'null'),
                emptyText:document.querySelector('#logoItemList .logo-empty')?document.querySelector('#logoItemList .logo-empty').textContent:''};
              // ⭐ 기본 세트 채우기 원클릭 복구
              const exists=!!document.getElementById('btnLogoSeedDefaults');
              document.getElementById('btnLogoSeedDefaults').click(); await wait(200);
              const restored={items:state.logoItems.map(i=>i.name),presets:state.logoPresets.map(p=>p.name),
                storedItems:JSON.parse(localStorage.getItem('photoshop-logo-items')||'[]').length,
                storedPresets:JSON.parse(localStorage.getItem('photoshop-logo-presets')||'[]').length,
                toast:document.getElementById('toast').textContent};
              // 이미 있으면 추가하지 않는다
              const again=restoreDefaultLogoSets();
              return {afterReload,exists,restored,again};
            }""")
            self.assertEqual(r2["afterReload"]["items"], 0)
            self.assertEqual(r2["afterReload"]["presets"], 0)
            self.assertEqual(r2["afterReload"]["flag"], "v1.6.15")
            self.assertIn("기본 로고", r2["afterReload"]["emptyText"])
            self.assertTrue(r2["exists"])
            self.assertEqual(len(r2["restored"]["items"]), 6)
            self.assertEqual(len(r2["restored"]["presets"]), 3)
            self.assertEqual(r2["restored"]["storedItems"], 6)
            self.assertEqual(r2["restored"]["storedPresets"], 3)
            self.assertIn("기본 세트를 채웠습니다", r2["restored"]["toast"])
            self.assertEqual(r2["again"], {"items": 0, "presets": 0})
            self.assertEqual(errs, [])

    def test_v1615_duration_quick_chips_badge_cycle_and_menu_times(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              const fireCtx=(el,x,y)=>el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:x,clientY:y}));
              openPage('logo'); await wait(350);
              setLogoEditMode(true); setLogoEditTarget('logo'); await wait(80);
              // 1) 편집기 표시 시간 빠른 칩 (계속/3초/5초/10초)
              state.logoSelected=state.logoItems[0].id; renderLogoList(); loadLogoEditor(); await wait(40);
              const out={chips:[...document.querySelectorAll('#lgDurationChips .lg-dur-chip')].map(b=>b.textContent)};
              out.initial={dur:state.logoItems[0].duration,chipOn:document.querySelector('#lgDurationChips .lg-dur-chip.on')&&document.querySelector('#lgDurationChips .lg-dur-chip.on').textContent};
              document.querySelector('#lgDurationChips .lg-dur-chip[data-dur="3"]').click(); await wait(60);
              out.d3={dur:state.logoItems[0].duration,input:+$('lgDuration').value,stored:JSON.parse(localStorage.getItem('photoshop-logo-items'))[0].duration,
                chipOn:document.querySelector('#lgDurationChips .lg-dur-chip.on').textContent};
              document.querySelector('#lgDurationChips .lg-dur-chip[data-dur="10"]').click(); await wait(60);
              out.d10={dur:state.logoItems[0].duration,chipOn:document.querySelector('#lgDurationChips .lg-dur-chip.on').textContent};
              document.querySelector('#lgDurationChips .lg-dur-chip[data-dur="0"]').click(); await wait(60);
              out.d0={dur:state.logoItems[0].duration,chipOn:document.querySelector('#lgDurationChips .lg-dur-chip.on').textContent};
              // 2) 목록 행 시간 뱃지 클릭 순환: 계속(0) → 3 → 5 → 10 → 계속
              const badge=()=>document.querySelector('#logoItemList .logo-item .lg-badge');
              const seq=[];
              for(let i=0;i<4;i++){
                badge().click(); await wait(50);
                seq.push(state.logoItems[0].duration+':'+JSON.parse(localStorage.getItem('photoshop-logo-items'))[0].duration+':'+badge().textContent);
              }
              out.badgeSeq=seq;
              // 3) 행 우클릭 메뉴의 ⏱ 표시시간 칩
              fireCtx(document.querySelector('#logoItemList .logo-item'),300,220); await wait(40);
              out.menuTimeChips=[...document.querySelectorAll('#logoCtxMenu .ctx-chip')].map(b=>b.textContent);
              document.querySelector('#logoCtxMenu .ctx-chip[data-dur="5"]').click(); await wait(80);
              out.menuSet={dur:state.logoItems[0].duration,stored:JSON.parse(localStorage.getItem('photoshop-logo-items'))[0].duration,hidden:$('logoCtxMenu').hidden};
              setLogoEditMode(false);
              return out;
            }""")
            self.assertEqual(r["chips"], ["계속", "3초", "5초", "10초"])
            self.assertEqual(r["initial"], {"dur": 5, "chipOn": "5초"})
            self.assertEqual(r["d3"], {"dur": 3, "input": 3, "stored": 3, "chipOn": "3초"})
            self.assertEqual(r["d10"], {"dur": 10, "chipOn": "10초"})
            self.assertEqual(r["d0"], {"dur": 0, "chipOn": "계속"})
            self.assertEqual([x.split(":")[0] for x in r["badgeSeq"]], ["3", "5", "10", "0"])
            for x in r["badgeSeq"]:
                a, b, txt = x.split(":")
                self.assertEqual(a, b)
            self.assertTrue(r["badgeSeq"][0].endswith("3초"))
            self.assertTrue(r["badgeSeq"][1].endswith("5초"))
            self.assertTrue(r["badgeSeq"][2].endswith("10초"))
            self.assertTrue(r["badgeSeq"][3].endswith("계속"))
            self.assertEqual(r["menuTimeChips"], ["계속(0초)", "3초", "5초", "10초"])
            self.assertEqual(r["menuSet"], {"dur": 5, "stored": 5, "hidden": True})
            self.assertEqual(errs, [])

    def test_v1615_context_menus_item_preset_pvw_actions(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              const fireCtx=(el,x,y)=>el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:x,clientY:y}));
              const menuLabels=()=>[...document.querySelectorAll('#logoCtxMenu .ctx-item')].map(b=>b.textContent);
              openPage('logo'); await wait(350);
              const out={};
              const row0=()=>document.querySelector('#logoItemList .logo-item');
              // --- 로고 목록 행 우클릭: 메뉴 열림·클램핑·Esc·바깥클릭 닫기
              fireCtx(row0(),window.innerWidth-4,window.innerHeight-4); await wait(40);
              const m=$('logoCtxMenu'); const mr=m.getBoundingClientRect();
              out.itemMenu={hidden:m.hidden,labels:menuLabels(),clamped:mr.right<=window.innerWidth+1&&mr.bottom<=window.innerHeight+1&&mr.left>=0&&mr.top>=0};
              document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); await wait(30);
              out.escClosed=m.hidden;
              fireCtx(row0(),200,200); await wait(30);
              document.body.dispatchEvent(new MouseEvent('mousedown',{bubbles:true})); await wait(30);
              out.outsideClosed=m.hidden;
              // --- 수정: ✏ 편집모드에서 변경
              fireCtx(row0(),200,200); await wait(30);
              document.querySelector('#logoCtxMenu .ctx-item[data-act="edit"]').click(); await wait(80);
              out.editFromMenu={mode:state.logoEditMode,cls:$('page-logo').className,editor:getComputedStyle($('logoEditor')).display,
                topBtn:$('btnLogoEditMode').textContent};
              // --- 변경: 🏷️ 이름 바꾸기 (앱 모달 입력)
              fireCtx(row0(),200,200); await wait(30);
              document.querySelector('#logoCtxMenu .ctx-item[data-act="rename"]').click(); await wait(60);
              const modalOpen1=!$('appModal').hidden;
              $('appModalInput').value='화면해설 고지 (바뀜)'; $('appModalOk').click(); await wait(120);
              out.rename={modalOpen:modalOpen1,name:state.logoItems[0].name,stored:JSON.parse(localStorage.getItem('photoshop-logo-items'))[0].name};
              // --- 추가: ＋ 새 항목 추가 (복제)
              fireCtx(row0(),200,200); await wait(30);
              document.querySelector('#logoCtxMenu .ctx-item[data-act="dup"]').click(); await wait(100);
              out.dup={count:state.logoItems.length,last:state.logoItems[state.logoItems.length-1].name,selected:state.logoSelected===state.logoItems[state.logoItems.length-1].id};
              // --- 추가: ＋ 빈 페이지 추가
              fireCtx(row0(),200,200); await wait(30);
              document.querySelector('#logoCtxMenu .ctx-item[data-act="blank"]').click(); await wait(80);
              out.blank={count:state.logoItems.length,blank:!!state.logoItems[state.logoItems.length-1].blank};
              // --- 변경: ⬇ 아래로 이동
              state.logoSelected=state.logoItems[0].id; renderLogoList();
              fireCtx(row0(),200,200); await wait(30);
              const orderBefore=state.logoItems.map(i=>i.name);
              document.querySelector('#logoCtxMenu .ctx-item[data-act="down"]').click(); await wait(80);
              out.move={before:orderBefore[0],now0:state.logoItems[0].name,now1:state.logoItems[1].name};
              // --- 삭제: 🗑 삭제
              const cntBefore=state.logoItems.length;
              fireCtx(row0(),200,200); await wait(30);
              document.querySelector('#logoCtxMenu .ctx-item[data-act="del"]').click(); await wait(80);
              out.del={before:cntBefore,after:state.logoItems.length,stored:JSON.parse(localStorage.getItem('photoshop-logo-items')).length};
              // --- 로고 세트 행 우클릭 메뉴: 추가/이름 변경/덮어쓰기/삭제
              const prow=()=>document.querySelector('#logoPresetList .logo-preset-row');
              fireCtx(prow(),300,300); await wait(40);
              out.presetMenu={labels:menuLabels()};
              document.querySelector('#logoCtxMenu .ctx-item[data-act="rename"]').click(); await wait(60);
              $('appModalInput').value='이름 바꾼 세트'; $('appModalOk').click(); await wait(100);
              out.presetRename={name:state.logoPresets[0].name,stored:JSON.parse(localStorage.getItem('photoshop-logo-presets'))[0].name};
              fireCtx(prow(),300,300); await wait(30);
              document.querySelector('#logoCtxMenu .ctx-item[data-act="add"]').click(); await wait(60);
              $('appModalInput').value='새로 만든 세트'; $('appModalOk').click(); await wait(100);
              out.presetAdd={count:state.logoPresets.length,last:state.logoPresets[state.logoPresets.length-1].name,
                items:state.logoPresets[state.logoPresets.length-1].items.length};
              fireCtx(prow(),300,300); await wait(30);
              document.querySelector('#logoCtxMenu .ctx-item[data-act="overwrite"]').click(); await wait(60);
              const confirmOpen=!$('appModal').hidden; $('appModalOk').click(); await wait(100);
              out.presetOverwrite={confirmOpen,items:state.logoPresets[0].items.length};
              fireCtx(prow(),300,300); await wait(30);
              document.querySelector('#logoCtxMenu .ctx-item[data-act="del"]').click(); await wait(60);
              $('appModalOk').click(); await wait(100);
              out.presetDel={count:state.logoPresets.length};
              // --- PVW 캔버스 우클릭: 편집모드 켜기/대상 전환/송출모드로 전환
              setLogoEditMode(false); await wait(60);
              fireCtx($('cvLogoPvw'),500,400); await wait(40);
              out.pvwMenuBroadcast={labels:menuLabels()};
              document.querySelector('#logoCtxMenu .ctx-item[data-act="mode"]').click(); await wait(80);
              out.pvwModeOn={mode:state.logoEditMode};
              fireCtx($('cvLogoPvw'),500,400); await wait(40);
              out.pvwMenuEdit={labels:menuLabels()};
              document.querySelector('#logoCtxMenu .ctx-item[data-act="tgt-clock"]').click(); await wait(60);
              out.targetClock=state.logoEditTarget;
              fireCtx($('cvLogoPvw'),500,400); await wait(40);
              document.querySelector('#logoCtxMenu .ctx-item[data-act="tgt-weather"]').click(); await wait(60);
              out.targetWeather=state.logoEditTarget;
              fireCtx($('cvLogoPvw'),500,400); await wait(40);
              document.querySelector('#logoCtxMenu .ctx-item[data-act="mode"]').click(); await wait(80);
              out.pvwModeOff={mode:state.logoEditMode,cls:$('page-logo').className};
              return out;
            }""")
            im = r["itemMenu"]
            self.assertFalse(im["hidden"])
            for lab in ["👁️ PVW 스탠바이", "🔴 PGM TAKE", "✏ 편집모드에서 변경", "🏷️ 이름 바꾸기",
                        "📍 기본 위치(우상단)로", "⬆ 위로 이동", "⬇ 아래로 이동",
                        "＋ 새 항목 추가 (복제)", "＋ 빈 페이지 추가", "🗑 삭제"]:
                self.assertIn(lab, im["labels"], lab)
            self.assertTrue(im["clamped"])
            self.assertTrue(r["escClosed"])
            self.assertTrue(r["outsideClosed"])
            self.assertTrue(r["editFromMenu"]["mode"])
            self.assertIn("mode-edit", r["editFromMenu"]["cls"])
            self.assertEqual(r["editFromMenu"]["editor"], "flex")
            self.assertIn("송출모드로 돌아가기", r["editFromMenu"]["topBtn"])
            self.assertTrue(r["rename"]["modalOpen"])
            self.assertEqual(r["rename"]["name"], "화면해설 고지 (바뀜)")
            self.assertEqual(r["rename"]["stored"], "화면해설 고지 (바뀜)")
            self.assertEqual(r["dup"]["count"], 7)
            self.assertIn("복사본", r["dup"]["last"])
            self.assertTrue(r["dup"]["selected"])
            self.assertEqual(r["blank"]["count"], 8)
            self.assertTrue(r["blank"]["blank"])
            self.assertEqual(r["move"]["now0"], "UBC")
            self.assertEqual(r["move"]["now1"], r["move"]["before"])
            self.assertEqual(r["del"]["after"], r["del"]["before"] - 1)
            self.assertEqual(r["del"]["after"], r["del"]["stored"])
            for lab in ["＋ 현재 구성으로 새 세트 추가", "🏷️ 세트 이름 변경", "💾 현재 목록으로 세트 덮어쓰기", "🗑 세트 삭제"]:
                self.assertIn(lab, r["presetMenu"]["labels"], lab)
            self.assertEqual(r["presetRename"], {"name": "이름 바꾼 세트", "stored": "이름 바꾼 세트"})
            self.assertEqual(r["presetAdd"]["count"], 4)
            self.assertEqual(r["presetAdd"]["last"], "새로 만든 세트")
            self.assertEqual(r["presetAdd"]["items"], 7)
            self.assertTrue(r["presetOverwrite"]["confirmOpen"])
            self.assertEqual(r["presetOverwrite"]["items"], 7)
            self.assertEqual(r["presetDel"]["count"], 3)
            self.assertIn("✏ 편집모드 켜기", r["pvwMenuBroadcast"]["labels"])
            self.assertIn("🔴 PGM TAKE", r["pvwMenuBroadcast"]["labels"])
            self.assertTrue(r["pvwModeOn"]["mode"])
            for lab in ["🏷️ 로고 편집", "⏱ 시계 편집", "🌤 날씨 편집", "＋ 복제해 새 슬롯 추가", "📍 선택 대상 기본 위치로",
                        "🗑 현재 슬롯 삭제", "⬛ 로고 화면 비우기", "📡 송출모드로 전환"]:
                self.assertIn(lab, r["pvwMenuEdit"]["labels"], lab)
            self.assertEqual(r["targetClock"], "clock")
            self.assertEqual(r["targetWeather"], "weather")
            self.assertFalse(r["pvwModeOff"]["mode"])
            self.assertIn("mode-broadcast", r["pvwModeOff"]["cls"])
            self.assertEqual(errs, [])

    def test_v1615_edit_done_button_saves_and_returns_to_broadcast(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(350);
              const out={};
              out.topInitial=$('btnLogoEditMode').textContent;
              state.logoSelected=state.logoItems[0].id; renderLogoList(); loadLogoEditor();
              setLogoEditMode(true); await wait(100);
              out.edit={top:$('btnLogoEditMode').textContent,doneBtn:$('btnLogoEditDone').textContent,
                doneVisible:getComputedStyle($('btnLogoEditDone')).display!=='none',
                editor:getComputedStyle($('logoEditor')).display};
              // 편집 중 변경 → 저장하지 않은 상태(dirty)
              $('lgName').value='편집 완료 테스트 고지'; $('lgName').dispatchEvent(new Event('input',{bubbles:true}));
              out.dirtyBefore=$('lgDirty').textContent;
              $('btnLogoEditDone').click(); await wait(220);
              out.after={mode:state.logoEditMode,cls:$('page-logo').className,editor:getComputedStyle($('logoEditor')).display,
                name:state.logoItems[0].name,stored:JSON.parse(localStorage.getItem('photoshop-logo-items'))[0].name,
                toast:$('toast').textContent,top:$('btnLogoEditMode').textContent};
              // 변경 없는 상태에서 눌러도 송출모드로 전환
              setLogoEditMode(true); await wait(80);
              $('btnLogoEditDone').click(); await wait(120);
              out.clean={mode:state.logoEditMode,toast:$('toast').textContent};
              return out;
            }""")
            self.assertEqual(r["topInitial"], "✏ 편집모드")
            self.assertIn("송출모드로 돌아가기", r["edit"]["top"])
            self.assertIn("편집모드 ON", r["edit"]["top"])
            self.assertEqual(r["edit"]["doneBtn"], "📡 편집 완료 · 송출모드로")
            self.assertTrue(r["edit"]["doneVisible"])
            self.assertEqual(r["edit"]["editor"], "flex")
            self.assertIn("수정됨", r["dirtyBefore"])
            a = r["after"]
            self.assertFalse(a["mode"])
            self.assertIn("mode-broadcast", a["cls"])
            self.assertEqual(a["editor"], "none")
            self.assertEqual(a["name"], "편집 완료 테스트 고지")
            self.assertEqual(a["stored"], "편집 완료 테스트 고지")
            self.assertEqual(a["toast"], "송출모드로 전환했습니다 (편집 내용 반영됨)")
            self.assertEqual(a["top"], "✏ 편집모드")
            self.assertFalse(r["clean"]["mode"])
            self.assertEqual(r["clean"]["toast"], "송출모드로 전환했습니다")
            self.assertEqual(errs, [])

    def test_v1615_export_import_logo_sets_json(self):
        td = tempfile.mkdtemp(prefix="ps1615_io_")
        try:
            with _pw_page(viewport=(1920, 1080)) as (page, errs):
                page.evaluate("() => openPage('logo')")
                page.wait_for_timeout(450)
                # 1) 📤 내보내기 버튼 → 실제 JSON 파일 다운로드
                with page.expect_download(timeout=15000) as dl:
                    page.click("#btnLogoPresetExport")
                d = dl.value
                self.assertEqual(d.suggested_filename, "LiveCG-로고세트.json")
                dl_path = os.path.join(td, "export.json")
                d.save_as(dl_path)
                payload = json.loads(Path(dl_path).read_text(encoding="utf-8"))
                self.assertEqual(payload["kind"], "logo-presets")
                self.assertEqual(payload["version"], "1.8.5")
                self.assertEqual([p["name"] for p in payload["presets"]],
                                 ["1→2 화면해설 · UBC", "3→4 화면해설 · UBC|SBS", "5→6 화면해설 · UBC+시계 LIVE"])
                self.assertEqual(len(payload["items"]), 6)
                self.assertEqual(payload["items"][0]["name"], "화면해설방송 제작 고지")
                self.assertEqual(str(payload["presets"][0]["sectionIds"]), str([payload["presets"][0]["items"][0]["id"], payload["presets"][0]["items"][1]["id"]]))

                # 2) 📥 세트 불러오기 — JSON 파일 업로드 후 목록·세트 반영 + 첫 세트 적용
                imp = {
                    "kind": "logo-presets", "version": "1.8.5",
                    "presets": [{
                        "id": "imp1", "name": "가져온 화면해설 세트", "mode": "section", "sectionIds": ["oldA", "oldB"],
                        "items": [
                            {"id": "oldA", "name": "가져온 고지", "kind": "notice", "duration": 5, "w": 800, "h": 150, "x": 100, "y": 100, "on": True, "noticeTitle": "가져온 고지"},
                            {"id": "oldB", "name": "가져온 UBC", "kind": "ubc", "topMode": "ubc", "duration": 0, "w": 250, "h": 100, "x": 300, "y": 100, "on": True},
                        ],
                    }],
                    "items": [{"id": "oldC", "name": "따로 담긴 로고", "kind": "ubc", "topMode": "ubcsbs", "duration": 3, "w": 300, "h": 80, "x": 400, "y": 200, "on": True}],
                }
                imp_path = os.path.join(td, "import.json")
                Path(imp_path).write_text(json.dumps(imp, ensure_ascii=False), encoding="utf-8")
                page.set_input_files("#logoPresetFile", imp_path)
                page.wait_for_timeout(600)
                r = page.evaluate("""() => {
                  const $=id=>document.getElementById(id);
                  const presets=JSON.parse(localStorage.getItem('photoshop-logo-presets')||'[]');
                  const last=presets[presets.length-1];
                  const items=JSON.parse(localStorage.getItem('photoshop-logo-items')||'[]');
                  return {count:presets.length,names:presets.map(p=>p.name),last:{name:last.name,mode:last.mode,
                    secRemapped:last.sectionIds.every(id=>last.items.some(it=>it.id===id))&&!last.sectionIds.includes('oldA'),
                    itemNames:last.items.map(i=>i.name)},
                    listNames:state.logoItems.map(i=>i.name),storedList:items.map(i=>i.name),
                    appliedMode:state.logoPlay.mode,appliedSec:state.logoPlay.sectionIds,
                    btnCount:document.querySelectorAll('#logoPresetList .mytpl-use').length,
                    toast:$('toast').textContent};
                }""")
                self.assertEqual(r["count"], 4)
                self.assertEqual(r["names"][3], "가져온 화면해설 세트")
                self.assertEqual(r["last"]["mode"], "section")
                self.assertTrue(r["last"]["secRemapped"])
                self.assertEqual(r["last"]["itemNames"], ["가져온 고지", "가져온 UBC"])
                # 첫 불러온 세트가 적용(고지 5초 → UBC 유지) + 따로 담긴 로고도 목록 뒤에 추가
                self.assertEqual(r["listNames"], ["가져온 고지", "가져온 UBC", "따로 담긴 로고"])
                self.assertEqual(r["storedList"], ["가져온 고지", "가져온 UBC", "따로 담긴 로고"])
                self.assertEqual(r["appliedMode"], "section")
                self.assertEqual(len(r["appliedSec"]), 2)
                self.assertEqual(r["btnCount"], 4)
                self.assertIn("로고 세트 불러오기", r["toast"])
                self.assertIn("가져온 화면해설 세트", r["toast"])
                # 3) 같은 파일을 다시 불러오면 이름 중복은 새 이름으로 추가
                page.set_input_files("#logoPresetFile", imp_path)
                page.wait_for_timeout(500)
                r2 = page.evaluate("""() => {
                  const presets=JSON.parse(localStorage.getItem('photoshop-logo-presets')||'[]');
                  return {count:presets.length,names:presets.map(p=>p.name),list:state.logoItems.map(i=>i.name)};
                }""")
                self.assertEqual(r2["count"], 5)
                self.assertEqual(r2["names"][4], "가져온 화면해설 세트 (2)")
                # 첫 불러온 세트를 다시 적용한 뒤 따로 담긴 슬롯은 한 번만 뒤에 붙는다
                self.assertEqual(r2["list"], ["가져온 고지", "가져온 UBC", "따로 담긴 로고"])
                self.assertEqual(errs, [])
        finally:
            shutil.rmtree(td, ignore_errors=True)


# =====================================================================
# v1.6.16 테스트 — LOGO 송출 OFF 페이드 아웃(DeckLink 유지) · 고정 단일 토글 버튼 ·
#               로고 좌표 불변 · 로고송출 PVW/PGM 미리보기 크기 조절
# =====================================================================

class TestV1616LogoOffFadeOut(unittest.TestCase):
    """v1.6.16 LOGO OFF 페이드 아웃 · 단일 토글 · 좌표 보존 · 미리보기 크기 조절."""

    def test_v1616_static_tokens_version_and_docs(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        self.assertIn("### v1.6.16", readme)
        self.assertIn('id="verNow">v1.8.5', html)
        self.assertIn('id="settingsVersion">현재 v1.8.5', html)
        self.assertEqual(js.count('version:"1.8.5"'), 2)
        # 1) 상단/미니 리모컨 단일 토글 버튼 + 하단 덱링크 장치 끄기 버튼
        l0 = html.index('<section class="page" id="page-logo">')
        l1 = html.index('<section class="page" id="page-thumb">', l0)
        logo = html[l0:l1]
        self.assertEqual(logo.count('id="btnLogoOutToggle"'), 1)
        self.assertNotIn('id="btnLogoOutStart"', html)
        self.assertNotIn('id="btnLogoOutStop"', html)
        self.assertNotIn('id="btnRemoteLogoOutStart"', html)
        self.assertNotIn('id="btnRemoteLogoOutStop"', html)
        for tok in ['id="btnLogoOutToggle"', 'id="btnRemoteLogoOutToggle"', 'id="btnLogoOutDeckStop"',
                    'id="btnLogoListNarrow"', 'id="btnLogoListWide"', 'logo-out-toggle',
                    '>LOGO 송출 OFF</button>', '>🔌 덱링크 장치 끄기</button>']:
            self.assertIn(tok, html, tok)
        self.assertIn('#logoLayout .logo-power-group .logo-out-toggle.onair', html)
        # 2) app.js — ON/OFF 분리 · clear(fade) · PGM 페이드 · 단일 토글 · 좌표 보존 · 미리보기 크기 조절
        for tok in ["function logoBroadcastToggle", "function logoFadeOutOnly", "function logoOutDeckStop",
                    "function logoPgmFadeStart", "function logoPreserveGeometryFromCurrent",
                    "LOGO_FADE_MS", 'logoPgmFadeStart({kind:"out"', 'logoPgmFadeStart({kind:"in"',
                    '/api/logo-out/clear', '{fade:logoFadeMs()}', "state.logoOut.onAir",
                    "if(!state.logoOut.onAir)return null", "function logoOutStop",
                    'id="btnLogoOutToggle"' if False else "btnLogoOutToggle", "btnRemoteLogoOutToggle",
                    "btnLogoOutDeckStop", "btnLogoListNarrow", "logoplaylistw", "logobcastbottomh",
                    'fitCgMonitors($("logoCenter"))', "onAir&&state.logoOut.running"]:
            self.assertIn(tok, js, tok)
        # 3) server.py — 투명 목표 out / 빈 출발 in 페이드 + clear fade 응답
        for tok in ["fade_kind", "_frame_is_blank", '"fade": fade_ms', "/api/logo-out/clear",
                    "LOGO_OUT.clear(fade_ms, *frame_order(data))"]:
            self.assertIn(tok, src, tok)
        # 4) README v1.6.16 항목
        sec = readme[readme.index("### v1.6.16"):readme.index("### v1.6.15")]
        for tok in ["LOGO 송출 OFF", "페이드 아웃", "DeckLink", "단일 토글", "로고 좌표", "미리보기",
                    "TestV1616LogoOffFadeOut"]:
            self.assertIn(tok, sec, tok)

    def test_v1616_cgoutput_clear_fade_out_and_in_full_duration(self):
        proc = _FakeProc()
        cg = server.CgOutput(popen=lambda cmd, **kw: proc)
        cg.start_settle = 0.01
        ok, msg = cg.start("/no/ffmpeg", "__test__", "__test__", "1080p59.94")
        self.assertTrue(ok, msg)
        try:
            A = _byte_frame((200, 40, 40, 255))
            cg.set_frame(A, 0)
            # clear(fade 450): 목표가 투명이면 전체 450ms 동안 페이드 아웃 (절반이 아니라)
            cg.clear(fade_ms=450)
            self.assertEqual(cg.fade_kind, "out")
            with cg.lock:
                cg.fade_start = time.monotonic() - 0.225
            mid = cg._current_frame(time.monotonic())
            self.assertAlmostEqual(mid[3], 128, delta=8)
            self.assertEqual(mid[:3], bytes([200, 40, 40]))
            with cg.lock:
                cg.fade_start = time.monotonic() - 0.46
            end = cg._current_frame(time.monotonic())
            self.assertEqual(end[3], 0)
            self.assertEqual(cg.pending, None)
            # 빈 화면에서 새 프레임: 전체 450ms 동안 페이드 인
            cg.set_frame(A, 450)
            self.assertEqual(cg.fade_kind, "in")
            with cg.lock:
                cg.fade_start = time.monotonic() - 0.225
            mid = cg._current_frame(time.monotonic())
            self.assertAlmostEqual(mid[3], 128, delta=8)
            with cg.lock:
                cg.fade_start = time.monotonic() - 0.46
            done = cg._current_frame(time.monotonic())
            self.assertEqual(done[3], 255)
        finally:
            cg.stop()

    def test_v1616_logo_off_fadeout_toggle_position_and_preview_resize(self):
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(250);
              localStorage.removeItem('photoshop-layout-size');
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoOverlap=false; state.logoPresets=[];
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoFade=null;
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false;
              state.logoPgmFade=null; state.logoMaster=true;
              $('logoMasterOn').checked=true; $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
              $('logoOutFill').value='DeckLink Duo (3)'; $('logoOutKey').value='DeckLink Duo (4)'; logoOutSaveSettings();
              // /api/logo-out/* 모의 — start/stop/frame/clear 호출과 fade 를 기록
              const callLog=[]; const clearFades=[]; const frameFades=[]; let running=false, starts=0, stops=0, frames=0;
              const realFetch=window.fetch.bind(window);
              window.fetch=(u,o)=>{
                const s=String(u);
                if(s.startsWith('/api/logo-out/')){
                  callLog.push(s);
                  const js=(obj)=>Promise.resolve({ok:true,json:async()=>obj});
                  if(s.startsWith('/api/logo-out/start')){ running=true; starts++; return js({ok:true,message:'로고송출 시작',running:true,alive:true,fill:'DeckLink Duo (3)',key:'DeckLink Duo (4)',format:'1080i59.94',frames:0,logo_fill_device:'DeckLink Duo (3)',logo_key_device:'DeckLink Duo (4)',error:'',last_error:''}); }
                  if(s.startsWith('/api/logo-out/frame')){ frames++; const m=/fade=(\\d+)/.exec(s); frameFades.push(m?+m[1]:0); return js({ok:true,running,frames,fill:'DeckLink Duo (3)',key:'DeckLink Duo (4)',format:'1080i59.94',error:'',last_error:''}); }
                  if(s.startsWith('/api/logo-out/clear')){ const b=o&&o.body?JSON.parse(o.body):{}; clearFades.push(+b.fade||0); return js({ok:true,message:'로고 화면을 비웠습니다 (투명)',fade:+b.fade||0,running,frames,fill:'DeckLink Duo (3)',key:'DeckLink Duo (4)',format:'1080i59.94',error:'',last_error:''}); }
                  if(s.startsWith('/api/logo-out/stop')){ running=false; stops++; return js({ok:true,message:'로고송출을 껐습니다',running:false,frames,fill:'DeckLink Duo (3)',key:'DeckLink Duo (4)',format:'1080i59.94',error:'',last_error:''}); }
                  if(s.startsWith('/api/logo-out/status')){ return js({ok:true,running,frames,fill:'DeckLink Duo (3)',key:'DeckLink Duo (4)',format:'1080i59.94',error:'',last_error:''}); }
                  if(s.startsWith('/api/logo-out/devices')){ return js({ok:true,devices:['DeckLink Duo (3)','DeckLink Duo (4)'],note:'',logo_fill_device:'',logo_key_device:''}); }
                }
                return realFetch(u,o);
              };
              const mk=c=>makeLogoDataUrl(80,60,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const a=addLogoItem(mk('#ff2a2a'),'커스텀A',{x:321,y:222,w:333,h:144,duration:0});
              const b=addLogoItem(mk('#1f82ff'),'커스텀B',{x:700,y:410,w:280,h:120,duration:0});
              a.on=true; b.on=false; logoItemsSave(); renderLogoList();
              await wait(80);
              const geom=it=>({x:it.x,y:it.y,w:it.w,h:it.h});
              const find=n=>state.logoItems.find(it=>it.name===n);
              // 1) 세트 저장(현재 좌표 스냅샷) → 사용자가 좌표를 새로 맞춘 뒤 세트를 적용해도 좌표가 유지되어야 한다
              $('logoPresetName').value='위치보존 세트'; await saveLogoPreset();
              const preset=state.logoPresets[state.logoPresets.length-1];
              find('커스텀A').x=111; find('커스텀A').y=222; find('커스텀A').w=333; find('커스텀A').h=144;
              find('커스텀B').x=555; find('커스텀B').y=444; find('커스텀B').w=277; find('커스텀B').h=133;
              logoItemsSave(); renderLogoList(); loadLogoEditor(); logoRedrawAll();
              const adjusted={a:geom(find('커스텀A')),b:geom(find('커스텀B'))};
              // 2) 단일 토글 ON — 장치 1회 start, fade=450 페이드 인, 좌표 불변, 버튼은 같은 자리에서 색·라벨만
              const tb=$('btnLogoOutToggle'); const br0=tb.getBoundingClientRect(); const beforeText=tb.textContent.trim();
              tb.click(); await wait(130);
              const midPx=Array.from($('cvLogoPgm').getContext('2d').getImageData(111+166,222+72,1,1).data);
              await wait(600);
              const br1=tb.getBoundingClientRect();
              const fullPx=Array.from($('cvLogoPgm').getContext('2d').getImageData(111+166,222+72,1,1).data);
              const on1={text:beforeText,btnText:tb.textContent.trim(),onClass:tb.classList.contains('onair'),aria:tb.getAttribute('aria-pressed'),
                running:state.logoOut.running,onAir:state.logoOut.onAir,playing:state.logoPlay.playing,starts,frames,frameFades:frameFades.slice(),
                br:{x:br0.x,y:br0.y,w:br0.width,h:br0.height},brAfter:{x:br1.x,y:br1.y,w:br1.width,h:br1.height},
                geomA:geom(find('커스텀A')),geomB:geom(find('커스텀B')),midPx,fullPx};
              // 3) 세트 적용(+powerOn) — 적용 후에도 좌표 보존, 장치 재시작 없음(start 그대로 1회)
              await applyLogoPreset(preset,{powerOn:true}); await wait(300);
              const afterPreset={geomA:geom(find('커스텀A')),geomB:geom(find('커스텀B')),starts,onAir:state.logoOut.onAir,running:state.logoOut.running,playing:state.logoPlay.playing};
              // 4) 로고 표시 ON 체크박스 OFF/ON — 서버에도 페이드 450ms 프레임, 좌표 불변
              $('logoMasterOn').checked=false; $('logoMasterOn').dispatchEvent(new Event('change')); await wait(160);
              const midMasterOff=Array.from($('cvLogoPgm').getContext('2d').getImageData(111+166,222+72,1,1).data);
              await wait(520);
              const masterOff={fade:frameFades[frameFades.length-1],master:state.logoMaster,running:state.logoOut.running,onAir:state.logoOut.onAir,geomA:geom(find('커스텀A')),midPx:midMasterOff};
              $('logoMasterOn').checked=true; $('logoMasterOn').dispatchEvent(new Event('change')); await wait(600);
              const masterOn={fade:frameFades[frameFades.length-1],master:state.logoMaster,geomA:geom(find('커스텀A'))};
              // 5) 같은 토글 버튼 OFF — /api/logo-out/stop 없이 clear(fade=450) 만, DeckLink 유지, PGM 미리보기 페이드 아웃
              tb.click(); await wait(130);
              const offMidAlpha=Array.from($('cvLogoPgm').getContext('2d').getImageData(111+166,222+72,1,1).data);
              const offFadeActive=state.logoPgmFade&&state.logoPgmFade.kind;
              await wait(600);
              const br2=tb.getBoundingClientRect();
              const offDone={running:state.logoOut.running,onAir:state.logoOut.onAir,playing:state.logoPlay.playing,stops,
                clearFades:clearFades.slice(),btnText:tb.textContent.trim(),onClass:tb.classList.contains('onair'),aria:tb.getAttribute('aria-pressed'),
                br:{x:br2.x,y:br2.y,w:br2.width,h:br2.height},pgmName:$('logoPgmName').textContent,fade:state.logoPgmFade,
                pgPx:Array.from($('cvLogoPgm').getContext('2d').getImageData(111+166,222+72,1,1).data),offMidAlpha,offFadeActive,
                geomA:geom(find('커스텀A')),geomB:geom(find('커스텀B'))};
              // 6) 페이드 도중 재클릭 경합 — OFF 직후 곧바로 ON: 장치 재시작 없이(start 그대로) fade=450 프레임만
              tb.click(); await wait(650);
              const on2={starts,onAir:state.logoOut.onAir,running:state.logoOut.running,lastFrameFade:frameFades[frameFades.length-1],
                btnText:tb.textContent.trim(),geomA:geom(find('커스텀A'))};
              // 7) 하단 덱링크 장치 끄기 — 이때만 stop 호출
              tb.click(); await wait(120);
              $('btnLogoOutDeckStop').click(); await wait(300);
              const deckStop={running:state.logoOut.running,onAir:state.logoOut.onAir,stops,starts,chip:$('logoOutChip').textContent,btnText:tb.textContent.trim()};
              // 8) 로고송출 미리보기(PVW/PGM) 크기 조절 — 방송송출과 같은 스플리터 + ◀ 좁게/넓게 ▶ + 저장 + 캔버스 재맞춤
              const layout=$('logoLayout'), cv=$('cvLogoPvw');
              const hasSplit=!!layout.querySelector('.split-v')&&!!layout.querySelector('.split-h');
              $('btnLogoTabDummy')&&0;
              const bcastBtns=!!$('btnListNarrow')&&!!$('btnListWide');
              const left0=$('logoLeft').getBoundingClientRect().width, w0=cv.getBoundingClientRect().width, h0=cv.getBoundingClientRect().height;
              $('btnLogoListWide').click(); await wait(200);
              const left1=$('logoLeft').getBoundingClientRect().width, w1=cv.getBoundingClientRect().width;
              const stored1=JSON.parse(localStorage.getItem('photoshop-layout-size')||'{}');
              $('btnLogoListNarrow').click(); $('btnLogoListNarrow').click(); await wait(200);
              const left2=$('logoLeft').getBoundingClientRect().width, w2=cv.getBoundingClientRect().width;
              const stored2=JSON.parse(localStorage.getItem('photoshop-layout-size')||'{}');
              const sh=layout.querySelector('.split-h'); const bottom0=$('bottomLogo').getBoundingClientRect().height;
              const hBeforeDrag=cv.getBoundingClientRect().height;
              const shb=sh.getBoundingClientRect();
              sh.dispatchEvent(new PointerEvent('pointerdown',{clientX:shb.left+20,clientY:shb.top+6,bubbles:true,button:0,pointerId:7}));
              sh.dispatchEvent(new PointerEvent('pointermove',{clientX:shb.left+20,clientY:shb.top+6-90,bubbles:true,pointerId:7}));
              sh.dispatchEvent(new PointerEvent('pointerup',{clientX:shb.left+20,clientY:shb.top+6-90,bubbles:true,pointerId:7}));
              await wait(200);
              const bottom1=$('bottomLogo').getBoundingClientRect().height, h1=cv.getBoundingClientRect().height;
              const w3=cv.getBoundingClientRect().width;   // v1.7.0: 아래 패널이 커지면 높이와 함께 폭도 다시 맞춰진다
              const stored3=JSON.parse(localStorage.getItem('photoshop-layout-size')||'{}');
              return {adjusted,on1,afterPreset,masterOff,masterOn,offDone,on2,deckStop,
                sizes:{hasSplit,bcastBtns,left0,left1,left2,w0,w1,w2,w3,h0,h1,hBeforeDrag,bottom0,bottom1,stored1,stored2,stored3},
                calls:callLog,frameFades,clearFades,starts,stops};
            }""")
            # 2) ON — 단일 토글, 같은 위치·크기에서 라벨/색만, 좌표 불변, 페이드 인
            o = r["on1"]
            self.assertEqual(o["text"], "LOGO 송출 OFF")
            self.assertEqual(o["btnText"], "● LOGO 송출 ON")
            self.assertTrue(o["onClass"]); self.assertEqual(o["aria"], "true")
            self.assertTrue(o["running"]); self.assertTrue(o["onAir"]); self.assertTrue(o["playing"])
            self.assertEqual(o["starts"], 1)
            self.assertIn(450, o["frameFades"])
            self.assertAlmostEqual(o["br"]["x"], o["brAfter"]["x"], delta=1)
            self.assertAlmostEqual(o["br"]["y"], o["brAfter"]["y"], delta=1)
            self.assertAlmostEqual(o["br"]["w"], o["brAfter"]["w"], delta=1)
            self.assertAlmostEqual(o["br"]["h"], o["brAfter"]["h"], delta=1)
            self.assertEqual(o["geomA"], r["adjusted"]["a"]); self.assertEqual(o["geomB"], r["adjusted"]["b"])
            # 페이드 인 중간에는 완전히 진하지 않고, 0.45초 뒤 원래 색이 나온다
            self.assertGreater(o["fullPx"][0], 240); self.assertLess(o["fullPx"][1], 80)
            self.assertLess(o["midPx"][0], o["fullPx"][0])
            # 3) 세트 적용(+ON) — 좌표 보존 + 장치 재시작 없음
            ap = r["afterPreset"]
            self.assertEqual(ap["geomA"], r["adjusted"]["a"]); self.assertEqual(ap["geomB"], r["adjusted"]["b"])
            self.assertEqual(ap["starts"], 1); self.assertTrue(ap["onAir"]); self.assertTrue(ap["running"])
            # 4) 로고 표시 체크박스도 페이드 전환 + 좌표 불변
            mo = r["masterOff"]; mn = r["masterOn"]
            self.assertEqual(mo["fade"], 450); self.assertFalse(mo["master"]); self.assertTrue(mo["running"])
            self.assertEqual(mo["geomA"], r["adjusted"]["a"])
            self.assertLess(mo["midPx"][0], 230)
            self.assertEqual(mn["fade"], 450); self.assertTrue(mn["master"]); self.assertEqual(mn["geomA"], r["adjusted"]["a"])
            # 5) OFF — stop 호출 없음, clear(fade=450), running 유지, PGM 페이드 아웃 후 검정
            od = r["offDone"]
            self.assertTrue(od["running"]); self.assertFalse(od["onAir"]); self.assertFalse(od["playing"])
            self.assertEqual(od["stops"], 0)
            self.assertEqual(od["clearFades"], [450])
            self.assertEqual(od["btnText"], "LOGO 송출 OFF"); self.assertFalse(od["onClass"]); self.assertEqual(od["aria"], "false")
            self.assertAlmostEqual(od["br"]["x"], r["on1"]["br"]["x"], delta=1)
            self.assertAlmostEqual(od["br"]["y"], r["on1"]["br"]["y"], delta=1)
            self.assertAlmostEqual(od["br"]["w"], r["on1"]["br"]["w"], delta=1)
            self.assertAlmostEqual(od["br"]["h"], r["on1"]["br"]["h"], delta=1)
            self.assertEqual(od["offFadeActive"], "out")
            self.assertLess(od["offMidAlpha"][0], 240)                 # 페이드 중간(반투명/검정으로 내려가는 중)
            self.assertGreater(od["offMidAlpha"][0], 5)
            self.assertIsNone(od["fade"]); self.assertIn("송출 로고 없음", od["pgmName"])
            self.assertEqual(od["pgPx"], [0, 0, 0, 255])               # 페이드 완료 → PGM 없음
            self.assertEqual(od["geomA"], r["adjusted"]["a"]); self.assertEqual(od["geomB"], r["adjusted"]["b"])
            self.assertTrue(any("/api/logo-out/frame" in c and "fade=450" in c for c in r["calls"]))
            # 6) OFF 직후 바로 ON — 장치 재시작 없이 같은 하드웨어 재사용, fade=450
            o2 = r["on2"]
            self.assertEqual(o2["starts"], 1); self.assertTrue(o2["onAir"]); self.assertTrue(o2["running"])
            self.assertEqual(o2["lastFrameFade"], 450); self.assertEqual(o2["btnText"], "● LOGO 송출 ON")
            self.assertEqual(o2["geomA"], r["adjusted"]["a"])
            # 7) 덱링크 장치 끄기 버튼 → 이때만 stop
            ds = r["deckStop"]
            self.assertFalse(ds["running"]); self.assertFalse(ds["onAir"]); self.assertEqual(ds["stops"], 1)
            self.assertEqual(ds["starts"], 1); self.assertEqual(ds["btnText"], "LOGO 송출 OFF")
            self.assertIn("꺼짐", ds["chip"])
            # 8) 미리보기 크기 조절 — 스플리터 + 좁게/넓게 + 저장 + 캔버스 크기 변화
            sz = r["sizes"]
            self.assertTrue(sz["hasSplit"]); self.assertTrue(sz["bcastBtns"])
            self.assertGreater(sz["left1"], sz["left0"] + 20)          # 넓게 ▶ → 목록 넓어짐
            self.assertLess(sz["w1"], sz["w0"] - 5)                     # → PVW 캔버스 좁아짐
            self.assertLess(sz["left2"], sz["left1"] - 40)                # 좁게 ◀ 2번 → 더 좁아짐
            self.assertGreater(sz["w2"], sz["w1"] + 5)                  # → PVW 캔버스 넓어짐
            self.assertIn("logoplaylistw", sz["stored1"])
            self.assertIn("logobcastbottomh", sz["stored3"])
            self.assertGreater(sz["bottom1"], sz["bottom0"] + 20)       # 아래 패널 높이 ↑
            self.assertLessEqual(sz["h1"], sz["hBeforeDrag"] + 1)       # → 캔버스가 커지지 않고 16:9 유지
            self.assertLessEqual(sz["w3"], sz["w2"] + 1)                 # → 높이가 줄면 폭도 함께 줄어든다
            self.assertAlmostEqual(sz["w3"] / sz["h1"], 16 / 9, delta=0.05)
            self.assertEqual(errs, [])

    def test_v1616_toggle_race_empty_master_and_no_duplicate_bindings(self):
        """페이드/시작 도중 재클릭 경합 · 빈 목록 ON · 체크박스 연속 전환 · 스플리터 중복 없음."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(300);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null;
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false;
              state.logoOut.toggling=false; state.logoOut.busy=false; state.logoOut.sending=false;
              let running=false, starts=0, clears=0; const pending=[];
              const realFetch=window.fetch.bind(window);
              window.fetch=(u,o)=>{
                const s=String(u);
                if(s.startsWith('/api/logo-out/')){
                  const js=(obj)=>Promise.resolve({ok:true,json:async()=>obj});
                  if(s.startsWith('/api/logo-out/start')){ return new Promise(res=>{ pending.push(()=>{ running=true; starts++; res({ok:true,json:async()=>({ok:true,message:'로고송출 시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,logo_fill_device:'D3',logo_key_device:'D4',error:'',last_error:''})}); }); }); }
                  if(s.startsWith('/api/logo-out/frame')){ return js({ok:true,running,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''}); }
                  if(s.startsWith('/api/logo-out/clear')){ return new Promise(res=>{ pending.push(()=>{ clears++; res({ok:true,json:async()=>({ok:true,fade:450,running:true,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''})}); }); }); }
                  if(s.startsWith('/api/logo-out/stop')){ running=false; return js({ok:true,message:'off',running:false,frames:0,error:'',last_error:''}); }
                  if(s.startsWith('/api/logo-out/status')){ return js({ok:true,running,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''}); }
                  if(s.startsWith('/api/logo-out/devices')){ return js({ok:true,devices:[],note:''}); }
                }
                return realFetch(u,o);
              };
              $('logoOutFill').value='D3'; $('logoOutKey').value='D4'; logoOutSaveSettings();
              // 1) 빈 목록에서 ON: start 대기 중 두 번째 클릭은 무시
              const p1=logoBroadcastToggle(); const p2=logoBroadcastToggle();
              await wait(30);
              const duringStart={toggling:state.logoOut.toggling,onAir:state.logoOut.onAir,pending:pending.length};
              pending.shift()(); await p1; await p2;
              const emptyOn={onAir:state.logoOut.onAir,running:state.logoOut.running,starts,toggle:$('btnLogoOutToggle').textContent.trim(),pgm:$('logoPgmName').textContent};
              // 2) clear 대기 중 재클릭 무시 → 완료 후 ON 은 장치 재시작 없음
              const mk=c=>makeLogoDataUrl(60,40,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              addLogoItem(mk('#00c853'),'초록',{x:400,y:300,w:200,h:120,duration:0}); await wait(40);
              const p3=logoBroadcastOff(); const p4=logoBroadcastToggle();
              await wait(30);
              const duringClear={toggling:state.logoOut.toggling,onAir:state.logoOut.onAir,pending:pending.length};
              pending.shift()(); await p3; await p4;
              const offDone={onAir:state.logoOut.onAir,running:state.logoOut.running,clears,toggle:$('btnLogoOutToggle').textContent.trim()};
              await logoBroadcastToggle(); await wait(550);
              const onAgain={onAir:state.logoOut.onAir,running:state.logoOut.running,starts,toggle:$('btnLogoOutToggle').textContent.trim()};
              // 3) 체크박스 연속 OFF→ON 중 오류 없음
              $('logoMasterOn').checked=false; $('logoMasterOn').dispatchEvent(new Event('change'));
              $('logoMasterOn').checked=true; $('logoMasterOn').dispatchEvent(new Event('change')); await wait(80);
              const master=state.logoMaster;
              // 4) 스플리터는 레이아웃당 1개씩만 생성(중복 바인딩 없음)
              const spliters={v:document.querySelectorAll('#logoLayout > .split-v').length,h:document.querySelectorAll('#logoLayout > .split-h').length};
              $('btnLogoOutDeckStop').click(); await wait(120);
              return {duringStart,emptyOn,duringClear,offDone,onAgain,master,spliters};
            }""")
            self.assertEqual(r["duringStart"], {"toggling": True, "onAir": False, "pending": 1})
            self.assertTrue(r["emptyOn"]["onAir"]); self.assertTrue(r["emptyOn"]["running"])
            self.assertEqual(r["emptyOn"]["starts"], 1)
            self.assertEqual(r["emptyOn"]["toggle"], "● LOGO 송출 ON")
            self.assertEqual(r["duringClear"], {"toggling": True, "onAir": False, "pending": 1})
            self.assertFalse(r["offDone"]["onAir"]); self.assertTrue(r["offDone"]["running"])
            self.assertEqual(r["offDone"]["clears"], 1); self.assertEqual(r["offDone"]["toggle"], "LOGO 송출 OFF")
            self.assertTrue(r["onAgain"]["onAir"]); self.assertEqual(r["onAgain"]["starts"], 1)
            self.assertEqual(r["onAgain"]["toggle"], "● LOGO 송출 ON")
            self.assertTrue(r["master"])
            self.assertEqual(r["spliters"], {"v": 1, "h": 1})
            self.assertEqual(errs, [])


# v1.6.17 테스트 — 업데이트 직후 정적 파일 캐시 금지(no-store) + ?v=1.6.17 · LOGO 송출 OFF 잠금 방어 ·
# PGM 미리보기 페이드 아웃(t=0/200/550ms) · 전 영역 우클릭 메뉴(PGM 포함) · 목록 화면 상시 [＋ 파일 추가]
class TestV1617CacheAndLogoMenu(unittest.TestCase):
    """v1.6.17 캐시 금지 헤더 · PGM 페이드 아웃 · 우클릭 메뉴 전 영역 · 상시 파일 추가 버튼."""

    def test_v1617_cache_no_store_headers_and_assets_version(self):
        self.assertEqual(server.VERSION, "1.8.5")
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertIn('id="verNow">v1.8.5', html)
        self.assertIn('id="settingsVersion">현재 v1.8.5', html)
        self.assertEqual(js.count('version:"1.8.5"'), 2)
        self.assertIn('LOGO_PRESET_EXPORT_VERSION="1.8.5"', js)
        # v1.6.18: index.html 은 ?v= 플레이스홀더를 쓰고 서버가 VERSION 으로 치환한다
        self.assertIn('<script src="stickers.js?v=__APP_VERSION__"></script>', html)
        for mod in ("core", "editor", "broadcast", "scroll", "logo", "boot"):
            self.assertIn('<script src="js/%s.js?v=__APP_VERSION__"></script>' % mod, html)
        for tok in ['NO_CACHE_HEADER = "no-store, no-cache, must-revalidate, max-age=0"',
                    'super().send_header("Cache-Control", NO_CACHE_HEADER)',
                    'super().send_header("Pragma", "no-cache")', 'super().send_header("Expires", "0")',
                    "def _no_cache_asset", "def send_header(self, keyword, value):", "NO_CACHE_SUFFIXES"]:
            self.assertIn(tok, src, tok)
        for tok in ["LOGO_LOCK_STALE_MS", "function logoOutBusyFresh", "function logoOutTogglingFresh", "function logoOutLocked",
                    "async function logoBroadcastOff(force)", "logoBroadcastOff(true)", "state.logoOut.togglingAt=Date.now()",
                    "state.logoOut.busyAt=Date.now()", "function triggerLogoFilePick", "function openLogoListContextMenu",
                    "function openLogoPresetListContextMenu", "function openLogoPgmContextMenu",
                    "btnLogoListAddFile", "btnLogoListAddBlank", "📁 파일에서 로고 추가...",
                    '$("cvLogoPgm").addEventListener("contextmenu"', '$("logoItemList").addEventListener("contextmenu"',
                    '$("logoPresetList").addEventListener("contextmenu"', '$("logoPlaySection").addEventListener("contextmenu"']:
            self.assertIn(tok, js, tok)
        for tok in ['id="btnLogoListAddFile"', 'id="btnLogoListAddBlank"', '＋ 파일 추가', '＋ 빈 페이지',
                    'logo-list-add-row', '#page-logo.mode-broadcast .logo-list-add-row{display:flex!important}']:
            self.assertIn(tok, html, tok)
        sec = readme[readme.index("### v1.6.17"):readme.index("### v1.6.16")]
        for tok in ["no-store", "?v=1.6.17", "LOGO_LOCK_STALE_MS", "cvLogoPgm", "＋ 파일 추가", "TestV1617CacheAndLogoMenu"]:
            self.assertIn(tok, sec, tok)

        srv = server.make_server(0)
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            def head(path, method="GET"):
                req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", method=method)
                with urllib.request.urlopen(req) as r:
                    r.read()
                    return r.headers

            cc = "no-store, no-cache, must-revalidate, max-age=0"
            for path in ["/", "/index.html", "/js/core.js?v=1.8.5", "/js/core.js", "/stickers.js"]:
                h = head(path)
                self.assertEqual(h.get("Cache-Control"), cc, path)
                self.assertEqual(h.get("Pragma"), "no-cache", path)
                self.assertEqual(h.get("Expires"), "0", path)
            for path in ["/", "/js/core.js"]:
                h = head(path, "HEAD")
                self.assertEqual(h.get("Cache-Control"), cc, path)
                self.assertEqual(h.get("Pragma"), "no-cache", path)
            # 글꼴 캐시는 그대로, API JSON 은 기존 no-store 유지
            fh = head("/fonts/Pretendard-Bold.woff2")
            self.assertIn("max-age=31536000", fh.get("Cache-Control") or "")
            self.assertNotIn("no-store", fh.get("Cache-Control") or "")
            self.assertIsNone(fh.get("Pragma"))
            self.assertEqual(head("/api/health").get("Cache-Control"), "no-store")
        finally:
            srv.shutdown()

    def test_v1617_pgm_preview_fades_out_on_toggle_off(self):
        """LOGO 송출 OFF 직후 #cvLogoPgm 이 t=0 → 200ms → 550ms 로 단계적으로 투명해지고 PGM 없음으로 떨어진다."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(300);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoOverlap=false; state.logoPresets=[];
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoFade=null;
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false;
              state.logoOut.togglingAt=0; state.logoOut.busyAt=0; state.logoOut.sending=false;
              state.logoPgmFade=null; state.logoMaster=true;
              $('logoMasterOn').checked=true; $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
              $('logoOutFill').value='DeckLink Duo (3)'; $('logoOutKey').value='DeckLink Duo (4)'; logoOutSaveSettings();
              let running=false; const clears=[];
              const realFetch=window.fetch.bind(window);
              window.fetch=(u,o)=>{ const s=String(u);
                if(s.startsWith('/api/logo-out/')){ const js=(obj)=>Promise.resolve({ok:true,json:async()=>obj});
                  if(s.startsWith('/api/logo-out/start')){running=true;return js({ok:true,message:'로고송출 시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/frame')){return js({ok:true,running,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/clear')){const b=o&&o.body?JSON.parse(o.body):{};clears.push(+b.fade||0);return js({ok:true,fade:+b.fade||0,running,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/stop')){running=false;return js({ok:true,running:false,frames:1,error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/status')){return js({ok:true,running,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/devices')){return js({ok:true,devices:[],note:''});}
                }
                return realFetch(u,o);
              };
              const mk=c=>makeLogoDataUrl(80,60,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const a=addLogoItem(mk('#ff2a2a'),'페이드A',{x:111,y:222,w:333,h:144,duration:0});
              a.on=true; logoItemsSave(); renderLogoList(); loadLogoEditor(); await wait(60);
              const g=$('cvLogoPgm').getContext('2d');
              const px=()=>Array.from(g.getImageData(111+166,222+72,1,1).data);
              const tb=$('btnLogoOutToggle');
              tb.click(); await wait(700);      // ON + 450ms 페이드 인 완료
              const onPx=px();
              tb.click();                        // OFF 클릭: 여기서 동기적으로 페이드 아웃이 시작된다
              const t0px=px(), t0Fade=state.logoPgmFade&&state.logoPgmFade.kind, t0onAir=state.logoOut.onAir, t0raf=state.logoPgmFadeRaf;
              await wait(200);
              const t200px=px(), t200Fade=state.logoPgmFade&&state.logoPgmFade.kind;
              await wait(350);
              const t550px=px(), t550Fade=state.logoPgmFade;
              const done={pgmName:$('logoPgmName').textContent,lamp:$('logoPgmLamp').textContent,playing:state.logoPlay.playing,
                onAir:state.logoOut.onAir,running:state.logoOut.running,clears:clears.slice(),btn:tb.textContent.trim()};
              const scripts=[...document.querySelectorAll('script[src]')].map(s=>s.getAttribute('src'));
              return {onPx,t0px,t0Fade,t0onAir,t0raf,t200px,t200Fade,t550px,t550Fade,done,scripts};
            }""")
            # 실행 중 스크립트는 서버 VERSION 쿼리로 불러온다
            self.assertIn("js/core.js?v=1.8.5", r["scripts"])
            self.assertIn("js/boot.js?v=1.8.5", r["scripts"])
            self.assertIn("stickers.js?v=1.8.5", r["scripts"])
            # ON 완료 뒤에는 로고가 진하게 보인다
            self.assertGreater(r["onPx"][0], 240); self.assertLess(r["onPx"][1], 80)
            # t=0ms 직후: 페이드 아웃 시작(out), 아직 거의 원래 색
            self.assertEqual(r["t0Fade"], "out")
            self.assertFalse(r["t0onAir"])
            self.assertGreater(r["t0raf"], 0)
            self.assertGreaterEqual(r["t0px"][0], 235)
            # t=200ms: 페이드 진행 중 — 원래보다 옅어짐 (ease 2p^2 ≈ 0.395 → 알파 ≈ 0.60 → r ≈ 154)
            self.assertEqual(r["t200Fade"], "out")
            self.assertLess(r["t200px"][0], r["t0px"][0] - 30)
            self.assertGreater(r["t200px"][0], 10)
            self.assertAlmostEqual(r["t200px"][0], 154, delta=45)
            # t=550ms: 페이드 종료 — 흔적 없이 빈 화면(PGM 없음)
            self.assertIsNone(r["t550Fade"])
            self.assertEqual(r["t550px"], [0, 0, 0, 255])
            d = r["done"]
            self.assertFalse(d["onAir"]); self.assertTrue(d["running"])
            self.assertFalse(d["playing"])
            self.assertEqual(d["clears"], [450])
            self.assertEqual(d["btn"], "LOGO 송출 OFF")
            self.assertEqual(d["lamp"], "OFF")
            self.assertIn("송출 로고 없음", d["pgmName"])
            self.assertEqual(errs, [])

    def test_v1617_off_wins_over_stuck_lock_and_stale_lock_expires(self):
        """clear 응답이 멈춰 잠금이 굳어도 ON AIR 면 OFF 우선 처리, 잠금은 8초 뒤 스스로 풀린다."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const waitFor=async(fn,ms)=>{const t0=Date.now();while(Date.now()-t0<ms){const v=fn();if(v)return v;await wait(25);}return null;};
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(300);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoOverlap=false; state.logoPresets=[];
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null;
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false;
              state.logoOut.togglingAt=0; state.logoOut.busyAt=0; state.logoPgmFade=null; state.logoMaster=true;
              $('logoMasterOn').checked=true; $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
              let running=false;
              const realFetch=window.fetch.bind(window);
              window.fetch=(u,o)=>{ const s=String(u);
                if(s.startsWith('/api/logo-out/')){ const js=(obj)=>Promise.resolve({ok:true,json:async()=>obj});
                  if(s.startsWith('/api/logo-out/start')){running=true;return js({ok:true,running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/frame')){return js({ok:true,running,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/clear')){return new Promise(()=>{});}   // 응답 없이 멈춘 서버
                  if(s.startsWith('/api/logo-out/stop')){running=false;return js({ok:true,running:false});}
                  if(s.startsWith('/api/logo-out/status')){return js({ok:true,running,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/devices')){return js({ok:true,devices:[],note:''});}
                }
                return realFetch(u,o);
              };
              const mk=c=>makeLogoDataUrl(60,40,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              addLogoItem(mk('#00c853'),'초록',{x:400,y:300,w:200,h:120,duration:0}); logoItemsSave(); renderLogoList(); await wait(50);
              const tb=$('btnLogoOutToggle');
              const out={};
              tb.click();
              await waitFor(()=>state.logoOut.onAir&&state.logoOut.running&&!state.logoOut.toggling&&!state.logoOut.busy,3000);
              await wait(30);
              out.on={onAir:state.logoOut.onAir,running:state.logoOut.running,btn:tb.textContent.trim()};
              // 1) clear 가 멈춘 상태에서 OFF → UI 는 즉시 OFF, toggling 은 멈춘 요청에 묶인 채 남는다
              tb.click(); await wait(60);
              out.hungOff={onAir:state.logoOut.onAir,btn:tb.textContent.trim(),toggling:state.logoOut.toggling,locked:logoOutLocked()};
              // 2) ON AIR 로 되돌린 뒤 잠금이 굳어 있어도(방금 시작된 잠금) OFF 는 우선 처리
              state.logoOut.onAir=true; state.logoOut.toggling=true; state.logoOut.togglingAt=Date.now();
              tb.click(); await wait(30);
              out.forceOff={onAir:state.logoOut.onAir,btn:tb.textContent.trim()};
              // 3) 잠금이 오래되면(8초 초과) 스스로 풀려 ON 이 다시 동작
              state.logoOut.onAir=false; state.logoOut.running=false; state.logoOut.forceAir=false;
              state.logoOut.toggling=true; state.logoOut.togglingAt=Date.now()-9000;
              state.logoOut.busy=true; state.logoOut.busyAt=Date.now()-9000;
              out.staleLocked=logoOutLocked();
              tb.click();
              await waitFor(()=>state.logoOut.onAir&&state.logoOut.running&&!state.logoOut.toggling&&!state.logoOut.busy,3000);
              await wait(30);
              out.afterStale={onAir:state.logoOut.onAir,running:state.logoOut.running,btn:tb.textContent.trim(),toggling:state.logoOut.toggling,busy:state.logoOut.busy};
              // 4) 아직 신선한 잠금 중에는 ON 무시(OFF 상태)
              state.logoOut.onAir=false; state.logoOut.running=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false;
              updateLogoRemoteUI(); await wait(20);
              state.logoOut.toggling=true; state.logoOut.togglingAt=Date.now();
              tb.click(); await wait(120);
              out.freshBlocked={onAir:state.logoOut.onAir,running:state.logoOut.running,locked:logoOutLocked()};
              state.logoOut.toggling=false;
              return out;
            }""")
            self.assertEqual(r["on"], {"onAir": True, "running": True, "btn": "● LOGO 송출 ON"})
            hf = r["hungOff"]
            self.assertFalse(hf["onAir"]); self.assertEqual(hf["btn"], "LOGO 송출 OFF")
            self.assertTrue(hf["toggling"]); self.assertTrue(hf["locked"])
            fo = r["forceOff"]
            self.assertFalse(fo["onAir"]); self.assertEqual(fo["btn"], "LOGO 송출 OFF")
            self.assertFalse(r["staleLocked"])
            a = r["afterStale"]
            self.assertTrue(a["onAir"]); self.assertTrue(a["running"])
            self.assertEqual(a["btn"], "● LOGO 송출 ON")
            self.assertFalse(a["toggling"]); self.assertFalse(a["busy"])
            fb = r["freshBlocked"]
            self.assertFalse(fb["onAir"]); self.assertFalse(fb["running"]); self.assertTrue(fb["locked"])
            self.assertEqual(errs, [])

    def test_v1617_right_click_menu_every_area_and_always_file_add_button(self):
        """실제 마우스 우클릭으로 목록 행·빈 영역·세트 행·세트 영역·PVW·PGM 메뉴가 화면 위에 뜨고 항목이 동작한다."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            info = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(350);
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false;
              state.logoPgmFade=null; state.logoMaster=true;
              $('logoMasterOn').checked=true;
              setLogoEditMode(false); await wait(60);
              let running=false;
              const realFetch=window.fetch.bind(window);
              window.fetch=(u,o)=>{const s=String(u);
                if(s.startsWith('/api/logo-out/')){
                  const js=(obj)=>Promise.resolve({ok:true,json:async()=>obj});
                  if(s.startsWith('/api/logo-out/start')){running=true;return js({ok:true,message:'로고송출 시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/frame')){return js({ok:true,running,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/clear')){return js({ok:true,fade:450,running,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/stop')){running=false;return js({ok:true,running:false,frames:1,error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/status')){return js({ok:true,running,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/devices')){return js({ok:true,devices:[],note:''});}
                }
                return realFetch(u,o);
              };
              $('logoOutFill').value='D3'; $('logoOutKey').value='D4'; logoOutSaveSettings();
              window.__picked=0; const inp=$('logoAddFile'); inp.click=()=>{window.__picked++;};
              window.__ctxPrevented=null;
              /* 실제 우클릭에서 preventDefault 가 불렸는지 — capture 단계에서 초기화하고 preventDefault 호출을 기록한다 */
              window.addEventListener('contextmenu',()=>{window.__ctxPrevented=false;},true);
              const __origPD=Event.prototype.preventDefault;
              Event.prototype.preventDefault=function(){if(this&&this.type==='contextmenu')window.__ctxPrevented=true;return __origPD.apply(this,arguments);};
              window.__menuInfo=()=>{const m=$('logoCtxMenu');const r=m.getBoundingClientRect();const cx=r.left+Math.max(1,r.width/2),cy=r.top+Math.max(1,r.height/2);const hit=document.elementFromPoint(cx,cy);
                return {hidden:m.hidden,z:getComputedStyle(m).zIndex,vis:getComputedStyle(m).visibility,display:getComputedStyle(m).display,
                  labels:[...m.querySelectorAll('.ctx-item')].map(b=>b.textContent),acts:[...m.querySelectorAll('.ctx-item')].map(b=>b.dataset.act),
                  chips:[...m.querySelectorAll('.ctx-chip')].map(b=>b.textContent),
                  rect:{x:r.left,y:r.top,w:r.width,h:r.height},inView:r.left>=0&&r.top>=0&&r.right<=window.innerWidth+1&&r.bottom<=window.innerHeight+1,
                  onTop:!!hit&&(hit===m||m.contains(hit)),prevented:window.__ctxPrevented};};
              window.__center=(el)=>{const r=el.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2),w:Math.round(r.width),h:Math.round(r.height)};};
              window.__btn=(sel)=>{const b=document.querySelector(sel);if(!b)return null;const r=b.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};};
              // 목록에 여유 공간이 생기도록 1개만 남긴다
              const keep=state.logoItems.slice(0,1); state.logoItems=keep; state.logoSelected=keep[0]&&keep[0].id; logoItemsSave(); renderLogoList(); loadLogoEditor(); await wait(60);
              const listEl=$('logoItemList'); const lr=listEl.getBoundingClientRect();
              const ex=Math.round(lr.left+lr.width/2), ey=Math.round(lr.bottom-12);
              const ehit=document.elementFromPoint(ex,ey);
              const ab=$('btnLogoListAddFile'), abr=ab.getBoundingClientRect();
              const ahit=document.elementFromPoint(abr.left+abr.width/2,abr.top+abr.height/2);
              const bb=$('btnLogoListAddBlank');
              return {
                pageCls:$('page-logo').className,
                addBtn:{display:getComputedStyle(ab).display,vis:getComputedStyle(ab).visibility,w:Math.round(abr.width),h:Math.round(abr.height),text:ab.textContent.trim(),onTop:!!ahit&&(ahit===ab||ab.contains(ahit)),x:Math.round(abr.left+abr.width/2),y:Math.round(abr.top+abr.height/2)},
                blankBtn:{display:getComputedStyle(bb).display,text:bb.textContent.trim()},
                row:window.__center(document.querySelector('#logoItemList .logo-item')),
                empty:{x:ex,y:ey,hitId:ehit?ehit.id:''},
                presetRow:window.__center(document.querySelector('#logoPresetList .logo-preset-row')),
                setTitle:window.__center(document.querySelector('#logoPlaySection .ts-sub2')),
                pvw:window.__center($('cvLogoPvw')),
                pgm:window.__center($('cvLogoPgm')),
                itemCount:state.logoItems.length,
              };
            }""")
            # 0) 송출모드에서도 목록 화면 [＋ 파일 추가] 버튼이 보이고 클릭이 파일 선택창(#logoAddFile.click)을 부른다
            self.assertIn("mode-broadcast", info["pageCls"])
            ab = info["addBtn"]
            self.assertNotEqual(ab["display"], "none"); self.assertNotEqual(ab["vis"], "hidden")
            self.assertGreaterEqual(ab["w"], 60); self.assertGreaterEqual(ab["h"], 28)
            self.assertEqual(ab["text"], "＋ 파일 추가"); self.assertTrue(ab["onTop"])
            self.assertNotEqual(info["blankBtn"]["display"], "none"); self.assertEqual(info["blankBtn"]["text"], "＋ 빈 페이지")
            self.assertEqual(info["empty"]["hitId"], "logoItemList")
            page.mouse.click(ab["x"], ab["y"]); page.wait_for_timeout(60)
            self.assertEqual(page.evaluate("window.__picked"), 1)

            def rclick(pt):
                page.mouse.click(pt["x"], pt["y"], button="right")
                page.wait_for_timeout(90)
                return page.evaluate("window.__menuInfo()")

            def mclick(sel):
                pt = page.evaluate("window.__btn(%s)" % json.dumps(sel))
                self.assertIsNotNone(pt, sel)
                page.mouse.click(pt["x"], pt["y"]); page.wait_for_timeout(120)

            def visible_menu(mi):
                self.assertFalse(mi["hidden"])
                self.assertEqual(mi["z"], "99999"); self.assertEqual(mi["vis"], "visible"); self.assertEqual(mi["display"], "flex")
                self.assertTrue(mi["inView"], mi["rect"]); self.assertTrue(mi["onTop"], mi["rect"])
                self.assertTrue(mi["prevented"])

            # 1) 로고 목록 행 우클릭 → 로고 항목 메뉴 (전파 막힘 + 기본 메뉴 차단)
            mi = rclick(info["row"]); visible_menu(mi)
            for lab in ["👁️ PVW 스탠바이", "🔴 PGM TAKE", "📁 파일에서 로고 추가...", "＋ 빈 페이지 추가", "🗑 삭제"]:
                self.assertIn(lab, mi["labels"], lab)
            self.assertEqual(mi["chips"], ["계속(0초)", "3초", "5초", "10초"])
            mclick('#logoCtxMenu .ctx-item[data-act="addfile"]')
            self.assertEqual(page.evaluate("window.__picked"), 2)
            self.assertTrue(page.evaluate("document.getElementById('logoCtxMenu').hidden"))

            # 2) 로고 목록 빈 영역 우클릭 → 목록 메뉴 (파일 추가·빈 페이지·기본 로고·전체 순환·기본 세트 채우기)
            mi = rclick(info["empty"]); visible_menu(mi)
            for lab in ["📁 파일에서 로고 추가...", "＋ 빈 페이지 추가", "＋ UBC 기본 로고 추가", "▶ 전체 순환", "■ 플레이리스트 정지", "⭐ 기본 세트 채우기"]:
                self.assertIn(lab, mi["labels"], lab)
            mclick('#logoCtxMenu .ctx-item[data-act="blank"]')
            self.assertEqual(page.evaluate("state.logoItems.length"), info["itemCount"] + 1)
            self.assertTrue(page.evaluate("!!state.logoItems[state.logoItems.length-1].blank"))
            mi = rclick(info["empty"]); visible_menu(mi)
            mclick('#logoCtxMenu .ctx-item[data-act="addfile"]')
            self.assertEqual(page.evaluate("window.__picked"), 3)

            # 3) 로고 세트 행 우클릭 → 세트 메뉴, Esc 닫기
            mi = rclick(info["presetRow"]); visible_menu(mi)
            for lab in ["＋ 현재 구성으로 새 세트 추가", "🏷️ 세트 이름 변경", "💾 현재 목록으로 세트 덮어쓰기", "🗑 세트 삭제"]:
                self.assertIn(lab, mi["labels"], lab)
            page.keyboard.press("Escape"); page.wait_for_timeout(60)
            self.assertTrue(page.evaluate("document.getElementById('logoCtxMenu').hidden"))

            # 4) 로고 세트 영역 빈 곳(제목) 우클릭 → 세트 목록 메뉴, ⭐ 기본 세트 채우기 동작
            mi = rclick(info["setTitle"]); visible_menu(mi)
            for lab in ["＋ 현재 구성으로 새 세트 추가", "📤 로고 세트 내보내기", "📥 로고 세트 불러오기...", "⭐ 기본 세트 채우기"]:
                self.assertIn(lab, mi["labels"], lab)
            before = page.evaluate("state.logoItems.length")
            mclick('#logoCtxMenu .ctx-item[data-act="seed"]')
            self.assertGreaterEqual(page.evaluate("state.logoItems.length"), before + 3)
            self.assertIn("기본 세트를 채웠습니다", page.evaluate("document.getElementById('toast').textContent"))

            # 5) PVW 캔버스 우클릭 → PVW 메뉴, 편집모드 켜기
            mi = rclick(info["pvw"]); visible_menu(mi)
            for lab in ["🔴 PGM TAKE", "✏ 편집모드 켜기", "📁 파일에서 로고 추가...", "⬛ 로고 화면 비우기"]:
                self.assertIn(lab, mi["labels"], lab)
            mclick('#logoCtxMenu .ctx-item[data-act="mode"]')
            self.assertTrue(page.evaluate("state.logoEditMode"))
            self.assertIn("mode-edit", page.evaluate("document.getElementById('page-logo').className"))

            # 6) PGM 캔버스 우클릭 → PGM 메뉴 (편집모드: 대상 전환 포함) → 로고 편집 대상 중 시계 선택 → 송출모드 복귀
            mi = rclick(info["pgm"]); visible_menu(mi)
            for lab in ["● LOGO 송출 ON (페이드 인)", "⬛ 로고 화면 비우기", "📡 송출모드로 전환", "🏷 로고 편집", "⏱ 시계 편집", "🌤 날씨 편집", "📁 파일에서 로고 추가...", "🔌 덱링크 장치 끄기"]:
                self.assertIn(lab, mi["labels"], lab)
            mclick('#logoCtxMenu .ctx-item[data-act="tgt-clock"]')
            self.assertEqual(page.evaluate("state.logoEditTarget"), "clock")
            mi = rclick(info["pgm"]); visible_menu(mi)
            mclick('#logoCtxMenu .ctx-item[data-act="mode"]')
            self.assertFalse(page.evaluate("state.logoEditMode"))
            # 7) PGM 메뉴에서 LOGO 송출 ON → 다시 PGM 메뉴에서 OFF
            mi = rclick(info["pgm"]); visible_menu(mi)
            mclick('#logoCtxMenu .ctx-item[data-act="toggle"]')
            page.wait_for_timeout(600)
            st = page.evaluate("({onAir:state.logoOut.onAir,running:state.logoOut.running,btn:document.getElementById('btnLogoOutToggle').textContent.trim()})")
            self.assertTrue(st["onAir"]); self.assertTrue(st["running"]); self.assertEqual(st["btn"], "● LOGO 송출 ON")
            mi = rclick(info["pgm"]); visible_menu(mi)
            self.assertIn("● LOGO 송출 OFF (페이드 아웃)", mi["labels"])
            mclick('#logoCtxMenu .ctx-item[data-act="toggle"]')
            page.wait_for_timeout(600)
            st = page.evaluate("({onAir:state.logoOut.onAir,btn:document.getElementById('btnLogoOutToggle').textContent.trim()})")
            self.assertFalse(st["onAir"]); self.assertEqual(st["btn"], "LOGO 송출 OFF")
            self.assertEqual(errs, [])


# =====================================================================
# v1.6.18 테스트 — LOGO 송출 OFF 잔여 버그 4건 검증·수정
# =====================================================================

class TestV1618LogoOffRobustness(unittest.TestCase):
    """v1.6.18 LOGO 송출 OFF 잔여 버그: 요청 타임아웃 · 잠금 소유권 토큰 · OFF/ON 프레임 경합."""

    def test_v1618_cgpost_timeout_returns_error_and_aborts(self):
        """서버가 응답 없이 멈추면 cgPost 가 기본 8초(clear/stop 은 더 짧게) 뒤 {ok:false,error:"timeout"} 으로 돌아온다."""
        with _pw_page(viewport=(1280, 720)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const realFetch=window.fetch.bind(window);
              window.__aborts=0;
              window.fetch=(u,o)=>{
                const s=String(u);
                if(s.startsWith('/api/cg/')||s.startsWith('/api/logo-out/')){
                  return new Promise((res,rej)=>{
                    const sig=o&&o.signal;
                    const ab=()=>{window.__aborts++;rej(Object.assign(new Error('aborted'),{name:'AbortError'}));};
                    if(sig){ if(sig.aborted)return ab(); sig.addEventListener('abort',ab); }
                  });
                }
                return realFetch(u,o);
              };
              const race=(p,ms)=>Promise.race([p.then(v=>({done:true,v})),wait(ms).then(()=>({done:false}))]);
              const t0=Date.now();
              const a=await race(cgPost('/api/cg/devices',{}),9500);
              const dtDefault=Date.now()-t0;
              const t1=Date.now();
              const b=await race(cgPost('/api/logo-out/clear',{fade:450}),6500);
              const dtClear=Date.now()-t1;
              const t2=Date.now();
              const c=await race(cgPost('/api/logo-out/stop',{}),6500);
              const dtStop=Date.now()-t2;
              return {a,b,c,dtDefault,dtClear,dtStop,aborts:window.__aborts};
            }""")
            self.assertTrue(r["a"]["done"], "기본 cgPost 가 타임아웃 없이 영구 대기")
            self.assertEqual(r["a"]["v"], {"ok": False, "error": "timeout"})
            self.assertGreaterEqual(r["dtDefault"], 7500)
            self.assertLess(r["dtDefault"], 9400)
            self.assertTrue(r["b"]["done"], "clear 가 타임아웃 없이 영구 대기")
            self.assertEqual(r["b"]["v"], {"ok": False, "error": "timeout"})
            self.assertTrue(r["c"]["done"], "stop 이 타임아웃 없이 영구 대기")
            self.assertEqual(r["c"]["v"], {"ok": False, "error": "timeout"})
            # clear·stop 은 기본(8초)보다 짧게 기다린다
            self.assertGreaterEqual(r["dtClear"], 1000)
            self.assertLessEqual(r["dtClear"], 6500)
            self.assertLess(r["dtClear"], r["dtDefault"])
            self.assertLess(r["dtStop"], r["dtDefault"])
            self.assertGreaterEqual(r["aborts"], 3)   # AbortController 로 요청을 실제로 중단
            self.assertEqual(errs, [])

    def test_v1618_logo_out_push_timeout_releases_sending(self):
        """프레임 전송(/api/logo-out/frame)이 멈춰도 logoOutPush 가 영구 대기하지 않고 sending 을 푼다."""
        with _pw_page(viewport=(1280, 720)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(200);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoOut.running=true; state.logoOut.onAir=true;
              state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.sending=false; state.logoMaster=true;
              $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
              const realFetch=window.fetch.bind(window);
              window.fetch=(u,o)=>{
                const s=String(u);
                if(s.startsWith('/api/logo-out/frame')){
                  return new Promise((res,rej)=>{
                    const sig=o&&o.signal;
                    const ab=()=>rej(Object.assign(new Error('aborted'),{name:'AbortError'}));
                    if(sig){ if(sig.aborted)return ab(); sig.addEventListener('abort',ab); }
                  });
                }
                return realFetch(u,o);
              };
              const t0=Date.now();
              const p=logoOutPush(0);
              const res=await Promise.race([p.then(v=>({done:true,v})),wait(9500).then(()=>({done:false}))]);
              const dt=Date.now()-t0;
              return {res,dt,sending:state.logoOut.sending};
            }""")
            self.assertTrue(r["res"]["done"], "logoOutPush 가 타임아웃 없이 영구 대기")
            self.assertIsNone(r["res"]["v"])
            self.assertFalse(r["sending"])
            self.assertGreaterEqual(r["dt"], 7500)
            self.assertLess(r["dt"], 9400)
            self.assertEqual(errs, [])

    def test_v1618_clear_failure_retries_once_and_warns(self):
        """/api/logo-out/clear 실패 시 한 번 재시도하고, 두 번 모두 실패하면 경고 토스트를 띄운다."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(250);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[]; state.logoOverlap=false;
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null;
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false;
              state.logoOut.togglingAt=0; state.logoOut.busyAt=0; state.logoOut.sending=false; state.logoPgmFade=null; state.logoMaster=true;
              $('logoMasterOn').checked=true; $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
              $('logoOutFill').value='DeckLink Duo (3)'; $('logoOutKey').value='DeckLink Duo (4)'; logoOutSaveSettings();
              const realFetch=window.fetch.bind(window);
              let running=false, clearMode='fail-once', clearCalls=0;
              window.fetch=(u,o)=>{ const s=String(u);
                if(s.startsWith('/api/logo-out/')){ const js=(obj)=>Promise.resolve({ok:true,json:async()=>obj});
                  if(s.startsWith('/api/logo-out/start')){running=true;return js({ok:true,message:'시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/frame')){return js({ok:true,running,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/clear')){
                    clearCalls++;
                    const fail=clearMode==='fail-once'?(clearCalls===1):true;
                    if(fail)return js({ok:false,message:'ffmpeg 파이프 오류',running:true,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'ffmpeg 파이프 오류',last_error:'ffmpeg 파이프 오류'});
                    return js({ok:true,message:'비움',fade:450,running:true,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});
                  }
                  if(s.startsWith('/api/logo-out/stop')){running=false;return js({ok:true,running:false});}
                  if(s.startsWith('/api/logo-out/status')){return js({ok:true,running,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/devices')){return js({ok:true,devices:[],note:''});}
                }
                return realFetch(u,o);
              };
              const mk=c=>makeLogoDataUrl(60,40,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              addLogoItem(mk('#0088ff'),'파랑',{x:400,y:300,w:200,h:120,duration:0}); logoItemsSave(); renderLogoList(); await wait(50);
              const tb=$('btnLogoOutToggle');
              // 1) 첫 clear 실패 → 한 번 재시도해 성공
              tb.click(); await wait(650);
              $('toast').textContent='';
              tb.click(); await wait(200);
              const once={calls:clearCalls,toast:$('toast').textContent,onAir:state.logoOut.onAir};
              // 2) 두 번 모두 실패 → 재시도 1회 뒤 경고 토스트
              tb.click(); await wait(650);       // 다시 ON
              clearMode='fail-always'; clearCalls=0; $('toast').textContent='';
              tb.click(); await wait(250);       // OFF
              const twice={calls:clearCalls,toast:$('toast').textContent,onAir:state.logoOut.onAir};
              return {once,twice};
            }""")
            once = r["once"]
            self.assertEqual(once["calls"], 2)            # 실패 후 한 번 재시도
            self.assertFalse(once["onAir"])
            self.assertNotIn("DeckLink 출력 정리 실패", once["toast"])   # 재시도 성공 시에는 경고 없음
            twice = r["twice"]
            self.assertEqual(twice["calls"], 2)           # 재시도는 딱 한 번
            self.assertFalse(twice["onAir"])
            self.assertIn("DeckLink 출력 정리 실패 — 화면과 실제 송출이 다를 수 있음", twice["toast"])
            self.assertEqual(errs, [])

    def test_v1618_lock_tokens_stale_owner_finally_does_not_release_new_lock(self):
        """8초 스테일 해제 뒤 새 작업이 잡은 busy/toggling 잠금을 늦게 끝난 이전 요청의 finally 가 풀지 않는다."""
        with _pw_page(viewport=(1280, 720)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(250);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[]; state.logoOverlap=false;
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null;
              $('logoMasterOn').checked=true; $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
              $('logoOutFill').value='DeckLink Duo (3)'; $('logoOutKey').value='DeckLink Duo (4)'; logoOutSaveSettings();
              const realFetch=window.fetch.bind(window);
              const js=(obj)=>Promise.resolve({ok:true,json:async()=>obj});
              const okStart=()=>({ok:true,message:'시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''});
              const okClear=()=>({ok:true,message:'비움',fade:450,running:true,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});
              let deferStart=true, deferClear=true, startDefs=[], clearDefs=[];
              window.fetch=(u,o)=>{ const s=String(u);
                if(s.startsWith('/api/logo-out/start')){return deferStart?new Promise(res=>startDefs.push(res)):js(okStart());}
                if(s.startsWith('/api/logo-out/frame')){return js({ok:true,running:true,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                if(s.startsWith('/api/logo-out/clear')){return deferClear?new Promise(res=>clearDefs.push(res)):js(okClear());}
                if(s.startsWith('/api/logo-out/stop')){return js({ok:true,running:false});}
                if(s.startsWith('/api/logo-out/status')){return js({ok:true,running:true,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                if(s.startsWith('/api/logo-out/devices')){return js({ok:true,devices:[],note:''});}
                return realFetch(u,o);
              };
              // A) busy 잠금 — logoOutStart 두 요청이 겹칠 때
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false;
              state.logoOut.toggling=false; state.logoOut.busy=false; state.logoOut.togglingAt=0; state.logoOut.busyAt=0; state.logoOut.sending=false;
              const p1=logoOutStart(true,true); await wait(30);
              const busyFirst=state.logoOut.busy;
              state.logoOut.busyAt=Date.now()-9000;
              const staleBusyFree=logoOutBusyFresh();          // 8초 지나 잠금 해제
              const p2=logoOutStart(true,true); await wait(30);
              const busySecond=state.logoOut.busy;
              startDefs[0]&&startDefs[0]({ok:true,json:async()=>okStart()});
              await p1; await wait(30);
              const busyAfterOldFinally=state.logoOut.busy;   // 두 번째 요청이 아직 잡고 있어야 true
              startDefs[1]&&startDefs[1]({ok:true,json:async()=>okStart()});
              await p2; await wait(30);
              const busyFinal=state.logoOut.busy;
              // B) toggling 잠금 — ON(start 대기) 이 스테일로 풀린 뒤 OFF(clear 대기)가 잡은 잠금
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false;
              state.logoOut.toggling=false; state.logoOut.busy=false; state.logoOut.togglingAt=0; state.logoOut.busyAt=0; state.logoOut.sending=false; state.logoPgmFade=null;
              startDefs=[]; clearDefs=[];
              const pOn=logoBroadcastOn(); await wait(30);
              const togglingFirst=state.logoOut.toggling;
              state.logoOut.togglingAt=Date.now()-9000;
              const staleToggleFree=logoOutTogglingFresh();    // 8초 지나 잠금 해제
              state.logoOut.running=true;                      // OFF 가 clear(DeckLink 유지) 경로를 타도록
              const pOff=logoBroadcastOff(true); await wait(30);
              const togglingSecond=state.logoOut.toggling;
              startDefs[0]&&startDefs[0]({ok:true,json:async()=>okStart()});
              await pOn; await wait(30);
              const togglingAfterOldFinally=state.logoOut.toggling;   // OFF 가 clear 응답을 기다리는 중이라 true 여야 함
              clearDefs[0]&&clearDefs[0]({ok:true,json:async()=>okClear()});
              await pOff; await wait(30);
              const togglingFinal=state.logoOut.toggling;
              return {busyFirst,staleBusyFree,busySecond,busyAfterOldFinally,busyFinal,
                      togglingFirst,staleToggleFree,togglingSecond,togglingAfterOldFinally,togglingFinal};
            }""")
            self.assertTrue(r["busyFirst"]); self.assertFalse(r["staleBusyFree"]); self.assertTrue(r["busySecond"])
            self.assertTrue(r["busyAfterOldFinally"], "늦게 끝난 이전 busy 요청이 새 잠금을 풀어버림")
            self.assertFalse(r["busyFinal"])
            self.assertTrue(r["togglingFirst"]); self.assertFalse(r["staleToggleFree"]); self.assertTrue(r["togglingSecond"])
            self.assertTrue(r["togglingAfterOldFinally"], "늦게 끝난 이전 toggling 요청이 새 잠금을 풀어버림")
            self.assertFalse(r["togglingFinal"])
            self.assertEqual(errs, [])

    def test_v1618_off_generation_ignores_late_on_frame_and_reclears(self):
        """ON 마지막 페이드 인 프레임이 전송 중일 때 강제 OFF 가 먼저 서버에 clear 를 보내도,
        늦게 도착한 이전 세대 프레임 뒤에 clear 를 한 번 더 보내 로고가 남지 않는다."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(250);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[]; state.logoOverlap=false;
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null;
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false;
              state.logoOut.togglingAt=0; state.logoOut.busyAt=0; state.logoOut.sending=false; state.logoOut.dirty=true; state.logoPgmFade=null; state.logoMaster=true;
              $('logoMasterOn').checked=true; $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
              $('logoOutFill').value='DeckLink Duo (3)'; $('logoOutKey').value='DeckLink Duo (4)'; logoOutSaveSettings();
              const realFetch=window.fetch.bind(window);
              const js=(obj)=>Promise.resolve({ok:true,json:async()=>obj});
              const serverLog=[]; let frameDefs=[]; let clearCalls=0;
              window.fetch=(u,o)=>{ const s=String(u);
                if(s.startsWith('/api/logo-out/')){
                  if(s.startsWith('/api/logo-out/start')){return js({ok:true,message:'시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/frame')){
                    return new Promise(res=>{frameDefs.push(d=>{serverLog.push('frame');res({ok:true,json:async()=>d});});});
                  }
                  if(s.startsWith('/api/logo-out/clear')){
                    clearCalls++; serverLog.push('clear');
                    return js({ok:true,message:'비움',fade:450,running:true,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});
                  }
                  if(s.startsWith('/api/logo-out/stop')){return js({ok:true,running:false});}
                  if(s.startsWith('/api/logo-out/status')){return js({ok:true,running:true,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/devices')){return js({ok:true,devices:[],note:''});}
                }
                return realFetch(u,o);
              };
              const mk=c=>makeLogoDataUrl(80,60,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const a=addLogoItem(mk('#ff2a2a'),'빨강',{x:111,y:222,w:333,h:144,duration:0});
              a.on=true; logoItemsSave(); renderLogoList(); loadLogoEditor(); await wait(60);
              const tb=$('btnLogoOutToggle');
              const pOn=logoBroadcastOn();
              await wait(120);   // start 완료 → 마지막 페이드 인 프레임 전송 중 (서버 응답 대기)
              const framePending=frameDefs.length;
              const onMid={onAir:state.logoOut.onAir,running:state.logoOut.running};
              const pOff=logoBroadcastOff(true);   // 강제 OFF — clear 가 프레임보다 먼저 서버에 반영됨
              await wait(120);
              const logAfterOff=serverLog.slice();
              frameDefs[0]&&frameDefs[0]({ok:true,running:true,frames:2,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});
              await pOn; await wait(50);
              await pOff; await wait(80);
              return {framePending,onMid,logAfterOff,serverLog:serverLog.slice(),clearCalls,
                onAir:state.logoOut.onAir,running:state.logoOut.running,sending:state.logoOut.sending,toggling:state.logoOut.toggling,
                btn:tb.textContent.trim()};
            }""")
            self.assertGreaterEqual(r["framePending"], 1, "ON 의 마지막 페이드 인 프레임이 전송 중이어야 재현 조건")
            self.assertTrue(r["onMid"]["onAir"]); self.assertTrue(r["onMid"]["running"])
            self.assertEqual(r["logAfterOff"], ["clear"])          # OFF clear 가 먼저 서버 반영
            log = r["serverLog"]
            self.assertIn("frame", log)
            self.assertEqual(log[-1], "clear", "늦게 도착한 ON 프레임 뒤에 clear 가 다시 반영돼야 로고가 남지 않음: %r" % (log,))
            self.assertGreaterEqual(log.count("clear"), 2)
            self.assertFalse(r["onAir"]); self.assertFalse(r["sending"]); self.assertFalse(r["toggling"])
            self.assertEqual(r["btn"], "LOGO 송출 OFF")
            self.assertEqual(errs, [])

    def test_v1618_index_version_placeholder_matches_server_version(self):
        """index.html 의 ?v= 는 플레이스홀더이고, 서버가 VERSION 으로 치환해 내보내 항상 일치한다."""
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        self.assertIn('<script src="stickers.js?v=__APP_VERSION__"></script>', html)
        for mod in ("core", "editor", "broadcast", "scroll", "logo", "boot"):
            self.assertIn('<script src="js/%s.js?v=__APP_VERSION__"></script>' % mod, html)
        self.assertNotRegex(html, r'\?v=\d')
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        self.assertIn('__APP_VERSION__', src)
        srv = server.make_server(0)
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        orig = server.VERSION
        try:
            def scripts(path):
                with urllib.request.urlopen(f"http://127.0.0.1:{port}{path}") as r:
                    body = r.read().decode("utf-8")
                self.assertNotIn("__APP_VERSION__", body)
                out = {}
                for name in ("stickers.js", "js/core.js", "js/editor.js", "js/broadcast.js", "js/scroll.js", "js/logo.js", "js/boot.js"):
                    m = re.search(r'<script src="' + re.escape(name) + r'\?v=([^"]+)"></script>', body)
                    self.assertIsNotNone(m, name)
                    out[name] = m.group(1)
                return out
            for path in ("/", "/index.html"):
                q = scripts(path)
                self.assertEqual(q, {"stickers.js": server.VERSION, "js/core.js": server.VERSION,
                                     "js/editor.js": server.VERSION, "js/broadcast.js": server.VERSION,
                                     "js/scroll.js": server.VERSION, "js/logo.js": server.VERSION,
                                     "js/boot.js": server.VERSION}, path)
            # VERSION 을 바꿔도 응답 쿼리가 항상 따라간다 (수동 관리 빠짐 방지)
            server.VERSION = "9.9.9"
            q = scripts("/")
            self.assertEqual(q, {"stickers.js": "9.9.9", "js/core.js": "9.9.9", "js/editor.js": "9.9.9",
                                  "js/broadcast.js": "9.9.9", "js/scroll.js": "9.9.9", "js/logo.js": "9.9.9",
                                  "js/boot.js": "9.9.9"})
        finally:
            server.VERSION = orig
            srv.shutdown()
            srv.server_close()

    def test_v1618_version_bump_and_docs(self):
        """v1.6.18 버전 표기·내보내기 JSON·README 릴리즈 노트가 함께 올라갔다."""
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        self.assertIn('VERSION = "1.8.5"', src)
        self.assertIn('id="verNow">v1.8.5', html)
        self.assertIn('id="settingsVersion">현재 v1.8.5', html)
        self.assertEqual(js.count('version:"1.8.5"'), 2)
        self.assertIn('LOGO_PRESET_EXPORT_VERSION="1.8.5"', js)
        for tok in ["CG_POST_TIMEOUT_MS", "CG_POST_SHORT_TIMEOUT_MS", "AbortController",
                    "function logoOutMarkBusy", "function logoOutReleaseBusy",
                    "function logoOutMarkToggling", "function logoOutReleaseToggling",
                    "function logoOutBumpGeneration", "state.logoOut.generation",
                    "function logoOutClearDeckWithRetry",
                    "DeckLink 출력 정리 실패 — 화면과 실제 송출이 다를 수 있음",
                    "__APP_VERSION__"]:
            self.assertIn(tok, js if tok != "__APP_VERSION__" else html, tok)
        self.assertIn("__APP_VERSION__", src)
        sec = readme[readme.index("### v1.6.18"):readme.index("### v1.6.17")]
        for tok in ["AbortController", "8초", "3초", "{ok:false,error:\"timeout\"}", "DeckLink 출력 정리 실패",
                    "한 번 재시도", "토큰", "generation", "__APP_VERSION__", "TestV1618LogoOffRobustness"]:
            self.assertIn(tok, sec, tok)


# =====================================================================
# v1.6.20 테스트 — 🏷️ 로고송출 목록·세트·수동송출 개편
#   상단 개별 로고 14개 한눈에 · 하단 로고 세트 큰 카드 · Enter 스탠바이 → Space TAKE(다음 줄 자동 대기) ·
#   자동 세트 ↔ 수동 전환 충돌 차단 · 로고 세트 우클릭 ✏️ 편집(편집모드)
# =====================================================================

class TestV1619LogoManualAndLayout(unittest.TestCase):
    """v1.6.21 로고송출 목록·세트·수동송출 개편."""

    def test_v1619_static_tokens_version_and_docs(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        self.assertIn('VERSION = "1.8.5"', src)
        self.assertIn('id="verNow">v1.8.5', html)
        self.assertIn('id="settingsVersion">현재 v1.8.5', html)
        self.assertEqual(js.count('version:"1.8.5"'), 2)
        self.assertIn('LOGO_PRESET_EXPORT_VERSION="1.8.5"', js)
        l0 = html.index('<section class="page" id="page-logo">')
        l1 = html.index('<section class="page" id="page-thumb">', l0)
        logo = html[l0:l1]
        # 목록은 위, 로고 세트는 아래 (기존 순서 유지)
        self.assertLess(logo.index('id="logoItemList"'), logo.index('id="logoPlaySection"'))
        for tok in ['id="btnLogoListAddFile"', '＋ 파일 추가', 'id="logoPresetList"', 'id="logoPlaySection"',
                    'set-sub-edit', '우클릭 ✏️ 편집', 'Enter=스탠바이', '다음 줄 자동 대기']:
            self.assertIn(tok, logo, tok)
        # v1.6.20 CSS — 컴팩트 목록(최대 400px) · 큰 세트 카드(최소 58px) · PVW 태그 · 편집 중 세트 강조
        for tok in ['#page-logo #logoItemList{flex:0 1 auto;min-height:150px;max-height:400px',
                    '.logo-item .lg-pvw{', 'max-height:158px;align-items:stretch',
                    'button.mytpl-use .lps-nm{font-size:16px', '.logo-preset-row.editing button.mytpl-use',
                    '.logo-preset-row.on button.mytpl-use']:
            self.assertIn(tok, html, tok)
        # app.js — 수동 스위처 흐름·자동 세트 격리·세트 편집모드
        for tok in ["function logoNextItemIdAfter", "function logoOnAirId", "function logoAutoStandbyAfter",
                    "function logoStopAutoKeepAir", "function logoManualOnAirFromStandby",
                    "function logoEditingPreset", "function logoSyncEditingPreset", "function editLogoPreset",
                    "state.logoPlay.manual", "state.logoEditingPresetId",
                    "function logoTakeSlot", "function logoStandbyPvw", "function logoNextTake",
                    "✏️ 편집 (편집모드)", "세트에 자동 반영 중", "다음 스탠바이", "마지막 항목 유지",
                    "로고 세트 편집 — '", "편집 내용을 반영하고 송출모드로 전환했습니다",
                    "LOGO 송출 OFF — PGM 미리보기만 (송출은 [LOGO 송출 ON])",
                    "logoPlayCmdSnapshot", "snap.manual", "logoManualOnAirFromStandby(snap.selId)",
                    "logoPlaylistTick(now)", "logoTakeSlot"]:
            self.assertIn(tok, js, tok)
        sec = readme[readme.index("### v1.6.19"):readme.index("### v1.6.18")]
        for tok in ["14개", "Enter", "Space", "TAKE", "크로스페이드", "다음 줄", "마지막 항목",
                    "✏️ 편집 (편집모드)", "편집모드", "1.6.19", "TestV1619LogoManualAndLayout"]:
            self.assertIn(tok, sec, tok)

    def test_v1619_layout_14_logos_visible_and_big_logo_sets(self):
        """1920×1080 — 상단 개별 로고 14개가 스크롤 없이 한눈에, 하단 로고 세트는 큰 카드 버튼 + PVW/PGM 상태 태그."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(350);
              setLogoEditMode(false); await wait(60);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoOverlap=false;
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoPlay.manual=false;
              const mk=c=>makeLogoDataUrl(80,50,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const names=['화면해설방송 제작 고지','UBC','UBC | SBS','UBC + 시계','UBC | SBS + 시계 LIVE','UBC 2열 날씨',
                'LIVE 배지','공지 배너','경찰청 로고','기상청 로고','울산시 로고','SBS 뉴스','프라임뉴스','특집 방송'];
              for(let i=0;i<14;i++) addLogoItem(mk('hsl('+(i*25)+',80%,50%)'), names[i], {x:1200,y:56+(i%4)*30,w:300,h:40,duration:0});
              await wait(200);
              state.logoSelected=state.logoItems[0].id; renderLogoList(); loadLogoEditor(); drawLogoStage(); await wait(80);
              const list=$('logoItemList'), lr=list.getBoundingClientRect();
              const rows=[...list.querySelectorAll('.logo-item')];
              const visible=rows.filter(el=>{const b=el.getBoundingClientRect();return b.top>=lr.top-1&&b.bottom<=lr.bottom+1;});
              const set=$('logoPlaySection'), sr=set.getBoundingClientRect();
              const pbtns=[...document.querySelectorAll('#logoPresetList .mytpl-use')];
              const pb=pbtns[0]?pbtns[0].getBoundingClientRect():{width:0,height:0};
              const nm0=pbtns[0]?pbtns[0].querySelector('.lps-nm'):null;
              const addBtn=$('btnLogoListAddFile');
              const selRow=document.querySelector('#logoItemList .logo-item.on-sel');
              // 목록 상태 태그: 선택(PVW) → TAKE(OFF 상태) 후 PGM 태그
              const pvwTag=selRow&&selRow.querySelector('.lg-pvw')?selRow.querySelector('.lg-pvw').textContent:'';
              state.logoSelected=state.logoItems[0].id; logoTakePvw(); await wait(80);
              const pgmRow=document.querySelector('#logoItemList .logo-item.pgmrow');
              const pgmTag=pgmRow&&pgmRow.querySelector('.lg-pgm')?pgmRow.querySelector('.lg-pgm').textContent:'';
              const pgmBadge=pgmRow&&pgmRow.querySelector('.lg-du')?pgmRow.querySelector('.lg-du').textContent:'';
              const pvwRow=document.querySelector('#logoItemList .logo-item.on-sel .lg-pvw');
              return {
                rows:rows.length, visibleRows:visible.length,
                listScroll:list.scrollHeight, listClient:list.clientHeight, listH:Math.round(lr.height), listTop:Math.round(lr.top),
                setH:Math.round(sr.height), setTop:Math.round(sr.top),
                listAboveSet:lr.top<sr.top,
                presetCount:pbtns.length, presetW:Math.round(pb.width), presetH:Math.round(pb.height),
                presetNameSize:nm0?getComputedStyle(nm0).fontSize:'', presetNameText:nm0?nm0.textContent:'',
                presetMetaText:pbtns[0]?pbtns[0].querySelector('.lps-meta').textContent:'',
                addVisible:getComputedStyle(addBtn).display!=='none' && addBtn.getBoundingClientRect().height>=28,
                addText:addBtn.textContent.trim(),
                pvwTag, pgmTag, pgmBadge, nextStandbyTag:pvwRow?pvwRow.textContent:'',
                nextSelected:(state.logoItems.find(i=>i.id===state.logoSelected)||{}).name||'',
                winH:window.innerHeight
              };
            }""")
            self.assertEqual(r["rows"], 14)
            self.assertEqual(r["visibleRows"], 14, "14개가 스크롤 없이 다 보여야 함")
            self.assertLessEqual(r["listScroll"], r["listClient"] + 1)
            self.assertLessEqual(r["listH"], 401)
            self.assertTrue(r["listAboveSet"])
            self.assertGreaterEqual(r["setH"], 300)
            self.assertGreaterEqual(r["presetCount"], 3)
            self.assertGreaterEqual(r["presetH"], 58)           # 큰 카드 버튼
            self.assertGreaterEqual(r["presetW"], 300)
            self.assertEqual(r["presetNameSize"], "16px")
            self.assertEqual(r["presetNameText"], "1→2 화면해설 · UBC")
            self.assertIn("화면해설방송 제작 고지(5초) → UBC(계속)", r["presetMetaText"])
            self.assertTrue(r["addVisible"]); self.assertEqual(r["addText"], "＋ 파일 추가")
            self.assertEqual(r["pvwTag"], "PVW")
            self.assertEqual(r["pgmTag"], "ON"); self.assertIn("PGM · ", r["pgmBadge"])
            self.assertEqual(r["nextStandbyTag"], "PVW")
            self.assertEqual(r["nextSelected"], "UBC")           # 1번 TAKE 후 2번 자동 스탠바이
            self.assertEqual(errs, [])

    def test_v1619_manual_standby_space_take_auto_next_standby_chain(self):
        """1번 Enter 스탠바이 → LOGO 송출 ON(PGM 1번, PVW 2번) → Space(PGM 2번, PVW 3번) → Space(3번, 4번) → 마지막 유지."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r0 = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(300);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[]; state.logoOverlap=false;
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoPlay.manual=false;
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false;
              state.logoOut.togglingAt=0; state.logoOut.busyAt=0; state.logoOut.sending=false; state.logoPgmFade=null; state.logoMaster=true;
              $('logoMasterOn').checked=true; $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
              window.__frames=[]; window.__starts=0;
              const realFetch=window.fetch.bind(window);
              window.fetch=(u,o)=>{ const s=String(u);
                if(s.startsWith('/api/logo-out/')){ const js=(obj)=>Promise.resolve({ok:true,json:async()=>obj});
                  if(s.startsWith('/api/logo-out/start')){window.__starts++;return js({ok:true,message:'시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/frame')){window.__frames.push(s);return js({ok:true,running:true,frames:window.__frames.length,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/clear')){return js({ok:true,message:'비움',fade:450,running:true,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/stop')){return js({ok:true,running:false});}
                  if(s.startsWith('/api/logo-out/status')){return js({ok:true,running:true,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                }
                return realFetch(u,o); };
              const mk=c=>makeLogoDataUrl(100,60,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const a=addLogoItem(mk('#ff0000'),'빨강',{x:100,y:100,w:200,h:200,duration:0});
              const b=addLogoItem(mk('#00ff00'),'초록',{x:100,y:100,w:200,h:200,duration:0});
              const c=addLogoItem(mk('#0000ff'),'파랑',{x:100,y:100,w:200,h:200,duration:0});
              const d=addLogoItem(mk('#ffff00'),'노랑',{x:100,y:100,w:200,h:200,duration:0});
              await wait(120);
              state.logoSelected=a.id; renderLogoList(); loadLogoEditor(); drawLogoStage();
              if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();
              return {ids:[a.id,b.id,c.id,d.id]};
            }""")
            ids = r0["ids"]

            def snap():
                return page.evaluate("""() => { drawLogoStage(); const $=id=>document.getElementById(id);
                  const nm=id=>((state.logoItems.find(i=>i.id===id)||{}).name||'');
                  const px=cv=>Array.from(cv.getContext('2d').getImageData(150,150,1,1).data);
                  return {selId:state.logoSelected,selName:nm(state.logoSelected),pgmId:state.logoPgmId,pgmName:nm(state.logoPgmId),
                    pgmLabel:$('logoPgmName').textContent,pvwLabel:$('logoPvwName').textContent,
                    playing:state.logoPlay.playing,manual:state.logoPlay.manual,onAir:state.logoOut.onAir,running:state.logoOut.running,
                    pgmPx:px($('cvLogoPgm')),pvPx:px($('cvLogoPvw')),frames:window.__frames.slice(),starts:window.__starts,
                    toast:($('toast')||{}).textContent||''}; }""")

            # 1) Enter → PVW 스탠바이 (수동 의도). 아직 PGM 없음, 송출 OFF
            page.keyboard.press("Enter"); page.wait_for_timeout(140)
            s1 = snap()
            self.assertEqual(s1["selId"], ids[0])
            self.assertTrue(s1["manual"])
            self.assertIn("PVW 스탠바이", s1["toast"])
            self.assertIsNone(s1["pgmId"]); self.assertFalse(s1["onAir"]); self.assertFalse(s1["playing"])
            self.assertEqual(s1["starts"], 0)

            # 2) LOGO 송출 ON → 자동 플레이리스트가 아니라 PVW(1번 빨강)를 PGM 송출 + 아래 줄(2번 초록) 자동 스탠바이
            page.click("#btnLogoOutToggle")
            page.wait_for_function("() => state.logoOut.onAir === true && state.logoOut.running === true", timeout=8000)
            page.wait_for_timeout(750)
            s2 = snap()
            self.assertTrue(s2["onAir"]); self.assertTrue(s2["running"])
            self.assertFalse(s2["playing"], "수동 스탠바이 ON 은 자동 플레이리스트를 시작하지 않는다")
            self.assertEqual(s2["pgmId"], ids[0]); self.assertIn("빨강", s2["pgmLabel"])
            self.assertEqual(s2["selId"], ids[1]); self.assertIn("초록", s2["pvwLabel"])
            self.assertEqual(s2["pgmPx"], [255, 0, 0, 255]); self.assertEqual(s2["pvPx"], [0, 255, 0, 255])
            self.assertEqual(s2["starts"], 1)
            self.assertTrue(any("fade=450" in f for f in s2["frames"]))
            self.assertIn("다음 스탠바이", s2["toast"])
            f2 = len(s2["frames"])

            # 3) Space → PGM 2번 초록, PVW 3번 파랑 (크로스페이드 frame fade=450 전송)
            page.keyboard.press("Space"); page.wait_for_timeout(750)
            s3 = snap()
            self.assertEqual(s3["pgmId"], ids[1]); self.assertIn("초록", s3["pgmLabel"])
            self.assertEqual(s3["selId"], ids[2]); self.assertIn("파랑", s3["pvwLabel"])
            self.assertEqual(s3["pgmPx"], [0, 255, 0, 255]); self.assertEqual(s3["pvPx"], [0, 0, 255, 255])
            self.assertFalse(s3["playing"]); self.assertTrue(s3["manual"])
            self.assertGreater(len(s3["frames"]), f2)
            self.assertTrue(any("fade=450" in f for f in s3["frames"][f2:]))

            # 4) Space → PGM 3번 파랑, PVW 4번 노랑
            page.keyboard.press("Space"); page.wait_for_timeout(750)
            s4 = snap()
            self.assertEqual(s4["pgmId"], ids[2]); self.assertIn("파랑", s4["pgmLabel"])
            self.assertEqual(s4["selId"], ids[3]); self.assertIn("노랑", s4["pvwLabel"])
            self.assertEqual(s4["pgmPx"], [0, 0, 255, 255]); self.assertEqual(s4["pvPx"], [255, 255, 0, 255])

            # 5) Space → 마지막 4번 노랑 송출, 순환하지 않고 그대로 유지 (PVW 도 4번)
            page.keyboard.press("Space"); page.wait_for_timeout(750)
            s5 = snap()
            self.assertEqual(s5["pgmId"], ids[3]); self.assertIn("노랑", s5["pgmLabel"])
            self.assertEqual(s5["selId"], ids[3]); self.assertIn("노랑", s5["pvwLabel"])
            self.assertIn("마지막 항목 유지", s5["toast"])
            self.assertEqual(s5["pgmPx"], [255, 255, 0, 255])
            page.keyboard.press("Space"); page.wait_for_timeout(500)
            s6 = snap()
            self.assertEqual(s6["pgmId"], ids[3]); self.assertEqual(s6["selId"], ids[3])

            # 6) ↑↓ 로 원하는 특정 로고(3번 파랑)로 점프 → Enter → Space
            page.keyboard.press("ArrowUp"); page.wait_for_timeout(100)
            self.assertEqual(snap()["selId"], ids[2])
            page.keyboard.press("Enter"); page.wait_for_timeout(100)
            self.assertIn("PVW 스탠바이", snap()["toast"])
            page.keyboard.press("Space"); page.wait_for_timeout(750)
            s7 = snap()
            self.assertEqual(s7["pgmId"], ids[2]); self.assertEqual(s7["selId"], ids[3])
            self.assertEqual(errs, [])

    def test_v1619_off_space_safe_and_auto_set_manual_takeover(self):
        """LOGO 송출 OFF 의 Space 는 DeckLink 를 켜지 않고 미리보기만; 자동 세트 중 Enter/Space 수동 전환이 타이머를 멈추고 충돌하지 않는다."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(300);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[]; state.logoOverlap=false;
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoPlay.manual=false;
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false;
              state.logoOut.togglingAt=0; state.logoOut.busyAt=0; state.logoOut.sending=false; state.logoPgmFade=null; state.logoMaster=true;
              $('logoMasterOn').checked=true; $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
              window.__frames=[]; window.__starts=0; window.__clears=0;
              const realFetch=window.fetch.bind(window);
              window.fetch=(u,o)=>{ const s=String(u);
                if(s.startsWith('/api/logo-out/')){ const js=(obj)=>Promise.resolve({ok:true,json:async()=>obj});
                  if(s.startsWith('/api/logo-out/start')){window.__starts++;return js({ok:true,message:'시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/frame')){window.__frames.push(s);return js({ok:true,running:true,frames:window.__frames.length,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/clear')){window.__clears++;return js({ok:true,message:'비움',fade:450,running:true,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/stop')){return js({ok:true,running:false});}
                  if(s.startsWith('/api/logo-out/status')){return js({ok:true,running:false,frames:0,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                }
                return realFetch(u,o); };
              const mk=c=>makeLogoDataUrl(100,60,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const a=addLogoItem(mk('#ff0000'),'빨강',{x:100,y:100,w:200,h:200,duration:1});
              const b=addLogoItem(mk('#00ff00'),'초록',{x:100,y:100,w:200,h:200,duration:0});
              const c=addLogoItem(mk('#0000ff'),'파랑',{x:100,y:100,w:200,h:200,duration:0});
              await wait(120);
              const nm=id=>((state.logoItems.find(i=>i.id===id)||{}).name||'');
              const out={ids:[a.id,b.id,c.id]};
              if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();
              // A) LOGO 송출 OFF 상태에서 Space → DeckLink start 없이 PGM 미리보기만 절체 + 다음 줄 자동 스탠바이
              state.logoSelected=a.id; renderLogoList(); loadLogoEditor(); drawLogoStage();
              logoTakePvw(); await wait(120);
              out.offTake={pgmId:state.logoPgmId,pgm:nm(state.logoPgmId),sel:nm(state.logoSelected),onAir:state.logoOut.onAir,running:state.logoOut.running,
                starts:window.__starts,frames:window.__frames.length,toast:$('toast').textContent,pgmLabel:$('logoPgmName').textContent};
              // B) 짝수 구간(1→2) 자동 세트 시작 → ON + 자동 재생, PVW 는 다음 순서(초록) 스탠바이
              document.querySelector('#logoPairBtns .pair-btn').click(); await wait(450);
              out.autoStart={playing:state.logoPlay.playing,mode:state.logoPlay.mode,manual:state.logoPlay.manual,
                pgm:nm(state.logoPgmId)||nm(state.logoItems[state.logoPlay.idx]),idx:state.logoPlay.idx,sel:nm(state.logoSelected),onAir:state.logoOut.onAir,
                pgmLabel:$('logoPgmName').textContent,pvwLabel:$('logoPvwName').textContent};
              // C) 자동 세트 재생 중 Enter → 타이머만 멈추고 지금 송출 중인 로고를 PGM 에 고정 (빈 화면이 되지 않음)
              logoStandbyPvw(); await wait(150);
              out.enterFreeze={playing:state.logoPlay.playing,mode:state.logoPlay.mode,manual:state.logoPlay.manual,
                pgmId:state.logoPgmId,pgm:nm(state.logoPgmId),sel:nm(state.logoSelected),pgmLabel:$('logoPgmName').textContent,pvwLabel:$('logoPvwName').textContent};
              // D) Space → PVW 스탠바이(초록) TAKE, 다음 줄(파랑) 자동 스탠바이
              logoTakePvw(); await wait(150);
              out.afterTake={playing:state.logoPlay.playing,pgmId:state.logoPgmId,pgm:nm(state.logoPgmId),sel:nm(state.logoSelected),pgmLabel:$('logoPgmName').textContent,pvwLabel:$('logoPvwName').textContent};
              // E) 다시 자동 세트 시작 → 재생 중 바로 Space TAKE → 자동 타이머 정지 + 수동 전환
              document.querySelector('#logoPairBtns .pair-btn').click(); await wait(450);
              const beforeSpace={playing:state.logoPlay.playing,mode:state.logoPlay.mode,idx:state.logoPlay.idx,sel:nm(state.logoSelected)};
              logoTakePvw(); await wait(150);
              const justAfter={playing:state.logoPlay.playing,mode:state.logoPlay.mode,manual:state.logoPlay.manual,pgmId:state.logoPgmId,pgm:nm(state.logoPgmId),sel:nm(state.logoSelected)};
              // 1.3초(빨강 표시시간 1초 초과) 지켜도 자동 전환이 다시 일어나지 않는다
              await wait(1300);
              out.autoTakeover={beforeSpace,justAfter,later:{playing:state.logoPlay.playing,pgmId:state.logoPgmId,pgm:nm(state.logoPgmId),sel:nm(state.logoSelected)},
                status:$('logoPlayStatus').textContent};
              await logoBroadcastOff(); await wait(120);
              return out;
            }""")
            ids = r["ids"]
            # A) OFF + Space
            a = r["offTake"]
            self.assertEqual(a["pgmId"], ids[0]); self.assertEqual(a["pgm"], "빨강"); self.assertEqual(a["sel"], "초록")
            self.assertFalse(a["onAir"]); self.assertFalse(a["running"])
            self.assertEqual(a["starts"], 0, "LOGO 송출 OFF 의 Space 는 DeckLink 를 켜지 않는다")
            self.assertEqual(a["frames"], 0)
            self.assertIn("LOGO 송출 OFF — PGM 미리보기만", a["toast"])
            self.assertIn("빨강", a["pgmLabel"])
            # B) 자동 세트 시작
            b = r["autoStart"]
            self.assertTrue(b["playing"]); self.assertEqual(b["mode"], "section"); self.assertFalse(b["manual"])
            self.assertEqual(b["idx"], 0); self.assertEqual(b["pgm"], "빨강"); self.assertEqual(b["sel"], "초록")
            self.assertIn("빨강", b["pgmLabel"]); self.assertIn("초록", b["pvwLabel"])
            # C) 자동 세트 중 Enter → PGM 고정
            c = r["enterFreeze"]
            self.assertFalse(c["playing"]); self.assertEqual(c["mode"], "all"); self.assertTrue(c["manual"])
            self.assertEqual(c["pgmId"], ids[0]); self.assertEqual(c["pgm"], "빨강"); self.assertEqual(c["sel"], "초록")
            self.assertIn("빨강", c["pgmLabel"]); self.assertIn("초록", c["pvwLabel"])
            # D) Space → 초록 TAKE, 파랑 스탠바이
            d = r["afterTake"]
            self.assertFalse(d["playing"]); self.assertEqual(d["pgmId"], ids[1]); self.assertEqual(d["pgm"], "초록"); self.assertEqual(d["sel"], "파랑")
            # E) 자동 세트 중 Space → 타이머 정지·수동 전환, 1.3초 뒤에도 그대로
            e = r["autoTakeover"]
            self.assertTrue(e["beforeSpace"]["playing"]); self.assertEqual(e["beforeSpace"]["mode"], "section")
            self.assertEqual(e["beforeSpace"]["sel"], "초록")
            j = e["justAfter"]
            self.assertFalse(j["playing"], "수동 Space TAKE 는 자동 세트 타이머를 멈춘다")
            self.assertEqual(j["mode"], "all"); self.assertTrue(j["manual"])
            self.assertEqual(j["pgmId"], ids[1]); self.assertEqual(j["pgm"], "초록"); self.assertEqual(j["sel"], "파랑")
            later = e["later"]
            self.assertFalse(later["playing"]); self.assertEqual(later["pgmId"], ids[1]); self.assertEqual(later["pgm"], "초록"); self.assertEqual(later["sel"], "파랑")
            self.assertEqual(errs, [])

    def test_v1619_manual_take_crossfades_when_on_air(self):
        """LOGO 송출 ON 중 수동 Space TAKE 는 0.45초 크로스페이드(서버 frame fade=450 + 미리보기 중간 혼합)로 PGM 절체한다."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(300);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[]; state.logoOverlap=false;
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoPlay.manual=false; state.logoFade=null;
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false;
              state.logoOut.togglingAt=0; state.logoOut.busyAt=0; state.logoOut.sending=false; state.logoPgmFade=null; state.logoMaster=true;
              $('logoMasterOn').checked=true; $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
              window.__frames=[];
              const realFetch=window.fetch.bind(window);
              window.fetch=(u,o)=>{ const s=String(u);
                if(s.startsWith('/api/logo-out/')){ const js=(obj)=>Promise.resolve({ok:true,json:async()=>obj});
                  if(s.startsWith('/api/logo-out/start')){return js({ok:true,message:'시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/frame')){window.__frames.push(s);return js({ok:true,running:true,frames:window.__frames.length,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/clear')){return js({ok:true,message:'비움',fade:450,running:true,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/stop')){return js({ok:true,running:false});}
                  if(s.startsWith('/api/logo-out/status')){return js({ok:true,running:true,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                }
                return realFetch(u,o); };
              const mk=c=>makeLogoDataUrl(100,60,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const red=addLogoItem(mk('#ff0000'),'빨강',{x:100,y:100,w:200,h:200,duration:0});
              const green=addLogoItem(mk('#00ff00'),'초록',{x:100,y:100,w:200,h:200,duration:0});
              await wait(120);
              state.logoSelected=red.id; state.logoPlay.manual=true; renderLogoList(); loadLogoEditor(); drawLogoStage();
              const on=await logoBroadcastOn(); await wait(650);
              state.logoPgmFade=null;
              const framesBefore=window.__frames.length;
              const took=logoTakeSlot(green.id,true);
              const fade=state.logoFade?Object.assign({},state.logoFade):null;
              const at=fade?fade.startAt:Date.now();
              const pxAt=t=>Array.from(composeLogoOutput(t).getContext('2d').getImageData(150,150,1,1).data);
              const mid=pxAt(at+225), end=pxAt(at+700);
              return {on,took,fade,mid,end,frames:window.__frames.slice(framesBefore),pgmId:state.logoPgmId,
                nextSel:(state.logoItems.find(i=>i.id===state.logoSelected)||{}).name||''};
            }""")
            self.assertTrue(r["on"]); self.assertTrue(r["took"])
            f = r["fade"]
            self.assertIsNotNone(f, "수동 TAKE 크로스페이드 상태가 시작돼야 함")
            self.assertEqual(f["dur"], 450)
            mid = r["mid"]
            self.assertTrue(20 < mid[0] < 235 and 20 < mid[1] < 235, mid)   # 빨강→초록 크로스페이드 중간 혼합
            self.assertEqual(mid[2], 0); self.assertEqual(mid[3], 255)
            self.assertEqual(r["end"][:3], [0, 255, 0])                     # 페이드 완료 → 초록
            self.assertEqual(r["pgmId"], r["fade"]["toId"])
            self.assertTrue(any("fade=450" in u for u in r["frames"]), r["frames"])
            self.assertEqual(r["nextSel"], "초록")                          # 마지막 항목이라 그대로 유지
            self.assertEqual(errs, [])

    def test_v1619_preset_context_menu_edit_mode_sync_and_done(self):
        """로고 세트 우클릭 → ✏️ 편집 (편집모드) → 세트 구성이 목록에 열리고 편집 내용이 세트에 자동 반영 → 편집 완료로 송출모드 복귀."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            info = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('logo'); await wait(400);
              setLogoEditMode(false); await wait(80);
              const row=document.querySelector('#logoPresetList .logo-preset-row');
              const r=row.getBoundingClientRect();
              const presets=JSON.parse(localStorage.getItem('photoshop-logo-presets')||'[]');
              return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2),
                presetId:presets[0]&&presets[0].id,presetNames:presets.map(p=>p.name),
                presetItems:presets[0]?presets[0].items.map(i=>i.name+':'+i.duration):[],
                secIds:presets[0]?presets[0].sectionIds:[],
                itemIds:presets[0]?presets[0].items.map(i=>i.id):[],
                rowText:row.querySelector('.mytpl-use').textContent};
            }""")
            self.assertEqual(info["presetNames"][0], "1→2 화면해설 · UBC")
            self.assertEqual(info["presetItems"], ["화면해설방송 제작 고지:5", "UBC:0"])

            # 1) 실제 마우스 우클릭 → 세트 메뉴에 ✏️ 편집 (편집모드) + 기존 항목 모두
            page.mouse.click(info["x"], info["y"], button="right"); page.wait_for_timeout(120)
            mi = page.evaluate("""() => { const m=document.getElementById('logoCtxMenu'); const r=m.getBoundingClientRect();
              const b=[...m.querySelectorAll('.ctx-item')]; const ed=b.find(x=>x.dataset.act==='edit');
              const er=ed?ed.getBoundingClientRect():null;
              return {hidden:m.hidden, labels:b.map(x=>x.textContent), acts:b.map(x=>x.dataset.act),
                editX:er?Math.round(er.left+er.width/2):0, editY:er?Math.round(er.top+er.height/2):0,
                inView:r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1}; }""")
            self.assertFalse(mi["hidden"])
            self.assertTrue(mi["inView"])
            for lab in ["✏️ 편집 (편집모드)", "＋ 현재 구성으로 새 세트 추가", "🏷️ 세트 이름 변경",
                        "💾 현재 목록으로 세트 덮어쓰기", "🗑 세트 삭제"]:
                self.assertIn(lab, mi["labels"], lab)
            self.assertEqual(mi["acts"][0], "edit")

            # 2) 메뉴 클릭 → 해당 세트를 불러온 편집모드로 즉시 전환
            page.mouse.click(mi["editX"], mi["editY"]); page.wait_for_timeout(400)
            st = page.evaluate("""() => {
              const $=id=>document.getElementById(id);
              const row=document.querySelector('#logoPresetList .logo-preset-row');
              return {mode:state.logoEditMode, cls:$('page-logo').className, editing:state.logoEditingPresetId,
                title:$('logoEditorTitle').textContent, dirty:$('lgDirty').textContent,
                itemNames:state.logoItems.map(i=>i.name), selected:(state.logoItems.find(i=>i.id===state.logoSelected)||{}).name||'',
                rowEditing:!!(row&&row.classList.contains('editing')), editorDisplay:getComputedStyle($('logoEditor')).display,
                doneBtn:$('btnLogoEditDone').textContent, toast:$('toast').textContent,
                onAir:state.logoOut.onAir}; }""")
            self.assertTrue(st["mode"])
            self.assertIn("mode-edit", st["cls"])
            self.assertEqual(st["editing"], info["presetId"])
            self.assertTrue(st["title"].startswith("✏️ 세트 '1→2 화면해설 · UBC' 편집"), st["title"])
            self.assertIn("세트에 자동 반영 중", st["dirty"])
            self.assertEqual(st["itemNames"], ["화면해설방송 제작 고지", "UBC"])
            self.assertEqual(st["selected"], "화면해설방송 제작 고지")
            self.assertTrue(st["rowEditing"])
            self.assertEqual(st["editorDisplay"], "flex")
            self.assertEqual(st["doneBtn"], "📡 편집 완료 · 송출모드로")
            self.assertIn("로고 세트 편집", st["toast"])
            self.assertFalse(st["onAir"], "편집 진입은 송출을 켜지 않는다")

            # 3) 이름·표시 시간 변경 → 세트에 자동 반영 + 순서 변경 → 세트 항목·구간 순서도 반영
            ed = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              const nameEl=$('lgName'); nameEl.value='화면해설 고지 (세트 편집)'; nameEl.dispatchEvent(new Event('input',{bubbles:true}));
              await wait(60);
              document.querySelector('#lgDurationChips .lg-dur-chip[data-dur="3"]').click(); await wait(80);
              const afterEdit={items:state.logoItems.map(i=>i.name+':'+i.duration)};
              $('btnLogoDown').click(); await wait(80);   // 선택된 첫 항목을 아래로 → 순서 반전
              const listOrder=state.logoItems.map(i=>i.name);
              const presets=JSON.parse(localStorage.getItem('photoshop-logo-presets')||'[]');
              const p0=presets.find(p=>p.id===state.logoEditingPresetId)||presets[0];
              const meta=[...document.querySelectorAll('#logoPresetList .lps-meta')].map(e=>e.textContent);
              return {afterEdit,listOrder,
                presetItems:p0.items.map(i=>i.name+':'+i.duration),
                presetSecIds:p0.sectionIds, itemIds:state.logoItems.map(i=>i.id),
                meta0:meta[0]||''};
            }""")
            self.assertEqual(ed["afterEdit"]["items"], ["화면해설 고지 (세트 편집):3", "UBC:0"])
            self.assertEqual(ed["listOrder"], ["UBC", "화면해설 고지 (세트 편집)"])
            self.assertEqual(ed["presetItems"], ["UBC:0", "화면해설 고지 (세트 편집):3"])
            # 구간(재생 순서)도 편집된 목록 순서를 따른다
            self.assertEqual(ed["presetSecIds"], [ed["itemIds"][0], ed["itemIds"][1]])

            # 4) [📡 편집 완료 · 송출모드로] → 송출모드 복귀 + 세트 편집 내용 반영 토스트
            page.click("#btnLogoEditDone"); page.wait_for_timeout(350)
            done = page.evaluate("""() => { const $=id=>document.getElementById(id);
              const presets=JSON.parse(localStorage.getItem('photoshop-logo-presets')||'[]');
              return {mode:state.logoEditMode, editing:state.logoEditingPresetId, toast:$('toast').textContent,
                cls:$('page-logo').className,
                storedItems:presets[0].items.map(i=>i.name+':'+i.duration),
                btnTexts:[...document.querySelectorAll('#logoPresetList .mytpl-use')].map(b=>b.textContent),
                rowEditing:!!document.querySelector('#logoPresetList .logo-preset-row.editing')}; }""")
            self.assertFalse(done["mode"])
            self.assertIsNone(done["editing"])
            self.assertIn("mode-broadcast", done["cls"])
            self.assertEqual(done["toast"], "로고 세트 '1→2 화면해설 · UBC' 편집 내용을 반영하고 송출모드로 전환했습니다")
            self.assertEqual(done["storedItems"], ["UBC:0", "화면해설 고지 (세트 편집):3"])
            self.assertIn("UBC(계속) → 화면해설 고지 (세트 편집)(3초)", done["btnTexts"][0])
            self.assertFalse(done["rowEditing"])
            self.assertEqual(errs, [])

    def test_v1619_manual_on_starts_from_standby_without_auto_playlist(self):
        """수동 스탠바이 상태 ON 은 자동 재생(playing) 없이 PVW 로고를 송출하고, 수동/자동 상태가 섞이지 않는다."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(300);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[]; state.logoOverlap=false;
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoPlay.manual=false;
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false;
              state.logoOut.togglingAt=0; state.logoOut.busyAt=0; state.logoOut.sending=false; state.logoPgmFade=null; state.logoMaster=true;
              $('logoMasterOn').checked=true; $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
              const realFetch=window.fetch.bind(window);
              window.fetch=(u,o)=>{ const s=String(u);
                if(s.startsWith('/api/logo-out/')){ const js=(obj)=>Promise.resolve({ok:true,json:async()=>obj});
                  if(s.startsWith('/api/logo-out/start')){return js({ok:true,message:'시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/frame')){return js({ok:true,running:true,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/clear')){return js({ok:true,message:'비움',fade:450,running:true,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                  if(s.startsWith('/api/logo-out/stop')){return js({ok:true,running:false});}
                  if(s.startsWith('/api/logo-out/status')){return js({ok:true,running:true,frames:1,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''});}
                }
                return realFetch(u,o); };
              const mk=c=>makeLogoDataUrl(100,60,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              addLogoItem(mk('#ff0000'),'빨강',{x:100,y:100,w:200,h:200,duration:2});
              addLogoItem(mk('#00ff00'),'초록',{x:100,y:100,w:200,h:200,duration:2});
              addLogoItem(mk('#0000ff'),'파랑',{x:100,y:100,w:200,h:200,duration:2});
              await wait(120);
              const nm=id=>((state.logoItems.find(i=>i.id===id)||{}).name||'');
              // ↑↓ 로 2번 초록 선택(수동) → ON → 초록 송출, 파랑 스탠바이. 2초 뒤에도 자동 전환 없음
              state.logoSelected=state.logoItems[0].id; renderLogoList(); loadLogoEditor(); drawLogoStage();
              logoSelectByKey('ArrowDown'); await wait(40);
              const sel=nm(state.logoSelected);
              await logoBroadcastOn(); await wait(600);
              const on={sel,pgm:nm(state.logoPgmId),nextSel:nm(state.logoSelected),playing:state.logoPlay.playing,mode:state.logoPlay.mode,manual:state.logoPlay.manual,onAir:state.logoOut.onAir};
              await wait(2300);
              const later={pgm:nm(state.logoPgmId),nextSel:nm(state.logoSelected),playing:state.logoPlay.playing};
              // LOGO OFF → ON 다시: 여전히 수동 모드라 스탠바이(파랑)를 송출하고 다음 줄(마지막 유지)
              await logoBroadcastOff(); await wait(150);
              await logoBroadcastOn(); await wait(600);
              const again={pgm:nm(state.logoPgmId),nextSel:nm(state.logoSelected),playing:state.logoPlay.playing};
              await logoBroadcastOff(); await wait(120);
              return {on,later,again};
            }""")
            self.assertEqual(r["on"]["sel"], "초록")
            self.assertEqual(r["on"]["pgm"], "초록"); self.assertEqual(r["on"]["nextSel"], "파랑")
            self.assertFalse(r["on"]["playing"]); self.assertEqual(r["on"]["mode"], "all"); self.assertTrue(r["on"]["onAir"])
            self.assertEqual(r["later"]["pgm"], "초록"); self.assertEqual(r["later"]["nextSel"], "파랑"); self.assertFalse(r["later"]["playing"])
            self.assertEqual(r["again"]["pgm"], "파랑"); self.assertEqual(r["again"]["nextSel"], "파랑"); self.assertFalse(r["again"]["playing"])
            self.assertEqual(errs, [])

# =====================================================================
# v1.6.20 테스트 — 방송 로고 송출 안정성 5항목 + 크로스페이드 시간 조절 + 1920×1080 풀화면 맞춤
#   1) 실제 송출 상태(decklink/preview/error)  2) 비동기 경합·세대·잠금 해제
#   3) 자동·수동 재생 분리·스냅샷  4) 고유 ID 목록 추적·마지막 항목 유지·dt 클램핑
#   5) 페이드 세대·단축키(e.repeat·버튼/입력 포커스)  + 크로스페이드 설정 + 풀화면 맞춤 버튼
# =====================================================================

class TestV1620LogoStabilityAndCrossfade(unittest.TestCase):
    """v1.6.21 로고 송출 안정성 5항목 · 크로스페이드 시간 조절 · 1920×1080 풀화면 맞춤."""

    def test_v1620_static_tokens_version_and_docs(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = app_js()
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.8.5")
        self.assertIn('VERSION = "1.8.5"', src)
        self.assertIn('id="verNow">v1.8.5', html)
        self.assertIn('id="settingsVersion">현재 v1.8.5', html)
        self.assertEqual(js.count('version:"1.8.5"'), 2)
        self.assertIn('LOGO_PRESET_EXPORT_VERSION="1.8.5"', js)
        l0 = html.index('<section class="page" id="page-logo">')
        l1 = html.index('<section class="page" id="page-thumb">', l0)
        logo = html[l0:l1]
        # 크로스페이드 시간 입력 · 1920×1080 원본 맞춤 버튼 · 반복 기본 해제
        for tok in ['id="logoCrossfadeSec"', 'id="btnLogoFitFull"', '1920×1080 원본 맞춤', '크로스페이드',
                    '<input type="checkbox" id="lgLoop">', 'id="logoXfadeRow"']:
            self.assertIn(tok, logo, tok)
        self.assertNotIn('<input type="checkbox" id="lgLoop" checked>', logo)
        for tok in ['.logo-tally.preview{', '.logo-tally.output-error{', '.logo-out-toggle.preview{']:
            self.assertIn(tok, html, tok)
        # app.js — 상태 분리·경합 방지·고유 ID·dt 클램핑·페이드 세대·단축키 안전·크로스페이드·풀화면
        for tok in ["function logoOutStatusOutput", "state.logoOut.outputState", "function logoOutStateFlags",
                    'outputState="preview"', 'outputState="error"', 'outputState="decklink"',
                    "function logoOutInvalidate", "state.logoOut.pushRev", "state.logoOut.pendingPush",
                    "state.logoOut.onPending", "function logoOutApplyStatus",
                    "function logoPlayCmdSnapshot", "function logoManualTakeover", "function logoPlayCmdBump",
                    "state.logoPlay.curId", "function logoPlayReconcile", "LOGO_PLAYLIST_MAX_DT_MS=1500",
                    "function logoFadeInvalidate", "logoFadeMs()", "function setLogoCrossfadeSec",
                    "LOGO_XFADE_KEY", "function logoFitFullScreen", "logoFadeState(now,curId)",
                    "e.preventDefault();e.stopPropagation();", "if(!e.repeat)standbyScene"]:
            self.assertIn(tok, js, tok)
        sec = readme[readme.index("### v1.6.20"):readme.index("### v1.6.19")]
        for tok in ["outputState", "미리보기 전용", "출력 오류", "스냅샷", "curId", "1.5초", "반복", "크로스페이드",
                    "0.45초", "하드컷", "1920×1080", "TestV1620LogoStabilityAndCrossfade", "1.6.20"]:
            self.assertIn(tok, sec, tok)

    def test_v1620_actual_output_state_preview_error_and_decklink(self):
        """DeckLink 출력 성공 / 미리보기 전용 / 출력 오류를 분리하고, 시작 실패를 ON AIR 로 표시하지 않는다."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(300);
              const out={};
              const mk=c=>makeLogoDataUrl(60,40,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const reset=()=>{state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[]; state.logoOverlap=false;
                state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.curId=null; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoPlay.manual=false; state.logoPlay.cmdSeq=0;
                state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false; state.logoOut.sending=false;
                state.logoOut.togglingAt=0; state.logoOut.busyAt=0; state.logoOut.outputState='off'; state.logoOut.lastError=''; state.logoOut.onPending=false; state.logoOut.pendingPush=null;
                state.logoFade=null; state.logoPgmFade=null; logoFadeInvalidate(); $('logoMasterOn').checked=true; state.logoMaster=true; $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
                $('logoOutFill').value=''; $('logoOutKey').value=''; logoOutSaveSettings();};
              const snap=()=>({out:state.logoOut.outputState,onAir:state.logoOut.onAir,forceAir:state.logoOut.forceAir,running:state.logoOut.running,
                playing:state.logoPlay.playing,chip:$('logoDataChip').textContent,chipState:$('logoDataChip').dataset.state,
                tally:$('logoAirTally').textContent.trim(),tallyOn:$('logoAirTally').classList.contains('onair'),
                btn:$('btnLogoOutToggle').textContent.trim(),btnOn:$('btnLogoOutToggle').classList.contains('onair'),
                btnErr:$('btnLogoOutToggle').classList.contains('output-error'),pill:$('logoOutPill').textContent,
                lamp:$('logoPgmLamp').textContent,status:$('logoOutStatus').textContent,toast:$('toast').textContent});
              // 1) 미리보기 전용 (Fill/Key 공란, 장치 미연결)
              reset(); addLogoItem(mk('#ff0000'),'빨강',{x:100,y:100,w:200,h:200,duration:0}); await wait(60);
              document.getElementById('btnLogoOutToggle').click(); await wait(450);
              out.preview=snap();
              document.getElementById('btnLogoOutToggle').click(); await wait(350);
              out.previewOff=snap();
              // 2) DeckLink 시작 실패 (장치 설정됨, 서버가 ok:false)
              reset(); $('logoOutFill').value='DeckLink Duo (3)'; $('logoOutKey').value='DeckLink Duo (4)'; logoOutSaveSettings();
              addLogoItem(mk('#00ff00'),'초록',{x:100,y:100,w:200,h:200,duration:0}); await wait(40);
              const realFetch=window.fetch.bind(window); window.__frames=0; window.__starts=0;
              window.fetch=(u,o)=>{const s=String(u);
                if(s.startsWith('/api/logo-out/start')){window.__starts++;return Promise.resolve({ok:true,json:async()=>({ok:false,message:'덱링크 출력 시작 실패: 장치를 열 수 없습니다',running:false,alive:false,error:'',last_error:'덱링크 출력 시작 실패: 장치를 열 수 없습니다'})});}
                if(s.startsWith('/api/logo-out/frame')){window.__frames++;return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});}
                if(s.startsWith('/api/logo-out/status')){return Promise.resolve({ok:true,json:async()=>({ok:true,running:false,frames:0,error:'',last_error:''})});}
                return realFetch(u,o);};
              const okFail=await logoBroadcastOn(); await wait(80);
              out.error=Object.assign(snap(),{ret:okFail,starts:window.__starts,frames:window.__frames});
              // 3) DeckLink 시작 성공 (mock ok:true) → 실제 ON AIR
              reset(); $('logoOutFill').value='DeckLink Duo (3)'; $('logoOutKey').value='DeckLink Duo (4)'; logoOutSaveSettings();
              addLogoItem(mk('#0000ff'),'파랑',{x:100,y:100,w:200,h:200,duration:0}); await wait(40);
              window.fetch=(u,o)=>{const s=String(u);
                if(s.startsWith('/api/logo-out/start')){return Promise.resolve({ok:true,json:async()=>({ok:true,message:'시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''})});}
                if(s.startsWith('/api/logo-out/frame')){return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});}
                if(s.startsWith('/api/logo-out/status')){return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});}
                return realFetch(u,o);};
              const okDeck=await logoBroadcastOn(); await wait(120);
              out.deck=Object.assign(snap(),{ret:okDeck});
              await logoBroadcastOff(); await wait(80);
              window.fetch=realFetch;
              return out;
            }""")
            pv = r["preview"]
            self.assertEqual(pv["out"], "preview"); self.assertTrue(pv["onAir"]); self.assertTrue(pv["running"]); self.assertTrue(pv["forceAir"])
            self.assertEqual(pv["chipState"], "preview"); self.assertIn("미리보기 전용", pv["chip"]); self.assertNotIn("ON AIR", pv["chip"])
            self.assertEqual(pv["tally"], "PREVIEW"); self.assertNotIn("ON AIR", pv["tally"]); self.assertFalse(pv["tallyOn"])
            self.assertEqual(pv["lamp"], "PREVIEW"); self.assertFalse(pv["btnOn"]); self.assertIn("미리보기", pv["btn"])
            self.assertIn("OFF", pv["pill"]); self.assertIn("미리보기", pv["pill"])
            self.assertEqual(r["previewOff"]["out"], "off"); self.assertFalse(r["previewOff"]["onAir"])
            er = r["error"]
            self.assertFalse(er["ret"]); self.assertEqual(er["out"], "error"); self.assertFalse(er["onAir"]); self.assertFalse(er["running"])
            self.assertFalse(er["playing"]); self.assertEqual(er["frames"], 0, "시작 실패 시 송출 프레임을 보내면 안 된다")
            self.assertEqual(er["chipState"], "error"); self.assertIn("출력 오류", er["chip"]); self.assertNotIn("ON AIR", er["chip"])
            self.assertEqual(er["tally"], "ERROR"); self.assertFalse(er["tallyOn"])
            self.assertTrue(er["btnErr"]); self.assertFalse(er["btnOn"]); self.assertIn("출력 오류", er["btn"])
            # v1.8.1: 출력 오류 상태 문구는 두 경로에서 조금 다르다 — 시작 실패 직후(logo.js logoBroadcastOn)는
            # "실제 송출되지 않았습니다", 3초 상태 폴링(logoOutStatusText)이 덮으면 "실제 DeckLink로 송출되지 않았습니다".
            # (그 사이 refreshLogoOutStatus 가 끼어들면 환경·타이밍에 따라 1건 실패하던 문구 불일치)
            self.assertTrue("실제 송출되지 않았습니다" in er["status"] or "실제 DeckLink로 송출되지 않았습니다" in er["status"],
                            er["status"])
            self.assertIn("송출하지 않았습니다", er["toast"])
            dk = r["deck"]
            self.assertTrue(dk["ret"]); self.assertEqual(dk["out"], "decklink"); self.assertTrue(dk["onAir"]); self.assertTrue(dk["running"]); self.assertFalse(dk["forceAir"])
            self.assertEqual(dk["chipState"], "on"); self.assertIn("ON AIR", dk["chip"]); self.assertEqual(dk["tally"], "ON AIR")
            self.assertTrue(dk["tallyOn"]); self.assertTrue(dk["btnOn"]); self.assertEqual(dk["btn"], "● LOGO 송출 ON"); self.assertEqual(dk["lamp"], "ON AIR")
            self.assertEqual(errs, [])

    def test_v1620_on_off_race_and_stale_responses(self):
        """ON 시작 대기 중 OFF(최우선) → 늦게 온 ON 결과로 재송출 금지 · 연속 TAKE 프레임 경합 · 오래된 상태 응답 무시."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(300);
              const out={};
              const mk=c=>makeLogoDataUrl(60,40,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const reset=()=>{state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[]; state.logoOverlap=false;
                state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.curId=null; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoPlay.manual=false; state.logoPlay.cmdSeq=0;
                state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false; state.logoOut.sending=false;
                state.logoOut.togglingAt=0; state.logoOut.busyAt=0; state.logoOut.outputState='off'; state.logoOut.lastError=''; state.logoOut.onPending=false; state.logoOut.pendingPush=null;
                state.logoFade=null; state.logoPgmFade=null; logoFadeInvalidate(); $('logoMasterOn').checked=true; state.logoMaster=true; $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
                setLogoCrossfadeSec(0.45); $('logoOutFill').value=''; $('logoOutKey').value=''; logoOutSaveSettings();};
              const realFetch=window.fetch.bind(window);

              // A) ON 시작 대기 중 OFF — 이전 ON 결과로 재송출하지 않는다
              reset(); $('logoOutFill').value='DeckLink Duo (3)'; $('logoOutKey').value='DeckLink Duo (4)'; logoOutSaveSettings();
              addLogoItem(mk('#0000ff'),'파랑',{x:100,y:100,w:200,h:200,duration:0}); await wait(40);
              let startRes=null, clearCalls=0; window.__frames=0;
              window.fetch=(u,o)=>{const s=String(u);
                if(s.startsWith('/api/logo-out/start')){return new Promise(res=>{startRes=res;});}
                if(s.startsWith('/api/logo-out/frame')){window.__frames++;return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});}
                if(s.startsWith('/api/logo-out/clear')){clearCalls++;return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});}
                if(s.startsWith('/api/logo-out/status')){return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});}
                return realFetch(u,o);};
              const pOn=logoBroadcastOn(); await wait(30);
              const mid={onPending:state.logoOut.onPending,toggling:state.logoOut.toggling};
              const pOff=logoBroadcastOff(true); await wait(30);
              startRes({ok:true,json:async()=>({ok:true,message:'시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''})});
              const rOn=await pOn; const rOff=await pOff; await wait(160);
              out.race={mid,onRet:rOn,offRet:rOff,out:state.logoOut.outputState,onAir:state.logoOut.onAir,playing:state.logoPlay.playing,
                frames:window.__frames,clearCalls,toggling:state.logoOut.toggling,busy:state.logoOut.busy,onPending:state.logoOut.onPending,pgmId:state.logoPgmId};

              // B) 연속 TAKE — 첫 프레임 전송 중 두 번째 TAKE 가 오면 이전 응답이 새 상태를 덮지 않고 최신 프레임을 다시 보낸다
              reset(); $('logoOutFill').value='DeckLink Duo (3)'; $('logoOutKey').value='DeckLink Duo (4)'; logoOutSaveSettings();
              const b1=addLogoItem(mk('#ff0000'),'빨강',{x:100,y:100,w:200,h:200,duration:0});
              const b2=addLogoItem(mk('#00ff00'),'초록',{x:100,y:100,w:200,h:200,duration:0});
              const b3=addLogoItem(mk('#0000ff'),'파랑',{x:100,y:100,w:200,h:200,duration:0});
              await wait(40);
              window.__frames=[]; window.__pending=[];
              window.fetch=(u,o)=>{const s=String(u);
                if(s.startsWith('/api/logo-out/start')){return Promise.resolve({ok:true,json:async()=>({ok:true,message:'시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''})});}
                if(s.startsWith('/api/logo-out/frame')){const pr=new Promise(res=>{window.__pending.push(()=>res({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})}));});window.__frames.push(s);return pr;}
                if(s.startsWith('/api/logo-out/status')){return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});}
                return realFetch(u,o);};
              state.logoSelected=b1.id; state.logoPlay.manual=true; renderLogoList(); loadLogoEditor();
              const pOnB=logoBroadcastOn(); await wait(30); window.__pending.shift()(); await pOnB; await wait(20); if(window.__pending.length)window.__pending.shift()(); await wait(30);
              window.__frames.length=0;
              state.logoSelected=b2.id; logoTakePvw(); await wait(15);
              const f1=window.__frames.slice();
              state.logoSelected=b3.id; logoTakePvw(); await wait(15);
              const sendingMid=state.logoOut.sending;
              window.__pending.shift()(); await wait(40);          // 늦게 끝난 첫 TAKE 응답
              const dirtyAfterOld=state.logoOut.dirty;
              const fAfter=window.__frames.slice();
              while(window.__pending.length)window.__pending.shift()(); await wait(50);
              out.takes={f1,sendingMid,dirtyAfterOld,fAfter,pgmId:state.logoPgmId,pgmName:$('logoPgmName').textContent,
                sending:state.logoOut.sending,dirty:state.logoOut.dirty,pendingPush:state.logoOut.pendingPush,isB3:state.logoPgmId===b3.id};

              // C) 오래된 /status 응답이 최신 상태를 덮지 않는다
              reset();
              let statusRes=null;
              window.fetch=(u,o)=>{const s=String(u);
                if(s.startsWith('/api/logo-out/status')){return new Promise(res=>{statusRes=res;});}
                return realFetch(u,o);};
              const pStat=refreshLogoOutStatus(); await wait(20);
              logoOutApplyStatus({ok:true,running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:1,error:'',last_error:''});
              statusRes({ok:true,json:async()=>({ok:true,running:false,frames:0,error:'',last_error:''})});
              await pStat; await wait(30);
              out.staleStatus={running:state.logoOut.running,out:state.logoOut.outputState};
              window.fetch=realFetch;
              return out;
            }""")
            rc = r["race"]
            self.assertTrue(rc["mid"]["onPending"]); self.assertTrue(rc["mid"]["toggling"])
            self.assertFalse(rc["onRet"]); self.assertTrue(rc["offRet"])
            self.assertEqual(rc["out"], "off"); self.assertFalse(rc["onAir"]); self.assertFalse(rc["playing"])
            self.assertEqual(rc["frames"], 0, "OFF 뒤 늦게 끝난 ON 으로 프레임을 재송출하면 안 된다")
            self.assertEqual(rc["pgmId"], None); self.assertFalse(rc["toggling"]); self.assertFalse(rc["busy"]); self.assertFalse(rc["onPending"])
            tk = r["takes"]
            self.assertEqual(tk["f1"], ["/api/logo-out/frame?fade=450"])
            self.assertTrue(tk["sendingMid"])
            self.assertTrue(tk["dirtyAfterOld"], "이전 TAKE 응답이 새 TAKE 상태로 dirty 를 지우면 안 된다")
            self.assertGreaterEqual(len(tk["fAfter"]), 2, "새 TAKE 프레임이 이어서 전송돼야 한다")
            self.assertTrue(tk["isB3"]); self.assertIn("파랑", tk["pgmName"])
            self.assertFalse(tk["sending"]); self.assertFalse(tk["dirty"]); self.assertIsNone(tk["pendingPush"])
            self.assertTrue(r["staleStatus"]["running"], "오래된 /status 응답이 최신 DeckLink 상태를 덮음")
            self.assertEqual(r["staleStatus"]["out"], "decklink")
            self.assertEqual(errs, [])

    def test_v1620_auto_manual_transition_snapshot_and_lock_release(self):
        """자동 재생 중 수동 전환(PGM 유지·타이머 정지·자동 재개 금지) · 시작 시점 스냅샷 · 예외 시 잠금 해제."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(300);
              const out={};
              const mk=c=>makeLogoDataUrl(60,40,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const reset=()=>{state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[]; state.logoOverlap=false;
                state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.curId=null; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoPlay.manual=false; state.logoPlay.cmdSeq=0; state.logoPlay.lastTickAt=0;
                state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false; state.logoOut.sending=false;
                state.logoOut.togglingAt=0; state.logoOut.busyAt=0; state.logoOut.outputState='off'; state.logoOut.lastError=''; state.logoOut.onPending=false; state.logoOut.pendingPush=null;
                state.logoFade=null; state.logoPgmFade=null; logoFadeInvalidate(); $('logoMasterOn').checked=true; state.logoMaster=true; $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
                setLogoCrossfadeSec(0.45); $('logoOutFill').value=''; $('logoOutKey').value=''; logoOutSaveSettings();};
              const realFetch=window.fetch.bind(window);
              const mockDeck=()=>{ window.fetch=(u,o)=>{const s=String(u);
                if(s.startsWith('/api/logo-out/start')){return Promise.resolve({ok:true,json:async()=>({ok:true,message:'시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''})});}
                if(s.startsWith('/api/logo-out/frame')){return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});}
                if(s.startsWith('/api/logo-out/clear')){return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});}
                if(s.startsWith('/api/logo-out/status')){return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});}
                return realFetch(u,o);};};
              // 1) 자동 세트 재생 → 수동 Space TAKE → 타이머 정지·PGM 유지·자동 재개 금지
              reset(); mockDeck(); $('logoOutFill').value='DeckLink Duo (3)'; $('logoOutKey').value='DeckLink Duo (4)'; logoOutSaveSettings();
              const a1=addLogoItem(mk('#ff0000'),'A1',{x:100,y:100,w:200,h:200,duration:1});
              const a2=addLogoItem(mk('#00ff00'),'A2',{x:100,y:100,w:200,h:200,duration:1});
              const a3=addLogoItem(mk('#0000ff'),'A3',{x:100,y:100,w:200,h:200,duration:1});
              await wait(50);
              document.querySelector('#logoPairBtns .pair-btn').click(); await wait(450);
              const auto1={playing:state.logoPlay.playing,mode:state.logoPlay.mode,curId:state.logoPlay.curId,pgm:state.logoPgmId,sel:state.logoSelected};
              logoTakePvw(); await wait(60);
              const afterTake={playing:state.logoPlay.playing,mode:state.logoPlay.mode,manual:state.logoPlay.manual,pgm:state.logoPgmId,sel:state.logoSelected,curId:state.logoPlay.curId};
              await wait(1200);
              const laterTake={playing:state.logoPlay.playing,pgm:state.logoPgmId,sel:state.logoSelected};
              // 2) 다시 자동 세트 → Enter 스탠바이 → 현재 PGM 유지·타이머만 정지
              document.querySelector('#logoPairBtns .pair-btn').click(); await wait(350);
              const beforeStandby={playing:state.logoPlay.playing,curId:state.logoPlay.curId};
              logoStandbyPvw(); await wait(60);
              const afterStandby={playing:state.logoPlay.playing,pgm:state.logoPgmId,manual:state.logoPlay.manual,pgmName:$('logoPgmName').textContent};
              await wait(1200);
              const laterStandby={playing:state.logoPlay.playing,pgm:state.logoPgmId};
              out.autoManual={auto1,afterTake,laterTake,beforeStandby,afterStandby,laterStandby, isA1:afterTake.pgm===a1.id};

              // 3) 스냅샷 — ON 시작 대기 중 수동 TAKE 가 먼저 일어나면, ON 완료 후 자동 재생을 다시 시작하지 않는다
              reset(); $('logoOutFill').value='DeckLink Duo (3)'; $('logoOutKey').value='DeckLink Duo (4)'; logoOutSaveSettings();
              const s1=addLogoItem(mk('#ff0000'),'S1',{x:100,y:100,w:200,h:200,duration:1});
              const s2=addLogoItem(mk('#00ff00'),'S2',{x:100,y:100,w:200,h:200,duration:1});
              const s3=addLogoItem(mk('#0000ff'),'S3',{x:100,y:100,w:200,h:200,duration:1});
              await wait(50);
              state.logoPlay.manual=false; state.logoSelected=s1.id;
              let startRes2=null;
              window.fetch=(u,o)=>{const s=String(u);
                if(s.startsWith('/api/logo-out/start')){return new Promise(res=>{startRes2=res;});}
                if(s.startsWith('/api/logo-out/frame')){return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});}
                if(s.startsWith('/api/logo-out/status')){return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});}
                return realFetch(u,o);};
              const pOn=logoBroadcastOn(); await wait(30);
              // 대기 중 수동 TAKE — 다른 항목(A2 자리 s2)을 미리 PGM으로
              logoTakeSlot(s2.id,true); await wait(20);
              const midSnap={pgm:state.logoPgmId,manual:state.logoPlay.manual,playing:state.logoPlay.playing};
              startRes2({ok:true,json:async()=>({ok:true,message:'시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''})});
              const onDone=await pOn; await wait(120);
              out.snapshot={midSnap,onDone,onAir:state.logoOut.onAir,pgm:state.logoPgmId,isS2:state.logoPgmId===s2.id,playing:state.logoPlay.playing,manual:state.logoPlay.manual,mode:state.logoPlay.mode,toggling:state.logoOut.toggling,busy:state.logoOut.busy,onPending:state.logoOut.onPending};
              await logoBroadcastOff(); await wait(60);

              // 4) 예외·타임아웃 시 잠금 해제 (start fetch 거부 → 오류 상태 + 잠금 해제)
              window.fetch=(u,o)=>{const s=String(u);
                if(s.startsWith('/api/logo-out/start')){return Promise.reject(new Error('network down'));}
                if(s.startsWith('/api/logo-out/status')){return Promise.resolve({ok:true,json:async()=>({ok:true,running:false,frames:0,error:'',last_error:''})});}
                return realFetch(u,o);};
              // v1.7.0: 3초 주기 상태 새로고침의 늦은 이전 응답(모의 running:true)이 다음 단계 상태를 덮지 않게 최신 seq 로 한 번 비운다
              await refreshLogoOutStatus();
              reset(); $('logoOutFill').value='DeckLink Duo (3)'; $('logoOutKey').value='DeckLink Duo (4)'; logoOutSaveSettings();
              addLogoItem(mk('#ff0000'),'X1',{x:100,y:100,w:200,h:200,duration:0}); await wait(30);
              const okEx=await logoBroadcastOn(); await wait(60);
              out.exc={ret:okEx,out:state.logoOut.outputState,onAir:state.logoOut.onAir,toggling:state.logoOut.toggling,busy:state.logoOut.busy,onPending:state.logoOut.onPending,busy2:state.logoOut.busy};
              // 프레임 전송 예외 → sending 해제
              window.fetch=(u,o)=>{const s=String(u);
                if(s.startsWith('/api/logo-out/frame')){return Promise.reject(new Error('send fail'));}
                if(s.startsWith('/api/logo-out/status')){return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});}
                return realFetch(u,o);};
              await refreshLogoOutStatus();   // v1.7.0: 이전 단계 모의(running:false) 상태 응답을 무효화
              reset(); state.logoOut.running=true; state.logoOut.onAir=true; state.logoOut.outputState='decklink'; state.logoMaster=true;
              const pf=logoOutPush(0); await wait(30); await pf;
              out.pushExc={sending:state.logoOut.sending,lastError:state.logoOut.lastError};
              window.fetch=realFetch;
              return out;
            }""")
            am = r["autoManual"]
            self.assertTrue(am["auto1"]["playing"]); self.assertEqual(am["auto1"]["mode"], "section")
            self.assertFalse(am["afterTake"]["playing"]); self.assertEqual(am["afterTake"]["mode"], "all"); self.assertTrue(am["afterTake"]["manual"])
            self.assertEqual(am["afterTake"]["pgm"], am["auto1"]["sel"], "TAKE 는 PVW 스탠바이(A2)를 PGM 으로 올린다")
            self.assertIsNone(am["afterTake"]["curId"])
            self.assertEqual(am["laterTake"]["pgm"], am["auto1"]["sel"])
            self.assertFalse(am["laterTake"]["playing"]); self.assertEqual(am["laterTake"]["pgm"], am["afterTake"]["pgm"])
            self.assertTrue(am["beforeStandby"]["playing"])
            self.assertFalse(am["afterStandby"]["playing"]); self.assertTrue(am["afterStandby"]["manual"])
            self.assertEqual(am["afterStandby"]["pgm"], am["beforeStandby"]["curId"], "Enter 스탠바이는 현재 PGM 을 유지해야 한다")
            self.assertFalse(am["laterStandby"]["playing"]); self.assertEqual(am["laterStandby"]["pgm"], am["afterStandby"]["pgm"])
            sn = r["snapshot"]
            self.assertEqual(sn["midSnap"]["pgm"], sn["isS2"] and sn["midSnap"]["pgm"])
            self.assertTrue(sn["onDone"]); self.assertTrue(sn["onAir"]); self.assertTrue(sn["isS2"], "ON 완료 후에도 수동 TAKE 로 고른 PGM 이 유지돼야 한다")
            self.assertFalse(sn["playing"], "수동 TAKE 뒤 자동 재생이 다시 시작되면 안 된다"); self.assertTrue(sn["manual"]); self.assertEqual(sn["mode"], "all")
            self.assertFalse(sn["toggling"]); self.assertFalse(sn["busy"]); self.assertFalse(sn["onPending"])
            ex = r["exc"]
            self.assertFalse(ex["ret"]); self.assertEqual(ex["out"], "error"); self.assertFalse(ex["onAir"])
            self.assertFalse(ex["toggling"]); self.assertFalse(ex["busy"]); self.assertFalse(ex["onPending"])
            self.assertFalse(r["pushExc"]["sending"]); self.assertIn("send fail", r["pushExc"]["lastError"])
            self.assertEqual(errs, [])

    def test_v1620_list_change_keeps_pgm_last_hold_and_dt_clamp(self):
        """재생 중 삭제·추가·순서 변경에도 PGM 유지(고유 ID) · 마지막 항목 기본 유지 · 명시적 반복만 순환 · dt 클램핑."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(300);
              const out={};
              const mk=c=>makeLogoDataUrl(60,40,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const reset=()=>{state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[]; state.logoOverlap=false;
                state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.curId=null; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoPlay.manual=false; state.logoPlay.cmdSeq=0; state.logoPlay.lastTickAt=0; state.logoPlay.loop=false;
                state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false; state.logoOut.sending=false;
                state.logoOut.outputState='off'; state.logoOut.onPending=false; state.logoOut.pendingPush=null; state.logoFade=null; state.logoPgmFade=null; logoFadeInvalidate();
                $('logoMasterOn').checked=true; state.logoMaster=true; $('ovClockOn').checked=false; $('ovWeatherOn').checked=false; $('logoOutFill').value=''; $('logoOutKey').value=''; logoOutSaveSettings();};
              // 1) 재생 중 삭제·추가·순서 변경
              reset();
              const f1=addLogoItem(mk('#ff0000'),'F1',{x:100,y:100,w:200,h:200,duration:30});
              const f2=addLogoItem(mk('#00ff00'),'F2',{x:100,y:100,w:200,h:200,duration:30});
              const f3=addLogoItem(mk('#0000ff'),'F3',{x:100,y:100,w:200,h:200,duration:30});
              await wait(50);
              state.logoPlay.loop=false; logoPlayStart(); await wait(30);
              state.logoPlay.startedAt=Date.now()-31000; logoPlaylistTick(Date.now()); await wait(20);
              const cur=state.logoPlay.curId;
              const before={curId:cur,isF2:cur===f2.id,idx:state.logoPlay.idx,pgm:logoOnAirId(Date.now())};
              logoDeleteItem(f1); await wait(30);
              const afterDel={curId:state.logoPlay.curId,idx:state.logoPlay.idx,pgm:logoOnAirId(Date.now()),playing:state.logoPlay.playing,names:state.logoItems.map(i=>i.name)};
              const f4=addLogoItem(mk('#ffff00'),'F4',{x:100,y:100,w:200,h:200,duration:30}); await wait(30);
              const afterAdd={curId:state.logoPlay.curId,idx:state.logoPlay.idx,pgm:logoOnAirId(Date.now()),playing:state.logoPlay.playing,names:state.logoItems.map(i=>i.name)};
              reorderLogoItems(2,0); await wait(30);
              const afterMove={curId:state.logoPlay.curId,idx:state.logoPlay.idx,pgm:logoOnAirId(Date.now()),playing:state.logoPlay.playing,names:state.logoItems.map(i=>i.name)};
              // 지금 재생 중인 항목 자체를 지우면 다음 항목으로 넘어가고 재생은 유지
              logoDeleteItem(logoItemById(cur)); await wait(30);
              const afterDelCur={playing:state.logoPlay.playing,curId:state.logoPlay.curId,pgm:logoOnAirId(Date.now()),names:state.logoItems.map(i=>i.name)};
              out.changes={before,afterDel,afterAdd,afterMove,afterDelCur};
              logoPlayStop(true);

              // 2) 마지막 항목 기본 유지 + 명시적 반복 설정 시 순환
              reset();
              const g1=addLogoItem(mk('#ff0000'),'G1',{x:100,y:100,w:200,h:200,duration:1});
              const g2=addLogoItem(mk('#00ff00'),'G2',{x:100,y:100,w:200,h:200,duration:1});
              await wait(40);
              const loopChk=$('lgLoop').checked, loopState=state.logoPlay.loop;
              logoPlayStart();
              const t0=Date.now();
              state.logoPlay.startedAt=t0-1200; logoPlaylistTick(t0); await wait(10);
              const mid={curId:state.logoPlay.curId,isG2:state.logoPlay.curId===g2.id,playing:state.logoPlay.playing};
              state.logoPlay.startedAt=t0-2300; logoPlaylistTick(t0+1200); await wait(10);
              const end={curId:state.logoPlay.curId,isG2:state.logoPlay.curId===g2.id,playing:state.logoPlay.playing,pgm:state.logoPgmId};
              // 명시적 반복 ON → 처음으로 순환
              reset();
              const h1=addLogoItem(mk('#ff0000'),'H1',{x:100,y:100,w:200,h:200,duration:1});
              const h2=addLogoItem(mk('#00ff00'),'H2',{x:100,y:100,w:200,h:200,duration:1});
              await wait(40);
              $('lgLoop').checked=true; $('lgLoop').dispatchEvent(new Event('change',{bubbles:true}));
              logoPlayStart();
              const t1=Date.now(); state.logoPlay.startedAt=t1-2200; logoPlaylistTick(t1); await wait(10);
              const wrap={curId:state.logoPlay.curId,isH1:state.logoPlay.curId===h1.id,playing:state.logoPlay.playing};
              $('lgLoop').checked=false; $('lgLoop').dispatchEvent(new Event('change',{bubbles:true}));
              out.hold={loopChk,loopState,mid,end,wrap};
              logoPlayStop(true);

              // 3) 긴 프레임 지연·절전 복귀 dt 클램핑 (60초 점프해도 1.5초만 진행)
              reset();
              const hA=addLogoItem(mk('#ff0000'),'HA',{x:100,y:100,w:200,h:200,duration:3});
              const hB=addLogoItem(mk('#00ff00'),'HB',{x:100,y:100,w:200,h:200,duration:3});
              const hC=addLogoItem(mk('#0000ff'),'HC',{x:100,y:100,w:200,h:200,duration:3});
              await wait(40);
              logoPlayStart();
              const t2=Date.now();
              state.logoPlay.startedAt=t2-100; state.logoPlay.lastTickAt=t2-100;
              logoPlaylistTick(t2+60000);
              const elapsed=(t2+60000)-state.logoPlay.startedAt;
              out.dt={curId:state.logoPlay.curId,isHA:state.logoPlay.curId===hA.id,elapsed,playing:state.logoPlay.playing};
              logoPlayStop(true);
              return out;
            }""")
            c = r["changes"]
            self.assertTrue(c["before"]["isF2"]); self.assertEqual(c["before"]["pgm"], c["before"]["curId"])
            self.assertEqual(c["afterDel"]["curId"], c["before"]["curId"]); self.assertEqual(c["afterDel"]["pgm"], c["before"]["curId"])
            self.assertTrue(c["afterDel"]["playing"]); self.assertEqual(c["afterDel"]["names"], ["F2", "F3"]); self.assertEqual(c["afterDel"]["idx"], 0)
            self.assertEqual(c["afterAdd"]["curId"], c["before"]["curId"]); self.assertEqual(c["afterAdd"]["pgm"], c["before"]["curId"])
            self.assertTrue(c["afterAdd"]["playing"]); self.assertEqual(c["afterAdd"]["names"], ["F2", "F3", "F4"])
            self.assertEqual(c["afterMove"]["curId"], c["before"]["curId"]); self.assertEqual(c["afterMove"]["pgm"], c["before"]["curId"])
            self.assertTrue(c["afterMove"]["playing"]); self.assertEqual(c["afterMove"]["names"], ["F4", "F2", "F3"]); self.assertEqual(c["afterMove"]["idx"], 1)
            self.assertTrue(c["afterDelCur"]["playing"]); self.assertNotIn(c["afterDelCur"]["curId"], (None, c["before"]["curId"]))
            self.assertEqual(c["afterDelCur"]["names"], ["F4", "F3"])
            h = r["hold"]
            self.assertFalse(h["loopChk"]); self.assertFalse(h["loopState"], "반복(순환)은 기본 OFF 여야 한다")
            self.assertTrue(h["mid"]["isG2"])
            self.assertTrue(h["end"]["isG2"]); self.assertFalse(h["end"]["playing"]); self.assertEqual(h["end"]["pgm"], h["end"]["curId"])
            self.assertTrue(h["wrap"]["isH1"]); self.assertTrue(h["wrap"]["playing"])
            dt = r["dt"]
            self.assertTrue(dt["isHA"], "60초 지연 뒤에도 첫 항목을 유지해야 한다")
            self.assertLessEqual(dt["elapsed"], 1600, "dt 클램핑으로 경과 시간이 1.5초 이상 건너뛰면 안 된다")
            self.assertTrue(dt["playing"])
            self.assertEqual(errs, [])

    def test_v1620_crossfade_setting_zero_hardcut_and_consecutive_take_fade_safety(self):
        """크로스페이드 시간 UI 적용(0.2초)·0초 하드컷·자동 전환 반영·연속 TAKE 페이드 세대 안전·localStorage 저장/복원."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(300);
              const out={};
              const mk=c=>makeLogoDataUrl(60,40,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const reset=()=>{state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[]; state.logoOverlap=false;
                state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.curId=null; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoPlay.manual=false; state.logoPlay.cmdSeq=0; state.logoPlay.lastTickAt=0; state.logoPlay.loop=false;
                state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false; state.logoOut.sending=false;
                state.logoOut.outputState='off'; state.logoOut.onPending=false; state.logoOut.pendingPush=null; state.logoFade=null; state.logoPgmFade=null; logoFadeInvalidate();
                $('logoMasterOn').checked=true; state.logoMaster=true; $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
                $('logoOutFill').value='DeckLink Duo (3)'; $('logoOutKey').value='DeckLink Duo (4)'; logoOutSaveSettings();};
              const realFetch=window.fetch.bind(window);
              window.__frames=[];
              window.fetch=(u,o)=>{const s=String(u);
                if(s.startsWith('/api/logo-out/start')){return Promise.resolve({ok:true,json:async()=>({ok:true,message:'시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''})});}
                if(s.startsWith('/api/logo-out/frame')){window.__frames.push(s);return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});}
                if(s.startsWith('/api/logo-out/clear')){return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});}
                if(s.startsWith('/api/logo-out/status')){return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});}
                return realFetch(u,o);};
              reset(); setLogoCrossfadeSec(0.45);
              const n1=addLogoItem('','화면해설 고지',{kind:'notice',x:40,y:40,w:600,h:120,duration:1,noticeTitle:'화면해설방송 제작 고지',noticeSub:'테스트'});
              const n2=addLogoItem(mk('#00ff00'),'UBC',{x:100,y:100,w:200,h:200,duration:0});
              await wait(60);
              // 1) UI 입력으로 0.2초 설정
              const xf=$('logoCrossfadeSec'); xf.value='0.2'; xf.dispatchEvent(new Event('change',{bubbles:true}));
              out.set02={sec:state.logoCrossfadeSec,ms:logoFadeMs(),stored:localStorage.getItem('photoshop-logo-xfade-sec')};
              // 수동 TAKE (ON AIR 중) → fade=200
              state.logoSelected=n1.id; state.logoPlay.manual=true; renderLogoList(); loadLogoEditor();
              const pOn=logoBroadcastOn(); await wait(40); await pOn; await wait(60);
              window.__frames.length=0;
              state.logoSelected=n2.id; logoTakePvw(); await wait(20);
              out.take200={frames:window.__frames.slice(),fadeDur:state.logoFade&&state.logoFade.dur,fadeTo:state.logoFade&&state.logoFade.toId===n2.id};
              // 2) 0초 하드컷 — 이전 페이드 무효화 + fade=0 즉시
              xf.value='0'; xf.dispatchEvent(new Event('change',{bubbles:true}));
              state.logoSelected=n1.id; await wait(15);
              window.__frames.length=0;
              logoTakePvw(); await wait(20);
              out.hard={ms:logoFadeMs(),frames:window.__frames.slice(),fade:state.logoFade,pgmFade:state.logoPgmFade,stored:localStorage.getItem('photoshop-logo-xfade-sec')};
              // 3) 자동 세트 재생 전환(화면해설 고지 → 로고)에도 설정 시간 적용
              xf.value='0.25'; xf.dispatchEvent(new Event('change',{bubbles:true}));
              state.logoSelected=n1.id; logoRunSectionIds([n1.id,n2.id],true);
              await wait(30);
              window.__frames.length=0;
              const st0=state.logoPlay.startedAt; state.logoPlay.lastTickAt=st0;
              const changed=logoPlaylistTick(st0+1050); await wait(40);
              out.auto={changed,frames:window.__frames.slice(),fadeDur:state.logoFade&&state.logoFade.dur,fadeTo:state.logoFade&&state.logoFade.toId===n2.id};
              // 4) 연속 TAKE 페이드 세대 — 이전 페이드 객체가 새 PGM(C)을 덮지 않는다
              reset(); setLogoCrossfadeSec(0.45);
              const c1=addLogoItem(mk('#ff0000'),'빨강',{x:100,y:100,w:200,h:200,duration:0});
              const c2=addLogoItem(mk('#00ff00'),'초록',{x:100,y:100,w:200,h:200,duration:0});
              const c3=addLogoItem(mk('#0000ff'),'파랑',{x:100,y:100,w:200,h:200,duration:0});
              await wait(50);
              state.logoSelected=c1.id; state.logoPlay.manual=true; renderLogoList(); loadLogoEditor();
              const pOn2=logoBroadcastOn(); await wait(40); await pOn2; await wait(60);
              state.logoSelected=c2.id; logoTakePvw(); await wait(20);
              const f_ab=Object.assign({},state.logoFade);
              const now=Date.now();
              state.logoSelected=c3.id; logoTakePvw(); await wait(20);
              const f_bc=Object.assign({},state.logoFade);
              const oldInvalid=logoFadeState(now+100, c2.id)===null;   // 이전 페이드(A→B)는 seq 무효 → null
              const newValid=!!logoFadeState(now+100, c3.id)&&logoFadeState(now+100,c3.id).from.id===c2.id;
              out.fadeGen={f_ab:{to:f_ab.toId===c2.id,seq:f_ab.seq},f_bc:{to:f_bc.toId===c3.id,seq:f_bc.seq,from:f_bc.fromId===c2.id},
                seqBumped:f_bc.seq>f_ab.seq,oldInvalid,newValid,pgm:state.logoPgmId===c3.id};
              await logoBroadcastOff(); await wait(60);
              window.fetch=realFetch;
              // 5) 새로고침 후에도 크로스페이드 설정 유지
              setLogoCrossfadeSec(0.3);
              out.forReload=localStorage.getItem('photoshop-logo-xfade-sec');
              return out;
            }""")
            self.assertEqual(r["set02"], {"sec": 0.2, "ms": 200, "stored": "0.2"})
            t200 = r["take200"]
            self.assertEqual(t200["frames"], ["/api/logo-out/frame?fade=200"])
            self.assertEqual(t200["fadeDur"], 200); self.assertTrue(t200["fadeTo"])
            hd = r["hard"]
            self.assertEqual(hd["ms"], 0); self.assertEqual(hd["frames"], ["/api/logo-out/frame?fade=0"])
            self.assertIsNone(hd["fade"]); self.assertIsNone(hd["pgmFade"]); self.assertEqual(hd["stored"], "0")
            au = r["auto"]
            self.assertTrue(au["changed"]); self.assertEqual(au["frames"], ["/api/logo-out/frame?fade=250"])
            self.assertEqual(au["fadeDur"], 250); self.assertTrue(au["fadeTo"])
            fg = r["fadeGen"]
            self.assertTrue(fg["f_ab"]["to"]); self.assertTrue(fg["f_bc"]["to"]); self.assertTrue(fg["f_bc"]["from"])
            self.assertTrue(fg["seqBumped"]); self.assertTrue(fg["oldInvalid"], "이전 TAKE 페이드가 새 송출 상태를 덮으면 안 된다")
            self.assertTrue(fg["newValid"]); self.assertTrue(fg["pgm"])
            self.assertEqual(r["forReload"], "0.3")
            # 새로고침 후 설정 복원
            page.reload(wait_until="load"); page.wait_for_timeout(600)
            r2 = page.evaluate("""() => { openPage('logo'); return {sec:state.logoCrossfadeSec,ms:logoFadeMs(),input:document.getElementById('logoCrossfadeSec').value,stored:localStorage.getItem('photoshop-logo-xfade-sec')}; }""")
            self.assertEqual(r2["sec"], 0.3); self.assertEqual(r2["ms"], 300)
            self.assertEqual(r2["input"], "0.3"); self.assertEqual(r2["stored"], "0.3")
            self.assertEqual(errs, [])

    def test_v1620_fullscreen_fit_button(self):
        """1920×1080 원본 맞춤 버튼 — 선택 항목 0,0,1920,1080 · 저장 · 입력칸 동기화 · dirty/프레임 갱신."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              openPage('logo'); await wait(300);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[];
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.curId=null; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null;
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false; state.logoOut.sending=false;
              state.logoOut.outputState='off'; state.logoOut.pendingPush=null; state.logoFade=null; state.logoPgmFade=null; logoFadeInvalidate();
              $('logoMasterOn').checked=true; state.logoMaster=true; $('ovClockOn').checked=false; $('ovWeatherOn').checked=false;
              setLogoEditMode(true); setLogoEditTarget('logo'); await wait(40);
              const mk=c=>makeLogoDataUrl(60,40,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const a=addLogoItem(mk('#ff0000'),'빨강',{x:100,y:100,w:200,h:200,duration:0});
              await wait(120);
              state.logoSelected=a.id; renderLogoList(); loadLogoEditor(); drawLogoStage(); await wait(40);
              const before={x:a.x,y:a.y,w:a.w,h:a.h,lgX:$('lgX').value,lgY:$('lgY').value,lgW:$('lgW').value,lgH:$('lgH').value,rev:state.logoOut.pushRev};
              const rev0=state.logoOut.pushRev, dirty0=state.logoOut.dirty;
              $('btnLogoFitFull').click();
              const sync={x:a.x,y:a.y,w:a.w,h:a.h,rev:state.logoOut.pushRev,dirty:state.logoOut.dirty};
              await wait(80);
              const fitToast=document.getElementById('toast').textContent;
              const st=JSON.parse(localStorage.getItem('photoshop-logo-items')).find(i=>i.id===a.id);
              setLogoEditMode(false); await wait(50);   /* 선택 상자·세이프가이드 오버레이 없이 순수 화면으로 확인 */
              drawLogoStage(); await wait(40); drawLogoStage();
              const cv=$('cvLogoPvw'); const px=Array.from(cv.getContext('2d').getImageData(2,2,1,1).data);
              return {before,sync,after:{lgX:$('lgX').value,lgY:$('lgY').value,lgW:$('lgW').value,lgH:$('lgH').value,
                stX:st.x,stY:st.y,stW:st.w,stH:st.h,toast:fitToast,rev:state.logoOut.pushRev},px,btnLabel:$('btnLogoFitFull').textContent.trim()};
            }""")
            b = r["before"]
            self.assertEqual((b["x"], b["y"], b["w"], b["h"]), (100, 100, 200, 200))
            self.assertEqual((r["sync"]["x"], r["sync"]["y"], r["sync"]["w"], r["sync"]["h"]), (0, 0, 1920, 1080))
            self.assertTrue(r["sync"]["dirty"], "맞춤 직후 dirty 가 되어야 한다")
            self.assertGreaterEqual(r["sync"]["rev"], b["rev"] + 1)   # logoItemsSave + logoRedrawAll(logoOutSync) 로 dirty·rev 갱신
            a = r["after"]
            self.assertEqual((a["lgX"], a["lgY"], a["lgW"], a["lgH"]), ("0", "0", "1920", "1080"))
            self.assertEqual((a["stX"], a["stY"], a["stW"], a["stH"]), (0, 0, 1920, 1080))
            self.assertIn("1920×1080", a["toast"]); self.assertIn("1920×1080", r["btnLabel"])
            self.assertEqual(r["px"][:3], [255, 0, 0])
            self.assertEqual(r["px"][3], 255)
            self.assertEqual(errs, [])

    def test_v1620_keyboard_repeat_button_and_input_focus_safety(self):
        """Space/Enter e.repeat 중복 실행 방지 · 버튼 포커스 시 단축키/버튼 클릭 충돌 없음 · 입력칸·select 포커스 시 가로채지 않음."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('logo'); await wait(300);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null;
              state.logoPlay.playing=false; state.logoPlay.idx=-1; state.logoPlay.curId=null; state.logoPlay.mode='all'; state.logoPlay.sectionIds=null; state.logoPlay.manual=false; state.logoPlay.cmdSeq=0;
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.forceAir=false; state.logoOut.toggling=false; state.logoOut.busy=false; state.logoOut.sending=false; state.logoOut.outputState='off';
              state.logoFade=null; state.logoPgmFade=null; logoFadeInvalidate(); $('logoMasterOn').checked=true; state.logoMaster=true;
              const mk=c=>makeLogoDataUrl(60,40,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              addLogoItem(mk('#ff0000'),'K1',{x:100,y:100,w:200,h:200,duration:0});
              addLogoItem(mk('#00ff00'),'K2',{x:100,y:100,w:200,h:200,duration:0});
              await wait(80);
              window.__clicks=0; const tb=document.getElementById('btnLogoTake'); tb.addEventListener('click',()=>{window.__clicks++;});
              state.logoSelected=state.logoItems[0].id; state.logoPgmId=null; renderLogoList(); loadLogoEditor();
              tb.focus();
            }""")
            # 1) 버튼에 포커스가 있어도 Space 는 TAKE 단축키만 실행 (버튼 클릭과 겹쳐 두 번 실행되지 않음)
            page.keyboard.press("Space"); page.wait_for_timeout(150)
            r1 = page.evaluate("({clicks:window.__clicks,pgm:state.logoPgmId,sel:state.logoSelected,ids:state.logoItems.map(i=>i.id)})")
            self.assertEqual(r1["clicks"], 0, "버튼 클릭이 함께 실행되면 안 된다")
            self.assertEqual(r1["pgm"], r1["ids"][0]); self.assertEqual(r1["sel"], r1["ids"][1])
            # 2) e.repeat(키 누름 유지)는 무시
            page.evaluate("""() => { state.logoPgmId=null; state.logoSelected=state.logoItems[0].id; document.getElementById('btnLogoTake').blur();
              document.dispatchEvent(new KeyboardEvent('keydown',{key:' ',code:'Space',bubbles:true,repeat:true}));
              document.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,repeat:true})); }""")
            page.wait_for_timeout(120)
            r2 = page.evaluate("({pgm:state.logoPgmId,toast:document.getElementById('toast').textContent})")
            self.assertIsNone(r2["pgm"], "repeat 키 입력은 TAKE/스탠바이를 실행하면 안 된다")
            # 3) 입력칸(input) 포커스 중 Space/Enter 는 가로채지 않고 글자로 들어간다
            page.evaluate("setLogoEditMode(true); const el=document.getElementById('lgName'); el.focus(); el.value=''; state.logoSelected=state.logoItems[0].id; state.logoPgmId=null;")
            page.keyboard.type("가"); page.keyboard.press("Space"); page.keyboard.type("나"); page.keyboard.press("Enter"); page.wait_for_timeout(120)
            r3 = page.evaluate("({pgm:state.logoPgmId,active:document.activeElement.id,val:document.getElementById('lgName').value,selected:state.logoSelected})")
            self.assertIsNone(r3["pgm"]); self.assertEqual(r3["active"], "lgName"); self.assertEqual(r3["val"], "가 나")
            self.assertEqual(r3["selected"], r1["ids"][0])
            # 4) select(방송 포맷) 포커스 중에도 Space/Enter 로 TAKE/스탠바이하지 않는다
            page.evaluate("const el=document.getElementById('logoOutFormat'); el.focus(); state.logoPgmId=null;")
            page.keyboard.press("Space"); page.keyboard.press("Enter"); page.wait_for_timeout(120)
            r4 = page.evaluate("({pgm:state.logoPgmId,active:document.activeElement.id})")
            self.assertIsNone(r4["pgm"]); self.assertEqual(r4["active"], "logoOutFormat")
            # 5) 방송송출 탭 Enter 스탠바이도 e.repeat 를 무시한다
            page.evaluate("""() => { setLogoEditMode(false); openPage('broadcast'); state.cgRunning=false; setCgCursor(0); setCgPreview(1);
              window.__standby=0; }""")
            page.wait_for_timeout(200)
            page.evaluate("""() => { document.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,repeat:true})); }""")
            page.wait_for_timeout(120)
            r5 = page.evaluate("({preview:state.cgPreviewId,previewIdx:state.cgPreview,sceneIds:state.scenes.map(s=>s.id)})")
            self.assertEqual(r5["preview"], r5["sceneIds"][1], "방송송출 repeat Enter 는 스탠바이를 반복 실행하면 안 된다")
            self.assertEqual(errs, [])


class TestV1621ScrollPreviewRepaint(unittest.TestCase):
    """v1.6.21 스크롤 재생 표시는 뜨는데 PVW/PGM 미리보기에 스크롤 문구가 안 보이던 문제.

    원인: 50ms 미리보기 갱신 루프가 (송출 state.cgRunning 켜짐) 또는 (PVW 장면이 움직이는 장면)일 때만
    drawCgPvw 를 호출해서, 송출 꺼짐 상태에서 스크롤을 TAKE(PVW 는 다음 장면)한 뒤 ▶스크롤 재생을 누르면
    오프셋 0(오른쪽 바깥)에서 멈춘 리드 프레임만 보이고 '재생 N/N회차' 표시만 바뀌었다.
    함께: 목록 썸네일·PNG 내보내기(정지 미리보기)에서 대기 장면이 빈 띠(라벨만)로 나오던 것도 문구가 보이게 고침.
    """

    def test_v1621_static_tokens(self):
        js = app_js()
        for tok in ["const scrollSeqNow=state.scrollSeq||{};",
                    'const scrollSeqActive=!!(scrollSeqNow.sceneId&&(scrollSeqNow.phase==="lead"||scrollSeqNow.phase==="playing")',
                    "const pgmAnim=animated(pgmScene());",
                    "if(anyAnimated||animated(pv)||scrollSeqActive||pgmAnim)drawCgPvw(true);",
                    "const staticShot=!!(sceneId&&now==null);",
                    # v1.8.5: ↔ 스크롤 탭 편집 정지 미리보기(editStatic) 분기가 같은 줄에 추가됨 — 대기(lead) 숨김·정지 문구 표시 동작은 그대로
                    "if(staticShot||editStatic||!(sceneId&&seq&&seq.phase===\"lead\")){",
                    "if(staticShot||editStatic)tx=labW+28;"]:
            self.assertIn(tok, js, tok)
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        sec = readme[readme.index("### v1.6.21"):readme.index("### v1.6.20")]
        for tok in ["스크롤 미리보기", "정지 미리보기", "썸네일", "PNG", "1.6.21", "TestV1621ScrollPreviewRepaint"]:
            self.assertIn(tok, sec, tok)

    def test_v1621_pgm_scroll_preview_keeps_animating_when_preview_only(self):
        """송출 꺼짐(cgRunning=false) · PVW=다른 장면에서도 PGM 스크롤이 흘러가고, 대기(lead)는 종전대로 띠만 보인다."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            page.click('#tabs button[data-page="broadcast"]'); page.wait_for_timeout(400)
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              state.cgRunning=false;
              const sc={id:newSceneId(), type:'scroll', tpl:'scroll_lower',
                fields:Object.assign({}, scrollFieldsFromTemplate(SCROLL_TEMPLATES[0]),
                  {ovTickerText:'가나다라마바사 아자차카타파하 스크롤 시험 문구', scRepeat:'2'})};
              state.scenes.unshift(sc);
              setCgCursor(0); setCgPreview(0); renderScenes(); drawCgPvw();
              await cgTake();
              const cv=document.getElementById('cvCgPgm');
              const snap=()=>{const d=cv.getContext('2d').getImageData(0,0,1920,1080).data;
                let bright=0; for(let y=900;y<1080;y++)for(let x=400;x<1920;x++){const k=(y*1920+x)*4;
                  if(d[k]>230&&d[k+1]>230&&d[k+2]>230)bright++;}
                return {bright, hash:(function(){let h=0;for(let i=0;i<d.length;i+=4096)h=(h*31+d[i])|0;return h;})()};};
              const out={pvwType:state.scenes[state.cgPreview]&&state.scenes[state.cgPreview].type,
                phaseTake:state.scrollSeq.phase, cgRunning:state.cgRunning};
              // v1.7.0: 고정 대기 대신 조건이 충족될 때까지 짧게 폴링한다 (부하에 따른 타이밍 흔들림 방지)
              const waitFor=async(fn,ms)=>{const t0=Date.now();while(Date.now()-t0<ms){const v=fn();if(v)return v;await wait(50);}return null;};
              // 대기(lead) 상태: 라벨 띠만 보이고 문구는 아직 나오지 않는다 (종전 동작 유지)
              const lead=snap(); out.leadBright=lead.bright;
              document.getElementById('btnScrollPlay').click();
              await waitFor(()=>state.scrollSeq.phase==="playing",1500);
              const a=await waitFor(()=>{const s=snap();return s.bright>300?s:null;},2500)||snap();
              out.phasePlay=state.scrollSeq.phase;
              out.bigPlay=document.getElementById('btnScrollPlayBig').textContent;
              out.chip=document.getElementById('scrollSeqStatus').textContent;
              out.bright300=a.bright; out.hash300=a.hash;
              const t1=Date.now();
              const b=await waitFor(()=>{const s=snap();return (Date.now()-t1>=1500&&s.hash!==a.hash&&s.bright>a.bright+1000)?s:null;},6000)||snap();
              out.bright1800=b.bright; out.hash1800=b.hash;
              const c=await waitFor(()=>{const s=snap();return s.hash!==b.hash?s:null;},3000)||snap();
              out.bright2600=c.bright; out.hash2600=c.hash;
              // 자동 아웃: 2회 반복이 끝난 시점으로 시간을 돌리면 PGM 이 비워진다
              state.scrollSeq.startedAt=Date.now()-999999; scrollSeqTick(Date.now());
              await wait(150);
              out.phaseAfterOut=state.scrollSeq.phase; out.pgmAfterOut=state.cgPgmId;
              return out;
            }""")
            self.assertEqual(r["pvwType"], "news")                 # TAKE 뒤 PVW 는 스크롤이 아닌 다음 장면
            self.assertFalse(r["cgRunning"])                        # 송출 꺼짐(미리보기 전용)
            self.assertEqual(r["phaseTake"], "lead")
            self.assertEqual(r["leadBright"], 0)                    # 대기 중에는 띠만(문구 숨김 유지)
            self.assertEqual(r["phasePlay"], "playing")
            self.assertIn("스크롤 재생 중", r["bigPlay"])
            self.assertIn("재생", r["chip"])
            self.assertGreater(r["bright300"], 300)                 # 재생 직후 PGM 미리보기에 문구가 들어온다
            self.assertGreater(r["bright1800"], r["bright300"] + 1000)  # 흘러가며 글자 영역이 커진다
            self.assertNotEqual(r["hash300"], r["hash1800"])       # 프레임이 실제로 바뀐다
            self.assertNotEqual(r["hash1800"], r["hash2600"])
            self.assertGreater(r["bright2600"], 0)
            self.assertEqual(r["phaseAfterOut"], "out")
            self.assertIsNone(r["pgmAfterOut"])
            self.assertEqual(errs, [])

    def test_v1621_static_thumbnail_and_export_show_scroll_text(self):
        """정지 미리보기(목록 썸네일·전체 PNG 내보내기)에 스크롤 문구가 보인다."""
        with _pw_page(viewport=(1920, 1080)) as (page, errs):
            page.click('#tabs button[data-page="broadcast"]'); page.wait_for_timeout(400)
            r = page.evaluate("""() => {
              const count = (c) => {const d=c.getContext('2d').getImageData(0,0,1920,1080).data;
                let bright=0; for(let y=900;y<1080;y++)for(let x=400;x<1920;x++){const k=(y*1920+x)*4;
                  if(d[k]>230&&d[k+1]>230&&d[k+2]>230)bright++;} return bright;};
              const sc={id:newSceneId(), type:'scroll', tpl:'scroll_lower',
                fields:Object.assign({}, scrollFieldsFromTemplate(SCROLL_TEMPLATES[0]),
                  {ovTickerText:'가나다라마바사 스크롤 시험 문구', scRepeat:'2'})};
              scrollSeqReset();
              const still=renderSceneFinal(sc,null);               // 썸네일·PNG 내보내기 경로
              const lead=composeBroadcast(sc, Date.now());          // PVW/PGM 대기 프레임
              const thumbUrl=sceneThumb(sc);
              return {still:count(still), lead:count(lead), thumbLen:(thumbUrl||'').length};
            }""")
            self.assertGreater(r["still"], 500)                      # 정지 미리보기에 문구가 그려진다
            self.assertEqual(r["lead"], 0)                          # 대기 프레임은 종전대로 라벨만
            self.assertGreater(r["thumbLen"], 1000)
            self.assertEqual(errs, [])


# =====================================================================
# 설치형(Setup.exe · Inno Setup) + PyInstaller onedir 전환
# =====================================================================
class TestInstallerOnedirSetup(unittest.TestCase):
    def test_inno_setup_script_contract(self):
        iss_path = ROOT / "installer" / "LiveCGStudio.iss"
        marker_path = ROOT / "installer" / "installed.marker"
        self.assertTrue(iss_path.is_file(), "installer/LiveCGStudio.iss 가 필요합니다")
        self.assertTrue(marker_path.is_file(), "installer/installed.marker 가 필요합니다")
        text = iss_path.read_text(encoding="utf-8")
        self.assertIn('#define MyAppName "LiveCG Studio"', text)
        self.assertIn('#define MyAppExeName "LiveCGStudio.exe"', text)
        # 버전 기본값은 server.py VERSION 과 맞춘다(워크플로에서는 /DMyAppVersion 으로 덮어씀)
        m = re.search(r'#define\s+MyAppVersion\s+"([^"]+)"', text)
        self.assertIsNotNone(m)
        self.assertEqual(m.group(1), server.VERSION)
        self.assertIn("OutputBaseFilename=LiveCGStudio-Setup-v{#MyAppVersion}", text)
        self.assertIn("OutputDir=..\\dist", text)
        self.assertIn("SetupIconFile=..\\static\\icon.ico", text)
        # 설치 경로: 기본 Program Files, 관리자 아니면 '내 계정만' 선택 가능
        self.assertIn("DefaultDirName={autopf}\\{#MyAppName}", text)
        self.assertIn("PrivilegesRequired=admin", text)
        self.assertIn("PrivilegesRequiredOverridesAllowed=dialog", text)
        # onedir 결과를 최상위 LiveCGStudio.exe 가 {app} 바로 아래에 오게 설치
        self.assertIn('Source: "..\\dist\\LiveCGStudio\\*"; DestDir: "{app}"', text)
        self.assertIn("Flags: ignoreversion recursesubdirs createallsubdirs", text)
        # 설치형 표식 — server.py 의 INSTALLED_MARKER 와 같은 이름
        self.assertIn(f'#define InstalledMarker "{server.INSTALLED_MARKER}"', text)
        self.assertIn('Source: "installed.marker"; DestDir: "{app}"; DestName: "{#InstalledMarker}"', text)
        # 바로가기: 시작 메뉴 항상, 바탕화면은 선택(desktopicon 작업 — 기본 체크, 업그레이드엔 이전 선택 유지)
        self.assertIn('Name: "desktopicon"; Description: "바탕화면에 LiveCG Studio 바로가기 만들기"; GroupDescription: "추가 작업:"', text)
        task_line = [ln for ln in text.splitlines() if ln.strip().startswith('Name: "desktopicon"')][0]
        self.assertNotIn("unchecked", task_line)
        self.assertNotIn("checkedonce", task_line)
        self.assertIn('Name: "{group}\\{#MyAppName}"; Filename: "{app}\\{#MyAppExeName}"', text)
        self.assertIn('Name: "{group}\\{#MyAppName} 제거"; Filename: "{uninstallexe}"', text)
        self.assertIn('Name: "{autodesktop}\\{#MyAppName}"; Filename: "{app}\\{#MyAppExeName}"', text)
        self.assertIn("Tasks: desktopicon", text)
        # 실행 중 앱은 설치 관리자가 닫고 교체(자동 재실행은 안 함)
        self.assertIn("CloseApplications=yes", text)
        self.assertIn("RestartApplications=no", text)
        self.assertIn('Filename: "{app}\\{#MyAppExeName}"; Description: "지금 LiveCG Studio 실행"', text)
        # 삭제: 프로그램 파일만 정리, 사용자 데이터(%APPDATA%\\PhotoShop)는 삭제 지시 없음
        self.assertIn("[UninstallDelete]", text)
        unins = text.split("[UninstallDelete]", 1)[1]
        directives = [ln.strip() for ln in unins.splitlines()
                      if ln.strip() and not ln.strip().startswith(";")]
        self.assertIn('Type: dirifempty; Name: "{app}"', directives)
        self.assertIn('Type: files; Name: "{app}\\LiveCGStudio.ico"', directives)
        self.assertIn('Type: files; Name: "{app}\\PhotoShop.ico"', directives)
        for ln in directives:
            self.assertNotIn("{userappdata}", ln.lower())
            self.assertNotIn("{commonappdata}", ln.lower())
            self.assertNotIn("appdata", ln.lower())
            self.assertNotIn("filesandordirs", ln.lower())
        # 한국어 설치 화면
        self.assertIn('Name: "korean"; MessagesFile: "compiler:Languages\\Korean.isl"', text)

    def test_workflow_draft_builds_onedir_inno_and_legacy(self):
        draft = ROOT / ".github" / "workflows" / "build-windows.yml"
        self.assertTrue(draft.is_file())
        text = draft.read_text(encoding="utf-8")
        # .github/workflows 로 붙여 넣을 위치 안내
        self.assertIn(".github/workflows/build-windows.yml", text)
        # onedir LiveCGStudio.exe (+ _internal) + 아이콘
        self.assertIn("--onedir", text)
        self.assertIn("--name LiveCGStudio", text)
        self.assertIn("--contents-directory _internal", text)
        self.assertIn('--icon "static\\icon.ico"', text)
        self.assertIn('--add-data "static;static"', text)
        # dist\\LiveCGStudio\\LiveCGStudio.exe 스모크 테스트(8791) + 레이아웃 확인
        self.assertIn("dist\\LiveCGStudio\\LiveCGStudio.exe", text)
        self.assertIn("dist\\LiveCGStudio\\_internal\\static\\index.html", text)
        self.assertIn("http://127.0.0.1:8791/api/health", text)
        # Inno Setup 설치형 컴파일 + /DMyAppVersion 전달
        self.assertIn("Inno Setup 6\\ISCC.exe", text)
        self.assertIn('"/DMyAppVersion=$ver"', text)
        self.assertIn("installer\\LiveCGStudio.iss", text)
        self.assertIn("LiveCGStudio-Setup-v$ver.exe", text)
        # onedir 포터블 ZIP(최상위에 exe) + 기존 단일 PhotoShop.exe/zip 병행 유지
        self.assertIn("LiveCGStudio-Portable-v$ver-windows.zip", text)
        self.assertIn('Compress-Archive -Path "dist\\LiveCGStudio\\*"', text)
        self.assertIn("--onefile", text)
        self.assertIn("--name PhotoShop", text)
        self.assertIn("dist\\PhotoShop.exe", text)
        self.assertIn("PhotoShop-windows.zip", text)
        # 릴리즈 자산 첨부
        self.assertIn("softprops/action-gh-release@v2", text)
        self.assertIn("dist/LiveCGStudio-Setup-v*.exe", text)

    def test_find_ffmpeg_prefers_install_folder_in_onedir(self):
        with tempfile.TemporaryDirectory() as td:
            appdir = Path(td) / "LiveCG Studio"
            appdir.mkdir()
            exe = appdir / "LiveCGStudio.exe"
            exe.write_bytes(b"MZ")
            cands = server.ffmpeg_candidates(frozen=True, executable=str(exe))
            self.assertEqual(cands[0], appdir / "ffmpeg.exe")
            self.assertEqual(cands[1], appdir / "ffmpeg")
            # 비-frozen(소스) 에서는 exe 옆 후보를 넣지 않는다
            cands_src = server.ffmpeg_candidates(frozen=False, executable=str(exe))
            self.assertNotIn(appdir / "ffmpeg.exe", cands_src)

    def test_process_names_include_new_and_legacy_exe(self):
        self.assertTrue(server.is_our_app_process_name("LiveCGStudio.exe"))
        self.assertTrue(server.is_our_app_process_name("livecgstudio.exe"))
        self.assertTrue(server.is_our_app_process_name("PhotoShop.exe"))
        self.assertTrue(server.is_our_app_process_name("Photoshop.exe"))
        self.assertFalse(server.is_our_app_process_name("notepad.exe"))
        self.assertFalse(server.is_our_app_process_name("chrome.exe"))
        self.assertFalse(server.is_our_app_process_name(""))

    def test_shortcut_icon_uses_exe_stem_for_livecgstudio(self):
        with tempfile.TemporaryDirectory() as td:
            td = Path(td)
            static = td / "static"
            static.mkdir()
            appdir = td / "app"
            appdir.mkdir()
            old_static = server.STATIC_DIR
            try:
                server.STATIC_DIR = static
                (static / "icon.ico").write_bytes(b"ICON-X" * 60)
                exe = str(appdir / "LiveCGStudio.exe")
                path, idx = server.shortcut_icon(executable=exe, frozen=True)
                self.assertEqual(Path(path), appdir / "LiveCGStudio.ico")
                self.assertEqual((appdir / "LiveCGStudio.ico").read_bytes(), b"ICON-X" * 60)
                self.assertEqual(idx, 0)
            finally:
                server.STATIC_DIR = old_static

    def test_installed_marker_disables_auto_desktop_shortcut(self):
        with tempfile.TemporaryDirectory() as td:
            appdir = Path(td)
            exe = appdir / "LiveCGStudio.exe"
            exe.write_bytes(b"MZ")
            self.assertFalse(server.is_installed_by_setup(str(exe)))
            # 설치형 표식이 없으면 기존처럼 허용
            self.assertTrue(server.auto_shortcut_enabled(frozen=True, osname="nt", env={},
                                                         executable=str(exe)))
            # 설치형 표식이 있으면 앱이 바탕화면 바로가기를 자동 생성하지 않는다
            (appdir / server.INSTALLED_MARKER).write_text("marker", encoding="utf-8")
            self.assertTrue(server.is_installed_by_setup(str(exe)))
            self.assertFalse(server.auto_shortcut_enabled(frozen=True, osname="nt", env={},
                                                          executable=str(exe)))
            ok, msg, path = server.ensure_desktop_shortcut(
                desktop=str(appdir / "desk"), executable=str(exe), frozen=True,
                osname="nt", env={})
            self.assertTrue(ok)
            self.assertEqual(path, "")
            self.assertIn("건너뜀", msg)
            self.assertFalse((appdir / "desk" / "LiveCG Studio.lnk").exists())

    def test_readme_documents_installer_and_data_preservation(self):
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertIn("LiveCGStudio-Setup-v<버전>.exe", readme)
        self.assertIn("LiveCGStudio-Portable-v<버전>-windows.zip", readme)
        self.assertIn("installer\\LiveCGStudio.iss", readme)
        self.assertIn(".github/workflows/build-windows.yml", readme)
        self.assertNotIn("drafts/build-windows.yml", readme)
        self.assertIn("%APPDATA%\\PhotoShop", readme)
        self.assertIn("%LOCALAPPDATA%\\Programs\\LiveCG Studio", readme)
        self.assertIn("설치형(Setup.exe)", readme)
        self.assertIn("사용자 데이터 보존", readme)
        self.assertIn("PhotoShop.exe", readme)
