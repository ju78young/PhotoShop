"""LiveCG Studio v1.8.5 — ↔ 스크롤 편집 중 정지 미리보기 · [✔ 확인] 재생 · 추가/수정 UX · 로고송출 스크롤 목록 · 누끼 서브탭 E2E.

검증 항목
  1. ↔ 스크롤 탭 미리보기 — 편집 중에는 정지(문구 첫머리 표시)이고, 입력을 바꿔도 저절로 흐르지 않는다.
     [✔ 확인]을 누르면 (새 스크롤이면 목록에 추가하고) 반복 횟수만큼 재생한 뒤 다시 정지한다.
     재생 중에 입력을 바꾸면 즉시 정지한다. 실제 송출(state.scrollSeq)과는 분리되어 있다.
  2. ＋ 새 스크롤 추가 — 편집 중이던 항목은 바뀐 내용을 먼저 저장하고 새 작성칸을 연다(내용이 지워지지 않는다).
  3. 템플릿 클릭이 입력한 라벨·문구를 지우지 않는다(템플릿 기본 샘플일 때만 바꾼다).
  4. '수정 → 새 페이지로 목록 추가' — 수정하던 항목에 먼저 저장되고 새 페이지에도 같은 내용이 들어간다.
     제작 목록의 다른 항목(workEditing)이 남아 [수정 저장]이 엉뚱한 곳으로 새지 않는다.
  5. 🏷️ 로고송출 탭 — [📋 스크롤 목록 보고 선택] → 제목·본문 미리보기·라벨/속도가 보이는 목록에서 선택 → ▶ 스크롤 ON
     → 2회 자동 OFF·중복 방지(v1.8.2) 그대로, v1.8.4 부드러움(rAF) 그대로.
  6. ✂ 누끼·변환 — 상단 탭에서 빠지고 🎉 예능자막 탭 안쪽 서브탭으로 들어갔다(상위 탭은 예능자막이 켜짐, activePage()='cut').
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
    td = tempfile.mkdtemp(prefix="ps185_")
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


# ↔ 스크롤 탭 미리보기 캔버스 — 하단 띠 영역(문구가 그려지는 곳)의 서명
_BAND_SIG_JS = """
const bandSig=()=>{const cv=document.getElementById('cvScroll');const d=cv.getContext('2d').getImageData(0,980,1920,100).data;
  let s=0;for(let i=0;i<d.length;i+=53)s=(s*31+d[i])>>>0;return s;};
const bandBright=()=>{const cv=document.getElementById('cvScroll');const d=cv.getContext('2d').getImageData(0,980,1920,100).data;
  let n=0;for(let i=0;i<d.length;i+=4){if(d[i]+d[i+1]+d[i+2]>420&&d[i+3]>200)n++;}return n;};
const firstTextX=()=>{const cv=document.getElementById('cvScroll');const x=cv.getContext('2d');
  const {B}=scrollMetricsFor(prodScrollPreview());const y=Math.round(B.y+B.bandH/2);
  const row=x.getImageData(0,y,1920,1).data;let min=0;
  for(let px=Math.round(B.labW)+6;px<1920;px++){const i=px*4;if(row[i]+row[i+1]+row[i+2]>420&&row[i+3]>200){min=px;break;}}
  return {labW:B.labW,minX:min,y};};
"""


class TestV185ScrollStaticTokens(unittest.TestCase):
    """정적 확인 — 새 UI 요소·함수 이름과 옛 탭 제거."""

    def test_scroll_and_logo_and_subtab_tokens(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        js = "".join((ROOT / "static" / "js" / n).read_text(encoding="utf-8")
                     for n in ("core.js", "editor.js", "broadcast.js", "scroll.js", "logo.js", "boot.js"))
        for token in ['id="btnScrollNew"', 'id="btnScrollConfirm"', 'id="scrollEditState"', 'id="scrollEditTarget"',
                      'id="scrollEditTarget"', '＋ 새 스크롤 추가', '✔ 확인',
                      'id="btnLogoScrollPick"', 'id="logoScrollSelInfo"', 'id="logoScrollPicker"',
                      'id="lspScrollOn"', 'id="lspClose"', 'id="logoScrollList"',
                      'data-funsub="edit"', 'data-funsub="cut"', 'id="page-cut"', 'id="page-fun"',
                      'id="btnNewsScrollScene"', 'id="btnScrollUpdate"', '새 페이지로 목록 추가', '목록 항목 수정 저장']:
            self.assertIn(token, html)
        for fn in ["function scrollConfirm", "function scrollNewStart", "function scrollPreviewStart",
                   "function scrollPreviewStop", "function scrollProdFieldChanged", "function updateScrollEditUI",
                   "function scrollEditingTarget", "function scrollSaveTarget", "function scrollFormFields",
                   "function openLogoScrollPicker", "function closeLogoScrollPicker", "function syncFunSubTabs",
                   "function initFunSubTabs", "function logoScrollSummaryOf"]:
            self.assertIn(fn, js)
        # v1.8.4 부드러움 개선(미리보기 rAF·프레임 페이싱)은 그대로 남아 있다
        for keep in ["scrollPreviewRafLoop", "cgFramePump", "CG_FRAME_MIN_MS", "previewSmoothMode",
                     "scrollSeqPlay", "logoScrollStart", "scrollLogoFinishOut"]:
            self.assertIn(keep, js)
        nav0 = html.index('<nav id="tabs">')
        nav1 = html.index("</nav>", nav0)
        nav = html[nav0:nav1]
        self.assertNotIn('data-page="cut"', nav)
        self.assertIn('data-page="fun"', nav)
        self.assertIn('data-page="scroll"', nav)

    def test_version_185(self):
        self.assertEqual(server.VERSION, "1.8.6")


class TestV185ScrollEditPauseBrowser(unittest.TestCase):

    def test_01_edit_preview_is_static_until_confirm(self):
        """편집 중에는 미리보기가 흐르지 않는다 — 첫머리 정지 표시 · 입력을 바꿔도 정지 유지 · 송출과 분리."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              """ + _BAND_SIG_JS + """
              openPage('scroll'); await wait(400);
              const play0=!!state.scrollPreviewPlay, seq0=state.scrollSeq.phase;
              const st=document.getElementById('scrollEditState').textContent;
              const cf=document.getElementById('btnScrollConfirm').textContent;
              const s1=bandSig(); await wait(500); const s2=bandSig();
              const pos=firstTextX(); const bright0=bandBright();
              // 문구를 고치면 정지 미리보기만 바뀐다 — 흐르지 않는다
              const ta=document.getElementById('nsText');
              ta.value='편집 중에는 멈춰 있어야 합니다'; ta.dispatchEvent(new Event('input',{bubbles:true}));
              await wait(120); const s3=bandSig(); await wait(450); const s4=bandSig();
              const bright1=bandBright();
              const playAfterEdit=!!state.scrollPreviewPlay;
              const seqAfterEdit=state.scrollSeq.phase, pgm=state.cgPgm;
              return {play0,seq0,st,cf,s1,s2,s3,s4,pos,bright0,bright1,playAfterEdit,seqAfterEdit,pgm,
                      target:document.getElementById('scrollEditTarget').dataset.mode};
            }""")
            self.assertFalse(r["play0"])
            self.assertEqual(r["seq0"], "idle")
            self.assertIn("정지", r["st"])
            self.assertIn("확인", r["cf"])
            self.assertEqual(r["s1"], r["s2"], "편집 중 미리보기가 저절로 흐르면 안 된다")
            self.assertNotEqual(r["s1"], r["s3"], "문구를 고치면 정지 미리보기가 새 내용으로 그려져야 한다")
            self.assertEqual(r["s3"], r["s4"], "입력을 고친 뒤에도 미리보기는 정지 상태")
            self.assertFalse(r["playAfterEdit"])
            self.assertEqual(r["seqAfterEdit"], "idle", "실제 스크롤 송출 시퀀스는 건드리지 않는다")
            self.assertEqual(r["pgm"], -1)
            # 문구가 라벨 오른쪽 '첫머리'에서 시작해 정지 표시된다
            self.assertGreater(r["bright0"], 200, "정지 미리보기에 문구가 보여야 한다")
            self.assertLessEqual(r["pos"]["minX"], r["pos"]["labW"] + 70, r)
            self.assertGreaterEqual(r["pos"]["minX"], r["pos"]["labW"] + 10, r)
            self.assertEqual(r["target"], "new")
            self.assertEqual(errs, [])

    def test_02_confirm_saves_and_plays_then_edit_stops_and_auto_finish(self):
        """[✔ 확인] → 새 스크롤 저장 + 미리보기 재생 · 재생 중 편집하면 정지 · 다시 확인은 수정 저장 · 끝나면 정지로 복귀."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              """ + _BAND_SIG_JS + """
              openPage('scroll'); await wait(350);
              const nsLabel=document.getElementById('nsLabel'), ta=document.getElementById('nsText');
              nsLabel.value='속보'; nsLabel.dispatchEvent(new Event('input',{bubbles:true}));
              ta.value='확인을 누르면 흐르는 스크롤 문구입니다'; ta.dispatchEvent(new Event('input',{bubbles:true}));
              document.getElementById('scRepeat').value='3';
              document.getElementById('scRepeat').dispatchEvent(new Event('input',{bubbles:true}));
              const n0=state.scenes.length;
              document.getElementById('btnScrollConfirm').click(); await wait(120);
              const last=state.scenes[state.scenes.length-1];
              const added={n:state.scenes.length, type:last.type, label:last.fields.scLabel, text:last.fields.ovTickerText,
                repeat:last.fields.scRepeat, play:!!state.scrollPreviewPlay, reps:state.scrollPreviewPlay&&state.scrollPreviewPlay.repeats,
                prod:state.prodEditing, st:document.getElementById('scrollEditState').textContent,
                cf:document.getElementById('btnScrollConfirm').textContent,
                seq:state.scrollSeq.phase};
              const a=bandSig(); await wait(260); const b=bandSig();
              // 재생 중에 문구를 고치면 즉시 정지하고 정지 미리보기로
              ta.value='재생 중에 고치면 바로 멈춥니다'; ta.dispatchEvent(new Event('input',{bubbles:true}));
              await wait(80);
              const stopped={play:!!state.scrollPreviewPlay, st:document.getElementById('scrollEditState').textContent};
              const c=bandSig(); await wait(300); const d=bandSig();
              // 다시 확인 — 새로 추가하지 않고 그 항목을 수정 저장 + 다시 재생
              document.getElementById('btnScrollConfirm').click(); await wait(120);
              const upd={n:state.scenes.length, text:state.scenes[state.scenes.length-1].fields.ovTickerText,
                play:!!state.scrollPreviewPlay};
              const e=bandSig(); await wait(260); const f=bandSig();
              // 재생 중에 다시 누르면 정지
              document.getElementById('btnScrollConfirm').click(); await wait(80);
              const stopped2={play:!!state.scrollPreviewPlay, cf:document.getElementById('btnScrollConfirm').textContent};
              // 반복이 끝난 시각으로 돌리면 재생이 끝나고 정지 상태로 복귀
              state.scrollPreviewPlay={startedAt:Date.now()-999999, repeats:3};
              drawScrollPreview(); await wait(60);
              const done={play:!!state.scrollPreviewPlay, st:document.getElementById('scrollEditState').textContent};
              return {n0,added,moved:a!==b,stopped,stillStopped:c===d,upd,movedAgain:e!==f,stopped2,done,
                      seq:state.scrollSeq.phase};
            }""")
            self.assertEqual(r["added"]["n"], r["n0"] + 1)
            self.assertEqual(r["added"]["type"], "scroll")
            self.assertEqual(r["added"]["label"], "속보")
            self.assertEqual(r["added"]["text"], "확인을 누르면 흐르는 스크롤 문구입니다")
            self.assertEqual(r["added"]["repeat"], "3")
            self.assertTrue(r["added"]["play"])
            self.assertEqual(r["added"]["reps"], 3)
            self.assertEqual(r["added"]["prod"], {"index": r["n0"], "type": "scroll"})
            self.assertIn("재생", r["added"]["st"])
            self.assertIn("정지", r["added"]["cf"])
            self.assertEqual(r["added"]["seq"], "idle", "편집 미리보기는 실제 송출 시퀀스를 건드리지 않는다")
            self.assertTrue(r["moved"], "확인 후에는 미리보기가 흘러야 한다")
            self.assertFalse(r["stopped"]["play"], "재생 중 입력하면 미리보기가 정지해야 한다")
            self.assertIn("정지", r["stopped"]["st"])
            self.assertTrue(r["stillStopped"])
            self.assertEqual(r["upd"]["n"], r["n0"] + 1, "수정 저장은 새로 추가하지 않는다")
            self.assertEqual(r["upd"]["text"], "재생 중에 고치면 바로 멈춥니다")
            self.assertTrue(r["upd"]["play"])
            self.assertTrue(r["movedAgain"])
            self.assertFalse(r["stopped2"]["play"])
            self.assertFalse(r["done"]["play"], "반복이 끝나면 정지 상태로 돌아온다")
            self.assertIn("정지", r["done"]["st"])
            self.assertEqual(r["seq"], "idle")
            self.assertEqual(errs, [])

    def test_03_new_scroll_button_autosaves_current_edit_and_opens_blank_editor(self):
        """＋ 새 스크롤 추가 — 편집 중이던 항목의 바뀐 내용을 먼저 저장하고 새 작성칸을 연다(지워지지 않는다)."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('scroll'); await wait(350);
              const idx=state.scenes.findIndex(s=>s.type==='scroll');
              document.querySelector('#scrollSceneList .prow[data-i="'+idx+'"]').click();
              await wait(200);
              const loadedMode=document.getElementById('scrollEditTarget').dataset.mode;
              const ta=document.getElementById('nsText'), lb=document.getElementById('nsLabel');
              ta.value='새 스크롤 누르기 전에 고친 문구'; ta.dispatchEvent(new Event('input',{bubbles:true}));
              lb.value='공지'; lb.dispatchEvent(new Event('input',{bubbles:true}));
              const n0=state.scenes.length;
              document.getElementById('btnScrollNew').click(); await wait(200);
              const after={prod:state.prodEditing, mode:document.getElementById('scrollEditTarget').dataset.mode,
                savedText:state.scenes[idx].fields.ovTickerText, savedLabel:state.scenes[idx].fields.scLabel,
                formText:ta.value, formLabel:lb.value, n:state.scenes.length, play:!!state.scrollPreviewPlay};
              // 새 작성칸에 새 문구를 입력하고 확인 → 새 페이지 추가 + 재생
              lb.value='긴급'; lb.dispatchEvent(new Event('input',{bubbles:true}));
              ta.value='두 번째로 새로 만든 스크롤'; ta.dispatchEvent(new Event('input',{bubbles:true}));
              document.getElementById('btnScrollConfirm').click(); await wait(200);
              const last=state.scenes[state.scenes.length-1];
              const made={n:state.scenes.length, label:last.fields.scLabel, text:last.fields.ovTickerText,
                orig:state.scenes[idx].fields.ovTickerText, origLabel:state.scenes[idx].fields.scLabel,
                play:!!state.scrollPreviewPlay, prod:state.prodEditing};
              return {loadedMode,n0,after,made};
            }""")
            self.assertEqual(r["loadedMode"], "edit")
            self.assertIsNone(r["after"]["prod"])
            self.assertEqual(r["after"]["mode"], "new")
            self.assertEqual(r["after"]["savedText"], "새 스크롤 누르기 전에 고친 문구", "편집 중이던 항목이 먼저 저장되어야 한다")
            self.assertEqual(r["after"]["savedLabel"], "공지")
            self.assertEqual(r["after"]["formText"], "UBC 울산방송입니다. 시청해 주셔서 감사합니다.", "새 작성칸은 템플릿 기본 문구로 시작")
            self.assertEqual(r["after"]["n"], r["n0"])
            self.assertFalse(r["after"]["play"])
            self.assertEqual(r["made"]["n"], r["n0"] + 1)
            self.assertEqual(r["made"]["label"], "긴급")
            self.assertEqual(r["made"]["text"], "두 번째로 새로 만든 스크롤")
            self.assertEqual(r["made"]["orig"], "새 스크롤 누르기 전에 고친 문구")
            self.assertEqual(r["made"]["origLabel"], "공지")
            self.assertTrue(r["made"]["play"])
            self.assertEqual(r["made"]["prod"], {"index": r["n0"], "type": "scroll"})
            self.assertEqual(errs, [])

    def test_04_template_click_keeps_typed_text_and_label(self):
        """템플릿 클릭은 스타일만 바꾸고 입력한 문구·라벨은 지우지 않는다(기본 샘플일 때만 템플릿 문구로 교체)."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('scroll'); await wait(350);
              const ta=document.getElementById('nsText'), lb=document.getElementById('nsLabel');
              ta.value='내가 직접 쓴 맞춤 문구'; ta.dispatchEvent(new Event('input',{bubbles:true}));
              lb.value='공지'; lb.dispatchEvent(new Event('input',{bubbles:true}));
              document.querySelector('#newsScrollTpl button[data-tpl="scroll_breaking"]').click();
              await wait(150);
              const kept={text:ta.value, label:lb.value, bg:document.getElementById('nsBg').value,
                accent:document.getElementById('nsAccent').value, speed:document.getElementById('nsSpeed').value,
                size:document.getElementById('nsSize').value, tpl:state.scrollTpl,
                play:!!state.scrollPreviewPlay};
              // 기본 샘플 그대로면 템플릿 문구로 바뀐다
              ta.value='UBC 울산방송입니다. 시청해 주셔서 감사합니다.';
              lb.value='UBC';
              document.querySelector('#newsScrollTpl button[data-tpl="scroll_breaking"]').click();
              await wait(120);
              const replaced={text:ta.value, label:lb.value};
              // 새 페이지로 추가해도 방금 쓴 문구가 그대로 들어간다
              ta.value='템플릿 바꾼 뒤 다시 쓴 문구'; ta.dispatchEvent(new Event('input',{bubbles:true}));
              const n0=state.scenes.length;
              document.getElementById('btnNewsScrollScene').click(); await wait(200);
              const last=state.scenes[state.scenes.length-1];
              const added={n:state.scenes.length, text:last.fields.ovTickerText, bg:last.fields.scBg, tpl:last.tpl};
              return {kept, replaced, added, n0};
            }""")
            self.assertEqual(r["kept"]["text"], "내가 직접 쓴 맞춤 문구")
            self.assertEqual(r["kept"]["label"], "공지")
            self.assertEqual(r["kept"]["bg"], "#c81e1e")
            self.assertEqual(r["kept"]["accent"], "#7a0f09")
            self.assertEqual(r["kept"]["speed"], "8")
            self.assertEqual(r["kept"]["size"], "60")
            self.assertEqual(r["kept"]["tpl"], "scroll_breaking")
            self.assertFalse(r["kept"]["play"])
            self.assertEqual(r["replaced"]["label"], "속보")
            self.assertIn("긴급 뉴스", r["replaced"]["text"])
            self.assertEqual(r["added"]["n"], r["n0"] + 1)
            self.assertEqual(r["added"]["text"], "템플릿 바꾼 뒤 다시 쓴 문구")
            self.assertEqual(r["added"]["tpl"], "scroll_breaking")
            self.assertEqual(r["added"]["bg"], "#c81e1e")
            self.assertEqual(errs, [])

    def test_05_edit_then_add_page_keeps_edits_and_never_leaks_to_wrong_item(self):
        """'수정하고 새 페이지로 목록 추가' — 수정하던 항목에 먼저 저장 + 새 페이지에도 복사.
        제작 목록의 다른 항목(workEditing)이 남아 있어도 [수정 저장]이 엉뚱한 곳으로 새지 않는다."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('scroll'); await wait(350);
              const idx=state.scenes.findIndex(s=>s.type==='scroll');
              document.querySelector('#scrollSceneList .prow[data-i="'+idx+'"]').click(); await wait(200);
              const ta=document.getElementById('nsText');
              ta.value='수정후 새페이지 확인 문구'; ta.dispatchEvent(new Event('input',{bubbles:true}));
              const n0=state.scenes.length;
              document.getElementById('btnNewsScrollScene').click(); await wait(250);
              const last=state.scenes[state.scenes.length-1];
              const afterAdd={n:state.scenes.length, orig:state.scenes[idx].fields.ovTickerText,
                copy:last.fields.ovTickerText, newId:last.id!==state.scenes[idx].id,
                prod:state.prodEditing, work:state.workEditing, play:!!state.scrollPreviewPlay};
              // --- 제작 목록에 있던 스크롤 초안(workEditing)이 남아 있는 경우 ---
              const list=workListOf('news');
              const draft={id:newSceneId(),type:'scroll',tpl:'scroll_lower',
                fields:Object.assign({},scrollFieldsFromTemplate(SCROLL_TEMPLATES[0]),{ovTickerText:'제작 초안 문구'})};
              list.push(draft); saveWorkList('news');
              loadWorkItem('news',list.length-1); await wait(220);
              const weSet=state.workEditing&&state.workEditing.kind;
              // 방송송출 목록의 스크롤을 불러오면 workEditing 은 해제되어야 한다
              document.querySelector('#scrollSceneList .prow[data-i="'+idx+'"]').click(); await wait(220);
              const weAfterLoad=state.workEditing;
              ta.value='불러온 항목을 고친 문구'; ta.dispatchEvent(new Event('input',{bubbles:true}));
              document.getElementById('btnScrollUpdate').click(); await wait(200);
              const saved={scenes:state.scenes[idx].fields.ovTickerText,
                draft:workListOf('news')[list.length-1].fields.ovTickerText};
              // 초안을 다시 불러온 뒤 '새 페이지로 목록 추가' → workEditing 해제 · 새 페이지 · 이어서 수정 저장은 그 새 페이지로
              loadWorkItem('news',list.length-1); await wait(220);
              document.getElementById('btnNewsScrollScene').click(); await wait(250);
              const ni=state.scenes.length-1;
              const fromDraft={n:state.scenes.length, workCleared:state.workEditing===null,
                text:state.scenes[ni].fields.ovTickerText, prod:state.prodEditing};
              ta.value='새 페이지에서 다시 고친 문구'; ta.dispatchEvent(new Event('input',{bubbles:true}));
              document.getElementById('btnScrollUpdate').click(); await wait(200);
              const savedToNew={newItem:state.scenes[ni].fields.ovTickerText,
                draft:workListOf('news')[list.length-1].fields.ovTickerText,
                orig:state.scenes[idx].fields.ovTickerText};
              return {n0,idx,afterAdd,weSet,weAfterLoad,saved,fromDraft,savedToNew};
            }""")
            self.assertEqual(r["afterAdd"]["n"], r["n0"] + 1)
            self.assertEqual(r["afterAdd"]["orig"], "수정후 새페이지 확인 문구", "수정하던 항목에 먼저 저장되어야 한다")
            self.assertEqual(r["afterAdd"]["copy"], "수정후 새페이지 확인 문구")
            self.assertTrue(r["afterAdd"]["newId"])
            self.assertEqual(r["afterAdd"]["prod"], {"index": r["n0"], "type": "scroll"})
            self.assertFalse(r["afterAdd"]["play"])
            self.assertEqual(r["weSet"], "news")
            self.assertIsNone(r["weAfterLoad"], "방송송출 항목을 불러오면 제작 초안 링크는 해제")
            self.assertEqual(r["saved"]["scenes"], "불러온 항목을 고친 문구")
            self.assertEqual(r["saved"]["draft"], "제작 초안 문구", "엉뚱한 제작 초안이 덮어써지면 안 된다")
            self.assertEqual(r["fromDraft"]["n"], r["n0"] + 2)
            self.assertTrue(r["fromDraft"]["workCleared"])
            self.assertEqual(r["fromDraft"]["text"], "제작 초안 문구")
            self.assertEqual(r["fromDraft"]["prod"], {"index": r["n0"] + 1, "type": "scroll"})
            self.assertEqual(r["savedToNew"]["newItem"], "새 페이지에서 다시 고친 문구")
            self.assertEqual(r["savedToNew"]["draft"], "제작 초안 문구")
            self.assertEqual(r["savedToNew"]["orig"], "불러온 항목을 고친 문구")
            self.assertEqual(errs, [])

    def test_06_logo_scroll_picker_list_preview_select_and_on_auto_off(self):
        """로고송출 탭 — [📋 스크롤 목록 보고 선택] → 제목·본문 미리보기 목록 → 클릭 선택 → ▶ 스크롤 ON → 2회 후 자동 OFF."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('scroll'); await wait(300);
              const lb=document.getElementById('nsLabel'), ta=document.getElementById('nsText');
              lb.value='속보'; lb.dispatchEvent(new Event('input',{bubbles:true}));
              ta.value='로고송출 목록 미리보기에서 고를 스크롤 — 본문이 여러 줄이라도 충분히 보여야 합니다. 첫째 줄 제목\\n둘째 줄 내용도 함께 보입니다';
              ta.dispatchEvent(new Event('input',{bubbles:true}));
              document.getElementById('scRepeat').value='2';
              document.getElementById('btnNewsScrollScene').click(); await wait(220);
              openPage('logo'); await wait(350);
              const panelBtn=document.getElementById('btnLogoScrollPick');
              const before={pickText:panelBtn.textContent, modalHidden:document.getElementById('logoScrollPicker').hidden};
              panelBtn.click(); await wait(150);
              const modal=document.getElementById('logoScrollPicker');
              const rows=[...document.querySelectorAll('#logoScrollList .ls-row')];
              const myRow=rows.find(r=>r.querySelector('.ls-body').textContent.includes('로고송출 목록 미리보기'));
              const info={open:!modal.hidden, rows:rows.length, hasNew:!!myRow,
                title:myRow?myRow.querySelector('.ls-text').textContent:'',
                body:myRow?myRow.querySelector('.ls-body').textContent:'',
                meta:myRow?myRow.querySelector('.ls-meta').textContent:'',
                rep:myRow?myRow.querySelector('.ls-rep').textContent:''};
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[];
              const it=addLogoItem(makeLogoDataUrl(80,40,(x,w,h)=>{x.fillStyle='#ff0000';x.fillRect(0,0,w,h);}),'테스트로고',{x:1400,y:80,w:300,h:150,duration:0});
              state.logoPgmId=it.id; state.logoMaster=true; state.logoPlay.playing=false;
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.outputState='off';
              // 아무 행도 아닌 목록 안쪽을 눌러도 선택은 유지 — 행 클릭으로 선택
              myRow.click(); await wait(80);
              const sel={selId:state.logoScrollSel, onClass:myRow.classList.contains('on-sel'),
                lspSel:document.getElementById('lspSelInfo').textContent,
                summary:document.getElementById('logoScrollSelInfo').textContent,
                modalOpen:!modal.hidden};
              document.getElementById('lspScrollOn').click(); await wait(160);
              /* v1.8.6: 선택창 버튼은 '선택만' — 닫히기만 하고 송출되지 않는다 */
              const picked={phase:state.scrollSeq.phase, modalHidden:document.getElementById('logoScrollPicker').hidden,
                selId:state.logoScrollSel, btn:document.getElementById('btnLogoScrollOn').textContent};
              document.getElementById('btnLogoScrollOn').click(); await wait(180);
              const on={phase:state.scrollSeq.phase, origin:state.scrollSeq.origin, same:state.scrollSeq.sceneId===state.logoScrollSel,
                repeats:state.scrollSeq.repeats, modalHidden:document.getElementById('logoScrollPicker').hidden,
                btn:document.getElementById('btnLogoScrollOn').textContent,
                onair:document.getElementById('btnLogoScrollOn').classList.contains('onair'),
                raf:state.scrollPreviewRaf>0, status:document.getElementById('logoScrollStatus').textContent};
              // 중복 방지 — 재생 중 같은 스크롤을 다시 켜도 startedAt 그대로
              const started0=state.scrollSeq.startedAt;
              logoScrollStart(state.logoScrollSel); await wait(60);
              const dup={startedSame:state.scrollSeq.startedAt===started0, phase:state.scrollSeq.phase};
              // 2회 반복 끝 → 자동 OFF·idle (v1.8.2 그대로)
              state.scrollSeq.startedAt=Date.now()-9999999; scrollSeqTick(Date.now()); await wait(200);
              const off={phase:state.scrollSeq.phase, sceneId:state.scrollSeq.sceneId,
                btn:document.getElementById('btnLogoScrollOn').textContent, origin:state.scrollSeq.origin||null};
              // 선택한 스크롤 없이 다시 열기 — 모달 닫기 버튼
              document.getElementById('btnLogoScrollPick').click(); await wait(100);
              document.getElementById('lspClose').click(); await wait(60);
              const closed=modal.hidden;
              return {before,info,sel,picked,on,dup,off,closed};
            }""")
            self.assertEqual(r["before"]["modalHidden"], True)
            self.assertIn("스크롤 목록", r["before"]["pickText"])
            self.assertTrue(r["info"]["open"])
            self.assertGreaterEqual(r["info"]["rows"], 2)
            self.assertTrue(r["info"]["hasNew"])
            self.assertIn("로고송출 목록 미리보기에서 고를 스크롤", r["info"]["title"])
            self.assertIn("둘째 줄 내용도 함께 보입니다", r["info"]["body"], "본문 전체(여러 줄)가 목록에 보여야 한다")
            self.assertIn("라벨 속보", r["info"]["meta"])
            self.assertIn("속도", r["info"]["meta"])
            self.assertEqual(r["info"]["rep"], "2회")
            self.assertEqual(r["sel"]["onClass"], True)
            self.assertIn("선택:", r["sel"]["lspSel"])
            self.assertIn("로고송출 목록 미리보기", r["sel"]["summary"])
            self.assertTrue(r["sel"]["modalOpen"])
            self.assertEqual(r["picked"]["phase"], "idle", "선택창에서는 선택만 하고 송출하지 않는다")
            self.assertTrue(r["picked"]["modalHidden"])
            self.assertEqual(r["picked"]["selId"], r["sel"]["selId"])
            self.assertEqual(r["picked"]["btn"], "▶ 스크롤 ON")
            self.assertEqual(r["on"]["phase"], "playing")
            self.assertEqual(r["on"]["origin"], "logo")
            self.assertTrue(r["on"]["same"])
            self.assertEqual(r["on"]["repeats"], 2)
            self.assertTrue(r["on"]["modalHidden"], "선택창이 닫힌 뒤 송출 화면을 본다")
            self.assertIn("OFF", r["on"]["btn"])
            self.assertTrue(r["on"]["onair"])
            self.assertTrue(r["on"]["raf"], "v1.8.4 rAF 미리보기 루프 유지")
            self.assertIn("1/2회", r["on"]["status"])
            self.assertTrue(r["dup"]["startedSame"], "재생 중 같은 스크롤 중복 시작 방지")
            self.assertEqual(r["off"]["phase"], "idle")
            self.assertIsNone(r["off"]["sceneId"])
            self.assertEqual(r["off"]["btn"], "▶ 스크롤 ON")
            self.assertTrue(r["closed"])
            self.assertEqual(errs, [])

    def test_07_cut_is_subtab_inside_fun(self):
        """✂ 누끼·변환은 상단 탭에서 빠지고 예능자막 안쪽 서브탭으로 — 기능·ID·activePage 유지."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const tabs=[...document.querySelectorAll('#tabs button')].map(b=>b.dataset.page+':'+b.textContent.trim());
              openPage('fun'); await wait(300);
              const funOn={fun:document.getElementById('page-fun').classList.contains('on'),
                tab:document.querySelector('#tabs button.on').dataset.page,
                subCutVisible:document.getElementById('page-fun').querySelector('[data-funsub="cut"]').getBoundingClientRect().width>0,
                active:activePage(), editOn:document.getElementById('page-fun').querySelector('[data-funsub="edit"]').classList.contains('on')};
              document.getElementById('page-fun').querySelector('[data-funsub="cut"]').click(); await wait(300);
              const cutOn={cut:document.getElementById('page-cut').classList.contains('on'),
                fun:document.getElementById('page-fun').classList.contains('on'),
                tab:document.querySelector('#tabs button.on').dataset.page, active:activePage(),
                drop:!!document.getElementById('dropCut')&&document.getElementById('dropCut').getBoundingClientRect().height>20,
                sendFun:!!document.getElementById('btnSendToFun'), cv:document.getElementById('cvCut').getBoundingClientRect().width>100,
                cutSubOn:document.getElementById('page-cut').querySelector('[data-funsub="cut"]').classList.contains('on')};
              document.getElementById('page-cut').querySelector('[data-funsub="edit"]').click(); await wait(250);
              const back={fun:document.getElementById('page-fun').classList.contains('on'),
                cut:document.getElementById('page-cut').classList.contains('on'), active:activePage()};
              // openPage('cut') 로도 같은 화면(기존 코드·단축 흐름 호환)
              openPage('cut'); await wait(200);
              const viaOpen={cut:document.getElementById('page-cut').classList.contains('on'), active:activePage(),
                tab:document.querySelector('#tabs button.on').dataset.page};
              // 여권사진 → 뒤로 버튼은 누끼·변환(예능자막 서브탭)으로 돌아온다
              showPage('passport'); await wait(150); document.getElementById('btnBackCut').click(); await wait(200);
              const backCut={cut:document.getElementById('page-cut').classList.contains('on'), active:activePage()};
              return {tabs,funOn,cutOn,back,viaOpen,backCut};
            }""")
            self.assertEqual([t.split(":")[0] for t in r["tabs"]],
                             ["broadcast", "logo", "news", "fun", "scroll", "thumb", "settings"])
            self.assertFalse(any("누끼" in t for t in r["tabs"]), "상단 탭에 누끼가 없어야 한다")
            self.assertTrue(r["funOn"]["fun"])
            self.assertEqual(r["funOn"]["tab"], "fun")
            self.assertTrue(r["funOn"]["subCutVisible"], "예능자막 안에 ✂ 누끼·변환 서브탭 버튼이 보인다")
            self.assertEqual(r["funOn"]["active"], "fun")
            self.assertTrue(r["cutOn"]["cut"])
            self.assertFalse(r["cutOn"]["fun"])
            self.assertEqual(r["cutOn"]["tab"], "fun", "상위 탭 표시는 예능자막")
            self.assertEqual(r["cutOn"]["active"], "cut")
            self.assertTrue(r["cutOn"]["drop"])
            self.assertTrue(r["cutOn"]["sendFun"])
            self.assertTrue(r["cutOn"]["cv"])
            self.assertTrue(r["cutOn"]["cutSubOn"])
            self.assertTrue(r["back"]["fun"])
            self.assertFalse(r["back"]["cut"])
            self.assertEqual(r["back"]["active"], "fun")
            self.assertTrue(r["viaOpen"]["cut"])
            self.assertEqual(r["viaOpen"]["active"], "cut")
            self.assertEqual(r["viaOpen"]["tab"], "fun")
            self.assertTrue(r["backCut"]["cut"])
            self.assertEqual(r["backCut"]["active"], "cut")
            self.assertEqual(errs, [])


if __name__ == "__main__":
    unittest.main()
