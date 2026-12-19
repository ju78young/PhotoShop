import json
import os
import re
import shutil
import subprocess
import threading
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
        for shape_name in ["하단 제목바", "싱크자막", "속보 바", "이름자막", "정보 박스", "토네이도 기본형"]:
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
        self.assertIn("v1.6.2", html)
        self.assertEqual(server.VERSION, "1.6.2")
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
                (Path(td) / "PhotoShop.lnk").write_bytes(b"lnk")
                return R()
            ok, msg, path = server.create_desktop_shortcut(
                desktop=td, executable=r"C:\PhotoShop\PhotoShop.exe",
                frozen=True, runner=fake_runner)
            self.assertTrue(ok, msg)
            self.assertTrue(path.endswith("PhotoShop.lnk"))
            self.assertIn("PhotoShop.lnk", msg)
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
        self.assertEqual(server.VERSION, "1.6.2")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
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
            self.assertEqual(h["version"], "1.6.2")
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
                (_P(td) / "PhotoShop.lnk").write_bytes(b"lnk")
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
                      'clock:"F7"', 'logo:"F8"', "function matchShortcut", "function renderShortcutList",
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
                      "PhotoShop.ico", "PhotoShop.url"]:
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


if __name__ == "__main__":
    unittest.main()
