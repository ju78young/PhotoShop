"""pytest 공용 설정 — v1.8.6 감사 P3-9.

* 외부 인터넷(api.open-meteo.com · www.naver.com) 접속을 모의 HTTP 응답으로 바꿔
  오프라인에서도 결정적으로·빠르게 테스트가 돌게 한다.
  (127.0.0.1 등 로컬 요청은 실제 urlopen 그대로 통과시킨다.)
* `LIVECG_SKIP_BROWSER=1` 이면 Chromium(Playwright)을 띄우는 느린 테스트를 건너뛴다.
  예) LIVECG_SKIP_BROWSER=1 python3 -m pytest tests/ -q
"""
import email.utils
import json
import math
import os
import sys
import time
import unittest
import urllib.parse
import urllib.request
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import server  # noqa: E402

_REAL_URLOPEN = urllib.request.urlopen
_MOCK_HOSTS = {"api.open-meteo.com", "www.naver.com", "naver.com"}


class _FakeHTTPResponse:
    """urlopen 응답 흉내 — read/headers/status/컨텍스트 매니저만 제공한다."""

    def __init__(self, body=b"", headers=None, status=200):
        self._body = body if isinstance(body, bytes) else str(body).encode("utf-8")
        self.headers = headers or {}
        self.status = status

    def read(self, amt=None):
        if amt is None or amt < 0:
            return self._body
        return self._body[:amt]

    def getcode(self):
        return self.status

    def getheader(self, name, default=None):
        for k, v in self.headers.items():
            if k.lower() == str(name).lower():
                return v
        return default

    def info(self):
        return self.headers

    def close(self):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def _fake_weather_payload(url):
    """Open-Meteo 현재 날씨 응답 모의 — 요청한 위도 개수만큼 도시 응답을 돌려준다."""
    qs = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    lats = (qs.get("latitude") or [""])[0]
    n = len([x for x in lats.split(",") if x.strip()])
    if n <= 0:
        n = len(server.WEATHER_CITIES)
    items = [{"current": {"temperature_2m": 7.5, "weather_code": 1}} for _ in range(n)]
    return _FakeHTTPResponse(json.dumps(items).encode("utf-8"), {"Content-Type": "application/json"})


def _fake_urlopen(req, *args, **kwargs):
    url = req.full_url if hasattr(req, "full_url") else str(req)
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    if host in _MOCK_HOSTS:
        if host == "api.open-meteo.com":
            return _fake_weather_payload(url)
        # www.naver.com 시계: HEAD 응답의 Date 헤더만 있으면 된다(GMT, 초 단위).
        # HTTP Date 는 초 미만을 버리므로 ceil 로 맞춰 서버 시계 오프셋이 음수가 되지 않게 한다
        # (음수 오프셋이면 '19:05' 같은 분 경계 시각이 19:04 로 밀려 시간에 민감한 테스트가 흔들린다).
        return _FakeHTTPResponse(b"", {"Date": email.utils.formatdate(math.ceil(time.time()), usegmt=True)})
    return _REAL_URLOPEN(req, *args, **kwargs)


@pytest.fixture(autouse=True)
def _mock_external_network():
    """모든 테스트에서 Open-Meteo·naver 실접속을 모의 응답으로 바꾼다."""
    urllib.request.urlopen = _fake_urlopen
    try:
        yield
    finally:
        urllib.request.urlopen = _REAL_URLOPEN


@pytest.fixture(autouse=True, scope="session")
def _optional_skip_browser():
    """LIVECG_SKIP_BROWSER=1 이면 Chromium(Playwright) 테스트를 건너뛴다(빠른 회귀용)."""
    flag = str(os.environ.get("LIVECG_SKIP_BROWSER", "")).strip().lower()
    if flag not in ("1", "true", "yes", "on"):
        yield
        return
    try:
        import playwright.sync_api as pw_mod
    except Exception:
        yield
        return
    orig = pw_mod.sync_playwright

    def _skip(*args, **kwargs):
        raise unittest.SkipTest("LIVECG_SKIP_BROWSER=1 — 브라우저(Chromium) 테스트 건너뜀")

    pw_mod.sync_playwright = _skip
    try:
        yield
    finally:
        pw_mod.sync_playwright = orig
