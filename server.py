"""PhotoShop - 방송용 이미지 편집기 (누끼/변환/여권사진/뉴스·예능 자막).

실행 파일 하나로 열리는 방식. 표준 라이브러리만 쓴다.
화면은 엣지/크롬 앱 창(주소창·탭 없는 전용 창)으로 열고, 이미지 처리와
AI 누끼는 그 안의 캔버스/WebGPU에서 하므로 별도 설치가 필요 없다.
(완전 네이티브로 다시 만들면 캔버스·AI 모델·폰트를 전부 새로 짜야 해
기능이 깨질 위험이 커서, 화면 엔진만 빌려 쓰는 이 방식을 유지한다.)

자동 업데이트: v1.6.13부터는 GitHub 릴리즈의 최신 버전만 확인해 새 버전이 있으면
릴리즈 페이지(release_url)를 안내한다. 자동 다운로드·파일 교체·재시작은 하지 않는다.
사용자가 릴리즈 페이지에서 새 버전을 직접 내려받아 설치한다.

창은 하나만 주인으로 인정한다(Play-Recoder와 같은 보호). exe를 또 눌러도
주인 창이 살아 있으면 새 탭을 열지 않고, 주소로 새 창을 열면 화면이
막히며 [이 창에서 사용하기]로 넘겨받을 수 있다.
"""
import datetime
import email.utils
import hmac
import http.client
import ipaddress
import json
import os
import re
import secrets
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import base64
import io
import urllib.error
import urllib.parse
import urllib.request
import uuid
import xml.etree.ElementTree as ET
import zipfile
import webbrowser
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

# v1.7.0: 송출 상태·타이머 엔진(서버 진실의 원천) — 같은 폴더의 cg_engine.py
import cg_engine
# v1.8.0: CasparCG 백그라운드 자동 연동 어댑터 — 같은 폴더의 casparcg_adapter.py
import casparcg_adapter

# v1.6.9: 누룽지 다이어리 PC(8791 포트 + sw.js 서비스워커)와 겹치지 않도록
# 기본 포트를 8795로 옮겼다. GitHub Actions CI 스모크 테스트
# (.github/workflows/build-windows.yml)는 8791의 /api/health를 확인하므로
# CI(GITHUB_ACTIONS=true)에서만 8791을 쓰고, 사용자의 Windows PC(exe)에서는
# 항상 8795로 뜬다. PHOTOSHOP_PORT 환경변수로 언제든 덮어쓸 수 있다.
VERSION = "1.8.6"
DEFAULT_PORT = 8795
CI_COMPAT_PORT = 8791


def _resolve_port() -> int:
    raw = os.environ.get("PHOTOSHOP_PORT")
    if raw:
        try:
            p = int(raw)
            if 1 <= p <= 65535:
                return p
        except (TypeError, ValueError):
            pass
    if os.environ.get("GITHUB_ACTIONS") == "true":
        return CI_COMPAT_PORT
    return DEFAULT_PORT


PORT = _resolve_port()
# v1.6.8: 로컬 서버 상태 변경 API 보호용 세션 토큰 (실행마다 새로 생성)
SESSION_TOKEN = secrets.token_urlsafe(24)
MAX_BODY_BYTES = 64 * 1024 * 1024
MAX_JSON_BYTES = 4 * 1024 * 1024

UPDATE_API_URL = os.environ.get(
    "PHOTOSHOP_UPDATE_API_URL",
    "https://api.github.com/repos/ju78young/PhotoShop/releases/latest")
UPDATE_PAGE_URL = "https://github.com/ju78young/PhotoShop/releases/latest"

# 실행 파일 이름(소문자): 설치형 onedir(LiveCGStudio.exe)과 옛 단일 exe(PhotoShop.exe).
# 같은 PC에서 실행 중인 옛 버전을 넘겨받을 때 두 이름 모두 허용한다(다른 프로그램은 건드리지 않음).
APP_EXE_NAMES = ("livecgstudio.exe", "photoshop.exe")
# 설치형(Setup.exe)으로 설치된 폴더 표식. Inno Setup 이 {app}\.installed-by-setup 파일을 복사한다.
# 설치형은 바로가기를 Inno Setup 작업(선택)으로 관리하므로 앱이 바탕화면 바로가기를 다시 만들지 않는다.
INSTALLED_MARKER = ".installed-by-setup"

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


# ---------- 웹페이지에서 이미지 가져오기 ----------
# 사용자가 주소 하나를 넣으면 페이지 안 이미지들을 모아 자동 누끼에 넘긴다.
# 로컬 서버가 대신 받아 주므로 브라우저 CORS에 막히지 않는다.
# 내부망 주소로 향하는 요청(SSRF)은 막는다.

_IMAGE_EXT = re.compile(r"\.(?:png|jpe?g|webp|gif|bmp|avif|tga)(?:[?#]|$)", re.I)


class _ImageCollector(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.urls = []
        self.title = ""
        self._in_title = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "title":
            self._in_title = True
        elif tag == "meta":
            key = (a.get("property") or a.get("name") or "").lower()
            if key in ("og:image", "og:image:url", "twitter:image") and a.get("content"):
                self.urls.append(a["content"])
        elif tag in ("img", "source"):
            for attr in ("src", "data-src", "data-original", "data-lazy-src"):
                if a.get(attr):
                    self.urls.append(a[attr])
            srcset = a.get("srcset") or a.get("data-srcset") or ""
            for part in srcset.split(","):
                cand = part.strip().split(" ")[0]
                if cand:
                    self.urls.append(cand)
        elif tag == "a" and a.get("href") and _IMAGE_EXT.search(a["href"]):
            self.urls.append(a["href"])

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False

    def handle_data(self, data):
        if self._in_title and not self.title:
            self.title = data.strip()


def extract_image_urls(html_text: str, base_url: str, limit: int = 200):
    """HTML에서 이미지 주소들을 절대 주소로 바꿔 중복 없이 모은다."""
    parser = _ImageCollector()
    try:
        parser.feed(html_text or "")
    except Exception:
        pass
    seen, out = set(), []
    for raw in parser.urls:
        url = urllib.parse.urljoin(base_url, (raw or "").strip())
        if not url.lower().startswith(("http://", "https://")):
            continue
        if url in seen:
            continue
        seen.add(url)
        out.append(url)
        if len(out) >= limit:
            break
    return out, parser.title


def _resolve_public_ips(host: str):
    """공개 호스트인지 확인하고, 해석된 공인 IP 목록을 돌려준다(사설·루프백·링크로컬 거부)."""
    if not host or host.lower() in ("localhost",):
        raise ValueError("공개 웹 주소(http/https)만 가져올 수 있습니다")
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError as exc:
        raise ValueError("주소를 찾을 수 없습니다: %s" % exc)
    if not infos:
        raise ValueError("주소를 찾을 수 없습니다")
    ips = []
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0])
        except ValueError:
            raise ValueError("올바른 IP가 아닙니다")
        if not ip.is_global:
            raise ValueError("내부망 주소로는 접근할 수 없습니다")
        ips.append(str(ip))
    return ips


def _host_is_public(host: str) -> bool:
    try:
        _resolve_public_ips(host)
        return True
    except ValueError:
        return False


class _PinnedHTTPConnection(http.client.HTTPConnection):
    """DNS 핀닝: 검증된 IP로 직접 연결하고 Host 헤더/SNI는 원래 호스트를 쓴다."""
    def __init__(self, host, port, pinned_ip, timeout=30):
        super().__init__(host, port, timeout=timeout)
        self._pinned_ip = pinned_ip

    def connect(self):
        self.sock = socket.create_connection((self._pinned_ip, self.port), self.timeout)


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, host, port, pinned_ip, timeout=30):
        super().__init__(host, port, timeout=timeout, context=ssl.create_default_context())
        self._pinned_ip = pinned_ip

    def connect(self):
        sock = socket.create_connection((self._pinned_ip, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def fetch_url(url: str, max_bytes: int = 25 * 1024 * 1024):
    """공개 웹 주소만 받아 온다. DNS 핀닝 + 리다이렉트 차단. (바이트, content-type, 최종 주소) 반환."""
    parsed = urllib.parse.urlparse(url or "")
    if parsed.scheme not in ("http", "https"):
        raise ValueError("공개 웹 주소(http/https)만 가져올 수 있습니다")
    host = parsed.hostname or ""
    ips = _resolve_public_ips(host)
    scheme = parsed.scheme.lower()
    port = parsed.port or (443 if scheme == "https" else 80)
    path = parsed.path or "/"
    if parsed.query:
        path += "?" + parsed.query
    pinned = ips[0]
    if scheme == "https":
        conn = _PinnedHTTPSConnection(host, port, pinned, timeout=30)
    else:
        conn = _PinnedHTTPConnection(host, port, pinned, timeout=30)
    try:
        hdrs = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PhotoShop/1.1",
            "Accept": "image/*,text/html;q=0.9,*/*;q=0.5",
            "Host": parsed.netloc.split("@")[-1],
            "Connection": "close",
        }
        conn.request("GET", path, headers=hdrs)
        resp = conn.getresponse()
        if resp.status in (301, 302, 303, 307, 308):
            raise ValueError("리다이렉트하는 주소는 허용되지 않습니다")
        if resp.status >= 400:
            body = resp.read(400)
            raise urllib.error.HTTPError(url, resp.status, resp.reason, resp.headers, io.BytesIO(body))
        data = resp.read(max_bytes + 1)
        if len(data) > max_bytes:
            raise ValueError("파일이 너무 큽니다")
        ctype = (resp.getheader("Content-Type") or "").split(";")[0].strip().lower()
        return data, ctype, url
    finally:
        try:
            conn.close()
        except Exception:
            pass


# ---------- 방송송출 모드 (덱링크 Fill/Key 문자발생기) ----------
# 장면(자막)을 투명 프레임으로 받아 Video(Fill)와 Key(알파)를
# 덱링크 SDI 두 포트로 따로 내보낸다. 스위처 DSK에 Fill/Key로 물리면
# 방송 문자발생기(CG)로 쓸 수 있다. 덱링크 포함 ffmpeg 빌드와
# Blackmagic Desktop Video가 필요하다 (nonfree 빌드는 재배포하지 않음).

CG_W, CG_H = 1920, 1080
CG_FORMATS = {
    "1080i59.94": {"w": 1920, "h": 1080, "fps": "30000/1001", "field": "tff",
                    "label": "1080i59.94 (방송 표준)"},
    "1080p29.97": {"w": 1920, "h": 1080, "fps": "30000/1001", "field": "prog",
                    "label": "1080p29.97"},
    "1080p59.94": {"w": 1920, "h": 1080, "fps": "60000/1001", "field": "prog",
                    "label": "1080p59.94"},
    "720p59.94": {"w": 1280, "h": 720, "fps": "60000/1001", "field": "prog",
                   "label": "720p59.94"},
}


def ffmpeg_candidates(user_path: str = "", frozen=None, executable=None):
    """ffmpeg 후보 경로: 사용자 지정 → exe 옆(onedir 최상위) → 리소스 폴더 → 소스 폴더.

    PyInstaller onedir 에서는 sys._MEIPASS 가 _internal 이므로 static·리소스는 _internal 안에 있고,
    현장에서 ffmpeg.exe 를 설치 폴더 최상위({app}\ffmpeg.exe)에 두는 경우를 exe 옆에서 먼저 찾는다.
    """
    candidates = []
    if user_path:
        p = Path(user_path).expanduser()
        if p.is_dir():
            candidates += [p / "ffmpeg.exe", p / "ffmpeg", p / "bin" / "ffmpeg.exe"]
        else:
            candidates.append(p)
    is_frozen = bool(getattr(sys, "frozen", False)) if frozen is None else bool(frozen)
    exe = executable if executable is not None else getattr(sys, "executable", "")
    if is_frozen and exe:
        exe_dir = Path(exe).resolve().parent
        candidates += [exe_dir / "ffmpeg.exe", exe_dir / "ffmpeg"]
    base = resource_dir()
    candidates += [base / "ffmpeg.exe", base / "ffmpeg",
                   Path(__file__).resolve().parent / "ffmpeg.exe"]
    return candidates


def find_ffmpeg(user_path: str = "") -> str:
    """사용자 지정 → exe 옆 → 앱 리소스 폴더 → PATH 순서로 ffmpeg를 찾는다."""
    for c in ffmpeg_candidates(user_path):
        if c.exists():
            return str(c)
    return shutil.which("ffmpeg") or "ffmpeg"


def parse_decklink_devices(text: str):
    devices = []
    for line in (text or "").splitlines():
        m = re.search(r"\]\s+'([^']+)'", line) or re.search(r"^\s*'([^']+)'\s*$", line)
        if m and m.group(1) not in devices and "dummy" not in m.group(1):
            devices.append(m.group(1))
    return devices


def decklink_info(ffmpeg: str):
    """ffmpeg에 덱링크 출력이 있는지와 장치 목록을 확인한다."""
    info = {"ffmpeg": ffmpeg, "output": False, "devices": [], "note": ""}
    try:
        r = subprocess.run([ffmpeg, "-hide_banner", "-muxers"],
                           capture_output=True, text=True, timeout=15)
        info["output"] = bool(re.search(r"^\s*\S+\s+decklink\s", r.stdout, re.M))
    except Exception as exc:
        info["note"] = f"ffmpeg를 실행할 수 없습니다: {exc}"
        return info
    if not info["output"]:
        info["note"] = ("이 ffmpeg에 덱링크 출력이 없습니다. 덱링크 포함 빌드"
                        "(--enable-decklink --enable-nonfree)와 Blackmagic "
                        "Desktop Video가 필요합니다.")
        return info
    try:
        r = subprocess.run([ffmpeg, "-hide_banner", "-f", "decklink",
                            "-list_devices", "1", "-i", "dummy"],
                           capture_output=True, text=True, timeout=20)
        info["devices"] = parse_decklink_devices(r.stdout + r.stderr)
    except Exception as exc:
        info["note"] = f"장치 목록을 읽지 못했습니다: {exc}"
    if not info["devices"] and not info["note"]:
        info["note"] = "덱링크 장치가 보이지 않습니다. 카드와 Desktop Video를 확인하세요."
    return info


def scale_alpha(frame: bytes, scale: float) -> bytes:
    """RGBA 프레임의 알파만 scale(0~1)로 줄인다 (페이드용, C 속도로 처리)."""
    if scale >= 1:
        return frame
    if scale <= 0:
        ba = bytearray(frame)
        ba[3::4] = bytes(len(ba) // 4)
        return bytes(ba)
    table = bytes(min(255, round(i * scale)) for i in range(256))
    ba = bytearray(frame)
    ba[3::4] = ba[3::4].translate(table)
    return bytes(ba)


def frame_order(src):
    """요청의 (client, seq). 값이 없거나 잘못되면 순번 검사를 하지 않는다."""
    try:
        get = lambda k: src.get(k)[0] if isinstance(src.get(k), list) else src.get(k)
        return str(get("client") or "")[:64], int(get("seq") or 0)
    except (AttributeError, TypeError, ValueError):
        return "", 0


class CgOutput:
    """투명 CG 프레임을 덱링크 Fill/Key 두 포트로 계속 내보낸다.

    v1.6.3 안정화:
      - op_lock: start/stop 직렬화, lock: 프레임·상태 보호 (짧게만 잡는다)
      - _feed/status가 ffmpeg 종료(poll) · stderr 오류 · stdin 쓰기 실패를 감지해 last_error/alive 기록
      - stop()은 stdin 닫기 → terminate → wait → kill → 스레드 join 후 프레임 버퍼 초기화
      - 페이드 도중 새 프레임이 오면 지금 보이는 중간 프레임에서 이어 새 목표로 전환
    """

    def __init__(self, popen=None):
        self.proc = None
        self.thread = None
        self.watch_thread = None
        self.lock = threading.Lock()
        self.op_lock = threading.RLock()
        self.frame = bytes(CG_W * CG_H * 4)   # 투명
        self.pending = None                    # 페이드 뒤 바꿀 프레임
        self.last_seq = {}                     # 화면(client)별 마지막으로 반영한 요청 순번
        self.fade_total = 0.0
        self.fade_start = 0.0
        self.fade_kind = "cross"
        self.frames = 0
        self.error = ""
        self.last_error = ""
        self.fill = ""
        self.key = ""
        self.fmt = "1080i59.94"
        self.ffmpeg = ""
        self.hwaccels = []
        self._run = False
        self.alive = False
        self.exit_code = None
        self.started_at = 0.0
        self.start_settle = 0.9              # 시작 직후 ffmpeg 초기 오류를 기다리는 시간(초)
        self._popen = popen                  # 테스트용 모의 프로세스 주입 (기본 subprocess.Popen)

    @staticmethod
    def _blank():
        return bytes(CG_W * CG_H * 4)

    def _set_error(self, msg):
        with self.lock:
            self.error = msg
            self.last_error = msg

    def build_cmd(self, ffmpeg, fill, key, fmt_name, invert=False, shaped=True):
        fmt = CG_FORMATS[fmt_name]
        w, h, fps = fmt["w"], fmt["h"], fmt["fps"]
        field = f",setfield={fmt['field']}" if fmt["field"] == "tff" else ""
        neg = ",negate" if invert else ""
        if shaped:
            # Fill은 검정 위에 합성해 프리멀티플라이(Shaped) 신호로 만든다
            fill_chain = (f"[f0]scale={w}:{h}:flags=bicubic,format=rgba[fg];"
                          f"[2:v][fg]overlay=0:0{field},format=uyvy422[fill];")
        else:
            fill_chain = f"[f0]scale={w}:{h}:flags=bicubic,format=rgba{field},format=uyvy422[fill];"
        fc = (f"[0:v]split=2[f0][k0];" + fill_chain +
              f"[k0]scale={w}:{h}:flags=bicubic,format=rgba,alphaextract{neg},format=gray{field},format=uyvy422[key]")
        hw = ["-hwaccel", "auto"] if getattr(self, "hwaccels", None) else []
        cmd = [ffmpeg, "-hide_banner", "-loglevel", "error"] + hw + [
               "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{CG_W}x{CG_H}",
               "-r", fps, "-i", "pipe:0",
               "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
               "-f", "lavfi", "-i", f"color=c=black:s={w}x{h}:r={fps},format=rgba",
               "-filter_complex", fc]
        for label, device in (("fill", fill), ("key", key)):
            cmd += ["-map", f"[{label}]", "-map", "1:a",
                    "-c:v", "rawvideo", "-pix_fmt", "uyvy422",
                    "-s", f"{w}x{h}", "-r", fps,
                    "-c:a", "pcm_s16le", "-ar", "48000"]
            if device == "__test__":
                cmd += ["-f", "null", "-"]
            else:
                cmd += ["-preroll", "0.1", "-f", "decklink", device]
        return cmd

    def start(self, ffmpeg, fill, key, fmt_name="1080i59.94",
              invert=False, shaped=True, label="방송송출"):
        with self.op_lock:
            self.stop()
            if fmt_name not in CG_FORMATS:
                return False, "지원하지 않는 방송 포맷입니다"
            if not fill or not key:
                return False, "Fill 포트와 Key 포트를 모두 고르세요"
            if fill == key and fill != "__test__":
                return False, "Fill과 Key는 서로 다른 덱링크 포트여야 합니다"
            try:
                self.hwaccels = ffmpeg_hwaccels(ffmpeg)
            except Exception:
                self.hwaccels = []
            cmd = self.build_cmd(ffmpeg, fill, key, fmt_name, invert, shaped)
            factory = self._popen or subprocess.Popen
            try:
                proc = factory(cmd, stdin=subprocess.PIPE,
                               stdout=subprocess.DEVNULL,
                               stderr=subprocess.PIPE)
            except Exception as exc:
                msg = f"ffmpeg 실행 실패: {exc}"
                self._set_error(msg)
                return False, msg
            with self.lock:
                self.proc = proc
                self.fill, self.key, self.fmt, self.ffmpeg = fill, key, fmt_name, ffmpeg
                self.error = ""
                self.last_error = ""
                self.exit_code = None
                self.frames = 0
                self.frame = self._blank()       # 새 세션은 항상 투명에서 시작
                self.pending = None
                self.fade_total = 0.0
                self.fade_start = 0.0
                self.fade_kind = "cross"
                self._run = True
                self.alive = True
                self.started_at = time.time()
            self.watch_thread = threading.Thread(target=self._watch, args=(proc,),
                                                 daemon=True, name="cg-watch")
            self.watch_thread.start()
            self.thread = threading.Thread(target=self._feed, args=(proc,), daemon=True,
                                           name="cg-feed")
            self.thread.start()
            end = time.time() + float(getattr(self, "start_settle", 0.9) or 0.9)
            while time.time() < end and proc.poll() is None:
                time.sleep(min(0.05, max(0.005, end - time.time())))
            if proc.poll() is not None:
                with self.lock:
                    reason = (self.last_error or self.error or "").strip().splitlines()
                    rc = proc.poll()
                    if not reason and rc not in (None, 0):
                        reason = [f"ffmpeg가 종료되었습니다 (종료 코드 {rc})"]
                self.stop()
                return False, ("덱링크 출력 시작 실패: "
                               + (reason[-1] if reason else "장치·포맷을 확인하세요"))
            return True, f"{label} 시작: Fill={fill} / Key={key} / {fmt_name}"

    def _is_current(self, proc):
        return self.proc is proc

    def _watch(self, proc):
        """ffmpeg stderr를 읽어 마지막 오류 줄을 error/last_error에 기록한다."""
        try:
            stream = proc.stderr
            if stream is None:
                return
            for line in stream:
                if isinstance(line, (bytes, bytearray)):
                    text = line.decode("utf-8", "replace").strip()
                else:
                    text = str(line).strip()
                if text:
                    with self.lock:
                        if self.proc is not None and not self._is_current(proc):
                            break
                        self.error = text
                        self.last_error = text
        except Exception:
            pass

    def _record_exit(self, proc, write_exc=None):
        """프로세스 종료 또는 프레임 전송 실패를 상태에 반영한다."""
        with self.lock:
            if not self._is_current(proc) and not self._run:
                return
            rc = None
            try:
                rc = proc.poll()
            except Exception:
                pass
            self._run = False
            self.alive = False
            if rc is not None:
                self.exit_code = rc
            prev = (self.last_error or self.error or "").strip()
            if write_exc is not None:
                msg = f"프레임 전송 실패: {type(write_exc).__name__}: {write_exc}"
            elif rc is not None:
                msg = f"ffmpeg 프로세스가 종료되었습니다 (종료 코드 {rc})"
            else:
                msg = "ffmpeg 출력이 끊어졌습니다"
            if prev and write_exc is not None:
                msg = prev + " / " + msg
            elif prev and rc is not None and prev != msg:
                msg = prev + " / " + msg
            self.error = msg
            self.last_error = msg

    def _effective_frame_locked(self, now):
        """lock을 잡은 상태에서 지금 시점에 화면에 나가는 프레임을 계산한다(상태 변경 없음)."""
        if self.fade_total > 0:
            t = (now - self.fade_start) / self.fade_total
            if t <= 0:
                t = 0.0
            if t >= 1:
                return self.pending if self.pending is not None else self.frame
            if self.pending is not None:
                # v1.6.16: 빈 화면으로 지우면(out) 전체 시간 동안 페이드아웃,
                # 빈 화면에서 새 화면이면(in) 전체 시간 동안 페이드인, 그 외(cross)는 앞뒤 절반씩
                if self.fade_kind == "out":
                    return scale_alpha(self.frame, 1 - t)
                if self.fade_kind == "in":
                    return scale_alpha(self.pending, t)
                if t < 0.5:
                    return scale_alpha(self.frame, 1 - t * 2)
                return scale_alpha(self.pending, (t - 0.5) * 2)
            return scale_alpha(self.frame, 1 - t)
        return self.frame

    def _current_frame(self, now):
        with self.lock:
            if self.fade_total > 0:
                t = (now - self.fade_start) / self.fade_total
                if t >= 1:
                    if self.pending is not None:
                        self.frame = self.pending
                        self.pending = None
                    self.fade_total = 0.0
                    return self.frame
                if t < 0:
                    t = 0.0
                if self.pending is not None:
                    if self.fade_kind == "out":
                        return scale_alpha(self.frame, 1 - t)
                    if self.fade_kind == "in":
                        return scale_alpha(self.pending, t)
                    if t < 0.5:
                        return scale_alpha(self.frame, 1 - t * 2)
                    return scale_alpha(self.pending, (t - 0.5) * 2)
                return scale_alpha(self.frame, 1 - t)
            return self.frame

    def _feed(self, proc=None):
        proc = proc or self.proc
        if proc is None:
            return
        fmt = CG_FORMATS[self.fmt]
        num, den = (int(x) for x in fmt["fps"].split("/"))
        interval = den / num
        next_t = time.monotonic()
        while True:
            with self.lock:
                if not self._run or not self._is_current(proc):
                    return
            try:
                dead = proc.poll() is not None
            except Exception:
                dead = True
            if dead:
                self._record_exit(proc)         # ffmpeg가 스스로 종료됨
                return
            frame = self._current_frame(time.monotonic())
            try:
                stdin = proc.stdin
                if stdin is None:
                    raise BrokenPipeError("stdin이 없습니다")
                stdin.write(frame)
                stdin.flush()
            except (BrokenPipeError, OSError, ValueError, AttributeError) as exc:
                self._record_exit(proc, write_exc=exc)   # 전송 실패 → 오류 기록·복구 가능 상태
                try:
                    if proc.stdin:
                        proc.stdin.close()
                except Exception:
                    pass
                try:
                    if proc.poll() is None:
                        proc.terminate()
                except Exception:
                    pass
                return
            with self.lock:
                if self._is_current(proc) and self._run:
                    self.frames += 1
            next_t += interval
            delay = next_t - time.monotonic()
            if delay > 0:
                time.sleep(min(delay, 0.05))
                while time.monotonic() < next_t:
                    with self.lock:
                        if not self._run or not self._is_current(proc):
                            return
                    time.sleep(min(next_t - time.monotonic(), 0.02))
            elif delay < -0.5:
                next_t = time.monotonic()

    @staticmethod
    def _frame_is_blank(frame: bytes) -> bool:
        """v1.6.16: 모든 픽셀이 투명(알파 0)인 프레임인지 확인."""
        try:
            return not any(frame[3::4])
        except Exception:
            return False

    def set_frame(self, frame: bytes, fade_ms: int = 0, client: str = "", seq: int = 0):
        if len(frame) != CG_W * CG_H * 4:
            return False, f"프레임 크기가 다릅니다 ({len(frame)}바이트)"
        with self.lock:
            # 늦게 도착한 이전 프레임이 그 뒤의 비우기·TAKE 를 덮지 않게 순번이 지난 요청은 버린다
            if client and seq > 0:
                if seq < self.last_seq.get(client, 0):
                    return True, "이전 순번의 프레임은 건너뛰었습니다"
                self.last_seq[client] = seq
            if fade_ms and fade_ms > 0:
                # v1.6.3: 페이드 도중 새 프레임이 들어오면 지금 보이는 중간 프레임을
                #          새 출발점으로 삼아 최신 목표로 매끄럽게 이어 전환한다.
                if self.fade_total > 0:
                    self.frame = self._effective_frame_locked(time.monotonic())
                    self.pending = None
                    self.fade_total = 0.0
                data = bytes(frame)
                # v1.6.16: 목표가 투명 프레임이면 페이드아웃(out), 출발점이 투명이면 페이드인(in)
                if self._frame_is_blank(data):
                    self.fade_kind = "out"
                elif self._frame_is_blank(self.frame):
                    self.fade_kind = "in"
                else:
                    self.fade_kind = "cross"
                self.pending = data
                self.fade_total = fade_ms / 1000.0
                self.fade_start = time.monotonic()      # 전처리 뒤부터 페이드 시간을 센다
            else:
                self.frame = bytes(frame)
                self.pending = None
                self.fade_total = 0.0
                self.fade_kind = "cross"
        return True, "송출 화면을 바꿨습니다"

    def clear(self, fade_ms: int = 0, client: str = "", seq: int = 0):
        return self.set_frame(self._blank(), fade_ms, client, seq)

    def stop(self):
        """완전 정리: stdin 닫기 → terminate → wait → (필요 시) kill → 스레드 join → 버퍼 초기화."""
        with self.op_lock:
            with self.lock:
                self._run = False
                self.alive = False
                proc, self.proc = self.proc, None
                watch, self.watch_thread = self.watch_thread, None
                thread, self.thread = self.thread, None
            if proc:
                try:
                    if proc.stdin:
                        proc.stdin.close()
                except Exception:
                    pass
                try:
                    if proc.poll() is None:
                        proc.terminate()
                except Exception:
                    pass
                try:
                    proc.wait(timeout=2)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass
                    try:
                        proc.wait(timeout=2)
                    except Exception:
                        pass
            if thread and thread.is_alive() and thread is not threading.current_thread():
                thread.join(timeout=2)
            if watch and watch.is_alive() and watch is not threading.current_thread():
                watch.join(timeout=1)
            # 이전 세션의 프레임 버퍼가 새 송출 세션에 남지 않게 초기화
            with self.lock:
                self.frame = self._blank()
                self.pending = None
                self.fade_total = 0.0
                self.fade_start = 0.0
                self.fade_kind = "cross"
                self.alive = False

    def status(self):
        with self.lock:
            proc = self.proc
            alive = False
            if self._run and proc is not None:
                try:
                    alive = proc.poll() is None
                except Exception:
                    alive = False
                if not alive:
                    # 상태 조회 중에도 프로세스가 죽은 것을 감지해 오류를 확정한다
                    rc = None
                    try:
                        rc = proc.poll()
                    except Exception:
                        pass
                    self._run = False
                    self.alive = False
                    if rc is not None:
                        self.exit_code = rc
                    prev = (self.last_error or self.error or "").strip()
                    msg = f"ffmpeg 프로세스가 종료되었습니다 (종료 코드 {rc})" if rc is not None else "ffmpeg 출력이 끊어졌습니다"
                    if prev and prev not in msg:
                        msg = prev + " / " + msg
                    self.error = msg
                    self.last_error = msg
            running = bool(alive and self._run)
            pid = None
            try:
                pid = getattr(proc, "pid", None) if proc is not None else None
            except Exception:
                pid = None
            return {"running": running, "alive": running, "fill": self.fill, "key": self.key,
                    "format": self.fmt, "frames": self.frames,
                    "error": self.error, "last_error": self.last_error,
                    "ffmpeg": self.ffmpeg, "exit_code": self.exit_code, "pid": pid,
                    "started_at": self.started_at}


CG = CgOutput()
# v1.6.11: 로고 전용 DeckLink Fill/Key 출력 — 방송송출(CG)과 상태·프레임·프로세스가
# 완전히 분리된 두 번째 파이프라인이다. 서로의 시작/중지/프레임에 간섭하지 않는다.
LOGO_OUT = CgOutput()


def logo_out_status():
    """로고송출 상태 — logo_fill_device / logo_key_device 별칭을 함께 돌려준다."""
    st = LOGO_OUT.status()
    st["logo_fill_device"] = st.get("fill", "")
    st["logo_key_device"] = st.get("key", "")
    st["kind"] = "logo"
    return st


# 기본 무료 폰트 (SIL OFL). 저장소/실행 파일에 들어 있으면 그걸 쓰고,
# 없으면 처음 한 번만 내려받아 사용자 폴더에 보관한다.
FONT_SOURCES = {
    "Pretendard-Bold.woff2": "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/packages/pretendard/dist/web/static/woff2/Pretendard-Bold.woff2",
    "Pretendard-ExtraBold.woff2": "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/packages/pretendard/dist/web/static/woff2/Pretendard-ExtraBold.woff2",
    "BlackHanSans.woff2": "https://cdn.jsdelivr.net/npm/@fontsource/black-han-sans@5/files/black-han-sans-korean-400-normal.woff2",
    "Jua.woff2": "https://cdn.jsdelivr.net/npm/@fontsource/jua@5/files/jua-korean-400-normal.woff2",
    "DoHyeon.woff2": "https://cdn.jsdelivr.net/npm/@fontsource/do-hyeon@5/files/do-hyeon-korean-400-normal.woff2",
    "NotoSansKR-Bold.woff2": "https://cdn.jsdelivr.net/npm/@fontsource/noto-sans-kr@5/files/noto-sans-kr-korean-700-normal.woff2",
    "NotoSansKR-Black.woff2": "https://cdn.jsdelivr.net/npm/@fontsource/noto-sans-kr@5/files/noto-sans-kr-korean-900-normal.woff2",
    "NanumGothic-Bold.woff2": "https://cdn.jsdelivr.net/npm/@fontsource/nanum-gothic@5/files/nanum-gothic-korean-700-normal.woff2",
}
FONT_EXTS = {".woff2", ".woff", ".ttf", ".otf"}
FONT_MIME = {".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf"}
FONT_MAX_BYTES = 20 * 1024 * 1024


def data_root_dir() -> Path:
    base = os.environ.get("PHOTOSHOP_DATA") or os.environ.get("APPDATA")
    root = Path(base) / "PhotoShop" if base else Path.home() / ".photoshop"
    return root


def font_cache_dir() -> Path:
    return data_root_dir() / "fonts"


def template_cache_dir() -> Path:
    return data_root_dir() / "templates"


LOGO_EXTS = (".png", ".gif", ".jpg", ".jpeg", ".webp", ".svg", ".webm", ".mp4", ".mov")
LOGO_VIDEO_EXTS = (".webm", ".mp4", ".mov")
LOGO_MAX_BYTES = 60 * 1024 * 1024


def logo_cache_dir() -> Path:
    return data_root_dir() / "logos"


LOGO_CHUNK_BYTES = 256 * 1024
LOGO_MIME = {".gif": "image/gif", ".png": "image/png", ".webp": "image/webp",
             ".svg": "image/svg+xml", ".webm": "video/webm", ".mp4": "video/mp4",
             ".mov": "video/quicktime"}


def _logo_target(name: str):
    """로고 업로드 검증(확장자·크기 제한) 과 저장 파일명을 돌려준다."""
    raw_name = Path(str(name or "logo.png")).name
    ext = Path(raw_name).suffix.lower()
    if ext not in LOGO_EXTS:
        raise ValueError("PNG · SVG · GIF · JPG · WEBP · WEBM · MP4 · MOV 만 올릴 수 있습니다")
    is_video = ext in LOGO_VIDEO_EXTS
    limit = LOGO_MAX_BYTES if is_video else 20 * 1024 * 1024
    stem = re.sub(r"[^\w가-힣.\-()]+", "_", Path(raw_name).stem).strip(" .") or "logo"
    fname = stem + "_" + uuid.uuid4().hex[:8] + ext
    return {"raw_name": raw_name, "ext": ext, "is_video": is_video, "limit": limit, "fname": fname}


def _validate_logo_head(ext: str, head: bytes):
    if ext == ".png" and head[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("PNG 파일이 아닙니다")
    if ext == ".gif" and head[:6] not in (b"GIF87a", b"GIF89a"):
        raise ValueError("GIF 파일이 아닙니다")
    if ext in (".jpg", ".jpeg") and head[:3] != b"\xff\xd8\xff":
        raise ValueError("JPG 파일이 아닙니다")
    if ext == ".webp" and not (head[:4] == b"RIFF" and head[8:12] == b"WEBP"):
        raise ValueError("WEBP 파일이 아닙니다")
    if ext == ".svg":
        s = head.decode("utf-8", "ignore").lstrip("\ufeff \t\r\n").lower()
        if "<svg" not in s:
            raise ValueError("SVG 파일이 아닙니다")
    if ext == ".webm" and head[:4] != b"\x1a\x45\xdf\xa3":
        raise ValueError("WEBM(EBML) 파일이 아닙니다")
    if ext in (".mp4", ".mov"):
        # ISO BMFF: 4~8바이트에 ftyp / moov / mdat / wide / free / skip
        tag = head[4:8]
        if tag not in (b"ftyp", b"moov", b"mdat", b"wide", b"free", b"skip", b"pnot"):
            raise ValueError(("MOV" if ext == ".mov" else "MP4") + " 영상 파일이 아닙니다")


def _logo_info(t: dict, size: int):
    return {"file": t["fname"], "url": "/logos/" + urllib.parse.quote(t["fname"]),
            "gif": t["ext"] == ".gif", "video": t["is_video"], "size": size, "name": t["raw_name"]}


def save_logo_image(name: str, data: bytes):
    """뉴스자막·상시 로고(PNG/GIF/JPG/WEBP/영상 WEBM·MP4·MOV)를 데이터 logos 폴더에 저장한다."""
    t = _logo_target(name)
    if not data:
        raise ValueError("빈 파일입니다")
    if len(data) > t["limit"]:
        raise ValueError("로고 파일이 너무 큽니다 (최대 %dMB)" % (t["limit"] // (1024 * 1024)))
    _validate_logo_head(t["ext"], data[:512])
    d = logo_cache_dir()
    d.mkdir(parents=True, exist_ok=True)
    (d / t["fname"]).write_bytes(data)
    return _logo_info(t, len(data))


def save_logo_stream(name: str, rfile, length: int):
    """60MB 영상 로고를 메모리에 통째로 올리지 않고 청크로 .part 파일에 스트리밍 저장한다."""
    t = _logo_target(name)
    if length <= 0:
        raise ValueError("빈 파일입니다")
    if length > t["limit"]:
        raise ValueError("로고 파일이 너무 큽니다 (최대 %dMB)" % (t["limit"] // (1024 * 1024)))
    d = logo_cache_dir()
    d.mkdir(parents=True, exist_ok=True)
    part = d / (t["fname"] + ".part")
    left = int(length)
    head = b""
    total = 0
    head_need = 512
    try:
        with open(part, "wb") as fh:
            while left > 0:
                chunk = rfile.read(min(LOGO_CHUNK_BYTES, left))
                if not chunk:
                    break
                if len(head) < head_need:
                    head = (head + chunk)[:head_need]
                fh.write(chunk)
                total += len(chunk)
                left -= len(chunk)
        if total != length:
            raise ValueError("업로드가 중간에 끊겼습니다 (%d/%d 바이트)" % (total, length))
        _validate_logo_head(t["ext"], head)
        final = d / t["fname"]
        try:
            os.replace(part, final)
        except OSError:
            shutil.move(str(part), str(final))
        return _logo_info(t, total)
    except Exception:
        try:
            part.unlink()
        except OSError:
            pass
        raise


def _safe_font_name(name: str) -> str:
    name = Path(str(name or "")).name
    stem = re.sub(r"[^\w가-힣 .\-()]+", "_", Path(name).stem).strip(" .") or "font"
    ext = Path(name).suffix.lower()
    return stem + ext


def list_user_fonts():
    """앱에서 [+ 폰트 추가]로 넣은 로컬 폰트 목록 (PhotoShop 데이터 fonts 폴더)."""
    d = font_cache_dir()
    out = []
    if d.exists():
        for p in sorted(d.iterdir()):
            if p.is_file() and p.suffix.lower() in FONT_EXTS:
                out.append({"file": p.name, "family": p.stem,
                            "url": "/fonts/" + urllib.parse.quote(p.name)})
    return out


def save_user_font(name: str, data: bytes):
    """내려받은 ttf/otf/woff2/woff를 로컬 fonts 폴더에 저장하고 즉시 쓸 수 있게 한다."""
    safe = _safe_font_name(name)
    ext = Path(safe).suffix.lower()
    if ext not in FONT_EXTS:
        raise ValueError("지원하지 않는 폰트 형식입니다 (.woff2 · .woff · .ttf · .otf)")
    if not data:
        raise ValueError("폰트 파일이 비어 있습니다")
    if len(data) > FONT_MAX_BYTES:
        raise ValueError("폰트 파일이 너무 큽니다 (최대 20MB)")
    d = font_cache_dir()
    d.mkdir(parents=True, exist_ok=True)
    out = d / safe
    n = 2
    while out.exists():
        out = d / f"{Path(safe).stem} ({n}){ext}"
        n += 1
    out.write_bytes(data)
    return {"file": out.name, "family": out.stem,
            "url": "/fonts/" + urllib.parse.quote(out.name)}


def get_font_bytes(name: str):
    name = Path(urllib.parse.unquote(str(name or ""))).name
    if not name:
        return None
    local = STATIC_DIR / "fonts" / name
    if local.exists():
        return local.read_bytes()
    cached = font_cache_dir() / name
    if cached.exists():
        return cached.read_bytes()
    if name not in FONT_SOURCES:
        return None
    data, _ctype, _final = fetch_url(FONT_SOURCES[name], max_bytes=4 * 1024 * 1024)
    try:
        cached.parent.mkdir(parents=True, exist_ok=True)
        cached.write_bytes(data)
    except OSError:
        pass
    return data


# ---------- AI 자동 누끼 GPU 자동 감지 (ONNX Runtime) ----------
ONNX_GPU_PROVIDERS = [
    ("CUDAExecutionProvider", "GPU(CUDA)"),
    ("DmlExecutionProvider", "GPU(DirectML)"),
    ("CoreMLExecutionProvider", "GPU(CoreML)"),
]


def detect_onnx_providers():
    """쓸 수 있는 ONNX Runtime 프로바이더를 GPU 우선으로 자동 감지한다 (없으면 CPU 폴백)."""
    try:
        import onnxruntime as ort
        available = list(ort.get_available_providers())
    except Exception as exc:  # onnxruntime 미설치 등
        return {"gpu": False, "device": "CPU", "providers": ["CPUExecutionProvider"],
                "available": [], "note": f"onnxruntime 사용 불가: {exc}"}
    chosen = [p for p, _label in ONNX_GPU_PROVIDERS if p in available]
    gpu = bool(chosen)
    chosen.append("CPUExecutionProvider")
    label = next((lb for p, lb in ONNX_GPU_PROVIDERS if p in available), "CPU")
    return {"gpu": gpu, "device": label if gpu else "CPU",
            "providers": chosen, "available": available}


def create_onnx_session(model_path, providers=None):
    """서버 쪽 onnxruntime 세션 도우미 — GPU가 있으면 먼저 쓰고 실패하면 CPU로 폴백."""
    import onnxruntime as ort
    prov = list(providers or detect_onnx_providers()["providers"])
    try:
        return ort.InferenceSession(str(model_path), providers=prov)
    except Exception:
        return ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])


_FFMPEG_HWACCEL_CACHE = {}


def ffmpeg_hwaccels(ffmpeg: str = ""):
    """ffmpeg가 지원하는 하드웨어 가속 목록을 한 번만 확인해 둔다."""
    ff = ffmpeg or find_ffmpeg()
    if not ff:
        return []
    if ff in _FFMPEG_HWACCEL_CACHE:
        return _FFMPEG_HWACCEL_CACHE[ff]
    hw = []
    try:
        r = subprocess.run([ff, "-hide_banner", "-hwaccels"], capture_output=True,
                           text=True, timeout=8)
        for line in (r.stdout or "").splitlines()[1:]:
            name = line.strip()
            if name.lower() in ("cuda", "d3d11va", "dxva2", "qsv", "vaapi",
                                "videotoolbox", "opencl", "vulkan", "amf"):
                hw.append(name)
    except Exception:
        hw = []
    _FFMPEG_HWACCEL_CACHE[ff] = hw
    return hw


# ---------- 자동 업데이트 ----------
def app_base_dir() -> Path:
    """exe가 있는 폴더 (개발 중에는 server.py 폴더). 업데이트 교체 위치."""
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def parse_version(text):
    nums = re.findall(r"\d+", str(text or ""))
    return tuple(int(n) for n in nums[:3])


def version_newer(latest, current):
    a, b = parse_version(latest), parse_version(current)
    if not a or not b:
        return False
    a += (0,) * (3 - len(a))
    b += (0,) * (3 - len(b))
    return a > b


class Updater:
    """GitHub 최신 릴리즈 버전 확인만 한다.

    v1.6.13: 자동 다운로드·무결성 검증·ZIP 해제·교체 스크립트·재시작 교체를 모두 제거하고,
    새 버전이 있는지만 알려 주고 릴리즈 페이지(release_url)를 안내한다.
    """

    def __init__(self, base=None, current=None, api_url=None):
        self.base = Path(base) if base else app_base_dir()
        self.current = current or VERSION
        self.api_url = api_url or UPDATE_API_URL
        self.lock = threading.Lock()
        self.state = "idle"  # idle/checking/available/error
        self.latest = ""
        self.release_url = UPDATE_PAGE_URL
        self.message = ""
        self.error = ""
        self.checked_at = 0.0
        self.logs = []

    # ---------- 로그 ----------
    def _log(self, msg):
        line = time.strftime("%H:%M:%S") + " " + str(msg)
        with self.lock:
            if not hasattr(self, "logs") or self.logs is None:
                self.logs = []
            self.logs.append(line)
            if len(self.logs) > 60:
                self.logs = self.logs[-60:]

    def log_text(self, limit=14):
        with self.lock:
            return list((self.logs or [])[-limit:])

    def status(self):
        with self.lock:
            return {
                "ok": True, "current": self.current, "latest": self.latest,
                "update_available": bool(
                    self.latest and version_newer(self.latest, self.current)),
                "state": self.state,
                "message": self.message, "error": self.error,
                "release_url": self.release_url,
                "checked_at": self.checked_at,
                "log": list((self.logs or [])[-14:]),
            }

    def _set(self, **kw):
        with self.lock:
            for k, v in kw.items():
                setattr(self, k, v)

    def ensure_checked(self):
        if self.state == "checking":
            return
        if time.time() - self.checked_at >= 600:
            self.check_async()

    def check_async(self, force=False):
        with self.lock:
            if self.state == "checking":
                return
            if not force and time.time() - self.checked_at < 600:
                return
            self.state = "checking"
            self.error = ""
            self.message = "업데이트 확인 중…"
        self._log("업데이트 확인 시작")
        threading.Thread(target=self._check, daemon=True).start()

    def _open(self, url, timeout=20):
        u = urllib.parse.urlparse(url)
        local = u.hostname in ("127.0.0.1", "localhost")
        if u.scheme != "https" and not (
                local and "PHOTOSHOP_UPDATE_API_URL" in os.environ):
            raise ValueError(f"허용되지 않은 주소입니다: {url}")
        req = urllib.request.Request(url, headers={
            "User-Agent": f"PhotoShop/{self.current}",
            "Accept": "application/vnd.github+json"})
        return urllib.request.urlopen(req, timeout=timeout)

    def _check(self):
        try:
            with self._open(self.api_url) as r:
                data = json.loads(r.read().decode("utf-8"))
            tag = str(data.get("tag_name") or "").lstrip("vV")
            if not parse_version(tag):
                raise ValueError("릴리즈 버전을 읽을 수 없습니다.")
            url = str(data.get("html_url") or "").strip() or UPDATE_PAGE_URL
            avail = version_newer(tag, self.current)
            self._set(
                latest=tag, release_url=url, checked_at=time.time(), error="",
                state="available" if avail else "idle",
                message=(f"새 버전 v{tag} 출시" if avail
                         else f"최신 버전입니다 (v{self.current})"))
            self._log(f"확인 완료: 최신 v{tag} · 현재 v{self.current} · "
                      + ("새 버전 있음" if avail else "최신"))
        except Exception as e:
            self._set(state="error", checked_at=time.time(),
                      error=f"업데이트 확인 실패: {e}",
                      message="업데이트를 확인하지 못했습니다. 인터넷 연결을 확인해 주세요.")
            self._log(f"확인 실패: {e}")

    def release_notice(self):
        """자동 교체 없이 릴리즈 페이지 안내만 돌려준다."""
        with self.lock:
            avail = bool(self.latest and version_newer(self.latest, self.current))
            msg = (f"새 버전 v{self.latest} 출시 — 릴리즈 페이지에서 내려받으세요."
                   if avail else f"최신 버전입니다 (v{self.current})")
            return {
                "ok": True, "auto_update": False,
                "update_available": avail,
                "release_url": self.release_url,
                "message": msg,
                "current": self.current, "latest": self.latest,
            }


UPDATER = Updater()


# ---------- 옛 버전이 살아 있을 때 넘겨받기 ----------
def fetch_running_info(port: int = PORT, timeout: float = 1.5):
    """이미 실행 중인 PhotoShop의 버전 정보를 묻는다. 없으면 None."""
    try:
        with urllib.request.urlopen(
                f"http://127.0.0.1:{port}/api/version", timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return data if isinstance(data, dict) and data.get("app") == "PhotoShop" else None
    except Exception:
        return None


def parse_netstat_pids(text: str, port: int):
    """netstat -ano 출력에서 해당 포트를 LISTENING 중인 PID들을 뽑는다."""
    pids = []
    for line in (text or "").splitlines():
        parts = line.split()
        if len(parts) < 5 or parts[0].upper() != "TCP":
            continue
        if not parts[1].endswith(f":{port}") or parts[3].upper() != "LISTENING":
            continue
        try:
            pid = int(parts[4])
        except ValueError:
            continue
        if pid not in pids:
            pids.append(pid)
    return pids


def _process_image_name(pid: int) -> str:
    try:
        r = subprocess.run(
            ["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
            capture_output=True, text=True, timeout=10)
        m = re.search(r'"([^"]+)"', r.stdout or "")
        return m.group(1) if m else ""
    except Exception:
        return ""


def is_our_app_process_name(name: str) -> bool:
    """실행 중인 프로세스 이미지 이름이 LiveCG Studio(새 LiveCGStudio.exe / 옛 PhotoShop.exe)인지."""
    return str(name or "").strip().lower() in APP_EXE_NAMES


def kill_old_photoshop(port: int = PORT) -> bool:
    """포트를 잡고 있는 옛 PhotoShop.exe / 새 LiveCGStudio.exe 만 종료한다 (다른 프로그램은 안 건드림)."""
    if os.name != "nt":
        return False
    try:
        r = subprocess.run(["netstat", "-ano", "-p", "TCP"],
                           capture_output=True, text=True, timeout=15)
    except Exception:
        return False
    killed = False
    for pid in parse_netstat_pids(r.stdout, port):
        if pid == os.getpid():
            continue
        if not is_our_app_process_name(_process_image_name(pid)):
            continue
        try:
            subprocess.run(["taskkill", "/PID", str(pid), "/F"],
                           capture_output=True, timeout=10)
            killed = True
        except Exception:
            pass
    return killed


def request_shutdown(port: int = PORT, timeout: float = 2.0) -> bool:
    """새 버전 서버에 종료를 요청한다 (옛 버전에는 이 기능이 없어 실패한다)."""
    try:
        req = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/shutdown", data=b"{}",
            headers={"Content-Type": "application/json",
                     "X-LiveCG-Token": SESSION_TOKEN}, method="POST")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status == 200
    except Exception:
        return False


# ---------- 템플릿 변환 추가 (파이널컷 .moti/.zip · 다빈치 .setting/.drfx · 프리미어 .mogrt · 자막틀 PNG/JPG) ----------
FONT_NAME_HINTS = [
    ("pretendard", "Pretendard"), ("black han", "Black Han Sans"), ("blackhan", "Black Han Sans"),
    ("do hyeon", "Do Hyeon"), ("dohyeon", "Do Hyeon"), ("jua", "Jua"), ("nanum", "Nanum Gothic"),
    ("noto sans", "Noto Sans KR"), ("gothic", "Noto Sans KR"),
    ("고딕", "Noto Sans KR"), ("sans", "Noto Sans KR"), ("myungjo", "Nanum Myeongjo"),
    ("명조", "Noto Serif KR"), ("serif", "Noto Serif KR"), ("batang", "Gowun Batang"),
    ("바탕", "Gowun Batang"), ("hand", "Nanum Pen Script"), ("pen", "Jua"),
    ("display", "Black Han Sans"), ("impact", "Black Han Sans"),
]
HEX_COLOR_RE = re.compile(r"#[0-9a-fA-F]{6}\b")


def map_font_name(name: str) -> str:
    low = str(name or "").lower()
    for key, fam in FONT_NAME_HINTS:
        if key in low:
            return fam
    return "Pretendard"


def _decode_text(data: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "utf-16", "euc-kr", "cp949"):
        try:
            t = data.decode(enc)
            if t and "\x00" not in t[:200]:
                return t
        except Exception:
            continue
    return data.decode("utf-8", "ignore")


def _image_ext(data: bytes) -> str:
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if data[:2] == b"\xff\xd8":
        return ".jpg"
    return ""


def _clamp_pos(x, y, dx=50.0, dy=80.0):
    try:
        x = float(x)
        y = float(y)
    except Exception:
        return dx, dy
    return max(4.0, min(96.0, x)), max(4.0, min(96.0, y))


def parse_fcp_moti(xml_text: str):
    """Final Cut Pro .moti (XML)에서 텍스트 레이어 기본 문구·폰트·크기·색·위치를 추출."""
    info = {"title": "", "sub": "", "font": "", "size": None, "color": "", "x": None, "y": None}
    raw = xml_text or ""
    texts = []
    try:
        root = ET.fromstring(raw)
        for el in root.iter():
            tag = str(el.tag).split("}")[-1].lower()
            if tag in ("text", "text-style", "string", "publish-text", "textcontent"):
                if el.text and el.text.strip():
                    v = el.text.strip()
                    if v and v not in texts:
                        texts.append(v)
            for att in ("text", "string", "value"):
                av = el.attrib.get(att, "")
                if av and re.search(r"[가-힣A-Za-z]", av) and av not in texts:
                    texts.append(av.strip())
    except Exception:
        pass
    if not texts:
        for m in re.finditer(r"<text(?:\s[^>]*)?>([^<]{1,200})</text>", raw):
            v = re.sub(r"\s+", " ", m.group(1)).strip()
            if v and v not in texts:
                texts.append(v)
    texts = [t for t in texts if len(t) < 240]
    if texts:
        info["title"] = texts[0]
    if len(texts) > 1 and len(texts[1]) < 160:
        info["sub"] = texts[1]
    m = re.search(r"(?:fontName|font-name|font|Font)[^A-Za-z0-9]{0,8}([A-Za-z가-힣][A-Za-z0-9가-힣 _\-]{1,40})", raw)
    if m:
        info["font"] = m.group(1).strip()
    m = re.search(r"(?:fontSize|pointSize|font-size|size)[^0-9]{0,8}(\d+(?:\.\d+)?)", raw)
    if m:
        try:
            info["size"] = float(m.group(1))
        except ValueError:
            pass
    cols = HEX_COLOR_RE.findall(raw)
    if cols:
        pick = ""
        for c in cols:
            r, g, b = int(c[1:3], 16), int(c[3:5], 16), int(c[5:7], 16)
            if max(r, g, b) - min(r, g, b) > 30:
                pick = c
                break
        info["color"] = (pick or cols[0]).upper()
    m = re.search(r"(?:origin|position|center|pos)[^0-9\-]{0,14}(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)", raw, re.I)
    if m:
        x, y = float(m.group(1)), float(m.group(2))
        if abs(x) <= 1.2 and abs(y) <= 1.2:
            x, y = x * 100, y * 100
        elif abs(x) > 100 or abs(y) > 100:
            x = x / 1920.0 * 100.0 if abs(x) <= 1920 else 50.0
            y = y / 1080.0 * 100.0 if abs(y) <= 1080 else 80.0
        info["x"], info["y"] = _clamp_pos(x, y)
    return info


def parse_resolve_setting(text: str):
    """DaVinci Resolve / Fusion .setting(Lua)에서 StyledText·Font·Size·RGB·Center 파싱."""
    info = {"title": "", "sub": "", "font": "", "size": None, "color": "", "x": None, "y": None}
    raw = text or ""
    m = re.search(r'StyledText\s*=\s*Input\s*\{.*?Value\s*=\s*"((?:[^"\\]|\\.)*)"', raw, re.S)
    if not m:
        m = re.search(r'\bText\s*=\s*Input\s*\{.*?Value\s*=\s*"((?:[^"\\]|\\.)*)"', raw, re.S)
    if m:
        v = m.group(1).replace('\\"', '"').replace("\\n", "\n")
        lines = [ln.strip() for ln in v.split("\n") if ln.strip()]
        if lines:
            info["title"] = lines[0]
        if len(lines) > 1:
            info["sub"] = lines[1][:160]
    m = re.search(r'\bFont\s*=\s*Input\s*\{.*?Value\s*=\s*"([^"]+)"', raw, re.S)
    if m:
        info["font"] = m.group(1)
    m = re.search(r'\bSize\s*=\s*Input\s*\{.*?Value\s*=\s*([0-9.]+)', raw, re.S)
    if m:
        try:
            v = float(m.group(1))
            info["size"] = v * 1080.0 * 1.25 if v <= 1.5 else v
        except ValueError:
            pass

    def col(*keys):
        for k in keys:
            mm = re.search(r"\b" + k + r"\s*=\s*Input\s*\{.*?Value\s*=\s*([0-9.]+)", raw, re.S)
            if mm:
                return float(mm.group(1))
        return None
    r, g, b = col("Red1", "Red"), col("Green1", "Green"), col("Blue1", "Blue")
    if r is not None and g is not None and b is not None:
        def to255(v):
            return max(0, min(255, int(round(v * 255 if v <= 1 else v))))
        info["color"] = "#%02X%02X%02X" % (to255(r), to255(g), to255(b))
    m = re.search(r"\bCenter\s*=\s*Input\s*\{.*?Value\s*=\s*\{\s*(-?[0-9.]+)\s*,\s*(-?[0-9.]+)\s*\}", raw, re.S)
    if m:
        x = float(m.group(1)) * 100.0
        y = (1.0 - float(m.group(2))) * 100.0
        info["x"], info["y"] = _clamp_pos(x, y)
    return info


def parse_mogrt_definition(raw: bytes):
    """Premiere .mogrt 안 definition.json에서 텍스트/색상 파라미터 추출 (aegraphic 디자인은 재현 불가)."""
    info = {"title": "", "sub": "", "font": "", "size": None, "color": "", "x": None, "y": None}
    try:
        j = json.loads(raw.decode("utf-8-sig", errors="ignore"))
    except Exception:
        return info
    texts, colors = [], []

    def walk(o, key=""):
        if isinstance(o, dict):
            for k, v in o.items():
                if k in ("value", "sourceText", "text", "srcText") and isinstance(v, str):
                    sv = v.strip()
                    if (sv and re.search(r"[가-힣A-Za-z]", sv)
                            and not re.match(r"^[A-Fa-f0-9\-]{16,}$", sv)
                            and not sv.startswith("data:") and len(sv) < 240):
                        if sv not in texts:
                            texts.append(sv)
                elif k in ("value", "color") and isinstance(v, list) and len(v) in (3, 4) \
                        and all(isinstance(x, (int, float)) for x in v):
                    r, g, b = [max(0, min(255, int(round(x * 255 if x <= 1 else x)))) for x in v[:3]]
                    colors.append("#%02X%02X%02X" % (r, g, b))
                elif isinstance(v, str) and HEX_COLOR_RE.fullmatch(v.strip()):
                    colors.append(v.strip().upper())
                else:
                    walk(v, k)
        elif isinstance(o, list):
            for it in o:
                walk(it, key)
    walk(j)
    if texts:
        info["title"] = texts[0]
    if len(texts) > 1 and len(texts[1]) < 160:
        info["sub"] = texts[1]
    if colors:
        info["color"] = colors[0]
    return info


def _best_zip_media(zf, limit=6 * 1024 * 1024):
    best = None
    for zi in zf.infolist():
        if zi.is_dir() or zi.file_size > limit:
            continue
        n = zi.filename.lower()
        if not n.endswith((".png", ".jpg", ".jpeg")):
            continue
        if any(x in n for x in ("thumb", "preview", "poster")):
            pri = 0
        elif "media/" in n or n.startswith("media"):
            pri = 1
        else:
            pri = 2
        cand = (pri, -zi.file_size, zi.filename)
        if best is None or cand < best[0]:
            best = (cand, zi.filename)
    if not best:
        return None
    data = zf.read(best[1])
    return data, _image_ext(data) or ".png"


def _build_template_fields(kind, title, sub, font, size, color, x, y, bg_url):
    title = (title or "").strip() or "제목을 입력하세요"
    sub = (sub or "").strip()
    if not HEX_COLOR_RE.fullmatch(color or ""):
        color = "#ffffff" if kind == "news" else "#ffe600"
    try:
        px = int(round(float(size))) if size else (64 if kind == "news" else 150)
    except Exception:
        px = 64 if kind == "news" else 150
    px = max(28, min(220, px)) if kind == "news" else max(48, min(280, px))
    x = 50.0 if x is None else x
    y = 80.0 if y is None else y
    x, y = _clamp_pos(x, y)
    if kind == "fun":
        return {"fText": title + (("\n" + sub) if sub else ""), "fFont": map_font_name(font),
                "fSize": str(px), "fStroke": "18", "fFill": color, "fLine": "#111111",
                "fX": str(round(x)), "fY": str(round(y)), "fRot": "0", "fPhoto": False,
                "fBg": bg_url or ""}
    return {"nLogo": "", "nLabel": "", "nTitle": title, "nSub": sub, "nName": "", "nRole": "",
            "nAccent": color, "nSize": str(px), "nShape": "converted", "nFont": map_font_name(font),
            "nTrans": True, "nPhoto": False, "nBug": False, "nBg": bg_url or "",
            "nPosX": str(round(x)), "nPosY": str(round(y))}


def convert_template(filename: str, data: bytes, kind: str = "news"):
    """파이널컷(.moti/.zip)·다빈치(.setting/.drfx)·프리미어(.mogrt)·자막틀 PNG/JPG → 내 템플릿(JSON)."""
    kind = "fun" if kind == "fun" else "news"
    low = (filename or "").lower()
    name = Path(filename or "template").stem or "template"
    src = ""
    info = {}
    img = None
    note = ""
    if not data:
        raise ValueError("빈 파일입니다")
    is_zip = data[:4] in (b"PK\x03\x04", b"PK\x05\x06") or low.endswith((".zip", ".drfx", ".mogrt"))
    if is_zip:
        try:
            zf = zipfile.ZipFile(io.BytesIO(data))
        except Exception as exc:
            raise ValueError("압축(zip)을 열지 못했습니다: " + str(exc))
        names = zf.namelist()
        lower_names = [n.lower() for n in names]
        if low.endswith(".mogrt") or any(n.endswith("definition.json") for n in lower_names):
            src = "premiere"
            dn = next((n for n in names if n.lower().endswith("definition.json")), None)
            if dn:
                info = parse_mogrt_definition(zf.read(dn))
            img = _best_zip_media(zf)
            note = "Premiere .mogrt: .aegraphic 디자인 자체는 재현하지 못하고 글자·색·썸네일만 변환했습니다."
        elif low.endswith(".drfx") or (any(n.endswith(".setting") for n in lower_names)
                                       and not any(n.endswith(".moti") for n in lower_names)):
            src = "resolve"
            sn = next((n for n in names if n.lower().endswith(".setting")), None)
            if sn:
                info = parse_resolve_setting(_decode_text(zf.read(sn)))
            img = _best_zip_media(zf)
            note = "DaVinci Resolve .setting/.drfx에서 글자·폰트·크기·색·위치를 추출했습니다."
        else:
            src = "finalcut"
            mn = next((n for n in names if n.lower().endswith(".moti")), None)
            if mn:
                info = parse_fcp_moti(_decode_text(zf.read(mn)))
            img = _best_zip_media(zf)
            note = "Final Cut Pro .moti/.zip에서 텍스트 레이어와 Media 이미지를 추출했습니다."
    elif low.endswith(".moti") or (data[:200].lstrip().startswith(b"<") and b"moti" in data[:4000].lower()) \
            or (data[:200].lstrip().startswith(b"<?xml") and b"<" in data[:10]):
        src = "finalcut"
        info = parse_fcp_moti(_decode_text(data))
        note = "Final Cut Pro .moti에서 텍스트 레이어를 추출했습니다."
    elif low.endswith(".setting") or b"= Input" in data[:8000]:
        src = "resolve"
        info = parse_resolve_setting(_decode_text(data))
        note = "DaVinci Resolve .setting에서 글자·폰트·크기·색·위치를 추출했습니다."
    else:
        ext = _image_ext(data)
        if ext:
            src = "image"
            img = (data, ext)
            note = "투명 PNG/JPG 자막틀을 배경틀 템플릿으로 등록했습니다 — 글자 위치·크기는 속성창에서 조절하세요."
        else:
            raise ValueError("지원하지 않는 템플릿 형식입니다 (.moti · .zip · .setting · .drfx · .mogrt · PNG · JPG)")
    bg_url = ""
    if img:
        raw, ext = img
        d = template_cache_dir()
        d.mkdir(parents=True, exist_ok=True)
        fname = uuid.uuid4().hex[:12] + ext
        (d / fname).write_bytes(raw)
        bg_url = "/api/template-image/" + fname
    fields = _build_template_fields(kind, info.get("title", ""), info.get("sub", ""),
                                    info.get("font", ""), info.get("size"),
                                    info.get("color", ""), info.get("x"), info.get("y"), bg_url)
    return {"name": name + " (변환)", "source": src, "kind": kind,
            "tpl": "lower" if kind == "news" else "runningman",
            "fields": fields, "note": note}


# ---------- 앱 창 (브라우저 탭이 아닌 전용 창) ----------
def find_app_browser():
    """엣지/크롬 앱 모드로 열 수 있는 실행 파일을 찾는다."""
    if os.environ.get("PHOTOSHOP_BROWSER") == "1":
        return None
    candidates = []
    for var in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"):
        base = os.environ.get(var)
        if base:
            candidates += [
                Path(base) / "Microsoft/Edge/Application/msedge.exe",
                Path(base) / "Google/Chrome/Application/chrome.exe",
            ]
    for c in candidates:
        if c.exists():
            return str(c)
    return shutil.which("msedge") or shutil.which("chrome")         or shutil.which("google-chrome") or shutil.which("chromium")


def open_app_window(url: str) -> bool:
    """주소창·탭 없는 앱 창으로 연다. 안 되면 기본 브라우저로 연다."""
    browser = find_app_browser()
    if browser:
        try:
            # GPU 가속을 막지 않는다: 하드웨어 가속·래스터화·블록리스트 무시 (캔버스/AI WebGPU 자동 GPU)
            # v1.7.0: 창을 최소화하거나 다른 창 뒤에 있어도 스크롤·시계·자동 넘김 타이머가
            #         절전으로 늦춰지지 않게 한다 (브라우저 백그라운드 타이머 스로틀링 해제).
            subprocess.Popen(
                [browser, f"--app={url}", "--start-maximized", "--window-size=1920,1040",
                 "--ignore-gpu-blocklist", "--enable-gpu-rasterization",
                 "--enable-zero-copy", "--enable-unsafe-webgpu",
                 "--disable-background-timer-throttling",
                 "--disable-renderer-backgrounding",
                 "--disable-backgrounding-occluded-windows"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return True
        except Exception:
            pass
    return webbrowser.open(url)


# ---------- 네이버 시계 연동 ----------
NAVER_CLOCK_URL = os.environ.get("PHOTOSHOP_NAVER_CLOCK_URL", "https://www.naver.com/")


def parse_http_date(value: str):
    """HTTP Date 헤더를 epoch 밀리초로. 못 읽으면 None."""
    try:
        dt = email.utils.parsedate_to_datetime(value)
    except (TypeError, ValueError):
        return None
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=datetime.timezone.utc)
    return int(dt.timestamp() * 1000)


def naver_clock_epoch(url: str = None, timeout: float = 5.0):
    """네이버 서버 응답의 Date 헤더로 서버 시간을 가져온다.

    반환: (epoch_ms, source). 실패하면 이 컴퓨터 시간과 "pc".
    """
    target = url or NAVER_CLOCK_URL
    try:
        req = urllib.request.Request(
            target, headers={"User-Agent": "PhotoShop/1.3"}, method="HEAD")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            epoch = parse_http_date(resp.headers.get("Date") or "")
        if epoch:
            return epoch, "naver"
    except Exception:
        pass
    return int(time.time() * 1000), "pc"


# ---------- 바탕화면 바로가기 ----------
WEATHER_CITIES = [
    {"id": "ulsan", "name": "울산", "lat": 35.5384, "lon": 129.3114},
    {"id": "busan", "name": "부산", "lat": 35.1796, "lon": 129.0756},
    {"id": "seoul", "name": "서울", "lat": 37.5665, "lon": 126.9780},
    {"id": "incheon", "name": "인천", "lat": 37.4563, "lon": 126.7052},
    {"id": "daejeon", "name": "대전", "lat": 36.3510, "lon": 127.3850},
    {"id": "daegu", "name": "대구", "lat": 35.8714, "lon": 128.6014},
    {"id": "gwangju", "name": "광주", "lat": 35.1595, "lon": 126.8526},
    {"id": "jeju", "name": "제주", "lat": 33.4996, "lon": 126.5312},
    {"id": "chuncheon", "name": "춘천", "lat": 37.8813, "lon": 127.7300},
    {"id": "jeonju", "name": "전주", "lat": 35.8242, "lon": 127.1480},
]
WEATHER_FALLBACK = {
    "ulsan": (6.2, 3), "busan": (8.1, 1), "seoul": (1.5, 0), "incheon": (1.0, 2),
    "daejeon": (2.4, 3), "daegu": (4.0, 1), "gwangju": (5.2, 2), "jeju": (11.0, 3),
    "chuncheon": (-2.0, 0), "jeonju": (3.1, 2),
}
WEATHER_TTL = 600.0
WEATHER_RETRY = 45.0          # 실패 뒤 짧은 재시도 간격(45초) — 매 요청마다 외부 호출하지 않는다
WEATHER_STALE_AGE = 30 * 60.0  # 30분 초과 데이터는 오래됨(방송 프레임에 가짜 기온 금지)
_WEATHER_LOCK = threading.Lock()
_WEATHER_CACHE = {"ts": 0.0, "data": None, "last_good": None, "last_good_ts": 0.0}


def weather_condition(code):
    """WMO 동네예보 코드 → (한글 상태, 기호). 알 수 없는 코드는 맑음이 아니라 '알 수 없음'."""
    if code is None or code == "":
        return ("알 수 없음", "--")
    try:
        c = int(code)
    except Exception:
        return ("알 수 없음", "--")
    if c == 0:
        return ("맑음", "☀️")
    if c in (1, 2):
        return ("구름 조금", "⛅")
    if c == 3:
        return ("흐림", "☁️")
    if c in (45, 48):
        return ("안개", "🌫️")
    if 51 <= c <= 57 or 61 <= c <= 67 or 80 <= c <= 82:
        return ("비", "🌧️")
    if 71 <= c <= 77 or c == 85 or c == 86:
        return ("눈", "❄️")
    if 95 <= c <= 99:
        return ("뇌우", "⛈️")
    return ("알 수 없음", "--")


def weather_fallback_cities():
    """오프라인일 때 도시 이름만 제공한다. 가짜 기온은 넣지 않는다(temp=None → '--℃')."""
    out = []
    for c in WEATHER_CITIES:
        out.append({"id": c["id"], "name": c["name"], "temp": None, "code": None,
                    "label": "알 수 없음", "icon": "--"})
    return out


def fetch_open_meteo_weather(timeout=4.0):
    """Open-Meteo(무료 · API 키 불필요)에서 전국 주요 도시 현재 기온·날씨 코드를 가져온다."""
    lats = ",".join(str(c["lat"]) for c in WEATHER_CITIES)
    lons = ",".join(str(c["lon"]) for c in WEATHER_CITIES)
    url = ("https://api.open-meteo.com/v1/forecast?latitude=" + lats + "&longitude=" + lons +
           "&current=temperature_2m,weather_code&timezone=Asia%2FSeoul")
    req = urllib.request.Request(url, headers={"User-Agent": "LiveCGStudio/" + VERSION})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = json.loads(r.read().decode("utf-8"))
    items = raw if isinstance(raw, list) else [raw]
    if len(items) != len(WEATHER_CITIES):
        raise ValueError("날씨 응답 도시 수가 맞지 않습니다 (%d/%d)" % (len(items), len(WEATHER_CITIES)))
    out = []
    for c, it in zip(WEATHER_CITIES, items):
        if not isinstance(it, dict):
            raise ValueError("날씨 응답 형식이 올바르지 않습니다: " + c["name"])
        cur = it.get("current") or {}
        temp = cur.get("temperature_2m")
        code = cur.get("weather_code")
        if temp is None:
            raise ValueError("날씨 응답에 기온이 없습니다: " + c["name"])
        label, icon = weather_condition(code)
        try:
            temp = round(float(temp), 1)
        except Exception:
            temp = None
        out.append({"id": c["id"], "name": c["name"], "temp": temp, "code": code,
                    "label": label, "icon": icon})
    if len(out) != len(WEATHER_CITIES):
        raise ValueError("날씨 응답이 비어 있습니다")
    return out


def get_weather(force=False, now=None):
    """날씨 조회. _WEATHER_LOCK 은 캐시 읽기/쓰기에만 짧게 잡고 네트워크 호출 중에는 잡지 않는다.

    실패 시:
      - 마지막 정상 값이 있으면 그 실제 값을 source='last' 로 돌려준다(updated_at = 실제 갱신 시각, stale 표시).
      - 정상 값이 없으면 ok=False, fallback=True, source='fallback', 기온은 모두 None(가짜 겨울 기온 금지).
    """
    now = time.time() if now is None else now
    with _WEATHER_LOCK:
        c = _WEATHER_CACHE
        data = c.get("data")
        if not force and data:
            ttl = WEATHER_TTL if data.get("ok") else WEATHER_RETRY
            if (now - c.get("ts", 0.0)) < ttl:
                d = dict(data)
                d["cached"] = True
                return d
    try:
        cities = fetch_open_meteo_weather()
        if not cities or len(cities) != len(WEATHER_CITIES):
            raise ValueError("날씨 응답 도시 수가 맞지 않습니다")
        data = {"ok": True, "source": "open-meteo", "updated_at": int(now), "cities": cities,
                "stale": False, "fallback": False}
        with _WEATHER_LOCK:
            _WEATHER_CACHE.update(ts=now, data=data, last_good=cities, last_good_ts=now)
        return dict(data)
    except Exception as exc:
        with _WEATHER_LOCK:
            c = _WEATHER_CACHE
            last = c.get("last_good")
            last_ts = c.get("last_good_ts", 0.0)
            if last:
                age = max(0.0, now - last_ts)
                data = {"ok": True, "source": "last", "updated_at": int(last_ts), "cities": last,
                        "stale": age > WEATHER_STALE_AGE, "age": int(age), "fallback": False,
                        "error": str(exc)}
            else:
                data = {"ok": False, "source": "fallback", "updated_at": 0,
                        "cities": weather_fallback_cities(), "stale": True, "fallback": True,
                        "error": str(exc)}
            _WEATHER_CACHE.update(ts=now, data=data)
        return dict(data)


# ---------- 뉴스 CG AI 도우미 (로컬 Ollama · OpenAI 호환 · Gemini · 규칙 기반) ----------
# API 키는 저장소·소스에 절대 하드코딩하지 않는다. 사용자가 설정 화면에서 입력하면
# 메모리와 사용자 데이터 폴더(ai_config.json, 가능하면 0600)에만 저장한다.
AI_PROVIDERS = {
    "rules": {"label": "규칙 기반 (AI 미연결 시 기본 동작)", "endpoint": "", "model": ""},
    "ollama": {"label": "로컬 AI (Ollama — 사내 PC 무료/보안)", "endpoint": "http://127.0.0.1:11434", "model": "qwen2.5:7b"},
    "openai": {"label": "OpenAI 호환 API", "endpoint": "https://api.openai.com/v1", "model": "gpt-4o-mini"},
    "gemini": {"label": "Gemini API", "endpoint": "https://generativelanguage.googleapis.com/v1beta", "model": "gemini-2.0-flash"},
}
_AI_LOCK = threading.Lock()
_AI_STATE = {"path": None, "config": None}


def ai_config_path() -> Path:
    return data_root_dir() / "ai_config.json"


def _ai_default_config():
    return {"provider": "rules", "endpoint": "", "model": "", "api_key": ""}


def ai_get_config():
    p = ai_config_path()
    with _AI_LOCK:
        if _AI_STATE["config"] is None or _AI_STATE["path"] != str(p):
            cfg = _ai_default_config()
            try:
                if p.exists():
                    raw = json.loads(p.read_text(encoding="utf-8"))
                    if isinstance(raw, dict) and raw.get("provider") in AI_PROVIDERS:
                        cfg.update({k: str(raw.get(k) or "") for k in ("provider", "endpoint", "model", "api_key")})
            except Exception:
                pass
            _AI_STATE.update(path=str(p), config=cfg)
        return dict(_AI_STATE["config"])


def ai_set_config(provider, endpoint, model, api_key=None, keep_key=True):
    if provider not in AI_PROVIDERS:
        raise ValueError("알 수 없는 AI 제공자입니다: %s" % provider)
    cfg = ai_get_config()
    cfg["provider"] = provider
    defs = AI_PROVIDERS[provider]
    ep = str(endpoint or "").strip().rstrip("/")
    if not ep:
        ep = defs["endpoint"]
    if ep and not re.match(r"^https?://", ep, re.I):
        raise ValueError("엔드포인트 URL은 http:// 또는 https:// 로 시작해야 합니다")
    cfg["endpoint"] = ep
    cfg["model"] = str(model or "").strip() or defs["model"]
    if api_key is not None and not keep_key:
        cfg["api_key"] = str(api_key).strip()
    p = ai_config_path()
    with _AI_LOCK:
        _AI_STATE.update(path=str(p), config=dict(cfg))
        try:
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
            try:
                os.chmod(p, 0o600)
            except OSError:
                pass
        except OSError:
            pass
    return dict(cfg)


def ai_public_status(cfg=None):
    cfg = cfg or ai_get_config()
    provider = cfg.get("provider") or "rules"
    if provider not in AI_PROVIDERS:
        provider = "rules"
    return {"provider": provider,
            "providerLabel": AI_PROVIDERS[provider]["label"],
            "endpoint": cfg.get("endpoint") or AI_PROVIDERS[provider]["endpoint"],
            "model": cfg.get("model") or AI_PROVIDERS[provider]["model"],
            "hasKey": bool(cfg.get("api_key")),
            "configured": provider != "rules",
            "providers": [{"id": k, "label": v["label"], "defaultEndpoint": v["endpoint"],
                           "defaultModel": v["model"]} for k, v in AI_PROVIDERS.items()]}


def _ai_scrub(msg, key):
    s = str(msg or "")
    if key:
        s = s.replace(key, "***")
    s = re.sub(r"([?&]key=)[^&\s]+", r"\1***", s)
    return s


def _ai_http_json(url, payload=None, headers=None, timeout=15.0, max_bytes=2 * 1024 * 1024):
    data = None
    hdrs = {"User-Agent": "LiveCGStudio/" + VERSION, "Accept": "application/json"}
    if headers:
        hdrs.update(headers)
    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        hdrs.setdefault("Content-Type", "application/json; charset=utf-8")
    req = urllib.request.Request(url, data=data, headers=hdrs,
                                 method="POST" if payload is not None else "GET")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read(max_bytes)
    txt = raw.decode("utf-8", errors="replace")
    return json.loads(txt) if txt.strip() else {}


def _ai_openai_base(endpoint: str) -> str:
    ep = str(endpoint or "").strip().rstrip("/")
    if ep.endswith("/chat/completions"):
        return ep[:-len("/chat/completions")]
    if re.search(r"/v\d+[a-z0-9]*$", ep, re.I) or ep.endswith("/openai"):
        return ep
    return ep + "/v1"


def ai_test_connection(cfg=None):
    """연결 확인. API 키는 절대 돌려주지 않고, 오류 메시지에서도 가린다."""
    import socket as _socket
    cfg = cfg or ai_get_config()
    provider = cfg.get("provider") or "rules"
    key = str(cfg.get("api_key") or "")
    endpoint = str(cfg.get("endpoint") or AI_PROVIDERS.get(provider, {}).get("endpoint") or "").rstrip("/")
    model = str(cfg.get("model") or AI_PROVIDERS.get(provider, {}).get("model") or "")
    t0 = time.time()
    if provider == "rules":
        return {"ok": True, "provider": provider, "latency_ms": 0,
                "message": "규칙 기반 모드 — AI 연결 없이 기사 분배와 날짜·단위·금지어·중복 검수가 바로 동작합니다."}
    if not endpoint:
        return {"ok": False, "provider": provider, "message": "엔드포인트 URL을 입력하세요."}
    try:
        if provider == "ollama":
            data = _ai_http_json(endpoint + "/api/tags", timeout=5.0)
            names = [str(m.get("name") or m.get("model") or "") for m in (data.get("models") or []) if isinstance(m, dict)]
            has = (not model) or any(n == model or n.split(":")[0] == model.split(":")[0] for n in names)
            msg = "Ollama 연결 OK · 설치된 모델 %d개" % len(names)
            if names and not has:
                msg += " · 모델 '%s'이(가) 목록에 없습니다 (ollama pull %s)" % (model, model)
            return {"ok": True, "provider": provider, "models": names[:40], "modelFound": has,
                    "latency_ms": int((time.time() - t0) * 1000), "message": msg}
        if provider == "openai":
            if not key:
                return {"ok": False, "provider": provider, "message": "API 키를 입력하세요."}
            base = _ai_openai_base(endpoint)
            data = _ai_http_json(base + "/models", headers={"Authorization": "Bearer " + key}, timeout=6.0)
            n = len(data.get("data") or []) if isinstance(data, dict) else 0
            return {"ok": True, "provider": provider, "latency_ms": int((time.time() - t0) * 1000),
                    "message": "OpenAI 호환 API 연결 OK · 모델 %d개 응답" % n}
        if provider == "gemini":
            if not key:
                return {"ok": False, "provider": provider, "message": "API 키를 입력하세요."}
            data = _ai_http_json(endpoint + "/models?key=" + urllib.parse.quote(key), timeout=6.0)
            n = len(data.get("models") or []) if isinstance(data, dict) else 0
            return {"ok": True, "provider": provider, "latency_ms": int((time.time() - t0) * 1000),
                    "message": "Gemini API 연결 OK · 모델 %d개 응답" % n}
        return {"ok": False, "provider": provider, "message": "지원하지 않는 제공자입니다."}
    except urllib.error.HTTPError as exc:
        body = ""
        try:
            body = exc.read(400).decode("utf-8", errors="replace")
        except Exception:
            pass
        hint = ""
        if exc.code in (401, 403):
            hint = " (API 키·권한을 확인하세요)"
        elif exc.code == 404:
            hint = " (엔드포인트·모델 이름을 확인하세요)"
        return {"ok": False, "provider": provider, "latency_ms": int((time.time() - t0) * 1000),
                "message": "연결 실패: HTTP %d%s %s" % (exc.code, hint, _ai_scrub(body[:160], key))}
    except (urllib.error.URLError, _socket.timeout, TimeoutError, OSError) as exc:
        return {"ok": False, "provider": provider, "latency_ms": int((time.time() - t0) * 1000),
                "message": "연결 실패: " + _ai_scrub(getattr(exc, "reason", exc), key)}
    except Exception as exc:
        return {"ok": False, "provider": provider, "latency_ms": int((time.time() - t0) * 1000),
                "message": "연결 확인 오류: " + _ai_scrub(exc, key)}


def ai_chat(cfg, messages, timeout=60.0):
    """제공자별 채팅 호출. 반환: 문자열 응답. 실패 시 ValueError(키 가린 메시지)."""
    cfg = cfg or ai_get_config()
    provider = cfg.get("provider") or "rules"
    key = str(cfg.get("api_key") or "")
    endpoint = str(cfg.get("endpoint") or AI_PROVIDERS.get(provider, {}).get("endpoint") or "").rstrip("/")
    model = str(cfg.get("model") or AI_PROVIDERS.get(provider, {}).get("model") or "")
    msgs = []
    for m in (messages if isinstance(messages, list) else [])[-20:]:
        if not isinstance(m, dict):
            continue
        role = m.get("role") if m.get("role") in ("system", "user", "assistant") else "user"
        content = str(m.get("content") if m.get("content") is not None else "")[:12000]
        if content.strip():
            msgs.append({"role": role, "content": content})
    if not msgs:
        raise ValueError("AI에 보낼 내용이 비어 있습니다")
    if provider == "rules":
        raise ValueError("규칙 기반 모드입니다 — AI 제공자를 설정하세요")
    try:
        if provider == "ollama":
            if not endpoint or not model:
                raise ValueError("Ollama 엔드포인트·모델 이름을 입력하세요")
            data = _ai_http_json(endpoint + "/api/chat",
                                 {"model": model, "messages": msgs, "stream": False,
                                  "options": {"temperature": 0.2}}, timeout=timeout)
            text = ((data.get("message") or {}).get("content") if isinstance(data, dict) else "") or (data.get("response") if isinstance(data, dict) else "")
        elif provider == "openai":
            if not endpoint or not model:
                raise ValueError("OpenAI 호환 엔드포인트·모델 이름을 입력하세요")
            headers = {"Authorization": "Bearer " + key} if key else {}
            data = _ai_http_json(_ai_openai_base(endpoint) + "/chat/completions",
                                 {"model": model, "messages": msgs, "temperature": 0.2, "stream": False},
                                 headers=headers, timeout=timeout)
            ch = (data.get("choices") or [{}])[0] if isinstance(data, dict) else {}
            text = ((ch.get("message") or {}).get("content") if isinstance(ch, dict) else "") or ch.get("text") or ""
        elif provider == "gemini":
            if not endpoint or not model:
                raise ValueError("Gemini 엔드포인트·모델 이름을 입력하세요")
            sys_txt = "\n".join(m["content"] for m in msgs if m["role"] == "system")
            contents = []
            for m in msgs:
                if m["role"] == "system":
                    continue
                contents.append({"role": "model" if m["role"] == "assistant" else "user",
                                 "parts": [{"text": m["content"]}]})
            body = {"contents": contents, "generationConfig": {"temperature": 0.2}}
            if sys_txt:
                body["systemInstruction"] = {"parts": [{"text": sys_txt}]}
            url = endpoint + "/models/" + urllib.parse.quote(model, safe="") + ":generateContent"
            if key:
                url += "?key=" + urllib.parse.quote(key)
            data = _ai_http_json(url, body, timeout=timeout)
            cands = data.get("candidates") or [] if isinstance(data, dict) else []
            parts = (((cands[0] if cands else {}).get("content") or {}).get("parts") or [])
            text = "".join(str(p.get("text") or "") for p in parts if isinstance(p, dict))
        else:
            raise ValueError("지원하지 않는 AI 제공자입니다")
    except urllib.error.HTTPError as exc:
        body = ""
        try:
            body = exc.read(400).decode("utf-8", errors="replace")
        except Exception:
            pass
        raise ValueError("AI 호출 실패: HTTP %d %s" % (exc.code, _ai_scrub(body[:200], key)))
    except (urllib.error.URLError, OSError) as exc:
        raise ValueError("AI 서버에 연결하지 못했습니다: " + _ai_scrub(getattr(exc, "reason", exc), key))
    text = str(text or "").strip()
    if not text:
        raise ValueError("AI가 빈 응답을 보냈습니다")
    return text


# ---------- v1.6.6: 스크린샷 → 자막 스타일 자동 복제 (비전 AI + 오프라인 색상 분석 폴백) ----------
VISION_FONTS = [
    "Pretendard", "Noto Sans KR", "Nanum Gothic", "IBM Plex Sans KR", "Gowun Dodum",
    "Nanum Gothic Coding", "SUIT", "Spoqa Han Sans Neo", "LINE Seed KR", "Nanum Square Neo",
    "Noto Serif KR", "Nanum Myeongjo", "Gowun Batang", "Hahmlet", "Song Myung", "Diphylleia",
    "MaruBuri", "Black And White Picture", "Grandiflora One", "Black Han Sans", "Do Hyeon",
    "Bagel Fat One", "Gasoek One", "Orbit", "Gugi", "Stylish", "Dokdo", "Single Day", "Moirai One",
    "Jua", "Nanum Pen Script", "Nanum Brush Script", "Cute Font", "Poor Story", "Yeon Sung",
    "Gaegu", "Dongle", "Hi Melody", "Gamja Flower", "East Sea Dokdo", "Kirang Haerang", "Sunflower",
]


def _vision_hex(v, default="#ffffff"):
    s = str(v or "").strip()
    if re.fullmatch(r"#[0-9a-fA-F]{6}", s):
        return s.upper()
    if re.fullmatch(r"#[0-9a-fA-F]{3}", s):
        return ("#" + "".join(ch * 2 for ch in s[1:])).upper()
    return default


def _vision_font(v, kind="news"):
    raw = str(v or "").strip()
    low = raw.lower()
    for f in VISION_FONTS:
        if f.lower() == low:
            return f
    if raw:
        mapped = map_font_name(raw)
        if mapped in VISION_FONTS:
            return mapped
    return "Pretendard" if kind == "news" else "Black Han Sans"


def _parse_vision_image(image):
    s = str(image or "").strip()
    m = re.match(r"^data:(image/[a-zA-Z0-9.+-]+);base64,(.+)$", s, re.S)
    if m:
        mime, b64 = m.group(1).lower(), re.sub(r"\s+", "", m.group(2))
    else:
        b64, mime = re.sub(r"\s+", "", s), "image/png"
    if not b64:
        raise ValueError("이미지 데이터가 비어 있습니다")
    try:
        raw = base64.b64decode(b64, validate=False)
    except Exception as exc:
        raise ValueError("이미지를 해석하지 못했습니다: %s" % exc)
    if len(raw) < 32:
        raise ValueError("이미지 데이터가 너무 작습니다")
    if len(raw) > 12 * 1024 * 1024:
        raise ValueError("스크린샷 이미지가 너무 큽니다 (최대 12MB)")
    if raw[:8] == b"\x89PNG\r\n\x1a\n":
        mime = "image/png"
    elif raw[:2] == b"\xff\xd8":
        mime = "image/jpeg"
    elif raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        mime = "image/webp"
    return mime, b64, raw


def ai_vision_chat(cfg, prompt, image, timeout=90.0):
    """스크린샷 이미지를 멀티모달 AI(Gemini / OpenAI 호환 / Ollama 비전 모델)에 보내 응답 텍스트를 받는다."""
    cfg = cfg or ai_get_config()
    provider = cfg.get("provider") or "rules"
    key = str(cfg.get("api_key") or "")
    endpoint = str(cfg.get("endpoint") or AI_PROVIDERS.get(provider, {}).get("endpoint") or "").rstrip("/")
    model = str(cfg.get("model") or AI_PROVIDERS.get(provider, {}).get("model") or "")
    if provider == "rules":
        raise ValueError("규칙 기반 모드입니다 — AI 비전을 쓰려면 설정에서 제공자를 연결하세요")
    mime, b64, _raw = _parse_vision_image(image)
    data_url = "data:%s;base64,%s" % (mime, b64)
    try:
        if provider == "ollama":
            if not endpoint or not model:
                raise ValueError("Ollama 엔드포인트·모델 이름을 입력하세요")
            data = _ai_http_json(endpoint + "/api/chat",
                                 {"model": model, "messages": [{"role": "user", "content": prompt, "images": [b64]}],
                                  "stream": False, "options": {"temperature": 0.2}}, timeout=timeout,
                                 max_bytes=4 * 1024 * 1024)
            text = ((data.get("message") or {}).get("content") if isinstance(data, dict) else "") or (data.get("response") if isinstance(data, dict) else "")
        elif provider == "openai":
            if not endpoint or not model:
                raise ValueError("OpenAI 호환 엔드포인트·모델 이름을 입력하세요")
            headers = {"Authorization": "Bearer " + key} if key else {}
            data = _ai_http_json(_ai_openai_base(endpoint) + "/chat/completions",
                                 {"model": model, "messages": [{"role": "user", "content": [
                                     {"type": "text", "text": prompt},
                                     {"type": "image_url", "image_url": {"url": data_url}}]}],
                                  "temperature": 0.2, "stream": False}, headers=headers, timeout=timeout,
                                 max_bytes=4 * 1024 * 1024)
            ch = (data.get("choices") or [{}])[0] if isinstance(data, dict) else {}
            text = ((ch.get("message") or {}).get("content") if isinstance(ch, dict) else "") or ch.get("text") or ""
        elif provider == "gemini":
            if not endpoint or not model:
                raise ValueError("Gemini 엔드포인트·모델 이름을 입력하세요")
            body = {"contents": [{"role": "user", "parts": [
                        {"inline_data": {"mime_type": mime, "data": b64}},
                        {"text": prompt}]}],
                    "generationConfig": {"temperature": 0.2}}
            url = endpoint + "/models/" + urllib.parse.quote(model, safe="") + ":generateContent"
            if key:
                url += "?key=" + urllib.parse.quote(key)
            data = _ai_http_json(url, body, timeout=timeout, max_bytes=4 * 1024 * 1024)
            cands = data.get("candidates") or [] if isinstance(data, dict) else []
            parts = (((cands[0] if cands else {}).get("content") or {}).get("parts") or [])
            text = "".join(str(p.get("text") or "") for p in parts if isinstance(p, dict))
        else:
            raise ValueError("지원하지 않는 AI 제공자입니다")
    except urllib.error.HTTPError as exc:
        body = ""
        try:
            body = exc.read(400).decode("utf-8", errors="replace")
        except Exception:
            pass
        raise ValueError("AI 비전 호출 실패: HTTP %d %s" % (exc.code, _ai_scrub(body[:200], key)))
    except (urllib.error.URLError, OSError) as exc:
        raise ValueError("AI 서버에 연결하지 못했습니다: " + _ai_scrub(getattr(exc, "reason", exc), key))
    text = str(text or "").strip()
    if not text:
        raise ValueError("AI 비전 응답이 비어 있습니다")
    return text


def _vision_prompt(kind):
    return ("너는 방송 자막 그래픽 디자이너다. 첨부한 방송 화면 스크린샷의 하단 자막(로우어서드·싱크·제목 바) 스타일을 분석해 "
            "LiveCG Studio 디자인 요소로 복제하라. 반드시 JSON 하나만 출력한다: "
            '{"suggestedFont":"Pretendard","elements":[{"kind":"rect|text|sticker","x":0,"y":0,"w":100,"h":100,'
            '"text":"","font":"Pretendard","size":64,"bold":true,"italic":false,"color":"#ffffff","bg":"#0d2658",'
            '"bgAlpha":0.95,"radius":16,"borderColor":"#ffffff","borderW":0,"shadow":false,"align":"left","opacity":1,"spacing":0,"rotate":0}]}. '
            "좌표는 1920×1080 기준 픽셀. 배경 바·박스(rect)와 그 위 텍스트(text)를 모두 포함하고, 스크린샷 글자가 읽히면 적되 모르면 '" +
            ("제목을 입력하세요" if kind == "news" else "자막 문구를 입력하세요") + "' 같은 편집용 기본 문구를 써라. "
            "폰트는 다음 42종 내장 한글 폰트 중 가장 어울리는 것 하나만 고르라: " + ", ".join(VISION_FONTS))


def _vision_norm_elements(arr, kind):
    out = []
    default_font = "Pretendard" if kind == "news" else "Black Han Sans"
    for it in (arr if isinstance(arr, list) else [])[:14]:
        if not isinstance(it, dict):
            continue
        k = str(it.get("kind") or it.get("type") or "").strip().lower()
        if k in ("bar", "box", "rectangle", "shape", "background"):
            k = "rect"
        if k not in ("text", "rect", "sticker"):
            continue
        def num(key, dflt):
            try:
                return float(it.get(key, dflt))
            except Exception:
                return float(dflt)
        x, y, w, h = num("x", 0), num("y", 760), num("w", 800), num("h", 120)
        if abs(x) <= 1.5 and abs(y) <= 1.5 and abs(w) <= 1.5 and abs(h) <= 1.5 and w > 0 and h > 0:
            x, w, y, h = x * 1920.0, w * 1920.0, y * 1080.0, h * 1080.0
        w = max(12.0, min(1920.0, w))
        h = max(10.0, min(1080.0, h))
        x = max(-200.0, min(1920.0, x))
        y = max(-200.0, min(1080.0, y))
        e = {"kind": k, "x": int(round(x)), "y": int(round(y)), "w": int(round(w)), "h": int(round(h)),
             "text": str(it.get("text") or "")[:80], "font": _vision_font(it.get("font") or it.get("fontFamily"), kind),
             "size": int(round(max(14.0, min(260.0, num("size", 64))))), "bold": bool(it.get("bold", True)),
             "italic": bool(it.get("italic", False)), "color": _vision_hex(it.get("color"), "#ffffff"),
             "bg": _vision_hex(it.get("bg") or it.get("background"), "#0d2658"),
             "bgAlpha": max(0.0, min(1.0, num("bgAlpha", 0.0 if k != "rect" else 0.95))),
             "radius": int(round(max(0, min(200, num("radius", 14))))),
             "borderColor": _vision_hex(it.get("borderColor"), "#ffffff"),
             "borderW": int(round(max(0, min(40, num("borderW", 0))))),
             "shadow": bool(it.get("shadow", False)),
             "align": (str(it.get("align") or "left").lower() if str(it.get("align") or "").lower() in ("left", "center", "right") else "left"),
             "opacity": max(0.0, min(1.0, num("opacity", 1.0))),
             "spacing": int(round(max(-4, min(24, num("spacing", 0))))),
             "rotate": max(-45.0, min(45.0, num("rotate", 0.0))),
             "outlineColor": "#ffffff", "outlineW": 0, "doubleShadow": False, "highlight": "", "sticker": "", "spans": [], "imgSrc": ""}
        if k == "text" and not e["text"].strip():
            e["text"] = "제목을 입력하세요" if kind == "news" else "자막 문구를 입력하세요"
        if k == "text":
            e["bgAlpha"] = max(0.0, min(1.0, num("bgAlpha", 0.0)))
            if it.get("bg") is None:
                e["bg"] = "#000000"
        out.append(e)
    return out


def _vision_parse_ai_json(raw, kind):
    s = str(raw or "").strip()
    s = s.replace("```json", "").replace("```", "").strip()
    try:
        data = json.loads(s)
    except Exception:
        m = re.search(r"\{[\s\S]*\}", s)
        if not m:
            raise ValueError("AI 응답에서 JSON을 찾지 못했습니다")
        data = json.loads(m.group(0))
    if isinstance(data, list):
        data = {"elements": data}
    if not isinstance(data, dict):
        raise ValueError("AI 응답 형식이 올바르지 않습니다")
    els = data.get("elements") or data.get("designElements") or []
    norm = _vision_norm_elements(els, kind)
    if not norm:
        raise ValueError("AI 응답에 사용할 수 있는 디자인 요소가 없습니다")
    return {"elements": norm, "suggestedFont": _vision_font(data.get("suggestedFont") or data.get("font"), kind)}


def _rgb_hex(r, g, b):
    return "#%02X%02X%02X" % (max(0, min(255, int(r))), max(0, min(255, int(g))), max(0, min(255, int(b))))


def _vision_luminance(hexc):
    try:
        r, g, b = int(hexc[1:3], 16), int(hexc[3:5], 16), int(hexc[5:7], 16)
        return 0.299 * r + 0.587 * g + 0.114 * b
    except Exception:
        return 0.0


def _vision_fallback_analyze(raw, kind):
    """Pillow 로 스크린샷 하단 영역의 지배 색·강조색·자막 바 영역을 찾아 편집 가능한 요소 프리셋을 만든다."""
    kind = "fun" if kind == "fun" else "news"
    W, H = 1920, 1080
    notes = []
    color_bg, color_accent, color_text = ("#0d2658" if kind == "news" else "#101c30"), ("#d92d20" if kind == "news" else "#ffe600"), "#ffffff"
    band = None
    suggested = "Pretendard" if kind == "news" else "Black Han Sans"
    try:
        from PIL import Image
        from collections import Counter
        im = Image.open(io.BytesIO(raw)).convert("RGB")
        iw, ih = im.size
        sw = min(240, max(32, iw))
        sh = max(16, int(round(ih * sw / max(1, iw))))
        small = im.resize((sw, sh))
        _flat = getattr(small, "get_flattened_data", None)
        px = list(_flat()) if callable(_flat) else list(small.getdata())

        def q(c):
            return ((c[0] >> 4) << 8) | ((c[1] >> 4) << 4) | (c[2] >> 4)

        def unq(k):
            return (((k >> 8) & 15) * 17, ((k >> 4) & 15) * 17, (k & 15) * 17)

        overall = Counter(q(c) for c in px)
        global_dom = overall.most_common(1)[0][0] if overall else 0
        y_start = int(sh * 0.48)
        cur = None
        best = None
        for y in range(y_start, sh):
            row = px[y * sw:(y + 1) * sw]
            cnt = Counter(q(c) for c in row)
            dom, dom_n = cnt.most_common(1)[0]
            cov = dom_n / float(sw)
            ok = cov >= 0.28 and dom != global_dom
            if ok:
                if cur and cur["dom"] == dom:
                    cur["y1"] = y
                    cur["rows"].append((y, dom_n))
                else:
                    if cur and (not best or (cur["y1"] - cur["y0"]) > (best["y1"] - best["y0"])):
                        best = cur
                    cur = {"dom": dom, "y0": y, "y1": y, "rows": [(y, dom_n)]}
            else:
                if cur:
                    if not best or (cur["y1"] - cur["y0"]) > (best["y1"] - best["y0"]):
                        best = cur
                    cur = None
        if cur and (not best or (cur["y1"] - cur["y0"]) > (best["y1"] - best["y0"])):
            best = cur
        if best and (best["y1"] - best["y0"] + 1) >= max(4, int(sh * 0.035)):
            dom = best["dom"]
            # 수평 범위: 밴드 안에서 dom 색이 차지하는 x 최소/최대
            xs, cols = [], []
            for y in range(best["y0"], best["y1"] + 1):
                for x in range(sw):
                    c = px[y * sw + x]
                    if q(c) == dom:
                        xs.append(x); cols.append(c)
            if xs:
                r = sum(c[0] for c in cols) / len(cols)
                g = sum(c[1] for c in cols) / len(cols)
                b = sum(c[2] for c in cols) / len(cols)
                color_bg = _rgb_hex(r, g, b)
                x0, x1 = min(xs), max(xs)
                y0, y1 = best["y0"], best["y1"]
                bx = int(round(x0 / float(sw) * W))
                by = int(round(y0 / float(sh) * H))
                bw = int(round((x1 - x0 + 1) / float(sw) * W))
                bh = int(round((y1 - y0 + 1) / float(sh) * H))
                if bw >= 120 and bh >= 18:
                    band = (bx, by, bw, bh)
                    notes.append("하단 자막 바 영역을 찾았습니다")
        # 강조색: 하단 영역에서 배경색과 충분히 다른 가장 진한(채도 높은) 색
        try:
            br, bg_, bb = int(color_bg[1:3], 16), int(color_bg[3:5], 16), int(color_bg[5:7], 16)
        except Exception:
            br = bg_ = bb = 0
        sat_best = None
        sat_score = -1.0
        bot = Counter(q(c) for c in px[y_start * sw:])
        for k, n in bot.most_common(24):
            r, g, b = unq(k)
            dist = abs(r - br) + abs(g - bg_) + abs(b - bb)
            sat = max(r, g, b) - min(r, g, b)
            if dist >= 90 and sat >= 40:
                score = sat * (1.0 + min(3.0, dist / 255.0)) * (1.0 + min(2.0, n / (sw * max(1, sh - y_start) * 0.05 + 1)))
                if score > sat_score:
                    sat_score = score; sat_best = (r, g, b)
        if sat_best:
            color_accent = _rgb_hex(*sat_best)
        # 글자색은 배경 밝기에 따른 대비
        lum = _vision_luminance(color_bg)
        color_text = "#101C30" if lum > 165 else "#FFFFFF"
        # 강조색이 아주 강렬하고 배경이 밝으면 임팩트 폰트 추천
        if kind == "news" and sat_score > 260 and lum > 140:
            suggested = "Black Han Sans"
    except Exception as exc:
        notes.append("이미지 분석을 건너뛰고 기본 배치로 만들었습니다 (%s)" % str(exc)[:60])

    elements = []
    if kind == "news":
        if band:
            bx, by, bw, bh = band
            # 자막 바가 화면 하단 경계에 붙어 있으면 안전 여백 확보
            by = min(by, H - bh - 24)
        else:
            bx, by, bw, bh = 238, 760, 1557, 190
        radius = max(6, min(28, int(bh * 0.08)))
        # 왼쪽 강조 바 + 메인 바
        elements.append({"kind": "rect", "x": max(24, bx - 62), "y": max(0, by - 8), "w": 168, "h": bh + 16,
                         "text": "", "font": suggested, "size": 44, "bold": True, "italic": False,
                         "color": "#ffffff", "bg": color_accent, "bgAlpha": 0.96, "radius": radius,
                         "borderColor": "#ffffff", "borderW": 0, "shadow": True, "align": "center", "opacity": 1,
                         "spacing": 0, "rotate": 0, "outlineColor": "#ffffff", "outlineW": 0, "doubleShadow": False,
                         "highlight": "", "sticker": "", "spans": [], "imgSrc": ""})
        elements.append({"kind": "rect", "x": bx, "y": by, "w": bw, "h": bh,
                         "text": "", "font": suggested, "size": 64, "bold": False, "italic": False,
                         "color": color_text, "bg": color_bg, "bgAlpha": 0.95, "radius": radius,
                         "borderColor": "#ffffff", "borderW": 0, "shadow": False, "align": "left", "opacity": 1,
                         "spacing": 0, "rotate": 0, "outlineColor": "#ffffff", "outlineW": 0, "doubleShadow": False,
                         "highlight": "", "sticker": "", "spans": [], "imgSrc": ""})
        padx = max(42, int(bw * 0.045))
        tsize = max(40, min(96, int(bh * 0.44)))
        elements.append({"kind": "text", "x": bx + padx, "y": by + max(10, int(bh * 0.10)), "w": max(80, bw - padx - 40),
                         "h": max(30, int(bh * 0.52)), "text": "제목을 입력하세요", "font": suggested, "size": tsize,
                         "bold": True, "italic": False, "color": color_text, "bg": "#000000", "bgAlpha": 0.0,
                         "radius": 0, "borderColor": "#101c30", "borderW": 0, "shadow": False, "align": "left",
                         "opacity": 1, "spacing": 0, "rotate": 0, "outlineColor": "#ffffff", "outlineW": 0,
                         "doubleShadow": False, "highlight": "", "sticker": "", "spans": [], "imgSrc": ""})
        if bh >= 120:
            elements.append({"kind": "text", "x": bx + padx, "y": by + int(bh * 0.58), "w": max(80, bw - padx - 40),
                             "h": max(24, int(bh * 0.30)), "text": "부제 · 이름", "font": suggested,
                             "size": max(24, int(tsize * 0.52)), "bold": False, "italic": False,
                             "color": color_text, "bg": "#000000", "bgAlpha": 0.0, "radius": 0,
                             "borderColor": "#101c30", "borderW": 0, "shadow": False, "align": "left",
                             "opacity": 0.9, "spacing": 0, "rotate": 0, "outlineColor": "#ffffff", "outlineW": 0,
                             "doubleShadow": False, "highlight": "", "sticker": "", "spans": [], "imgSrc": ""})
    else:
        # 예능자막: 강조색 큰 글씨 + 외곽선/그림자, 아래 강조 바
        elements.append({"kind": "rect", "x": 260, "y": 895, "w": 1400, "h": 16, "text": "", "font": suggested,
                         "size": 40, "bold": True, "italic": False, "color": "#ffffff", "bg": color_accent,
                         "bgAlpha": 0.95, "radius": 8, "borderColor": "#ffffff", "borderW": 0, "shadow": True,
                         "align": "center", "opacity": 1, "spacing": 0, "rotate": 0, "outlineColor": "#ffffff",
                         "outlineW": 0, "doubleShadow": False, "highlight": "", "sticker": "", "spans": [], "imgSrc": ""})
        elements.append({"kind": "text", "x": 160, "y": 690, "w": 1600, "h": 210, "text": "자막 문구를 입력하세요",
                         "font": suggested, "size": 150, "bold": True, "italic": False, "color": color_accent,
                         "bg": "#000000", "bgAlpha": 0.0, "radius": 0, "borderColor": "#111111", "borderW": 14,
                         "shadow": True, "align": "center", "opacity": 1, "spacing": 0, "rotate": 0,
                         "outlineColor": "#ffffff", "outlineW": 0, "doubleShadow": False, "highlight": "",
                         "sticker": "", "spans": [], "imgSrc": ""})
    return {"ok": True, "source": "fallback", "aiUsed": False, "kind": kind, "elements": elements,
            "suggestedFont": suggested, "colors": {"background": color_bg, "accent": color_accent, "text": color_text},
            "band": list(band) if band else None,
            "note": "AI 미연결 또는 비전 미지원 — 이미지 색상·하단 영역 분석으로 편집 가능한 기본 프리셋을 만들었습니다" + ((" · " + " · ".join(notes)) if notes else "")}


def vision_template_from_image(image, kind="news"):
    kind = "fun" if kind == "fun" else "news"
    mime, b64, raw = _parse_vision_image(image)   # 잘못된 이미지는 즉시 오류
    cfg = ai_get_config()
    if (cfg.get("provider") or "rules") != "rules":
        try:
            raw_text = ai_vision_chat(cfg, _vision_prompt(kind), image)
            parsed = _vision_parse_ai_json(raw_text, kind)
            return {"ok": True, "source": "ai", "aiUsed": True, "kind": kind,
                    "elements": parsed["elements"], "suggestedFont": parsed["suggestedFont"],
                    "colors": {"background": "", "accent": "", "text": ""}, "band": None,
                    "provider": cfg.get("provider"), "model": cfg.get("model"),
                    "note": "AI 비전이 스크린샷의 자막 스타일을 " + str(len(parsed["elements"])) + "개 요소로 복제했습니다"}
        except Exception as exc:
            fb = _vision_fallback_analyze(raw, kind)
            fb["note"] = "AI 비전 분석 실패(" + _ai_scrub(exc, cfg.get("api_key"))[:120] + ") — " + fb["note"]
            fb["aiError"] = _ai_scrub(exc, cfg.get("api_key"))[:200]
            return fb
    return _vision_fallback_analyze(raw, kind)


def _windows_desktop_from_registry():
    """Windows 레지스트리(User Shell Folders)에서 실제 바탕화면 경로를 찾는다 (OneDrive·한글 경로 포함)."""
    try:
        import winreg  # 윈도우 전용
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,
                            r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders") as key:
            raw, _kind = winreg.QueryValueEx(key, "Desktop")
            expanded = os.path.expandvars(str(raw))
            if expanded:
                return Path(expanded)
    except Exception:
        return None
    return None


def desktop_dir(env=None, home=None) -> Path:
    env = os.environ if env is None else env
    home = Path.home() if home is None else Path(home)
    candidates = []
    if env is os.environ:
        reg = _windows_desktop_from_registry()
        if reg is not None:
            candidates.append(reg)
    for key in ("USERPROFILE", "OneDrive", "OneDriveConsumer", "OneDriveCommercial"):
        base = env.get(key)
        if not base:
            continue
        b = Path(base)
        candidates += [b / "Desktop", b / "바탕 화면",
                       b / "OneDrive" / "Desktop", b / "OneDrive" / "바탕 화면",
                       b / "OneDrive" / "바탕 화면"]
    for cand in candidates:
        try:
            if cand.exists():
                return cand
        except OSError:
            pass
    base = env.get("USERPROFILE")
    if base:
        return Path(base) / "Desktop"
    return home / "Desktop"


def shortcut_target(executable=None, frozen=None):
    """바로가기가 가리킬 실행 파일. exe로 빌드됐으면 그 exe."""
    exe = executable or sys.executable
    is_frozen = bool(getattr(sys, "_MEIPASS", None)) if frozen is None else frozen
    return exe, is_frozen


def shortcut_icon(executable=None, frozen=None):
    """바로가기 아이콘(.ico) 위치를 고른다.

    exe로 빌드됐으면 static/icon.ico를 exe 옆에 '<exe이름>.ico'(PhotoShop.exe→PhotoShop.ico,
    LiveCGStudio.exe→LiveCGStudio.ico)로 복사해 exe에 아이콘이 박혀 있지 않아도 항상 예쁜 아이콘이 뜨게 한다.
    설치 폴더가 쓰기 불가(Program Files 등)면 복사하지 않고 리소스 폴더의 icon.ico를 그대로 가리킨다.
    소스로 실행 중이면 static/icon.ico 파일을 가리킨다.
    """
    exe, is_frozen = shortcut_target(executable, frozen)
    src = STATIC_DIR / "icon.ico"
    if not is_frozen:
        for cand in (src, STATIC_DIR / "icon.png"):
            if cand.exists():
                return str(cand), 0
        return str(exe), 0
    if src.exists():
        # exe 옆에 <exe이름>.ico 로 복사해 두면 exe 아이콘 내장 여부와 상관없이 항상 표시된다
        # v1.6.7: 크기만 비교하지 않고 내용(bytes)이 바뀌면 덮어써 새 아이콘이 바로 적용되게 한다
        target_dir = Path(exe).parent
        ico_name = (Path(str(exe)).stem or "LiveCGStudio") + ".ico"
        try:
            if target_dir.is_dir() and str(target_dir) not in ("", "."):
                dst = target_dir / ico_name
                src_bytes = src.read_bytes()
                try:
                    same = dst.exists() and dst.read_bytes() == src_bytes
                except OSError:
                    same = False
                if not same:
                    dst.write_bytes(src_bytes)
                return str(dst), 0
        except OSError:
            pass
        return str(src), 0
    return str(exe), 0


# ---------- v1.6.7: Windows exe 실행 시 바탕화면 바로가기 자동 생성 ----------
AUTO_SHORTCUT_ENV = "PHOTOSHOP_NO_AUTO_SHORTCUT"


def installer_installed_marker(executable=None):
    """설치형(Setup.exe)으로 설치된 폴더인지 — exe 옆 .installed-by-setup 파일로 판정한다."""
    exe = executable
    if not exe and getattr(sys, "frozen", False):
        exe = getattr(sys, "executable", "")
    if not exe:
        return None
    try:
        return Path(exe).resolve().parent / INSTALLED_MARKER
    except OSError:
        return None


def is_installed_by_setup(executable=None) -> bool:
    marker = installer_installed_marker(executable)
    try:
        return bool(marker and marker.is_file())
    except OSError:
        return False


def auto_shortcut_enabled(frozen=None, osname=None, env=None, executable=None):
    """바탕화면 바로가기 자동 생성을 해도 되는 실행 환경인지 판정한다.

    - Windows에서 PyInstaller exe(frozen)로 실행될 때만 자동 생성한다.
    - 비-frozen(소스 실행: 테스트·개발)에서는 만들지 않는다.
    - 환경변수 PHOTOSHOP_NO_AUTO_SHORTCUT=1 이면 끈다.
    - 설치형(Setup.exe)으로 설치된 폴더(.installed-by-setup 표식)에서는 만들지 않는다 —
      바탕화면 바로가기는 설치 관리자가 선택 작업(desktopicon)으로 만들고, 앱의 [바로가기] 버튼은 그대로 동작한다.
    """
    env = os.environ if env is None else env
    if str(env.get(AUTO_SHORTCUT_ENV, "")).strip() in ("1", "true", "yes", "on"):
        return False
    if frozen is None:
        frozen = bool(getattr(sys, "frozen", False))
    if osname is None:
        osname = os.name
    if not (bool(frozen) and osname == "nt"):
        return False
    if is_installed_by_setup(executable):
        return False
    return True


def _lnk_mentions_path(lnk_bytes, exe_path):
    """ .lnk 안에 대상 exe 경로가 들어 있는지 대략 검사한다(UTF-16LE/ANSI)."""
    if not exe_path:
        return True
    text = str(exe_path)
    variants = [text]
    for v in variants:
        if not v:
            continue
        try:
            if v.encode("utf-16-le", "ignore") in lnk_bytes:
                return True
        except Exception:
            pass
        for enc in ("cp949", "mbcs", "latin-1", "utf-8"):
            try:
                if v.encode(enc, "ignore") in lnk_bytes:
                    return True
            except Exception:
                continue
    return False


def shortcut_needs_create(desktop=None, executable=None, frozen=None):
    """바탕화면에 LiveCG Studio.lnk 가 없거나 대상 exe 경로가 바뀌었으면 True."""
    desk = Path(desktop) if desktop else desktop_dir()
    exe, is_frozen = shortcut_target(executable, frozen)
    lnk = desk / "LiveCG Studio.lnk"
    try:
        if not lnk.exists():
            return True
        data = lnk.read_bytes()
    except OSError:
        return True
    # 대상 경로 문자열이 보이지 않으면 바뀐 것으로 보고 다시 만든다
    return not _lnk_mentions_path(data, exe)


# ---------- v1.6.8: 앱 설정 파일 (바로가기 최초 생성 기록 · 자동 유지 토글 · 내보내기 폴더) ----------
# v1.8.6: 읽기·쓰기를 한 잠금으로 직렬화하고, 임시 파일에 쓴 뒤 os.replace 로 원자적으로 바꾼다.
# 쓰기 실패는 호출자에게 전파하고, 깨진 설정 파일은 settings.json.bak 으로 보존한다.
APP_SETTINGS_FILE = "settings.json"
_APP_SETTINGS_LOCK = threading.RLock()


def app_settings_path() -> Path:
    return data_root_dir() / APP_SETTINGS_FILE


def _preserve_broken_settings_file(p: Path, raw_text: str):
    """깨진 settings.json 을 settings.json.bak 으로 옮겨 원본 내용을 보존한다(실패해도 조용히 넘어감)."""
    bak = p.with_name(p.name + ".bak")
    try:
        os.replace(str(p), str(bak))
        return bak
    except OSError:
        pass
    try:
        bak.write_text(raw_text, encoding="utf-8")
        try:
            p.unlink()
        except OSError:
            pass
        return bak
    except OSError:
        return None


def load_app_settings() -> dict:
    with _APP_SETTINGS_LOCK:
        p = app_settings_path()
        try:
            if p.exists():
                raw_text = p.read_text(encoding="utf-8")
                try:
                    raw = json.loads(raw_text)
                except Exception:
                    _preserve_broken_settings_file(p, raw_text)
                    return {}
                if isinstance(raw, dict):
                    return raw
                # JSON 이지만 설정 형식(dict)이 아니면 깨진 파일로 보존한다
                _preserve_broken_settings_file(p, raw_text)
        except OSError:
            pass
        return {}


def save_app_settings(patch: dict) -> dict:
    with _APP_SETTINGS_LOCK:
        cur = load_app_settings()
        if isinstance(patch, dict):
            cur.update(patch)
        p = app_settings_path()
        p.parent.mkdir(parents=True, exist_ok=True)
        text = json.dumps(cur, ensure_ascii=False, indent=2)
        fd, tmp_name = tempfile.mkstemp(prefix=p.name + ".", suffix=".tmp", dir=str(p.parent))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(text)
                fh.flush()
                try:
                    os.fsync(fh.fileno())
                except OSError:
                    pass
            os.replace(tmp_name, str(p))
        except Exception:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
            raise
        return cur


# ---------- v1.8.6: 장면 목록 서버 자동 백업 (localStorage 저장 실패·손실 대비) ----------
STORE_BACKUP_FILE = "store-backup.json"
STORE_BACKUP_MAX_BYTES = 48 * 1024 * 1024
_STORE_BACKUP_LOCK = threading.RLock()


def store_backup_path() -> Path:
    return data_root_dir() / "backups" / STORE_BACKUP_FILE


def save_store_backup(payload: dict) -> dict:
    """브라우저 localStorage 의 장면 목록 백업을 서버 파일에 원자적으로 기록한다."""
    with _STORE_BACKUP_LOCK:
        p = store_backup_path()
        p.parent.mkdir(parents=True, exist_ok=True)
        text = json.dumps(payload, ensure_ascii=False)
        fd, tmp_name = tempfile.mkstemp(prefix=p.name + ".", suffix=".tmp", dir=str(p.parent))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(text)
                fh.flush()
                try:
                    os.fsync(fh.fileno())
                except OSError:
                    pass
            os.replace(tmp_name, str(p))
        except Exception:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
            raise
        return {"ok": True, "path": str(p), "bytes": len(text.encode("utf-8")),
                "saved_at": int(time.time() * 1000)}


def load_store_backup() -> dict:
    with _STORE_BACKUP_LOCK:
        p = store_backup_path()
        try:
            if p.exists():
                raw = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    return raw
        except Exception:
            pass
        return {}


def ensure_desktop_shortcut(desktop=None, executable=None, frozen=None, runner=None,
                            osname=None, env=None, settings=None):
    """조건이 맞을 때만(부족하거나 대상이 바뀐 경우) 바탕화면 바로가기를 만든다.

    v1.6.8: 최초 1회 생성 여부를 설정 파일(shortcut_initialized)에 기록해
    사용자가 바탕화면에서 지웠을 때 매번 다시 만들지 않는다.
    설정의 '실행 시 바로가기 자동 유지'(auto_shortcut_keep)가 켜져 있을 때만 다시 만든다.
    반환: (ok, message, path).
    """
    if not auto_shortcut_enabled(frozen=frozen, osname=osname, env=env, executable=executable):
        return True, "자동 바로가기 건너뜀", ""
    cfg = load_app_settings() if settings is None else settings
    first = not bool(cfg.get("shortcut_initialized"))
    keep = bool(cfg.get("auto_shortcut_keep"))
    if not shortcut_needs_create(desktop=desktop, executable=executable, frozen=frozen):
        if first:
            save_app_settings({"shortcut_initialized": True})
        return True, "바탕화면 바로가기 최신 상태", ""
    if not first and not keep:
        return True, "자동 바로가기 유지 꺼짐 — 건너뜀", ""
    res = create_desktop_shortcut(desktop=desktop, executable=executable,
                                  frozen=frozen, runner=runner)
    if res and res[0] and first:
        save_app_settings({"shortcut_initialized": True})
    return res


def start_auto_shortcut_thread(spawn=None, **kwargs):
    """시작 시 백그라운드 스레드에서 자동으로 바탕화면 바로가기를 확인·생성한다."""
    if not auto_shortcut_enabled(frozen=kwargs.get("frozen"), osname=kwargs.get("osname"),
                                 env=kwargs.get("env"), executable=kwargs.get("executable")):
        return None
    result = {}

    def _run():
        try:
            result["value"] = ensure_desktop_shortcut(**kwargs)
        except Exception as exc:  # pragma: no cover - 방어
            result["error"] = str(exc)

    if spawn is not None:
        spawn(_run)
        return result
    th = threading.Thread(target=_run, name="auto-shortcut", daemon=True)
    th.start()
    return th


def _powershell_no_window_flags():
    if os.name == "nt":
        return getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    return 0


def create_desktop_shortcut(desktop=None, executable=None, frozen=None, runner=None):
    """바탕화면에 LiveCG Studio 바로가기(.lnk)를 만든다 (.ico 아이콘 지정 포함).

    윈도우에서는 PowerShell(WScript.Shell)로 진짜 .lnk를 만들고,
    한글 경로·설명이 깨지지 않도록 -EncodedCommand(UTF-16LE Base64)로 실행한다.
    실패하면 .url 바로가기로 대신하고 실패 사유(stderr)를 메시지에 담는다.
    반환: (ok, message, path)
    """
    desk = Path(desktop) if desktop else desktop_dir()
    try:
        desk.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        return False, f"바탕화면 폴더를 찾지 못했습니다: {exc}", ""
    exe, is_frozen = shortcut_target(executable, frozen)
    icon_path, icon_idx = shortcut_icon(exe, is_frozen)
    lnk = desk / "LiveCG Studio.lnk"
    err_detail = ""
    if os.name == "nt" or runner is not None:
        # 작은따옴표 이스케이프 (PowerShell)
        def q(v):
            return "'" + str(v).replace("'", "''") + "'"
        args = "" if is_frozen else q(str(Path(__file__).resolve()))
        script = (
            "$ErrorActionPreference='Stop';"
            "$s=(New-Object -ComObject WScript.Shell).CreateShortcut(" + q(lnk) + ");"
            "$s.TargetPath=" + q(exe) + ";"
            + ("$s.Arguments=" + args + ";" if args else "")
            + "$s.WorkingDirectory=" + q(Path(exe).parent) + ";"
            "$s.Description='LiveCG Studio - 방송용 이미지 편집기';"
            "$s.IconLocation=" + q(icon_path + "," + str(icon_idx)) + ";"
            "$s.Save()"
        )
        encoded = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
        cmd = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass",
               "-EncodedCommand", encoded]
        def _default_runner(c):
            return subprocess.run(c, capture_output=True, text=True, timeout=20,
                                  creationflags=_powershell_no_window_flags())
        try:
            result = (runner or _default_runner)(cmd)
            if getattr(result, "returncode", 1) == 0 and lnk.exists():
                return True, "바탕화면에 LiveCG Studio 바로가기를 만들었습니다: " + str(lnk), str(lnk)
            err_detail = (getattr(result, "stderr", "") or getattr(result, "stdout", "") or "").strip()[:300]
        except Exception as exc:
            err_detail = str(exc)[:300]
    # 대체: .url 바로가기 (윈도우가 아니거나 .lnk 생성 실패 시)
    url_file = desk / "LiveCG Studio.url"
    try:
        icon_line = ("IconFile=" + icon_path + "\r\n"
                     if icon_path.lower().endswith((".ico", ".png")) else "")
        url_file.write_text(
            "[InternetShortcut]\r\nURL=http://127.0.0.1:%d/\r\n" % PORT + icon_line,
            encoding="utf-8")
    except OSError as exc:
        return False, f"바로가기를 만들지 못했습니다: {exc}" + (f" (PowerShell: {err_detail})" if err_detail else ""), ""
    msg = "바탕화면에 LiveCG Studio 바로가기를 만들었습니다: " + str(url_file)
    if os.name == "nt":
        msg += " (.lnk 대신 .url로 만듦" + (f" · 사유: {err_detail}" if err_detail else "") + ")"
    else:
        msg += " (.url 대체 파일)"
    return True, msg, str(url_file)


# ---------- 저장 경로 ----------
def default_save_dir(home=None) -> Path:
    home = Path.home() if home is None else Path(home)
    for cand in (home / "Downloads" / "PhotoShop", home / "PhotoShop"):
        try:
            cand.mkdir(parents=True, exist_ok=True)
            return cand
        except OSError:
            continue
    return home


def export_dirs() -> list:
    """허용된 저장 폴더 목록: 기본 SAVE_DIR + 환경변수 + 설정에 등록한 내보내기 폴더."""
    out = []
    try:
        out.append(default_save_dir())
    except Exception:
        pass
    env = os.environ.get("PHOTOSHOP_EXPORT_DIRS") or ""
    for part in env.split(os.pathsep):
        if part.strip():
            out.append(Path(part).expanduser())
    try:
        cfg = load_app_settings()
        for part in (cfg.get("export_dirs") or []):
            if isinstance(part, str) and part.strip():
                out.append(Path(part).expanduser())
    except Exception:
        pass
    return out


def _is_system_path(target: Path) -> bool:
    s = str(target).replace("\\", "/").lower()
    if s in ("/", ""):
        return True
    bad = ("/windows", "/program files", "/program files (x86)", "/system", "/usr/bin", "/bin", "/etc")
    for b in bad:
        if s == b or s.startswith(b + "/"):
            return True
    return False


def is_allowed_save_dir(directory: str) -> bool:
    """빈 값(기본 폴더)이거나 허용된 폴더 하위일 때만 True."""
    raw = str(directory or "").strip()
    if not raw:
        return True
    try:
        target = Path(raw).expanduser().resolve()
    except Exception:
        return False
    if _is_system_path(target):
        return False
    for root in export_dirs():
        try:
            rr = Path(root).expanduser().resolve()
        except Exception:
            continue
        if target == rr or rr in target.parents:
            return True
    return False


def register_export_dir(directory: str) -> bool:
    raw = str(directory or "").strip()
    if not raw:
        return False
    try:
        target = Path(raw).expanduser().resolve()
    except Exception:
        return False
    if _is_system_path(target):
        return False
    cur = load_app_settings()
    dirs = [d for d in (cur.get("export_dirs") or []) if isinstance(d, str)]
    if str(target) not in dirs:
        dirs.append(str(target))
        save_app_settings({"export_dirs": dirs[-20:]})
    return True


def safe_save_name(name: str) -> str:
    name = Path(str(name or "image")).name.strip()
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name)
    return name or "image.png"


def save_file_to_dir(data: bytes, name: str, directory: str = ""):
    """지정한 폴더(비우면 기본 저장 폴더)에 저장하고 전체 경로를 돌려준다."""
    folder = Path(directory).expanduser() if str(directory or "").strip() else default_save_dir()
    try:
        folder.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        return False, f"저장 폴더를 만들지 못했습니다: {folder} ({exc})", ""
    target = folder / safe_save_name(name)
    # v1.8.6: 같은 이름이 있으면 덮어쓰지 않고 (1), (2)… 를 붙인다.
    # exists() 확인 뒤 write_bytes 사이에 다른 저장이 끼어드는 경합과 (999) 이후 원본 덮어쓰기를 막기 위해
    # 배타 생성("xb")으로 빈 이름을 잡는다 — 이미 있으면 FileExistsError 를 받아 다음 번호로 넘어간다.
    stem, suffix = target.stem, target.suffix
    cand = target
    i = 1
    try:
        while True:
            try:
                with open(cand, "xb") as fh:
                    fh.write(data)
                target = cand
                break
            except FileExistsError:
                if i > 100000:
                    return False, f"저장하지 못했습니다: 같은 이름의 파일이 너무 많습니다 ({target})", ""
                cand = folder / f"{stem} ({i}){suffix}"
                i += 1
    except OSError as exc:
        return False, f"저장하지 못했습니다: {cand} ({exc})", ""
    return True, f"저장했습니다: {target}", str(target)


def close_app_window_hook():
    """pywebview 등 네이티브 창이 떠 있으면 정상 종료 경로(window.destroy)를 부른다.

    이 앱은 기본적으로 엣지/크롬 앱 창(--app)을 쓰지만, WebView2/pywebview로 감싸
    실행되는 경우에도 종료가 막히지 않도록 한다.
    """
    mod = sys.modules.get("webview")
    if not mod:
        return False
    closed = False
    for win in list(getattr(mod, "windows", []) or []):
        try:
            win.destroy()
            closed = True
        except Exception:
            pass
    return closed


# v1.6.17: 업데이트 직후 브라우저/WebView 가 구버전 app.js·index.html 을 HTTP 캐시로
# 재사용하면 화면(index.html)은 새 버튼인데 옛 스크립트가 붙어 LOGO 송출 토글이 먹통이 된다.
# HTML·JS·CSS 응답에는 캐시 금지 헤더를 강제하고, index.html 은 ?v=버전 쿼리로 파일을 부른다.
NO_CACHE_SUFFIXES = (".html", ".htm", ".js", ".mjs", ".css")
NO_CACHE_HEADER = "no-store, no-cache, must-revalidate, max-age=0"


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC_DIR), **kwargs)

    def _no_cache_asset(self):
        """v1.6.17: 캐시 금지 헤더를 강제할 정적 자산(HTML·JS·CSS)인지.
        글꼴(/fonts/)·로고 원본(/logos/)·API JSON 은 각자 캐시 정책을 유지한다."""
        try:
            path = urllib.parse.unquote(urllib.parse.urlparse(getattr(self, "path", "") or "").path)
        except Exception:
            return False
        if path in ("", "/", "/index.html"):
            return True
        low = path.lower()
        if low.startswith(("/api/", "/fonts/", "/logos/")):
            return False
        if low.startswith("/static/"):
            return low.endswith(NO_CACHE_SUFFIXES) or low in ("/static", "/static/")
        return low.endswith(NO_CACHE_SUFFIXES)

    def send_header(self, keyword, value):
        # v1.6.17: HTML·JS·CSS 에 다른 Cache-Control 이 붙어도 아래 end_headers 의 강제 헤더만 나간다
        if str(keyword).lower() == "cache-control" and self._no_cache_asset():
            return
        super().send_header(keyword, value)

    def end_headers(self):
        if self._no_cache_asset() and not getattr(self, "_no_cache_headers_sent", False):
            self._no_cache_headers_sent = True
            super().send_header("Cache-Control", NO_CACHE_HEADER)
            super().send_header("Pragma", "no-cache")
            super().send_header("Expires", "0")
        super().end_headers()

    @property
    def owner(self) -> WindowOwner:
        return self.server.owner

    @property
    def updater(self) -> Updater:
        return getattr(self.server, "updater", UPDATER)

    @property
    def engine(self):
        """v1.7.0: 서버별 송출 상태·타이머 엔진(cg_engine.CgEngine)."""
        return getattr(self.server, "engine", None)

    @property
    def caspar(self):
        """v1.8.0: 서버별 CasparCG 어댑터(casparcg_adapter.CasparCgAdapter)."""
        return getattr(self.server, "caspar", None)

    # v1.8.1: 송출 상태 — CasparCG 모드면 자체 DeckLink 엔진 상태에 CasparCG 출력 상태를 덮어쓴다
    def _caspar_ov(self, kind):
        cs = self.caspar
        if cs is None:
            return None
        try:
            return cs.caspar_output_status(kind)
        except Exception:
            return None

    def _cg_status(self):
        st = CG.status()
        ov = self._caspar_ov("broadcast")
        if ov:
            st.update(ov)
        return st

    def _logo_status(self):
        st = logo_out_status()
        ov = self._caspar_ov("logo")
        if ov:
            st.update(ov)
        return st


    def _schedule_shutdown(self, hard_exit=False):
        def _stop():
            try:
                CG.stop()
            except Exception:
                pass
            try:
                LOGO_OUT.stop()
            except Exception:
                pass
            try:
                close_app_window_hook()
            except Exception:
                pass
            self.server.shutdown()
            if hard_exit:
                def _force():
                    # 테스트 프로세스는 죽이지 않는다 (실제 서버/exe 실행에서만 강제 종료)
                    if os.environ.get("PHOTOSHOP_NO_HARD_EXIT") == "1":
                        return
                    if "pytest" in sys.modules or "unittest" in sys.modules:
                        return
                    os._exit(0)
                threading.Timer(1.0, _force).start()
        threading.Timer(0.3, _stop).start()

    def _send_json(self, data: dict, status: int = 200):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _server_port(self):
        try:
            return int(self.server.server_address[1])
        except Exception:
            return PORT

    def _origin_host_ok(self):
        """v1.6.8: 로컬 주소(127.0.0.1/localhost:현재 포트) 외의 Host/Origin 요청은 거부."""
        port = self._server_port()
        host = str(self.headers.get("Host") or "").strip().lower()
        allowed = {f"127.0.0.1:{port}", f"localhost:{port}"}
        if port == 80:
            allowed |= {"127.0.0.1", "localhost"}
        if host not in allowed:
            return False
        origin = str(self.headers.get("Origin") or "").strip()
        if origin:
            if origin.lower() == "null":
                return False
            try:
                u = urllib.parse.urlparse(origin)
                oh = (u.hostname or "").lower()
                op = u.port or (443 if u.scheme == "https" else 80)
            except Exception:
                return False
            if oh not in ("127.0.0.1", "localhost") or op != port:
                return False
        return True

    def _reject_forbidden(self, message: str):
        self._send_json({"ok": False, "error": message, "message": message}, status=403)

    def _token_ok(self):
        tok = str(self.headers.get("X-LiveCG-Token") or "")
        return bool(tok) and hmac.compare_digest(tok, SESSION_TOKEN)

    def _content_length(self, max_bytes: int = MAX_BODY_BYTES) -> int:
        raw = self.headers.get("Content-Length")
        if raw is None:
            return 0
        txt = str(raw).strip()
        if txt == "":
            return 0
        try:
            n = int(txt)
        except (TypeError, ValueError):
            raise ValueError("Content-Length 헤더가 올바르지 않습니다")
        if n < 0:
            raise ValueError("Content-Length 헤더가 올바르지 않습니다")
        if n > max_bytes:
            raise ValueError("요청 본문이 너무 큽니다 (최대 %dMB)" % (max_bytes // (1024 * 1024)))
        return n

    def _serve_index_with_token(self):
        """index.html 을 내보내면서 실행 중 세션 토큰을 주입한다(같은 출처에서만 읽힘)."""
        fp = STATIC_DIR / "index.html"
        try:
            html = fp.read_text(encoding="utf-8")
        except OSError:
            self.send_error(404)
            return
        # v1.6.18: index.html 의 ?v=__APP_VERSION__ 플레이스홀더를 항상 실행 중 VERSION 으로 치환한다
        # (버전을 올릴 때 스크립트 쿼리를 수동으로 고치다 빠뜨리는 일을 막는다).
        html = html.replace("__APP_VERSION__", VERSION)
        inject = '<script>window.__LIVECG_TOKEN__=' + json.dumps(SESSION_TOKEN) + ';</script>'
        if "<!--LIVECG_TOKEN-->" in html:
            html = html.replace("<!--LIVECG_TOKEN-->", inject, 1)
        else:
            html = html.replace("<script>", inject + "\n<script>", 1)
        body = html.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if getattr(self, "command", "GET") != "HEAD":
            self.wfile.write(body)

    def _serve_logo_range(self, head_only=False):
        """로고 파일을 Range(206 Partial Content) 지원 + 청크 스트리밍으로 전송한다(영상 로고 탐색·루프용)."""
        path = urllib.parse.unquote(urllib.parse.urlparse(self.path).path)
        name = Path(path).name
        fp = logo_cache_dir() / name
        if not name or not fp.exists() or not fp.is_file():
            self.send_error(404)
            return
        try:
            size = fp.stat().st_size
        except OSError:
            self.send_error(404)
            return
        ext = fp.suffix.lower()
        ctype = LOGO_MIME.get(ext, "image/jpeg")
        start, end = 0, size - 1
        status = 200
        rng = self.headers.get("Range")
        if rng:
            m = re.match(r"\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*(?:,.*)?$", str(rng))
            if not m or (not m.group(1) and not m.group(2)):
                self.send_response(416)
                self.send_header("Content-Range", "bytes */%d" % size)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            if not m.group(1):               # bytes=-500 (끝에서부터)
                n = int(m.group(2) or 0)
                start = max(0, size - n)
                end = size - 1
            else:
                start = int(m.group(1))
                end = int(m.group(2)) if m.group(2) else size - 1
            if end >= size:
                end = size - 1
            if start > end or start >= size:
                self.send_response(416)
                self.send_header("Content-Range", "bytes */%d" % size)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            status = 206
        length = max(0, end - start + 1)
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        if status == 206:
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        # 파일명이 uuid 로 유일하므로 오래 캐시해도 안전(영상 로고 재생·탐색이 빨라진다)
        self.send_header("Cache-Control", "public, max-age=31536000, immutable")
        self.end_headers()
        if head_only or length == 0:
            return
        try:
            with open(fp, "rb") as fh:
                fh.seek(start)
                left = length
                while left > 0:
                    chunk = fh.read(min(LOGO_CHUNK_BYTES, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def do_HEAD(self):
        self._no_cache_headers_sent = False
        if not self._origin_host_ok():
            self._send_json({"ok": False, "error": "허용되지 않은 Origin/Host 요청입니다"}, status=403)
            return
        if urllib.parse.urlparse(self.path).path in ("/", "/index.html"):
            self._serve_index_with_token()
            return
        if self.path.startswith("/logos/"):
            self._serve_logo_range(head_only=True)
            return
        super().do_HEAD()

    def do_GET(self):
        self._no_cache_headers_sent = False
        if not self._origin_host_ok():
            self._send_json({"ok": False, "error": "허용되지 않은 Origin/Host 요청입니다"}, status=403)
            return
        _gp = urllib.parse.urlparse(self.path).path
        if _gp == "/api/session-token":
            self._send_json({"ok": True, "token": SESSION_TOKEN})
            return
        if _gp == "/api/app-settings":
            cfg = load_app_settings()
            self._send_json({"ok": True,
                             "shortcut_initialized": bool(cfg.get("shortcut_initialized")),
                             "auto_shortcut_keep": bool(cfg.get("auto_shortcut_keep")),
                             "export_dirs": cfg.get("export_dirs") or [],
                             "save_dirs": [str(d) for d in export_dirs()]})
            return
        if _gp == "/api/store-backup":
            try:
                backup = load_store_backup()
            except Exception as exc:
                self._send_json({"ok": False, "message": "백업을 읽지 못했습니다: %s" % exc}, status=500)
                return
            self._send_json({"ok": True, "backup": backup or None, "path": str(store_backup_path())})
            return
        if _gp in ("/", "/index.html"):
            self._serve_index_with_token()
            return
        if self.path in ("/api/health", "/api/version"):
            payload = {"ok": True, "app": "PhotoShop", "version": VERSION}
            if self.path == "/api/health":
                try:
                    ai = detect_onnx_providers()
                    payload["ai_provider"] = ai.get("providers", ["CPUExecutionProvider"])[0]
                    payload["ai_gpu"] = ai.get("gpu", False)
                    payload["ai_device"] = ai.get("device", "CPU")
                except Exception:
                    pass
            self._send_json(payload)
            return
        if self.path == "/api/fonts":
            self._send_json({"ok": True, "fonts": list_user_fonts()})
            return
        if self.path == "/api/ai/status":
            try:
                info = detect_onnx_providers()
            except Exception as exc:
                info = {"gpu": False, "device": "CPU", "providers": ["CPUExecutionProvider"],
                        "available": [], "note": str(exc)}
            try:
                hw = ffmpeg_hwaccels()
            except Exception:
                hw = []
            try:
                assistant = ai_public_status()
            except Exception as exc:
                assistant = {"provider": "rules", "configured": False, "hasKey": False, "error": str(exc)}
            self._send_json({"ok": True, **info, "hwaccels": hw, "assistant": assistant})
            return
        if self.path.startswith("/api/template-image/"):
            name = Path(urllib.parse.unquote(urllib.parse.urlparse(self.path).path)).name
            fp = template_cache_dir() / name
            if not name or not fp.exists() or not fp.is_file():
                self.send_error(404)
                return
            data = fp.read_bytes()
            ctype = "image/png" if name.lower().endswith(".png") else "image/jpeg"
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            return
        if self.path == "/api/update/log":
            self._send_json({**self.updater.status(), "ok": True,
                             "log": self.updater.log_text(40)})
            return
        if self.path == "/api/update/status":
            self.updater.ensure_checked()
            self._send_json(self.updater.status())
            return
        if self.path == "/api/save-dir":
            self._send_json({"ok": True, "dir": str(default_save_dir()),
                             "allowed": [str(d) for d in export_dirs()]})
            return
        if self.path == "/api/clock":
            epoch, source = naver_clock_epoch()
            eng = self.engine
            if eng is not None:
                try:
                    # v1.8.1: 시계 정동기 — CasparCG 레이어 40 템플릿이 쓸 clock_sync 오프셋
                    eng.sync_clock(reference_epoch_ms=epoch, source=source)
                except Exception:
                    pass
            self._send_json({"ok": True, "epoch_ms": epoch, "source": source})
            return
        if self.path.startswith("/api/weather"):
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            force = (qs.get("force") or ["0"])[0] in ("1", "true", "yes")
            try:
                data = get_weather(force=force)
            except Exception as exc:
                data = {"ok": False, "error": str(exc), "cities": weather_fallback_cities(),
                        "source": "fallback"}
            self._send_json(data)
            return
        if self.path == "/api/cg/status":
            self._send_json({"ok": True, **self._cg_status()})
            return
        if self.path.startswith("/api/cg/state"):
            # v1.7.0: 현재 PGM 장면·스크롤 시퀀스·자동 넘김·시계 상태 — 브라우저 새로고침/재접속 복원용
            eng = self.engine
            if eng is None:
                self._send_json({"ok": True, "cg": {}, "scroll": {}, "auto_take": {}, "clock": {}})
            else:
                qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
                try:
                    now_arg = int((qs.get("now") or [""])[0])
                except ValueError:
                    now_arg = None
                st = eng.cg_state(now=now_arg)
                ov = self._caspar_ov("broadcast")
                if ov:
                    if isinstance(st.get("output"), dict):
                        st["output"].update(ov)
                    else:
                        st["output"] = self._cg_status()
                self._send_json(st)
            return
        if self.path.startswith("/api/logo-out/state"):
            # v1.7.0: 로고송출 ON/OFF·현재 슬롯/세트·겹침·시계/날씨 레이어 상태 — 새로고침 복원용
            eng = self.engine
            if eng is None:
                self._send_json({"ok": True, "logo": {}, "playlist_state": None, "clock": {}})
            else:
                qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
                try:
                    now_arg = int((qs.get("now") or [""])[0])
                except ValueError:
                    now_arg = None
                st = eng.logo_state(now=now_arg)
                ov = self._caspar_ov("logo")
                if ov:
                    if isinstance(st.get("output"), dict):
                        st["output"].update(ov)
                    else:
                        st["output"] = self._logo_status()
                self._send_json(st)
            return
        if self.path.startswith("/api/engine/state"):
            eng = self.engine
            if eng is None:
                self._send_json({"ok": True, "events": [], "server_seq": 0})
            else:
                qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
                try:
                    since = int((qs.get("since") or ["0"])[0])
                except ValueError:
                    since = 0
                self._send_json(eng.lite_state(since=since))
            return
        if _gp == "/api/engine/caspar/status":
            # v1.8.0: CasparCG 연결 상태·실행 PID·버전·설정·clock_sync 상태
            cs = self.caspar
            if cs is None:
                self._send_json({"ok": False, "error": "CasparCG 어댑터가 없습니다"})
            else:
                self._send_json(cs.status())
            return
        if self.path == "/api/logo-out/status":
            self._send_json({"ok": True, **self._logo_status()})
            return
        if self.path == "/api/window/status":
            self._send_json({"ok": True, "owner_alive": self.owner.owner_alive()})
            return
        if _gp.startswith("/api/engine/caspar/asset/"):
            # v1.8.1: CasparCG HTML 템플릿(CEF)이 읽는 송출용 PNG 자산 — 안전한 이름의 PNG 만
            cs = self.caspar
            name = Path(urllib.parse.unquote(_gp[len("/api/engine/caspar/asset/"):])).name
            fp = cs.asset_file(name) if cs is not None else None
            if fp is None or not fp.is_file():
                self.send_error(404)
                return
            try:
                data = fp.read_bytes()
            except OSError:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            return
        if self.path.startswith("/fonts/"):
            name = Path(urllib.parse.unquote(urllib.parse.urlparse(self.path).path)).name
            try:
                data = get_font_bytes(name)
            except Exception:
                data = None
            if data is None:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", FONT_MIME.get(Path(name).suffix.lower(), "font/woff2"))
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "public, max-age=31536000")
            self.end_headers()
            self.wfile.write(data)
            return
        if self.path.startswith("/logos/"):
            self._serve_logo_range()
            return
        if self.path.startswith("/api/fetch?"):
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            url = (qs.get("url") or [""])[0]
            try:
                data, ctype, _final = fetch_url(url)
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=502)
                return
            if not ctype.startswith("image/"):
                self._send_json({"ok": False, "error": "이미지가 아닙니다"}, status=415)
                return
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            return
        super().do_GET()

    def do_POST(self):
        if not self._origin_host_ok():
            self._reject_forbidden("허용되지 않은 Origin/Host 요청입니다")
            return
        if not self._token_ok():
            self._reject_forbidden("세션 토큰(X-LiveCG-Token)이 필요합니다")
            return
        if self.path not in (
            "/api/window/claim",
            "/api/window/heartbeat",
            "/api/window/release",
            "/api/webpage",
            "/api/cg/devices", "/api/cg/start", "/api/cg/stop",
            "/api/cg/clear",
            "/api/logo-out/devices", "/api/logo-out/start", "/api/logo-out/stop",
            "/api/logo-out/clear",
            "/api/update/check", "/api/update/apply", "/api/update/restart",
            "/api/shutdown", "/api/shortcut", "/api/fonts/add",
            "/api/ai/config", "/api/ai/test", "/api/ai/chat", "/api/ai/vision-template",
            "/api/save-config", "/api/app-settings", "/api/store-backup",
            "/api/engine/sync",
            "/api/engine/caspar/config", "/api/engine/caspar/start", "/api/engine/caspar/stop",
            "/api/engine/caspar/test", "/api/engine/caspar/preview-xml", "/api/engine/caspar/detect",
        ) and not self.path.startswith(("/api/cg/frame", "/api/logo-out/frame", "/api/save?", "/api/templates/convert",
                                         "/api/logo/upload")):
            self.send_error(404)
            return
        try:
            body_len = self._content_length(MAX_BODY_BYTES)
        except ValueError as exc:
            self._send_json({"ok": False, "error": str(exc), "message": str(exc)}, status=400)
            return
        if self.path.startswith("/api/logo/upload"):
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            fname = (qs.get("name") or ["logo.png"])[0]
            length = body_len
            if length > LOGO_MAX_BYTES:
                self._send_json({"ok": False, "message": "로고 파일이 너무 큽니다 (최대 %dMB)" % (LOGO_MAX_BYTES // (1024 * 1024))}, status=413)
                return
            try:
                # 60MB 영상도 메모리에 통째로 올리지 않고 청크 스트리밍 저장
                info = save_logo_stream(fname, self.rfile, length)
                self._send_json({"ok": True, **info})
            except Exception as exc:
                self._send_json({"ok": False, "message": str(exc)}, status=400)
            return
        if self.path.startswith("/api/save?"):
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            length = body_len
            want_dir = (qs.get("dir") or [""])[0]
            if not is_allowed_save_dir(want_dir):
                self._send_json({"ok": False, "message": "허용된 저장 폴더(기본 저장 폴더·등록한 내보내기 폴더) 밖에는 저장할 수 없습니다: " + str(want_dir)}, status=403)
                return
            data = self.rfile.read(length) if length else b""
            ok, msg, path = save_file_to_dir(
                data, (qs.get("name") or ["image.png"])[0], want_dir)
            self._send_json({"ok": ok, "message": msg, "path": path},
                            status=200 if ok else 500)
            return
        if self.path == "/api/save-config":
            try:
                data = json.loads(self.rfile.read(body_len).decode("utf-8")) if body_len else {}
            except Exception:
                data = {}
            if not isinstance(data, dict):
                data = {}
            d = str(data.get("dir") or "").strip()
            if not d:
                self._send_json({"ok": False, "message": "폴더 경로를 입력하세요"}, status=400)
                return
            try:
                allowed_ok = register_export_dir(d)
            except Exception as exc:
                self._send_json({"ok": False, "message": "설정을 저장하지 못했습니다: %s" % exc}, status=500)
                return
            if not allowed_ok:
                self._send_json({"ok": False, "message": "허용할 수 없는 폴더입니다 (시스템 폴더는 내보내기 폴더로 지정할 수 없습니다)"}, status=400)
                return
            self._send_json({"ok": True, "dir": str(Path(d).expanduser().resolve()),
                             "allowed": [str(x) for x in export_dirs()]})
            return
        if self.path == "/api/app-settings":
            try:
                data = json.loads(self.rfile.read(body_len).decode("utf-8")) if body_len else {}
            except Exception:
                data = {}
            if not isinstance(data, dict):
                data = {}
            patch = {}
            if "auto_shortcut_keep" in data:
                patch["auto_shortcut_keep"] = bool(data.get("auto_shortcut_keep"))
            if patch:
                try:
                    save_app_settings(patch)
                except Exception as exc:
                    self._send_json({"ok": False, "message": "설정을 저장하지 못했습니다: %s" % exc}, status=500)
                    return
            cfg = load_app_settings()
            self._send_json({"ok": True,
                             "shortcut_initialized": bool(cfg.get("shortcut_initialized")),
                             "auto_shortcut_keep": bool(cfg.get("auto_shortcut_keep"))})
            return
        if self.path == "/api/store-backup":
            # v1.8.6: 브라우저 저장소(localStorage) 장면 목록의 서버 자동 백업 — 원자적 파일 쓰기
            if body_len > STORE_BACKUP_MAX_BYTES:
                self._send_json({"ok": False, "message": "백업 파일이 너무 큽니다 (최대 %dMB)" % (STORE_BACKUP_MAX_BYTES // (1024 * 1024))}, status=413)
                return
            try:
                raw_body = self.rfile.read(body_len) if body_len else b""
                payload = json.loads(raw_body.decode("utf-8")) if raw_body else None
            except Exception:
                payload = None
            if not isinstance(payload, dict) or not isinstance(payload.get("scenes"), list):
                self._send_json({"ok": False, "message": "잘못된 백업 본문입니다 (scenes 배열 필요)"}, status=400)
                return
            if len(payload["scenes"]) > 5000:
                self._send_json({"ok": False, "message": "장면이 너무 많습니다 (최대 5000장)"}, status=400)
                return
            try:
                res = save_store_backup(payload)
            except Exception as exc:
                self._send_json({"ok": False, "message": "백업을 저장하지 못했습니다: %s" % exc}, status=500)
                return
            self._send_json({"ok": True, "scenes": len(payload["scenes"]), **res})
            return
        if self.path.startswith("/api/templates/convert"):
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            fname = (qs.get("name") or ["template"])[0]
            kind = (qs.get("kind") or ["news"])[0]
            length = body_len
            if length > 40 * 1024 * 1024:
                self._send_json({"ok": False, "message": "파일이 너무 큽니다 (최대 40MB)"}, status=413)
                return
            raw = self.rfile.read(length) if length else b""
            try:
                tpl = convert_template(fname, raw, kind)
                self._send_json({"ok": True, "template": tpl})
            except Exception as exc:
                self._send_json({"ok": False, "message": str(exc)}, status=400)
            return
        if self.path.startswith("/api/cg/frame"):
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try:
                fade = int((qs.get("fade") or ["0"])[0])
            except ValueError:
                fade = 0
            length = body_len
            if length > 32 * 1024 * 1024:
                self._send_json({"ok": False, "message": "프레임이 너무 큽니다 (최대 32MB)"}, status=413)
                return
            frame = self.rfile.read(length) if length else b""
            cs = self.caspar
            if cs is not None and cs.output_enabled():
                # v1.8.1: CasparCG 모드 — 자체 FFmpeg DeckLink 대신 캔버스 프레임을 PNG 자산으로 바꿔 레이어 10 으로
                scene_type = str((qs.get("scene_type") or [""])[0] or "").strip().lower()
                if scene_type == "scroll":
                    self._send_json({"ok": True, "casparcg_active": True,
                                     "message": "스크롤 화면은 CasparCG 레이어 20 템플릿이 직접 표시합니다",
                                     **self._cg_status()})
                    return
                ok, msg = cs.push_subtitle_frame(frame, max(0, min(fade, 5000)))
                self._send_json({"ok": ok, "message": msg, **self._cg_status()},
                                status=200 if ok else 400)
                return
            ok, msg = CG.set_frame(frame, max(0, min(fade, 5000)),
                                    *frame_order({"client": self.headers.get("X-Frame-Client"),
                                                  "seq": self.headers.get("X-Frame-Seq")}))
            self._send_json({"ok": ok, "message": msg, **CG.status()},
                            status=200 if ok else 400)
            return
        if self.path.startswith("/api/logo-out/frame"):
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try:
                fade = int((qs.get("fade") or ["0"])[0])
            except ValueError:
                fade = 0
            length = body_len
            if length > 32 * 1024 * 1024:
                self._send_json({"ok": False, "message": "프레임이 너무 큽니다 (최대 32MB)"}, status=413)
                return
            frame = self.rfile.read(length) if length else b""
            cs = self.caspar
            if cs is not None and cs.output_enabled():
                # v1.8.1: CasparCG 모드 — 로고 프레임을 받아 레이어 30(로고)·40(시계/날씨)으로
                ok, msg = cs.push_logo_frame(frame, max(0, min(fade, 5000)))
                self._send_json({"ok": ok, "message": msg, **self._logo_status()},
                                status=200 if ok else 400)
                return
            ok, msg = LOGO_OUT.set_frame(frame, max(0, min(fade, 5000)),
                                    *frame_order({"client": self.headers.get("X-Frame-Client"),
                                                  "seq": self.headers.get("X-Frame-Seq")}))
            self._send_json({"ok": ok, "message": msg, **logo_out_status()},
                            status=200 if ok else 400)
            return
        if body_len > MAX_JSON_BYTES:
            self._send_json({"ok": False, "message": "요청 본문이 너무 큽니다 (최대 4MB)"}, status=413)
            return
        try:
            data = json.loads(self.rfile.read(body_len).decode("utf-8")) if body_len else {}
        except (ValueError, UnicodeDecodeError):
            data = {}
        if self.path == "/api/engine/sync":
            # v1.7.0: 클라이언트 타임라인 스냅샷 반영(하트비트 겸용)
            eng = self.engine
            res = eng.sync(data if isinstance(data, dict) else {}) if eng is not None else {}
            self._send_json({"ok": True, **(res or {})})
            return
        if self.path.startswith("/api/engine/caspar/"):
            # v1.8.0: CasparCG 설정 저장·XML 재생성·시작/중지·AMCP 연결 테스트·XML 미리보기·경로 자동 찾기
            cs = self.caspar
            if cs is None:
                self._send_json({"ok": False, "error": "CasparCG 어댑터가 없습니다"}, status=503)
                return
            if not isinstance(data, dict):
                data = {}
            if self.path == "/api/engine/caspar/config":
                res = cs.save_config(data)
                # v1.8.1: CasparCG 모드로 바꿔 저장하면 자체 FFmpeg DeckLink 프로세스와의 포트 충돌을 막기 위해 멈춘다
                try:
                    if isinstance(res, dict) and res.get("ok") and (res.get("config") or {}).get("engine_mode") == "casparcg":
                        if CG.status().get("running") or LOGO_OUT.status().get("running"):
                            CG.stop()
                            LOGO_OUT.stop()
                            res["stopped_native_output"] = True
                except Exception:
                    pass
                self._send_json(res)
            elif self.path == "/api/engine/caspar/preview-xml":
                res = cs.preview_xml(data.get("config") if isinstance(data.get("config"), dict) else data)
                self._send_json(res)
            elif self.path == "/api/engine/caspar/test":
                res = cs.test_connection(data.get("host"), data.get("port"), data.get("timeout"))
                self._send_json(res)
            elif self.path == "/api/engine/caspar/start":
                res = cs.start(data.get("config") if isinstance(data.get("config"), dict) else None)
                try:
                    if isinstance(res, dict) and res.get("ok") and cs.output_enabled():
                        # v1.8.1: CasparCG 가 DeckLink 포트를 점유하므로 자체 FFmpeg 출력은 멈춘다
                        if CG.status().get("running") or LOGO_OUT.status().get("running"):
                            CG.stop()
                            LOGO_OUT.stop()
                            res["stopped_native_output"] = True
                except Exception:
                    pass
                self._send_json(res)
            elif self.path == "/api/engine/caspar/stop":
                res = cs.stop(reason="api")
                self._send_json(res)
            elif self.path == "/api/engine/caspar/detect":
                res = cs.detect_exe()
                self._send_json(res)
            else:
                self._send_json({"ok": False, "error": "알 수 없는 CasparCG 요청입니다"}, status=404)
            return
        if self.path == "/api/fonts/add":
            if not isinstance(data, dict):
                data = {}
            try:
                raw = base64.b64decode(str(data.get("data") or ""), validate=False)
                info = save_user_font(str(data.get("name") or "font.ttf"), raw)
                self._send_json({"ok": True, **info})
            except Exception as exc:
                self._send_json({"ok": False, "message": str(exc)}, status=400)
            return
        if self.path.startswith("/api/ai/"):
            if not isinstance(data, dict):
                data = {}
            if self.path == "/api/ai/config":
                try:
                    cur = ai_get_config()
                    provider = str(data.get("provider") or "rules")
                    api_key = None
                    keep = True
                    if data.get("clearKey"):
                        api_key, keep = "", False
                    elif "apiKey" in data and str(data.get("apiKey") or "").strip():
                        api_key, keep = str(data.get("apiKey")), False
                    elif data.get("provider") and data.get("provider") != cur.get("provider"):
                        # 다른 제공자로 바꿀 때는 예전 키를 새 제공자에게 넘기지 않는다
                        api_key, keep = "", False
                    ep = data.get("endpoint") if "endpoint" in data else cur.get("endpoint")
                    mdl = data.get("model") if "model" in data else cur.get("model")
                    ai_set_config(provider, ep, mdl, api_key=api_key, keep_key=keep)
                    self._send_json({"ok": True, "assistant": ai_public_status()})
                except Exception as exc:
                    self._send_json({"ok": False, "message": str(exc), "assistant": ai_public_status()}, status=400)
                return
            if self.path == "/api/ai/test":
                # v1.6.8: 요청의 provider/endpoint 가 저장된 설정과 다르면 저장된 apiKey 를 절대 보내지 않는다
                saved = ai_get_config()
                saved_provider = str(saved.get("provider") or "rules")
                saved_endpoint = str(saved.get("endpoint") or "").strip().rstrip("/")
                req_provider = str(data.get("provider") or "")
                provider = req_provider if req_provider in AI_PROVIDERS else saved_provider
                defs = AI_PROVIDERS.get(provider, {})
                if "endpoint" in data:
                    endpoint = str(data.get("endpoint") or "").strip().rstrip("/") or defs.get("endpoint", "")
                else:
                    endpoint = saved_endpoint if provider == saved_provider else defs.get("endpoint", "")
                if "model" in data:
                    model = str(data.get("model") or "").strip() or defs.get("model", "")
                else:
                    model = (saved.get("model") or defs.get("model", "")) if provider == saved_provider else defs.get("model", "")
                provider_changed = bool(req_provider) and req_provider != saved_provider
                endpoint_changed = str(endpoint).rstrip("/") != saved_endpoint
                new_key = str(data.get("apiKey") or "").strip()
                if data.get("clearKey"):
                    key = ""
                elif new_key:
                    key = new_key
                elif not provider_changed and not endpoint_changed:
                    key = str(saved.get("api_key") or "")
                else:
                    key = ""   # 다른 제공자·엔드포인트로는 저장된 키를 넘기지 않는다
                test_cfg = {"provider": provider, "endpoint": endpoint, "model": model, "api_key": key}
                res = ai_test_connection(test_cfg)
                self._send_json(res)
                return
            if self.path == "/api/ai/chat":
                cfg = ai_get_config()
                if (cfg.get("provider") or "rules") == "rules":
                    self._send_json({"ok": False, "error": "규칙 기반 모드입니다 — 설정에서 AI를 연결하거나 규칙 파서를 사용합니다."})
                    return
                try:
                    text = ai_chat(cfg, data.get("messages") or [])
                    self._send_json({"ok": True, "text": text, "provider": cfg.get("provider"), "model": cfg.get("model")})
                except Exception as exc:
                    self._send_json({"ok": False, "error": _ai_scrub(exc, cfg.get("api_key"))})
                return
            if self.path == "/api/ai/vision-template":
                try:
                    image = str(data.get("image") or data.get("imageBase64") or "")
                    kind = str(data.get("kind") or "news").lower()
                    res = vision_template_from_image(image, kind)
                    self._send_json(res)
                except Exception as exc:
                    self._send_json({"ok": False, "message": _ai_scrub(exc, ai_get_config().get("api_key"))}, status=400)
                return
        if self.path == "/api/shortcut":
            ok, msg, path = create_desktop_shortcut()
            self._send_json({"ok": ok, "message": msg, "path": path},
                            status=200 if ok else 500)
            return
        if self.path == "/api/shutdown":
            self._send_json({"ok": True, "message": "LiveCG Studio를 종료합니다."})
            self._schedule_shutdown()
            return
        if self.path.startswith("/api/update/"):
            if self.path == "/api/update/check":
                self.updater.check_async(force=True)
                self._send_json({**self.updater.status(), "ok": True})
            elif self.path in ("/api/update/apply", "/api/update/restart"):
                # v1.6.13: 자동 다운로드·교체·재시작은 제거 — 릴리즈 페이지 안내만 돌려준다
                self._send_json({**self.updater.status(), **self.updater.release_notice()})
            else:
                self._send_json({**self.updater.status(), "ok": False,
                                 "message": "알 수 없는 업데이트 요청입니다."})
            return
        if self.path.startswith("/api/cg/"):
            if not isinstance(data, dict):
                data = {}
            cs = self.caspar
            caspar_mode = bool(cs is not None and cs.output_enabled())
            if self.path == "/api/cg/devices":
                # v1.6.8: 요청 바디의 임의 ffmpeg 경로 실행 금지 — 서버가 자동 탐색한 바이너리만 사용
                ffmpeg = find_ffmpeg()
                self._send_json({"ok": True, **decklink_info(ffmpeg)})
            elif self.path == "/api/cg/start":
                if caspar_mode:
                    # v1.8.1: CasparCG 모드 — 자체 FFmpeg DeckLink 프로세스를 띄우지 않고 CasparCG 레이어 10/20 을 켠다
                    cs.set_output_on("broadcast", True)
                    st = self._cg_status()
                    ok = bool(st.get("running"))
                    self._send_json({"ok": ok, "casparcg_active": True, "code": "casparcg_active",
                                     "message": st.get("message") or "CasparCG 송출", **st},
                                    status=200 if ok else 400)
                    return
                ffmpeg = find_ffmpeg()
                ok, msg = CG.start(
                    ffmpeg, str(data.get("fill") or ""), str(data.get("key") or ""),
                    str(data.get("format") or "1080i59.94"),
                    invert=bool(data.get("invert")), shaped=bool(data.get("shaped", True)))
                self._send_json({"ok": ok, "message": msg, **CG.status()},
                                status=200 if ok else 400)
            elif self.path == "/api/cg/stop":
                if caspar_mode:
                    cs.set_output_on("broadcast", False)
                    st = self._cg_status()
                    self._send_json({"ok": True, "message": "CasparCG 방송송출을 껐습니다 (레이어 10/20 정지)", **st})
                    return
                CG.stop()
                self._send_json({"ok": True, "message": "방송송출을 껐습니다", **CG.status()})
            elif self.path == "/api/cg/clear":
                if caspar_mode:
                    # v1.8.1: 비우기/Esc — 엔진 상태도 즉시 비우고 브리지가 CG 1-10 STOP + CLEAR 1-10 을 보낸다
                    # v1.8.3: 요청의 sync_seq 기준선을 올려 비우기 전 스냅샷이 뒤늦게 레이어를 되살리지 않게 한다
                    cs.note_clear("cg")
                    eng = self.engine
                    if eng is not None:
                        try:
                            eng.request_clear("cg", sync_seq=data.get("sync_seq"), client=data.get("client"))
                        except Exception:
                            pass
                    cs.output.notify()
                    self._send_json({"ok": True, "message": "화면을 비웠습니다 (투명)", **self._cg_status()})
                    return
                ok, msg = CG.clear(int(data.get("fade") or 0), *frame_order(data))
                self._send_json({"ok": ok, "message": "화면을 비웠습니다 (투명)", **CG.status()})
            return
        if self.path.startswith("/api/logo-out/"):
            # v1.6.11: 로고 전용 별도 파이프라인 — CG()와 상태·장치·프로세스가 완전히 독립
            if not isinstance(data, dict):
                data = {}
            cs = self.caspar
            caspar_mode = bool(cs is not None and cs.output_enabled())
            if self.path == "/api/logo-out/devices":
                ffmpeg = find_ffmpeg()
                self._send_json({"ok": True, **decklink_info(ffmpeg),
                                 "logo_fill_device": LOGO_OUT.fill,
                                 "logo_key_device": LOGO_OUT.key})
            elif self.path == "/api/logo-out/start":
                if caspar_mode:
                    # v1.8.1: CasparCG 모드 — 자체 FFmpeg 없이 레이어 30(로고)·40(시계/날씨) 을 켠다
                    cs.set_output_on("logo", True)
                    st = self._logo_status()
                    ok = bool(st.get("running"))
                    self._send_json({"ok": ok, "casparcg_active": True, "code": "casparcg_active",
                                     "message": st.get("message") or "CasparCG 로고송출", **st},
                                    status=200 if ok else 400)
                    return
                ffmpeg = find_ffmpeg()
                fill = str(data.get("logo_fill_device") or data.get("fill") or "")
                key = str(data.get("logo_key_device") or data.get("key") or "")
                ok, msg = LOGO_OUT.start(
                    ffmpeg, fill, key,
                    str(data.get("format") or "1080i59.94"),
                    invert=bool(data.get("invert")), shaped=bool(data.get("shaped", True)),
                    label="로고송출")
                self._send_json({"ok": ok, "message": msg, **logo_out_status()},
                                status=200 if ok else 400)
            elif self.path == "/api/logo-out/stop":
                if caspar_mode:
                    cs.set_output_on("logo", False)
                    st = self._logo_status()
                    self._send_json({"ok": True, "message": "CasparCG 로고송출을 껐습니다 (레이어 30/40 정지)", **st})
                    return
                LOGO_OUT.stop()
                self._send_json({"ok": True, "message": "로고송출을 껐습니다", **logo_out_status()})
            elif self.path == "/api/logo-out/clear":
                try:
                    fade_ms = max(0, min(int(data.get("fade") or 0), 5000))
                except (TypeError, ValueError):
                    fade_ms = 0
                if caspar_mode:
                    # v1.8.1: LOGO 송출 OFF — 엔진의 on_air 를 즉시 끄고 브리지가 레이어 30/40 을 내린다
                    cs.note_clear("logo")
                    eng = self.engine
                    if eng is not None:
                        try:
                            eng.request_clear("logo", sync_seq=data.get("sync_seq"), client=data.get("client"))
                        except Exception:
                            pass
                    cs.output.notify()
                    self._send_json({"ok": True, "message": "로고 화면을 비웠습니다 (투명)",
                                     "fade": fade_ms, **self._logo_status()})
                    return
                ok, msg = LOGO_OUT.clear(fade_ms, *frame_order(data))
                self._send_json({"ok": ok, "message": "로고 화면을 비웠습니다 (투명)",
                                 "fade": fade_ms, **logo_out_status()})
            return
        if self.path == "/api/webpage":
            url = data.get("url") if isinstance(data, dict) else ""
            if not isinstance(url, str) or not url.strip():
                self._send_json({"ok": False, "error": "주소를 입력하세요"}, status=400)
                return
            try:
                raw, ctype, final = fetch_url(url.strip(), max_bytes=8 * 1024 * 1024)
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=502)
                return
            if ctype.startswith("image/"):
                self._send_json({"ok": True, "title": "", "images": [final]})
                return
            html_text = raw.decode("utf-8", errors="replace")
            images, title = extract_image_urls(html_text, final)
            self._send_json({"ok": True, "title": title, "images": images})
            return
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


class LiveCGHTTPServer(ThreadingHTTPServer):
    """v1.7.0: 서버별 송출 엔진(cg_engine.CgEngine)을 달고 종료 때 엔진 스레드를 정리한다."""
    daemon_threads = True

    def _stop_engine(self):
        eng = getattr(self, "engine", None)
        if eng is not None:
            try:
                eng.stop(timeout=2.0)
            except Exception:
                pass

    def _close_caspar(self):
        """v1.8.0: CasparCG — 24시간 모드(keep_alive_on_close)면 유지, 아니면 관리 프로세스를 정리."""
        cs = getattr(self, "caspar", None)
        if cs is None:
            return
        try:
            cs.stop_background_threads()
        except Exception:
            pass
        try:
            cs.stop_output_bridge()
        except Exception:
            pass
        try:
            cs.on_app_shutdown()
        except Exception:
            pass

    def shutdown(self):
        self._stop_engine()
        self._close_caspar()
        super().shutdown()

    def server_close(self):
        self._stop_engine()
        self._close_caspar()
        super().server_close()


def make_server(port: int = PORT) -> ThreadingHTTPServer:
    server = LiveCGHTTPServer(("127.0.0.1", port), Handler)
    server.owner = WindowOwner()
    server.updater = UPDATER
    # v1.7.0: 송출 상태·타이머 엔진 — 서버마다 새 상태로 시작하고, shutdown/server_close 때 스레드를 멈춘다
    # 해상도 가변: 서버의 CG_W/CG_H 상수를 그대로 넘겨 향후 4K UHD 전환 시 상수 변경만으로 열리게 한다
    engine = cg_engine.CgEngine(cg_output=CG, logo_output=LOGO_OUT, width=CG_W, height=CG_H)
    server.engine = engine
    engine.start()
    # v1.8.0: CasparCG 백그라운드 연동 — 기동 시 이미 실행 중이면 붙고, 꺼져 있으면 자동 실행(별도 실행 불필요)
    caspar = casparcg_adapter.CasparCgAdapter(
        data_root_fn=data_root_dir, load_settings_fn=load_app_settings,
        save_settings_fn=save_app_settings, engine=engine, app_dir=app_base_dir())
    # v1.8.1: CasparCG HTML 템플릿(CEF)이 읽을 PNG 자산 URL — 실제 바인딩된 포트 기준
    try:
        caspar.asset_base_url = "http://127.0.0.1:%d" % int(server.server_address[1])
    except Exception:
        pass
    server.caspar = caspar
    # v1.8.1: 엔진 상태 변화 → CasparCG 출력 브리지(레이어 10/20/30/40) 즉시 깨우기 + 주기 반영 스레드
    try:
        engine.set_output_notify(caspar.output.notify)
    except Exception:
        pass
    try:
        caspar.start_output_bridge()
    except Exception:
        pass
    try:
        caspar.start_background_threads()
    except Exception:
        pass
    try:
        threading.Thread(target=caspar.on_app_start, name="caspar-autostart", daemon=True).start()
    except Exception:
        pass
    return server


def _serve(server) -> int:
    url = f"http://127.0.0.1:{PORT}/"
    print(f"LiveCG Studio v{VERSION}  {url}  (종료: 화면의 [종료] 버튼 또는 Ctrl+C)")
    # v1.6.7: Windows exe 로 실행되면 시작 시 백그라운드로 바탕화면 바로가기를 자동 생성·갱신
    try:
        start_auto_shortcut_thread()
    except Exception:
        pass
    if os.environ.get("PHOTOSHOP_NO_BROWSER") != "1":
        threading.Timer(0.4, lambda: open_app_window(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


def main() -> int:
    url = f"http://127.0.0.1:{PORT}/"
    try:
        return _serve(make_server(PORT))
    except OSError:
        pass
    # 이미 실행 중. 버전이 다르면 옛 버전을 종료시키고 새 버전이 넘겨받는다.
    # (예전에는 여기서 그냥 꺼져서 새 exe를 눌러도 옛 화면이 떴다.)
    info = fetch_running_info(PORT)
    if info and str(info.get("version")) != VERSION:
        print(f"옛 버전 v{info.get('version')}이 실행 중이라 종료하고 "
              f"v{VERSION}로 넘겨받습니다.")
        if not request_shutdown(PORT):
            kill_old_photoshop(PORT)
        for _ in range(20):
            time.sleep(0.5)
            try:
                return _serve(make_server(PORT))
            except OSError:
                continue
        print("옛 버전을 종료하지 못했습니다. 작업 관리자에서 LiveCG Studio(PhotoShop.exe)를 "
              "종료한 뒤 다시 실행해 주세요.")
        return 1
    # 같은 버전이 이미 열려 있음: 주인 창이 살아 있으면 새 창을 열지 않는다.
    if should_open_window(fetch_owner_alive(PORT)):
        open_app_window(url)
    else:
        print("LiveCG Studio 창이 이미 열려 있습니다. 그 창을 사용하세요.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
