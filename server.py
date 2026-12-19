"""PhotoShop - 방송용 이미지 편집기 (누끼/변환/여권사진/뉴스·예능 자막).

실행 파일 하나로 열리는 로컬 웹 방식. 표준 라이브러리만 쓴다.
이미지 처리는 브라우저 캔버스에서 하므로 별도 설치가 필요 없다.

창은 하나만 주인으로 인정한다(Play-Recoder와 같은 보호). exe를 또 눌러도
주인 창이 살아 있으면 새 탭을 열지 않고, 주소로 새 창을 열면 화면이
막히며 [이 창에서 사용하기]로 넘겨받을 수 있다.
"""
import json
import os
import sys
import threading
import time
import urllib.request
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

VERSION = "1.0.1"
PORT = 8791

# 주인 창이 이 시간(초) 동안 heartbeat를 보내지 않으면 닫힌 것으로 본다.
OWNER_TTL = 15.0


def resource_dir() -> Path:
    base = getattr(sys, "_MEIPASS", None)
    if base:
        return Path(base)
    return Path(__file__).resolve().parent


STATIC_DIR = resource_dir() / "static"


class WindowOwner:
    """화면 창 하나의 주인 자격을 관리한다.

    claim: 주인 없을 때(또는 만료됐을 때, 또는 같은 창일 때) 주인이 된다.
           force=True면 살아 있는 주인에게서도 넘겨받는다.
    heartbeat: 주인 창이 2초마다 보내 생존을 알린다. 만료 뒤에도 다른
           창이 가져가지 않았으면 같은 창이 다시 주인이 된다.
    release: 주인 창이 닫힐 때 자격을 반납한다.
    """

    def __init__(self, ttl: float = OWNER_TTL):
        self.ttl = ttl
        self._lock = threading.Lock()
        self._owner_id = None
        self._last_seen = 0.0

    def _alive_locked(self, now: float) -> bool:
        return self._owner_id is not None and now - self._last_seen < self.ttl

    def claim(self, client_id: str, force: bool = False, now: float = None) -> bool:
        if now is None:
            now = time.monotonic()
        with self._lock:
            if force or not self._alive_locked(now) or self._owner_id == client_id:
                self._owner_id = client_id
                self._last_seen = now
                return True
            return False

    def heartbeat(self, client_id: str, now: float = None) -> bool:
        if now is None:
            now = time.monotonic()
        with self._lock:
            if self._owner_id == client_id:
                # 만료됐어도 다른 창이 가져가지 않았으면 그대로 주인이다.
                self._last_seen = now
                return True
            if not self._alive_locked(now):
                self._owner_id = client_id
                self._last_seen = now
                return True
            return False

    def release(self, client_id: str) -> bool:
        with self._lock:
            if self._owner_id == client_id:
                self._owner_id = None
                self._last_seen = 0.0
                return True
            return False

    def owner_alive(self, now: float = None) -> bool:
        if now is None:
            now = time.monotonic()
        with self._lock:
            return self._alive_locked(now)


def should_open_window(owner_alive) -> bool:
    """두 번째 실행 때 새 창을 열지 판단한다.

    주인 창이 살아 있으면 열지 않는다. 주인 창이 닫혔거나(False),
    상태를 확인할 수 없으면(None, 옛 버전 서버 등) 기존처럼 연다.
    """
    return owner_alive is not True


def fetch_owner_alive(port: int = PORT, timeout: float = 1.5):
    """이미 실행 중인 서버에 주인 창이 살아 있는지 묻는다. 모르면 None."""
    try:
        with urllib.request.urlopen(
            f"http://127.0.0.1:{port}/api/window/status", timeout=timeout
        ) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        alive = data.get("owner_alive")
        return alive if isinstance(alive, bool) else None
    except Exception:
        return None


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC_DIR), **kwargs)

    @property
    def owner(self) -> WindowOwner:
        return self.server.owner

    def _send_json(self, data: dict):
        body = json.dumps(data).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path in ("/api/health", "/api/version"):
            self._send_json({"ok": True, "app": "PhotoShop", "version": VERSION})
            return
        if self.path == "/api/window/status":
            self._send_json({"ok": True, "owner_alive": self.owner.owner_alive()})
            return
        if self.path == "/":
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self):
        if self.path not in (
            "/api/window/claim",
            "/api/window/heartbeat",
            "/api/window/release",
        ):
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
            data = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
        except (ValueError, UnicodeDecodeError):
            data = {}
        client_id = data.get("id")
        if not isinstance(client_id, str) or not 1 <= len(client_id) <= 128:
            self._send_json({"ok": False, "owner": False})
            return
        if self.path == "/api/window/claim":
            ok = self.owner.claim(client_id, force=bool(data.get("force")))
            self._send_json({"ok": True, "owner": ok})
        elif self.path == "/api/window/heartbeat":
            self._send_json({"ok": True, "owner": self.owner.heartbeat(client_id)})
        else:
            self._send_json({"ok": True, "released": self.owner.release(client_id)})

    def log_message(self, fmt, *args):  # 콘솔을 조용히
        pass


def make_server(port: int = PORT) -> ThreadingHTTPServer:
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.owner = WindowOwner()
    return server


def main() -> int:
    url = f"http://127.0.0.1:{PORT}/"
    try:
        server = make_server(PORT)
    except OSError:
        # 이미 실행 중: 주인 창이 살아 있으면 새 탭을 열지 않는다.
        # 주인 창이 닫힌 상태(서버만 살아 있음)면 기존처럼 열어 준다.
        if should_open_window(fetch_owner_alive(PORT)):
            webbrowser.open(url)
        else:
            print("PhotoShop 창이 이미 열려 있습니다. 그 창을 사용하세요.")
        return 0
    print(f"PhotoShop v{VERSION}  {url}  (종료: Ctrl+C)")
    if os.environ.get("PHOTOSHOP_NO_BROWSER") != "1":
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
