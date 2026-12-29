"""LiveCG Studio v1.7.0 핵심 송출 안전 시나리오 E2E.

실제 서버 + 헤드리스 Chromium 페이지로 방송 송출의 다섯 가지 안전 동작을 확인한다.
  1) TAKE → 화면 비우기 → 늦게 도착한 옛 프레임 무시 (서버 CgOutput 프레임이 투명 유지)
  2) 끝난(아웃) 스크롤을 다시 TAKE 해도 빈 화면이 아니라 라벨 띠가 다시 나간다
  3) 자동 넘김은 PGM 스크롤이 대기(lead)·재생(playing) 중이면 넘기지 않는다
  4) 로고 시계 레이어가 켜져 있으면 초가 바뀔 때마다 프레임을 다시 보낸다
  5) 겹침 표시 ON 상태에서 Esc(logoClearPgm)로 실제 비워지고, TAKE 하면 원래 로고들이 복귀한다
  6) v1.6.22에서 숨겨졌던 ↔ 스크롤 탭이 다시 보이고, 실시간 데이터 패널은 닫힌 채 시작한다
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
    td = tempfile.mkdtemp(prefix="pse2e_")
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


# 페이지 안에서 실제 서버로 프레임·비우기 요청을 보내면서도 "송출 중(running=true)" 응답을 유지하는 래퍼.
_RUNNING_WRAP = """
const __realFetch=window.fetch.bind(window);
window.fetch=async (u,o)=>{
  const r=await __realFetch(u,o);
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


def _frame_alpha_count(frame: bytes) -> int:
    try:
        return sum(1 for a in frame[3::4] if a)
    except Exception:
        return 0


class _FakeStdin:
    def __init__(self):
        self.closed = False

    def write(self, b):
        return len(b)

    def flush(self):
        pass

    def close(self):
        self.closed = True


class _FakeProc:
    """DeckLink 없이도 서버 CgOutput 이 '송출 중(running)' 상태로 돌게 하는 가짜 ffmpeg 프로세스."""

    def __init__(self, cmd=None, **kwargs):
        self.stdin = _FakeStdin()
        self.stderr = iter(())
        self.pid = 4321
        self._rc = None

    def poll(self):
        return self._rc

    def terminate(self):
        self._rc = 0

    def wait(self, timeout=None):
        return 0

    def kill(self):
        self._rc = -9


class TestE2EBroadcastSafety(unittest.TestCase):
    def test_take_clear_ignores_late_frame(self):
        """TAKE → 비우기 → 늦게 도착한 이전 순번 프레임은 서버에서 버려져 화면이 투명으로 남는다."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const waitFor=async(fn,ms)=>{const t0=Date.now();while(Date.now()-t0<ms){const v=fn();if(v)return v;await wait(40);}return null;};
              """ + _RUNNING_WRAP + """
              openPage('broadcast'); await wait(200);
              state.cgRunning=true;
              document.getElementById('cgFade').value='0';   // 페이드 없이 즉시 반영해 서버 프레임을 바로 검사
              const id0=state.scenes[0].id;
              const okTake=await cgTake();
              await wait(80);
              const afterTake={ok:okTake, pgmId:state.cgPgmId, seq:frameSeq, client:FRAME_CLIENT};
              // 화면 비우기 (실제 /api/cg/clear)
              document.getElementById('btnCgClear').click();
              await waitFor(()=>state.cgPgmId===null,2000);
              await wait(120);
              const afterClear={pgmId:state.cgPgmId, seq:frameSeq};
              // 늦게 도착한 옛 프레임 시뮬레이션: 같은 화면(client)·더 낮은 순번(seq-2)
              const buf=new Uint8Array(1920*1080*4); buf.fill(255);
              const resp=await fetch('/api/cg/frame?fade=0',{method:'POST',
                headers:{'Content-Type':'application/octet-stream','X-Frame-Client':FRAME_CLIENT,'X-Frame-Seq':String(Math.max(1,frameSeq-1))},
                body:buf.buffer});
              const late=await resp.json();
              await wait(60);
              return {id0, afterTake, afterClear, late};
            }""")
            self.assertEqual(r["afterTake"]["pgmId"], r["id0"])
            self.assertIsNone(r["afterClear"]["pgmId"])
            self.assertIn("건너", r["late"]["message"])
            self.assertEqual(_frame_alpha_count(server.CG.frame), 0)  # 늦은 프레임이 비우기를 덮지 않았다
            self.assertEqual(errs, [])

    def test_finished_scroll_retake_not_blank(self):
        """아웃(out)까지 간 스크롤을 다시 TAKE 하면 대기(lead)부터 다시 시작하고 빈 화면이 나가지 않는다."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              """ + _RUNNING_WRAP + """
              openPage('broadcast'); await wait(200);
              state.cgRunning=true;
              const sc={id:newSceneId(), type:'scroll', tpl:'scroll_lower',
                fields:Object.assign({}, scrollFieldsFromTemplate(SCROLL_TEMPLATES[0]),
                  {ovTickerText:'다시 테이크 해도 빈 화면이 아니어야 합니다', scRepeat:'2'})};
              state.scenes.unshift(sc);
              setCgCursor(0); setCgPreview(0); renderScenes();
              const ok1=await cgTake();
              const leadPhase=state.scrollSeq.phase;
              document.getElementById('btnScrollPlay').click();
              await wait(120);
              // 반복을 모두 마친 시점으로 시간을 돌려 자동 아웃
              state.scrollSeq.startedAt=Date.now()-9999999; scrollSeqTick(Date.now());
              await wait(120);
              const afterOut={phase:state.scrollSeq.phase, pgmId:state.cgPgmId};
              // 같은 스크롤 장면을 다시 PVW로 올려 재TAKE
              setCgPreview(state.scenes.indexOf(sc)); renderScenes();
              const ok2=await cgTake();
              await wait(120);
              const scene=pgmScene();
              const frame=scene?composeBroadcast(scene):null;
              let bright=0;
              if(frame){const d=frame.getContext('2d').getImageData(0,0,1920,1080).data;
                for(let i=0;i<d.length;i+=4){if(d[i+3]>0)bright++;}}
              return {ok1, leadPhase, afterOut, ok2, phase:state.scrollSeq.phase,
                pgmId:state.cgPgmId, sameId:state.cgPgmId===sc.id, bright};
            }""")
            self.assertTrue(r["ok1"])
            self.assertEqual(r["leadPhase"], "lead")
            self.assertEqual(r["afterOut"]["phase"], "out")
            self.assertIsNone(r["afterOut"]["pgmId"])
            self.assertTrue(r["ok2"])
            self.assertEqual(r["phase"], "lead")
            self.assertTrue(r["sameId"])
            self.assertGreater(r["bright"], 1000)                 # 대기 프레임의 라벨 띠가 그려졌다
            self.assertGreater(_frame_alpha_count(server.CG.frame), 1000)  # 서버로 나간 프레임도 비어 있지 않다
            self.assertEqual(errs, [])

    def test_auto_take_waits_for_scroll_lead_playing(self):
        """자동 넘김은 스크롤 대기(lead)·재생(playing) 중에는 넘기지 않고, 아웃 뒤에는 정상적으로 다음 장면을 TAKE한다."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const waitFor=async(fn,ms)=>{const t0=Date.now();while(Date.now()-t0<ms){const v=fn();if(v)return v;await wait(40);}return null;};
              """ + _RUNNING_WRAP + """
              openPage('broadcast'); await wait(200);
              state.cgRunning=true;
              const sc={id:newSceneId(), type:'scroll', tpl:'scroll_lower',
                fields:Object.assign({}, scrollFieldsFromTemplate(SCROLL_TEMPLATES[0]),
                  {ovTickerText:'자동 넘김 대기 시험 문구', scRepeat:'2'})};
              state.scenes.unshift(sc);
              const newsIdx=1;   // 원래 첫 장면(뉴스)
              setCgCursor(0); setCgPreview(0); renderScenes();
              await cgTake();
              const pgmScrollId=state.cgPgmId;
              const auto=document.getElementById('autoTakeSec');
              // 1) 대기(lead) 중: 넘기지 않는다
              auto.value='3'; state.lastTakeAt=Date.now()-10000;
              const leadBlocked=autoTakeTick();
              auto.value='0';
              // 2) 재생(playing) 중: 넘기지 않는다
              document.getElementById('btnScrollPlay').click();
              await wait(80);
              const phasePlay=state.scrollSeq.phase;
              auto.value='3'; state.lastTakeAt=Date.now()-10000;
              const playBlocked=autoTakeTick();
              auto.value='0';
              const pgmDuringPlay=state.cgPgmId;
              // 3) 재생 완료(아웃) → 자동 아웃으로 PGM 비워짐 → 자동 넘김이 다음 장면을 TAKE
              state.scrollSeq.startedAt=Date.now()-9999999; scrollSeqTick(Date.now());
              await wait(100);
              const afterOutPhase=state.scrollSeq.phase, pgmAfterOut=state.cgPgmId;
              setCgPreview(newsIdx); renderScenes();
              auto.value='3'; state.lastTakeAt=Date.now()-10000;
              const fired=autoTakeTick();
              auto.value='0';
              await waitFor(()=>!state.cgBusy&&state.cgPgmId===state.scenes[newsIdx].id,4000);
              return {pgmScrollId, leadBlocked, playBlocked, pgmDuringPlay, phasePlay,
                afterOutPhase, pgmAfterOut, fired, pgmAfter:state.cgPgmId, nextId:state.scenes[newsIdx].id};
            }""")
            self.assertEqual(r["phasePlay"], "playing")
            self.assertFalse(r["leadBlocked"])
            self.assertFalse(r["playBlocked"])
            self.assertEqual(r["pgmDuringPlay"], r["pgmScrollId"])
            self.assertEqual(r["afterOutPhase"], "out")
            self.assertIsNone(r["pgmAfterOut"])
            self.assertTrue(r["fired"])
            self.assertEqual(r["pgmAfter"], r["nextId"])
            self.assertEqual(errs, [])

    def test_logo_clock_layer_second_refresh(self):
        """로고 시계 레이어 ON: 같은 초에는 프레임을 다시 보내지 않고, 초가 바뀌면 새 프레임을 보낸다."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const waitFor=async(fn,ms)=>{const t0=Date.now();while(Date.now()-t0<ms){const v=fn();if(v)return v;await wait(40);}return null;};
              const $=id=>document.getElementById(id);
              const frames=[];
              const realFetch=window.fetch.bind(window);
              window.fetch=(u,o)=>{
                const s=String(u);
                if(s.startsWith('/api/logo-out/frame')){
                  frames.push(Date.now());
                  return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,alive:true,frames:frames.length,fill:'D3',key:'D4',format:'1080i59.94',error:'',last_error:''})});
                }
                if(s.startsWith('/api/logo-out/status'))return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,alive:true,frames:frames.length,error:'',last_error:''})});
                if(s.startsWith('/api/logo-out/start'))return Promise.resolve({ok:true,json:async()=>({ok:true,message:'시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''})});
                return realFetch(u,o);
              };
              openPage('logo'); await wait(300);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[];
              state.logoOverlap=false; state.logoPlay.playing=false;
              const mk=()=>makeLogoDataUrl(60,40,(x,w,h)=>{x.fillStyle='#ff0000';x.fillRect(0,0,w,h);});
              const it=addLogoItem(mk(),'정지로고',{x:100,y:100,w:200,h:200,duration:0});
              await wait(60);
              state.logoOut.running=true; state.logoOut.onAir=true; state.logoOut.outputState='decklink';
              state.logoOut.sending=false; state.logoOut.toggling=false; state.logoOut.forceAir=false;
              state.logoOut.dirty=true; state.logoOut.fadeUntil=0; state.logoOut.clockSec=Math.floor(Date.now()/1000);
              state.logoPgmId=it.id; state.logoMaster=true;
              $('ovClockOn').checked=true;
              await waitFor(()=>frames.length>=1,1500);
              // 초 경계 직후로 맞춰 같은 초 유지 시간을 확보한다
              while(Date.now()%1000>100)await wait(20);
              await wait(120);
              await waitFor(()=>state.logoOut.sending===false,500);
              const firstFrames=frames.length;
              await wait(250);   // 같은 초 안 — 다시 보내면 안 된다
              const sameSecFrames=frames.length;
              await waitFor(()=>frames.length>sameSecFrames,1600);
              await wait(80);
              const out={firstFrames, sameSecFrames, afterSecond:frames.length,
                clockSec:state.logoOut.clockSec, secNow:Math.floor(Date.now()/1000)};
              $('ovClockOn').checked=false;
              state.logoOut.onAir=false; state.logoOut.running=false;
              return out;
            }""")
            self.assertGreaterEqual(r["firstFrames"], 1)
            self.assertEqual(r["sameSecFrames"], r["firstFrames"])      # 같은 초에는 추가 전송 없음
            self.assertGreaterEqual(r["afterSecond"], r["sameSecFrames"] + 1)  # 초가 바뀌면 전송
            self.assertGreater(r["clockSec"], 0)
            self.assertEqual(errs, [])

    def test_logo_overlap_esc_clears_and_take_restores(self):
        """겹침 표시 ON: Esc(logoClearPgm)로 체크한 로고가 실제로 사라지고, TAKE 하면 다시 송출된다."""
        with _pw_page() as (page, errs):
            ids = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const $=id=>document.getElementById(id);
              const realFetch=window.fetch.bind(window);
              window.fetch=(u,o)=>{
                const s=String(u);
                if(s.startsWith('/api/logo-out/frame'))return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});
                if(s.startsWith('/api/logo-out/status'))return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,frames:1,error:'',last_error:''})});
                if(s.startsWith('/api/logo-out/start'))return Promise.resolve({ok:true,json:async()=>({ok:true,message:'시작',running:true,alive:true,fill:'D3',key:'D4',format:'1080i59.94',frames:0,error:'',last_error:''})});
                return realFetch(u,o);
              };
              openPage('logo'); await wait(300);
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[];
              state.logoOverlap=true; $('logoOverlapOn').checked=true; state.logoOverlapCleared=false;
              const mk=c=>makeLogoDataUrl(60,40,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
              const a=addLogoItem(mk('#ff0000'),'겹침A',{x:100,y:100,w:200,h:200,duration:0});
              const b=addLogoItem(mk('#00ff00'),'겹침B',{x:400,y:100,w:200,h:200,duration:0});
              state.logoItems.forEach(it=>{it.on=true;});
              await wait(60);
              state.logoOut.running=true; state.logoOut.onAir=true; state.logoOut.outputState='decklink';
              state.logoOut.sending=false; state.logoOut.toggling=false; state.logoOut.forceAir=false;
              state.logoOut.dirty=false; state.logoOut.fadeUntil=0; state.logoMaster=true;
              state.logoPlay.playing=false;
              logoTakeSlot(a.id,true); await wait(60);
              const taken={pgm:state.logoPgmId, cleared:state.logoOverlapCleared, active:logoActiveList().length};
              if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();
              return {a:a.id, b:b.id, taken, sel:state.logoSelected};
            }""")
            self.assertEqual(ids["taken"]["pgm"], ids["a"])
            self.assertFalse(ids["taken"]["cleared"])
            self.assertEqual(ids["taken"]["active"], 2)   # 겹침 모드: 체크한 로고 2개 동시 송출

            page.keyboard.press("Escape")
            page.wait_for_timeout(200)
            mid = page.evaluate("""() => ({cleared:state.logoOverlapCleared, pgm:state.logoPgmId,
              active:logoActiveList().length, overlap:state.logoOverlap})""")
            self.assertTrue(mid["cleared"])
            self.assertIsNone(mid["pgm"])
            self.assertEqual(mid["active"], 0)            # 겹침 모드에서도 Esc로 실제 비워짐

            page.keyboard.press("Space")                  # PVW(다음 줄) TAKE
            page.wait_for_timeout(200)
            after = page.evaluate("""() => ({cleared:state.logoOverlapCleared, pgm:state.logoPgmId,
              active:logoActiveList().length, sel:state.logoSelected})""")
            self.assertFalse(after["cleared"])
            self.assertIsNotNone(after["pgm"])
            self.assertEqual(after["active"], 2)          # TAKE 하면 다시 복귀
            self.assertEqual(errs, [])

    def test_compose_broadcast_keeps_editor_cursor_and_text(self):
        """v1.7.0 3단계: 뉴스 자막 입력칸 3번째 글자에 커서를 둔 채 백그라운드 composeBroadcast/송출 갱신이 돌아도
        입력 중인 텍스트와 selectionStart/selectionEnd·포커스가 100% 보존되고 바로 타이핑이 이어진다."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              """ + _RUNNING_WRAP + """
              openPage('news'); await wait(350);
              const el=document.getElementById('nTitle');
              el.focus();
              el.value='가나다라마바사';
              el.setSelectionRange(3,3);
              const before={value:el.value, s:el.selectionStart, e:el.selectionEnd, focused:document.activeElement===el};
              // 방송송출 PGM 에 움직이는 스크롤 장면을 올려 50ms 배경 송출 갱신 루프가 composeBroadcast 를 계속 부르게 한다
              const sc={id:newSceneId(), type:'scroll', tpl:'scroll_lower',
                fields:Object.assign({}, scrollFieldsFromTemplate(SCROLL_TEMPLATES[0]),
                  {ovTickerText:'백그라운드 스크롤 송출 문구', scRepeat:'2'})};
              const other={id:newSceneId(), type:'news', tpl:'lower',
                fields:Object.assign({}, NEWS_DEFAULTS, {nTitle:'다른 장면 제목', nSub:'다른 부제', nLabel:'속보'})};
              state.scenes.unshift(sc); state.cgRunning=true;
              setCgPgm(0); // PGM = 스크롤 장면 → 배경 루프가 composeBroadcast(pgmScene()) 를 반복 호출
              // 직접 composeBroadcast·renderSceneFinal·sceneThumb 도 호출 (TAKE·목록 갱신·썸네일 경로)
              const c1=composeBroadcast(sc);
              const c2=composeBroadcast(other);
              const c3=renderSceneFinal(other,null);
              const w1=c1.width, w2=c2.width, w3=c3.width;
              await wait(600);   // 배경 50ms 루프 여러 번 통과
              const mid={value:el.value, s:el.selectionStart, e:el.selectionEnd, focused:document.activeElement===el};
              return {before, mid, w1, w2, w3};
            }""")
            self.assertEqual(r["before"], {"value": "가나다라마바사", "s": 3, "e": 3, "focused": True})
            self.assertEqual(r["mid"]["value"], "가나다라마바사")
            self.assertEqual(r["mid"]["s"], 3)
            self.assertEqual(r["mid"]["e"], 3)
            self.assertTrue(r["mid"]["focused"])
            # 커서 자리에 그대로 이어서 타이핑된다
            page.keyboard.type("X")
            page.wait_for_timeout(120)
            after = page.evaluate("""() => { const el=document.getElementById('nTitle');
              return {value:el.value, s:el.selectionStart, e:el.selectionEnd}; }""")
            self.assertEqual(after["value"], "가나다X라마바사")
            self.assertEqual(after["s"], 4)
            self.assertEqual(after["e"], 4)
            self.assertEqual(errs, [])

    def test_refresh_restores_cg_pgm_and_scroll_state(self):
        """4단계: 스크롤 장면을 TAKE·재생 중 브라우저를 새로고침해도 서버 엔진 상태로 PGM·스크롤이 그대로 복원된다."""
        with _pw_page() as (page, errs):
            orig_popen = server.CG._popen
            server.CG._popen = lambda cmd, **kw: _FakeProc()
            ok, msg = server.CG.start("ffmpeg", "F", "K")
            self.assertTrue(ok, msg)
            try:
                before = page.evaluate("""async () => {
                  const wait=ms=>new Promise(r=>setTimeout(r,ms));
                  openPage('broadcast'); await wait(250);
                  document.getElementById('cgFade').value='0';
                  const auto=document.getElementById('autoTakeSec');
                  auto.value='5'; auto.dispatchEvent(new Event('change',{bubbles:true}));
                  const sc={id:newSceneId(), type:'scroll', tpl:'scroll_lower',
                    fields:Object.assign({}, scrollFieldsFromTemplate(SCROLL_TEMPLATES[0]),
                      {ovTickerText:'새로고침해도 이어서 흐르는 스크롤 문구입니다', scRepeat:'2'})};
                  state.scenes.unshift(sc);
                  setCgCursor(0); setCgPreview(0); renderScenes();
                  await refreshCgStatus();            // 실제 송출 running=true 반영
                  const okTake=await cgTake(); await wait(80);
                  document.getElementById('btnScrollPlay').click(); await wait(300);
                  // 엔진 동기화(디바운스 120ms) 완료 기다림
                  await wait(300);
                  const es=await (await fetch('/api/cg/state')).json();
                  return {id:sc.id, okTake, running:state.cgRunning,
                    pgmId:state.cgPgmId, phase:state.scrollSeq.phase, startedAt:state.scrollSeq.startedAt,
                    autoSec:auto.value, enginePgm:es.cg&&es.cg.pgm_scene_id, enginePhase:es.scroll&&es.scroll.phase,
                    engineScrollId:es.scroll&&es.scroll.scene_id,
                    engineRunning:es.cg&&es.cg.running};
                }""")
                self.assertTrue(before["running"])
                self.assertEqual(before["pgmId"], before["id"])
                self.assertEqual(before["phase"], "playing")
                self.assertEqual(before["enginePgm"], before["id"])
                self.assertEqual(before["engineScrollId"], before["id"])
                self.assertEqual(before["enginePhase"], "playing")
                self.assertTrue(before["engineRunning"])

                page.reload(wait_until="load")
                page.wait_for_timeout(1300)
                after = page.evaluate("""async () => {
                  const wait=ms=>new Promise(r=>setTimeout(r,ms));
                  openPage('broadcast'); await wait(250);
                  const pg=pgmScene();
                  let bright=0;
                  if(pg){const fr=composeBroadcast(pg);const d=fr.getContext('2d').getImageData(0,0,1920,1080).data;
                    for(let i=3;i<d.length;i+=4){if(d[i]>0)bright++;}}
                  return {running:state.cgRunning, pgmId:state.cgPgmId, same:!!(pg&&pg.id===state.scenes.find(s=>s.id===state.cgPgmId)?.id),
                    phase:state.scrollSeq.phase, startedAt:state.scrollSeq.startedAt,
                    autoSec:document.getElementById('autoTakeSec').value, bright, pgmType:pg&&pg.type};
                }""")
                self.assertTrue(after["running"])
                self.assertEqual(after["pgmId"], before["id"])
                self.assertEqual(after["pgmType"], "scroll")
                self.assertEqual(after["phase"], "playing")
                self.assertEqual(after["startedAt"], before["startedAt"])   # 진행 시각이 이어진다
                self.assertEqual(after["autoSec"], "5")
                self.assertGreater(after["bright"], 1000)                   # PGM 스크롤 화면이 복원됨
                self.assertEqual(errs, [])
            finally:
                server.CG._popen = orig_popen
                server.CG.stop()

    def test_refresh_restores_logo_on_overlap_clock(self):
        """4단계: 로고 ON + 겹침 표시 + 시계 레이어 상태가 브라우저 새로고침 뒤에도 그대로 복원된다."""
        with _pw_page() as (page, errs):
            orig_popen = server.LOGO_OUT._popen
            server.LOGO_OUT._popen = lambda cmd, **kw: _FakeProc()
            ok, msg = server.LOGO_OUT.start("ffmpeg", "F", "K")
            self.assertTrue(ok, msg)
            try:
                before = page.evaluate("""async () => {
                  const wait=ms=>new Promise(r=>setTimeout(r,ms));
                  const $=id=>document.getElementById(id);
                  openPage('logo'); await wait(350);
                  state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[];
                  state.logoOverlap=false; state.logoOverlapCleared=false; state.logoPlay.playing=false;
                  const mk=c=>makeLogoDataUrl(80,60,(x,w,h)=>{x.fillStyle=c;x.fillRect(0,0,w,h);});
                  const a=addLogoItem(mk('#ff0000'),'복원A',{x:100,y:100,w:240,h:180,duration:0});
                  const b=addLogoItem(mk('#00ff00'),'복원B',{x:500,y:100,w:240,h:180,duration:0});
                  state.logoItems.forEach(it=>{it.on=true;}); logoItemsSave(); renderLogoList();
                  const ov=$('logoOverlapOn'); ov.checked=true; ov.dispatchEvent(new Event('change',{bubbles:true}));
                  const ck=$('ovClockOn'); ck.checked=true; ck.dispatchEvent(new Event('change',{bubbles:true}));
                  $('logoOutFill').value='F'; $('logoOutKey').value='K'; logoOutSaveSettings();
                  await wait(80);
                  const onOK=await logoBroadcastOn(); await wait(150);
                  logoTakeSlot(a.id,true); await wait(350);
                  await wait(250);   // 엔진 동기화 완료
                  const es=await (await fetch('/api/logo-out/state')).json();
                  return {a:a.id, b:b.id, onOK, onAir:state.logoOut.onAir, running:state.logoOut.running,
                    out:state.logoOut.outputState, overlap:state.logoOverlap, clockOn:$('ovClockOn').checked,
                    pgm:state.logoPgmId, cleared:state.logoOverlapCleared,
                    engineOnAir:es.logo&&es.logo.on_air, engineOverlap:es.logo&&es.logo.overlap,
                    engineClock:es.logo&&es.logo.clock_on, enginePgm:es.logo&&es.logo.pgm_id,
                    engineOutRunning:es.output&&es.output.running};
                }""")
                self.assertTrue(before["onOK"])
                self.assertTrue(before["onAir"]); self.assertTrue(before["running"])
                self.assertEqual(before["out"], "decklink")
                self.assertTrue(before["overlap"]); self.assertTrue(before["clockOn"])
                self.assertFalse(before["cleared"])
                self.assertIn(before["pgm"], (before["a"], before["b"]))
                self.assertTrue(before["engineOnAir"]); self.assertTrue(before["engineOverlap"])
                self.assertTrue(before["engineClock"]); self.assertTrue(before["engineOutRunning"])
                self.assertEqual(before["enginePgm"], before["pgm"])

                page.reload(wait_until="load")
                page.wait_for_timeout(1500)
                after = page.evaluate("""async () => {
                  const wait=ms=>new Promise(r=>setTimeout(r,ms));
                  openPage('logo'); await wait(250);
                  const $=id=>document.getElementById(id);
                  const pg=$('cvLogoPgm');let nz=0;
                  try{const d=pg.getContext('2d').getImageData(0,0,pg.width,pg.height).data;
                    for(let i=3;i<d.length;i+=4){if(d[i]>0)nz++;}}catch(e){}
                  return {onAir:state.logoOut.onAir, running:state.logoOut.running, out:state.logoOut.outputState,
                    overlap:state.logoOverlap, overlapChk:$('logoOverlapOn').checked,
                    clockOn:$('ovClockOn').checked, pgm:state.logoPgmId, cleared:state.logoOverlapCleared,
                    active:logoActiveList().length, pgmAlpha:nz, master:state.logoMaster};
                }""")
                self.assertTrue(after["onAir"]); self.assertTrue(after["running"])
                self.assertEqual(after["out"], "decklink")
                self.assertTrue(after["overlap"]); self.assertTrue(after["overlapChk"])
                self.assertTrue(after["clockOn"])
                self.assertEqual(after["pgm"], before["pgm"])
                self.assertFalse(after["cleared"])
                self.assertEqual(after["active"], 2)                 # 겹침 표시 상태 그대로
                self.assertGreater(after["pgmAlpha"], 500)           # PGM 로고·시계 레이어가 복원돼 그려짐
                self.assertEqual(errs, [])
            finally:
                server.LOGO_OUT._popen = orig_popen
                server.LOGO_OUT.stop()

    def test_scroll_tab_visible_and_live_panel_closed(self):
        """v1.7.0 UI: ↔ 스크롤 탭이 다시 보이고(1440px에서도 클릭 가능), 실시간 데이터 패널은 닫힌 채 시작해 클릭을 가로채지 않는다."""
        with _pw_page(viewport=(1440, 900)) as (page, errs):
            info = page.evaluate("""() => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              const b=document.querySelector('#tabs button[data-page="scroll"]');
              const r=b?b.getBoundingClientRect():null;
              const cs=b?getComputedStyle(b):null;
              const panel=document.getElementById('liveDataPanel');
              return {exists:!!b, display:cs&&cs.display, w:r?Math.round(r.width):0, h:r?Math.round(r.height):0,
                inView:!!r&&r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth,
                panelExists:!!panel, panelDisplay:panel?getComputedStyle(panel).display:null,
                panelOpen:panel?panel.dataset.open:null,
                scrollH:document.documentElement.scrollHeight, innerH:innerHeight};
            }""")
            self.assertTrue(info["exists"])
            self.assertNotEqual(info["display"], "none")
            self.assertGreater(info["w"], 20)
            self.assertGreater(info["h"], 15)
            self.assertTrue(info["inView"], info)
            self.assertLessEqual(info["scrollH"], info["innerH"] + 2)
            self.assertTrue(info["panelExists"])
            self.assertEqual(info["panelDisplay"], "none")
            self.assertEqual(info["panelOpen"], "0")

            page.click('#tabs button[data-page="scroll"]', timeout=5000)
            page.wait_for_timeout(250)
            self.assertTrue(page.evaluate("document.getElementById('page-scroll').classList.contains('on')"))

            # 로고송출 탭: 패널이 닫혀 있어 로고 세트 행을 가로채지 않는다
            ov = page.evaluate("""async () => {
              const wait=ms=>new Promise(r=>setTimeout(r,ms));
              openPage('logo'); await wait(350);
              const row=document.querySelector('#logoPresetList .logo-preset-row');
              const rr=row?row.getBoundingClientRect():null;
              const hit=rr?document.elementFromPoint(rr.left+rr.width/2, rr.top+rr.height/2):null;
              const panel=document.getElementById('liveDataPanel');
              // [📡 데이터 입력] 으로 열고 닫기 버튼으로 다시 닫는다
              const btn=document.getElementById('btnLiveDataPanel');
              if(btn)btn.click(); await wait(80);
              const opened=panel?getComputedStyle(panel).display:null;
              const close=document.getElementById('ldClose');
              if(close)close.click(); await wait(80);
              const closed=panel?getComputedStyle(panel).display:null;
              return {hasRow:!!row, hitInPanel:!!(hit&&panel&&(hit===panel||panel.contains(hit))),
                opened, closed};
            }""")
            self.assertTrue(ov["hasRow"])
            self.assertFalse(ov["hitInPanel"])
            self.assertNotEqual(ov["opened"], "none")
            self.assertEqual(ov["closed"], "none")
            self.assertEqual(errs, [])


if __name__ == "__main__":
    unittest.main()
