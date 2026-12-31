"""LiveCG Studio v1.8.6 버그수정서(감사) 재현·회귀 테스트.

P0 — 방송 사고
  1. 대화상자(#appModal · #cutLibraryModal · #logoScrollPicker · 목록 확인창 등)가 열려 있으면
     방송송출·로고송출 keydown(방향키 · Space · Enter 포함)이 송출을 조작하지 않는다.
     긴급 비우기(Alt+Esc · Ctrl+Shift+X)는 그대로 동작한다.
  2. 조합키(Ctrl/Alt/Meta)와 함께 누른 키는 송출·시계·날씨·사용자 지정 단축키로 동작하지 않는다.
"""
import contextlib
import os
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import time
import unittest
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import server  # noqa: E402


def _pw_libdirs():
    for libdir in ("/workspace/.libs/usr/lib/x86_64-linux-gnu",
                   "/workspace/.pwlibs/root/usr/lib/x86_64-linux-gnu"):
        if os.path.isdir(libdir):
            cur = os.environ.get("LD_LIBRARY_PATH", "")
            if libdir not in cur:
                os.environ["LD_LIBRARY_PATH"] = libdir + (":" + cur if cur else "")


@contextlib.contextmanager
def _pw_page(viewport=(1920, 1080), dpr=1.0, wait=900):
    try:
        _pw_libdirs()
        from playwright.sync_api import sync_playwright
    except Exception:
        raise unittest.SkipTest("playwright 없음")
    old_data, old_port = os.environ.get("PHOTOSHOP_DATA"), server.PORT
    td = tempfile.mkdtemp(prefix="ps186_")
    os.environ["PHOTOSHOP_DATA"] = td
    try:
        server.CG.stop()
        server.LOGO_OUT.stop()
    except Exception:
        pass
    srv = server.make_server(0)
    port = srv.server_address[1]
    server.PORT = port
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    pw = browser = None
    try:
        for _ in range(60):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1)
                break
            except Exception:
                time.sleep(0.2)
        try:
            pw = sync_playwright().start()
            browser = pw.chromium.launch(headless=True)
        except Exception as exc:
            try:
                if pw:
                    pw.stop()
            except Exception:
                pass
            pw = browser = None
            raise unittest.SkipTest("chromium 실행 불가: %s" % exc)
        ctx = browser.new_context(viewport={"width": viewport[0], "height": viewport[1]},
                                  device_scale_factor=dpr)
        page = ctx.new_page()
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        page.goto(f"http://127.0.0.1:{port}/", wait_until="load")
        page.wait_for_timeout(wait)
        yield page, errs
    finally:
        try:
            if browser:
                browser.close()
        except Exception:
            pass
        try:
            if pw:
                pw.stop()
        except Exception:
            pass
        try:
            server.CG.stop()
            server.LOGO_OUT.stop()
        except Exception:
            pass
        srv.shutdown()
        if old_data is None:
            os.environ.pop("PHOTOSHOP_DATA", None)
        else:
            os.environ["PHOTOSHOP_DATA"] = old_data
        server.PORT = old_port
        shutil.rmtree(td, ignore_errors=True)


class TestP0ModalBlocksBroadcastKeys(unittest.TestCase):
    """항목 1 — 대화상자가 열려 있으면 송출 단축키 무시."""

    def test_app_modal_confirm_button_receives_space_and_enter(self):
        with _pw_page() as (page, errs):
            page.evaluate("""
              openPage('broadcast'); state.cgRunning=false;
              setCgCursor(0); setCgPreview(1); renderScenes(); drawCgPvw();
              window.__modalRes = null; window.__modalOpen = {};
            """)
            ids = page.evaluate("({id0: state.scenes[0].id, id1: state.scenes[1].id})")
            # 확인창을 띄우고 [확인] 버튼에 포커스를 둔 뒤 Space → 버튼이 눌려 확인(true), TAKE 없음
            page.evaluate("""() => {
              window.__modalP = appModalConfirm({title:'확인', message:'테스트'}).then(v=>{window.__modalRes=v;});
              document.getElementById('appModalOk').focus();
            }""")
            page.wait_for_timeout(80)
            self.assertFalse(page.evaluate("document.getElementById('appModal').hidden"))
            page.keyboard.press("Space")
            page.wait_for_timeout(200)
            r = page.evaluate("({hidden: document.getElementById('appModal').hidden, res: window.__modalRes, pgmId: state.cgPgmId, previewId: state.cgPreviewId})")
            self.assertTrue(r["hidden"], "Space 가 [확인] 버튼을 누르지 못하고 송출 단축키로 먹혔다")
            self.assertIs(r["res"], True)
            self.assertIsNone(r["pgmId"])
            self.assertEqual(r["previewId"], ids["id1"])

            # 확인창 + Enter(키보드) → 대화상자가 키를 처리(확인), 스탠바이 없음
            page.evaluate("""() => {
              window.__modalRes = null;
              window.__modalP = appModalConfirm({title:'확인', message:'테스트2'}).then(v=>{window.__modalRes=v;});
              document.getElementById('appModalOk').focus();
            }""")
            page.wait_for_timeout(80)
            page.keyboard.press("Enter")
            page.wait_for_timeout(200)
            r = page.evaluate("({hidden: document.getElementById('appModal').hidden, res: window.__modalRes, pgmId: state.cgPgmId, previewId: state.cgPreviewId, cursor: state.cgCursor})")
            self.assertTrue(r["hidden"])
            self.assertIs(r["res"], True)
            self.assertIsNone(r["pgmId"])
            self.assertEqual(r["previewId"], ids["id1"])

            # 확인창 + 방향키 → 장면 선택 이동 없음
            page.evaluate("""() => {
              window.__modalRes = null;
              window.__modalP = appModalConfirm({title:'확인', message:'테스트3'}).then(v=>{window.__modalRes=v;});
              document.getElementById('appModalOk').focus();
            }""")
            page.wait_for_timeout(80)
            page.keyboard.press("ArrowDown")
            page.wait_for_timeout(120)
            r = page.evaluate("({cursor: state.cgCursor, hidden: document.getElementById('appModal').hidden})")
            self.assertEqual(r["cursor"], 0)
            self.assertFalse(r["hidden"])
            page.keyboard.press("Escape")
            page.wait_for_timeout(120)
            self.assertTrue(page.evaluate("document.getElementById('appModal').hidden"))
            self.assertEqual(errs, [])

    def test_logo_scroll_picker_and_cut_library_modal_block_broadcast_keys(self):
        with _pw_page() as (page, errs):
            # 1) 로고송출 탭 + 📜 스크롤 목록 대화상자
            page.evaluate("""() => {
              openPage('logo'); state.logoPgmId=null; state.logoRunning=false;
              document.getElementById('btnLogoScrollPick').click();
            }""")
            page.wait_for_timeout(150)
            self.assertFalse(page.evaluate("document.getElementById('logoScrollPicker').hidden"))
            sel_before = page.evaluate("state.logoSelected")
            # 대화상자 안의 버튼(닫기)에 포커스를 두고 방향키·Enter·Space
            page.evaluate("document.getElementById('lspClose').focus()")
            page.keyboard.press("ArrowDown")
            page.wait_for_timeout(120)
            self.assertEqual(page.evaluate("state.logoSelected"), sel_before)
            self.assertFalse(page.evaluate("document.getElementById('logoScrollPicker').hidden"))
            page.keyboard.press("Enter")
            page.wait_for_timeout(150)
            r = page.evaluate("({pgmId: state.logoPgmId, hidden: document.getElementById('logoScrollPicker').hidden})")
            self.assertIsNone(r["pgmId"])
            self.assertTrue(r["hidden"], "Enter 가 [닫기] 버튼을 누르지 못했다")

            # 다시 열어 Space(TAKE 금지) → 포커스된 [닫기] 버튼이 눌린다
            page.evaluate("document.getElementById('btnLogoScrollPick').click(); document.getElementById('lspClose').focus();")
            page.wait_for_timeout(120)
            page.keyboard.press("Space")
            page.wait_for_timeout(150)
            r = page.evaluate("({pgmId: state.logoPgmId, hidden: document.getElementById('logoScrollPicker').hidden})")
            self.assertIsNone(r["pgmId"])
            self.assertTrue(r["hidden"])

            # 2) 방송송출 탭 + 누끼 보관함 대화상자에서 Space/Enter → TAKE 없음
            page.evaluate("""
              openPage('broadcast'); state.cgRunning=false; setCgCursor(0); setCgPreview(1);
              renderScenes(); drawCgPvw(); state.cutLibTarget='news'; openCutLibraryModal();
            """)
            page.wait_for_timeout(150)
            self.assertFalse(page.evaluate("document.getElementById('cutLibraryModal').hidden"))
            ids = page.evaluate("({id0: state.scenes[0].id, id1: state.scenes[1].id})")
            page.evaluate("document.getElementById('cutLibClose').focus()")
            page.keyboard.press("Space")
            page.wait_for_timeout(150)
            r = page.evaluate("({pgmId: state.cgPgmId, previewId: state.cgPreviewId, hidden: document.getElementById('cutLibraryModal').hidden})")
            self.assertIsNone(r["pgmId"])
            self.assertEqual(r["previewId"], ids["id1"])
            self.assertTrue(r["hidden"])
            self.assertEqual(errs, [])

    def test_emergency_clear_still_works_while_modal_open(self):
        """긴급 비우기(Alt+Esc · Ctrl+Shift+X)는 대화상자가 열려 있어도 유지된다."""
        with _pw_page() as (page, errs):
            page.evaluate("""
              openPage('broadcast'); state.cgRunning=true; state.cgPgm=0; state.cgPgmId=state.scenes[0].id;
              state.cgPreview=1; renderScenes();
            """)
            page.evaluate("""() => {
              window.__modalRes = null;
              window.__modalP = appModalConfirm({title:'확인', message:'긴급'}).then(v=>{window.__modalRes=v;});
              document.getElementById('appModalOk').focus();
            }""")
            page.wait_for_timeout(80)
            page.keyboard.press("Alt+Escape")
            page.wait_for_timeout(400)
            r = page.evaluate("({pgmId: state.cgPgmId, pgm: state.cgPgm})")
            self.assertIsNone(r["pgmId"])
            self.assertEqual(r["pgm"], -1)
            page.keyboard.press("Escape")
            page.wait_for_timeout(120)
            self.assertEqual(errs, [])


class TestP0ModifierKeysIgnored(unittest.TestCase):
    """항목 2 — 조합키(Ctrl/Alt/Meta)와 함께 누른 키는 송출 단축키가 아니다."""

    def test_normalize_and_match_shortcut_respect_modifiers(self):
        with _pw_page() as (page, errs):
            r = page.evaluate("""() => {
              const ev = (o) => Object.assign({key:'', code:'', ctrlKey:false, altKey:false, metaKey:false, shiftKey:false}, o);
              const out = {};
              out.plainSpace = matchShortcut(ev({key:' ', code:'Space'}), 'take');
              out.plainEnter = matchShortcut(ev({key:'Enter', code:'Enter'}), 'standby');
              out.ctrlSpace = matchShortcut(ev({key:' ', code:'Space', ctrlKey:true}), 'take');
              out.ctrlEnter = matchShortcut(ev({key:'Enter', code:'Enter', ctrlKey:true}), 'standby');
              out.metaSpace = matchShortcut(ev({key:' ', code:'Space', metaKey:true}), 'take');
              out.altEnter = matchShortcut(ev({key:'Enter', code:'Enter', altKey:true}), 'standby');
              out.plainF7 = matchShortcut(ev({key:'F7', code:'F7'}), 'clock');
              out.ctrlF7 = matchShortcut(ev({key:'F7', code:'F7', ctrlKey:true}), 'clock');
              out.altF8 = matchShortcut(ev({key:'F8', code:'F8', altKey:true}), 'weather');
              out.ctrlEsc = matchShortcut(ev({key:'Escape', code:'Escape', ctrlKey:true}), 'clear');
              // 사용자 지정 단축키(문자)도 조합키가 있으면 무시
              const oldTake = SHORTCUTS.take;
              SHORTCUTS.take = 's';
              out.customPlain = matchShortcut(ev({key:'s', code:'KeyS'}), 'take');
              out.customCtrl = matchShortcut(ev({key:'s', code:'KeyS', ctrlKey:true}), 'take');
              out.customMeta = matchShortcut(ev({key:'s', code:'KeyS', metaKey:true}), 'take');
              SHORTCUTS.take = oldTake;
              // normalizeKey 자체는 조합키가 있으면 빈 문자열
              out.normCtrl = normalizeKey(ev({key:' ', code:'Space', ctrlKey:true}));
              out.normPlain = normalizeKey(ev({key:' ', code:'Space'}));
              return out;
            }""")
            self.assertTrue(r["plainSpace"])
            self.assertTrue(r["plainEnter"])
            self.assertFalse(r["ctrlSpace"])
            self.assertFalse(r["ctrlEnter"])
            self.assertFalse(r["metaSpace"])
            self.assertFalse(r["altEnter"])
            self.assertTrue(r["plainF7"])
            self.assertFalse(r["ctrlF7"])
            self.assertFalse(r["altF8"])
            self.assertFalse(r["ctrlEsc"])
            self.assertTrue(r["customPlain"])
            self.assertFalse(r["customCtrl"])
            self.assertFalse(r["customMeta"])
            self.assertEqual(r["normCtrl"], "")
            self.assertEqual(r["normPlain"], "Space")
            self.assertEqual(errs, [])

    def test_broadcast_page_ignores_ctrl_alt_meta_combos(self):
        with _pw_page() as (page, errs):
            page.evaluate("""
              openPage('broadcast'); state.cgRunning=false;
              setCgCursor(0); setCgPreview(1); renderScenes(); drawCgPvw();
              state.cgPgmId=null;
            """)
            ids = page.evaluate("({id0: state.scenes[0].id, id1: state.scenes[1].id})")
            page.evaluate("document.getElementById('sceneList').focus()")
            # Ctrl+Space(한/영 전환 등) · Ctrl+Enter · Meta+Enter · Alt+Space → TAKE/스탠바이 없음
            for combo in ("Control+Space", "Control+Enter", "Meta+Enter", "Alt+Space", "Alt+Enter"):
                page.keyboard.press(combo)
                page.wait_for_timeout(120)
                st = page.evaluate("({pgmId: state.cgPgmId, previewId: state.cgPreviewId})")
                self.assertIsNone(st["pgmId"], combo)
                self.assertEqual(st["previewId"], ids["id1"], combo)
            # 조합키 + 방향키 → 선택 이동 없음
            page.keyboard.press("Control+ArrowDown")
            page.keyboard.press("Alt+ArrowDown")
            page.wait_for_timeout(120)
            self.assertEqual(page.evaluate("state.cgCursor"), 0)
            # 조합키 + Esc → 화면 비우기 없음(긴급 비우기는 Alt+Esc 뿐)
            page.evaluate("state.cgRunning=true; state.cgPgm=0; state.cgPgmId=state.scenes[0].id; renderScenes();")
            page.keyboard.press("Control+Escape")
            page.wait_for_timeout(250)
            self.assertEqual(page.evaluate("state.cgPgmId"), ids["id0"])
            page.evaluate("state.cgRunning=false; state.cgPgm=-1; state.cgPgmId=null; state.cgPgmHeld=null; renderScenes();")
            # 일반 Space TAKE · Enter 스탠바이는 그대로
            page.keyboard.press("Enter")
            page.wait_for_timeout(150)
            self.assertEqual(page.evaluate("state.cgPreviewId"), ids["id0"])
            page.keyboard.press("Space")
            page.wait_for_timeout(250)
            self.assertEqual(page.evaluate("state.cgPgmId"), ids["id0"])
            self.assertEqual(errs, [])

    def test_clock_weather_and_logo_shortcuts_ignore_modifiers(self):
        with _pw_page() as (page, errs):
            page.evaluate("openPage('logo'); state.logoPgmId=null; state.logoRunning=false;")
            page.evaluate("document.getElementById('sceneList').focus()")
            clock0 = page.evaluate("document.getElementById('ovClockOn').checked")
            page.keyboard.press("Control+F7")
            page.keyboard.press("Alt+F8")
            page.wait_for_timeout(200)
            r = page.evaluate("({clock: document.getElementById('ovClockOn').checked, weather: document.getElementById('ovWeatherOn').checked})")
            self.assertEqual(r["clock"], clock0)
            self.assertFalse(r["weather"])
            # 일반 F7 은 그대로 동작
            page.keyboard.press("F7")
            page.wait_for_timeout(150)
            self.assertNotEqual(page.evaluate("document.getElementById('ovClockOn').checked"), clock0)
            page.keyboard.press("F7")
            page.wait_for_timeout(100)
            # 로고송출 탭: 조합키+방향키/Enter/Space → 선택·스탠바이·TAKE 없음
            sel_before = page.evaluate("state.logoSelected")
            page.keyboard.press("Control+ArrowDown")
            page.keyboard.press("Meta+Enter")
            page.keyboard.press("Control+Space")
            page.wait_for_timeout(200)
            r = page.evaluate("({sel: state.logoSelected, pgmId: state.logoPgmId, manual: state.logoPlay.manual})")
            self.assertEqual(r["sel"], sel_before)
            self.assertIsNone(r["pgmId"])
            self.assertEqual(errs, [])


if __name__ == "__main__":
    unittest.main()
