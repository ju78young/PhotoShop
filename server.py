"""PhotoShop - 방송용 이미지 편집기 (누끼/변환/여권사진/뉴스·예능 자막).

실행 파일 하나로 열리는 방식. 표준 라이브러리만 쓴다.
화면은 엣지/크롬 앱 창(주소창·탭 없는 전용 창)으로 열고, 이미지 처리와
AI 누끼는 그 안의 캔버스/WebGPU에서 하므로 별도 설치가 필요 없다.
(완전 네이티브로 다시 만들면 캔버스·AI 모델·폰트를 전부 새로 짜야 해
기능이 깨질 위험이 커서, 화면 엔진만 빌려 쓰는 이 방식을 유지한다.)

자동 업데이트: GitHub 릴리즈를 확인해 새 zip을 받아 두고, 재시작 때
작은 스크립트가 exe를 교체한 뒤 다시 켠다 (Play-Recoder와 같은 방식).
새 exe를 실행했는데 옛 버전 서버가 살아 있으면(버전이 다르면) 옛
프로세스를 종료시키고 새 버전이 자리를 넘겨받는다. 옛날에는 이때 새
exe가 그냥 꺼져서 화면이 옛 버전(v1.0.0 등)으로 남아 있었다.

창은 하나만 주인으로 인정한다(Play-Recoder와 같은 보호). exe를 또 눌러도
주인 창이 살아 있으면 새 탭을 열지 않고, 주소로 새 창을 열면 화면이
막히며 [이 창에서 사용하기]로 넘겨받을 수 있다.
"""
import datetime
import email.utils
import hashlib
import ipaddress
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import zipfile
import webbrowser
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

VERSION = "1.5.0"
PORT = 8791

UPDATE_API_URL = os.environ.get(
    "PHOTOSHOP_UPDATE_API_URL",
    "https://api.github.com/repos/ju78young/PhotoShop/releases/latest")
UPDATE_PAGE_URL = "https://github.com/ju78young/PhotoShop/releases/latest"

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


def _host_is_public(host: str) -> bool:
    if not host or host.lower() in ("localhost",):
        return False
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError:
        return False
    if not infos:
        return False
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0])
        except ValueError:
            return False
        if not ip.is_global:
            return False
    return True


class _SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        host = urllib.parse.urlparse(newurl).hostname
        if not _host_is_public(host or ""):
            raise urllib.error.URLError("내부망 주소로는 이동할 수 없습니다")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_url(url: str, max_bytes: int = 25 * 1024 * 1024):
    """공개 웹 주소만 받아 온다. (바이트, content-type, 최종 주소) 반환."""
    parsed = urllib.parse.urlparse(url or "")
    if parsed.scheme not in ("http", "https") or not _host_is_public(parsed.hostname or ""):
        raise ValueError("공개 웹 주소(http/https)만 가져올 수 있습니다")
    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PhotoShop/1.1",
        "Accept": "image/*,text/html;q=0.9,*/*;q=0.5",
    })
    opener = urllib.request.build_opener(_SafeRedirect())
    with opener.open(req, timeout=30) as resp:
        data = resp.read(max_bytes + 1)
        if len(data) > max_bytes:
            raise ValueError("파일이 너무 큽니다")
        ctype = (resp.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        return data, ctype, resp.geturl()



# ---------- 방송송출 모드 (덱링크 Fill/Key 문자발생기) ----------
# 장면(자막)을 투명 프레임으로 받아 Video(Fill)와 Key(알파)를
# 덱링크 SDI 두 포트로 따로 내보낸다. 스위처 DSK에 Fill/Key로 물리면
# 토네이도 같은 문자발생기로 쓸 수 있다. 덱링크 포함 ffmpeg 빌드와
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


def find_ffmpeg(user_path: str = "") -> str:
    """사용자 지정 → 앱 폴더 → PATH 순서로 ffmpeg를 찾는다."""
    candidates = []
    if user_path:
        p = Path(user_path).expanduser()
        if p.is_dir():
            candidates += [p / "ffmpeg.exe", p / "ffmpeg", p / "bin" / "ffmpeg.exe"]
        else:
            candidates.append(p)
    base = resource_dir()
    candidates += [base / "ffmpeg.exe", base / "ffmpeg",
                   Path(__file__).resolve().parent / "ffmpeg.exe"]
    for c in candidates:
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


class CgOutput:
    """투명 CG 프레임을 덱링크 Fill/Key 두 포트로 계속 내보낸다."""

    def __init__(self):
        self.proc = None
        self.thread = None
        self.lock = threading.Lock()
        self.frame = bytes(CG_W * CG_H * 4)   # 투명
        self.pending = None                    # 페이드 뒤 바꿀 프레임
        self.fade_total = 0.0
        self.fade_start = 0.0
        self.frames = 0
        self.error = ""
        self.fill = ""
        self.key = ""
        self.fmt = "1080i59.94"
        self.ffmpeg = ""
        self._run = False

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
        cmd = [ffmpeg, "-hide_banner", "-loglevel", "error",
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
              invert=False, shaped=True):
        self.stop()
        if fmt_name not in CG_FORMATS:
            return False, "지원하지 않는 방송 포맷입니다"
        if not fill or not key:
            return False, "Fill 포트와 Key 포트를 모두 고르세요"
        if fill == key and fill != "__test__":
            return False, "Fill과 Key는 서로 다른 덱링크 포트여야 합니다"
        cmd = self.build_cmd(ffmpeg, fill, key, fmt_name, invert, shaped)
        try:
            proc = subprocess.Popen(cmd, stdin=subprocess.PIPE,
                                    stdout=subprocess.DEVNULL,
                                    stderr=subprocess.PIPE)
        except Exception as exc:
            return False, f"ffmpeg 실행 실패: {exc}"
        with self.lock:
            self.proc = proc
            self.fill, self.key, self.fmt, self.ffmpeg = fill, key, fmt_name, ffmpeg
            self.error = ""
            self.frames = 0
            self._run = True
        threading.Thread(target=self._watch, args=(proc,), daemon=True).start()
        self.thread = threading.Thread(target=self._feed, daemon=True,
                                       name="cg-feed")
        self.thread.start()
        end = time.time() + 0.9
        while time.time() < end and proc.poll() is None:
            time.sleep(0.05)
        if proc.poll() is not None:
            reason = (self.error or "").strip().splitlines()
            self.stop()
            return False, ("덱링크 출력 시작 실패: "
                           + (reason[-1] if reason else "장치·포맷을 확인하세요"))
        return True, f"방송송출 시작: Fill={fill} / Key={key} / {fmt_name}"

    def _watch(self, proc):
        try:
            for line in proc.stderr:
                text = line.decode("utf-8", "replace").strip()
                if text:
                    self.error = text
        except Exception:
            pass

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
                if self.pending is not None:
                    # 앞 절반: 지금 화면 페이드아웃, 뒤 절반: 새 화면 페이드인
                    if t < 0.5:
                        return scale_alpha(self.frame, 1 - t * 2)
                    return scale_alpha(self.pending, (t - 0.5) * 2)
                return scale_alpha(self.frame, 1 - t)
            return self.frame

    def _feed(self):
        fmt = CG_FORMATS[self.fmt]
        num, den = (int(x) for x in fmt["fps"].split("/"))
        interval = den / num
        next_t = time.monotonic()
        proc = self.proc
        while self._run and proc and proc.poll() is None:
            frame = self._current_frame(time.monotonic())
            try:
                proc.stdin.write(frame)
                proc.stdin.flush()
            except (BrokenPipeError, OSError, ValueError, AttributeError):
                break
            self.frames += 1
            next_t += interval
            delay = next_t - time.monotonic()
            if delay > 0:
                time.sleep(delay)
            elif delay < -0.5:
                next_t = time.monotonic()

    def set_frame(self, frame: bytes, fade_ms: int = 0):
        if len(frame) != CG_W * CG_H * 4:
            return False, f"프레임 크기가 다릅니다 ({len(frame)}바이트)"
        with self.lock:
            if fade_ms and fade_ms > 0:
                self.pending = bytes(frame)
                self.fade_total = fade_ms / 1000.0
                self.fade_start = time.monotonic()
            else:
                self.frame = bytes(frame)
                self.pending = None
                self.fade_total = 0.0
        return True, "송출 화면을 바꿨습니다"

    def clear(self, fade_ms: int = 0):
        return self.set_frame(bytes(CG_W * CG_H * 4), fade_ms)

    def stop(self):
        self._run = False
        proc, self.proc = self.proc, None
        if proc:
            try:
                if proc.stdin:
                    proc.stdin.close()
            except Exception:
                pass
            try:
                proc.terminate()
                proc.wait(timeout=2)
            except Exception:
                proc.kill()
        if self.thread and self.thread.is_alive():
            self.thread.join(timeout=2)
        self.thread = None

    def status(self):
        running = bool(self.proc and self.proc.poll() is None)
        return {"running": running, "fill": self.fill, "key": self.key,
                "format": self.fmt, "frames": self.frames,
                "error": self.error, "ffmpeg": self.ffmpeg}


CG = CgOutput()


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


def font_cache_dir() -> Path:
    base = os.environ.get("PHOTOSHOP_DATA") or os.environ.get("APPDATA")
    root = Path(base) / "PhotoShop" if base else Path.home() / ".photoshop"
    return root / "fonts"


def get_font_bytes(name: str):
    if name not in FONT_SOURCES:
        return None
    local = STATIC_DIR / "fonts" / name
    if local.exists():
        return local.read_bytes()
    cached = font_cache_dir() / name
    if cached.exists():
        return cached.read_bytes()
    data, _ctype, _final = fetch_url(FONT_SOURCES[name], max_bytes=4 * 1024 * 1024)
    try:
        cached.parent.mkdir(parents=True, exist_ok=True)
        cached.write_bytes(data)
    except OSError:
        pass
    return data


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


def pick_update_asset(assets):
    zips = [a for a in (assets or [])
            if str(a.get("name", "")).lower().endswith(".zip")
            and a.get("browser_download_url")]
    for a in zips:
        if a["name"].lower() == "photoshop-windows.zip":
            return a
    return zips[0] if zips else None


class Updater:
    """GitHub 릴리즈 확인 -> zip 다운로드 -> 재시작 때 exe 교체."""

    def __init__(self, base=None, current=None, api_url=None):
        self.base = Path(base) if base else app_base_dir()
        self.current = current or VERSION
        self.api_url = api_url or UPDATE_API_URL
        self.lock = threading.Lock()
        self.state = "idle"  # idle/checking/available/downloading/ready/error
        self.latest = ""
        self.release_url = UPDATE_PAGE_URL
        self.asset = None
        self.progress = 0
        self.message = ""
        self.error = ""
        self.checked_at = 0.0
        self.script = None

    def status(self):
        with self.lock:
            return {
                "ok": True, "current": self.current, "latest": self.latest,
                "update_available": bool(
                    self.latest and version_newer(self.latest, self.current)),
                "state": self.state, "progress": self.progress,
                "message": self.message, "error": self.error,
                "release_url": self.release_url,
                "asset_name": (self.asset or {}).get("name", ""),
                "checked_at": self.checked_at,
            }

    def _set(self, **kw):
        with self.lock:
            for k, v in kw.items():
                setattr(self, k, v)

    def ensure_checked(self):
        if self.state in ("checking", "downloading", "ready"):
            return
        if time.time() - self.checked_at >= 600:
            self.check_async()

    def check_async(self, force=False):
        with self.lock:
            if self.state in ("checking", "downloading"):
                return
            if not force and time.time() - self.checked_at < 600:
                return
            self.state = "checking"
            self.error = ""
            self.message = "업데이트 확인 중…"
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
            asset = pick_update_asset(data.get("assets"))
            avail = version_newer(tag, self.current)
            self._set(
                latest=tag, release_url=data.get("html_url") or UPDATE_PAGE_URL,
                asset=asset, checked_at=time.time(), error="",
                state="available" if avail else "idle",
                message=(f"새 버전 v{tag}가 나왔어요." if avail
                         else f"최신 버전입니다 (v{self.current})."))
        except Exception as e:
            self._set(state="error", checked_at=time.time(),
                      error=f"업데이트 확인 실패: {e}",
                      message="업데이트를 확인하지 못했습니다. 인터넷 연결을 확인해 주세요.")

    def apply_async(self):
        with self.lock:
            if self.state == "downloading":
                return False, "이미 업데이트를 받고 있습니다."
            if self.state == "ready":
                return True, "업데이트 준비가 끝났습니다. 재시작하면 교체됩니다."
            if not (self.latest and version_newer(self.latest, self.current)):
                return False, "새 버전이 없습니다. 먼저 업데이트 확인을 눌러 주세요."
            if not self.asset:
                return False, "업데이트 파일을 찾지 못했습니다. 잠시 뒤 다시 눌러 주세요."
            self.state = "downloading"
            self.progress = 0
            self.error = ""
            self.message = f"v{self.latest} 받는 중…"
        threading.Thread(target=self._download, daemon=True).start()
        return True, self.message

    def _download(self):
        try:
            work = self.base / ".update"
            extracted = work / "extracted"
            shutil.rmtree(work, ignore_errors=True)
            extracted.mkdir(parents=True)
            zip_path = work / "update.zip"
            url = self.asset["browser_download_url"]
            total = int(self.asset.get("size") or 0)
            digest = hashlib.sha256()
            got = 0
            with self._open(url, timeout=60) as r, open(zip_path, "wb") as f:
                total = total or int(r.headers.get("Content-Length") or 0)
                while True:
                    chunk = r.read(262144)
                    if not chunk:
                        break
                    f.write(chunk)
                    digest.update(chunk)
                    got += len(chunk)
                    if total:
                        self._set(progress=min(99, int(got / total * 100)))
            want = str(self.asset.get("digest") or "")
            if want.startswith("sha256:") and digest.hexdigest() != want[7:]:
                raise ValueError("받은 파일이 릴리즈와 다릅니다(해시 불일치). 다시 시도해 주세요.")
            if total and got != total:
                raise ValueError("다운로드가 중간에 끊겼습니다. 다시 시도해 주세요.")
            src = self._extract(zip_path, extracted)
            # 사용자가 넣어 둔 덱링크용 ffmpeg는 업데이트로 덮지 않는다
            for name in ("ffmpeg.exe", "ffprobe.exe", "ffmpeg", "ffprobe"):
                p = src / name
                if p.exists():
                    p.unlink()
            if not any((src / n).exists() for n in ("PhotoShop.exe", "server.py")):
                raise ValueError("받은 업데이트 파일이 올바르지 않습니다. 다시 시도해 주세요.")
            script = self._write_updater_script(work, src)
            self._set(state="ready", progress=100, script=script,
                      message=(f"v{self.latest} 다운로드 완료. "
                               "재시작하면 새 버전으로 교체됩니다."))
        except Exception as e:
            self._set(state="error", error=str(e), message=f"업데이트 실패: {e}")

    def _extract(self, zip_path, dest):
        with zipfile.ZipFile(zip_path) as z:
            infos = z.infolist()
            if len(infos) > 5000 or sum(i.file_size for i in infos) > 2_000_000_000:
                raise ValueError("zip이 너무 큽니다.")
            dest_resolved = dest.resolve()
            for info in infos:
                target = (dest / info.filename).resolve()
                if dest_resolved != target and dest_resolved not in target.parents:
                    raise ValueError("zip 안에 잘못된 경로가 있습니다.")
            z.extractall(dest)
        entries = [p for p in dest.iterdir() if p.name != "__MACOSX"]
        if len(entries) == 1 and entries[0].is_dir():
            return entries[0]
        return dest

    def _relaunch_cmd(self):
        if getattr(sys, "frozen", False):
            return [str(Path(sys.executable).resolve())]
        return [sys.executable, str(self.base / "server.py")]

    def _write_updater_script(self, work, src, os_name=None):
        pid = os.getpid()
        log = work / "update.log"
        cmd = self._relaunch_cmd()
        if (os_name or os.name) == "nt":
            script = work / "apply-update.ps1"
            def q(x):
                return "'" + str(x).replace("'", "''") + "'"
            is_exe = len(cmd) == 1
            exe_check = f"Test-Path -LiteralPath {q(cmd[0])}" if is_exe else "$false"
            ps = f"""$ErrorActionPreference = 'Continue'
$log = {q(log)}
$src = {q(src)}
$base = {q(self.base)}
function Log($m) {{ "[$(Get-Date -Format o)] $m" | Out-File -Append -Encoding utf8 $log }}
Log "update start (old pid {pid})"
$tries = 0
while ((Get-Process -Id {pid} -ErrorAction SilentlyContinue) -and $tries -lt 30) {{
  Start-Sleep -Milliseconds 500
  $tries++
}}
if (Get-Process -Id {pid} -ErrorAction SilentlyContinue) {{
  Stop-Process -Id {pid} -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
}}
Get-Process -Name 'PhotoShop' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
$p = Join-Path $base 'PhotoShop.exe'
if (Test-Path -LiteralPath $p) {{
  $moved = $false
  for ($i = 0; $i -lt 40 -and -not $moved; $i++) {{
    try {{ Rename-Item -LiteralPath $p -NewName 'PhotoShop.exe.old' -Force -ErrorAction Stop; $moved = $true }}
    catch {{ Start-Sleep -Milliseconds 500 }}
  }}
  Log "rename PhotoShop.exe moved=$moved"
}}
$rc = 8
for ($attempt = 0; $attempt -lt 4 -and $rc -ge 8; $attempt++) {{
  if ($attempt -gt 0) {{ Start-Sleep -Seconds 2 }}
  & robocopy $src $base /E /R:3 /W:1 /XD .update __pycache__ >> $log 2>&1
  $rc = $LASTEXITCODE
}}
Log "robocopy rc=$rc"
if ($rc -ge 8) {{
  if ((-not (Test-Path -LiteralPath $p)) -and (Test-Path -LiteralPath "$p.old")) {{
    Move-Item -LiteralPath "$p.old" -Destination $p -Force -ErrorAction SilentlyContinue
  }}
  Log 'copy failed -> restored old version'
}} else {{
  Remove-Item -LiteralPath "$p.old" -Force -ErrorAction SilentlyContinue
  Log 'copy ok'
}}
$started = $false
for ($try = 0; $try -lt 3 -and -not $started; $try++) {{
  if ({exe_check}) {{
    $env:PYINSTALLER_RESET_ENVIRONMENT = '1'
    Start-Process -FilePath {q(cmd[0])} -WorkingDirectory $base
    Start-Sleep -Seconds 3
    if (Get-Process -Name 'PhotoShop' -ErrorAction SilentlyContinue) {{ $started = $true }}
    else {{ Log "relaunch try=$try exited early" }}
  }} else {{
    $env:PYINSTALLER_RESET_ENVIRONMENT = '1'
    Start-Process -FilePath {q(cmd[0])}{(" -ArgumentList @(" + ", ".join(q(c) for c in cmd[1:]) + ")") if len(cmd) > 1 else ""} -WorkingDirectory $base
    $started = $true
  }}
}}
Log "relaunch started=$started"
"""
            script.write_bytes(b"\xef\xbb\xbf" + ps.encode("utf-8"))
        else:
            script = work / "apply-update.sh"
            start = " ".join(f'"{c}"' for c in cmd)
            script.write_text(
                "#!/bin/sh\n"
                "i=0\n"
                f"while kill -0 {pid} 2>/dev/null && [ $i -lt 30 ]; do sleep 0.5; i=$((i+1)); done\n"
                f'cp -R "{src}/." "{self.base}/" >> "{log}" 2>&1\n'
                f'cd "{self.base}" && nohup {start} >> "{log}" 2>&1 &\n',
                encoding="utf-8")
            script.chmod(0o755)
        return script

    def restart(self):
        with self.lock:
            if self.state != "ready" or not self.script:
                return False, "먼저 업데이트를 받아 주세요."
            script = self.script
            self.state = "restarting"
            self.message = "재시작하면서 새 버전으로 교체합니다…"
        ok, err = self._launch_updater(script)
        if not ok:
            self._set(state="ready", error=err)
            return False, f"재시작을 시작하지 못했습니다: {err}"
        return True, self.message

    def _launch_updater(self, script):
        devnull = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL,
                   "stderr": subprocess.DEVNULL}
        if os.name == "nt":
            flags = (getattr(subprocess, "CREATE_NEW_CONSOLE", 0)
                     | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
            attempts = [
                (["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass",
                  "-WindowStyle", "Hidden", "-File", str(script)],
                 dict(creationflags=flags, close_fds=True)),
                (["cmd", "/c", "start", "", "powershell", "-NoProfile",
                  "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
                  "-File", str(script)], {}),
            ]
        else:
            attempts = [(["/bin/sh", str(script)], dict(start_new_session=True))]
        last = None
        for cmd, extra in attempts:
            try:
                subprocess.Popen(cmd, cwd=str(self.base), **devnull, **extra)
                return True, ""
            except Exception as e:
                last = e
        return False, str(last)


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


def kill_old_photoshop(port: int = PORT) -> bool:
    """포트를 잡고 있는 옛 PhotoShop.exe만 종료한다 (다른 프로그램은 안 건드림)."""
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
        if _process_image_name(pid).lower() != "photoshop.exe":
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
            headers={"Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status == 200
    except Exception:
        return False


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
            subprocess.Popen(
                [browser, f"--app={url}", "--start-maximized", "--window-size=1920,1040"],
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
def desktop_dir(env=None, home=None) -> Path:
    env = os.environ if env is None else env
    home = Path.home() if home is None else Path(home)
    for key in ("USERPROFILE",):
        base = env.get(key)
        if base:
            for cand in (Path(base) / "Desktop", Path(base) / "OneDrive" / "Desktop",
                         Path(base) / "바탕 화면"):
                if cand.exists():
                    return cand
            return Path(base) / "Desktop"
    return home / "Desktop"


def shortcut_target(executable=None, frozen=None):
    """바로가기가 가리킬 실행 파일. exe로 빌드됐으면 그 exe."""
    exe = executable or sys.executable
    is_frozen = bool(getattr(sys, "_MEIPASS", None)) if frozen is None else frozen
    return exe, is_frozen


def create_desktop_shortcut(desktop=None, executable=None, frozen=None, runner=None):
    """바탕화면에 PhotoShop 바로가기(.lnk)를 만든다.

    윈도우에서는 PowerShell의 WScript.Shell로 진짜 .lnk를 만들고,
    실패하면 .url 바로가기로 대신한다. 반환: (ok, message, path)
    """
    desk = Path(desktop) if desktop else desktop_dir()
    try:
        desk.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        return False, f"바탕화면 폴더를 찾지 못했습니다: {exc}", ""
    exe, is_frozen = shortcut_target(executable, frozen)
    lnk = desk / "PhotoShop.lnk"
    if os.name == "nt" or runner is not None:
        # 작은따옴표 이스케이프 (PowerShell)
        def q(v):
            return "'" + str(v).replace("'", "''") + "'"
        args = "" if is_frozen else q(str(Path(__file__).resolve()))
        script = (
            "$s=(New-Object -ComObject WScript.Shell).CreateShortcut(" + q(lnk) + ");"
            "$s.TargetPath=" + q(exe) + ";"
            + ("$s.Arguments=" + args + ";" if args else "")
            + "$s.WorkingDirectory=" + q(Path(exe).parent) + ";"
            "$s.Description='PhotoShop - 방송용 이미지 편집기';"
            "$s.IconLocation=" + q(exe) + ";"
            "$s.Save()"
        )
        run = runner or (lambda cmd: subprocess.run(
            cmd, capture_output=True, text=True, timeout=20))
        try:
            result = run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass",
                          "-Command", script])
            if getattr(result, "returncode", 1) == 0 and lnk.exists():
                return True, "바탕화면에 PhotoShop 바로가기를 만들었습니다", str(lnk)
        except Exception:
            pass
    # 대체: .url 바로가기 (윈도우가 아니거나 .lnk 생성 실패 시)
    url_file = desk / "PhotoShop.url"
    try:
        url_file.write_text(
            "[InternetShortcut]\r\nURL=http://127.0.0.1:%d/\r\n" % PORT,
            encoding="utf-8")
    except OSError as exc:
        return False, f"바로가기를 만들지 못했습니다: {exc}", ""
    if os.name == "nt":
        return True, "바탕화면에 PhotoShop 바로가기를 만들었습니다", str(url_file)
    return True, "바탕화면에 PhotoShop 바로가기를 만들었습니다", str(url_file)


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
    # 같은 이름이 있으면 덮어쓰지 않고 (1), (2)를 붙인다
    if target.exists():
        stem, suffix = target.stem, target.suffix
        for i in range(1, 1000):
            cand = folder / f"{stem} ({i}){suffix}"
            if not cand.exists():
                target = cand
                break
    try:
        target.write_bytes(data)
    except OSError as exc:
        return False, f"저장하지 못했습니다: {target} ({exc})", ""
    return True, f"저장했습니다: {target}", str(target)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC_DIR), **kwargs)

    @property
    def owner(self) -> WindowOwner:
        return self.server.owner

    @property
    def updater(self) -> Updater:
        return getattr(self.server, "updater", UPDATER)

    def _schedule_shutdown(self):
        def _stop():
            try:
                CG.stop()
            except Exception:
                pass
            self.server.shutdown()
        threading.Timer(0.3, _stop).start()

    def _send_json(self, data: dict, status: int = 200):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path in ("/api/health", "/api/version"):
            self._send_json({"ok": True, "app": "PhotoShop", "version": VERSION})
            return
        if self.path == "/api/update/status":
            self.updater.ensure_checked()
            self._send_json(self.updater.status())
            return
        if self.path == "/api/save-dir":
            self._send_json({"ok": True, "dir": str(default_save_dir())})
            return
        if self.path == "/api/clock":
            epoch, source = naver_clock_epoch()
            self._send_json({"ok": True, "epoch_ms": epoch, "source": source})
            return
        if self.path == "/api/cg/status":
            self._send_json({"ok": True, **CG.status()})
            return
        if self.path == "/api/window/status":
            self._send_json({"ok": True, "owner_alive": self.owner.owner_alive()})
            return
        if self.path.startswith("/fonts/"):
            name = Path(urllib.parse.urlparse(self.path).path).name
            try:
                data = get_font_bytes(name)
            except Exception:
                data = None
            if data is None:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "font/woff2")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "public, max-age=31536000")
            self.end_headers()
            self.wfile.write(data)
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
        if self.path == "/":
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self):
        if self.path not in (
            "/api/window/claim",
            "/api/window/heartbeat",
            "/api/window/release",
            "/api/webpage",
            "/api/cg/devices", "/api/cg/start", "/api/cg/stop",
            "/api/cg/clear",
            "/api/update/check", "/api/update/apply", "/api/update/restart",
            "/api/shutdown", "/api/shortcut",
        ) and not self.path.startswith(("/api/cg/frame", "/api/save?")):
            self.send_error(404)
            return
        if self.path.startswith("/api/save?"):
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            length = int(self.headers.get("Content-Length") or 0)
            data = self.rfile.read(length) if length else b""
            ok, msg, path = save_file_to_dir(
                data, (qs.get("name") or ["image.png"])[0],
                (qs.get("dir") or [""])[0])
            self._send_json({"ok": ok, "message": msg, "path": path},
                            status=200 if ok else 500)
            return
        if self.path.startswith("/api/cg/frame"):
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            try:
                fade = int((qs.get("fade") or ["0"])[0])
            except ValueError:
                fade = 0
            length = int(self.headers.get("Content-Length") or 0)
            frame = self.rfile.read(length) if length else b""
            ok, msg = CG.set_frame(frame, fade_ms=max(0, min(fade, 5000)))
            self._send_json({"ok": ok, "message": msg, **CG.status()},
                            status=200 if ok else 400)
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
            data = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
        except (ValueError, UnicodeDecodeError):
            data = {}
        if self.path == "/api/shortcut":
            ok, msg, path = create_desktop_shortcut()
            self._send_json({"ok": ok, "message": msg, "path": path},
                            status=200 if ok else 500)
            return
        if self.path == "/api/shutdown":
            self._send_json({"ok": True, "message": "PhotoShop을 종료합니다."})
            self._schedule_shutdown()
            return
        if self.path.startswith("/api/update/"):
            if CG.status()["running"] and self.path != "/api/update/check":
                self._send_json({**self.updater.status(), "ok": False,
                                 "message": "방송송출 중에는 업데이트할 수 없습니다. 송출을 멈춘 뒤 다시 눌러 주세요."})
                return
            if self.path == "/api/update/check":
                self.updater.check_async(force=True)
                self._send_json({**self.updater.status(), "ok": True})
            elif self.path == "/api/update/apply":
                ok, msg = self.updater.apply_async()
                self._send_json({**self.updater.status(), "ok": ok, "message": msg})
            else:
                ok, msg = self.updater.restart()
                self._send_json({**self.updater.status(), "ok": ok, "message": msg})
                if ok:
                    self._schedule_shutdown()
            return
        if self.path.startswith("/api/cg/"):
            if not isinstance(data, dict):
                data = {}
            if self.path == "/api/cg/devices":
                ffmpeg = find_ffmpeg(str(data.get("ffmpeg") or ""))
                self._send_json({"ok": True, **decklink_info(ffmpeg)})
            elif self.path == "/api/cg/start":
                ffmpeg = find_ffmpeg(str(data.get("ffmpeg") or ""))
                ok, msg = CG.start(
                    ffmpeg, str(data.get("fill") or ""), str(data.get("key") or ""),
                    str(data.get("format") or "1080i59.94"),
                    invert=bool(data.get("invert")), shaped=bool(data.get("shaped", True)))
                self._send_json({"ok": ok, "message": msg, **CG.status()},
                                status=200 if ok else 400)
            elif self.path == "/api/cg/stop":
                CG.stop()
                self._send_json({"ok": True, "message": "방송송출을 껐습니다", **CG.status()})
            elif self.path == "/api/cg/clear":
                ok, msg = CG.clear(fade_ms=int(data.get("fade") or 0))
                self._send_json({"ok": ok, "message": "화면을 비웠습니다 (투명)", **CG.status()})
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


def make_server(port: int = PORT) -> ThreadingHTTPServer:
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.owner = WindowOwner()
    server.updater = UPDATER
    return server


def _serve(server) -> int:
    url = f"http://127.0.0.1:{PORT}/"
    print(f"PhotoShop v{VERSION}  {url}  (종료: 화면의 [종료] 버튼 또는 Ctrl+C)")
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
        print("옛 버전을 종료하지 못했습니다. 작업 관리자에서 PhotoShop을 "
              "종료한 뒤 다시 실행해 주세요.")
        return 1
    # 같은 버전이 이미 열려 있음: 주인 창이 살아 있으면 새 창을 열지 않는다.
    if should_open_window(fetch_owner_alive(PORT)):
        open_app_window(url)
    else:
        print("PhotoShop 창이 이미 열려 있습니다. 그 창을 사용하세요.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
