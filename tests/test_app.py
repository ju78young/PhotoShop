import json
import re
import subprocess
import threading
import unittest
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


def run_node(snippet):
    code = core_js() + "\n" + snippet
    r = subprocess.run(["node", "-e", code], capture_output=True, text=True, timeout=60)
    if r.returncode != 0:
        raise AssertionError(r.stderr)
    return r.stdout.strip()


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
        for page in ["cut", "passport", "news", "fun", "thumb", "scenes"]:
            self.assertIn(f'id="page-{page}"', html)
        for shape in ["lower", "breaking", "name", "interview", "info", "ticker"]:
            self.assertIn(f'value="{shape}"', html)
        for station in ["UBC 울산방송", "KBS", "MBC", "SBS", "JTBC", "YTN", "연합뉴스TV",
                        "채널A", "TV조선", "MBN", "EBS", "토네이도 CG"]:
            self.assertIn(station, js)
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
        self.assertIn("v1.2.0", html)
        self.assertEqual(server.VERSION, "1.2.0")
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
        self.assertIn("상단 방송사 로고(버그) 표시 — UBC 기본", html)

    def test_fonts_bundled(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        for font in ["Pretendard-ExtraBold.woff2", "BlackHanSans.woff2", "Jua.woff2",
                     "DoHyeon.woff2", "NotoSansKR-Black.woff2", "NanumGothic-Bold.woff2"]:
            self.assertIn(font, html)
            self.assertTrue((ROOT / "static" / "fonts" / font).stat().st_size > 50000)
        self.assertTrue((ROOT / "static" / "fonts" / "OFL.txt").exists())

    def test_scenes_500_and_export(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = (ROOT / "static" / "app.js").read_text(encoding="utf-8")
        self.assertIn("최대 500장", html)
        self.assertIn("SCENE_MAX=500", js)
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
                up = server.Updater(base=td, current="1.2.0",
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


if __name__ == "__main__":
    unittest.main()
