"""LiveCG Studio v1.8.4 — 스크롤 부드러움 개선(미리보기 rAF · 자체 엔진 프레임 페이싱 · CasparCG 템플릿 GPU 이동) E2E.

검증 항목
  1. casparcg_templates/livecg_scroll.html — 매 프레임 left(정수 px) 대신 transform: translate3d(소수 px) 로
     이동하고(left 속성은 바꾸지 않음), will-change: transform, rAF 타임스탬프(단조 고해상도 시계)로 진행.
     같은 started_at 으로 다시 update 해도 흐름이 튀지 않는다.
  2. 📡 방송송출 미리보기 — 활성 스크롤 재생 중 rAF 루프로 기존 20fps 보다 유의미하게 많은 프레임을 그리고
     (헤드리스 소프트웨어 캔버스 한계 수치는 환경마다 다름), 그림이 실제로 움직인다. 정지하면 rAF 루프가 멈춘다.
  3. 🏷️ 로고송출 미리보기 — 활성 스크롤 재생 중 기존 12fps(+80ms 제한) 대신 rAF 주기로 그린다. 정지하면 멈춘다.
  4. 자체 엔진 송출 페이싱 — 활성 스크롤 재생 중 16~50ms 적응 간격으로 프레임이 나가고(기존 50ms=20fps),
     sending 단일 비행(in-flight 최대 1)·프레임 순번 단조 증가를 유지한다. 대기(lead) 상태에서는 프레임을 보내지 않고,
     정지하면 송출 프레임이 멈춘다.
  5. 정적 화면 — 스크롤·GIF·영상이 없으면 미리보기 rAF 루프가 돌지 않고 미리보기 다시 그리기도 0회다.
  6. CasparCG 모드 — 스크롤 프레임은 레이어 20 템플릿이 직접 흐르므로 /api/cg/frame(scroll) 을 보내지 않는다.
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
    td = tempfile.mkdtemp(prefix="ps184_")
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


# ↔ 스크롤 탭에서 반복 5회짜리 스크롤 장면을 하나 만든다 (재생 시간이 충분히 길어 측정 중 자동 아웃되지 않음)
_MAKE_SCROLL_JS = """
const wait=ms=>new Promise(r=>setTimeout(r,ms));
openPage('scroll'); await wait(250);
document.getElementById('nsLabel').value='속보';
document.getElementById('nsText').value='스크롤이 부드럽게 흘러야 합니다 — v1.8.4 미리보기·송출';
document.getElementById('scRepeat').value='5';
document.getElementById('btnNewsScrollScene').click();
await wait(250);
const sc=state.scenes.find(s=>s.type==='scroll'&&String((s.fields||{}).ovTickerText||'').includes('v1.8.4 미리보기'));
"""


class TestV184SmoothScroll(unittest.TestCase):
    def test_01_caspar_scroll_template_translate3d_subpixel_raf(self):
        """CasparCG 스크롤 템플릿: left 정수 px → translate3d 소수 px, will-change, rAF 단조 시계 진행."""
        tpl = (ROOT / "casparcg_templates" / "livecg_scroll.html").read_text(encoding="utf-8")
        self.assertIn("will-change: transform", tpl)
        self.assertIn("translate3d(", tpl)
        try:
            _pw_libdirs()
            from playwright.sync_api import sync_playwright
        except Exception as exc:
            self.skipTest("playwright 없음: %s" % exc)
        pw = browser = None
        try:
            pw = sync_playwright().start()
            browser = pw.chromium.launch(headless=True)
        except Exception as exc:
            if pw:
                pw.stop()
            self.skipTest("chromium 실행 불가: %s" % exc)
        try:
            page = browser.new_page(viewport={"width": 1920, "height": 1080})
            errs = []
            page.on("pageerror", lambda e: errs.append(str(e)))
            page.set_content(tpl)
            r = page.evaluate("""async () => {
              window.play();
              const started=Date.now()-200;
              const DATA="kind=scroll&text=%EC%86%8D%EB%B3%B4+%EB%AC%B8%EA%B5%AC&label=%EB%89%B4%EC%8A%A4&bg=%230a1a33&color=%23ffffff&accent=%230b4ea2&size=56&speed_px=380&repeats=2&dir=left&phase=playing&started_at=";
              window.update(DATA+started);
              const tk=document.getElementById('ticker');
              const xs=[]; const lefts=new Set(); let disp='';
              const t0=performance.now();
              await new Promise(res=>{
                function f(){
                  const m=/translate3d\(([-0-9.]+)px/.exec(tk.style.transform||'');
                  if(m)xs.push(parseFloat(m[1]));
                  lefts.add(tk.style.left||'');
                  disp=tk.style.display;
                  if(performance.now()-t0<700) requestAnimationFrame(f); else res();
                }
                requestAnimationFrame(f);
              });
              const cs=getComputedStyle(tk);
              const frac=xs.filter(v=>Math.abs(v-Math.round(v))>0.01).length;
              // 같은 started_at 으로 UPDATE 가 다시 와도 기준선을 유지해 위치가 튀지 않는다
              const before=xs[xs.length-1];
              window.update(DATA+started);
              await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
              const after=parseFloat((/translate3d\(([-0-9.]+)px/.exec(tk.style.transform||'')||[])[1]);
              // 새 재생(started_at 변경)이면 새 기준선
              window.update(DATA+(Date.now()));
              await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
              const restarted=parseFloat((/translate3d\(([-0-9.]+)px/.exec(tk.style.transform||'')||[])[1]);
              const st=tk.style.left||'';
              window.stop();
              return {n:xs.length, frac, lefts:[...lefts], willChange:cs.willChange, disp,
                      first:xs[0], last:before, after, restarted, leftStyle:st,
                      stopDisp:document.getElementById('band').style.display,
                      dbg:window.__scrollDebug()};
            }""")
            self.assertGreaterEqual(r["n"], 28, r)                       # 700ms 동안 rAF 로 여러 프레임 진행
            self.assertGreaterEqual(r["frac"], int(r["n"] * 0.9), "프레임 좌표가 서브픽셀(소수)이어야 한다")
            self.assertEqual(r["lefts"], [""], "left 레이아웃 속성은 매 프레임 바꾸지 않는다")
            self.assertEqual(r["leftStyle"], "")
            self.assertIn("transform", r["willChange"])
            self.assertEqual(r["disp"], "block")
            self.assertLess(r["last"], r["first"], "왼쪽 방향 스크롤은 x 가 감소해야 한다")
            self.assertGreater(r["first"] - r["last"], 120, "약 380px/s × 0.65s 만큼 실제로 이동")
            self.assertLess(abs(r["after"] - r["last"]), 40, "같은 started_at 재전송에서 위치가 튀지 않는다")
            self.assertGreater(r["restarted"], r["after"] + 200, "새 재생(started_at 변경)이면 기준선을 다시 잡는다")
            self.assertEqual(r["stopDisp"], "none")
            self.assertEqual(errs, [])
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

    def test_02_broadcast_scroll_preview_raf_fps_and_stops(self):
        """방송송출 미리보기: 활성 스크롤 재생 중 rAF 루프가 기존 20fps(50ms 틱)보다 유의미하게 많이 그리고, 정지하면 멈춘다."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              """ + _MAKE_SCROLL_JS + """
              let pgm=0,pvw=0;
              const origPgm=drawCgPgm; window.drawCgPgm=function(f){pgm++;return origPgm(f);};
              const origPvw=drawCgPvw; window.drawCgPvw=function(l,f){pvw++;return origPvw(l,f);};
              openPage('broadcast'); await wait(350);
              state.cgRunning=false; document.getElementById('cgFade').value='0';
              const idx=state.scenes.indexOf(sc);
              setCgPgm(idx); setCgPreview(idx); setCgCursor(idx); renderScenes(); await wait(60);
              cgTake(); await wait(160);
              const lead={phase:state.scrollSeq.phase, raf:state.scrollPreviewRaf};
              scrollSeqPlay();
              await wait(120);
              // 미리보기 캔버스가 실제로 움직이는지 — 하단 띠 영역 서명이 시간에 따라 달라진다
              const cv=document.getElementById('cvCgPgm');
              const sig=()=>{const d=cv.getContext('2d').getImageData(200,980,1600,80).data;let s=0;for(let i=0;i<d.length;i+=64)s=(s*31+d[i])>>>0;return s;};
              const s1=sig();
              pgm=0;pvw=0;
              const t0=performance.now();
              await wait(1000);
              const dt=performance.now()-t0;
              const draws=pgm+pvw;
              const fps=+(draws*1000/dt).toFixed(1);
              const rafDuring=state.scrollPreviewRaf;
              await wait(80);
              const s2=sig();
              scrollSeqStopNow(); await wait(250);
              pgm=0;pvw=0;
              await wait(500);
              const stopped={draws:pgm+pvw, raf:state.scrollPreviewRaf, phase:state.scrollSeq.phase};
              state.cgRunning=false;
              return {lead, draws, fps, rafDuring, moved:(s1!==s2), stopped};
            }""")
            self.assertEqual(r["lead"]["phase"], "lead")
            self.assertGreater(r["lead"]["raf"], 0)                     # 활성 스크롤(대기) — rAF 루프 가동
            self.assertGreater(r["rafDuring"], 0, r)                    # 재생 중 rAF 루프 가동
            # 기존 50ms 틱(20fps) 대비 유의미하게 높은 프레임 수 (헤드리스 소프트웨어 캔버스 측정치)
            self.assertGreaterEqual(r["draws"], 24, r)
            self.assertGreaterEqual(r["fps"], 24.0, r)
            self.assertTrue(r["moved"], "미리보기 하단 띠가 실제로 움직여야 한다")
            self.assertEqual(r["stopped"]["phase"], "out")
            self.assertEqual(r["stopped"]["raf"], 0, "정지하면 rAF 루프가 멈춘다")
            # 정지 후 남는 PVW 스크롤 장면은 기존 50ms 보완 그리기(약 20fps) 수준만 유지 — rAF 루프는 돌지 않는다
            self.assertLessEqual(r["stopped"]["draws"], 25, r)
            self.assertEqual(errs, [])

    def test_03_logo_scroll_preview_raf_fps_and_stops(self):
        """로고송출 탭: 활성 스크롤 재생 중 기존 +80ms(12fps) 제한 대신 rAF 주기로 그린다. 정지하면 멈춘다."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              """ + _MAKE_SCROLL_JS + """
              openPage('logo'); await wait(350);
              let stage=0;
              const origStage=drawLogoStage; window.drawLogoStage=function(){stage++;return origStage.apply(this,arguments);};
              state.logoItems=[]; state.logoSelected=null; state.logoPgmId=null; state.logoPresets=[];
              const it=addLogoItem(makeLogoDataUrl(80,40,(x,w,h)=>{x.fillStyle='#ff0000';x.fillRect(0,0,w,h);}),'테스트로고',{x:1400,y:80,w:300,h:150,duration:0});
              state.logoPgmId=it.id; state.logoMaster=true; state.logoPlay.playing=false;
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.outputState='off';
              state.logoOut.sending=false; state.logoOut.toggling=false; state.logoOut.forceAir=false;
              state.logoOut.dirty=false; state.logoOut.fadeUntil=0;
              state.logoScrollSel=sc.id; renderLogoScrollPanel();
              await wait(200);
              document.getElementById('btnLogoScrollOn').click();
              await wait(100);
              stage=0;
              const t0=performance.now();
              await wait(1000);
              const dt=performance.now()-t0;
              const draws=stage, fps=+(draws*1000/dt).toFixed(1), rafDuring=state.scrollPreviewRaf;
              document.getElementById('btnLogoScrollOn').click(); await wait(250);
              stage=0; await wait(500);
              const stopped={draws:stage, raf:state.scrollPreviewRaf, phase:state.scrollSeq.phase};
              state.logoOut.running=false; state.logoOut.onAir=false; state.logoOut.outputState='off';
              return {draws, fps, rafDuring, stopped};
            }""")
            self.assertGreater(r["rafDuring"], 0, r)
            self.assertGreaterEqual(r["draws"], 30, r)                  # 기존 약 12fps → rAF 주기
            self.assertGreaterEqual(r["fps"], 30.0, r)
            self.assertEqual(r["stopped"]["phase"], "idle")
            self.assertEqual(r["stopped"]["raf"], 0)
            self.assertEqual(r["stopped"]["draws"], 0)
            self.assertEqual(errs, [])

    def test_04_native_engine_frame_pacing_scroll(self):
        """자체 엔진 송출: 활성 스크롤 재생 중 기존 50ms(20fps) 보다 빠른 적응 간격으로 프레임을 보낸다.
        sending 단일 비행(동시 전송 1)·순번 단조 증가·대기/정지 시 무전송."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              """ + _MAKE_SCROLL_JS + """
              const realFetch=window.fetch.bind(window);
              const frames=[]; let inflight=0, maxIn=0;
              window.fetch=(u,o)=>{
                const s=String(u);
                if(s.startsWith('/api/cg/frame')){
                  inflight++; maxIn=Math.max(maxIn,inflight);
                  frames.push({t:performance.now(), seq:+o.headers['X-Frame-Seq']});
                  inflight--;
                  return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,alive:true,frames:frames.length,fill:'F',key:'K',format:'1080i59.94',error:'',last_error:''})});
                }
                if(s.startsWith('/api/cg/status')||s.startsWith('/api/cg/clear'))
                  return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,alive:true,frames:frames.length,fill:'F',key:'K',format:'1080i59.94',error:'',last_error:''})});
                return realFetch(u,o);
              };
              openPage('broadcast'); await wait(350);
              state.cgRunning=true; document.getElementById('cgFade').value='0'; state.engineMode='native';
              const idx=state.scenes.indexOf(sc);
              setCgCursor(idx); setCgPreview(idx); renderScenes(); await wait(80);
              await cgTake(); await wait(150);
              const lead={phase:state.scrollSeq.phase, frames:frames.length};
              const leadFrames=[]; const n0=frames.length;
              await wait(350);
              const leadSent=frames.length-n0;       // 대기(lead) 중에는 정지 화면이라 프레임을 보내지 않는다
              scrollSeqPlay();
              await wait(120);
              frames.length=0; maxIn=0;
              const t0=performance.now();
              await wait(1000);
              const dt=performance.now()-t0;
              const f=frames.slice();
              const n=f.length, fps=+(n*1000/dt).toFixed(1);
              const seqs=f.map(x=>x.seq);
              const mono=seqs.every((v,i)=>i===0||v>seqs[i-1]);
              let maxGap=0; for(let i=1;i<f.length;i++)maxGap=Math.max(maxGap,f[i].t-f[i-1].t);
              const interval=state.cgFrameInterval;
              scrollSeqStopNow(); await wait(250);
              frames.length=0; await wait(450);
              const stopped={frames:frames.length, raf:state.scrollPreviewRaf};
              state.cgRunning=false;
              return {lead, leadSent, n, fps, mono, maxIn, maxGap:+maxGap.toFixed(1), interval, stopped};
            }""")
            self.assertEqual(r["lead"]["phase"], "lead")
            self.assertGreaterEqual(r["lead"]["frames"], 1)              # TAKE 프레임 1장
            self.assertEqual(r["leadSent"], 0, "대기(lead) 중 정지 화면은 송출 프레임을 반복 전송하지 않는다")
            self.assertGreaterEqual(r["n"], 30, r)                       # 기존 50ms(20fps) 대비 크게 향상
            self.assertGreaterEqual(r["fps"], 30.0, r)
            self.assertTrue(r["mono"], "frameSeq 가 단조 증가해야 한다")
            self.assertEqual(r["maxIn"], 1, "sending 단일 비행 유지")
            self.assertLessEqual(r["maxGap"], 60.0, r)
            self.assertLessEqual(r["interval"], 33, "적응 간격이 33ms 이하로 좁혀져야 한다")
            self.assertEqual(r["stopped"]["frames"], 0, "정지 후에는 송출 프레임을 보내지 않는다")
            self.assertEqual(r["stopped"]["raf"], 0)
            self.assertEqual(errs, [])

    def test_05_static_screen_no_raf_loop(self):
        """정적 화면: 스크롤·GIF·영상이 없으면 미리보기 rAF 루프가 돌지 않고 미리보기 다시 그리기도 없다.
        (스크롤 장면이 PVW 에 있고 재생 전이면 rAF 루프는 돌지 않는다 — 기존 50ms 보완 그리기만 유지)"""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              """ + _MAKE_SCROLL_JS + """
              const realFetch=window.fetch.bind(window);
              let frames=0;
              window.fetch=(u,o)=>{
                const s=String(u);
                if(s.startsWith('/api/cg/frame')){frames++;return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,alive:true,frames,fill:'F',key:'K',format:'1080i59.94',error:'',last_error:''})});}
                if(s.startsWith('/api/cg/status')||s.startsWith('/api/cg/clear'))
                  return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,alive:true,frames,fill:'F',key:'K',format:'1080i59.94',error:'',last_error:''})});
                return realFetch(u,o);
              };
              let pgm=0,pvw=0;
              const origPgm=drawCgPgm; window.drawCgPgm=function(f){pgm++;return origPgm(f);};
              const origPvw=drawCgPvw; window.drawCgPvw=function(l,f){pvw++;return origPvw(l,f);};
              openPage('broadcast'); await wait(350);
              state.cgRunning=true; document.getElementById('cgFade').value='0';
              // 정적 뉴스 장면을 PGM/PVW 에 두고 스크롤 시퀀스는 정지
              const news=state.scenes.find(s=>s.type==='news');
              const fi=state.scenes.findIndex(s=>s.type==='fun');
              if(news)setCgPgm(state.scenes.indexOf(news));
              if(fi>=0)setCgPreview(fi);
              scrollSeqReset(); renderScenes(); drawCgPvw(true);
              await wait(300);
              pgm=0;pvw=0;frames=0;
              await wait(600);
              const staticNews={pgm,pvw,frames,raf:state.scrollPreviewRaf};
              // 스크롤 장면을 PVW 에 두어도 재생 전이면 rAF 루프는 돌지 않는다(기존 50ms 보완 그리기만)
              state.cgRunning=false;
              setCgPreview(state.scenes.indexOf(sc)); scrollSeqReset(); renderScenes(); drawCgPvw(true);
              await wait(200);
              pgm=0;pvw=0; let rafWhile=0; await wait(600); rafWhile=state.scrollPreviewRaf;
              const staticScrollPvw={pgm,pvw,raf:rafWhile};
              return {staticNews, staticScrollPvw};
            }""")
            self.assertEqual(r["staticNews"]["pgm"] + r["staticNews"]["pvw"], 0, r)
            self.assertEqual(r["staticNews"]["frames"], 0, r)
            self.assertEqual(r["staticNews"]["raf"], 0)
            self.assertEqual(r["staticScrollPvw"]["raf"], 0, "정지 스크롤 PVW 에서는 rAF 루프가 돌지 않는다")
            self.assertEqual(errs, [])

    def test_06_casparcg_mode_skips_scroll_frame_post(self):
        """CasparCG 모드: 스크롤 레이어(20)는 템플릿이 직접 흐르므로 /api/cg/frame(scroll) 을 보내지 않는다."""
        with _pw_page() as (page, errs):
            r = page.evaluate("""async () => {
              """ + _MAKE_SCROLL_JS + """
              const realFetch=window.fetch.bind(window);
              let scrollPosts=0, otherPosts=0;
              window.fetch=(u,o)=>{
                const s=String(u);
                if(s.startsWith('/api/cg/frame')){
                  if(s.includes('scene_type=scroll'))scrollPosts++; else otherPosts++;
                  return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,alive:true,casparcg_active:true,frames:0,fill:'F',key:'K',format:'1080i59.94',error:'',last_error:''})});
                }
                if(s.startsWith('/api/cg/status'))return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,alive:true,casparcg_active:true,frames:0,error:'',last_error:''})});
                if(s.startsWith('/api/cg/clear'))return Promise.resolve({ok:true,json:async()=>({ok:true,running:true,alive:true,casparcg_active:true,frames:0,error:'',last_error:''})});
                return realFetch(u,o);
              };
              openPage('broadcast'); await wait(350);
              state.cgRunning=true; document.getElementById('cgFade').value='0'; state.engineMode='casparcg';
              const idx=state.scenes.indexOf(sc);
              setCgCursor(idx); setCgPreview(idx); renderScenes(); await wait(80);
              await cgTake(); await wait(100);
              scrollPosts=0; otherPosts=0;
              scrollSeqPlay();
              await wait(700);
              const during={scrollPosts, otherPosts, raf:state.scrollPreviewRaf, phase:state.scrollSeq.phase};
              scrollSeqStopNow(); await wait(150);
              state.cgRunning=false; state.engineMode='native';
              return during;
            }""")
            self.assertEqual(r["phase"], "playing")
            self.assertEqual(r["scrollPosts"], 0, "CasparCG 모드는 스크롤 프레임을 보내지 않는다")
            self.assertGreater(r["raf"], 0, "미리보기 rAF 루프는 계속 돈다")
            self.assertEqual(errs, [])


if __name__ == "__main__":
    unittest.main()
