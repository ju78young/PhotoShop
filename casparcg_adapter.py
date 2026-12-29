"""LiveCG Studio v1.8.1 — CasparCG 실송출 어댑터 (백그라운드 자동 연동 + 레이어 10/20/30/40 송출).

CasparCG 바이너리는 GPLv3 · 용량 문제로 앱에 번들하지 않는다(외부 경로 연결).
  * 기존 자체 DeckLink 엔진(native)이 기본값 — 기존 사용자 호환 100%.
  * 설정에서 `engine_mode = "casparcg"` 를 켜면:
      - 흔한 Windows 설치 경로(앱 폴더 옆 casparcg/casparcg.exe, C:\\CasparCG\\Server\\casparcg.exe,
        C:\\Program Files\\CasparCG\\... , PATH)에서 casparcg.exe 를 자동 탐색(auto_detect_casparcg_exe)
      - LiveCG Studio 기동 시 AMCP VERSION 으로 이미 실행 중인지 먼저 확인하고, 꺼져 있을 때만
        casparcg.config XML 을 자동 생성해 콘솔 창 없이 백그라운드 자동 실행(auto_start 기본 ON)
      - PID 파일로 중복/좀비 프로세스를 점검하고 명시적 중지 API 로만 종료
      - keep_alive_on_close(24시간 모드, 기본 ON): 창을 닫아도 CasparCG 는 계속 유지
      - daily_restart_time(선택, 기본 OFF): 매일 지정 시각에 자동 재기동
      - AMCP TCP 클라이언트(127.0.0.1:5250): VERSION · PLAY · STOP · CLEAR ·
        CG ADD/UPDATE/STOP · MIXER OPACITY (타임아웃 · 안전 재연결 · 명확한 에러)

레이어 표준 매핑: 10=자막, 20=스크롤, 30=로고, 40=시계/날씨

v1.8.1 실송출 경로:
  * casparcg_templates/ 의 경량 HTML 템플릿 4종(livecg_subtitle · livecg_scroll · livecg_logo ·
    livecg_clock_weather)을 config 의 template-path 폴더로 자동 복사(sync_templates)
  * cg_engine 상태(output_snapshot)를 읽어 레이어별 차분을 만들고 AMCP
    CG <ch>-<layer> ADD/UPDATE/STOP · CLEAR · MIXER OPACITY 명령을 실제로 보내는
    CasparOutputBridge — 브라우저 캔버스 프레임(RGBA)은 PNG 로 바꿔
    http://127.0.0.1:<port>/api/engine/caspar/asset/... URL 로 템플릿에 넘긴다
"""
import datetime
import io
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
import xml.etree.ElementTree as ET
from pathlib import Path

from cg_engine import next_second_align_ms, next_second_delay_ms

try:  # v1.8.1: 브라우저 캔버스 프레임(RGBA) → PNG 변환 (설치형 exe 에 pillow 포함)
    from PIL import Image as _PILImage  # type: ignore
except Exception:  # pragma: no cover
    _PILImage = None

# ---------------------------------------------------------------------------
# 상수 — 방송 포맷 · 레이어 표준
# ---------------------------------------------------------------------------
# CasparCG <video-mode> 값 (1080i59.94 → "1080i5994")
VIDEO_MODES = {
    "1080i59.94": "1080i5994",
    "1080p59.94": "1080p5994",
    "2160p59.94": "2160p5994",
}
FORMATS = tuple(VIDEO_MODES.keys())
DEFAULT_FORMAT = "1080i59.94"

# 레이어 표준 매핑 (LiveCG ↔ CasparCG)
LAYERS = {
    "subtitle": 10,       # 자막
    "scroll": 20,         # 스크롤
    "logo": 30,           # 로고
    "clock_weather": 40,  # 시계/날씨
}
LAYERS_KO = {
    "자막": 10,
    "스크롤": 20,
    "로고": 30,
    "시계/날씨": 40,
}

DEFAULT_AMCP_HOST = "127.0.0.1"
DEFAULT_AMCP_PORT = 5250
CASPAR_DIRNAME = "casparcg"
CONFIG_FILENAME = "casparcg.config"
PID_FILENAME = "casparcg.pid"
LOG_FILENAME = "casparcg.out.log"

AMCP_CONNECT_TIMEOUT = 1.0
AMCP_READ_TIMEOUT = 1.5
STATUS_PROBE_TIMEOUT = 0.6
STATUS_PROBE_CACHE_MS = 800

# v1.8.1: 실송출 레이어 · 템플릿 · 자산
LAYER_SUBTITLE = 10
LAYER_SCROLL = 20
LAYER_LOGO = 30
LAYER_CLOCK_WEATHER = 40
OUTPUT_LAYERS = (LAYER_SUBTITLE, LAYER_SCROLL, LAYER_LOGO, LAYER_CLOCK_WEATHER)
TEMPLATE_DIRNAME = "casparcg_templates"
TEMPLATE_NAMES = {
    LAYER_SUBTITLE: "livecg_subtitle",
    LAYER_SCROLL: "livecg_scroll",
    LAYER_LOGO: "livecg_logo",
    LAYER_CLOCK_WEATHER: "livecg_clock_weather",
}
ASSET_DIRNAME = "assets"
ASSET_SUBTITLE = "subtitle.png"
ASSET_LOGO = "logo.png"
OUTPUT_CHANNEL = 1
AMCP_MAX_COMMAND = 8192          # CG UPDATE 데이터(한글 스크롤 문구 포함)를 담을 수 있는 상한
OUTPUT_PAYLOAD_LIMIT = 7000
OUTPUT_FRAME_W = 1920
OUTPUT_FRAME_H = 1080
DEFAULT_ASSET_BASE = "http://127.0.0.1:8795"
_SAFE_ASSET_RE = re.compile(r"^[A-Za-z0-9_.\-]{1,64}\.png$")

_DAILY_TIME_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")
_HOST_RE = re.compile(r"^[A-Za-z0-9._\-]{1,128}$")
_PORT_NAME_RE = re.compile(r"^\d{1,3}$")


def layer_for(name):
    """'subtitle' / '자막' 처럼 이름으로 표준 레이어 번호를 찾는다."""
    if isinstance(name, (int, float)) and not isinstance(name, bool):
        return int(name)
    key = str(name or "").strip()
    if key in LAYERS:
        return LAYERS[key]
    if key in LAYERS_KO:
        return LAYERS_KO[key]
    low = key.lower()
    if low in LAYERS:
        return LAYERS[low]
    raise KeyError("알 수 없는 레이어 이름: %r (사용 가능: %s)" % (name, ", ".join(LAYERS)))


# ---------------------------------------------------------------------------
# v1.8.1: HTML 템플릿 경로 · 자동 복사 · PNG 자산 · 템플릿 데이터 인코딩
# ---------------------------------------------------------------------------
def templates_source_dir(src_dir=None) -> Path:
    """앱에 포함된 casparcg_templates 폴더(설치형은 _MEIPASS, 소스 실행은 이 파일 옆)."""
    if src_dir:
        return Path(src_dir)
    env = str(os.environ.get("PHOTOSHOP_CASPAR_TEMPLATES") or "").strip()
    if env:
        return Path(env)
    cands = []
    base = getattr(sys, "_MEIPASS", None)
    if base:
        cands.append(Path(base) / TEMPLATE_DIRNAME)
        cands.append(Path(sys.executable).resolve().parent / TEMPLATE_DIRNAME)
    here = Path(__file__).resolve().parent
    cands.append(here / TEMPLATE_DIRNAME)
    for c in cands:
        try:
            if c.is_dir():
                return c
        except OSError:
            continue
    return cands[0] if cands else here / TEMPLATE_DIRNAME


def sync_templates(cfg=None, base_dir=None, src_dir=None) -> dict:
    """casparcg_templates/*.html 을 config 폴더의 template-path 폴더로 복사한다.

    CasparCG HTML producer 는 template-path 폴더에서 <name>.html 을 찾기 때문에,
    casparcg.config XML 을 쓸 때마다 템플릿을 함께 배포한다.
    """
    c = normalize_config(cfg)
    src = templates_source_dir(src_dir)
    rel = str(c.get("template_path") or "templates/").strip() or "templates/"
    base = Path(base_dir) if base_dir else default_data_root_dir() / CASPAR_DIRNAME
    dest = Path(rel) if os.path.isabs(rel) else (base / rel)
    out = {"ok": False, "source": str(src), "target": str(dest), "copied": [], "missing": [], "count": 0}
    try:
        dest.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        out["error"] = "템플릿 폴더를 만들지 못했습니다: %s" % exc
        return out
    expected = [TEMPLATE_NAMES[n] + ".html" for n in OUTPUT_LAYERS]
    for name in expected:
        sp = src / name
        try:
            if not sp.is_file():
                out["missing"].append(name)
                continue
            data = sp.read_bytes()
            dp = dest / name
            old = dp.read_bytes() if dp.is_file() else None
            if old != data:
                tmp = dest / (name + ".tmp")
                tmp.write_bytes(data)
                os.replace(tmp, dp)
                out["copied"].append(name)
        except OSError as exc:
            out.setdefault("errors", []).append("%s: %s" % (name, exc))
    out["count"] = len(expected) - len(out["missing"])
    out["ok"] = out["count"] == len(expected) and not out.get("errors")
    return out


def pillow_available() -> bool:
    return _PILImage is not None


def encode_rgba_png(frame, width=OUTPUT_FRAME_W, height=OUTPUT_FRAME_H, compress_level=1):
    """RGBA 1920×1080 원본 프레임 → PNG 바이트. Pillow 가 없거나 모양이 다르면 None."""
    if _PILImage is None:
        return None
    try:
        raw = bytes(frame)
        if len(raw) != int(width) * int(height) * 4:
            return None
        img = _PILImage.frombuffer("RGBA", (int(width), int(height)), raw, "raw", "RGBA", 0, 1)
        bio = io.BytesIO()
        img.save(bio, "PNG", compress_level=int(compress_level))
        return bio.getvalue()
    except Exception:
        return None


def crop_rgba_png(frame, box, width=OUTPUT_FRAME_W, height=OUTPUT_FRAME_H, compress_level=1):
    """RGBA 프레임의 box=(x0,y0,x1,y1) 영역만 잘라 PNG 바이트로 만든다(로고 레이어 30)."""
    if _PILImage is None:
        return None
    try:
        raw = bytes(frame)
        if len(raw) != int(width) * int(height) * 4:
            return None
        x0, y0, x1, y1 = [int(v) for v in box]
        x0 = max(0, min(int(width), x0)); x1 = max(0, min(int(width), x1))
        y0 = max(0, min(int(height), y0)); y1 = max(0, min(int(height), y1))
        if x1 - x0 < 1 or y1 - y0 < 1:
            return None
        img = _PILImage.frombuffer("RGBA", (int(width), int(height)), raw, "raw", "RGBA", 0, 1)
        crop = img.crop((x0, y0, x1, y1))
        bio = io.BytesIO()
        crop.save(bio, "PNG", compress_level=int(compress_level))
        return bio.getvalue()
    except Exception:
        return None


def _esc_template_value(v) -> str:
    """템플릿 데이터(k=v&...) 한 값을 AMCP 큰따옴표 안에서도 안전하게 꺼낸다.

    percent-encoding — 줄바꿈·따옴표·&·=·% 등 구분자만 %XX 로 바꿔 UTF-8 한글은 그대로 둔다
    (한글을 전부 %XX 로 바꾸면 명령이 3배로 길어져 AMCP 한 줄 상한을 넘는다).
    """
    s = "" if v is None else str(v)
    out = []
    for ch in s:
        o = ord(ch)
        if ch == " " or ch in '%&+"\'#<>\\' or o < 32 or o == 127:
            for b in ch.encode("utf-8", "replace"):
                out.append("%%%02X" % b)
        else:
            out.append(ch)
    return "".join(out)


def encode_template_data(params) -> str:
    """dict → CasparCG HTML 템플릿 update() 가 받는 URL-encoded 문자열(k=v&k=v)."""
    parts = []
    for k, v in (params or {}).items():
        if v is None:
            continue
        parts.append("%s=%s" % (k, _esc_template_value(v)))
    return "&".join(parts)


def quote_amcp_data(text, limit=OUTPUT_PAYLOAD_LIMIT) -> str:
    """CG UPDATE 의 데이터 문자열을 AMCP 큰따옴표로 감싼다(따옴표·백스래시·줄바꿈 정리, 길이 상한)."""
    s = str(text or "").replace("\r", " ").replace("\n", " ")
    s = s.replace("\\", "\\\\").replace('"', '\\"')
    if len(s) > limit:
        s = s[:limit]
    return '"' + s + '"'


# ---------------------------------------------------------------------------
# 경로 헬퍼
# ---------------------------------------------------------------------------
def default_data_root_dir() -> Path:
    """server.data_root_dir() 와 같은 규칙(순환 import 방지용 로컬 사본)."""
    base = os.environ.get("PHOTOSHOP_DATA") or os.environ.get("APPDATA")
    root = Path(base) / "PhotoShop" if base else Path.home() / ".photoshop"
    return root


def default_app_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


# ---------------------------------------------------------------------------
# 설정 정규화 · 기본값
# ---------------------------------------------------------------------------
def default_config() -> dict:
    return {
        "engine_mode": "native",            # native | casparcg
        "exe_path": "",                     # casparcg.exe 경로(비우면 자동 탐색)
        "auto_start": True,                 # LiveCG 기동 시 별도 실행 없이 자동 실행
        "amcp_host": DEFAULT_AMCP_HOST,
        "amcp_port": DEFAULT_AMCP_PORT,
        "format": DEFAULT_FORMAT,           # 1080i59.94 | 1080p59.94 | 2160p59.94
        "decklink_channels": 1,             # 1 = Fill/Key 2포트, 2 = 2채널 4포트
        "decklink_ports": [
            {"fill": "1", "key": "2"},
            {"fill": "3", "key": "4"},
        ],
        "keep_alive_on_close": True,        # 24시간 모드(창 닫아도 유지) 기본 ON
        "daily_restart_time": "",           # "" = 끔 · "04:00" 형식
        "media_path": "media/",
        "log_path": "log/",
        "data_path": "data/",
        "template_path": "templates/",
        "embedded_audio": True,
        "latency": "normal",                # normal | low | default
        "buffer_depth": 3,
    }


def _bool(v, default=False):
    if isinstance(v, bool):
        return v
    if isinstance(v, (int, float)):
        return v != 0
    if isinstance(v, str):
        s = v.strip().lower()
        if s in ("1", "true", "yes", "on"):
            return True
        if s in ("0", "false", "no", "off", ""):
            return False
    return default


def _clean_path_text(v, default=""):
    if not isinstance(v, str):
        return default
    s = v.strip().replace("\x00", "")
    if len(s) > 512:
        s = s[:512]
    return s


def _norm_port_name(v, default):
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        v = str(int(v))
    s = str(v if v is not None else "").strip()
    if not s:
        return ""
    if _PORT_NAME_RE.match(s):
        n = int(s)
        if 1 <= n <= 64:
            return str(n)
    # 숫자가 아닌 이상한 값은 기본값으로 되돌린다
    return default


def _norm_ports(raw_ports, base_ports):
    out = []
    for i in range(2):
        base = (base_ports or [])[i] if i < len(base_ports or []) and isinstance((base_ports or [])[i], dict) else {}
        item = raw_ports[i] if isinstance(raw_ports, list) and i < len(raw_ports) and isinstance(raw_ports[i], dict) else {}
        fill_default = "1" if i == 0 else "3"
        key_default = "2" if i == 0 else "4"
        fill = _norm_port_name(item.get("fill", base.get("fill", fill_default)), fill_default) or fill_default
        key_raw = item.get("key", base.get("key", key_default))
        key = _norm_port_name(key_raw, key_default if key_default != fill else "")
        if key == fill:
            key = ""   # 같은 장치를 Fill/Key 로 두 번 쓰지 않는다(단일 장치 키어)
        out.append({"fill": fill, "key": key})
    return out


def _apply_config(cfg, raw):
    if not isinstance(raw, dict):
        return
    if "engine_mode" in raw:
        em = str(raw.get("engine_mode") or "").strip().lower()
        cfg["engine_mode"] = em if em in ("native", "casparcg") else "native"
    if "exe_path" in raw:
        cfg["exe_path"] = _clean_path_text(raw.get("exe_path"), "")
    if "auto_start" in raw:
        cfg["auto_start"] = _bool(raw.get("auto_start"), cfg["auto_start"])
    if "amcp_host" in raw:
        host = str(raw.get("amcp_host") or "").strip()
        cfg["amcp_host"] = host if _HOST_RE.match(host) else DEFAULT_AMCP_HOST
    if "amcp_port" in raw:
        try:
            p = int(str(raw.get("amcp_port")).strip())
            cfg["amcp_port"] = p if 1 <= p <= 65535 else DEFAULT_AMCP_PORT
        except (TypeError, ValueError):
            cfg["amcp_port"] = DEFAULT_AMCP_PORT
    if "format" in raw:
        fmt = str(raw.get("format") or "").strip()
        cfg["format"] = fmt if fmt in VIDEO_MODES else DEFAULT_FORMAT
    if "decklink_channels" in raw:
        try:
            n = int(raw.get("decklink_channels"))
            cfg["decklink_channels"] = 2 if n >= 2 else 1
        except (TypeError, ValueError):
            cfg["decklink_channels"] = 1
    if "decklink_ports" in raw:
        cfg["decklink_ports"] = _norm_ports(raw.get("decklink_ports"), cfg["decklink_ports"])
    else:
        # 평탄 키(ch1_fill 등)도 받아 준다
        flat = {}
        for ch in (1, 2):
            for kind in ("fill", "key"):
                k = "ch%d_%s" % (ch, kind)
                if k in raw:
                    flat.setdefault(ch - 1, {})[kind] = raw.get(k)
        if flat:
            ports = [dict(x) for x in cfg["decklink_ports"]]
            for idx, vals in flat.items():
                ports[idx].update(vals)
            cfg["decklink_ports"] = _norm_ports(ports, cfg["decklink_ports"])
    if "keep_alive_on_close" in raw:
        cfg["keep_alive_on_close"] = _bool(raw.get("keep_alive_on_close"), cfg["keep_alive_on_close"])
    if "daily_restart_time" in raw:
        t = str(raw.get("daily_restart_time") or "").strip()
        if not t:
            cfg["daily_restart_time"] = ""
        elif _DAILY_TIME_RE.match(t):
            hh, mm = t.split(":")
            cfg["daily_restart_time"] = "%02d:%02d" % (int(hh), int(mm))
        else:
            cfg["daily_restart_time"] = ""
    for key, default in (("media_path", "media/"), ("log_path", "log/"),
                         ("data_path", "data/"), ("template_path", "templates/")):
        if key in raw:
            v = _clean_path_text(raw.get(key), "") or default
            cfg[key] = v[:260]
    if "embedded_audio" in raw:
        cfg["embedded_audio"] = _bool(raw.get("embedded_audio"), cfg["embedded_audio"])
    if "latency" in raw:
        lat = str(raw.get("latency") or "").strip().lower()
        cfg["latency"] = lat if lat in ("normal", "low", "default") else "normal"
    if "buffer_depth" in raw:
        try:
            bd = int(raw.get("buffer_depth"))
            cfg["buffer_depth"] = max(1, min(64, bd))
        except (TypeError, ValueError):
            cfg["buffer_depth"] = 3


def normalize_config(raw=None, base=None) -> dict:
    """설정을 기본값과 합치고 검증한다. 잘못된 값은 안전한 기본값으로 되돌린다."""
    cfg = default_config()
    if isinstance(base, dict):
        _apply_config(cfg, base)
    if isinstance(raw, dict):
        _apply_config(cfg, raw)
    return cfg


# ---------------------------------------------------------------------------
# casparcg.config XML 자동 생성
# ---------------------------------------------------------------------------
def build_casparcg_config_xml(cfg=None) -> str:
    """설정 → CasparCG 가 읽는 casparcg.config XML 문자열.

    1080i59.94 / 1080p59.94 / 2160p59.94(4K), DeckLink 1채널(Fill/Key 2포트) 또는
    2채널(4포트) 구성을 모두 지원한다. XML 은 표준 ElementTree 로 파싱 가능하다.
    """
    c = normalize_config(cfg)
    root = ET.Element("configuration")
    paths = ET.SubElement(root, "paths")
    ET.SubElement(paths, "media-path").text = c["media_path"]
    ET.SubElement(paths, "log-path").text = c["log_path"]
    ET.SubElement(paths, "data-path").text = c["data_path"]
    ET.SubElement(paths, "template-path").text = c["template_path"]
    log = ET.SubElement(root, "log")
    ET.SubElement(log, "level").text = "info"

    channels = ET.SubElement(root, "channels")
    for i in range(c["decklink_channels"]):
        ports = c["decklink_ports"][i]
        ch = ET.SubElement(channels, "channel")
        ET.SubElement(ch, "video-mode").text = VIDEO_MODES[c["format"]]
        consumers = ET.SubElement(ch, "consumers")
        dl = ET.SubElement(consumers, "decklink")
        ET.SubElement(dl, "device").text = ports["fill"]
        key = ports.get("key") or ""
        if key and key != ports["fill"]:
            ET.SubElement(dl, "key-device").text = key
            ET.SubElement(dl, "keyer").text = "external_separate_device"
        else:
            ET.SubElement(dl, "keyer").text = "default"
        ET.SubElement(dl, "embedded-audio").text = "true" if c["embedded_audio"] else "false"
        ET.SubElement(dl, "latency").text = c["latency"]
        ET.SubElement(dl, "key-only").text = "false"
        ET.SubElement(dl, "buffer-depth").text = str(c["buffer_depth"])

    controllers = ET.SubElement(root, "controllers")
    tcp = ET.SubElement(controllers, "tcp")
    ET.SubElement(tcp, "port").text = str(c["amcp_port"])
    ET.SubElement(tcp, "protocol").text = "AMCP"

    try:
        ET.indent(root, space="  ")
    except AttributeError:  # pragma: no cover - Python 3.8 이하
        pass
    body = ET.tostring(root, encoding="unicode")
    return '<?xml version="1.0" encoding="utf-8"?>\n' + body + "\n"


# ---------------------------------------------------------------------------
# casparcg.exe 자동 탐색
# ---------------------------------------------------------------------------
def _caspar_candidate_paths(app_dir=None, extra_paths=None):
    """(후보 경로, 출처) 목록을 우선순위대로 돌려준다."""
    out = []
    seen = set()

    def add(p, source):
        s = str(p)
        if s and s not in seen:
            seen.add(s)
            out.append((s, source))

    for p in (extra_paths or []):
        add(p, "extra")
    ad = Path(app_dir) if app_dir else default_app_dir()
    # 1) 앱 폴더 옆 casparcg/casparcg.exe (배포 폴더에 함께 풀어 둔 경우)
    add(ad / "casparcg" / "casparcg.exe", "app_folder")
    add(ad / "casparcg" / "casparcg" / "casparcg.exe", "app_folder")
    try:
        for sub in sorted((ad / "casparcg").glob("*/casparcg.exe")):
            add(sub, "app_folder")
    except OSError:
        pass
    # 2) 흔한 Windows 설치 경로
    add(r"C:\CasparCG\Server\casparcg.exe", "casparcg_dir")
    add(r"C:\CasparCG\casparcg.exe", "casparcg_dir")
    add(r"C:\Program Files\CasparCG\Server\casparcg.exe", "program_files")
    add(r"C:\Program Files\CasparCG\casparcg.exe", "program_files")
    add(r"C:\Program Files (x86)\CasparCG\Server\casparcg.exe", "program_files")
    return out


def _auto_detect_with_source(settings=None, app_dir=None, env=None, which=None,
                             extra_paths=None, exists=None):
    """(경로, 출처) — auto_detect_casparcg_exe · resolve_casparcg_exe 공용."""
    env = os.environ if env is None else env
    which = which or shutil.which
    exists = exists or (lambda p: Path(p).is_file())

    def ok(p):
        try:
            return bool(exists(p))
        except Exception:
            return False

    env_exe = str(env.get("PHOTOSHOP_CASPARCG_EXE") or "").strip()
    if env_exe and ok(env_exe):
        return env_exe, "env"
    env_paths = [p for p in str(env.get("PHOTOSHOP_CASPARCG_PATHS") or "").split(os.pathsep) if p.strip()]
    paths = list(env_paths)
    if extra_paths:
        paths.extend(extra_paths)
    # settings 는 '자동 탐색'의 힌트로만 쓴다(빈 문자열이면 무시)
    if isinstance(settings, dict) and str(settings.get("exe_path") or "").strip():
        paths.insert(0, str(settings.get("exe_path")).strip())
    for cand, src in _caspar_candidate_paths(app_dir=app_dir, extra_paths=paths):
        if ok(cand):
            return cand, src
    for name in ("casparcg.exe", "casparcg"):
        try:
            found = which(name)
        except Exception:
            found = None
        if found:
            return found, "path"
    return "", ""


def auto_detect_casparcg_exe(settings=None, app_dir=None, env=None, which=None,
                             extra_paths=None, exists=None) -> str:
    """경로가 비어 있을 때도 흔한 설치 위치에서 casparcg.exe 를 찾아 전체 경로를 돌려준다(없으면 "")."""
    return _auto_detect_with_source(settings=settings, app_dir=app_dir, env=env, which=which,
                                    extra_paths=extra_paths, exists=exists)[0]


def resolve_casparcg_exe(settings=None, app_dir=None, env=None, which=None,
                         extra_paths=None, exists=None) -> dict:
    """설정 경로가 유효하면 그것을, 아니면 자동 탐색 결과를 돌려준다."""
    exists = exists or (lambda p: Path(p).is_file())
    configured = ""
    if isinstance(settings, dict):
        configured = str(settings.get("exe_path") or "").strip()
    if configured:
        try:
            configured_ok = bool(exists(configured))
        except Exception:
            configured_ok = False
        if configured_ok:
            return {"found": True, "path": configured, "source": "settings",
                    "configured_path": configured, "auto_detected": "",
                    "invalid_configured": False}
    auto, source = _auto_detect_with_source(settings=None, app_dir=app_dir, env=env,
                                            which=which, extra_paths=extra_paths, exists=exists)
    return {"found": bool(auto), "path": auto, "source": source,
            "configured_path": configured, "auto_detected": auto,
            "invalid_configured": bool(configured)}


# ---------------------------------------------------------------------------
# PID · 프로세스 유틸
# ---------------------------------------------------------------------------
def pid_alive(pid) -> bool:
    """PID 가 살아 있는지(좀비 Z 는 죽은 것으로 본다)."""
    try:
        pid = int(pid)
    except (TypeError, ValueError):
        return False
    if pid <= 0:
        return False
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes
            k32 = ctypes.windll.kernel32
            handle = k32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
            if not handle:
                return False
            try:
                code = wintypes.DWORD()
                ok = k32.GetExitCodeProcess(handle, ctypes.byref(code))
                return bool(ok) and code.value == 259  # STILL_ACTIVE
            finally:
                k32.CloseHandle(handle)
        except Exception:
            return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False
    try:
        stat = Path("/proc/%d/stat" % pid).read_text(encoding="utf-8", errors="replace")
        tail = stat.rsplit(")", 1)[-1].strip().split(" ")
        if tail and tail[0] == "Z":
            return False
    except OSError:
        pass
    return True


def terminate_pid(pid, timeout=2.5) -> bool:
    """PID 를 종료한다(Windows: taskkill /T /F · POSIX: SIGTERM → SIGKILL)."""
    try:
        pid = int(pid)
    except (TypeError, ValueError):
        return False
    if pid <= 0 or pid == os.getpid():
        return False
    if os.name == "nt":
        try:
            subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), timeout=10)
        except Exception:
            pass
    else:
        try:
            os.kill(pid, signal.SIGTERM)
        except OSError:
            pass
    deadline = time.monotonic() + max(0.1, timeout)
    while time.monotonic() < deadline:
        if not pid_alive(pid):
            return True
        time.sleep(0.05)
    if os.name != "nt":
        try:
            os.kill(pid, signal.SIGKILL)
        except OSError:
            pass
        deadline = time.monotonic() + 1.0
        while time.monotonic() < deadline:
            if not pid_alive(pid):
                return True
            time.sleep(0.05)
    return not pid_alive(pid)


def _default_spawn(cmd, cwd):
    """콘솔 창 없이 백그라운드로 실행한다(Windows CREATE_NO_WINDOW · POSIX start_new_session)."""
    kwargs = {
        "cwd": cwd,
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
        "close_fds": True,
    }
    if os.name == "nt":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        try:
            si = subprocess.STARTUPINFO()
            si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
            si.wShowWindow = 0
            kwargs["startupinfo"] = si
        except Exception:
            pass
    else:
        kwargs["start_new_session"] = True
    return subprocess.Popen(cmd, **kwargs)


# ---------------------------------------------------------------------------
# AMCP TCP 클라이언트 (127.0.0.1:5250)
# ---------------------------------------------------------------------------
def _amcp_quote(text):
    return '"' + str(text).replace('"', "'").replace("\r", " ").replace("\n", " ")[:512] + '"'


class AmcpClient:
    """CasparCG AMCP TCP 클라이언트 — 타임아웃·안전 재연결·명확한 에러 반환."""

    def __init__(self, host=DEFAULT_AMCP_HOST, port=DEFAULT_AMCP_PORT,
                 connect_timeout=AMCP_CONNECT_TIMEOUT, read_timeout=AMCP_READ_TIMEOUT):
        self.host = str(host or DEFAULT_AMCP_HOST)
        try:
            self.port = int(port)
        except (TypeError, ValueError):
            self.port = DEFAULT_AMCP_PORT
        self.connect_timeout = max(0.05, float(connect_timeout))
        self.read_timeout = max(0.05, float(read_timeout))
        self._sock = None

    # ----- 연결 -----
    def close(self):
        sock, self._sock = self._sock, None
        if sock is not None:
            try:
                sock.close()
            except Exception:
                pass

    def _connect(self):
        self.close()
        sock = socket.create_connection((self.host, self.port), timeout=self.connect_timeout)
        sock.settimeout(self.read_timeout)
        self._sock = sock

    def _read_response(self):
        data = b""
        deadline = time.monotonic() + self.read_timeout
        while True:
            text = data.decode("utf-8", "replace")
            lines = [ln for ln in text.replace("\r", "\n").split("\n") if ln.strip()]
            if lines and re.match(r"^\d{3}(\s|$)", lines[-1].strip()):
                break
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            try:
                self._sock.settimeout(remaining)
                chunk = self._sock.recv(4096)
            except socket.timeout:
                break
            except OSError:
                break
            if not chunk:
                break
            data += chunk
        try:
            self._sock.settimeout(self.read_timeout)
        except Exception:
            pass
        return data.decode("utf-8", "replace")

    @staticmethod
    def _parse(command, raw):
        lines = [ln.strip() for ln in raw.replace("\r", "\n").split("\n") if ln.strip()]
        code = None
        status = ""
        for ln in lines:
            m = re.match(r"^(\d{3})(?:\s+(.*))?$", ln)
            if m:
                code = int(m.group(1))
                status = ln
        version = ""
        if command.strip().upper() == "VERSION":
            for ln in lines:
                if not re.match(r"^\d{3}(\s|$)", ln):
                    version = ln
                    break
        ok = bool(lines) and (code is None or code < 400)
        err = ""
        if not lines:
            err = "CasparCG 응답이 비어 있습니다"
        elif not ok:
            err = "CasparCG 오류 응답: %s" % (status or lines[-1])
        return {"ok": ok, "code": code, "status": status, "version": version,
                "raw": raw, "lines": lines, "command": command, "error": err}

    def _fail(self, command, exc):
        reason = str(exc) or exc.__class__.__name__
        return {"ok": False, "code": None, "status": "", "version": "",
                "raw": "", "lines": [], "command": command,
                "error": "CasparCG AMCP 연결 실패 (%s:%d): %s" % (self.host, self.port, reason)}

    def send(self, command):
        """AMCP 명령 1개 전송. 연결이 끊겼으면 한 번만 안전 재연결 후 재시도한다."""
        command = str(command or "").replace("\r", " ").replace("\n", " ").strip()
        if not command:
            return {"ok": False, "code": None, "status": "", "version": "", "raw": "",
                    "lines": [], "command": "", "error": "빈 AMCP 명령입니다"}
        if len(command) > AMCP_MAX_COMMAND:
            command = command[:AMCP_MAX_COMMAND]
        payload = (command + "\r\n").encode("utf-8")
        last_exc = None
        for attempt in (0, 1):
            try:
                if self._sock is None:
                    self._connect()
                self._sock.sendall(payload)
                raw = self._read_response()
                if raw == "":
                    raise ConnectionError("연결이 상대에 의해 닫혔습니다")
                return self._parse(command, raw)
            except (OSError, socket.timeout, ConnectionError) as exc:
                last_exc = exc
                self.close()
                if attempt == 0:
                    continue
                break
        return self._fail(command, last_exc)

    # ----- 명령 도우미 -----
    def version(self):
        return self.send("VERSION")

    @staticmethod
    def _addr(channel, layer=None):
        ch = max(1, int(channel or 1))
        if layer is None:
            return str(ch)
        return "%d-%d" % (ch, max(0, int(layer)))

    def play(self, clip, channel=1, layer=None, loop=False):
        cmd = "PLAY %s %s" % (self._addr(channel, layer), _amcp_quote(clip))
        if loop:
            cmd += " LOOP"
        return self.send(cmd)

    def stop(self, channel=1, layer=None):
        return self.send("STOP %s" % self._addr(channel, layer))

    def clear(self, channel=1, layer=None):
        return self.send("CLEAR %s" % self._addr(channel, layer))

    def cg_add(self, channel, layer, cg_name, cg_layer=1, play_on_load=True):
        layer = layer_for(layer) if not isinstance(layer, int) else layer
        cmd = "CG %s ADD %d %s %d" % (self._addr(channel, layer), max(1, int(cg_layer)),
                                      _amcp_quote(cg_name), 1 if play_on_load else 0)
        return self.send(cmd)

    def cg_update(self, channel, layer, cg_name=None, cg_layer=1):
        layer = layer_for(layer) if not isinstance(layer, int) else layer
        cmd = "CG %s UPDATE %d" % (self._addr(channel, layer), max(1, int(cg_layer)))
        if cg_name is not None:
            cmd += " " + _amcp_quote(cg_name)
        return self.send(cmd)

    def cg_update_data(self, channel, layer, data, cg_layer=1):
        """v1.8.1: CG <ch>-<layer> UPDATE <cg_layer> "<template data>" — 템플릿 update() 로 넘기는 데이터."""
        layer = layer_for(layer) if not isinstance(layer, int) else layer
        cmd = "CG %s UPDATE %d %s" % (self._addr(channel, layer), max(1, int(cg_layer)),
                                      quote_amcp_data(data))
        return self.send(cmd)

    def cg_stop(self, channel, layer):
        layer = layer_for(layer) if not isinstance(layer, int) else layer
        return self.send("CG %s STOP" % self._addr(channel, layer))

    def mixer_opacity(self, channel, layer, opacity, duration=0):
        layer = layer_for(layer) if not isinstance(layer, int) else layer
        try:
            op = max(0.0, min(1.0, float(opacity)))
        except (TypeError, ValueError):
            op = 0.0
        try:
            dur = max(0, int(duration))
        except (TypeError, ValueError):
            dur = 0
        return self.send("MIXER %s OPACITY %.3f %d" % (self._addr(channel, layer), op, dur))


# ---------------------------------------------------------------------------
# CasparCG 어댑터 — 설정 · 프로세스 라이프사이클 · 상태
# ---------------------------------------------------------------------------
# ---------------------------------------------------------------------------
# v1.8.1: CasparCG 실송출 브리지 — cg_engine 상태 → AMCP 레이어 10/20/30/40
# ---------------------------------------------------------------------------
def _clampi(v, lo, hi, d):
    try:
        n = int(round(float(v)))
    except (TypeError, ValueError):
        return d
    if n != n:
        return d
    return max(lo, min(hi, n))


def _crossfade_ms(logo_dict):
    """로고 크로스페이드(초) → ms. 0 은 진짜 0(하드컷)이라 기본값 0.45 로 되돌리지 않는다."""
    v = (logo_dict or {}).get("crossfade_sec", None)
    if v is None or v == "":
        v = 0.45
    try:
        return int(round(float(v) * 1000))
    except (TypeError, ValueError):
        return 450


class CasparOutputBridge:
    """엔진 상태(cg_engine.output_snapshot)를 레이어별 AMCP 명령으로 바꾸는 차분 브리지.

    레이어 10 자막   : 브라우저 캔버스 프레임(PNG URL)을 풀프레임 이미지로 송출 — TAKE/비우기
    레이어 20 스크롤 : 템플릿이 직접 흘림 — 문구·라벨·색·크기·속도·반복·방향·대기/재생
    레이어 30 로고   : 로고 프레임에서 로고 영역만 잘라낸 PNG 를 위치·크기·페이드로 송출
    레이어 40 시계·날씨: clock_sync 오프셋·위치·디자인·날씨 항목을 템플릿이 그린다

    백그라운드 스레드 하나가 주기적으로 push_once() 를 부르고, 상태 변화는 notify() 로 즉시 깨운다.
    같은 레이어에 같은 내용이면 아무 명령도 다시 보내지 않는다(서명 비교).
    """

    def __init__(self, adapter):
        self.a = adapter
        self._lock = threading.RLock()
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._thread = None
        self._interval = 0.25
        self._active = {n: False for n in OUTPUT_LAYERS}
        self._sent_sig = {n: "" for n in OUTPUT_LAYERS}
        self._layer_info = {n: {"updated_at": 0, "keys": ""} for n in OUTPUT_LAYERS}
        self._cmd_log = []
        self._cmd_count = 0
        self._err_count = 0
        self._last_command = ""
        self._last_command_at = 0
        self._last_error = ""
        self._last_error_at = 0
        self._subtitle = {"seq": 0, "at": 0, "bytes": 0}
        self._logo = {"frame_seq": 0, "crop_seq": 0, "at": 0, "bytes": 0}
        self._logo_frame = None
        self._crop_key = None
        self._logo_off_seq = 0
        self._client_obj = None
        self.on = {"broadcast": False, "logo": False}
        self.counts = {"broadcast": 0, "logo": 0}
        self._was_enabled = False
        self._last_snap = None
        # v1.8.1: 비우기 직후 아직 날라오는 이전 sync 가 방금 내린 레이어를 되살리지 않게 하는 유예 기록
        self._clear_cg = None
        self._clear_scroll = None
        self._clear_logo = None
        self._clear_grace_ms = 3000

    def note_clear(self, scope="cg"):
        """v1.8.1: /api/cg/clear · /api/logo-out/clear 직전 상태를 기억해, 그 상태를 담은 낡은 sync 를 잠시 무시한다."""
        with self._lock:
            snap = self._last_snap if isinstance(self._last_snap, dict) else {}
            cg = snap.get("cg") or {}
            scl = snap.get("scroll") or {}
            if scope in ("cg", "all"):
                self._clear_cg = {"at": self.a._clock(),
                                  "pgm": cg.get("pgm_scene_id"),
                                  "sub_seq": int(self._subtitle.get("seq") or 0)}
                self._clear_scroll = {"at": self.a._clock(),
                                      "key": (scl.get("scene_id"), scl.get("phase"), scl.get("started_at"))}
            if scope in ("logo", "all"):
                self._clear_logo = {"at": self.a._clock(),
                                    "frame_seq": int(self._logo.get("frame_seq") or 0)}

    # ----- 스레드 -----
    def notify(self):
        self._wake.set()

    def start(self, interval=None):
        with self._lock:
            if interval is not None:
                self._interval = max(0.05, float(interval))
            if self._thread is not None and self._thread.is_alive():
                return self._thread
            self._stop.clear()
            t = threading.Thread(target=self._run, name="caspar-output-bridge", daemon=True)
            self._thread = t
        t.start()
        return t

    def stop(self, timeout=1.0):
        self._stop.set()
        self._wake.set()
        t = self._thread
        if t is not None and t.is_alive() and t is not threading.current_thread():
            try:
                t.join(timeout=timeout)
            except Exception:
                pass
        with self._lock:
            if self._thread is t:
                self._thread = None

    def is_alive(self):
        t = self._thread
        return bool(t is not None and t.is_alive())

    def _run(self):
        while not self._stop.is_set():
            try:
                self._wake.wait(self._interval)
            except Exception:
                time.sleep(self._interval)
            self._wake.clear()
            if self._stop.is_set():
                break
            try:
                self.push_once()
            except Exception as exc:  # pragma: no cover - 방어
                self._err("CasparCG 출력 브리지 오류: %s" % exc)

    # ----- 로그 -----
    def _err(self, msg):
        self._last_error = str(msg or "")[:300]
        self._last_error_at = self.a._clock()

    def _send(self, cmd, force=False):
        """AMCP 명령 1개를 보내고 결과를 기록한다. 연결이 끊겨 ok 가 아니면 force 가 아닌 한 1회만 시도한다."""
        entry = {"at": self.a._clock(), "cmd": str(cmd)[:240], "ok": False, "error": ""}
        try:
            client = self._client()
            res = client.send(cmd)
            if not isinstance(res, dict):
                res = {"ok": False, "error": "AMCP 응답 형식이 올바르지 않습니다"}
        except Exception as exc:
            res = {"ok": False, "error": "AMCP 명령 실패: %s" % exc}
        entry["ok"] = bool(res.get("ok"))
        if not entry["ok"]:
            entry["error"] = str(res.get("error") or res.get("status") or "AMCP 오류")[:200]
            self._err(entry["error"])
            self._err_count += 1
        self._cmd_count += 1
        self._last_command = entry["cmd"]
        self._last_command_at = entry["at"]
        self._cmd_log.append(entry)
        if len(self._cmd_log) > 40:
            self._cmd_log = self._cmd_log[-40:]
        return res

    def _client(self):
        cfg = self.a.get_config()
        host, port = cfg["amcp_host"], cfg["amcp_port"]
        cl = self._client_obj
        if cl is None or getattr(cl, "host", None) != host or getattr(cl, "port", None) != port:
            try:
                if cl is not None:
                    cl.close()
            except Exception:
                pass
            cl = self.a.amcp()
            self._client_obj = cl
        return cl

    # ----- 프레임 수신 -----
    def note_subtitle(self, png_bytes):
        with self._lock:
            self._subtitle["seq"] = int(self._subtitle.get("seq") or 0) + 1
            self._subtitle["at"] = self.a._clock()
            self._subtitle["bytes"] = len(png_bytes or b"")
            self.counts["broadcast"] = int(self.counts.get("broadcast") or 0) + 1

    def note_logo_frame(self, frame):
        with self._lock:
            self._logo_frame = frame
            self._logo["frame_seq"] = int(self._logo.get("frame_seq") or 0) + 1
            self._logo["at"] = self.a._clock()
            self.counts["logo"] = int(self.counts.get("logo") or 0) + 1

    # ----- 스펙 생성 -----
    def _asset_url(self, name):
        return self.a.asset_url(name)

    @staticmethod
    def _logo_item(lg):
        items = lg.get("items") or []
        pid = lg.get("pgm_id")
        if pid:
            for it in items:
                if isinstance(it, dict) and it.get("id") == pid and not it.get("blank"):
                    return it
        for it in items:
            if isinstance(it, dict) and it.get("on") and not it.get("blank"):
                return it
        return None

    def _ensure_logo_crop(self, item):
        fr = self._logo_frame
        if not fr or len(fr) != OUTPUT_FRAME_W * OUTPUT_FRAME_H * 4:
            return None
        x = _clampi(item.get("x"), 0, OUTPUT_FRAME_W - 4, 0)
        y = _clampi(item.get("y"), 0, OUTPUT_FRAME_H - 4, 0)
        w = _clampi(item.get("w"), 4, OUTPUT_FRAME_W - x, 4)
        h = _clampi(item.get("h"), 4, OUTPUT_FRAME_H - y, 4)
        box = (x, y, x + w, y + h)
        key = (self._logo.get("frame_seq"), box)
        if key == self._crop_key and self._logo.get("crop_seq"):
            return (int(self._logo["crop_seq"]), x, y, w, h)
        png = crop_rgba_png(fr, box)
        if not png:
            return None
        try:
            self.a.write_asset(ASSET_LOGO, png)
        except Exception as exc:
            self._err("로고 자산 쓰기 실패: %s" % exc)
            return None
        self._crop_key = key
        self._logo["crop_seq"] = int(self._logo.get("crop_seq") or 0) + 1
        self._logo["at"] = self.a._clock()
        self._logo["bytes"] = len(png)
        return (int(self._logo["crop_seq"]), x, y, w, h)

    def _clock_weather_spec(self, lg, cs):
        ov = lg.get("overlay") or {}
        ck = ov.get("clockDesign") if isinstance(ov.get("clockDesign"), dict) else {}
        wd = ov.get("weatherDesign") if isinstance(ov.get("weatherDesign"), dict) else {}
        cr = ov.get("clockRect") if isinstance(ov.get("clockRect"), dict) else {}
        wr = ov.get("weatherRect") if isinstance(ov.get("weatherRect"), dict) else {}
        if not (cr.get("w") and cr.get("h")):
            cr = {"x": OUTPUT_FRAME_W - 48 - 300, "y": 40, "w": 300, "h": 120}
        if not (wr.get("w") and wr.get("h")):
            wr = {"x": 48, "y": 40, "w": 420, "h": 120}

        def _f(v, d):
            try:
                return float(v)
            except (TypeError, ValueError):
                return d

        items = ov.get("weatherItems") if isinstance(ov.get("weatherItems"), list) else []
        spec = {
            "kind": "clock_weather",
            "clock": 1 if lg.get("clock_on") else 0,
            "weather": 1 if lg.get("weather_on") else 0,
            "clock_offset_ms": int(_f(cs.get("offset_ms"), 0)),
            "cx": _clampi(cr.get("x"), 0, OUTPUT_FRAME_W - 8, 0),
            "cy": _clampi(cr.get("y"), 0, OUTPUT_FRAME_H - 8, 0),
            "cw": _clampi(cr.get("w"), 8, OUTPUT_FRAME_W, 300),
            "ch": _clampi(cr.get("h"), 8, OUTPUT_FRAME_H, 120),
            "wx": _clampi(wr.get("x"), 0, OUTPUT_FRAME_W - 8, 0),
            "wy": _clampi(wr.get("y"), 0, OUTPUT_FRAME_H - 8, 0),
            "ww": _clampi(wr.get("w"), 8, OUTPUT_FRAME_W, 420),
            "wh": _clampi(wr.get("h"), 8, OUTPUT_FRAME_H, 120),
            "c_size": _clampi(ck.get("size"), 8, 120, 54),
            "c_color": str(ck.get("color") or "#ffffff")[:16],
            "c_bg": str(ck.get("bg") or "#081428")[:16],
            "c_bg_alpha": _clampi(_f(ck.get("bgAlpha"), 0.9) * 100, 0, 100, 90),
            "c_border": 1 if ck.get("border", True) else 0,
            "c_radius": _clampi(ck.get("radius"), 0, 60, 0),
            "c_format": str(ck.get("format") or "hms24")[:8],
            "c_date": 1 if ck.get("showDate", True) else 0,
            "c_weekday": 1 if ck.get("showWeekday", True) else 0,
            "w_size": _clampi(wd.get("weatherSize"), 12, 120, 44),
            "w_color": str(wd.get("weatherColor") or "#ffffff")[:16],
            "w_bg": str(wd.get("weatherBg") or "#06203a")[:16],
            "w_bg_alpha": _clampi(_f(wd.get("weatherBgAlpha"), 0.88) * 100, 0, 100, 88),
            "w_border": 1 if wd.get("weatherBorder", True) else 0,
            "w_radius": _clampi(wd.get("weatherRadius"), 0, 60, 0),
            "w_layout": str(wd.get("weatherLayout") or "twoline")[:16],
            "w_mode": str(ov.get("weatherMode") or "rotate")[:12],
            "w_city": str(ov.get("weatherCity") or "ulsan")[:24],
            "w_cityname": str(ov.get("weatherCityName") or "")[:24],
            "w_rot": _clampi(ov.get("weatherRotateSec"), 1, 60, 4),
            "w": json.dumps(items, ensure_ascii=False, separators=(",", ":")) if items else "",
        }
        return spec

    def _desired_specs(self, snap, cfg):
        out = {n: None for n in OUTPUT_LAYERS}
        if not isinstance(snap, dict):
            return out
        cg = snap.get("cg") or {}
        lg = snap.get("logo") or {}
        scl = snap.get("scroll") or {}
        broadcast_on = bool(self.on.get("broadcast"))
        logo_out_on = bool(self.on.get("logo"))
        # --- v1.8.1: 비우기 직후 유예 — 방금 내린 것과 같은 상태의 낡은 sync 는 무시한다 ---
        now_ms = self.a._clock()
        if self._clear_cg and (now_ms - self._clear_cg["at"]) > self._clear_grace_ms:
            self._clear_cg = None
        if self._clear_scroll and (now_ms - self._clear_scroll["at"]) > self._clear_grace_ms:
            self._clear_scroll = None
        if self._clear_logo and (now_ms - self._clear_logo["at"]) > self._clear_grace_ms:
            self._clear_logo = None
        sub_suppressed = False
        if self._clear_cg:
            cc = self._clear_cg
            pid = cg.get("pgm_scene_id")
            seq = int(self._subtitle.get("seq") or 0)
            if pid and pid == cc.get("pgm") and seq <= int(cc.get("sub_seq") or 0):
                sub_suppressed = True
            elif pid:
                self._clear_cg = None      # 새 TAKE (새 프레임·새 장면) — 자막 억제 해제
        scroll_suppressed = False
        if self._clear_scroll:
            if scl.get("scene_id"):
                key = (scl.get("scene_id"), scl.get("phase"), scl.get("started_at"))
                if key == self._clear_scroll.get("key"):
                    scroll_suppressed = True
                else:
                    self._clear_scroll = None   # 새 스크롤 TAKE/재생 — 스크롤 억제 해제
        logo_suppressed = False
        if self._clear_logo and lg.get("on_air"):
            if int(self._logo.get("frame_seq") or 0) <= int(self._clear_logo.get("frame_seq") or 0):
                logo_suppressed = True
            else:
                self._clear_logo = None    # 새 로고 프레임 — 다시 ON
        # --- 레이어 10: 자막 ---
        if broadcast_on and cg.get("running") and cg.get("pgm_scene_id") and cg.get("pgm_scene") and not sub_suppressed:
            sc = cg["pgm_scene"] if isinstance(cg.get("pgm_scene"), dict) else {}
            typ = str(sc.get("type") or "news")
            if typ != "scroll" and int(self._subtitle.get("seq") or 0) > 0:
                f = sc.get("fields") or {}
                title = ""
                for k in ("nTitle", "fTitle", "nMain", "fMain", "ovTickerText"):
                    if f.get(k):
                        title = str(f.get(k))
                        break
                out[LAYER_SUBTITLE] = {
                    "kind": "subtitle",
                    "image": self._asset_url(ASSET_SUBTITLE) + "?v=%d" % int(self._subtitle["seq"]),
                    "scene": str(sc.get("id") or ""), "type": typ, "tpl": str(sc.get("tpl") or ""),
                    "text": title[:160], "x": 0, "y": 0, "w": OUTPUT_FRAME_W, "h": OUTPUT_FRAME_H,
                    "opacity": 1, "fade_ms": _clampi(cg.get("fade_ms"), 0, 5000, 0),
                }
        # --- 레이어 20: 스크롤 ---
        phase = str(scl.get("phase") or "idle")
        if (broadcast_on and not scroll_suppressed and scl.get("scene_id") and phase in ("lead", "playing")
                and isinstance(scl.get("scene"), dict)):
            f = scl["scene"].get("fields") or {}
            size = _clampi(f.get("scSize"), 24, 200, 56)
            band_h = max(92, min(170, int(round(size * 2.05))))
            speed = 0.0
            try:
                speed = float(scl.get("speed_px") or 0)
            except (TypeError, ValueError):
                speed = 0.0
            if speed <= 0:
                try:
                    speed = float(f.get("scSpeed") or 5) * 38.0
                except (TypeError, ValueError):
                    speed = 190.0
            out[LAYER_SCROLL] = {
                "kind": "scroll", "text": str(f.get("ovTickerText") or "")[:500],
                "label": str(f.get("scLabel") or "뉴스")[:60],
                "bg": str(f.get("scBg") or "#0a1a33")[:16],
                "color": str(f.get("scColor") or "#ffffff")[:16],
                "accent": str(f.get("scAccent") or "#0b4ea2")[:16],
                "size": size, "band_h": band_h, "y": OUTPUT_FRAME_H - band_h, "w": OUTPUT_FRAME_W,
                "speed_px": int(round(speed)),
                "span": _clampi(scl.get("span"), 0, 20000, 0),
                "repeats": _clampi(scl.get("repeats"), 1, 5, 2),
                "dir": "right" if str(f.get("scDir") or "left").lower() == "right" else "left",
                "phase": phase, "started_at": int(scl.get("started_at") or 0),
                "scene": str(scl.get("scene_id") or ""),
            }
        # --- 레이어 30: 로고 ---
        if logo_out_on and not logo_suppressed and lg.get("on_air") and lg.get("running") and lg.get("master", True):
            item = self._logo_item(lg)
            if item is not None:
                crop = self._ensure_logo_crop(item)
                if crop:
                    seq, x, y, w, h = crop
                    out[LAYER_LOGO] = {
                        "kind": "logo",
                        "image": self._asset_url(ASSET_LOGO) + "?v=%d" % seq,
                        "x": x, "y": y, "w": w, "h": h, "opacity": 1,
                        "fade_ms": _clampi(_crossfade_ms(lg), 0, 3000, 450),
                        "name": str(item.get("name") or "")[:60],
                        "item": str(item.get("id") or "")[:40],
                    }
        # --- 레이어 40: 시계·날씨 ---
        if (logo_out_on and not logo_suppressed and lg.get("on_air") and lg.get("running")
                and (lg.get("clock_on") or lg.get("weather_on"))):
            out[LAYER_CLOCK_WEATHER] = self._clock_weather_spec(lg, snap.get("clock_sync") or {})
        return out

    # ----- 명령 반영 -----
    def _schedule_logo_stop(self, layer, fade_ms):
        self._logo_off_seq = int(getattr(self, "_logo_off_seq", 0) or 0) + 1
        token = self._logo_off_seq

        def _fire():
            time.sleep(max(0.0, fade_ms / 1000.0) + 0.02)
            with self._lock:
                if token != self._logo_off_seq:
                    return
                if self._active.get(layer):
                    return
                self._send("CG %d-%d STOP" % (OUTPUT_CHANNEL, layer))

        t = threading.Thread(target=_fire, name="caspar-logo-fade", daemon=True)
        t.start()

    def _layer_off(self, layer, snap):
        ch = OUTPUT_CHANNEL
        n = 0
        if layer == LAYER_SUBTITLE:
            self._send("CG %d-%d STOP" % (ch, layer)); n += 1
            self._send("CLEAR %d-%d" % (ch, layer)); n += 1
        elif layer == LAYER_LOGO:
            fade = 450
            if isinstance(snap, dict):
                try:
                    fade = _clampi(_crossfade_ms(snap.get("logo") or {}), 0, 3000, 450)
                except (TypeError, ValueError):
                    fade = 450
            if fade > 0:
                self._send("MIXER %d-%d OPACITY 0 %d" % (ch, layer, fade)); n += 1
                self._schedule_logo_stop(layer, fade)
            else:
                self._send("CG %d-%d STOP" % (ch, layer)); n += 1
        else:
            self._send("CG %d-%d STOP" % (ch, layer)); n += 1
        self._active[layer] = False
        self._sent_sig[layer] = ""
        info = self._layer_info.setdefault(layer, {})
        info["active"] = False
        info["updated_at"] = self.a._clock()
        return n

    def _apply_layer(self, layer, spec, snap, now_ms):
        if spec is None:
            if self._active.get(layer):
                return self._layer_off(layer, snap)
            self._sent_sig[layer] = ""
            return 0
        sig = json.dumps(spec, sort_keys=True, ensure_ascii=False, default=str)
        if self._active.get(layer) and sig == self._sent_sig.get(layer):
            return 0
        ch = OUTPUT_CHANNEL
        tpl = TEMPLATE_NAMES[layer]
        n = 0
        if not self._active.get(layer):
            r = self._send('CG %d-%d ADD 1 "%s" 1' % (ch, layer, tpl))
            n += 1
            if not r.get("ok"):
                self._sent_sig[layer] = ""
                return n
            self._active[layer] = True
            if layer == LAYER_LOGO:
                fade = int(spec.get("fade_ms") or 0)
                if fade > 0:
                    self._send("MIXER %d-%d OPACITY 0 0" % (ch, layer)); n += 1
                    self._send("MIXER %d-%d OPACITY 1 %d" % (ch, layer, fade)); n += 1
                else:
                    self._send("MIXER %d-%d OPACITY 1 0" % (ch, layer)); n += 1
        data = encode_template_data(spec)
        r = self._send("CG %d-%d UPDATE 1 %s" % (ch, layer, quote_amcp_data(data)))
        n += 1
        if r.get("ok"):
            self._sent_sig[layer] = sig
        info = self._layer_info.setdefault(layer, {})
        info.update({"active": True, "updated_at": now_ms, "keys": ",".join(sorted(spec.keys()))[:240],
                     "payload_bytes": len(data)})
        return n

    # ----- 한 걸음 -----
    def push_once(self, now=None):
        with self._lock:
            cfg = self.a.get_config()
            enabled = cfg.get("engine_mode") == "casparcg"
            if not enabled:
                if self._was_enabled:
                    for layer in OUTPUT_LAYERS:
                        if self._active.get(layer):
                            self._layer_off(layer, None)
                self._was_enabled = False
                return {"enabled": False, "connected": False, "sent": 0}
            self._was_enabled = True
            try:
                connected = bool(self.a.probe(timeout=0.5).get("connected"))
            except Exception:
                connected = False
            if not connected:
                self._err("CasparCG AMCP 미연결 — 송출 명령을 보내지 못했습니다")
                return {"enabled": True, "connected": False, "sent": 0}
            eng = self.a.engine
            snap = None
            if eng is not None and hasattr(eng, "output_snapshot"):
                try:
                    snap = eng.output_snapshot(now)
                except Exception as exc:
                    self._err("엔진 상태를 읽지 못했습니다: %s" % exc)
                    snap = None
            specs = self._desired_specs(snap, cfg)
            self._last_snap = snap
            t = self.a._clock()
            sent = 0
            for layer in OUTPUT_LAYERS:
                sent += self._apply_layer(layer, specs.get(layer), snap, t)
            return {"enabled": True, "connected": True, "sent": sent}

    # ----- 상태 -----
    def status(self, connected=None):
        with self._lock:
            cfg = self.a.get_config()
            if connected is None:
                try:
                    connected = bool(self.a.probe(timeout=0.5).get("connected"))
                except Exception:
                    connected = False
            layers = {}
            for n in OUTPUT_LAYERS:
                info = self._layer_info.get(n) or {}
                layers[str(n)] = {
                    "active": bool(self._active.get(n)),
                    "template": TEMPLATE_NAMES[n] + ".html",
                    "updated_at": int(info.get("updated_at") or 0),
                    "payload_bytes": int(info.get("payload_bytes") or 0),
                    "keys": str(info.get("keys") or ""),
                }
            return {
                "enabled": cfg.get("engine_mode") == "casparcg",
                "connected": bool(connected),
                "bridge_alive": self.is_alive(),
                "channel": OUTPUT_CHANNEL,
                "broadcast_on": bool(self.on.get("broadcast")),
                "logo_on": bool(self.on.get("logo")),
                "layers": layers,
                "last_command": self._last_command,
                "last_command_at": self._last_command_at,
                "last_error": self._last_error,
                "last_error_at": self._last_error_at,
                "command_count": self._cmd_count,
                "error_count": self._err_count,
                "recent": [dict(e) for e in self._cmd_log[-20:]],
                "subtitle_asset": {"seq": int(self._subtitle.get("seq") or 0),
                                   "bytes": int(self._subtitle.get("bytes") or 0),
                                   "at": int(self._subtitle.get("at") or 0),
                                   "url": self.a.asset_url(ASSET_SUBTITLE) if self._subtitle.get("seq") else ""},
                "logo_asset": {"frame_seq": int(self._logo.get("frame_seq") or 0),
                               "crop_seq": int(self._logo.get("crop_seq") or 0),
                               "bytes": int(self._logo.get("bytes") or 0),
                               "at": int(self._logo.get("at") or 0),
                               "url": self.a.asset_url(ASSET_LOGO) if self._logo.get("crop_seq") else ""},
                "asset_base_url": self.a.asset_base_url or DEFAULT_ASSET_BASE,
                "templates": dict(self.a._templates_sync or {}),
                "template_names": {str(k): v for k, v in TEMPLATE_NAMES.items()},
                "frames_sent": {"broadcast": int(self.counts.get("broadcast") or 0),
                                "logo": int(self.counts.get("logo") or 0)},
                "pillow": pillow_available(),
            }


class CasparCgAdapter:
    def __init__(self, data_root_fn=None, load_settings_fn=None, save_settings_fn=None,
                 engine=None, clock_ms=None, spawn=None, client_factory=None,
                 app_dir=None, env=None, which=None, pid_alive_fn=None,
                 terminate_pid_fn=None, wait_ready_sec=3.0, probe_cache_ms=STATUS_PROBE_CACHE_MS,
                 now_dt_fn=None, sleep_fn=None, monotonic_fn=None):
        self._data_root_fn = data_root_fn or default_data_root_dir
        self._load_settings_fn = load_settings_fn
        self._save_settings_fn = save_settings_fn
        self.engine = engine
        self._clock = clock_ms or (lambda: int(time.time() * 1000))
        self._spawn = spawn or _default_spawn
        self._client_factory = client_factory
        self.app_dir = app_dir
        self.env = env
        self.which = which
        self._pid_alive = pid_alive_fn or pid_alive
        self._terminate_pid = terminate_pid_fn or terminate_pid
        self.wait_ready_sec = max(0.0, float(wait_ready_sec))
        self.probe_cache_ms = max(0, int(probe_cache_ms))
        self._now_dt = now_dt_fn or datetime.datetime.now
        self._sleep = sleep_fn or time.sleep
        self._monotonic = monotonic_fn or time.monotonic
        self._lock = threading.RLock()
        self._proc = None
        self._last_probe = None
        self._last_probe_at = 0
        self._last_error = ""
        self._last_message = ""
        self._last_daily_date = ""
        self._restart_required = False
        self._stop_evt = threading.Event()
        self._threads = []
        # v1.8.1: 실송출 브리지 · 템플릿 복사 기록 · PNG 자산 URL 기준 주소
        self._templates_sync = {}
        self.asset_base_url = ""
        self.output = CasparOutputBridge(self)

    # ----- 경로 -----
    def _root(self) -> Path:
        try:
            return Path(self._data_root_fn())
        except Exception:
            return default_data_root_dir()

    def config_dir(self) -> Path:
        return self._root() / CASPAR_DIRNAME

    def config_file(self) -> Path:
        return self.config_dir() / CONFIG_FILENAME

    def pid_file(self) -> Path:
        return self.config_dir() / PID_FILENAME

    # ----- 설정 읽기/쓰기 -----
    def _read_settings_file(self) -> dict:
        try:
            p = self._root() / "settings.json"
            if p.exists():
                raw = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    return raw
        except Exception:
            pass
        return {}

    def _load_settings(self) -> dict:
        if self._load_settings_fn is not None:
            try:
                d = self._load_settings_fn()
                return d if isinstance(d, dict) else {}
            except Exception:
                return {}
        return self._read_settings_file()

    def _save_settings(self, full_settings: dict):
        if self._save_settings_fn is not None:
            self._save_settings_fn({"casparcg": full_settings.get("casparcg") or {}})
            return
        p = self._root() / "settings.json"
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(full_settings, ensure_ascii=False, indent=2), encoding="utf-8")

    def get_config(self) -> dict:
        raw = self._load_settings().get("casparcg")
        if not isinstance(raw, dict):
            raw = {}
        return normalize_config(raw)

    def write_config_file(self, cfg=None, path=None):
        """casparcg.config XML 을 데이터 폴더에 기록한다."""
        cfg = normalize_config(cfg) if cfg is not None else self.get_config()
        target = Path(path) if path else self.config_file()
        target.parent.mkdir(parents=True, exist_ok=True)
        # CasparCG 미디어·로그·데이터·템플릿 폴더도 함께 준비(상대 경로는 config 폴더 기준)
        base = target.parent
        for key in ("media_path", "log_path", "data_path", "template_path"):
            rel = str(cfg.get(key) or "").strip()
            if rel and not os.path.isabs(rel):
                try:
                    (base / rel).mkdir(parents=True, exist_ok=True)
                except OSError:
                    pass
        xml = build_casparcg_config_xml(cfg)
        target.write_text(xml, encoding="utf-8")
        # v1.8.1: HTML 템플릿 4종을 template-path 폴더로 자동 복사
        try:
            self._templates_sync = sync_templates(cfg, base_dir=base)
        except Exception as exc:  # pragma: no cover - 파일 시스템 이상
            self._templates_sync = {"ok": False, "error": str(exc), "copied": [], "missing": [], "count": 0}
        return target, xml

    def save_config(self, patch=None) -> dict:
        with self._lock:
            old_cfg = self.get_config()
            warnings = []
            if isinstance(patch, dict):
                if "config" in patch and isinstance(patch.get("config"), dict):
                    patch = patch["config"]
                rt = patch.get("daily_restart_time")
                if rt not in (None, "") and not _DAILY_TIME_RE.match(str(rt).strip()):
                    warnings.append("새벽 자동 재기동 시각은 HH:MM 형식(예: 04:00)만 인식했습니다 — 꺼짐으로 저장했습니다.")
            cfg = normalize_config(patch if isinstance(patch, dict) else {}, base=old_cfg)
            settings = dict(self._load_settings())
            settings["casparcg"] = cfg
            try:
                self._save_settings(settings)
            except Exception as exc:
                err = "CasparCG 설정 저장 실패: %s" % exc
                self._last_error = err
                return {"ok": False, "error": err, "message": err, "config": cfg}
            xml = ""
            config_path = str(self.config_file())
            try:
                p, xml = self.write_config_file(cfg)
                config_path = str(p)
            except Exception as exc:
                err = "casparcg.config 생성 실패: %s" % exc
                self._last_error = err
                return {"ok": False, "error": err, "message": err,
                        "config": cfg, "config_path": config_path, "warnings": warnings}
            changed = json.dumps(old_cfg, sort_keys=True) != json.dumps(cfg, sort_keys=True)
            if (old_cfg.get("amcp_host"), old_cfg.get("amcp_port"), old_cfg.get("engine_mode")) != (
                    cfg.get("amcp_host"), cfg.get("amcp_port"), cfg.get("engine_mode")):
                self._last_probe = None
                self._last_probe_at = 0
            running = self._is_running_any()
            if changed and running:
                self._restart_required = True
            self._last_message = "설정을 저장하고 casparcg.config 를 생성했습니다"
            return {"ok": True, "config": cfg, "config_path": config_path,
                    "xml": xml, "restart_required": bool(self._restart_required),
                    "warnings": warnings, "message": self._last_message}

    def preview_xml(self, patch=None) -> dict:
        cfg = normalize_config(patch if isinstance(patch, dict) else {}, base=self.get_config())
        xml = build_casparcg_config_xml(cfg)
        return {"ok": True, "xml": xml, "config": cfg,
                "video_mode": VIDEO_MODES[cfg["format"]],
                "config_path": str(self.config_file())}

    # ----- exe 탐색 -----
    def resolve_exe(self) -> dict:
        return resolve_casparcg_exe(self.get_config(), app_dir=self.app_dir, env=self.env,
                                    which=self.which)

    def detect_exe(self) -> dict:
        """[경로 자동 찾기] — 설정 경로와 무관하게 흔한 설치 위치를 훑는다."""
        auto = auto_detect_casparcg_exe(settings=None, app_dir=self.app_dir, env=self.env,
                                        which=self.which)
        info = resolve_casparcg_exe({"exe_path": ""}, app_dir=self.app_dir, env=self.env,
                                    which=self.which)
        found = bool(auto)
        return {
            "ok": True, "found": found, "path": auto or "",
            "source": info.get("source") if found else "",
            "auto_detected": auto or "",
            "message": ("casparcg.exe 자동 탐색 완료: " + auto) if found
                       else "흔한 설치 위치에서 casparcg.exe 를 찾지 못했습니다 — 직접 경로를 입력하세요.",
        }

    # ----- AMCP -----
    def _make_client(self, host=None, port=None, timeout=None):
        cfg = self.get_config()
        host = host or cfg["amcp_host"]
        port = port or cfg["amcp_port"]
        try:
            port = int(port)
        except (TypeError, ValueError):
            port = DEFAULT_AMCP_PORT
        if self._client_factory is not None:
            return self._client_factory(host, port, timeout)
        t = max(0.1, float(timeout if timeout is not None else AMCP_CONNECT_TIMEOUT))
        return AmcpClient(host, port, connect_timeout=t, read_timeout=max(t, 1.0))

    def _probe_fresh(self, host=None, port=None, timeout=None):
        client = None
        t0 = self._monotonic()
        try:
            client = self._make_client(host, port, timeout)
            res = client.version()
        except Exception as exc:
            res = {"ok": False, "error": "CasparCG AMCP 연결 실패: %s" % exc, "version": ""}
        finally:
            if client is not None:
                try:
                    client.close()
                except Exception:
                    pass
        latency_ms = int(max(0.0, (self._monotonic() - t0) * 1000))
        out = {"ok": bool(res.get("ok")), "connected": bool(res.get("ok")),
               "version": str(res.get("version") or ""),
               "error": "" if res.get("ok") else str(res.get("error") or "연결 실패"),
               "code": res.get("code"), "status": res.get("status") or "",
               "probed_at": self._clock(), "latency_ms": latency_ms}
        self._last_probe = out
        self._last_probe_at = self._clock()
        return out

    def probe(self, force=False, timeout=None, host=None, port=None):
        with self._lock:
            now = self._clock()
            if (not force and self._last_probe is not None
                    and host is None and port is None
                    and (now - self._last_probe_at) < self.probe_cache_ms):
                return dict(self._last_probe)
            return dict(self._probe_fresh(host=host, port=port, timeout=timeout))

    def test_connection(self, host=None, port=None, timeout=None) -> dict:
        """AMCP VERSION 테스트 — 실패해도 예외 없이 명확한 메시지를 돌려준다."""
        cfg = self.get_config()
        h = str(host or "").strip() or cfg["amcp_host"]
        try:
            p = int(port) if port not in (None, "") else cfg["amcp_port"]
        except (TypeError, ValueError):
            p = cfg["amcp_port"]
        if not _HOST_RE.match(h):
            err = "AMCP 호스트 주소가 올바르지 않습니다: %s" % h
            return {"ok": False, "connected": False, "host": h, "port": p,
                    "version": "", "error": err, "message": err}
        if not (1 <= p <= 65535):
            err = "AMCP 포트는 1~65535 범위여야 합니다: %s" % p
            return {"ok": False, "connected": False, "host": h, "port": p,
                    "version": "", "error": err, "message": err}
        res = self._probe_fresh(host=h, port=p, timeout=timeout)
        out = dict(res)
        out.update({"host": h, "port": p})
        if res["connected"]:
            out["message"] = "AMCP 연결 성공 — CasparCG %s (%s:%d, %dms)" % (
                res["version"] or "?", h, p, res["latency_ms"])
        else:
            out["message"] = res["error"] + " — CasparCG가 실행 중인지 확인하세요"
        return out

    def amcp(self, host=None, port=None, timeout=None) -> AmcpClient:
        """외부에서 AMCP 명령을 보낼 때 쓰는 클라이언트(호출자가 close)."""
        return self._make_client(host, port, timeout)

    # ----- PID 파일 -----
    def read_pid_file(self):
        fp = self.pid_file()
        try:
            if not fp.exists():
                return None
            raw = json.loads(fp.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                return None
            pid = int(raw.get("pid") or 0)
            if pid <= 0:
                return None
            raw["pid"] = pid
            return raw
        except Exception:
            return None

    def write_pid_file(self, info: dict):
        fp = self.pid_file()
        fp.parent.mkdir(parents=True, exist_ok=True)
        fp.write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding="utf-8")

    def remove_pid_file(self):
        try:
            self.pid_file().unlink()
        except OSError:
            pass

    # ----- 상태 -----
    def _is_running_any(self) -> bool:
        pid_info = self.read_pid_file()
        if pid_info and self._pid_alive(pid_info.get("pid")):
            return True
        if self._last_probe and self._last_probe.get("connected"):
            return True
        return False

    def _clock_sync_status(self, now=None) -> dict:
        if self.engine is not None and hasattr(self.engine, "clock_sync_state"):
            try:
                cs = self.engine.clock_sync_state(now=now)
                if isinstance(cs, dict):
                    return cs
            except Exception:
                pass
        now = self._clock() if now is None else int(now)
        delay = next_second_delay_ms(now)
        return {"synced": False, "offset_ms": 0, "synced_at": 0, "source": "",
                "server_now_ms": now, "clock_now_ms": now,
                "next_second_in_ms": delay,
                "next_second_epoch_ms": next_second_align_ms(now)}

    def status(self, probe=True) -> dict:
        with self._lock:
            cfg = self.get_config()
            exe = self.resolve_exe()
            now = self._clock()
            pid_info = self.read_pid_file()
            stale_pid = None
            if pid_info and not self._pid_alive(pid_info.get("pid")):
                stale_pid = pid_info.get("pid")
                self.remove_pid_file()
                pid_info = None
            if self._proc is not None:
                try:
                    if self._proc.poll() is not None:
                        self._proc = None
                        if pid_info:
                            self.remove_pid_file()
                            pid_info = None
                except Exception:
                    pass
            if probe:
                probe_res = self.probe(force=False)
            else:
                probe_res = dict(self._last_probe or {
                    "connected": False, "version": "", "error": "", "latency_ms": 0,
                    "probed_at": 0, "ok": False})
            connected = bool(probe_res.get("connected"))
            managed = bool(pid_info)
            running = managed or connected
            enabled = cfg["engine_mode"] == "casparcg"
            if not enabled:
                state = "disabled"
                message = "자체 DeckLink 엔진 사용 중" + (" · CasparCG 연결됨" if connected else "")
            elif managed:
                state = "running"
                message = "실행 중 (PID %s)%s" % (pid_info.get("pid"), (" · CasparCG " + probe_res.get("version")) if connected and probe_res.get("version") else "")
            elif connected:
                state = "adopted"
                message = "이미 실행 중인 CasparCG에 연결됨" + ((" · " + probe_res.get("version")) if probe_res.get("version") else "")
            else:
                state = "stopped"
                message = "중지됨"
            if enabled and not exe["found"]:
                message += " · casparcg.exe 경로 없음"
            out = {
                "ok": True,
                "enabled": enabled,
                "state": state,
                "engine_mode": cfg["engine_mode"],
                "config": cfg,
                "config_path": str(self.config_file()),
                "pid_file": str(self.pid_file()),
                "exe_path": exe["path"],
                "exe_found": bool(exe["found"]),
                "exe_source": exe["source"],
                "configured_exe_path": exe["configured_path"],
                "auto_detected_exe": exe["auto_detected"],
                "invalid_configured_exe": bool(exe["invalid_configured"]),
                "running": running,
                "managed": managed,
                "connected": connected,
                "adopted": bool(connected and not managed),
                "pid": pid_info.get("pid") if managed else None,
                "pid_info": pid_info or {},
                "stale_pid_removed": stale_pid,
                "version": str(probe_res.get("version") or ""),
                "latency_ms": probe_res.get("latency_ms", 0),
                "probe_error": "" if connected else probe_res.get("error", ""),
                "auto_start": bool(cfg["auto_start"]),
                "keep_alive_on_close": bool(cfg["keep_alive_on_close"]),
                "restart_required": bool(self._restart_required),
                "daily_restart": {
                    "time": cfg["daily_restart_time"],
                    "enabled": bool(cfg["daily_restart_time"]),
                    "last_restart_date": self._last_daily_date,
                },
                "clock_sync": self._clock_sync_status(now),
                "layers": {"subtitle": LAYERS["subtitle"], "scroll": LAYERS["scroll"],
                           "logo": LAYERS["logo"], "clock_weather": LAYERS["clock_weather"]},
                "last_error": self._last_error,
                "last_message": self._last_message or message,
                "state_message": message,
                "output": self.output.status(connected=connected),
                "updated_at": now,
            }
            return out

    # ----- 시작 -----
    def _pid_from_proc(self, proc):
        try:
            return int(getattr(proc, "pid", 0) or 0)
        except (TypeError, ValueError):
            return 0

    def _proc_exited(self, proc):
        try:
            return proc.poll() is not None
        except Exception:
            return False

    def start(self, config_patch=None) -> dict:
        with self._lock:
            cfg = self.get_config()
            if cfg["engine_mode"] != "casparcg":
                err = "송출 엔진이 '자체 엔진'으로 설정되어 있습니다 — ⚙ 설정에서 'CasparCG 백그라운드 연동'으로 바꿔 저장하세요."
                return {"ok": False, "code": "engine_mode_native", "error": err,
                        "message": err, "status": self.status(probe=False)}
            if isinstance(config_patch, dict) and config_patch:
                saved = self.save_config(config_patch)
                if not saved.get("ok"):
                    return saved
                cfg = saved["config"]

            # 1) 이미 실행 중인 CasparCG 가 있으면 새로 띄우지 않고 붙는다(별도 실행 불필요)
            probe_res = self._probe_fresh(timeout=0.8)
            if probe_res["connected"]:
                pid_info = self.read_pid_file()
                managed = bool(pid_info and self._pid_alive(pid_info.get("pid")))
                msg = ("이미 실행 중인 CasparCG에 연결했습니다" + (" (관리 중인 PID %s)" % pid_info.get("pid") if managed else " (별도 실행 중)"))
                self._last_message = msg
                self._last_error = ""
                self._restart_required = False
                out = {"ok": True, "already_running": True, "started": False,
                       "adopted": not managed, "pid": pid_info.get("pid") if managed else None,
                       "version": probe_res.get("version") or "", "message": msg}
                out["status"] = self.status(probe=False)
                return out

            # 2) 관리 중인 PID 가 살아 있으면(부팅 중일 수 있음) 중복 실행하지 않는다
            pid_info = self.read_pid_file()
            if pid_info and self._pid_alive(pid_info.get("pid")):
                msg = "이미 실행 중입니다 (PID %s) — AMCP 응답을 기다리는 중입니다" % pid_info.get("pid")
                self._last_message = msg
                out = {"ok": True, "already_running": True, "started": False,
                       "adopted": False, "pid": pid_info.get("pid"), "version": "",
                       "message": msg}
                out["status"] = self.status(probe=False)
                return out

            # 3) exe 경로 확인(설정 경로 → 자동 탐색)
            exe = self.resolve_exe()
            if not exe["found"]:
                err = ("casparcg.exe를 찾지 못했습니다 — 경로를 직접 입력하거나 [경로 자동 찾기]로 확인하세요. "
                       "(앱 폴더 casparcg\\casparcg.exe · C:\\CasparCG\\Server\\casparcg.exe · PATH)")
                self._last_error = err
                return {"ok": False, "code": "exe_not_found", "error": err,
                        "message": err, "status": self.status(probe=False)}

            # 4) casparcg.config XML 자동 생성
            try:
                config_path, _xml = self.write_config_file(cfg)
            except Exception as exc:
                err = "casparcg.config 생성 실패: %s" % exc
                self._last_error = err
                return {"ok": False, "code": "config_write_failed", "error": err,
                        "message": err, "status": self.status(probe=False)}

            # 5) 콘솔 창 없이 백그라운드 실행 (첫 인자가 config 파일 경로)
            cmd = [exe["path"], str(config_path)]
            try:
                proc = self._spawn(cmd, str(config_path.parent))
            except Exception as exc:
                err = "CasparCG 실행 실패: %s" % exc
                self._last_error = err
                return {"ok": False, "code": "spawn_failed", "error": err,
                        "message": err, "status": self.status(probe=False)}
            self._proc = proc
            pid = self._pid_from_proc(proc)
            now = self._clock()
            if pid > 0:
                self.write_pid_file({
                    "pid": pid, "exe": exe["path"], "config": str(config_path),
                    "started_at": now, "format": cfg["format"],
                    "exe_source": exe["source"],
                })
            self._restart_required = False

            # 6) AMCP 응답 대기(프로세스가 바로 죽으면 실패로 알린다)
            ready = False
            version = ""
            deadline = self._monotonic() + self.wait_ready_sec
            while self.wait_ready_sec > 0:
                if self._proc_exited(proc):
                    code = getattr(proc, "returncode", None)
                    self._proc = None
                    self.remove_pid_file()
                    err = ("CasparCG가 바로 종료되었습니다 (종료 코드 %s) — casparcg.config · "
                           "DeckLink 장치(장치 번호)를 확인하세요." % (code if code is not None else "?"))
                    self._last_error = err
                    return {"ok": False, "code": "exited_immediately", "error": err,
                            "message": err, "pid": pid, "config_path": str(config_path),
                            "status": self.status(probe=False)}
                remaining = deadline - self._monotonic()
                if remaining <= 0:
                    break
                res = self._probe_fresh(timeout=min(0.5, max(0.1, remaining)))
                if res["connected"]:
                    ready = True
                    version = res.get("version") or ""
                    break
                self._sleep(min(0.15, max(0.01, deadline - self._monotonic())))

            self._last_error = ""
            if ready:
                msg = "CasparCG를 백그라운드로 시작했습니다 (PID %s%s)" % (
                    pid, (", v" + version) if version else "")
            else:
                msg = "CasparCG를 백그라운드로 시작했습니다 (PID %s) — AMCP 응답 대기 중" % pid
            self._last_message = msg
            out = {"ok": True, "already_running": False, "started": True, "adopted": False,
                   "pid": pid, "ready": ready, "version": version,
                   "config_path": str(config_path), "exe": exe["path"],
                   "exe_source": exe["source"], "message": msg}
            out["status"] = self.status(probe=False)
            return out

    # ----- 중지 -----
    def stop(self, reason="api") -> dict:
        with self._lock:
            pid_info = self.read_pid_file()
            proc = self._proc
            pid = 0
            if pid_info:
                pid = int(pid_info.get("pid") or 0)
            if not pid and proc is not None:
                pid = self._pid_from_proc(proc)
            if not pid or not self._pid_alive(pid):
                # 이 앱이 관리하지 않는(외부에서 띄운) CasparCG 만 연결된 경우
                was_connected = bool(self._last_probe and self._last_probe.get("connected"))
                self._proc = None
                self.remove_pid_file()
                if was_connected:
                    err = ("별도로 실행 중인 CasparCG는 이 앱이 시작하지 않아 종료하지 않았습니다 — "
                           "필요하면 직접 종료하세요.")
                    self._last_message = err
                    out = {"ok": False, "code": "not_managed", "stopped": False,
                           "error": err, "message": err}
                    out["status"] = self.status(probe=False)
                    return out
                msg = "CasparCG가 이미 꺼져 있습니다"
                self._last_message = msg
                out = {"ok": True, "stopped": False, "already_stopped": True,
                       "pid": None, "message": msg}
                out["status"] = self.status(probe=False)
                return out

            stopped = False
            if proc is not None:
                try:
                    if proc.poll() is None:
                        proc.terminate()
                except Exception:
                    pass
                try:
                    proc.wait(timeout=2.0)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass
                    try:
                        proc.wait(timeout=1.0)
                    except Exception:
                        pass
                stopped = not self._pid_alive(pid)
                if not stopped and pid > 0:
                    stopped = bool(self._terminate_pid(pid))
            else:
                stopped = bool(self._terminate_pid(pid))

            if not stopped and self._pid_alive(pid):
                err = "CasparCG를 종료하지 못했습니다 (PID %s)" % pid
                self._last_error = err
                out = {"ok": False, "code": "stop_failed", "stopped": False,
                       "pid": pid, "error": err, "message": err}
                out["status"] = self.status(probe=False)
                return out
            self._proc = None
            self.remove_pid_file()
            self._last_probe = None
            self._last_probe_at = 0
            msg = "CasparCG를 종료했습니다 (PID %s%s)" % (
                pid, "" if reason == "api" else " · " + str(reason))
            self._last_message = msg
            self._last_error = ""
            out = {"ok": True, "stopped": True, "pid": pid, "message": msg}
            out["status"] = self.status(probe=False)
            return out

    # ----- 앱 시작/종료 훅 -----
    def on_app_start(self) -> dict:
        """LiveCG Studio 기동 시: CasparCG 모드 + auto_start 이면 별도 실행 없이 자동으로 띄운다."""
        cfg = self.get_config()
        if cfg["engine_mode"] != "casparcg":
            return {"ok": True, "skipped": True, "reason": "engine_mode_native",
                    "message": "자체 엔진 모드 — CasparCG 자동 실행 안 함"}
        if not cfg["auto_start"]:
            return {"ok": True, "skipped": True, "reason": "auto_start_off",
                    "message": "자동 실행 꺼짐 — CasparCG를 자동으로 띄우지 않습니다"}
        return self.start()

    def on_app_shutdown(self) -> dict:
        """앱 종료 훅 — 24시간 모드(keep_alive_on_close)면 프로세스를 유지한다."""
        cfg = self.get_config()
        if cfg["keep_alive_on_close"]:
            return {"ok": True, "kept_alive": True, "stopped": False,
                    "message": "24시간 모드 — CasparCG 프로세스를 유지합니다"}
        if cfg["engine_mode"] != "casparcg":
            return {"ok": True, "kept_alive": False, "skipped": True}
        res = self.stop(reason="app_shutdown")
        res["kept_alive"] = False
        return res

    # ----- 새벽 자동 재기동 -----
    def maybe_daily_restart(self, now_dt=None) -> dict:
        """daily_restart_time(HH:MM)이면 하루 한 번 재기동한다. 기본은 꺼짐(빈 값)."""
        with self._lock:
            cfg = self.get_config()
            t = cfg["daily_restart_time"]
            if cfg["engine_mode"] != "casparcg" or not t:
                return {"restarted": False, "reason": "disabled"}
            now = now_dt or self._now_dt()
            hh, mm = [int(x) for x in t.split(":")]
            if now.hour != hh or now.minute != mm:
                return {"restarted": False, "reason": "not_time"}
            date_str = now.strftime("%Y-%m-%d")
            if self._last_daily_date == date_str:
                return {"restarted": False, "reason": "already_done", "date": date_str}
            pid_info = self.read_pid_file()
            managed = bool(pid_info and self._pid_alive(pid_info.get("pid")))
            connected = bool((self._last_probe or {}).get("connected"))
            if not managed and not connected:
                if not cfg["auto_start"]:
                    return {"restarted": False, "reason": "not_running"}
            self._last_daily_date = date_str
            stop_res = self.stop(reason="daily_restart")
            if not stop_res.get("ok"):
                return {"restarted": False, "reason": stop_res.get("code", "stop_failed"),
                        "date": date_str, "stop": stop_res}
            if not cfg["auto_start"]:
                return {"restarted": True, "date": date_str, "stop": stop_res,
                        "start": {"ok": True, "skipped": True}}
            start_res = self.start()
            return {"restarted": bool(start_res.get("ok")), "date": date_str,
                    "stop": stop_res, "start": start_res}

    # ----- clock_sync 정각 정렬 대기 -----
    def wait_for_next_second(self, sleep_fn=None, now_fn=None, max_iters=600) -> dict:
        """서버 시간(clock_sync 오프셋 반영) 기준 다음 초 정각(00ms)까지 대기한다."""
        sleep_fn = sleep_fn or self._sleep
        now_fn = now_fn or self._clock
        cs = self._clock_sync_status(now_fn())
        remaining = int(cs["next_second_in_ms"])
        waited = 0
        iters = 0
        while remaining > 0 and iters < max_iters:
            step = remaining / 1000.0
            sleep_fn(step)
            waited += remaining
            iters += 1
            cs2 = self._clock_sync_status(now_fn())
            remaining = int(cs2["next_second_in_ms"])
            if remaining >= 1000:
                break
        return {"waited_ms": waited, "aligned_epoch_ms": cs["next_second_epoch_ms"],
                "clock_sync": self._clock_sync_status(now_fn()), "iterations": iters}

    # ----- 백그라운드 스레드(새벽 자동 재기동) -----
    def start_background_threads(self, interval_sec=15.0):
        with self._lock:
            if any(t.is_alive() for t in self._threads):
                return self._threads
            self._stop_evt.clear()

            def _loop():
                while not self._stop_evt.wait(interval_sec):
                    try:
                        self.maybe_daily_restart()
                    except Exception:
                        pass

            t = threading.Thread(target=_loop, name="caspar-daily-restart", daemon=True)
            self._threads = [t]
            t.start()
            return self._threads

    def stop_background_threads(self):
        self._stop_evt.set()
        for t in list(self._threads):
            try:
                if t.is_alive() and t is not threading.current_thread():
                    t.join(timeout=1.0)
            except Exception:
                pass
        self._threads = []

    # ------------------------------------------------------------------
    # v1.8.1: 실송출 — 자산 · 템플릿 · 출력 켜기/끄기 · 상태
    # ------------------------------------------------------------------
    def asset_dir(self) -> Path:
        return self.config_dir() / ASSET_DIRNAME

    def write_asset(self, name, data: bytes) -> Path:
        if not _SAFE_ASSET_RE.match(str(name or "")):
            raise ValueError("허용되지 않는 자산 이름입니다: %r" % (name,))
        d = self.asset_dir()
        d.mkdir(parents=True, exist_ok=True)
        fp = d / name
        tmp = d / (name + ".tmp")
        tmp.write_bytes(bytes(data))
        os.replace(tmp, fp)
        return fp

    def asset_file(self, name):
        """이름이 안전한 PNG 자산이면 그 경로를, 아니면 None."""
        if not _SAFE_ASSET_RE.match(str(name or "")):
            return None
        return self.asset_dir() / name

    def asset_url(self, name) -> str:
        base = str(self.asset_base_url or os.environ.get("PHOTOSHOP_CASPAR_ASSET_BASE") or DEFAULT_ASSET_BASE).rstrip("/")
        return "%s/api/engine/caspar/asset/%s" % (base, name)

    def output_enabled(self) -> bool:
        """v1.8.1: engine_mode == casparcg 이면 자체 DeckLink 엔진 대신 CasparCG 레이어로 송출한다."""
        return self.get_config().get("engine_mode") == "casparcg"

    def caspar_output_status(self, kind="broadcast"):
        """CG / LOGO_OUT 상태에 덮어쓸 CasparCG 출력 상태. 자체 엔진 모드(native)이면 None."""
        cfg = self.get_config()
        if cfg.get("engine_mode") != "casparcg":
            return None
        try:
            connected = bool(self.probe(timeout=0.5).get("connected"))
        except Exception:
            connected = False
        on = bool(self.output.on.get(kind))
        running = bool(on and connected)
        layers = "10/20" if kind == "broadcast" else "30/40"
        frames = int(self.output.counts.get(kind) or 0)
        err = ""
        if on and not connected:
            err = "CasparCG AMCP 연결 안 됨 (%s:%s)" % (cfg.get("amcp_host"), cfg.get("amcp_port"))
        if running:
            message = "CasparCG 송출 중 · 레이어 %s · %s · %d프레임" % (layers, cfg.get("format"), frames)
        elif on:
            message = "CasparCG AMCP 연결 안 됨 — casparcg.exe 실행과 AMCP 포트를 확인하세요"
        else:
            message = "CasparCG 송출 꺼짐"
        return {
            "casparcg_active": True, "casparcg": True, "code": "casparcg_active",
            "running": running, "alive": running,
            "fill": "CasparCG", "key": layers, "format": cfg.get("format"), "frames": frames,
            "error": err, "last_error": err, "message": message,
            "caspar_channel": OUTPUT_CHANNEL,
            "caspar_layers": [LAYER_SUBTITLE, LAYER_SCROLL] if kind == "broadcast" else [LAYER_LOGO, LAYER_CLOCK_WEATHER],
        }

    def set_output_on(self, kind, on: bool) -> dict:
        """v1.8.1: CasparCG 모드에서 [송출 시작/중지] — 자체 FFmpeg 대신 이 스위치가 출력을 켜고 끈다."""
        if kind not in ("broadcast", "logo"):
            raise KeyError(kind)
        with self._lock:
            self.output.on[kind] = bool(on)
        self.output.notify()
        return self.caspar_output_status(kind) or {}

    def output_on(self, kind) -> bool:
        return bool(self.output.on.get(kind))

    def note_clear(self, scope="cg"):
        """v1.8.1: 비우기 직전 상태를 브리지에 기억시킨다(직후 날라오는 낡은 sync 의 재송출 방지)."""
        try:
            self.output.note_clear(scope)
        except Exception:
            pass

    def push_subtitle_frame(self, frame, fade_ms=0):
        """v1.8.1: 브라우저 캔버스 RGBA 프레임 → PNG 자산 → 레이어 10 템플릿이 이미지로 송출."""
        if not self.output_enabled():
            return False, "CasparCG 모드가 아닙니다"
        if not isinstance(frame, (bytes, bytearray)) or len(frame) != OUTPUT_FRAME_W * OUTPUT_FRAME_H * 4:
            return False, "프레임 크기가 다릅니다 (%s바이트)" % (len(frame) if frame is not None else 0)
        png = encode_rgba_png(frame, OUTPUT_FRAME_W, OUTPUT_FRAME_H)
        if not png:
            return False, "Pillow 가 없어 캔버스 프레임을 PNG로 바꾸지 못했습니다"
        try:
            self.write_asset(ASSET_SUBTITLE, png)
        except Exception as exc:
            return False, "자막 자산 쓰기 실패: %s" % exc
        self.output.note_subtitle(png)
        self.output.notify()
        return True, "CasparCG 자막 레이어(10)로 프레임을 보냈습니다"

    def push_logo_frame(self, frame, fade_ms=0):
        """v1.8.1: 로고송출 RGBA 프레임 수신 — 브리지가 로고 영역만 잘라 레이어 30/40 으로 보낸다."""
        if not self.output_enabled():
            return False, "CasparCG 모드가 아닙니다"
        if not isinstance(frame, (bytes, bytearray)) or len(frame) != OUTPUT_FRAME_W * OUTPUT_FRAME_H * 4:
            return False, "프레임 크기가 다릅니다 (%s바이트)" % (len(frame) if frame is not None else 0)
        self.output.note_logo_frame(bytes(frame))
        self.output.notify()
        return True, "CasparCG 로고 레이어(30/40) 프레임을 받았습니다"

    def start_output_bridge(self, interval=None):
        return self.output.start(interval=interval)

    def stop_output_bridge(self):
        self.output.stop()
