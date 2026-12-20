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
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/app.js") as r:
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
        for page in ["cut", "passport", "news", "fun", "thumb", "broadcast", "scroll", "settings"]:
            self.assertIn(f'id="page-{page}"', html)
        # v1.6.2: 방송사 이름별 템플릿 대신 실제 자막 형태 6종
        for shape in ["lower", "sync", "breaking", "name", "info", "tornado"]:
            self.assertIn(f'value="{shape}"', html)
        for shape_name in ["하단 제목바", "싱크자막", "속보 바", "이름자막", "정보 박스", "기본 하단바"]:
            self.assertIn(shape_name, js)
        # 방송사별 템플릿(KBS/MBC 등)은 더 이상 없다
        for gone in ["KBS", "MBC", "SBS", "JTBC", "YTN", "채널A", "TV조선", "MBN"]:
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


def post_json(port, path, data):
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}{path}",
        data=json.dumps(data).encode("utf-8"),
        headers={"Content-Type": "application/json"},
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
        self.assertIn("이미 다른 창에서 열려 있습니다", html)
        self.assertIn("이 창에서 사용하기", html)
        self.assertIn('id="windowLock"', html)
        self.assertIn("v1.6.5", html)
        self.assertEqual(server.VERSION, "1.6.5")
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
        for word in ["방송송출", "덱링크", "Fill", "Key", "TAKE", "PVW", "PGM",
                     "1080i59.94"]:
            self.assertIn(word, html)
        for token in ["/api/cg/start", "/api/cg/frame", "/api/cg/devices", "cgTake"]:
            self.assertIn(token, js)


class TestUpdater(unittest.TestCase):
    def test_version_compare_and_asset(self):
        self.assertTrue(server.version_newer("1.2.0", "1.0.0"))
        self.assertTrue(server.version_newer("v1.10.0", "1.2.0"))
        self.assertFalse(server.version_newer("1.2.0", "1.2.0"))
        self.assertFalse(server.version_newer("1.1.0", "1.2.0"))
        asset = server.pick_update_asset([
            {"name": "PhotoShop.exe", "browser_download_url": "https://x/e"},
            {"name": "other.zip", "browser_download_url": "https://x/o"},
            {"name": "PhotoShop-windows.zip", "browser_download_url": "https://x/z"},
        ])
        self.assertEqual(asset["name"], "PhotoShop-windows.zip")

    def test_check_download_ready_against_local_release(self):
        # 가짜 GitHub 릴리즈 서버로 확인->다운로드->준비까지 실제로 돌린다
        import hashlib, io, os, tempfile, time, zipfile
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("PhotoShop.exe", b"new-exe")
            z.writestr("ffmpeg.exe", b"must-not-overwrite")
        payload = buf.getvalue()
        digest = "sha256:" + hashlib.sha256(payload).hexdigest()
        holder = {}
        class Fake(BaseHTTPRequestHandler):
            def do_GET(self):
                port = holder["port"]
                if self.path == "/latest":
                    body = json.dumps({
                        "tag_name": "v9.9.9",
                        "html_url": "https://example.com/r",
                        "assets": [{"name": "PhotoShop-windows.zip",
                                    "browser_download_url": f"http://127.0.0.1:{port}/u.zip",
                                    "size": len(payload), "digest": digest}],
                    }).encode()
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers(); self.wfile.write(body)
                else:
                    self.send_response(200)
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers(); self.wfile.write(payload)
            def log_message(self, *a): pass
        fake = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
        holder["port"] = fake.server_address[1]
        threading.Thread(target=fake.serve_forever, daemon=True).start()
        os.environ["PHOTOSHOP_UPDATE_API_URL"] = f"http://127.0.0.1:{holder['port']}/latest"
        try:
            with tempfile.TemporaryDirectory() as td:
                up = server.Updater(base=td, current="1.3.0",
                                    api_url=os.environ["PHOTOSHOP_UPDATE_API_URL"])
                up.check_async(force=True)
                for _ in range(50):
                    if up.state in ("available", "error"): break
                    time.sleep(0.1)
                self.assertEqual(up.state, "available", up.error)
                self.assertTrue(up.status()["update_available"])
                ok, _ = up.apply_async()
                self.assertTrue(ok)
                for _ in range(50):
                    if up.state in ("ready", "error"): break
                    time.sleep(0.1)
                self.assertEqual(up.state, "ready", up.error)
                self.assertEqual(up.progress, 100)
                extracted = Path(td) / ".update" / "extracted"
                self.assertTrue((extracted / "PhotoShop.exe").exists())
                # 사용자 ffmpeg는 업데이트에서 빠져야 한다
                self.assertFalse((extracted / "ffmpeg.exe").exists())
                self.assertTrue(up.script and Path(up.script).exists())
        finally:
            fake.shutdown()
            os.environ.pop("PHOTOSHOP_UPDATE_API_URL", None)

    def test_parse_netstat_pids(self):
        text = ("  TCP    127.0.0.1:8791   0.0.0.0:0   LISTENING   1234\n"
                "  TCP    127.0.0.1:87910  0.0.0.0:0   LISTENING   9999\n"
                "  TCP    127.0.0.1:8791   127.0.0.1:50000  ESTABLISHED  5555\n")
        self.assertEqual(server.parse_netstat_pids(text, 8791), [1234])

    def test_update_and_quit_ui(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
        for word in ["업데이트 확인", "지금 업데이트", "재시작해서 교체", 'id="btnQuit"']:
            self.assertIn(word, html)
        for token in ["/api/update/check", "/api/update/apply",
                      "/api/update/restart", "/api/shutdown", "btnUpdateCheck"]:
            self.assertIn(token, js)

    def test_shutdown_endpoint_stops_server(self):
        srv = server.make_server(0)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        req = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/shutdown", data=b"{}",
            headers={"Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(req, timeout=5) as r:
            self.assertTrue(json.loads(r.read())["ok"])
        t.join(timeout=5)
        self.assertFalse(t.is_alive())


class TestV130LayoutBroadcast(unittest.TestCase):
    def test_layout_no_scroll_bottom_and_monitor(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
        self.assertIn("영역 긁어서 그 부분만 남기기", html)
        self.assertIn("영역 긁어서 그 부분 지우기", html)
        self.assertIn("applyRegionMask", js)

    def test_overlay_gif_clock_ticker(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
        for word in ["GIF", "네이버 시계 연동", "스크롤 문구", "방송사 시계"]:
            self.assertIn(word, html)
        for token in ["drawBroadcastOverlay", "composeBroadcast", "/api/clock",
                      "ovLogoFile", "ovTickerText"]:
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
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
        js=(ROOT/"static"/"app.js").read_text(encoding="utf-8")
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
                req=urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/save?name=a.png&dir="+urllib.parse.quote(td),
                    data=b"png-bytes",method="POST")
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
        for token in ['id="btnLayerClock"', 'id="btnLayerLogo"', 'id="tornadoLayout"',
                      'id="attrBlock"', 'id="attrFont"', 'id="attrSize"', 'id="scSpeed"',
                      'id="scDir"', 'id="scBg"', 'id="ovTickerText"', 'id="cvCgPvw"',
                      'id="cvCgPgm"', 'id="quickEdit"', 'id="quickFields"',
                      'id="btnViewThumb"', "F7", "F8", "스크롤 띠자막 템플릿", "하단 띠자막"]:
            self.assertIn(token, html)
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
                      'id="newsSceneList"', 'id="funSceneList"', 'id="btnNewsUpdate"', 'id="btnFunUpdate"',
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
                      "toggleLayer", 'matchShortcut(e,"clock")', 'matchShortcut(e,"logo")', "preventDefault",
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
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
        for token in ["function quickInput", "function updateAttrPanel", "function updateSceneField",
                      "sendCgFrame(composeBroadcast(state.scenes[i]),0)"]:
            self.assertIn(token, js)

    def test_production_tabs_list_edit_update_flow(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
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
        self.assertEqual(server.VERSION, "1.6.5")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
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
                        headers={"Content-Type": "application/json"}, method="POST")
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
                        headers={"Content-Type": "application/octet-stream"}, method="POST")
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
            self.assertEqual(h["version"], "1.6.5")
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
        draft = ROOT / "drafts" / "build-windows.yml"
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
                # 뉴스자막 탭: 왼쪽 목록 클릭 → 불러오기 → 제목 고침 → 수정 저장
                page.click('#tabs button[data-page="news"]')
                page.wait_for_timeout(400)
                self.assertGreaterEqual(page.evaluate("document.querySelectorAll('#newsSceneList .prow').length"), 3)
                page.click('#newsSceneList .prow[data-i="0"]')
                page.wait_for_timeout(300)
                page.fill('#nTitle', '목록에서 불러온 제목')
                page.click('#btnNewsUpdate')
                page.wait_for_timeout(300)
                self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem('photoshop-scenes'))[0].fields.nTitle"),
                                 "목록에서 불러온 제목")
                # 스크롤 띠자막 템플릿 → 문구 입력 → 새 페이지로 목록 추가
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
                # 예능자막 탭: 왼쪽 목록에서 예능 페이지 불러오기 → 수정 저장
                page.click('#tabs button[data-page="fun"]')
                page.wait_for_timeout(300)
                page.click('#funSceneList .prow[data-i="2"]')
                page.wait_for_timeout(300)
                page.fill('#fText', '고친 예능 자막')
                page.click('#btnFunUpdate')
                page.wait_for_timeout(300)
                self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem('photoshop-scenes'))[2].fields.fText"),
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
        for token in ["ImageDecoder", "GIF_STATES", "function gifState", "function drawBitmapOrImage",
                      "state.overlay.logoSrc", "function isGifSrc", "gifHold"]:
            if token == "gifHold":
                self.assertIn('id="gifHold"', (ROOT / "static" / "index.html").read_text(encoding="utf-8"))
            else:
                self.assertIn(token, js)

    def test_settings_page_and_custom_shortcuts(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
        for token in ['id="page-settings"', 'data-page="settings"', 'id="shortcutList"',
                      'id="btnShortcutReset"', 'id="setDisplay"', 'id="setDeck"', 'id="setKeys"',
                      'id="setFonts"', 'id="setGeneral"', 'id="btnOpenSettings"', "⚙ 설정"]:
            self.assertIn(token, html)
        for token in ["SHORTCUT_DEFAULTS", 'standby:"Enter"', 'take:"Space"', 'clear:"Escape"',
                      'clock:"F7"', 'weather:"F8"', 'logo:"F9"', "function matchShortcut", "function renderShortcutList",
                      "function assignShortcut", "photoshop-shortcuts"]:
            self.assertIn(token, js)
        # 방송송출 하단에서는 DeckLink·내보내기 설정을 뺐다 (⚙ 설정으로 이동)
        b0 = html.index('<section class="page on" id="page-broadcast">')
        b1 = html.index('<section class="page" id="page-settings">', b0)
        bcast = html[b0:b1]
        self.assertNotIn('id="bcastSettingTabs"', bcast)
        self.assertNotIn('id="stab-deck"', bcast)

    def test_list_save_load_export_all_png(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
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
                        data=gif, headers={"Content-Type": "application/octet-stream"}, method="POST")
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
                        data=b"not-a-gif", headers={"Content-Type": "application/octet-stream"},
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
              return { version: p.version, app: p.app, n: (p.scenes||[]).length, ids: (p.scenes||[]).every(s => typeof s.id === 'string' && s.id) };
            }""")
            self.assertEqual(r["version"], "1.6.5")
            self.assertEqual(r["app"], "PhotoShop")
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.6.5")
        self.assertIn("<title>LiveCG Studio", html)
        self.assertIn('class="logo">Live<b>CG</b> Studio', html)
        self.assertIn("LiveCG Studio.lnk", src)
        self.assertIn("v1.6.4", html)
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
        for token in ['id="updateLog"', 'id="btnSafeGuide"', 'id="safeGuideChk"', 'id="safeGuideState"',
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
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

    def test_updater_exe_asset_logs_and_progress(self):
        import hashlib
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        payload = b"MZ-new-single-exe-bytes"
        digest = "sha256:" + hashlib.sha256(payload).hexdigest()
        holder = {}
        class Fake(BaseHTTPRequestHandler):
            def do_GET(self):
                port = holder["port"]
                if self.path == "/latest":
                    body = json.dumps({
                        "tag_name": "v2.0.0", "html_url": "https://example.com/r",
                        "assets": [{"name": "PhotoShop.exe",
                                    "browser_download_url": f"http://127.0.0.1:{port}/PhotoShop.exe",
                                    "size": len(payload), "digest": digest}],
                    }).encode()
                    self.send_response(200); self.send_header("Content-Length", str(len(body))); self.end_headers()
                    self.wfile.write(body)
                else:
                    self.send_response(200); self.send_header("Content-Length", str(len(payload))); self.end_headers()
                    self.wfile.write(payload)
            def log_message(self, *a):
                pass
        fake = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
        holder["port"] = fake.server_address[1]
        threading.Thread(target=fake.serve_forever, daemon=True).start()
        api = f"http://127.0.0.1:{holder['port']}/latest"
        os.environ["PHOTOSHOP_UPDATE_API_URL"] = api
        try:
            with tempfile.TemporaryDirectory() as td:
                up = server.Updater(base=td, current="1.6.4", api_url=api)
                up.check_async(force=True)
                for _ in range(60):
                    if up.state in ("available", "error"):
                        break
                    time.sleep(0.05)
                self.assertEqual(up.state, "available", up.error)
                self.assertEqual(up.asset["name"], "PhotoShop.exe")
                ok, _ = up.apply_async()
                self.assertTrue(ok)
                for _ in range(80):
                    if up.state in ("ready", "error"):
                        break
                    time.sleep(0.05)
                self.assertEqual(up.state, "ready", up.error)
                self.assertEqual(up.progress, 100)
                self.assertTrue((Path(td) / ".update" / "extracted" / "PhotoShop.exe").exists())
                st = up.status()
                self.assertIn("log", st)
                joined = "\n".join(st["log"])
                for token in ["업데이트 확인 시작", "다운로드 시작", "다운로드 완료", "교체 스크립트 준비 완료"]:
                    self.assertIn(token, joined)
                self.assertTrue((Path(td) / ".update" / "update.log").exists())
        finally:
            fake.shutdown()
            os.environ.pop("PHOTOSHOP_UPDATE_API_URL", None)

    def test_updater_windows_script_and_detached_launch(self):
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        for token in ["DETACHED_PROCESS", "CREATE_NO_WINDOW", "CREATE_NEW_PROCESS_GROUP",
                      "apply-update.ps1", "apply-update.bat", "PYINSTALLER_RESET_ENVIRONMENT",
                      "Get-Process -Name 'PhotoShop'", "robocopy", "Start-Process", "os._exit(0)",
                      "close_app_window_hook", "hard_exit=True"]:
            self.assertIn(token, src)
        with tempfile.TemporaryDirectory() as td:
            work = Path(td) / ".update"; work.mkdir()
            src_dir = work / "extracted"; src_dir.mkdir()
            (src_dir / "PhotoShop.exe").write_bytes(b"new")
            up = server.Updater(base=td, current="1.6.4")
            script = up._write_updater_script(work, src_dir, os_name="nt")
            self.assertEqual(script.name, "apply-update.ps1")
            text = script.read_text(encoding="utf-8-sig")
            for token in ["robocopy", "Start-Process", "PhotoShop.exe.old", "Stop-Process", "Log 'copy ok'"]:
                self.assertIn(token, text)
            bat = work / "apply-update.bat"
            self.assertTrue(bat.exists())
            self.assertIn("powershell", bat.read_text(encoding="utf-8"))
            self.assertIn("-WindowStyle Hidden", bat.read_text(encoding="utf-8"))
            # 준비 상태에서 restart(): 업데이터를 분리 실행하고 restarting 으로 바뀐다
            up.state = "ready"; up.script = str(script); up.latest = "2.0.0"
            calls = []
            orig_popen = server.subprocess.Popen
            def fake_popen(cmd, **kw):
                calls.append((cmd, kw))
                class P:
                    pass
                return P()
            try:
                server.subprocess.Popen = fake_popen
                orig_os_name = server.os.name
                server.os.name = "nt"
                try:
                    ok, msg = up.restart()
                finally:
                    server.os.name = orig_os_name
            finally:
                server.subprocess.Popen = orig_popen
            self.assertTrue(ok, msg)
            self.assertEqual(up.state, "restarting")
            self.assertTrue(calls)
            flags = calls[0][1].get("creationflags", 0)
            self.assertTrue(flags & getattr(subprocess, "DETACHED_PROCESS", 0x8) or flags & getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000))
            self.assertIn("교체 스크립트 실행", "\n".join(up.status()["log"]))
            self.assertFalse(up.restart()[0])   # 이미 restarting 이면 다시 실행하지 않는다

    def test_update_routes_log_and_restart_endpoint(self):
        old_launch = server.Updater._launch_updater
        old_data = os.environ.get("PHOTOSHOP_DATA")
        td0 = tempfile.mkdtemp(prefix="ps164_upd_")
        os.environ["PHOTOSHOP_DATA"] = td0
        calls = []
        def fake_launch(self, script):
            calls.append(str(script))
            return True, ""
        server.Updater._launch_updater = fake_launch
        try:
            srv = server.make_server(0)
            port = srv.server_address[1]
            t = threading.Thread(target=srv.serve_forever, daemon=True); t.start()
            try:
                with tempfile.TemporaryDirectory() as td:
                    script = Path(td) / "apply-update.sh"; script.write_text("#!/bin/sh\n")
                    srv.updater.base = Path(td); srv.updater.work = Path(td) / ".update"; srv.updater.work.mkdir(exist_ok=True); srv.updater.state = "ready"
                    srv.updater.script = str(script); srv.updater.latest = "2.0.0"
                    srv.updater._log("준비 완료")
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/update/log") as r:
                        d = json.loads(r.read())
                    self.assertTrue(d["ok"])
                    self.assertIn("준비 완료", "\n".join(d["log"]))
                    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/update/restart", data=b"{}",
                                                 headers={"Content-Type": "application/json"}, method="POST")
                    with urllib.request.urlopen(req, timeout=5) as r:
                        d2 = json.loads(r.read())
                    self.assertTrue(d2["ok"])
                    self.assertEqual(d2["state"], "restarting")
                    t.join(timeout=5)
                    self.assertFalse(t.is_alive())   # 서버 종료 예약
                    self.assertEqual(len(calls), 1)
            finally:
                srv.shutdown()
        finally:
            server.Updater._launch_updater = old_launch
            if old_data is None:
                os.environ.pop("PHOTOSHOP_DATA", None)
            else:
                os.environ["PHOTOSHOP_DATA"] = old_data
            shutil.rmtree(td0, ignore_errors=True)

    def test_update_ui_auto_restart_and_log(self):
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        for token in ["updateLog", "autoRestart", "자동으로", "재시작해서 교체", "/api/update/log",
                      "d.state===\"ready\"", "자동으로 재시작"]:
            if token == "d.state===\"ready\"":
                continue
            if token.startswith("d.state"):
                continue
            self.assertIn(token, js)
        self.assertIn('id="updateLog"', html)
        self.assertIn("ulog", html)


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
              // 시계를 두 위치로 옮겨도 이전 위치에 잔상이 없어야 한다
              document.getElementById('ovClockOn').checked = true; state.overlay.clockOffset = 0;
              setOverlayRect('clock', {x: 100, y: 100, w: 300, h: 120}); drawCgPvw(true);
              const clockA = __px(cv, 200, 150);
              setOverlayRect('clock', {x: 1400, y: 100, w: 300, h: 120}); drawCgPvw(true);
              const oldA = __px(cv, 200, 150), newB = __px(cv, 1500, 150);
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
              const pvw = document.getElementById('cvCgPvw');
              const px = __px(pvw, Math.round(r.x + r.w/2), Math.round(r.y + r.h/2));
              const frame = composeBroadcast(state.scenes[bi], Date.now());
              const fd = frame.getContext('2d').getImageData(Math.round(r.x + r.w/2), Math.round(r.y + r.h/2), 1, 1).data;
              return {st, px, framePx: [fd[0], fd[1], fd[2], fd[3]]};
            }""")
            self.assertEqual(r["st"]["format"], "hm12")
            self.assertEqual(r["st"]["color"], "#ffcc00")
            self.assertAlmostEqual(r["st"]["bgAlpha"], 0.6, places=2)
            self.assertEqual(r["st"]["radius"], 30)
            self.assertEqual(r["px"][:3], [255, 204, 0])             # 글자색 반영
            self.assertGreater(r["framePx"][3], 0)                   # 송출 프레임에도 시계가 들어간다
            # 2) PGM 작업창에서 시계를 마우스로 끌어 위치 이동 → 좌표 저장
            pos = page.evaluate("""() => { const r = getOverlayRect('clock', 1920, 1080);
              const cv = document.getElementById('cvCgPgm'); const b = cv.getBoundingClientRect();
              return {x: b.x + (r.x + r.w/2)/1920*b.width, y: b.y + (r.y + r.h/2)/1080*b.height, before: r}; }""")
            page.mouse.move(pos["x"], pos["y"]); page.mouse.down()
            page.mouse.move(pos["x"] - 150, pos["y"] + 80, steps=6); page.mouse.up()
            page.wait_for_timeout(200)
            after = page.evaluate("() => getOverlayRect('clock', 1920, 1080)")
            self.assertLess(after["x"], pos["before"]["x"] - 50)
            self.assertGreater(after["y"], pos["before"]["y"] + 20)
            self.assertEqual(after["w"], pos["before"]["w"])
            saved = page.evaluate("() => JSON.parse(localStorage.getItem('photoshop-overlay-rects')||'{}').clock")
            self.assertEqual(saved["x"], after["x"])
            # 3) 로고(F8) 데이터 URL을 넣고 PVW 에서 드래그 이동
            lr = page.evaluate("""() => {
              const c = document.createElement('canvas'); c.width = 160; c.height = 80;
              const x = c.getContext('2d'); x.fillStyle = '#00cc66'; x.fillRect(0, 0, 160, 80);
              const url = c.toDataURL('image/png');
              document.getElementById('ovLogoOn').checked = true;
              setLogoImage(url, false);
              return new Promise(res => setTimeout(() => {
                document.getElementById('ovLogoPos').value = 'tl';
                clearOverlayRect('logo'); drawCgPvw(true);
                const r = getOverlayRect('logo', 1920, 1080);
                const cv = document.getElementById('cvCgPvw'); const b = cv.getBoundingClientRect();
                res({x: b.x + (r.x + r.w/2)/1920*b.width, y: b.y + (r.y + r.h/2)/1080*b.height, before: r});
              }, 400));
            }""")
            page.mouse.move(lr["x"], lr["y"]); page.mouse.down()
            page.mouse.move(lr["x"] + 220, lr["y"] + 120, steps=6); page.mouse.up()
            page.wait_for_timeout(200)
            lafter = page.evaluate("() => getOverlayRect('logo', 1920, 1080)")
            self.assertGreater(lafter["x"], lr["before"]["x"] + 100)
            self.assertGreater(lafter["y"], lr["before"]["y"] + 60)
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
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/weather") as r:
                        d = json.loads(r.read())
                    self.assertTrue(d["ok"])
                    names = [c["name"] for c in d["cities"]]
                    for city in ["울산", "부산", "서울", "인천", "대전", "대구", "광주", "제주"]:
                        self.assertIn(city, names)
                    for c in d["cities"]:
                        self.assertIn("temp", c); self.assertIn("label", c); self.assertIn("icon", c)
                    # 오프라인/API 오류 시에도 안전한 폴백 데이터로 동작
                    old_fetch = server.fetch_open_meteo_weather
                    old_cache = dict(server._WEATHER_CACHE)
                    try:
                        def boom(*a, **k): raise OSError("offline")
                        server.fetch_open_meteo_weather = boom
                        server._WEATHER_CACHE.update(ts=0.0, data=None, last_good=None)
                        fb = server.get_weather(force=True)
                        self.assertTrue(fb["ok"]); self.assertEqual(fb["source"], "fallback")
                        self.assertEqual(len(fb["cities"]), len(server.WEATHER_CITIES))
                        self.assertTrue(all(c["temp"] is not None for c in fb["cities"]))
                    finally:
                        server.fetch_open_meteo_weather = old_fetch
                        server._WEATHER_CACHE.update(old_cache)
                    # WEBM(EBML) 업로드 → video logo 로 저장·서빙
                    webm = b"\x1a\x45\xdf\xa3" + b"\x00" * 60
                    req = urllib.request.Request(
                        f"http://127.0.0.1:{port}/api/logo/upload?name=" + urllib.parse.quote("로고.webm"),
                        data=webm, headers={"Content-Type": "application/octet-stream"}, method="POST")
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
                        data=mp4, headers={"Content-Type": "application/octet-stream"}, method="POST")
                    with urllib.request.urlopen(req) as r:
                        u2 = json.loads(r.read())
                    self.assertTrue(u2["ok"]); self.assertTrue(u2["video"])
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}" + u2["url"]) as r:
                        self.assertEqual(r.headers.get("Content-Type"), "video/mp4")
                    # 가짜 webm 은 거부
                    bad = urllib.request.Request(
                        f"http://127.0.0.1:{port}/api/logo/upload?name=fake.webm",
                        data=b"not-a-webm-file", headers={"Content-Type": "application/octet-stream"}, method="POST")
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
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
        src = (ROOT / "server.py").read_text(encoding="utf-8")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertEqual(server.VERSION, "1.6.5")
        self.assertIn("### v1.6.5", readme)
        for token in ['id="btnScrollPlay"', 'id="btnScrollPlayProd"', 'id="scRepeat"',
                      'id="inlineEditor"', 'id="inlineInput"', 'id="inlineFormatBar"', 'id="inlineBold"',
                      'id="inlineItalic"', 'id="inlineColor"', 'id="inlineSize"', 'id="inlineClear"',
                      'id="ovClockLayout"', 'id="ovClockWeekday"', 'value="clockDate"', 'value="dateClock"', 'value="inline"',
                      'id="btnLayerWeather"', 'id="kbdWeather">F8<', 'id="kbdLogo">F9<', 'id="ovWeatherOn"',
                      'id="ovWeatherMode"', 'id="ovWeatherCity"', 'id="btnWeatherRefresh"', 'id="ovWeatherFont"',
                      'id="ovWeatherSize"', 'id="ovWeatherColor"', 'id="ovWeatherBg"', 'id="ovWeatherBgAlpha"',
                      'id="ovWeatherRadius"', 'id="tagWeather"', 'id="kgWeather"', 'id="tagLogo">F9<',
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
        for token in ["SHORTCUT_DEFAULTS", 'clock:"F7"', 'weather:"F8"', 'logo:"F9"', "photoshop-shortcuts",
                      "function scrollSeqPlay", "function scrollSeqTick", "function scrollSeqBeginLead",
                      "function drawScrollScene", "function openInlineFromCanvas", "function applyInlinePatch",
                      "function inlineApplyText", "function closeInlineEditor", "function paintRichLine",
                      "function applySpanToSelection", "function drawClockBox",
                      "function fetchWeather", "function drawWeatherBox", "function currentWeatherCity",
                      "function videoState", "function isVideoSrc", "function isVideoFile", "function setLogoImage",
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
        # F8 은 이제 날씨, 로고는 F9 — 예전 로고 F8 표기 제거
        self.assertNotIn('<kbd id="kbdLogo">F8</kbd>', html)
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
              const frame = composeBroadcast(state.scenes[0], now);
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
              // 캔버스/PVW/송출 프레임 반영
              const rect = getOverlayRect('weather',1920,1080);
              drawCgPvw(true);
              const pvw = document.getElementById('cvCgPvw').getContext('2d').getImageData(rect.x+30, rect.y+30, 1, 1).data;
              const frame = composeBroadcast(state.scenes[0], Date.now());
              const fd = frame.getContext('2d').getImageData(rect.x+30, rect.y+30, 1, 1).data;
              // 드래그 이동 → 좌표 저장
              const before = Object.assign({}, rect);
              setOverlayRect('weather', {x: 300, y: 200, w: 480, h: 130});
              const moved = getOverlayRect('weather', 1920, 1080);
              const saved = JSON.parse(localStorage.getItem('photoshop-overlay-rects')||'{}').weather;
              // 오프라인/폴백: 도시 목록이 비어도 오류 없이 그린다
              const oldCities = state.weather.cities; state.weather.cities = [];
              let fallbackOk = true; try { const c=mkCanvas(1920,1080); drawBroadcastOverlay(c.getContext('2d'),1920,1080,Date.now()); } catch(e) { fallbackOk = false; }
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
            # 1) 예전 저장 단축키(clock:F7 · logo:F8) → 자동 마이그레이션
            page.evaluate("""() => localStorage.setItem('photoshop-shortcuts', JSON.stringify({standby:'Enter',take:'Space',clear:'Escape',clock:'F7',logo:'F8'}))""")
            page.reload(wait_until="load"); page.wait_for_timeout(700)
            sc = page.evaluate("() => ({s:SHORTCUTS, kbdLogo:document.getElementById('kbdLogo').textContent, kbdClk:document.getElementById('kbdClock').textContent, kbdW:document.getElementById('kbdWeather').textContent})")
            self.assertEqual(sc["s"], {"standby": "Enter", "take": "Space", "clear": "Escape", "clock": "F7", "weather": "F8", "logo": "F9"})
            self.assertEqual((sc["kbdClk"], sc["kbdW"], sc["kbdLogo"]), ("F7", "F8", "F9"))
            # 2) 로고 영상(WebM) 업로드 → muted · loop · autoplay 로 첫 프레임부터 계속 재생 + 송출 합성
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
              setLogoImage(d.url, false);
              await new Promise(r => setTimeout(r, 1100));
              const v = videoState(d.url);
              document.getElementById('ovLogoOn').checked = true;   // 레이어 ON
              drawCgPvw(true);
              const rect = getOverlayRect('logo', 1920, 1080);
              const frame = composeBroadcast(state.scenes[0], Date.now());
              const px = frame.getContext('2d').getImageData(rect.x+12, rect.y+12, 1, 1).data;
              const paused = v.el.paused;
              const first = frame.toDataURL();
              await new Promise(r => setTimeout(r, 170));
              const frame2 = composeBroadcast(state.scenes[0], Date.now());
              // F9 로 레이어 토글
              document.getElementById('ovLogoOn').checked = false;
              window.dispatchEvent(new KeyboardEvent('keydown',{key:'F9',code:'F9',bubbles:true}));
              const onByF9 = document.getElementById('ovLogoOn').checked;
              return {upload:d, w:v.w, h:v.h, loop:v.el.loop, muted:v.el.muted, autoplay:v.el.autoplay, paused, px:[px[0],px[1],px[2],px[3]],
                      changedBetweenFrames: first !== frame2.toDataURL(), onByF9, isVid:isVideoSrc(d.url)};
            }""")
            self.assertTrue(r["upload"]["ok"]); self.assertTrue(r["upload"]["video"])
            self.assertTrue(r["upload"]["url"].endswith(".webm"))
            self.assertEqual((r["w"], r["h"]), (96, 48))
            self.assertTrue(r["loop"]); self.assertTrue(r["muted"]); self.assertTrue(r["autoplay"])
            self.assertFalse(r["paused"])                       # 계속 재생 중
            self.assertTrue(r["isVid"])
            self.assertEqual(r["px"][3], 255)                   # 송출 프레임에 합성
            self.assertGreater(max(r["px"][0], r["px"][1], r["px"][2]), 150)
            self.assertTrue(r["changedBetweenFrames"])          # 매 프레임 갱신
            self.assertTrue(r["onByF9"])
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
            page.on("dialog", lambda d: d.accept("바뀐 프리셋 이름"))
            page.click('#tabs button[data-page="news"]'); page.wait_for_timeout(300)
            r = page.evaluate("""async () => {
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
              // 덮어쓰기 수정
              document.getElementById('nTitle').value = '덮어쓴 제목';
              document.getElementById('btnOverwriteNewsShape').click();
              const overwritten = customShapesList().find(x=>x.id===saved.id).fields.nTitle;
              // 이름 변경 (prompt → '바뀐 프리셋 이름')
              document.getElementById('btnRenameNewsShape').click();
              const renamed = customShapesList().find(x=>x.id===saved.id).name;
              // 기본 프리셋 복사 편집
              document.getElementById('btnCopyNewsShape').click();
              const copied = customShapesList().filter(x=>x.kind==='news').length;
              // JSON 백업에 customShapes 포함
              const realFetch = window.fetch.bind(window); let payload = null;
              window.fetch = (u,o) => { if (String(u).startsWith('/api/save?')) { return o.body.text().then(t => { payload = JSON.parse(t); return {ok:true, json: async()=>({ok:true, path:'C:/t.json'})}; }); } return realFetch(u,o); };
              await saveSceneListFile(); await new Promise(r=>setTimeout(r,40)); window.fetch = realFetch;
              // 삭제 → localStorage 정리
              state.customShapeSel.news = saved.id;
              document.querySelectorAll('#newsCustomShapes .mytpl-del').forEach(b=>{ if(b.closest('.mytpl-row') && b.closest('.mytpl-row').querySelector('.mytpl-use').textContent.includes('바뀐 프리셋 이름')) b.click(); });
              const afterDel = customShapesList().some(x=>x.id===saved.id);
              // JSON 불러오기로 다시 복원 (importCustomShapes)
              const imported = importCustomShapes(payload.customShapes);
              const restored = customShapesList().some(x=>x.name==='바뀐 프리셋 이름');
              // localStorage 유지
              const stored = JSON.parse(localStorage.getItem('photoshop-custom-shapes')||'[]').length;
              return {saved:!!saved, appliedTitle, appliedAccent, overwritten, renamed, copied,
                      payloadHas: Array.isArray(payload.customShapes) && payload.customShapes.some(x=>x.name==='바뀐 프리셋 이름'),
                      afterDel, imported, restored, stored};
            }""")
            self.assertTrue(r["saved"])
            self.assertEqual(r["appliedTitle"], "저장할 제목")
            self.assertEqual(r["appliedAccent"], "#123456")
            self.assertEqual(r["overwritten"], "덮어쓴 제목")
            self.assertEqual(r["renamed"], "바뀐 프리셋 이름")
            self.assertEqual(r["copied"], 2)
            self.assertTrue(r["payloadHas"])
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


if __name__ == "__main__":
    unittest.main()
