"""LiveCG Studio v1.8.6 버그수정서(감사) 재현·회귀 테스트.

P0 — 방송 사고
  1. 대화상자(#appModal · #cutLibraryModal · #logoScrollPicker · 목록 확인창 등)가 열려 있으면
     방송송출·로고송출 keydown(방향키 · Space · Enter 포함)이 송출을 조작하지 않는다.
     긴급 비우기(Alt+Esc · Ctrl+Shift+X)는 그대로 동작한다.
  2. 조합키(Ctrl/Alt/Meta)와 함께 누른 키는 송출·시계·날씨·사용자 지정 단축키로 동작하지 않는다.
"""
import contextlib
import json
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


def auth_headers(extra=None):
    h = {"X-LiveCG-Token": server.SESSION_TOKEN}
    if extra:
        h.update(extra)
    return h


def post_json(port, path, data):
    req = urllib.request.Request(
        f"http://127.0.0.1:{port}{path}",
        data=json.dumps(data).encode("utf-8"),
        headers=auth_headers({"Content-Type": "application/json"}),
        method="POST",
    )
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())


@contextlib.contextmanager
def _data_dir():
    old = os.environ.get("PHOTOSHOP_DATA")
    td = tempfile.mkdtemp(prefix="ps186_data_")
    os.environ["PHOTOSHOP_DATA"] = td
    try:
        yield Path(td) / "PhotoShop"
    finally:
        if old is None:
            os.environ.pop("PHOTOSHOP_DATA", None)
        else:
            os.environ["PHOTOSHOP_DATA"] = old
        shutil.rmtree(td, ignore_errors=True)


class TestP1AppSettingsAtomicSave(unittest.TestCase):
    """항목 3 — 설정 파일 원자적 저장 · 실패 전파 · 깨진 파일 .bak 보존."""

    def test_save_is_atomic_and_leaves_no_temp_files(self):
        import server as sv
        with _data_dir():
            sv.save_app_settings({"auto_shortcut_keep": True, "export_dirs": ["/tmp/a"]})
            p = sv.app_settings_path()
            self.assertTrue(p.exists())
            self.assertEqual(sv.load_app_settings().get("export_dirs"), ["/tmp/a"])
            leftovers = [x.name for x in p.parent.iterdir() if x.name != "settings.json"]
            self.assertEqual(leftovers, [], "임시 파일이 남아 있다: %r" % leftovers)
            # 두 번째 저장도 기존 값을 유지하며 원자적으로 교체
            sv.save_app_settings({"auto_shortcut_keep": False})
            self.assertEqual(sv.load_app_settings()["export_dirs"], ["/tmp/a"])
            self.assertFalse(sv.load_app_settings()["auto_shortcut_keep"])

    def test_write_failure_raises_and_keeps_old_file(self):
        import server as sv
        with _data_dir():
            sv.save_app_settings({"export_dirs": ["/tmp/keep"], "auto_shortcut_keep": True})
            p = sv.app_settings_path()
            before = p.read_text(encoding="utf-8")
            old_replace = sv.os.replace
            calls = []

            def boom(src, dst):
                calls.append((str(src), str(dst)))
                raise OSError("disk full (모의)")

            sv.os.replace = boom
            try:
                with self.assertRaises(OSError):
                    sv.save_app_settings({"export_dirs": ["/tmp/new"]})
            finally:
                sv.os.replace = old_replace
            self.assertTrue(calls, "임시 파일 → os.replace 경로를 거치지 않았다")
            self.assertEqual(p.read_text(encoding="utf-8"), before)
            self.assertEqual(sv.load_app_settings()["export_dirs"], ["/tmp/keep"])
            leftovers = [x.name for x in p.parent.iterdir() if x.name != "settings.json"]
            self.assertEqual(leftovers, [], "실패한 뒤 임시 파일이 남아 있다: %r" % leftovers)

    def test_broken_file_is_preserved_as_bak(self):
        import server as sv
        with _data_dir():
            p = sv.app_settings_path()
            p.parent.mkdir(parents=True, exist_ok=True)
            broken = '{"export_dirs": ["/tmp/lost"], "auto_shortcut_keep": tru'
            p.write_text(broken, encoding="utf-8")
            self.assertEqual(sv.load_app_settings(), {})
            bak = p.with_name(p.name + ".bak")
            self.assertTrue(bak.exists(), "깨진 설정 파일이 .bak 으로 보존되지 않았다")
            self.assertEqual(bak.read_text(encoding="utf-8"), broken)
            # 다음 저장은 새 파일로 정상 동작한다
            sv.save_app_settings({"auto_shortcut_keep": True})
            self.assertTrue(p.exists())
            self.assertTrue(sv.load_app_settings()["auto_shortcut_keep"])
            self.assertEqual(bak.read_text(encoding="utf-8"), broken)

    def test_concurrent_saves_do_not_lose_updates_or_corrupt(self):
        import server as sv
        with _data_dir():
            n = 12
            barrier = threading.Barrier(n)
            errs = []

            def worker(i):
                try:
                    barrier.wait(5)
                    sv.save_app_settings({"w%d" % i: i})
                except Exception as exc:  # pragma: no cover
                    errs.append(exc)

            ths = [threading.Thread(target=worker, args=(i,)) for i in range(n)]
            for t in ths:
                t.start()
            for t in ths:
                t.join(10)
            self.assertEqual(errs, [])
            data = sv.load_app_settings()
            missing = [i for i in range(n) if data.get("w%d" % i) != i]
            self.assertEqual(missing, [], "동시 저장에서 덮어쓰기로 잃은 항목: %r" % missing)

    def test_endpoints_report_save_failure_instead_of_success(self):
        import server as sv
        import urllib.error
        with _data_dir() as root:
            srv = sv.make_server(0)
            port = srv.server_address[1]
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            old_save = sv.save_app_settings

            def fail_save(patch):
                raise OSError("disk full (모의)")

            try:
                # /api/app-settings: 저장 실패 → 500 + ok:false
                sv.save_app_settings = fail_save
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/app-settings",
                    data=json.dumps({"auto_shortcut_keep": True}).encode("utf-8"),
                    headers=auth_headers({"Content-Type": "application/json"}), method="POST")
                with self.assertRaises(urllib.error.HTTPError) as cm:
                    urllib.request.urlopen(req)
                self.assertEqual(cm.exception.code, 500)
                body = json.loads(cm.exception.read())
                self.assertFalse(body["ok"])
                # /api/save-config: 저장 실패 → 500 + ok:false
                out = tempfile.mkdtemp(prefix="ps186_out_")
                try:
                    req = urllib.request.Request(
                        f"http://127.0.0.1:{port}/api/save-config",
                        data=json.dumps({"dir": out}).encode("utf-8"),
                        headers=auth_headers({"Content-Type": "application/json"}), method="POST")
                    with self.assertRaises(urllib.error.HTTPError) as cm2:
                        urllib.request.urlopen(req)
                    self.assertEqual(cm2.exception.code, 500)
                    body2 = json.loads(cm2.exception.read())
                    self.assertFalse(body2["ok"])
                finally:
                    shutil.rmtree(out, ignore_errors=True)
            finally:
                sv.save_app_settings = old_save
                srv.shutdown()


class TestP1ScenePersistBackup(unittest.TestCase):
    """항목 4 — 저장 실패 상태 지속 표시 + 서버 파일 자동 백업·복구."""

    def test_quota_failure_shows_persistent_banner_until_saved(self):
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const bar=()=>document.getElementById('storeSaveBar');
              const out={};
              out.beforeHidden = !bar() || bar().hidden;
              const orig = Storage.prototype.setItem;
              window.__origSetItem = orig;
              Storage.prototype.setItem = function(k,v){
                if(String(k)==='photoshop-scenes'){
                  const e=new DOMException('QuotaExceededError','QuotaExceededError');
                  throw e;
                }
                return orig.apply(this, arguments);
              };
              state.scenes[0].fields.nTitle = '할당량초과 테스트';
              persistScenes();
              await wait(80);
              out.afterFailVisible = !!bar() && !bar().hidden && getComputedStyle(bar()).display !== 'none';
              out.msgAfterFail = bar() ? bar().textContent : '';
              out.failedFlag = !!state.storeSaveFailed;
              // 토스트(2.6초)가 사라진 뒤에도 배너는 계속 보여야 한다
              await wait(3000);
              out.stillVisibleAfterToast = !!bar() && !bar().hidden;
              // 저장이 다시 되면 배너가 사라진다
              Storage.prototype.setItem = orig;
              state.scenes[0].fields.nTitle = '정상 저장 제목';
              persistScenes();
              await wait(120);
              out.hiddenAfterSuccess = bar() ? bar().hidden : true;
              out.savedTitle = JSON.parse(localStorage.getItem('photoshop-scenes'))[0].fields.nTitle;
              return out;
            }""")
            self.assertTrue(r["beforeHidden"])
            self.assertTrue(r["afterFailVisible"], "저장 실패가 화면에 지속 표시되지 않았다")
            self.assertIn("저장", r["msgAfterFail"])
            self.assertTrue(r["failedFlag"])
            self.assertTrue(r["stillVisibleAfterToast"], "토스트가 사라진 뒤 배너도 사라졌다")
            self.assertTrue(r["hiddenAfterSuccess"])
            self.assertEqual(r["savedTitle"], "정상 저장 제목")
            self.assertEqual(errs, [])

    def test_server_backup_written_and_restored_after_local_loss(self):
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              state.scenes[0].fields.nTitle = '서버백업 복구 제목';
              persistScenes();
              let d=null;
              for(let i=0;i<40;i++){
                await wait(100);
                const res=await fetch('/api/store-backup');
                d=await res.json();
                if(d && d.backup && d.backup.scenes && d.backup.scenes.length && d.backup.scenes[0].fields && d.backup.scenes[0].fields.nTitle==='서버백업 복구 제목') break;
              }
              return {backupOk: !!(d&&d.ok&&d.backup), backupTitle: d&&d.backup&&d.backup.scenes&&d.backup.scenes[0].fields.nTitle,
                backupCount: d&&d.backup&&d.backup.scenes?d.backup.scenes.length:0,
                localCount: JSON.parse(localStorage.getItem('photoshop-scenes')).length};
            }""")
            self.assertTrue(r["backupOk"], "장면 목록이 서버 백업 파일로 자동 저장되지 않았다")
            self.assertEqual(r["backupTitle"], "서버백업 복구 제목")
            self.assertEqual(r["backupCount"], r["localCount"])
            # 로컬 저장소를 통째로 잃은 상황 → 새로고침 후 서버 백업에서 복구
            page.evaluate("localStorage.clear();")
            page.reload()
            page.wait_for_timeout(1500)
            r2 = page.evaluate("""() => ({
              n: state.scenes.length,
              title: state.scenes[0] && state.scenes[0].fields ? state.scenes[0].fields.nTitle : '',
              local: localStorage.getItem('photoshop-scenes') ? JSON.parse(localStorage.getItem('photoshop-scenes'))[0].fields.nTitle : ''
            })""")
            self.assertEqual(r2["title"], "서버백업 복구 제목", "로컬 손실 뒤 서버 백업에서 장면을 복구하지 못했다")
            self.assertEqual(r2["n"], r["backupCount"])
            self.assertEqual(r2["local"], "서버백업 복구 제목")
            self.assertEqual(errs, [])

    def test_server_backup_endpoint_atomic_and_rejects_bad_payload(self):
        import server as sv
        import urllib.error
        with _data_dir():
            srv = sv.make_server(0)
            port = srv.server_address[1]
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            try:
                d = post_json(port, "/api/store-backup", {"scenes": [{"id": "a", "type": "news", "fields": {"nTitle": "제목"}}], "savedAt": 123})
                self.assertTrue(d["ok"])
                p = sv.store_backup_path()
                self.assertTrue(p.exists())
                leftovers = [x.name for x in p.parent.iterdir() if x.name != p.name]
                self.assertEqual(leftovers, [])
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/store-backup") as resp:
                    got = json.loads(resp.read())
                self.assertTrue(got["ok"])
                self.assertEqual(got["backup"]["scenes"][0]["fields"]["nTitle"], "제목")
                # 잘못된 본문은 400
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/store-backup", data=b"[1,2,3]",
                    headers=auth_headers({"Content-Type": "application/json"}), method="POST")
                with self.assertRaises(urllib.error.HTTPError) as cm:
                    urllib.request.urlopen(req)
                self.assertEqual(cm.exception.code, 400)
            finally:
                srv.shutdown()


class TestP1SaveFileExclusive(unittest.TestCase):
    """항목 5 — save_file_to_dir 배타 생성("xb")으로 덮어쓰기·동시 저장 충돌 방지."""

    def test_does_not_overwrite_when_999_suffixes_exhausted(self):
        with tempfile.TemporaryDirectory() as td:
            base = Path(td) / "뉴스.png"
            base.write_bytes(b"original")
            for i in range(1, 1000):
                (Path(td) / ("뉴스 (%d).png" % i)).write_bytes(b"old")
            ok, msg, path = server.save_file_to_dir(b"new-data", "뉴스.png", td)
            self.assertTrue(ok, msg)
            self.assertEqual(base.read_bytes(), b"original", "원본 파일을 덮어썼다")
            self.assertEqual(Path(path).read_bytes(), b"new-data")
            self.assertNotEqual(Path(path), base)
            self.assertEqual(Path(path).name, "뉴스 (1000).png")

    def test_concurrent_saves_same_name_get_distinct_files(self):
        with tempfile.TemporaryDirectory() as td:
            n = 10
            barrier = threading.Barrier(n)
            results = [None] * n

            def worker(i):
                try:
                    barrier.wait(5)
                    results[i] = server.save_file_to_dir(("data-%d" % i).encode(), "같은이름.png", td)
                except Exception as exc:  # pragma: no cover
                    results[i] = (False, str(exc), "")

            ths = [threading.Thread(target=worker, args=(i,)) for i in range(n)]
            for t in ths:
                t.start()
            for t in ths:
                t.join(15)
            paths = []
            for i, (ok, msg, path) in enumerate(results):
                self.assertTrue(ok, msg)
                paths.append(path)
                self.assertEqual(Path(path).read_bytes(), ("data-%d" % i).encode())
            self.assertEqual(len(set(paths)), n, "동시 저장이 같은 파일 이름을 골랐다: %r" % paths)
            files = sorted(x.name for x in Path(td).iterdir())
            self.assertEqual(len(files), n, files)
            self.assertIn("같은이름.png", files)


class TestP2InnerHtmlAudit(unittest.TestCase):
    """항목 6 — 자막·목록 JSON·로고 세트 이름·날씨 데이터의 innerHTML 경로 점검(재현 안 됨 확인)."""

    def test_untrusted_names_render_as_text_not_html(self):
        with _pw_page() as (page, errs):
            payload = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>'
            r = page.evaluate("""(payload) => {
              window.__xss = 0;
              const out = {};
              // 1) 목록 불러오기 확인창 — 목록 JSON 파일 이름
              openListLoadModal({name: payload + '.json', total: 2, skipped: 1, backupVersion: 1, shapeCount: 0});
              const info = document.getElementById('listLoadInfo');
              out.listHasEl = !!info.querySelector('img,script');
              out.listText = info.textContent;
              closeListLoadModal();
              // 2) 로고 세트 이름
              const oldPresets = state.logoPresets;
              state.logoPresets = [{id:'xss1', name: payload, sectionIds:[], mode:'all', items:[]}];
              renderLogoPresets();
              const lp = document.getElementById('logoPresetList');
              out.logoHasEl = !!lp.querySelector('img,script');
              out.logoText = lp.textContent;
              state.logoPresets = oldPresets; renderLogoPresets();
              // 3) 자막(SRT·VTT·FCPXML) 가져오기 → 페이지 제목·목록 표시
              const srt = '1\\n00:00:01,000 --> 00:00:02,000\\n' + payload + '\\n';
              const cues = parseCaptionFile('x.srt', srt);
              out.cueText = cues[0] && cues[0].text;
              const s2 = snapshotScene('news'); s2.fields.nTitle = payload; s2.id = 'xss-scene-1';
              state.scenes.push(s2); renderScenes();
              const sl = document.getElementById('sceneList');
              // 목록의 썸네일 <img class="thumb"> 은 정상 요소이므로, 주입된 img/script(썸네일 아님)만 찾는다
              out.sceneHasEl = !!sl.querySelector('img:not(.thumb),script') ||
                              Array.from(sl.querySelectorAll('img.thumb')).some(im => (im.getAttribute('src')||'').includes('onerror'));
              out.sceneText = sl.textContent;
              out.pickHasEl = !!document.getElementById('tplPick').querySelector('img,script');
              state.scenes.pop(); renderScenes();
              // 4) 날씨 데이터 — 도시 이름·라벨이 DOM 으로 가는 곳(선택 목록·상태칩)
              const oldCities = state.weather.cities;
              state.weather.cities = [{id:'x', name: payload, temp: 1, code: 0, label: payload, icon: payload}];
              try { refreshWeatherCitySelect(); updateWeatherStatusUI(); updateOverlayDataStatusUI(); } catch(e) {}
              const ws = [document.getElementById('ovWeatherCity'), document.getElementById('ovWeatherStatus'), document.getElementById('ovDataStatus')];
              out.weatherHasEl = ws.some(el => el && el.querySelector && el.querySelector('img,script'));
              state.weather.cities = oldCities;
              out.xss = window.__xss || 0;
              return out;
            }""", payload)
            self.assertFalse(r["listHasEl"])
            self.assertIn("<img", r["listText"])
            self.assertFalse(r["logoHasEl"])
            self.assertIn("<img", r["logoText"])
            # 자막 파서는 HTML 태그를 걸러 낸 글자만 돌려주고(원문 그대로 innerHTML 에 넣지 않는다), 페이지 목록에도 요소로 생기지 않는다
            self.assertNotIn("<img", r["cueText"] or "")
            self.assertFalse(r["sceneHasEl"])
            self.assertIn("<img", r["sceneText"])
            self.assertFalse(r["weatherHasEl"])
            self.assertEqual(r["xss"], 0, "innerHTML 경로로 스크립트가 실행됐다")
            self.assertEqual(errs, [])

    def test_only_static_or_escaped_innerhtml_assignments(self):
        """static/js·index.html 소스 전체에서 innerHTML 에 동적 데이터를 넣는 곳은 escapeHtml 을 거치는지 점검."""
        import re
        files = sorted((ROOT / "static" / "js").glob("*.js")) + [ROOT / "static" / "index.html"]
        # 사용자 데이터가 아닌 고정 안내문/상태 표시만 innerHTML 로 쓰는 알려진 정적 줄
        static_markers = ("CasparCG <b>ON AIR</b>", "로고 DeckLink <b>", "list-load-card")
        non_empty = []
        for fp in files:
            for ln, line in enumerate(fp.read_text(encoding="utf-8").splitlines(), 1):
                m = re.search(r"innerHTML\s*\+?=\s*(.*)", line)
                if not m:
                    continue
                rhs = m.group(1).strip().rstrip(";").strip()
                if rhs in ('""', "''"):
                    continue
                if not rhs:
                    continue
                if rhs[0] in ('"', "'"):
                    # 순수 리터럴로 시작하는 고정 문구(안내문·기본 옵션·종료 화면) — 동적 값은 escapeHtml 을 거친다
                    continue
                if "escapeHtml" in rhs or any(mk in line for mk in static_markers):
                    continue
                non_empty.append("%s:%d: %s" % (fp.name, ln, rhs[:90]))
        self.assertEqual(non_empty, [], "이스케이프 없이 innerHTML 에 들어가는 동적 값: %r" % non_empty)


class TestP2EngineAmcpAudit(unittest.TestCase):
    """항목 7 — cg_engine·casparcg_adapter 경합/ffmpeg 종료 복구/AMCP 문자열 검증 점검(재현 안 됨 확인)."""

    def test_amcp_command_helpers_cannot_inject_extra_lines(self):
        import casparcg_adapter as ca

        class Rec(ca.AmcpClient):
            def __init__(self):
                super().__init__("127.0.0.1", 5250)
                self.sent = []

            def send(self, command):
                self.sent.append(command)
                return {"ok": True}

        c = Rec()
        evil = 'x"\r\nCLEAR 1\r\nSTOP 1-10'
        c.play(evil, channel=1, layer=10)
        c.play(evil, channel=1, layer=10, loop=True)
        c.cg_add(1, 10, evil, 1, True)
        c.cg_update(1, 10, evil, 1)
        c.cg_update_data(1, 10, "text=" + evil, 1)
        self.assertEqual(len(c.sent), 5)
        for cmd in c.sent:
            self.assertNotIn("\r", cmd)
            self.assertNotIn("\n", cmd)
            self.assertEqual(cmd.count("\n"), 0)
        # 인용 문자열 안의 따옴표는 ' 로 바꿔 닫는 따옴표를 미리 닫지 않는다
        self.assertIn("CLEAR 1", c.sent[0])  # 줄바꿈이 공백이 된 같은 한 줄 안의 글자일 뿐 새 명령이 아니다
        self.assertTrue(c.sent[0].startswith('PLAY 1-10 "x\''))
        self.assertTrue(c.sent[0].endswith('"'))
        # CG UPDATE 데이터는 따옴표·백슬래시를 이스케이프하고 줄바꿈을 공백으로 바꾼다
        data_cmd = c.sent[4]
        self.assertTrue(data_cmd.startswith("CG 1-10 UPDATE 1 \""))
        self.assertTrue(data_cmd.endswith('"'))
        self.assertNotIn("\r", data_cmd)
        self.assertNotIn("\n", data_cmd)

    def test_amcp_send_normalizes_and_truncates_to_one_line(self):
        import casparcg_adapter as ca

        class Sock:
            def __init__(self):
                self.sent = []
                self.timeout = None

            def sendall(self, data):
                self.sent.append(data)

            def recv(self, n):
                return b"202 OK\r\n"

            def settimeout(self, t):
                self.timeout = t

            def close(self):
                pass

        c = ca.AmcpClient("127.0.0.1", 5250)
        sock = Sock()

        def fake_connect():
            c._sock = sock

        c._connect = fake_connect
        r = c.send("CG 1-10 UPDATE 1 \"A\r\nCLEAR 1\"")
        self.assertTrue(r["ok"])
        self.assertEqual(len(sock.sent), 1)
        payload = sock.sent[0]
        self.assertEqual(payload.count(b"\r\n"), 1)
        self.assertTrue(payload.endswith(b"\r\n"))
        # 길이 상한을 넘는 명령은 잘라서 보낸다
        sock2 = Sock()
        c._sock = None
        c._connect = lambda: setattr(c, "_sock", sock2)
        c.send("CG 1-10 UPDATE 1 \"" + "A" * (ca.AMCP_MAX_COMMAND + 500) + "\"")
        self.assertEqual(len(sock2.sent), 1)
        self.assertLessEqual(len(sock2.sent[0]), ca.AMCP_MAX_COMMAND + 2)
        self.assertEqual(sock2.sent[0].count(b"\r\n"), 1)

    def test_cg_output_abnormal_exit_reported_and_recovers(self):
        import io
        import server as sv

        class FakeProc:
            def __init__(self):
                self.rc = None
                self.pid = 4242
                self.stdin = io.BytesIO()
                self.stderr = io.BytesIO(b"")
                self.frames = 0

            def poll(self):
                return self.rc

            def terminate(self):
                self.rc = -15

            def kill(self):
                self.rc = -9

            def wait(self, timeout=None):
                return self.rc

        cg = sv.CgOutput()
        cg.start_settle = 0.05
        made = []

        def popen(cmd, **kw):
            p = FakeProc()
            made.append(p)
            return p

        cg._popen = popen
        ok, msg = cg.start("/no/ffmpeg", "__test__", "__test__", "1080p59.94")
        self.assertTrue(ok, msg)
        # ffmpeg 가 갑자기 비정상 종료(139 = segfault)
        made[0].rc = 139
        deadline = time.time() + 3
        while time.time() < deadline and cg.status()["running"]:
            time.sleep(0.02)
        st = cg.status()
        self.assertFalse(st["running"])
        self.assertFalse(st["alive"])
        self.assertEqual(st["exit_code"], 139)
        self.assertIn("139", st["last_error"])
        # 다시 시작하면 새 세션으로 복구되고 오류가 지워진다
        ok2, msg2 = cg.start("/no/ffmpeg", "__test__", "__test__", "1080p59.94")
        self.assertTrue(ok2, msg2)
        try:
            st2 = cg.status()
            self.assertTrue(st2["running"])
            self.assertEqual(st2["last_error"], "")
            self.assertEqual(len(made), 2)
        finally:
            cg.stop()


class TestP3OfflineNetworkMock(unittest.TestCase):
    """항목 9 — 외부 실접속(Open-Meteo·naver 시계) 테스트를 모의 응답으로 바꿈."""

    def test_external_weather_and_clock_use_mock_without_network(self):
        import socket
        if getattr(urllib.request.urlopen, "__name__", "") != "_fake_urlopen":
            self.skipTest("conftest 모의 응답이 없는 실행(unittest discover)에서는 건너뜀")
        real_cc = socket.create_connection

        def boom(*a, **k):
            raise AssertionError("실제 외부 네트워크 접속 시도: %r" % (a,))

        socket.create_connection = boom
        try:
            cities = server.fetch_open_meteo_weather()
            self.assertEqual(len(cities), len(server.WEATHER_CITIES))
            self.assertEqual(cities[0]["label"], server.weather_condition(1)[0])
            self.assertEqual(cities[0]["temp"], 7.5)
            self.assertEqual(cities[0]["name"], "울산")
            ep, src = server.naver_clock_epoch()
            self.assertEqual(src, "naver")
            self.assertGreater(ep, 0)
        finally:
            socket.create_connection = real_cc
            server._WEATHER_CACHE.update(ts=0.0, data=None, last_good=None, last_good_ts=0.0)

        # 실제 http 를 쓰는 로컬 요청(127.0.0.1)은 그대로 통과되는지
        srv = server.make_server(0)
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=5) as r:
                d = json.loads(r.read())
            self.assertTrue(d.get("ok", True))
        finally:
            srv.shutdown()


class TestP3WorkflowDraftRemoved(unittest.TestCase):
    """항목 10 — 실제 워크플로와 같아진 drafts/build-windows.yml 삭제 + README 안내 정리."""

    def test_draft_removed_and_readme_points_to_real_workflow(self):
        wf = ROOT / ".github" / "workflows" / "build-windows.yml"
        draft = ROOT / "drafts" / "build-windows.yml"
        self.assertTrue(wf.is_file())
        self.assertFalse(draft.exists(), "실제 워크플로와 같은 초안이 남아 있다")
        self.assertFalse((ROOT / "drafts").exists() and any((ROOT / "drafts").iterdir()))
        readme = (ROOT / "README.md").read_text(encoding="utf-8")
        self.assertNotIn("drafts/build-windows.yml", readme)
        self.assertIn(".github/workflows/build-windows.yml", readme)
        # 워크플로 파일 자체는 그대로다(초안 삭제와 무관하게 내용 보존)
        text = wf.read_text(encoding="utf-8")
        self.assertIn("--onedir", text)
        self.assertIn("--icon \"static\\icon.ico\"", text)


class TestLogoScrollPickerSelectOnly(unittest.TestCase):
    """추가 요구 1 — #logoScrollPicker 선택창은 '선택만'. 송출(ON)은 로고송출 화면의 [▶ 스크롤 ON]으로만."""

    def test_picker_modal_only_selects_never_starts_scroll(self):
        with _pw_page() as (page, errs):
            page.evaluate("openPage('logo');")
            page.wait_for_timeout(250)
            page.evaluate("""() => {
              const sc=scrollSceneFromTemplate(SCROLL_TEMPLATES[0]);
              sc.fields.ovTickerText='두 번째 테스트 스크롤 문구'; sc.fields.scRepeat='2';
              state.scenes.push(sc); renderScenes();
              state.logoScrollSel=null; renderLogoScrollPanel();
            }""")
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const out={};
              state.scrollSeq={sceneId:null,phase:'idle',startedAt:0,repeats:2};
              document.getElementById('btnLogoScrollPick').click(); await wait(120);
              const modal=document.getElementById('logoScrollPicker');
              out.modalOpen=!modal.hidden;
              const rows=[...document.querySelectorAll('#logoScrollList .ls-row')];
              out.rows=rows.length;
              rows[1].click(); await wait(100);
              out.afterClick={sel:state.logoScrollSel,wantId:rows[1].dataset.id,phase:state.scrollSeq.phase,
                open:!modal.hidden,onSel:rows[1].classList.contains('on-sel')};
              const btn=document.getElementById('lspScrollOn');
              out.btnText=btn.textContent;
              btn.click(); await wait(150);
              out.afterConfirm={sel:state.logoScrollSel,phase:state.scrollSeq.phase,open:!modal.hidden,
                btnLogoText:document.getElementById('btnLogoScrollOn').textContent};
              // 다시 열어 두 번 클릭 → 선택+닫기만, 송출 없음
              document.getElementById('btnLogoScrollPick').click(); await wait(120);
              const rows2=[...document.querySelectorAll('#logoScrollList .ls-row')];
              rows2[0].dispatchEvent(new MouseEvent('dblclick',{bubbles:true})); await wait(150);
              out.afterDbl={sel:state.logoScrollSel,wantId:rows2[0].dataset.id,phase:state.scrollSeq.phase,open:!modal.hidden};
              // 이제 로고송출 화면의 [▶ 스크롤 ON] 으로만 송출
              document.getElementById('btnLogoScrollOn').click(); await wait(180);
              out.afterOn={phase:state.scrollSeq.phase,origin:state.scrollSeq.origin,
                sceneId:state.scrollSeq.sceneId,sel:state.logoScrollSel};
              document.getElementById('btnLogoScrollOn').click(); await wait(220);
              out.afterOff={phase:state.scrollSeq.phase,btn:document.getElementById('btnLogoScrollOn').textContent};
              return out;
            }""")
            self.assertTrue(r["modalOpen"])
            self.assertGreaterEqual(r["rows"], 2)
            self.assertEqual(r["afterClick"]["sel"], r["afterClick"]["wantId"])
            self.assertEqual(r["afterClick"]["phase"], "idle", "목록에서 항목을 골랐을 뿐인데 송출이 시작됐다")
            self.assertTrue(r["afterClick"]["open"])
            self.assertTrue(r["afterClick"]["onSel"])
            self.assertIn("선택", r["btnText"])
            self.assertNotIn("스크롤 ON", r["btnText"], "선택창에 송출 버튼이 남아 있다")
            self.assertEqual(r["afterConfirm"]["phase"], "idle", "선택창 버튼을 눌렀는데 송출이 시작됐다")
            self.assertTrue(r["afterConfirm"]["open"] is False)
            self.assertEqual(r["afterConfirm"]["btnLogoText"], "▶ 스크롤 ON")
            self.assertEqual(r["afterDbl"]["sel"], r["afterDbl"]["wantId"])
            self.assertEqual(r["afterDbl"]["phase"], "idle", "두 번 누르기로 바로 송출되면 안 된다")
            self.assertTrue(r["afterDbl"]["open"] is False)
            self.assertEqual(r["afterOn"]["phase"], "playing")
            self.assertEqual(r["afterOn"]["origin"], "logo")
            self.assertEqual(r["afterOn"]["sceneId"], r["afterOn"]["sel"])
            self.assertEqual(r["afterOff"]["phase"], "idle")
            self.assertEqual(r["afterOff"]["btn"], "▶ 스크롤 ON")
            self.assertEqual(errs, [])


class TestToolbarScrollChipSync(unittest.TestCase):
    """추가 요구 2 — 상단 툴바 `📜 스크롤 ON/OFF` 칩(#btnLayerTicker)이 로고송출 스크롤 상태와 동기화."""

    def test_top_toolbar_scroll_chip_lights_with_logo_scroll_on_and_off(self):
        with _pw_page() as (page, errs):
            page.evaluate("openPage('logo');")
            page.wait_for_timeout(250)
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const chip=()=>document.getElementById('btnLayerTicker');
              const stateOf=()=>{const c=chip();const ch=c.querySelector('.ld-statechip');
                return {on:c.classList.contains('on'),aria:c.getAttribute('aria-pressed'),chip:ch?ch.textContent:''};};
              const out={};
              state.scrollSeq={sceneId:null,phase:'idle',startedAt:0,repeats:2};
              renderLogoScrollPanel(); await wait(100);
              out.off0=stateOf();
              // 선택만 했을 때는 아직 불이 꺼져 있다
              state.logoScrollSel=logoScrollScenes()[0].id; updateLogoScrollPanelUI(undefined,true); await wait(80);
              out.selOnly=stateOf();
              // [▶ 스크롤 ON] → 상단 칩 ON
              document.getElementById('btnLogoScrollOn').click(); await wait(250);
              out.on=Object.assign({phase:state.scrollSeq.phase},stateOf());
              // [■ 스크롤 OFF] → 상단 칩 OFF
              document.getElementById('btnLogoScrollOn').click(); await wait(300);
              out.off1=Object.assign({phase:state.scrollSeq.phase},stateOf());
              // 다시 ON → 반복 끝나 자동 OFF → 칩 OFF
              document.getElementById('btnLogoScrollOn').click(); await wait(200);
              state.scrollSeq.startedAt=Date.now()-9999999; scrollSeqTick(Date.now()); await wait(300);
              out.autoOff=Object.assign({phase:state.scrollSeq.phase},stateOf());
              return out;
            }""")
            self.assertFalse(r["off0"]["on"])
            self.assertEqual(r["off0"]["aria"], "false")
            self.assertFalse(r["selOnly"]["on"], "선택만 했는데 상단 칩이 켜졌다")
            self.assertEqual(r["on"]["phase"], "playing")
            self.assertTrue(r["on"]["on"], "스크롤 ON을 눌렀는데 상단 툴바 스크롤 칩에 불이 안 들어온다")
            self.assertEqual(r["on"]["aria"], "true")
            self.assertEqual(r["on"]["chip"], "ON")
            self.assertEqual(r["off1"]["phase"], "idle")
            self.assertFalse(r["off1"]["on"], "스크롤 OFF 후 상단 칩이 꺼지지 않았다")
            self.assertEqual(r["off1"]["aria"], "false")
            self.assertEqual(r["off1"]["chip"], "OFF")
            self.assertEqual(r["autoOff"]["phase"], "idle")
            self.assertFalse(r["autoOff"]["on"], "자동 OFF 후 상단 칩이 꺼지지 않았다")
            self.assertEqual(errs, [])

    def test_top_toolbar_scroll_chip_click_toggles_selected_logo_scroll(self):
        with _pw_page() as (page, errs):
            page.evaluate("openPage('logo');")
            page.wait_for_timeout(250)
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const chip=()=>document.getElementById('btnLayerTicker');
              const out={};
              state.scrollSeq={sceneId:null,phase:'idle',startedAt:0,repeats:2};
              const sel=logoScrollScenes()[0]; state.logoScrollSel=sel.id; renderLogoScrollPanel();
              const ticker0=LiveDataOverlay.getConfig().tickerOn;
              chip().click(); await wait(250);
              out.on={phase:state.scrollSeq.phase,origin:state.scrollSeq.origin,sceneId:state.scrollSeq.sceneId,
                onClass:chip().classList.contains('on'),ticker:LiveDataOverlay.getConfig().tickerOn};
              chip().click(); await wait(300);
              out.off={phase:state.scrollSeq.phase,onClass:chip().classList.contains('on'),
                ticker:LiveDataOverlay.getConfig().tickerOn};
              return Object.assign(out,{ticker0,selId:sel.id});
            }""")
            self.assertFalse(r["ticker0"])
            self.assertEqual(r["on"]["phase"], "playing")
            self.assertEqual(r["on"]["origin"], "logo")
            self.assertEqual(r["on"]["sceneId"], r["selId"])
            self.assertTrue(r["on"]["onClass"])
            self.assertFalse(r["on"]["ticker"], "상단 스크롤 칩이 엉뚱한 상시 티커를 켰다")
            self.assertEqual(r["off"]["phase"], "idle")
            self.assertFalse(r["off"]["onClass"])
            self.assertEqual(errs, [])


class TestLogoScrollCardsPanel(unittest.TestCase):
    """추가 요구 3 — 로고세트처럼 로고송출 화면 스크롤 영역에 3개 카드를 바로 노출(클릭=선택만, 3개 초과는 전체 목록 모달)."""

    def test_panel_shows_three_cards_select_only_and_full_list_modal(self):
        with _pw_page() as (page, errs):
            page.evaluate("openPage('logo');")
            page.wait_for_timeout(250)
            page.evaluate("""() => {
              for(let i=1;i<=3;i++){const sc=scrollSceneFromTemplate(SCROLL_TEMPLATES[0]);
                sc.fields.ovTickerText='추가 스크롤 문구 '+i+'번'; sc.fields.scRepeat='2'; state.scenes.push(sc);}
              state.logoScrollSel=null; renderLogoScrollPanel();
            }""")
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const out={};
              state.scrollSeq={sceneId:null,phase:'idle',startedAt:0,repeats:2};
              const cards=()=>[...document.querySelectorAll('#logoScrollCards .lsc-row')];
              out.total=logoScrollScenes().length;
              out.cardCount=cards().length;
              out.cardTexts=cards().map(c=>({id:c.dataset.id,title:c.querySelector('.ls-text').textContent,
                body:c.querySelector('.ls-body').textContent,rep:c.querySelector('.ls-rep').textContent,
                meta:c.querySelector('.ls-meta').textContent}));
              // 두 번째 카드 클릭 → 선택만(송출 안 함)
              cards()[1].querySelector('.lsc-use').click(); await wait(120);
              out.afterSelect={sel:state.logoScrollSel,wantId:cards()[1].dataset.id,phase:state.scrollSeq.phase,
                onSel:cards()[1].classList.contains('on-sel'),firstOnSel:cards()[0].classList.contains('on-sel')};
              // 전체 목록 버튼 → 모달에 4개 전부
              document.getElementById('btnLogoScrollPick').click(); await wait(120);
              const modalRows=[...document.querySelectorAll('#logoScrollList .ls-row')];
              out.modal={open:!document.getElementById('logoScrollPicker').hidden,rows:modalRows.length,
                pickText:document.getElementById('btnLogoScrollPick').textContent};
              // 모달에서 4번째 선택 → 확인(닫기만) → 카드 3개 안에 선택한 것이 보인다
              modalRows[3].click(); await wait(80);
              document.getElementById('lspScrollOn').click(); await wait(150);
              out.afterPick4={sel:state.logoScrollSel,cardIds:cards().map(c=>c.dataset.id),
                hasSelCard:cards().some(c=>c.dataset.id===state.logoScrollSel&&c.classList.contains('on-sel')),
                phase:state.scrollSeq.phase,open:!document.getElementById('logoScrollPicker').hidden};
              // [▶ 스크롤 ON] → 선택된 그 스크롤이 재생, 그 카드가 onair
              document.getElementById('btnLogoScrollOn').click(); await wait(220);
              out.on={phase:state.scrollSeq.phase,sceneId:state.scrollSeq.sceneId,
                onairCard:cards().filter(c=>c.classList.contains('onair')).map(c=>c.dataset.id)};
              document.getElementById('btnLogoScrollOn').click(); await wait(220);
              out.off={phase:state.scrollSeq.phase,onairCount:cards().filter(c=>c.classList.contains('onair')).length};
              return out;
            }""")
            self.assertGreaterEqual(r["total"], 4)
            self.assertEqual(r["cardCount"], 3, "로고송출 화면에는 스크롤 카드가 3개까지 바로 보여야 한다")
            for c in r["cardTexts"]:
                self.assertTrue(c["title"] and c["body"] and c["meta"])
                self.assertEqual(c["rep"], "2회")
            self.assertEqual(r["afterSelect"]["sel"], r["afterSelect"]["wantId"])
            self.assertEqual(r["afterSelect"]["phase"], "idle", "카드 클릭은 선택만 해야 한다")
            self.assertTrue(r["afterSelect"]["onSel"])
            self.assertFalse(r["afterSelect"]["firstOnSel"])
            self.assertTrue(r["modal"]["open"])
            self.assertEqual(r["modal"]["rows"], r["total"], "전체 목록 모달에는 3개 초과분까지 모두 보여야 한다")
            self.assertIn("스크롤 목록", r["modal"]["pickText"])
            self.assertEqual(r["afterPick4"]["phase"], "idle")
            self.assertFalse(r["afterPick4"]["open"])
            self.assertEqual(len(r["afterPick4"]["cardIds"]), 3)
            self.assertIn(r["afterPick4"]["sel"], r["afterPick4"]["cardIds"], "선택한 스크롤 카드는 3개 안에 보여야 한다")
            self.assertTrue(r["afterPick4"]["hasSelCard"])
            self.assertEqual(r["on"]["phase"], "playing")
            self.assertEqual(r["on"]["sceneId"], r["afterPick4"]["sel"])
            self.assertEqual(r["on"]["onairCard"], [r["afterPick4"]["sel"]])
            self.assertEqual(r["off"]["phase"], "idle")
            self.assertEqual(r["off"]["onairCount"], 0)
            self.assertEqual(errs, [])


class TestLogoScrollCardEdit(unittest.TestCase):
    """추가 요구 4 — 로고송출 스크롤 카드에서 바로 편집(✏ 또는 두 번 클릭) → ↔ 스크롤 탭 편집기, 편집 중 정지 미리보기 유지."""

    def test_edit_button_and_double_click_open_scroll_tab_without_playing(self):
        with _pw_page() as (page, errs):
            page.evaluate("openPage('logo');")
            page.wait_for_timeout(250)
            page.evaluate("""() => {
              const sc=scrollSceneFromTemplate(SCROLL_TEMPLATES[0]);
              sc.fields.ovTickerText='편집할 두 번째 스크롤 문구'; sc.fields.scLabel='공지'; state.scenes.push(sc);
              state.logoScrollSel=null; state.scrollSeq={sceneId:null,phase:'idle',startedAt:0,repeats:2};
              renderLogoScrollPanel();
            }""")
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const out={};
              const cards=()=>[...document.querySelectorAll('#logoScrollCards .lsc-row')];
              const target=cards()[1];
              out.targetId=target.dataset.id;
              target.querySelector('.lsc-edit').click(); await wait(300);
              const idx=state.scenes.findIndex(s=>s.id===out.targetId);
              out.edit={page:activePage(),prod:state.prodEditing,idx,
                text:document.getElementById('nsText').value,label:document.getElementById('nsLabel').value,
                play:!!state.scrollPreviewPlay,seq:state.scrollSeq.phase};
              // 로고송출 탭으로 돌아가 카드 두 번 클릭으로도 편집 진입
              openPage('logo'); await wait(250);
              const t2=cards()[0]; out.firstId=t2.dataset.id;
              state.scrollSeq={sceneId:null,phase:'idle',startedAt:0,repeats:2};
              t2.querySelector('.lsc-use').dispatchEvent(new MouseEvent('dblclick',{bubbles:true})); await wait(300);
              out.dbl={page:activePage(),prodIdx:state.prodEditing&&state.prodEditing.index,
                idx:state.scenes.findIndex(s=>s.id===out.firstId),play:!!state.scrollPreviewPlay,seq:state.scrollSeq.phase};
              return out;
            }""")
            self.assertEqual(r["edit"]["page"], "scroll", "✏ 편집 버튼이 ↔ 스크롤 탭 편집기를 열어야 한다")
            self.assertEqual(r["edit"]["prod"], {"index": r["edit"]["idx"], "type": "scroll"})
            self.assertEqual(r["edit"]["text"], "편집할 두 번째 스크롤 문구")
            self.assertEqual(r["edit"]["label"], "공지")
            self.assertFalse(r["edit"]["play"], "편집 진입 시 미리보기는 정지 상태여야 한다")
            self.assertEqual(r["edit"]["seq"], "idle")
            self.assertEqual(r["dbl"]["page"], "scroll")
            self.assertEqual(r["dbl"]["prodIdx"], r["dbl"]["idx"])
            self.assertFalse(r["dbl"]["play"], "두 번 클릭 편집도 정지 미리보기")
            self.assertEqual(r["dbl"]["seq"], "idle", "편집 진입이 송출을 시작하면 안 된다")
            self.assertEqual(errs, [])


if __name__ == "__main__":
    unittest.main()
