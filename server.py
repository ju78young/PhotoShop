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
import base64
import io
import urllib.parse
import urllib.request
import uuid
import xml.etree.ElementTree as ET
import zipfile
import webbrowser
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

VERSION = "1.6.5"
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
        self.fade_total = 0.0
        self.fade_start = 0.0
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
              invert=False, shaped=True):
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
            return True, f"방송송출 시작: Fill={fill} / Key={key} / {fmt_name}"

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
                # 앞 절반: 지금 화면 페이드아웃, 뒤 절반: 새 화면 페이드인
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

    def set_frame(self, frame: bytes, fade_ms: int = 0):
        if len(frame) != CG_W * CG_H * 4:
            return False, f"프레임 크기가 다릅니다 ({len(frame)}바이트)"
        with self.lock:
            if fade_ms and fade_ms > 0:
                # v1.6.3: 페이드 도중 새 프레임이 들어오면 지금 보이는 중간 프레임을
                #          새 출발점으로 삼아 최신 목표로 매끄럽게 이어 전환한다.
                if self.fade_total > 0:
                    self.frame = self._effective_frame_locked(time.monotonic())
                    self.pending = None
                    self.fade_total = 0.0
                data = bytes(frame)
                self.pending = data
                self.fade_total = fade_ms / 1000.0
                self.fade_start = time.monotonic()      # 전처리 뒤부터 페이드 시간을 센다
            else:
                self.frame = bytes(frame)
                self.pending = None
                self.fade_total = 0.0
        return True, "송출 화면을 바꿨습니다"

    def clear(self, fade_ms: int = 0):
        return self.set_frame(self._blank(), fade_ms)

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


LOGO_EXTS = (".png", ".gif", ".jpg", ".jpeg", ".webp", ".webm", ".mp4", ".mov")
LOGO_VIDEO_EXTS = (".webm", ".mp4", ".mov")
LOGO_MAX_BYTES = 60 * 1024 * 1024


def logo_cache_dir() -> Path:
    return data_root_dir() / "logos"


def save_logo_image(name: str, data: bytes):
    """뉴스자막·상시 로고(PNG/GIF/JPG/WEBP/영상 WEBM·MP4·MOV)를 데이터 logos 폴더에 저장한다."""
    raw_name = Path(str(name or "logo.png")).name
    ext = Path(raw_name).suffix.lower()
    if ext not in LOGO_EXTS:
        raise ValueError("PNG · GIF · JPG · WEBP · WEBM · MP4 · MOV 만 올릴 수 있습니다")
    if not data:
        raise ValueError("빈 파일입니다")
    is_video = ext in LOGO_VIDEO_EXTS
    limit = LOGO_MAX_BYTES if is_video else 20 * 1024 * 1024
    if len(data) > limit:
        raise ValueError("로고 파일이 너무 큽니다 (최대 %dMB)" % (limit // (1024 * 1024)))
    head = data[:24]
    if ext == ".png" and head[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("PNG 파일이 아닙니다")
    if ext == ".gif" and head[:6] not in (b"GIF87a", b"GIF89a"):
        raise ValueError("GIF 파일이 아닙니다")
    if ext in (".jpg", ".jpeg") and head[:3] != b"\xff\xd8\xff":
        raise ValueError("JPG 파일이 아닙니다")
    if ext == ".webp" and not (head[:4] == b"RIFF" and head[8:12] == b"WEBP"):
        raise ValueError("WEBP 파일이 아닙니다")
    if ext == ".webm" and head[:4] != b"\x1a\x45\xdf\xa3":
        raise ValueError("WEBM(EBML) 파일이 아닙니다")
    if ext in (".mp4", ".mov"):
        # ISO BMFF: 4~8바이트에 ftyp / moov / mdat / wide / free / skip
        tag = head[4:8]
        if tag not in (b"ftyp", b"moov", b"mdat", b"wide", b"free", b"skip", b"pnot"):
            raise ValueError(("MOV" if ext == ".mov" else "MP4") + " 영상 파일이 아닙니다")
    d = logo_cache_dir()
    d.mkdir(parents=True, exist_ok=True)
    stem = re.sub(r"[^\w가-힣.\-()]+", "_", Path(raw_name).stem).strip(" .") or "logo"
    fname = stem + "_" + uuid.uuid4().hex[:8] + ext
    (d / fname).write_bytes(data)
    return {"file": fname, "url": "/logos/" + urllib.parse.quote(fname),
            "gif": ext == ".gif", "video": is_video, "size": len(data), "name": raw_name}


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


def pick_update_asset(assets):
    """업데이트 자산 선택: 포터블 ZIP(PhotoShop-windows.zip) 우선, 없으면 단일 PhotoShop.exe."""
    items = [a for a in (assets or []) if a.get("browser_download_url")]
    zips = [a for a in items if str(a.get("name", "")).lower().endswith(".zip")]
    for a in zips:
        if a["name"].lower() == "photoshop-windows.zip":
            return a
    if zips:
        return zips[0]
    for a in items:
        if str(a.get("name", "")).lower() == "photoshop.exe":
            return a
    exes = [a for a in items if str(a.get("name", "")).lower().endswith(".exe")]
    return exes[0] if exes else None


class Updater:
    """GitHub 릴리즈 확인 -> zip/exe 다운로드 -> 준비 -> 재시작 때 exe 교체.

    v1.6.4: 다운로드 뒤 '감감무소식'이 되지 않도록 단계마다 로그를 남기고,
    교체 스크립트를 CREATE_NO_WINDOW/DETACHED_PROCESS 로 분리 실행한 뒤
    현재 프로세스는 서버를 내리고 확실하게 종료한다. ZIP(PhotoShop-windows.zip)
    과 단일 PhotoShop.exe 자산 둘 다 지원한다.
    """

    def __init__(self, base=None, current=None, api_url=None):
        self.base = Path(base) if base else app_base_dir()
        self.current = current or VERSION
        self.api_url = api_url or UPDATE_API_URL
        self.lock = threading.Lock()
        self.state = "idle"  # idle/checking/available/downloading/ready/restarting/error
        self.latest = ""
        self.release_url = UPDATE_PAGE_URL
        self.asset = None
        self.progress = 0
        self.message = ""
        self.error = ""
        self.checked_at = 0.0
        self.script = None
        self.logs = []
        self.work = self.base / ".update"

    # ---------- 로그 ----------
    def _log(self, msg):
        line = time.strftime("%H:%M:%S") + " " + str(msg)
        with self.lock:
            if not hasattr(self, "logs") or self.logs is None:
                self.logs = []
            self.logs.append(line)
            if len(self.logs) > 60:
                self.logs = self.logs[-60:]
        try:
            self.work.mkdir(parents=True, exist_ok=True)
            with open(self.work / "update.log", "a", encoding="utf-8") as f:
                f.write(time.strftime("%Y-%m-%d ") + line + "\n")
        except Exception:
            pass

    def log_text(self, limit=14):
        with self.lock:
            return list((self.logs or [])[-limit:])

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
                "log": list((self.logs or [])[-14:]),
            }

    def _set(self, **kw):
        with self.lock:
            for k, v in kw.items():
                setattr(self, k, v)

    def ensure_checked(self):
        if self.state in ("checking", "downloading", "ready", "restarting"):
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
            asset = pick_update_asset(data.get("assets"))
            avail = version_newer(tag, self.current)
            self._set(
                latest=tag, release_url=data.get("html_url") or UPDATE_PAGE_URL,
                asset=asset, checked_at=time.time(), error="",
                state="available" if avail else "idle",
                message=(f"새 버전 v{tag}가 나왔어요." if avail
                         else f"최신 버전입니다 (v{self.current})."))
            self._log(f"확인 완료: 최신 v{tag} · 현재 v{self.current} · "
                      + ("업데이트 있음" if avail else "최신") +
                      (f" · 파일 {asset.get('name')}" if asset else " · 받을 파일 없음"))
        except Exception as e:
            self._set(state="error", checked_at=time.time(),
                      error=f"업데이트 확인 실패: {e}",
                      message="업데이트를 확인하지 못했습니다. 인터넷 연결을 확인해 주세요.")
            self._log(f"확인 실패: {e}")

    def apply_async(self):
        with self.lock:
            if self.state == "downloading":
                return False, "이미 업데이트를 받고 있습니다."
            if self.state == "ready":
                return True, "업데이트 준비가 끝났습니다. 재시작하면 교체됩니다."
            if self.state == "restarting":
                return False, "이미 재시작하고 있습니다."
            if not (self.latest and version_newer(self.latest, self.current)):
                return False, "새 버전이 없습니다. 먼저 업데이트 확인을 눌러 주세요."
            if not self.asset:
                return False, "업데이트 파일을 찾지 못했습니다. 잠시 뒤 다시 눌러 주세요."
            self.state = "downloading"
            self.progress = 0
            self.error = ""
            self.message = f"v{self.latest} 받는 중…"
        self._log(f"다운로드 시작: {self.asset.get('name')}")
        threading.Thread(target=self._download, daemon=True).start()
        return True, self.message

    def _download(self):
        try:
            work = self.base / ".update"
            if work.exists():
                shutil.rmtree(work, ignore_errors=True)
            work.mkdir(parents=True, exist_ok=True)
            extracted = work / "extracted"
            extracted.mkdir(parents=True, exist_ok=True)
            name = str(self.asset.get("name") or "")
            is_exe = name.lower().endswith(".exe")
            dl_path = work / ("PhotoShop.exe" if is_exe else "update.zip")
            url = self.asset["browser_download_url"]
            total = int(self.asset.get("size") or 0)
            digest = hashlib.sha256()
            got = 0
            last_pct = -1
            with self._open(url, timeout=60) as r, open(dl_path, "wb") as f:
                total = total or int(r.headers.get("Content-Length") or 0)
                while True:
                    chunk = r.read(262144)
                    if not chunk:
                        break
                    f.write(chunk)
                    digest.update(chunk)
                    got += len(chunk)
                    if total:
                        pct = min(99, int(got / total * 100))
                        if pct != last_pct:
                            last_pct = pct
                            self._set(progress=pct)
            want = str(self.asset.get("digest") or "")
            if want.startswith("sha256:") and digest.hexdigest() != want[7:]:
                raise ValueError("받은 파일이 릴리즈와 다릅니다(해시 불일치). 다시 시도해 주세요.")
            if total and got != total:
                raise ValueError("다운로드가 중간에 끊겼습니다. 다시 시도해 주세요.")
            self._log(f"다운로드 완료: {got}바이트")
            if is_exe:
                target = extracted / "PhotoShop.exe"
                shutil.move(str(dl_path), str(target))
                src = extracted
                self._log("단일 실행 파일 준비 완료 (PhotoShop.exe)")
            else:
                src = self._extract(dl_path, extracted)
                self._log("ZIP 압축 해제 완료")
            # 사용자가 넣어 둔 덱링크용 ffmpeg는 업데이트로 덮지 않는다
            for fn in ("ffmpeg.exe", "ffprobe.exe", "ffmpeg", "ffprobe"):
                p = src / fn
                if p.exists():
                    p.unlink()
            if not any((src / n).exists() for n in ("PhotoShop.exe", "server.py")):
                raise ValueError("받은 업데이트 파일이 올바르지 않습니다. 다시 시도해 주세요.")
            script = self._write_updater_script(work, src)
            self._set(state="ready", progress=100, script=str(script),
                      message=(f"v{self.latest} 다운로드 완료 — 잠시 뒤 자동으로 "
                               "재시작하면서 새 버전으로 교체됩니다."))
            self._log(f"교체 스크립트 준비 완료: {Path(script).name}")
        except Exception as e:
            self._set(state="error", error=str(e), message=f"업데이트 실패: {e}")
            self._log(f"다운로드/준비 실패: {e}")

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
        """분리 실행용 교체 스크립트를 만든다. Windows: apply-update.ps1 + apply-update.bat."""
        pid = os.getpid()
        log = work / "update.log"
        cmd = self._relaunch_cmd()
        is_exe = len(cmd) == 1
        if (os_name or os.name) == "nt":
            script = work / "apply-update.ps1"

            def q(x):
                return "'" + str(x).replace("'", "''") + "'"
            ps_lines = [
                "$ErrorActionPreference = 'Continue'",
                f"$log = {q(log)}",
                f"$src = {q(src)}",
                f"$base = {q(self.base)}",
                "function Log($m) { \"[$(Get-Date -Format o)] $m\" | Out-File -Append -Encoding utf8 $log }",
                f"Log 'update start (old pid {pid})'",
                "$tries = 0",
                f"while ((Get-Process -Id {pid} -ErrorAction SilentlyContinue) -and $tries -lt 40) {{ Start-Sleep -Milliseconds 500; $tries++ }}",
                f"if (Get-Process -Id {pid} -ErrorAction SilentlyContinue) {{ Stop-Process -Id {pid} -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 800; Log 'old process force-stopped' }}",
                "Get-Process -Name 'PhotoShop' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue",
                "Start-Sleep -Milliseconds 400",
                "$p = Join-Path $base 'PhotoShop.exe'",
                "$old = \"$p.old\"",
                "$moved = $false",
                "if (Test-Path -LiteralPath $p) {",
                "  for ($i = 0; $i -lt 40 -and -not $moved; $i++) {",
                "    try { Remove-Item -LiteralPath $old -Force -ErrorAction SilentlyContinue; Rename-Item -LiteralPath $p -NewName 'PhotoShop.exe.old' -Force -ErrorAction Stop; $moved = $true }",
                "    catch { Start-Sleep -Milliseconds 500 }",
                "  }",
                "}",
                "Log \"rename PhotoShop.exe moved=$moved\"",
                "$rc = 8",
                "for ($attempt = 0; $attempt -lt 4 -and $rc -ge 8; $attempt++) {",
                "  if ($attempt -gt 0) { Start-Sleep -Seconds 2 }",
                "  & robocopy $src $base /E /R:5 /W:1 /XD .update __pycache__ /NFL /NDL /NJH /NJS /NP | Out-Null",
                "  $rc = $LASTEXITCODE",
                "  Log \"robocopy attempt=$attempt rc=$rc\"",
                "}",
                "$exeOk = $false",
            ]
            if is_exe:
                ps_lines.append("$exeOk = Test-Path -LiteralPath $p")
            else:
                ps_lines.append("$exeOk = Test-Path -LiteralPath $p -or Test-Path -LiteralPath (Join-Path $base 'server.py')")
            ps_lines += [
                "if ($rc -ge 8 -or -not $exeOk) {",
                "  if ((-not (Test-Path -LiteralPath $p)) -and (Test-Path -LiteralPath $old)) {",
                "    Move-Item -LiteralPath $old -Destination $p -Force -ErrorAction SilentlyContinue",
                "  }",
                "  Log 'copy failed -> restored old version'",
                "} else {",
                "  Remove-Item -LiteralPath $old -Force -ErrorAction SilentlyContinue",
                "  Log 'copy ok'",
                "}",
                "$started = $false",
                "for ($try = 0; $try -lt 3 -and -not $started; $try++) {",
                "  if ($try -gt 0) { Start-Sleep -Seconds 2 }",
                "  $env:PYINSTALLER_RESET_ENVIRONMENT = '1'",
            ]
            if is_exe:
                ps_lines.append(f"  if (Test-Path -LiteralPath $p) {{ Start-Process -FilePath $p -WorkingDirectory $base; Start-Sleep -Seconds 3; if (Get-Process -Name 'PhotoShop' -ErrorAction SilentlyContinue) {{ $started = $true }} else {{ Log \"relaunch try=$try exited early\" }} }}")
            else:
                args = ", ".join(q(c) for c in cmd[1:])
                ps_lines.append(f"  Start-Process -FilePath {q(cmd[0])} -ArgumentList @({args}) -WorkingDirectory $base; $started = $true")
            ps_lines += [
                "}",
                "Log \"relaunch started=$started\"",
                "",
            ]
            script.write_bytes(b"\xef\xbb\xbf" + "\r\n".join(ps_lines).encode("utf-8"))
            bat = work / "apply-update.bat"
            bat.write_text(
                "@echo off\r\n"
                "start \"\" /b powershell -NoProfile -ExecutionPolicy Bypass "
                "-WindowStyle Hidden -File \"%~dp0apply-update.ps1\"\r\n",
                encoding="utf-8")
            return script
        script = work / "apply-update.sh"
        start = " ".join(f'"{c}"' for c in cmd)
        script.write_text(
            "#!/bin/sh\n"
            "i=0\n"
            f"while kill -0 {pid} 2>/dev/null && [ $i -lt 40 ]; do sleep 0.5; i=$((i+1)); done\n"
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
        if not os.path.exists(str(script)):
            self._set(state="ready", error="교체 스크립트를 찾지 못했습니다.")
            self._log("재시작 실패: 교체 스크립트 없음")
            return False, "교체 스크립트를 찾지 못했습니다. 업데이트를 다시 받아 주세요."
        self._log("교체 스크립트 실행 — 현재 창을 닫고 새 버전을 시작합니다")
        ok, err = self._launch_updater(script)
        if not ok:
            self._set(state="ready", error=err)
            self._log(f"재시작 실패: {err}")
            return False, f"재시작을 시작하지 못했습니다: {err}"
        return True, self.message

    def _launch_updater(self, script):
        """업데이터를 현재 프로세스와 분리해 띄운다 (콘솔 창 없이)."""
        devnull = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL,
                   "stderr": subprocess.DEVNULL}
        if os.name == "nt":
            no_window = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
            detached = getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
            new_group = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
            ps = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass",
                  "-WindowStyle", "Hidden", "-File", str(script)]
            attempts = [
                (ps, dict(creationflags=detached | new_group, close_fds=True)),
                (ps, dict(creationflags=no_window | new_group, close_fds=True)),
                (["cmd", "/c", "start", "", "powershell", "-NoProfile",
                  "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
                  "-File", str(script)],
                 dict(creationflags=no_window | new_group, close_fds=True)),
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
            subprocess.Popen(
                [browser, f"--app={url}", "--start-maximized", "--window-size=1920,1040",
                 "--ignore-gpu-blocklist", "--enable-gpu-rasterization",
                 "--enable-zero-copy", "--enable-unsafe-webgpu"],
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
_WEATHER_LOCK = threading.Lock()
_WEATHER_CACHE = {"ts": 0.0, "data": None, "last_good": None}


def weather_condition(code):
    """WMO 동네예보 코드 → (한글 상태, 기호)."""
    try:
        c = int(code)
    except Exception:
        c = -1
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
    if c >= 95:
        return ("뇌우", "⛈️")
    return ("맑음", "🌤️")


def weather_fallback_cities():
    out = []
    for c in WEATHER_CITIES:
        t, code = WEATHER_FALLBACK.get(c["id"], (5.0, 3))
        label, icon = weather_condition(code)
        out.append({"id": c["id"], "name": c["name"], "temp": t, "code": code,
                    "label": label, "icon": icon})
    return out


def fetch_open_meteo_weather(timeout=4.0):
    """Open-Meteo(무료 · API 키 불필요)에서 전국 주요 도시 현재 기온·날씨 코드를 가져온다."""
    lats = ",".join(str(c["lat"]) for c in WEATHER_CITIES)
    lons = ",".join(str(c["lon"]) for c in WEATHER_CITIES)
    url = ("https://api.open-meteo.com/v1/forecast?latitude=" + lats + "&longitude=" + lons +
           "&current=temperature_2m,weather_code&timezone=Asia%2FSeoul")
    req = urllib.request.Request(url, headers={"User-Agent": "LiveCGStudio/1.6.5"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = json.loads(r.read().decode("utf-8"))
    items = raw if isinstance(raw, list) else [raw]
    out = []
    for c, it in zip(WEATHER_CITIES, items):
        cur = (it or {}).get("current") or {}
        temp = cur.get("temperature_2m")
        code = cur.get("weather_code")
        if temp is None:
            raise ValueError("날씨 응답에 기온이 없습니다")
        label, icon = weather_condition(code)
        try:
            temp = round(float(temp), 1)
        except Exception:
            pass
        out.append({"id": c["id"], "name": c["name"], "temp": temp, "code": code,
                    "label": label, "icon": icon})
    if not out:
        raise ValueError("날씨 응답이 비어 있습니다")
    return out


def get_weather(force=False, now=None):
    now = time.time() if now is None else now
    with _WEATHER_LOCK:
        c = _WEATHER_CACHE
        if not force and c["data"] and (now - c["ts"]) < WEATHER_TTL:
            d = dict(c["data"])
            d["cached"] = True
            return d
        try:
            cities = fetch_open_meteo_weather()
            data = {"ok": True, "source": "open-meteo", "updated_at": int(now), "cities": cities}
            _WEATHER_CACHE.update(ts=now, data=data, last_good=cities)
        except Exception:
            last = c.get("last_good")
            cities = last if last else weather_fallback_cities()
            source = "last" if last else "fallback"
            data = {"ok": True, "source": source, "updated_at": int(now), "cities": cities,
                    "fallback": source == "fallback"}
            _WEATHER_CACHE.update(ts=now, data=data)
        return dict(data)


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

    exe로 빌드됐으면 static/icon.ico를 exe 옆(또는 데이터 폴더)에 'PhotoShop.ico'로 복사해
    exe에 아이콘이 박혀 있지 않아도 항상 예쁜 아이콘이 뜨게 한다.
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
        # exe 옆에 PhotoShop.ico로 복사해 두면 exe 아이콘 내장 여부와 상관없이 항상 표시된다
        target_dir = Path(exe).parent
        try:
            if target_dir.is_dir() and str(target_dir) not in ("", "."):
                dst = target_dir / "PhotoShop.ico"
                if (not dst.exists()) or dst.stat().st_size != src.stat().st_size:
                    dst.write_bytes(src.read_bytes())
                return str(dst), 0
        except OSError:
            pass
        return str(src), 0
    return str(exe), 0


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
    msg = "바탕화면에 PhotoShop 바로가기를 만들었습니다: " + str(url_file)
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


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC_DIR), **kwargs)

    @property
    def owner(self) -> WindowOwner:
        return self.server.owner

    @property
    def updater(self) -> Updater:
        return getattr(self.server, "updater", UPDATER)

    def _schedule_shutdown(self, hard_exit=False):
        def _stop():
            try:
                CG.stop()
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

    def do_GET(self):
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
            self._send_json({"ok": True, **info, "hwaccels": hw})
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
            self._send_json({"ok": True, "dir": str(default_save_dir())})
            return
        if self.path == "/api/clock":
            epoch, source = naver_clock_epoch()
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
            self._send_json({"ok": True, **CG.status()})
            return
        if self.path == "/api/window/status":
            self._send_json({"ok": True, "owner_alive": self.owner.owner_alive()})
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
            name = Path(urllib.parse.unquote(urllib.parse.urlparse(self.path).path)).name
            fp = logo_cache_dir() / name
            if not name or not fp.exists() or not fp.is_file():
                self.send_error(404)
                return
            data = fp.read_bytes()
            ext = fp.suffix.lower()
            ctype = { ".gif": "image/gif", ".png": "image/png", ".webp": "image/webp",
                      ".webm": "video/webm", ".mp4": "video/mp4", ".mov": "video/quicktime" }.get(ext, "image/jpeg")
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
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
            "/api/shutdown", "/api/shortcut", "/api/fonts/add",
        ) and not self.path.startswith(("/api/cg/frame", "/api/save?", "/api/templates/convert",
                                         "/api/logo/upload")):
            self.send_error(404)
            return
        if self.path.startswith("/api/logo/upload"):
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            fname = (qs.get("name") or ["logo.png"])[0]
            length = int(self.headers.get("Content-Length") or 0)
            if length > LOGO_MAX_BYTES:
                self._send_json({"ok": False, "message": "로고 파일이 너무 큽니다 (최대 %dMB)" % (LOGO_MAX_BYTES // (1024 * 1024))}, status=413)
                return
            raw = self.rfile.read(length) if length else b""
            try:
                info = save_logo_image(fname, raw)
                self._send_json({"ok": True, **info})
            except Exception as exc:
                self._send_json({"ok": False, "message": str(exc)}, status=400)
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
        if self.path.startswith("/api/templates/convert"):
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            fname = (qs.get("name") or ["template"])[0]
            kind = (qs.get("kind") or ["news"])[0]
            length = int(self.headers.get("Content-Length") or 0)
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
            elif self.path == "/api/update/restart":
                ok, msg = self.updater.restart()
                self._send_json({**self.updater.status(), "ok": ok, "message": msg})
                if ok:
                    self._schedule_shutdown(hard_exit=True)
            else:
                self._send_json({**self.updater.status(), "ok": False,
                                 "message": "알 수 없는 업데이트 요청입니다."})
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
    print(f"LiveCG Studio v{VERSION}  {url}  (종료: 화면의 [종료] 버튼 또는 Ctrl+C)")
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
