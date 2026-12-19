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
            for word in ["누끼", "여권사진", "뉴스자막", "예능자막", "썸네일", "UBC 방송자막"]:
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
        for page in ["cut", "passport", "news", "fun", "thumb"]:
            self.assertIn(f'id="page-{page}"', html)
        for tpl in ["ubc", "lower", "breaking", "name", "interview", "info"]:
            self.assertIn(f'data-tpl="{tpl}"', html)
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
        self.assertIn("v1.0.1", html)
        self.assertEqual(server.VERSION, "1.0.1")
        for token in ["sessionStorage", "photoshop-window-id",
                      "/api/window/claim", "/api/window/heartbeat",
                      "/api/window/release", "force:true", "2000"]:
            self.assertIn(token, js)


if __name__ == "__main__":
    unittest.main()
