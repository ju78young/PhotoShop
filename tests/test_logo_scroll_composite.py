"""LiveCG Studio v1.8.2 — 로고송출 중 스크롤 합성 + 🏷️ 로고송출 탭 [📜 스크롤 송출] E2E.

실제 서버 + 헤드리스 Chromium 페이지로 확인한다.
  1) ↔ 스크롤 탭에서 만든 스크롤 장면이 🏷️ 로고송출 탭 [📜 스크롤 송출] 목록에 그대로 보인다
  2) 선택 → [▶ 스크롤 ON] → 로고 출력(composeLogoOutput)·PGM 미리보기 하단 띠에 스크롤이 실제로 그려지고,
     버튼이 [■ 스크롤 OFF (정지)]로 바뀌며 상태가 '재생 1/2회'로 표시된다
  3) 로고 출력 프레임(/api/logo-out/frame)이 스크롤 재생 중 계속(애니메이션) 갱신되고, 프레임 안에 띠가 찍힌다
  4) 2회 반복이 끝나면 자동으로 빠져 idle 이 되고 버튼이 [▶ 스크롤 ON]으로 돌아오며, 로고 출력·PGM 미리보기에서
     띠 픽셀이 사라진다
  5) 재생 중 [■ 스크롤 OFF (정지)] 를 누르면 즉시 중단·제거된다
  6) CasparCG 모드에서는 로고 레이어(30)에 스크롤을 합성하지 않고(중복 송출 방지) PGM 미리보기에는 보인다
  7) 자체 엔진에서 방송송출(CG)이 같은 스크롤 장면을 내보내는 중이면 LOGO_OUT 에는 겹쳐 그리지 않는다
  8) 회귀: 📡 방송송출 탭의 스크롤 TAKE → Space 재생 → 자동 아웃(out) 흐름은 그대로다
"""
import contextlib
import os
from pathlib import Path
import shutil
import tempfile
import threading
import time
import unittest
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
import sys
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
    td = tempfile.mkdtemp(prefix="ps182_")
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


# 페이지 안에서 로고 출력 프레임 전송을 가로채 개수·마지막 프레임 하단 띠 알파를 잰다.
_LOGO_FRAME_WRAP = """
const __realFetch=window.fetch.bind(window);
window.__lgFrames={n:0, bandAlpha:0, lastBandAlpha:0};
window.fetch=async (u,o)=>{
  const s=String(u);
  if(s.startsWith('/api/logo-out/frame')){
    try{
      const buf=o&&o.body;
      if(buf&&buf.byteLength===1920*1080*4){
        const u8=new Uint8Array(buf);
        let a=0;
        for(let y=960;y<1080;y++){const row=y*1920*4;for(let x=0;x<1920;x+=2){if(u8[row+x*4+3]>0)a++;}}
        window.__lgFrames.lastBandAlpha=a;
      }
    }catch(e){}
    window.__lgFrames.n++;
    return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,alive:true,frames:window.__lgFrames.n,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''})});
  }
  if(s.startsWith('/api/logo-out/status'))return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,alive:true,frames:window.__lgFrames.n,error:'',last_error:''})});
  return __realFetch(u,o);
};
"""

_RUNNING_WRAP = """
const __realFetch2=window.fetch.bind(window);
window.fetch=async (u,o)=>{
  const r=await __realFetch2(u,o);
  const s=String(u);
  if(s.startsWith('/api/cg/frame')||s.startsWith('/api/cg/clear')){
    let j={}; try{j=await r.clone().json();}catch(e){}
    j.running=true; j.alive=true;
    if(s.startsWith('/api/cg/frame'))j.ok=true;
    return {ok:true, json:async()=>j};
  }
  return r;
};
"""

# 스크롤 장면 하나를 실제 UI(↔ 스크롤 탭)로 만든다.
_MAKE_SCROLL_JS = """
const wait=ms=>new Promise(r=>setTimeout(r,ms));
openPage('scroll'); await wait(250);
document.getElementById('nsLabel').value='속보';
document.getElementById('nsText').value='로고송출 중에도 이 스크롤 띠가 함께 흘러야 합니다';
document.getElementById('scRepeat').value='2';
document.getElementById('btnNewsScrollScene').click();
await wait(250);
"""

_BAND_STATS_JS = """
const bandStats = (cv, y0)=>{
  const d=cv.getContext('2d').getImageData(0,y0,1920,1080-y0).data;
  let alpha=0, navy=0, bright=0;
  for(let i=0;i<d.length;i+=4){
    if(d[i+3]>0)alpha++;
    if(Math.abs(d[i]-10)<=6&&Math.abs(d[i+1]-26)<=8&&Math.abs(d[i+2]-51)<=10)navy++;
    if(d[i]+d[i+1]+d[i+2]>150&&d[i+3]>0)bright++;
  }
  return {alpha,navy,bright};
};
const outBandStats = (now)=>{
  const g=composeLogoOutput(now);
  return bandStats(g, 960);
};
const pgmBandStats = ()=>{
  drawLogoStage();
  return bandStats(document.getElementById('cvLogoPgm'), 960);
};
"""


class TestLogoScrollComposite(unittest.TestCase):
    def test_scroll_panel_list_select_on_and_auto_off(self):
        """스크롤 탭에서 만든 목록 → 로고송출 탭 선택 → 스크롤 ON → 로고 출력·PGM 합성 → 2회 후 자동 OFF."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              """ + _MAKE_SCROLL_JS + _RUNNING_WRAP + _BAND_STATS_JS + """
              openPage('logo'); await wait(350);
              const sc=state.scenes.find(s=>s.type==='scroll'&&String((s.fields||{}).ovTickerText||'').includes('로고송출 중에도'));
              const panel=document.getElementById('logoScrollPanel');
              const listRows=[...document.querySelectorAll('#logoScrollList .ls-row')];
              const myRow=listRows.find(r=>r.querySelector('.ls-text').textContent.includes('로고송출 중에도'));
              const before={rows:listRows.length, hasNew:!!myRow,
                text:myRow?myRow.querySelector('.ls-text').textContent:'',
                rep:myRow?myRow.querySelector('.ls-rep').textContent:'',
                btn:document.getElementById('btnLogoScrollOn').textContent,
                status:document.getElementById('logoScrollStatus').textContent,
                panelVisible:!!(panel&&panel.getBoundingClientRect().height>20)};
              // 기본 로고 하나를 PGM 으로
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[];
              const mk=()=>makeLogoDataUrl(80,40,(x,w,h)=>{x.fillStyle='#ff0000';x.fillRect(0,0,w,h);});
              const it=addLogoItem(mk(),'테스트로고',{x:1400,y:80,w:300,h:150,duration:0});
              state.logoPgmId=it.id; state.logoMaster=true; state.logoPlay.playing=false;
              state.logoOut.running=true; state.logoOut.onAir=true; state.logoOut.outputState='decklink';
              state.logoOut.sending=false; state.logoOut.toggling=false; state.logoOut.forceAir=false;
              state.logoOut.dirty=false; state.logoOut.fadeUntil=0; state.logoOut.pushRev=0;
              // idle 상태: 로고 출력·PGM 하단 띠 없음
              const idleOut=outBandStats(Date.now());
              const idlePgm=pgmBandStats();
              // 로고 목록에서 방금 만든 스크롤 선택 후 [스크롤 ON]
              myRow.click(); await wait(60);
              document.getElementById('btnLogoScrollOn').click(); await wait(150);
              const onState={phase:state.scrollSeq.phase, origin:state.scrollSeq.origin, sceneId:state.scrollSeq.sceneId,
                repeats:state.scrollSeq.repeats, same:state.scrollSeq.sceneId===sc.id,
                btn:document.getElementById('btnLogoScrollOn').textContent,
                onairClass:document.getElementById('btnLogoScrollOn').classList.contains('onair'),
                status:document.getElementById('logoScrollStatus').textContent,
                animated:logoOutAnimated(), previewAnimated:logoPreviewAnimated()};
              const playOut=outBandStats(Date.now());
              const playPgm=pgmBandStats();
              // 2회 반복이 끝난 시각으로 돌려 자동 아웃
              state.scrollSeq.startedAt=Date.now()-9999999; scrollSeqTick(Date.now());
              await wait(220);
              const offState={phase:state.scrollSeq.phase, sceneId:state.scrollSeq.sceneId,
                btn:document.getElementById('btnLogoScrollOn').textContent,
                onairClass:document.getElementById('btnLogoScrollOn').classList.contains('onair'),
                status:document.getElementById('logoScrollStatus').textContent,
                animated:logoOutAnimated()};
              const offOut=outBandStats(Date.now());
              const offPgm=pgmBandStats();
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.outputState='off';
              return {before, idleOut, idlePgm, onState, playOut, playPgm, offState, offOut, offPgm};
            }""")
            self.assertTrue(r["before"]["panelVisible"])
            self.assertTrue(r["before"]["hasNew"])
            self.assertGreaterEqual(r["before"]["rows"], 2)   # 기본 예시 스크롤 + 방금 만든 스크롤
            self.assertIn("로고송출 중에도", r["before"]["text"])
            self.assertEqual(r["before"]["rep"], "2회")
            self.assertEqual(r["before"]["btn"], "▶ 스크롤 ON")
            self.assertEqual(r["idleOut"]["alpha"], 0)
            self.assertEqual(r["idlePgm"]["navy"], 0)
            # 스크롤 ON 직후
            self.assertEqual(r["onState"]["phase"], "playing")
            self.assertEqual(r["onState"]["origin"], "logo")
            self.assertTrue(r["onState"]["same"])
            self.assertEqual(r["onState"]["repeats"], 2)
            self.assertIn("스크롤 OFF", r["onState"]["btn"])
            self.assertTrue(r["onState"]["onairClass"])
            self.assertIn("1/2회 재생 중", r["onState"]["status"])
            self.assertTrue(r["onState"]["animated"])
            self.assertTrue(r["onState"]["previewAnimated"])
            self.assertGreater(r["playOut"]["alpha"], 100000)       # 로고 출력 하단 띠 (115행×1920 ≈ 220,800)
            self.assertGreater(r["playOut"]["navy"], 50000)         # 띠 배경색(#0a1a33)
            self.assertGreater(r["playPgm"]["navy"], 50000)         # PGM 미리보기에도 띠
            # 2회 완료 → 자동 아웃→idle
            self.assertEqual(r["offState"]["phase"], "idle")
            self.assertIsNone(r["offState"]["sceneId"])
            self.assertEqual(r["offState"]["btn"], "▶ 스크롤 ON")
            self.assertFalse(r["offState"]["onairClass"])
            self.assertNotIn("재생", r["offState"]["status"])
            self.assertFalse(r["offState"]["animated"])
            self.assertEqual(r["offOut"]["alpha"], 0)               # 로고 출력에서 스크롤 띠가 사라졌다
            self.assertEqual(r["offPgm"]["navy"], 0)
            self.assertEqual(errs, [])

    def test_logo_output_frames_animate_with_scroll_and_invalidate(self):
        """스크롤 재생 중 로고 출력 프레임이 계속 갱신되고 프레임 하단에 띠가 찍히며,
        정지하면 깨끗한 프레임이 한 번 더 나간다."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              """ + _MAKE_SCROLL_JS + _LOGO_FRAME_WRAP + _BAND_STATS_JS + """
              openPage('logo'); await wait(350);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[];
              const mk=()=>makeLogoDataUrl(80,40,(x,w,h)=>{x.fillStyle='#ff0000';x.fillRect(0,0,w,h);});
              const it=addLogoItem(mk(),'테스트로고',{x:1400,y:80,w:300,h:150,duration:0});
              state.logoPgmId=it.id; state.logoMaster=true; state.logoPlay.playing=false;
              state.logoOut.running=true; state.logoOut.onAir=true; state.logoOut.outputState='decklink';
              state.logoOut.sending=false; state.logoOut.toggling=false; state.logoOut.forceAir=false;
              state.logoOut.dirty=false; state.logoOut.fadeUntil=0;
              await wait(120);
              const base=window.__lgFrames.n;
              document.getElementById('btnLogoScrollOn').click(); await wait(80);
              const n0=window.__lgFrames.n;
              await wait(800);
              const n1=window.__lgFrames.n, bandPlaying=window.__lgFrames.lastBandAlpha;
              const rev0=state.logoOut.pushRev;
              // 재생 중 [스크롤 OFF (정지)]
              document.getElementById('btnLogoScrollOn').click(); await wait(260);
              const n2=window.__lgFrames.n, bandStopped=window.__lgFrames.lastBandAlpha;
              const after={phase:state.scrollSeq.phase, sceneId:state.scrollSeq.sceneId,
                btn:document.getElementById('btnLogoScrollOn').textContent,
                pushRev:state.logoOut.pushRev, revIncreased:state.logoOut.pushRev>rev0};
              // 다시 켜고 화면/출력 픽셀 확인 (자동 아웃 시각으로 돌려 drawScrollScene 경로로 아웃)
              document.getElementById('btnLogoScrollOn').click(); await wait(120);
              const framesOn2=window.__lgFrames.n;
              const g1=composeLogoOutput(Date.now());
              const a1=bandStats(g1,960).alpha;
              state.scrollSeq.startedAt=Date.now()-9999999;
              const g2=composeLogoOutput(Date.now());   // drawScrollScene 안에서 자동 아웃
              const a2=bandStats(g2,960).alpha;
              await wait(220);
              const n3=window.__lgFrames.n, bandAfterAuto=window.__lgFrames.lastBandAlpha;
              const afterAuto={phase:state.scrollSeq.phase, sceneId:state.scrollSeq.sceneId,
                btn:document.getElementById('btnLogoScrollOn').textContent};
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.outputState='off';
              return {base, n0, n1, n2, n3, bandPlaying, bandStopped, after, framesOn2,
                a1, a2, bandAfterAuto, afterAuto};
            }""")
            self.assertGreaterEqual(r["n1"] - r["n0"], 2, r)        # 재생 중 프레임이 여러 번 나갔다
            self.assertGreater(r["bandPlaying"], 20000)            # 프레임 하단 띠 알파 (2px 간격 샘플 ≈ 110,400)
            self.assertGreaterEqual(r["n2"], r["n1"] + 1)          # 정지 → 새 프레임 1장 이상
            self.assertEqual(r["bandStopped"], 0)                  # 정지 프레임엔 띠가 없다
            self.assertTrue(r["after"]["revIncreased"])            # logoOutInvalidate 가 프레임 갱신을 예약했다
            self.assertEqual(r["after"]["phase"], "idle")
            self.assertIsNone(r["after"]["sceneId"])
            self.assertEqual(r["after"]["btn"], "▶ 스크롤 ON")
            self.assertGreater(r["a1"], 100000)                    # 켠 직후 로고 출력 캔버스 하단 띠
            self.assertEqual(r["a2"], 0)                           # 자동 아웃 프레임엔 띠 없음
            self.assertEqual(r["afterAuto"]["phase"], "idle")
            self.assertEqual(r["afterAuto"]["btn"], "▶ 스크롤 ON")
            self.assertGreater(r["n3"], r["framesOn2"])            # 자동 아웃 뒤 깨끗한 프레임이 한 장 더 나갔다
            self.assertEqual(r["bandAfterAuto"], 0)                # 마지막으로 나간 프레임에도 띠 없음
            self.assertEqual(errs, [])

    def test_casparcg_mode_skips_logo_layer_scroll_but_preview_shows(self):
        """CasparCG 모드: 로고 출력(레이어 30 재료)에는 스크롤을 합성하지 않고, PGM 미리보기에는 보인다."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              """ + _MAKE_SCROLL_JS + _BAND_STATS_JS + """
              openPage('logo'); await wait(350);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[];
              const mk=()=>makeLogoDataUrl(80,40,(x,w,h)=>{x.fillStyle='#ff0000';x.fillRect(0,0,w,h);});
              const it=addLogoItem(mk(),'테스트로고',{x:1400,y:80,w:300,h:150,duration:0});
              state.logoPgmId=it.id; state.logoMaster=true; state.logoPlay.playing=false;
              // 서버 상태 문구로 엔진 모드가 바뀐다 (casparcg_active)
              logoOutStatusText({ok:true,running:true,frames:3,casparcg_active:true,code:'casparcg_active'});
              const modeAfterCaspar=state.engineMode;
              const sc=state.scenes.find(s=>s.type==='scroll');
              state.scrollSeq={sceneId:sc.id,phase:'playing',startedAt:Date.now(),repeats:2,origin:'logo'};
              drawLogoStage();
              const casOut=outBandStats(Date.now());
              const casPgm=pgmBandStats();
              // 자체 엔진으로 돌아오면 로고 출력에 다시 합성
              state.logoOut.onAir=false; state.logoOut.running=false; state.logoOut.outputState='off';
              logoOutStatusText({ok:true,running:false,frames:3,casparcg_active:false});
              const modeAfterNative=state.engineMode;
              const natOut=outBandStats(Date.now());
              // 정리
              scrollSeqReset();
              return {modeAfterCaspar, casOut, casPgm, modeAfterNative, natOut};
            }""")
            self.assertEqual(r["modeAfterCaspar"], "casparcg")
            self.assertEqual(r["casOut"]["alpha"], 0, r)           # CasparCG 레이어 30 에는 스크롤 없음 (중복 방지)
            self.assertGreater(r["casPgm"]["navy"], 50000)         # 미리보기 PGM 에는 표시
            self.assertEqual(r["modeAfterNative"], "native")
            self.assertGreater(r["natOut"]["alpha"], 100000)       # 자체 엔진은 로고 출력에 합성
            self.assertEqual(errs, [])

    def test_native_cg_broadcast_same_scroll_not_doubled(self):
        """자체 엔진에서 방송송출(CG)이 같은 스크롤 장면을 내보내는 중이면 LOGO_OUT 에 겹쳐 그리지 않는다."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              """ + _MAKE_SCROLL_JS + _BAND_STATS_JS + """
              openPage('logo'); await wait(350);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[];
              const mk=()=>makeLogoDataUrl(80,40,(x,w,h)=>{x.fillStyle='#ff0000';x.fillRect(0,0,w,h);});
              const it=addLogoItem(mk(),'테스트로고',{x:1400,y:80,w:300,h:150,duration:0});
              state.logoPgmId=it.id; state.logoMaster=true; state.logoPlay.playing=false;
              const sc=state.scenes.find(s=>s.type==='scroll');
              state.scrollSeq={sceneId:sc.id,phase:'playing',startedAt:Date.now(),repeats:2,origin:'logo'};
              // CG 가 같은 스크롤 장면을 송출 중
              state.cgRunning=true; state.cgPgmId=sc.id; state.cgPgm=state.scenes.indexOf(sc);
              drawLogoStage();
              const cgOn={out:outBandStats(Date.now()), pgm:pgmBandStats()};
              // CG 가 꺼져 있거나 다른 장면이면 로고 출력에 합성
              state.cgRunning=false;
              const cgOffOut=outBandStats(Date.now());
              state.cgRunning=true; state.cgPgmId='other-scene-id';
              const cgOtherOut=outBandStats(Date.now());
              state.cgRunning=false; state.cgPgmId=null; scrollSeqReset();
              return {cgOn, cgOffOut, cgOtherOut};
            }""")
            self.assertEqual(r["cgOn"]["out"]["alpha"], 0, r)      # CG 가 이미 내보내는 같은 스크롤은 LOGO_OUT 에 안 겹침
            self.assertGreater(r["cgOn"]["pgm"]["navy"], 50000)    # 미리보기에는 보인다
            self.assertGreater(r["cgOffOut"]["alpha"], 100000)
            self.assertGreater(r["cgOtherOut"]["alpha"], 100000)
            self.assertEqual(errs, [])

    def test_broadcast_space_scroll_flow_regression(self):
        """회귀: 📡 방송송출 탭 — 스크롤 TAKE → 스페이스바 재생 → 자동 아웃(out) + PGM 비움 그대로."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              """ + _MAKE_SCROLL_JS + _RUNNING_WRAP + """
              openPage('broadcast'); await wait(250);
              state.cgRunning=true;
              document.getElementById('cgFade').value='0';
              // 스크롤 장면을 PVW(다음 TAKE 대상)로
              const idx=state.scenes.findIndex(s=>s.type==='scroll');
              setCgCursor(idx); setCgPreview(idx); renderScenes(); await wait(60);
              const okTake=await cgTake(); await wait(100);
              const lead={phase:state.scrollSeq.phase, pgmId:state.cgPgmId, scrollId:state.scenes[idx].id,
                origin:state.scrollSeq.origin||null};
              if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();
              return {okTake, lead, idx};
            }""")
            self.assertTrue(r["okTake"])
            self.assertEqual(r["lead"]["phase"], "lead")
            self.assertEqual(r["lead"]["pgmId"], r["lead"]["scrollId"])
            self.assertIsNone(r["lead"]["origin"])                 # 방송송출 스크롤은 로고송출 origin 이 아니다
            page.keyboard.press("Space")
            page.wait_for_timeout(200)
            play = page.evaluate("""() => ({phase:state.scrollSeq.phase, origin:state.scrollSeq.origin||null,
              pgmId:state.cgPgmId, animated:logoOutAnimated()})""")
            self.assertEqual(play["phase"], "playing")
            self.assertIsNone(play["origin"])
            self.assertTrue(play["animated"])                      # 로고송출 쪽도 활성 스크롤로 갱신 대상
            out = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              state.scrollSeq.startedAt=Date.now()-9999999; scrollSeqTick(Date.now());
              await wait(200);
              return {phase:state.scrollSeq.phase, pgmId:state.cgPgmId,
                btn:document.getElementById('btnLogoScrollOn').textContent};
            }""")
            self.assertEqual(out["phase"], "out")                   # 기존 방송송출 아웃 상태 유지 (idle 로 바꾸지 않음)
            self.assertIsNone(out["pgmId"])
            self.assertEqual(out["btn"], "▶ 스크롤 ON")
            self.assertEqual(errs, [])


if __name__ == "__main__":
    unittest.main()
