"""PhotoShop - 방송용 이미지 편집기 (누끼/변환/여권사진/뉴스·예능 자막).

실행 파일 하나로 열리는 로컬 웹 방식. 표준 라이브러리만 쓴다.
이미지 처리는 브라우저 캔버스에서 하므로 별도 설치가 필요 없다.
"""
import os
import sys
import threading
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

VERSION = "1.0.0"
PORT = 8791


def resource_dir() -> Path:
    base = getattr(sys, "_MEIPASS", None)
    if base:
        return Path(base)
    return Path(__file__).resolve().parent


STATIC_DIR = resource_dir() / "static"


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC_DIR), **kwargs)

    def do_GET(self):
        if self.path in ("/api/health", "/api/version"):
            body = ('{"ok":true,"app":"PhotoShop","version":"%s"}' % VERSION).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path == "/":
            self.path = "/index.html"
        super().do_GET()

    def log_message(self, fmt, *args):  # 콘솔을 조용히
        pass


def make_server(port: int = PORT) -> ThreadingHTTPServer:
    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


def main() -> int:
    url = f"http://127.0.0.1:{PORT}/"
    try:
        server = make_server(PORT)
    except OSError:
        # 이미 실행 중이면 새 서버를 띄우지 않고 기존 창 주소만 연다.
        webbrowser.open(url)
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
