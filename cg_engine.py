"""LiveCG Studio v1.7.0 — 송출 상태·타이머 엔진 (서버 진실의 원천).

브라우저(static/js/*.js)가 화면을 그려 DeckLink 로 프레임을 보내지만,
"무엇이 지금 송출 중이고 언제 다음으로 넘어가야 하는가"의 진실은 이 서버 모듈이 들고 있는다.

  - CG       : 현재 PGM 장면(데이터 포함)·시작 시각·스크롤 시퀀스(대기 lead / 재생 playing / 아웃 out)·
               자동 넘김 타이머·장면 목록(자동 넘김용 메타)
  - LOGO_OUT : ON/OFF·현재 슬롯/세트·겹침 표시·겹침 비움·플레이리스트·시계/날씨 레이어·크로스페이드

동작 방식(하이브리드):
  * 브라우저가 살아 있으면(2.5초 안에 sync 또는 상태 폴링) 클라이언트가 보내는 타임라인을 그대로
    저장하고, 파생 상태(스크롤 offset·회차, 남은 시간, 시계 초)를 계산해 돌려준다.
  * 브라우저 창이 닫히거나 타이머가 2.5초 넘게 멈추면 서버 스레드가 타임라인을 이어서 진행한다.
      - 스크롤: 경과·반복 완료를 계산해 자동 아웃, PGM 이면 DeckLink 화면 비우기(CG.clear) 호출.
                한글 TTF 글꼴을 찾으면 Pillow 로 스크롤 띠 프레임을 직접 합성해 계속 보낸다.
      - 자동 넘김: 주기가 되면 다음 장면으로 타임라인을 전진시키고 이벤트(auto_take)를 남긴다.
      - 로고 플레이리스트: 표시 시간이 끝난 슬롯을 다음 슬롯으로 전진(이벤트 logo_advance).
      - 시계: offset 을 반영한 epoch_ms/sec 를 매 틱 갱신한다.
  * 한계(정직한 폴백): 뉴스·예능 자막, 로고 그래픽, 시계·날씨 레이어는 브라우저 Canvas(웹폰트·GIF·영상)가
    그린다. 서버 합성은 글자만 있는 스크롤 띠까지이며, 그 밖의 장면은 마지막 클라이언트 프레임을
    유지하고 frame_stale=true 로 표시한다. 브라우저가 돌아오면 클라이언트가 복원 후 즉시 프레임을
    다시 보낸다(복원 이벤트에 needs_render 표시).

스레드: CgEngine.start() 로 시작하는 데몬 스레드 1개("cg-engine"). stop()/서버 shutdown 에서 join 한다.
"""
import json
import os
import threading
import time
from pathlib import Path

try:  # Pillow 는 이미지 처리용(설치형 exe 에 포함). 없어도 상태 엔진은 동작한다.
    from PIL import Image, ImageColor, ImageDraw, ImageFont  # type: ignore
except Exception:  # pragma: no cover
    Image = ImageDraw = ImageFont = ImageColor = None

CG_W, CG_H = 1920, 1080
TAKEOVER_AFTER_MS = 2500      # 이 시간 넘게 클라이언트 sync/폴링이 없으면 서버가 이어서 진행
MAX_EVENTS = 40
MAX_SCENES = 500


def now_ms() -> int:
    return int(time.time() * 1000)


def next_second_delay_ms(now_ms) -> int:
    """서버 시간 기준 다음 초 정각(00ms)까지 남은 ms (1..1000).

    예) 1234ms → 766ms · 1000ms → 1000ms(정확히 정각이면 다음 정각까지 1초).
    CasparCG v1.8.0 시계 동기화(정각 00ms 정렬)와 API clock_sync 상태가 같이 쓴다.
    """
    return 1000 - (int(now_ms) % 1000)


def next_second_align_ms(now_ms) -> int:
    """다음 초 정각(00ms)의 epoch ms."""
    return int(now_ms) + next_second_delay_ms(now_ms)


def _clamp(v, lo, hi):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return lo
    if v != v:  # NaN
        return lo
    return max(lo, min(hi, v))


def _int_or(v, d=0):
    try:
        return int(v)
    except (TypeError, ValueError):
        return d


def _bool(v):
    if isinstance(v, bool):
        return v
    if isinstance(v, (int, float)):
        return v != 0
    if isinstance(v, str):
        return v.strip().lower() in ("1", "true", "yes", "on")
    return bool(v)


def _trim_value(v):
    """동기화 JSON 을 가볍게 유지: 큰 data: URL(이미지·영상)은 빼고 길이만 남긴다.
    (장면 목록은 어차피 브라우저 localStorage 에 있으므로 복원은 그쪽이 우선이다.)"""
    if isinstance(v, str):
        if v.startswith("data:") and len(v) > 2048:
            return ""
        if len(v) > 20000:
            return v[:20000]
        return v
    if isinstance(v, (int, float, bool)) or v is None:
        return v
    return str(v)


def _trim_fields(fields):
    out = {}
    if isinstance(fields, dict):
        for k, v in fields.items():
            if isinstance(k, str) and len(k) < 64:
                out[k] = _trim_value(v)
    return out


def _trim_elements(els):
    out = []
    if isinstance(els, list):
        for e in els[:80]:
            if not isinstance(e, dict):
                continue
            d = {}
            for k, v in e.items():
                if k in ("imgSrc", "src", "dataUrl", "image"):
                    d[k] = _trim_value(v)
                elif isinstance(v, (str, int, float, bool)) or v is None:
                    d[k] = _trim_value(v)
            out.append(d)
    return out


def _trim_scene(scene, full=True):
    if not isinstance(scene, dict):
        return None
    sid = scene.get("id")
    d = {
        "id": str(sid) if sid is not None else None,
        "type": str(scene.get("type") or "news"),
        "tpl": str(scene.get("tpl") or ""),
        "fields": _trim_fields(scene.get("fields")),
    }
    lay = scene.get("layout")
    if isinstance(lay, dict):
        d["layout"] = {"dx": _int_or(lay.get("dx"), 0), "dy": _int_or(lay.get("dy"), 0),
                       "scale": _clamp(lay.get("scale", 1), 0.2, 8.0)}
    if scene.get("cue"):
        d["cue"] = str(scene.get("cue"))[:64]
    if full:
        if isinstance(scene.get("elements"), list):
            d["elements"] = _trim_elements(scene.get("elements"))
        if isinstance(scene.get("spans"), dict):
            d["spans"] = scene.get("spans")
    return d


def _trim_scenes(scenes):
    out = []
    if isinstance(scenes, list):
        for s in scenes[:MAX_SCENES]:
            t = _trim_scene(s, full=False)
            if t and t.get("id"):
                out.append(t)
    return out


# ---------------------------------------------------------------------------
# 스크롤 타임라인 계산 (static/index.html CORE 의 scrollSeqStateAt / scrollSeqStatusInfo 미러)
# ---------------------------------------------------------------------------
def scroll_state_at(scroll, now):
    """scroll = {scene_id, phase, started_at, repeats, span, speed_px} → 계산된 현재 상태."""
    s = scroll or {}
    sid = s.get("scene_id")
    phase = str(s.get("phase") or "idle")
    reps = int(_clamp(_int_or(s.get("repeats"), 2), 1, 5))
    out = {"scene_id": sid, "phase": phase, "repeats": reps, "offset": 0.0, "progress": 0.0,
           "pass": 0, "total_ms": 0.0, "remaining_ms": None, "elapsed_ms": 0.0, "computable": True,
           "started_at": _int_or(s.get("started_at"), 0), "ended_at": _int_or(s.get("ended_at"), 0),
           "span": float(s.get("span") or 0), "speed_px": float(s.get("speed_px") or 0)}
    if not sid or phase == "idle":
        out["phase"] = "idle"
        return out
    if phase == "out":
        out["phase"] = "out"
        out["progress"] = 1.0
        return out
    if phase == "lead":
        out["phase"] = "lead"
        return out
    span = float(s.get("span") or 0)
    speed = float(s.get("speed_px") or 0)
    if span <= 0 or speed <= 0:
        out["computable"] = False   # 클라이언트 측정값이 아직 없음 — 타임라인을 넘기지 않는다
        out["elapsed_ms"] = max(0.0, (now or 0) - float(s.get("started_at") or 0))
        return out
    speed = max(20.0, speed)
    pass_ms = max(150.0, span / speed * 1000.0)
    total = pass_ms * reps
    el = max(0.0, float(now or 0) - float(s.get("started_at") or 0))
    out["elapsed_ms"] = el
    out["total_ms"] = total
    if el >= total:
        out["phase"] = "out"
        out["offset"] = 0.0
        out["progress"] = 1.0
        out["pass"] = reps
        out["remaining_ms"] = 0.0
        return out
    out["phase"] = "playing"
    out["offset"] = (el / 1000.0 * speed) % span
    out["progress"] = el / total
    out["pass"] = min(reps, int(el / pass_ms) + 1)
    out["remaining_ms"] = max(0.0, total - el)
    return out


# ---------------------------------------------------------------------------
# 로고 플레이리스트 계산 (static/js/logo.js logoPlaylistState 미러)
# ---------------------------------------------------------------------------
def _logo_seq(items, playlist):
    items = items or []
    pl = playlist or {}
    if pl.get("mode") == "section" and isinstance(pl.get("section_ids"), list):
        seq = []
        for sid in pl.get("section_ids") or []:
            for i, it in enumerate(items):
                if it.get("id") == sid:
                    seq.append({"it": it, "i": i})
                    break
        return seq
    return [{"it": it, "i": i} for i, it in enumerate(items) if it.get("on")]


def logo_playlist_state(items, playlist, now):
    seq = _logo_seq(items, playlist)
    if not seq:
        return None
    pl = playlist or {}
    hold_last = pl.get("mode") == "section"
    pos = -1
    cur_id = pl.get("cur_id")
    if cur_id:
        for k, x in enumerate(seq):
            if x["i"] >= 0 and x["it"].get("id") == cur_id:
                pos = k
                break
    if pos < 0:
        try:
            want_i = int(pl.get("idx"))
        except (TypeError, ValueError):
            want_i = -1
        for k, x in enumerate(seq):
            if x["i"] == want_i:
                pos = k
                break
    if pos < 0:
        pos = 0
    started = float(pl.get("started_at") or now or 0)
    el = max(0.0, float(now or 0) - started)
    guard = 0
    while guard < len(seq) + 2:
        guard += 1
        cur = seq[pos]
        dur = max(0.0, float(cur["it"].get("duration") or 0))
        is_last = pos + 1 >= len(seq)
        if hold_last and is_last:
            return {"idx": cur["i"], "id": cur["it"].get("id"), "pos": pos, "dur": 0, "elapsed": 0,
                    "total": len(seq), "ended": False, "hold": True, "slide_started_at": started}
        if dur <= 0:
            return {"idx": cur["i"], "id": cur["it"].get("id"), "pos": pos, "dur": 0, "elapsed": el,
                    "total": len(seq), "ended": False, "slide_started_at": started}
        if el < dur * 1000.0:
            return {"idx": cur["i"], "id": cur["it"].get("id"), "pos": pos, "dur": dur, "elapsed": el,
                    "total": len(seq), "ended": False, "slide_started_at": (now or 0) - el}
        el -= dur * 1000.0
        if not is_last:
            pos += 1
        elif pl.get("loop") and not hold_last:
            pos = 0
        else:
            return {"idx": cur["i"], "id": cur["it"].get("id"), "pos": pos, "dur": dur,
                    "elapsed": dur * 1000.0, "total": len(seq), "ended": True,
                    "slide_started_at": started}
    last = seq[min(pos, len(seq) - 1)]
    return {"idx": last["i"], "id": last["it"].get("id"), "pos": min(pos, len(seq) - 1), "dur": 0,
            "elapsed": 0, "total": len(seq), "ended": False, "slide_started_at": started}


# ---------------------------------------------------------------------------
# 서버 측 스크롤 띠 프레임 합성 (Pillow · 한글 TTF 가 있을 때만)
# ---------------------------------------------------------------------------
_FONT_CACHE = {"path": None, "checked": False}


def find_korean_font():
    """Pillow 로 한글을 그릴 수 있는 TTF/TTC 를 찾는다. 없으면 None (그때는 프레임 합성을 건너뛴다)."""
    if _FONT_CACHE["checked"]:
        return _FONT_CACHE["path"]
    _FONT_CACHE["checked"] = True
    env = os.environ.get("PHOTOSHOP_CG_FONT")
    cands = []
    if env:
        cands.append(env)
    here = Path(__file__).resolve().parent
    cands += [str(here / "static" / "fonts" / n) for n in ("NotoSansKR-Bold.ttf", "NanumGothic-Bold.ttf")]
    cands += [
        "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf",
        "/workspace/.local/share/fonts/NotoSansCJKkr-Regular.ttf",
        "/usr/share/fonts/truetype/nanum/NanumGothic.ttf",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "C:/Windows/Fonts/malgunbd.ttf",
        "C:/Windows/Fonts/malgun.ttf",
        "/System/Library/Fonts/AppleSDGothicNeo.ttc",
        "/Library/Fonts/AppleGothic.ttf",
    ]
    for p in cands:
        try:
            if p and os.path.isfile(p):
                _FONT_CACHE["path"] = p
                return p
        except Exception:
            continue
    return None


def _rgb(hex_color, default=(255, 255, 255)):
    try:
        if ImageColor is None:
            return default
        return ImageColor.getrgb(str(hex_color))
    except Exception:
        return default


def render_scroll_ticker_frame(fields, phase="playing", offset=0.0, width=None, height=None):
    """스크롤 띠자막(글자만 있는 하단 띠)을 RGBA 프레임으로 합성한다.

    해상도는 파라미터(width, height)로 받고, 없으면 기본 상수 CG_W×CG_H 를 쓴다
    (향후 4K UHD 로 바꿀 때 상수/파라미터만 바꾸면 되도록 치수를 하드코딩하지 않는다).
    브라우저 drawScrollScene 과 같은 띠 높이·라벨 폭 규칙을 따른다. 글꼴이 없으면 None."""
    if Image is None:
        return None
    fp = find_korean_font()
    if not fp:
        return None
    f = fields or {}
    W, H = int(width or CG_W), int(height or CG_H)
    raw_size = _int_or(f.get("scSize"), 56) or 56
    size = max(24, raw_size)
    band_h = max(92, min(170, int(round(raw_size * 2.05))))
    y = H - band_h
    try:
        img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        dr = ImageDraw.Draw(img)
        bg = _rgb(f.get("scBg") or "#0a1a33", (10, 26, 51))
        accent = _rgb(f.get("scAccent") or "#0b4ea2", (11, 78, 162))
        color = _rgb(f.get("scColor") or "#ffffff", (255, 255, 255))
        dr.rectangle([0, y, W, H], fill=bg + (255,))
        dr.rectangle([0, y, W, y + 4], fill=(255, 255, 255, 46))
        dr.rectangle([0, y + band_h - 4, W, y + band_h], fill=(0, 0, 0, 64))
        label = str(f.get("scLabel") or "").strip() or "뉴스"
        label_fs = max(10, int(round(band_h * 0.46)))
        label_font = ImageFont.truetype(fp, label_fs)
        try:
            lb = dr.textbbox((0, 0), label, font=label_font)
            lab_w = max(170, (lb[2] - lb[0]) + 84)
        except Exception:
            lab_w = max(170, len(label) * label_fs + 84)
        dr.rectangle([0, y, lab_w, y + band_h], fill=accent + (255,))
        dr.rectangle([lab_w - 4, y, lab_w, y + band_h], fill=(255, 255, 255, 56))
        try:
            lb = dr.textbbox((0, 0), label, font=label_font)
            lw, lh = lb[2] - lb[0], lb[3] - lb[1]
            dr.text(((lab_w - lw) / 2 - lb[0], y + (band_h - lh) / 2 - lb[1]), label, font=label_font,
                    fill=(255, 255, 255, 255))
        except Exception:
            pass
        if phase != "lead":
            text = str(f.get("ovTickerText") or "")
            if text:
                text_font = ImageFont.truetype(fp, size)
                try:
                    tb = dr.textbbox((0, 0), text, font=text_font)
                    tw = max(1, tb[2] - tb[0])
                except Exception:
                    tw = max(1, len(text) * size)
                area_w = W - lab_w
                span = max(1.0, area_w + tw + 200.0)
                off = float(offset or 0.0) % span
                direction = str(f.get("scDir") or "left")
                tx = (lab_w - tw + off) if direction == "right" else (W - off)
                layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
                ld = ImageDraw.Draw(layer)
                ty = y + band_h / 2.0
                try:
                    ld.text((tx, ty), text, font=text_font, fill=color + (255,), anchor="lm")
                except Exception:
                    ld.text((tx, ty - size / 2), text, font=text_font, fill=color + (255,))
                # 라벨 영역 밖(W-lab_w .. W)만 보이게 잘라 붙인다
                crop = layer.crop((int(lab_w), int(y), int(W), int(y + band_h)))
                img.paste(crop, (int(lab_w), int(y)), crop)
        return img.tobytes()
    except Exception:
        return None


class CgEngine:
    """송출 상태의 진실의 원천 + 백그라운드 타임라인 스레드."""

    def __init__(self, cg_output=None, logo_output=None, tick_interval=0.1,
                 takeover_after_ms=TAKEOVER_AFTER_MS, clock=None,
                 scroll_renderer=render_scroll_ticker_frame, width=None, height=None):
        self.cg_output = cg_output
        self.logo_output = logo_output
        # 해상도 가변 경계: 기본은 기존 CG_W×CG_H(1920×1080), 서버가 CG_W/CG_H 를 넘겨준다.
        # 4K UHD 전환 시 이 두 값(서버 상수/파라미터)만 바꾸면 된다.
        self.width = int(width or CG_W)
        self.height = int(height or CG_H)
        self.tick_interval = max(0.02, float(tick_interval))
        self.takeover_after_ms = int(takeover_after_ms)
        self._clock = clock or now_ms
        self._scroll_renderer = scroll_renderer
        self._lock = threading.RLock()
        self._stop_evt = threading.Event()
        self._thread = None
        self._ticks = 0
        self._server_frames = 0
        self._frame_stale_cg = False
        self._frame_stale_logo = False
        self._last_server_scroll_scene = None
        self.reset()

    # ---------- 상태 초기화 ----------
    @staticmethod
    def _blank_cg():
        return {
            "running": False,
            "pgm_scene_id": None,
            "pgm_scene": None,
            "pgm_index": -1,
            "preview_id": None,
            "scenes": [],
            "fade_ms": 0,
            "taken_at": 0,
            "auto_take": {"sec": 0, "last_take_at": 0},
            "scroll": {"scene_id": None, "phase": "idle", "started_at": 0, "ended_at": 0,
                       "repeats": 2, "span": 0, "speed_px": 0},
            "clock_offset_ms": 0,
            "updated_at": 0,
        }

    @staticmethod
    def _blank_logo():
        return {
            "on_air": False,
            "running": False,
            "force_air": False,
            "output_state": "off",
            "master": True,
            "overlap": False,
            "overlap_cleared": False,
            "pgm_id": None,
            "selected_id": None,
            "items": [],
            "playlist": {"playing": False, "idx": -1, "cur_id": None, "started_at": 0,
                         "last_tick_at": 0, "loop": False, "mode": "all", "section_ids": None,
                         "manual": False},
            "edit_mode": False,
            "edit_target": "logo",
            "crossfade_sec": 0.45,
            "clock_on": False,
            "weather_on": False,
            "overlay": {"clockOffset": 0, "clockSource": ""},
            "updated_at": 0,
        }

    def reset(self):
        with self._lock:
            self._cg = self._blank_cg()
            self._logo = self._blank_logo()
            self._cg_rev = 0
            self._logo_rev = 0
            self._seq = 0
            self._events = []
            self._client_seen = 0
            self._client_id = ""
            self._session = False
            # v1.8.3: 클라이언트 sync 스냅샷 순번 — 뒤바뀌어 도착한 낡은 스냅샷을 무시하는 기준
            self._client_sync_seq = 0
            self._ticks = 0
            self._server_frames = 0
            self._frame_stale_cg = False
            self._frame_stale_logo = False
            self._last_server_scroll_scene = None
            self._server_clock_sec = None
            self._cg_frame_source = "none"
            # v1.8.0: clock_sync — 서버 시계 기준 오프셋/동기화 시각(다음 초 정각 00ms 정렬 계산용)
            self._clock_sync = {"offset_ms": 0, "synced_at": 0, "source": ""}

    # ---------- 스레드 ----------
    def start(self):
        with self._lock:
            if self._thread and self._thread.is_alive():
                return self._thread
            self._stop_evt.clear()
            t = threading.Thread(target=self._run, name="cg-engine", daemon=True)
            self._thread = t
        t.start()
        return t

    def stop(self, timeout=2.0):
        self._stop_evt.set()
        t = self._thread
        if t and t.is_alive() and t is not threading.current_thread():
            t.join(timeout=timeout)
        with self._lock:
            if self._thread is t and (not t or not t.is_alive()):
                self._thread = None
        return not (t and t.is_alive())

    def is_alive(self):
        t = self._thread
        return bool(t and t.is_alive())

    def _run(self):
        while not self._stop_evt.wait(self.tick_interval):
            try:
                self.tick()
            except Exception:
                pass

    # ---------- 이벤트 ----------
    def _push_event(self, etype, **data):
        self._seq += 1
        ev = {"seq": self._seq, "type": etype, "at": self._clock()}
        ev.update(data)
        self._events.append(ev)
        if len(self._events) > MAX_EVENTS:
            self._events = self._events[-MAX_EVENTS:]
        return ev

    def events_since(self, since=0, kind=None):
        with self._lock:
            out = []
            for e in self._events:
                if e["seq"] > since:
                    if kind is None or e["type"].startswith(kind):
                        out.append(dict(e))
            return out

    # ---------- 클라이언트 동기화 ----------
    def touch(self, now=None):
        """브라우저가 살아 있다는 표시(폴링 GET 도 heartbeat)."""
        with self._lock:
            self._client_seen = self._clock() if now is None else int(now)

    def _apply_cg_sync(self, cg, now):
        cur = self._cg
        before = (cur["pgm_scene_id"], cur["scroll"]["scene_id"], cur["scroll"]["phase"],
                  cur["running"], cur["auto_take"]["sec"], cur["pgm_index"])
        cur["running"] = _bool(cg.get("running"))
        cur["pgm_scene_id"] = (str(cg.get("pgm_scene_id")) if cg.get("pgm_scene_id") else None)
        if cg.get("pgm_scene") is not None:
            cur["pgm_scene"] = _trim_scene(cg.get("pgm_scene"), full=True)
            cur["taken_at"] = _int_or(cg.get("taken_at"), cur.get("taken_at") or now)
        elif not cur["pgm_scene_id"]:
            cur["pgm_scene"] = None
        cur["pgm_index"] = _int_or(cg.get("pgm_index"), -1)
        cur["preview_id"] = (str(cg.get("preview_id")) if cg.get("preview_id") else None)
        if isinstance(cg.get("scenes"), list):
            cur["scenes"] = _trim_scenes(cg.get("scenes"))
        cur["fade_ms"] = int(_clamp(_int_or(cg.get("fade_ms"), 0), 0, 5000))
        auto = cg.get("auto_take") if isinstance(cg.get("auto_take"), dict) else {}
        cur["auto_take"] = {
            "sec": int(_clamp(_int_or(auto.get("sec"), 0), 0, 600)),
            "last_take_at": _int_or(auto.get("last_take_at"), cur["auto_take"].get("last_take_at", 0)),
        }
        sc = cg.get("scroll") if isinstance(cg.get("scroll"), dict) else {}
        prev_sc = cur["scroll"]
        nxt_sc = {
            "scene_id": (str(sc.get("scene_id")) if sc.get("scene_id") else None),
            "phase": str(sc.get("phase") or "idle"),
            "started_at": _int_or(sc.get("started_at"), 0),
            "ended_at": _int_or(sc.get("ended_at"), prev_sc.get("ended_at", 0) if prev_sc.get("scene_id") == sc.get("scene_id") else 0),
            "repeats": int(_clamp(_int_or(sc.get("repeats"), 2), 1, 5)),
            "span": float(sc.get("span") or 0),
            "speed_px": float(sc.get("speed_px") or 0),
        }
        if nxt_sc["phase"] not in ("idle", "lead", "playing", "out"):
            nxt_sc["phase"] = "idle"
        if nxt_sc["phase"] == "idle":
            nxt_sc["scene_id"] = None
        # 클라이언트가 보낸 span/speed 가 0 이면(예: 대기 중) 이전에 알고 있던 값을 유지
        if nxt_sc["scene_id"] and prev_sc.get("scene_id") == nxt_sc["scene_id"]:
            if nxt_sc["span"] <= 0:
                nxt_sc["span"] = prev_sc.get("span", 0) or 0
            if nxt_sc["speed_px"] <= 0:
                nxt_sc["speed_px"] = prev_sc.get("speed_px", 0) or 0
        cur["scroll"] = nxt_sc
        cur["clock_offset_ms"] = _int_or(cg.get("clock_offset_ms"), 0)
        cur["updated_at"] = now
        after = (cur["pgm_scene_id"], nxt_sc["scene_id"], nxt_sc["phase"], cur["running"],
                 cur["auto_take"]["sec"], cur["pgm_index"])
        if after != before:
            self._cg_rev += 1
            self._cg_frame_source = "client"
            self._frame_stale_cg = bool(cur["pgm_scene_id"]) and cur["pgm_scene"] is not None and \
                cur["pgm_scene"].get("type") != "scroll"
        if not cur["pgm_scene_id"]:
            self._frame_stale_cg = False

    def _apply_logo_sync(self, lg, now):
        cur = self._logo
        before = (cur["on_air"], cur["pgm_id"], cur["overlap"], cur["overlap_cleared"],
                  cur["clock_on"], cur["weather_on"], cur["playlist"]["playing"],
                  cur["playlist"]["cur_id"], cur["master"])
        cur["on_air"] = _bool(lg.get("on_air"))
        cur["running"] = _bool(lg.get("running"))
        cur["force_air"] = _bool(lg.get("force_air"))
        st = str(lg.get("output_state") or "off")
        cur["output_state"] = st if st in ("off", "decklink", "preview", "error") else "off"
        cur["master"] = _bool(lg.get("master", True))
        cur["overlap"] = _bool(lg.get("overlap"))
        cur["overlap_cleared"] = _bool(lg.get("overlap_cleared"))
        cur["pgm_id"] = (str(lg.get("pgm_id")) if lg.get("pgm_id") else None)
        cur["selected_id"] = (str(lg.get("selected_id")) if lg.get("selected_id") else None)
        if isinstance(lg.get("items"), list):
            items = []
            for it in lg.get("items")[:80]:
                if not isinstance(it, dict):
                    continue
                items.append({
                    "id": str(it.get("id") or ""),
                    "name": str(it.get("name") or ""),
                    "on": _bool(it.get("on")),
                    "duration": float(it.get("duration") or 0),
                    "kind": str(it.get("kind") or "image"),
                    "clock": _bool(it.get("clock")),
                    "live": _bool(it.get("live")),
                    "x": _int_or(it.get("x"), 0), "y": _int_or(it.get("y"), 0),
                    "w": _int_or(it.get("w"), 0), "h": _int_or(it.get("h"), 0),
                    "blank": _bool(it.get("blank")),
                })
            cur["items"] = items
        pl = lg.get("playlist") if isinstance(lg.get("playlist"), dict) else {}
        cur["playlist"] = {
            "playing": _bool(pl.get("playing")),
            "idx": _int_or(pl.get("idx"), -1),
            "cur_id": (str(pl.get("cur_id")) if pl.get("cur_id") else None),
            "started_at": _int_or(pl.get("started_at"), 0),
            "last_tick_at": _int_or(pl.get("last_tick_at"), 0),
            "loop": _bool(pl.get("loop")),
            "mode": str(pl.get("mode") or "all") if pl.get("mode") in ("all", "section") else "all",
            "section_ids": [str(x) for x in (pl.get("section_ids") or [])] if isinstance(pl.get("section_ids"), list) else None,
            "manual": _bool(pl.get("manual")),
        }
        cur["edit_mode"] = _bool(lg.get("edit_mode"))
        et = str(lg.get("edit_target") or "logo")
        cur["edit_target"] = et if et in ("logo", "clock", "weather") else "logo"
        cur["crossfade_sec"] = float(_clamp(lg.get("crossfade_sec", 0.45), 0, 3))
        cur["clock_on"] = _bool(lg.get("clock_on"))
        cur["weather_on"] = _bool(lg.get("weather_on"))
        ov = lg.get("overlay") if isinstance(lg.get("overlay"), dict) else {}
        overlay = {"clockOffset": _int_or(ov.get("clockOffset"), 0),
                   "clockSource": str(ov.get("clockSource") or "")}
        # v1.8.1: CasparCG 레이어 40(시계·날씨) — 브라우저가 그리는 위치·디자인·날씨 항목을 함께 보관
        for k in ("clockRect", "weatherRect"):
            r = ov.get(k)
            if isinstance(r, dict):
                overlay[k] = {"x": _int_or(r.get("x"), 0), "y": _int_or(r.get("y"), 0),
                              "w": _int_or(r.get("w"), 0), "h": _int_or(r.get("h"), 0)}
        for k in ("clockDesign", "weatherDesign"):
            d = ov.get(k)
            if isinstance(d, dict):
                overlay[k] = {str(kk)[:40]: (v if isinstance(v, (str, int, float, bool)) or v is None else str(v)[:200])
                              for kk, v in list(d.items())[:40]}
        for k in ("weatherMode", "weatherCity", "weatherCityName"):
            if k in ov:
                overlay[k] = str(ov.get(k) or "")[:40]
        if "weatherRotateSec" in ov:
            overlay["weatherRotateSec"] = int(_clamp(ov.get("weatherRotateSec"), 1, 60))
        wi = ov.get("weatherItems")
        if isinstance(wi, list):
            items_w = []
            for it in wi[:20]:
                if isinstance(it, (list, tuple)) and len(it) >= 4:
                    items_w.append([str(it[0])[:24], str(it[1])[:12], str(it[2])[:24], str(it[3])[:8]])
                elif isinstance(it, dict):
                    items_w.append([str(it.get("name") or "")[:24], str(it.get("tempText") or "--℃")[:12],
                                    str(it.get("label") or "")[:24], str(it.get("icon") or "--")[:8]])
            overlay["weatherItems"] = items_w
        cur["overlay"] = overlay
        cur["updated_at"] = now
        after = (cur["on_air"], cur["pgm_id"], cur["overlap"], cur["overlap_cleared"],
                 cur["clock_on"], cur["weather_on"], cur["playlist"]["playing"],
                 cur["playlist"]["cur_id"], cur["master"])
        if after != before:
            self._logo_rev += 1

    def sync(self, payload, now=None):
        """클라이언트가 보낸 상태 스냅샷을 반영한다. 페이로드가 없으면 하트비트만.

        v1.8.3: payload['seq'] 는 브라우저가 스냅샷을 '만든 순서'다. HTTP 요청은 여러 연결로
        나뉘어 도착 순서가 바뀔 수 있으므로, 이미 반영한 순번 이하의 스냅샷은 무시한다(비우기 직후
        뒤늦게 도착한 이전 자막 스냅샷이 방금 내린 레이어를 되살리는 경합을 막는다).
        순번이 없는 예전 형식(seq=0)은 그대로 반영한다.
        """
        now = self._clock() if now is None else int(now)
        stale = False
        with self._lock:
            payload = payload if isinstance(payload, dict) else {}
            self._client_seen = now
            self._session = True
            cid = payload.get("client_id")
            if isinstance(cid, str) and cid:
                cid = cid[:64]
                if cid != self._client_id:
                    # 새 화면(새로고침·다른 창)은 자기 순번을 1부터 새로 시작한다
                    self._client_id = cid
                    self._client_sync_seq = 0
            cseq = _int_or(payload.get("seq"), 0)
            stale = bool(cseq > 0 and cseq <= self._client_sync_seq)
            if not stale:
                if cseq > self._client_sync_seq:
                    self._client_sync_seq = cseq
                cg = payload.get("cg")
                if isinstance(cg, dict):
                    self._apply_cg_sync(cg, now)
                lg = payload.get("logo")
                if isinstance(lg, dict):
                    self._apply_logo_sync(lg, now)
            res = {"cg_rev": self._cg_rev, "logo_rev": self._logo_rev, "server_seq": self._seq,
                   "server_active": self._is_stale(now), "stale_ignored": stale}
        # v1.8.1: 상태가 바뀔 때만이 아니라 매 sync 뒤 출력 브리지(CasparCG)에 알린다(디바운스·차분은 브리지가 한다)
        if not stale:
            self._notify_output()
        return res

    # ---------- v1.8.1: CasparCG 실송출 브리지용 스냅샷 · 알림 ----------
    def set_output_notify(self, fn):
        """출력 브리지(예: CasparCG 어댑터)가 상태 변화를 즉시 받도록 콜백을 등록한다."""
        self._output_notify = fn if callable(fn) else None

    def _notify_output(self):
        fn = getattr(self, "_output_notify", None)
        if fn is None:
            return
        try:
            fn()
        except Exception:
            pass

    def output_snapshot(self, now=None):
        """v1.8.1: CasparCG 레이어(10 자막 · 20 스크롤 · 30 로고 · 40 시계/날씨)를 만들 최소 상태.

        cg_engine 이 들고 있는 진실(자막 PGM 장면·스크롤 시퀀스·로고 ON/OFF·시계/날씨 레이어·clock_sync)을
        복사본으로 돌려준다. 반환 뒤 클라이언트가 상태를 바꿔도 이 스냅샷은 변하지 않는다.
        """
        now = self._clock() if now is None else int(now)
        with self._lock:
            cg = self._cg
            lg = self._logo
            scroll = scroll_state_at(cg["scroll"], now)
            scroll_scene = None
            sid = cg["scroll"].get("scene_id")
            if sid:
                if cg.get("pgm_scene") and cg["pgm_scene"].get("id") == sid:
                    scroll_scene = cg["pgm_scene"]
                else:
                    for s in cg.get("scenes") or []:
                        if s.get("id") == sid:
                            scroll_scene = s
                            break
            try:
                pgm_copy = json.loads(json.dumps(cg.get("pgm_scene"), ensure_ascii=False))
            except Exception:
                pgm_copy = cg.get("pgm_scene")
            try:
                scroll_copy = json.loads(json.dumps(scroll_scene, ensure_ascii=False)) if scroll_scene else None
            except Exception:
                scroll_copy = scroll_scene
            return {
                "now": now,
                "cg": {
                    "running": bool(cg["running"]),
                    "pgm_scene_id": cg["pgm_scene_id"],
                    "pgm_scene": pgm_copy,
                    "fade_ms": int(cg.get("fade_ms") or 0),
                },
                "scroll": {
                    "scene_id": scroll.get("scene_id"),
                    "phase": scroll.get("phase"),
                    "started_at": scroll.get("started_at"),
                    "repeats": scroll.get("repeats"),
                    "span": scroll.get("span"),
                    "speed_px": scroll.get("speed_px"),
                    "scene": scroll_copy,
                },
                "logo": {
                    "on_air": bool(lg["on_air"]),
                    "running": bool(lg["running"]),
                    "force_air": bool(lg["force_air"]),
                    "master": bool(lg.get("master", True)),
                    "pgm_id": lg["pgm_id"],
                    "selected_id": lg["selected_id"],
                    "items": [dict(it) for it in (lg.get("items") or [])],
                    "clock_on": bool(lg["clock_on"]),
                    "weather_on": bool(lg["weather_on"]),
                    "crossfade_sec": float(lg["crossfade_sec"]) if isinstance(lg.get("crossfade_sec"), (int, float)) else 0.45,
                    "overlay": dict(lg.get("overlay") or {}),
                    "playlist": dict(lg.get("playlist") or {}),
                },
                "clock_sync": self.clock_sync_state(now),
            }

    # ---------- 파생 상태 ----------
    def _is_stale(self, now):
        return bool(self._session and self._client_seen and (now - self._client_seen) > self.takeover_after_ms)

    def _auto_take_info(self, now):
        cg = self._cg
        auto = cg["auto_take"]
        sec = int(auto.get("sec") or 0)
        last = int(auto.get("last_take_at") or 0)
        scroll_now = scroll_state_at(cg["scroll"], now)
        blocked = bool(cg["scroll"].get("scene_id") and cg["scroll"].get("scene_id") == cg["pgm_scene_id"]
                       and scroll_now["phase"] in ("lead", "playing"))
        info = {"sec": sec, "last_take_at": last, "enabled": sec > 0 and len(cg["scenes"]) >= 2 and cg["running"],
                "blocked_by_scroll": blocked, "due_in_ms": None, "due": False}
        if info["enabled"] and last > 0:
            due_at = last + sec * 1000
            info["due_in_ms"] = due_at - now
            info["due"] = (now >= due_at) and not blocked
        return info

    def _clock_dict(self, now):
        off = int(self._cg.get("clock_offset_ms") or 0)
        epoch = now + off
        return {"now_ms": now, "epoch_ms": epoch, "sec": epoch // 1000, "offset_ms": off}

    # ---------- clock_sync (v1.8.0 · 정각 00ms 정렬) ----------
    def sync_clock(self, reference_epoch_ms=None, now_ms=None, source="server"):
        """기준 시각(서버·네이버 시계 등)과 서버 로컬 시계의 오프셋을 기록한다.

        offset_ms = 기준 시각 − 서버 로컬 시각. 이후 clock_sync_state() 가 이 오프셋을 반영해
        다음 초 정각(00ms)까지 남은 시간을 돌려준다.
        """
        now = self._clock() if now_ms is None else int(now_ms)
        with self._lock:
            try:
                ref = int(reference_epoch_ms)
            except (TypeError, ValueError):
                ref = now
            self._clock_sync = {"offset_ms": ref - now, "synced_at": now,
                                "source": str(source or "")[:32]}
            return self.clock_sync_state(now=now)

    # ---------- v1.8.1: 서버가 받은 비우기(CLEAR / LOGO OFF)를 엔진 상태에 즉시 반영 ----------
    def request_clear(self, scope="cg", now=None, sync_seq=0, client=None):
        """v1.8.1: /api/cg/clear · /api/logo-out/clear 를 받은 서버가 엔진 상태도 바로 비운다.

        브라우저 sync(120ms 디바운스)를 기다리는 사이 출력 브리지가 이전 상태를 다시 송출하지 않게,
        그리고 CasparCG 모드에서 엔진의 진실이 실제 비우기와 바로 맞게 한다.
        v1.8.3: 비우기 요청의 sync_seq(비우기 직전에 만든 마지막 sync 순번)로 기준선을 올려,
        비우기 전에 만들어져 뒤늦게 도착한 스냅샷은 무시한다(새 TAKE 는 더 큰 순번이라 정상 반영).
        """
        now = self._clock() if now is None else int(now)
        with self._lock:
            try:
                floor = int(sync_seq or 0)
            except (TypeError, ValueError):
                floor = 0
            if floor > 0 and (not client or str(client)[:64] == self._client_id):
                if floor > self._client_sync_seq:
                    self._client_sync_seq = floor
            if scope in ("cg", "all"):
                cg = self._cg
                cg["pgm_scene_id"] = None
                cg["pgm_scene"] = None
                cg["pgm_index"] = -1
                sc = cg.get("scroll") or {}
                cg["scroll"] = {"scene_id": None, "phase": "idle", "started_at": 0, "ended_at": now,
                                "repeats": sc.get("repeats", 2), "span": 0, "speed_px": 0}
                self._frame_stale_cg = False
                cg["updated_at"] = now
                self._cg_rev += 1
                self._push_event("cg_clear", at=now)
            if scope in ("logo", "all"):
                lg = self._logo
                lg["on_air"] = False
                lg["pgm_id"] = None
                pl = dict(lg.get("playlist") or {})
                pl.update({"playing": False, "idx": -1, "cur_id": None, "started_at": 0, "last_tick_at": 0})
                lg["playlist"] = pl
                lg["updated_at"] = now
                self._logo_rev += 1
                self._push_event("logo_clear", at=now)
        self._notify_output()
        return {"ok": True, "scope": scope, "at": now}

    def clock_sync_state(self, now=None):
        """clock_sync 상태: 오프셋·동기화 시각·다음 초 정각(00ms)까지 남은 ms."""
        now = self._clock() if now is None else int(now)
        with self._lock:
            cs = self._clock_sync
            offset = int(cs.get("offset_ms") or 0)
            aligned_now = now + offset
            delay = next_second_delay_ms(aligned_now)
            return {
                "synced": bool(cs.get("synced_at")),
                "offset_ms": offset,
                "synced_at": int(cs.get("synced_at") or 0),
                "source": cs.get("source") or "",
                "server_now_ms": now,
                "clock_now_ms": aligned_now,
                "next_second_in_ms": delay,
                "next_second_epoch_ms": aligned_now + delay,
            }

    def cg_state(self, now=None):
        now = self._clock() if now is None else int(now)
        with self._lock:
            cg = self._cg
            scroll = scroll_state_at(cg["scroll"], now)
            scroll["scene"] = None
            if scroll.get("scene_id"):
                sid = scroll["scene_id"]
                if cg.get("pgm_scene") and cg["pgm_scene"].get("id") == sid:
                    scroll["scene"] = cg["pgm_scene"]
                else:
                    for s in cg.get("scenes") or []:
                        if s.get("id") == sid:
                            scroll["scene"] = s
                            break
            out = {
                "ok": True,
                "rev": self._cg_rev,
                "server_seq": self._seq,
                "server_active": self._is_stale(now),
                "client_seen_at": self._client_seen,
                "updated_at": cg["updated_at"],
                "frame_width": self.width,
                "frame_height": self.height,
                "cg": {
                    "running": cg["running"],
                    "pgm_scene_id": cg["pgm_scene_id"],
                    "pgm_scene": cg["pgm_scene"],
                    "pgm_index": cg["pgm_index"],
                    "preview_id": cg["preview_id"],
                    "scenes_count": len(cg["scenes"]),
                    "taken_at": cg["taken_at"],
                    "fade_ms": cg["fade_ms"],
                    "frame_stale": self._frame_stale_cg,
                },
                "scroll": scroll,
                "auto_take": self._auto_take_info(now),
                "clock": self._clock_dict(now),
                "clock_sync": self.clock_sync_state(now),
                "frame_source": self._cg_frame_source,
                "server_frames": self._server_frames,
                "events": [dict(e) for e in self._events if e["type"].startswith(("scroll", "auto", "cg"))],
            }
            if self.cg_output is not None:
                try:
                    out["output"] = self.cg_output.status()
                except Exception:
                    pass
            return out

    def logo_state(self, now=None):
        now = self._clock() if now is None else int(now)
        with self._lock:
            lg = self._logo
            pl_state = logo_playlist_state(lg["items"], lg["playlist"], now)
            clock = self._clock_dict(now)
            out = {
                "ok": True,
                "rev": self._logo_rev,
                "server_seq": self._seq,
                "server_active": self._is_stale(now),
                "client_seen_at": self._client_seen,
                "updated_at": lg["updated_at"],
                "logo": {
                    "on_air": lg["on_air"],
                    "running": lg["running"],
                    "force_air": lg["force_air"],
                    "output_state": lg["output_state"],
                    "master": lg["master"],
                    "overlap": lg["overlap"],
                    "overlap_cleared": lg["overlap_cleared"],
                    "pgm_id": lg["pgm_id"],
                    "selected_id": lg["selected_id"],
                    "items": lg["items"],
                    "playlist": dict(lg["playlist"]),
                    "edit_mode": lg["edit_mode"],
                    "edit_target": lg["edit_target"],
                    "crossfade_sec": lg["crossfade_sec"],
                    "clock_on": lg["clock_on"],
                    "weather_on": lg["weather_on"],
                    "overlay": dict(lg["overlay"]),
                    "frame_stale": self._frame_stale_logo,
                },
                "playlist_state": pl_state,
                "clock": clock,
                "clock_sec": clock["sec"],
                "server_frames": self._server_frames,
                "events": [dict(e) for e in self._events if e["type"].startswith(("logo", "playlist"))],
            }
            if self.logo_output is not None:
                try:
                    st = self.logo_output.status()
                    st["logo_fill_device"] = st.get("fill", "")
                    st["logo_key_device"] = st.get("key", "")
                    out["output"] = st
                except Exception:
                    pass
            return out

    def lite_state(self, since=0, now=None):
        now = self._clock() if now is None else int(now)
        with self._lock:
            # 폴링 GET 도 클라이언트 생존 신호
            if self._session:
                self._client_seen = now
            cg = self._cg
            lg = self._logo
            scroll = scroll_state_at(cg["scroll"], now)
            pl_state = logo_playlist_state(lg["items"], lg["playlist"], now)
            clock = self._clock_dict(now)
            return {
                "ok": True,
                "cg_rev": self._cg_rev,
                "logo_rev": self._logo_rev,
                "server_seq": self._seq,
                "server_active": self._is_stale(now),
                "ticks": self._ticks,
                "clock": clock,
                "clock_sync": self.clock_sync_state(now),
                "cg": {"running": cg["running"], "pgm_scene_id": cg["pgm_scene_id"],
                       "pgm_index": cg["pgm_index"], "scroll_phase": scroll["phase"],
                       "scroll_offset": scroll["offset"], "scroll_pass": scroll["pass"],
                       "frame_stale": self._frame_stale_cg},
                "logo": {"on_air": lg["on_air"], "running": lg["running"], "pgm_id": lg["pgm_id"],
                         "cur_id": lg["playlist"]["cur_id"], "playing": lg["playlist"]["playing"],
                         "clock_on": lg["clock_on"], "weather_on": lg["weather_on"],
                         "overlap": lg["overlap"], "overlap_cleared": lg["overlap_cleared"]},
                "playlist_state": pl_state,
                "events": [dict(e) for e in self._events if e["seq"] > (since or 0)],
            }

    # ---------- 서버 타임라인 진행(tick) ----------
    def _server_frame_scroll(self, now, scroll_derived):
        cg = self._cg
        if not self._scroll_renderer or not cg["scroll"].get("scene_id"):
            return None
        frame_scene = None
        if cg.get("pgm_scene") and cg["pgm_scene"].get("id") == cg["scroll"]["scene_id"]:
            frame_scene = cg["pgm_scene"]
        else:
            for s in cg.get("scenes") or []:
                if s.get("id") == cg["scroll"]["scene_id"]:
                    frame_scene = s
                    break
        if not frame_scene or frame_scene.get("type") != "scroll":
            return None
        fields = frame_scene.get("fields") or {}
        phase = scroll_derived.get("phase") or "lead"
        try:
            data = self._scroll_renderer(fields, phase, scroll_derived.get("offset") or 0.0,
                                         width=self.width, height=self.height)
        except TypeError:
            data = self._scroll_renderer(fields, phase, scroll_derived.get("offset") or 0.0)
        if data is None or len(data) != self.width * self.height * 4:
            return None
        return data

    def _write_cg_frame(self, data, fade_ms=0):
        out = self.cg_output
        if out is None or data is None:
            return False
        try:
            ok, _msg = out.set_frame(data, fade_ms, "cg-engine", self._server_frames + 1)
            if ok:
                self._server_frames += 1
                self._cg_frame_source = "server"
                return True
        except Exception:
            pass
        return False

    def _clear_cg_output(self, fade_ms=0):
        out = self.cg_output
        if out is None:
            return False
        try:
            ok, _msg = out.clear(fade_ms, "cg-engine", self._server_frames + 1)
            if ok:
                self._server_frames += 1
                self._cg_frame_source = "server"
            return ok
        except Exception:
            return False

    def tick(self, now=None):
        """타임라인 한 걸음. 브라우저가 살아 있으면 파생 상태만 갱신하고,
        2.5초 넘게 무응답이면(서버 모드) 스크롤 아웃·자동 넘김·로고 플레이리스트를 서버가 진행한다."""
        now = self._clock() if now is None else int(now)
        with self._lock:
            self._ticks += 1
            changed = False
            clock = self._clock_dict(now)
            if clock["sec"] != self._server_clock_sec:
                self._server_clock_sec = clock["sec"]
                changed = True
            if not self._is_stale(now):
                return {"server_active": False, "changed": changed, "events": []}
            emitted = []
            cg = self._cg
            lg = self._logo

            # 1) 스크롤 타임라인 진행
            sc = cg["scroll"]
            if sc.get("scene_id") and sc.get("phase") in ("playing", "lead"):
                st = scroll_state_at(sc, now)
                if st["computable"] and st["phase"] == "out" and sc.get("phase") == "playing":
                    sc["phase"] = "out"
                    sc["ended_at"] = now
                    is_pgm = (cg.get("pgm_scene_id") == sc["scene_id"])
                    if is_pgm:
                        cg["pgm_scene_id"] = None
                        cg["pgm_scene"] = None
                        cg["pgm_index"] = -1
                        self._frame_stale_cg = False
                        self._clear_cg_output(cg.get("fade_ms") or 0)
                    emitted.append(self._push_event("scroll_out", scene_id=sc["scene_id"],
                                                    pgm=bool(is_pgm), at=now))
                    self._cg_rev += 1
                    changed = True

            # 2) 자동 넘김
            auto = self._auto_take_info(now)
            if auto["due"] and cg["scenes"]:
                n = len(cg["scenes"])
                target_idx = -1
                if cg.get("preview_id"):
                    for i, s in enumerate(cg["scenes"]):
                        if s.get("id") == cg["preview_id"]:
                            target_idx = i
                            break
                if target_idx < 0 or cg["scenes"][target_idx].get("id") == cg.get("pgm_scene_id"):
                    target_idx = 0 if cg["pgm_index"] < 0 else (cg["pgm_index"] + 1) % n
                target = dict(cg["scenes"][target_idx])
                # 메타(scenes)에는 full scene 이 없으므로 pgm_scene 에는 최소 정보만 넣는다
                target.setdefault("fields", {})
                target.setdefault("tpl", "")
                cg["pgm_scene"] = _trim_scene(target, full=True)
                cg["pgm_scene_id"] = target.get("id")
                cg["pgm_index"] = target_idx
                cg["taken_at"] = now
                cg["auto_take"]["last_take_at"] = now
                nxt_preview = cg["scenes"][(target_idx + 1) % n].get("id")
                cg["preview_id"] = nxt_preview
                # 스크롤 장면이면 대기(lead)부터
                if target.get("type") == "scroll":
                    reps = int(_clamp(_int_or((target.get("fields") or {}).get("scRepeat"), 2), 1, 5))
                    cg["scroll"] = {"scene_id": target.get("id"), "phase": "lead", "started_at": now,
                                    "ended_at": 0, "repeats": reps,
                                    "span": float(sc.get("span") or 0), "speed_px": float(sc.get("speed_px") or 0)}
                else:
                    if sc.get("scene_id") and sc.get("scene_id") != target.get("id"):
                        cg["scroll"] = {"scene_id": None, "phase": "idle", "started_at": 0, "ended_at": 0,
                                        "repeats": 2, "span": 0, "speed_px": 0}
                self._frame_stale_cg = (target.get("type") != "scroll")
                # 스크롤이면 다음 tick 에서 서버 프레임 합성
                emitted.append(self._push_event("auto_take", scene_id=target.get("id"),
                                                scene_type=target.get("type"), at=now,
                                                needs_render=True))
                self._cg_rev += 1
                changed = True

            # 3) 서버 스크롤 프레임 합성(가능할 때만) — 자동 아웃으로 PGM 이 비워졌으면 하지 않는다
            if cg.get("pgm_scene_id") and cg["scroll"].get("scene_id") == cg["pgm_scene_id"]:
                st = scroll_state_at(cg["scroll"], now)
                if st["phase"] in ("lead", "playing"):
                    key = (cg["scroll"]["scene_id"], int(st["offset"]) if st["phase"] == "playing" else -1, st["phase"])
                    if key != self._last_server_scroll_scene:
                        data = self._server_frame_scroll(now, st)
                        if data is not None:
                            if self._write_cg_frame(data, 0):
                                self._last_server_scroll_scene = key
                                self._frame_stale_cg = False

            # 4) 로고 플레이리스트 진행
            pl = lg["playlist"]
            if pl.get("playing") and lg["items"]:
                st = logo_playlist_state(lg["items"], pl, now)
                if st is None:
                    pl["playing"] = False
                    self._logo_rev += 1
                    changed = True
                elif st.get("ended"):
                    pl["playing"] = False
                    pl["started_at"] = 0
                    pl["last_tick_at"] = 0
                    if st.get("id"):
                        lg["pgm_id"] = st.get("id")
                        pl["cur_id"] = st.get("id")
                        pl["idx"] = st.get("idx")
                    emitted.append(self._push_event("logo_advance", cur_id=st.get("id"), ended=True, at=now))
                    self._logo_rev += 1
                    changed = True
                elif st.get("id") and st.get("id") != (pl.get("cur_id") or lg.get("pgm_id")):
                    pl["cur_id"] = st.get("id")
                    pl["idx"] = st.get("idx")
                    pl["started_at"] = int(now - max(0.0, st.get("elapsed") or 0))
                    pl["last_tick_at"] = now
                    lg["pgm_id"] = st.get("id")
                    emitted.append(self._push_event("logo_advance", cur_id=st.get("id"),
                                                    idx=st.get("idx"), at=now, ended=False))
                    self._logo_rev += 1
                    changed = True
            result = {"server_active": True, "changed": changed, "events": emitted}
        if emitted or changed:
            self._notify_output()
        return result
