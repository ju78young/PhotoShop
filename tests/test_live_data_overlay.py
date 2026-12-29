"""실시간 데이터 송출 레이어(feature/live-data-overlay) 회귀 테스트.

자막 제작 확장이 아니라 송출기 역할 강화: 상시 스크롤 티커, 로고 움직임,
데이터 상태 패널이 기존 로고/시계/날씨 합성 지점에 얹히는지 확인한다.
"""
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class LiveDataOverlayTest(unittest.TestCase):
    def test_script_loaded_after_app(self):
        html = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
        self.assertIn("live-data-overlay.js", html)
        # v1.7.0: app.js 가 도메인별 js/*.js 로 나뉘어, 마지막 앱 모듈(boot.js) 뒤에 오버레이가 로드된다
        self.assertIn("js/boot.js", html)
        self.assertLess(html.index("js/boot.js"), html.index("live-data-overlay.js"))

    def test_overlay_hooks_existing_composition(self):
        js = (ROOT / "static" / "live-data-overlay.js").read_text(encoding="utf-8")
        # 기존 합성 지점(로고 PVW/PGM·LOGO_OUT 공통)에 티커를 얹는다
        self.assertIn("drawLogoClockWeatherLayers", js)
        self.assertIn("drawTickerLayer", js)
        # 로고 움직임은 기존 항목 그리기를 감싼다 (GIF/영상 로고도 그대로)
        self.assertIn("drawLogoItemAt", js)
        self.assertIn("motionTransform", js)
        # 기존 운용 키를 새로 가로채지 않는다
        self.assertNotIn("addEventListener(\"keydown\"", js)
        # 스크롤은 날씨 옆에 붙고, 버튼 순서는 시계-날씨-스크롤
        self.assertIn("getOverlayRect(\"weather\"", js)
        self.assertIn("insertBefore(btn,weatherBtn.nextSibling)", js)
        # 인/아웃 애니메이션 선택지
        for mode in ("fade", "slide", "side", "wipe", "bounce"):
            self.assertIn(mode, js)
        # v1.7.0: v1.6.22에서 숨겼던 스크롤 탭을 다시 표시한다(숨김 코드 제거) · 패널은 닫힌 채로 시작
        self.assertNotIn('querySelectorAll(\'button[data-page="scroll"]\')', js)
        self.assertIn('panel.dataset.open="0"', js)
        # 폰트 지정: 내장 목록 재사용 + 시스템 폰트 + 폰트 파일(기존 업로드 경로)
        self.assertIn("ldCaptionFont", js)
        self.assertIn("ldTickerFont", js)
        self.assertIn("queryLocalFonts", js)
        self.assertIn("addUserFontFiles", js)
        # 텍스트 파일 불러오기 + 세트 프리셋
        self.assertIn("ldTickerTxt", js)
        self.assertIn("ldSetSave", js)
        # 로고 ON/OFF 큰 스위치: 기존 로고 표시 체크박스를 눌러 페이드 로직 재사용
        self.assertIn("btnLayerLogo", js)
        self.assertIn("logoMasterOn", js)
        # 반복 횟수 설정(기본 2회 후 자동 아웃, 계속 반복 옵션)
        self.assertIn("ldTickerRepeat", js)
        self.assertIn("tickerRepeat:2", js)
        self.assertIn("계속 반복", js)

    def test_pure_functions_with_node(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node 없음")
        code = (
            "global.window=global;"
            "global.localStorage={getItem:()=>null,setItem:()=>{}};"
            "require('./static/live-data-overlay.js');"
            "const L=window.LiveDataOverlay;"
            "if(L.tickerOffset(1000,0,360,5)!==180)process.exit(1);"
            "if(L.motionTransform('none',123,8).scale!==1)process.exit(2);"
            "if(!(Math.abs(L.motionTransform('float',1000,8).dy)>0))process.exit(3);"
            "if(!L.overlayAnimated({tickerOn:true,tickerText:'x',logoMotion:'none'}))process.exit(4);"
            "if(L.overlayAnimated({tickerOn:false,tickerText:'',logoMotion:'none'}))process.exit(5);"
            "if(L.tickerAnimState('fade',0).alpha!==0)process.exit(6);"
            "if(L.tickerAnimState('fade',1).alpha!==1)process.exit(7);"
            "if(!(L.tickerAnimState('slide',0).slide>0))process.exit(8);"
            "if(!(L.tickerAnimState('side',0).side>0))process.exit(9);"
            "if(L.tickerAnimState('wipe',0).wipe!==0)process.exit(10);"
            "if(L.tickerAnimState('wipe',1).wipe!==1)process.exit(11);"
            "if(L.tickerAnimState('bounce',1).slide!==0)process.exit(12);"
            "if(L.tickerAnimState('none',0).alpha!==1)process.exit(13);"
            "if(L.fontCss(800,52,'Pretendard').indexOf('800 52px')!==0)process.exit(14);"
            "if(L.fontCss(999,52,'Pretendard').indexOf('800 ')!==0)process.exit(15);"
            "if(L.defaults.captionFont!=='Pretendard'||L.defaults.tickerWeight!==800)process.exit(16);"
            "const lines=L.parseTickerText('첫째\\r\\n\\n둘째\\n','lines');"
            "if(lines.length!==2||lines[0]!=='첫째')process.exit(17);"
            "if(L.parseTickerText('가\\n나','whole')[0]!=='가 나')process.exit(18);"
            "const ansi=new Uint8Array([0xC7,0xD1,0xB1,0xB9]);"  # EUC-KR '한국'
            "if(L.decodeTextBytes(ansi.buffer)!=='한국')process.exit(19);"
            "const utf8=new TextEncoder().encode('울산');"
            "if(L.decodeTextBytes(utf8.buffer)!=='울산')process.exit(20);"
            "const snap=L.snapshotSet({tickerText:'x',tickerFont:'Jua',captionSize:64,other:1});"
            "if(snap.tickerFont!=='Jua'||snap.other!==undefined)process.exit(21);"
            # 반복: 속도5=180px/s, span360 -> 한 바퀴 2초. 2회=4초 뒤 자동 아웃
            "if(L.defaults.tickerRepeat!==2)process.exit(22);"
            "if(L.tickerPasses(3999,0,360,5)!==1)process.exit(23);"
            "if(L.tickerPasses(4000,0,360,5)!==2)process.exit(24);"
            "if(L.tickerShouldAutoOut(3999,0,360,5,2))process.exit(25);"
            "if(!L.tickerShouldAutoOut(4000,0,360,5,2))process.exit(26);"
            "if(L.tickerShouldAutoOut(999999,0,360,5,0))process.exit(27);"  # 계속 반복
            "if(!L.tickerShouldAutoOut(2000,0,360,5,1))process.exit(28);"
            "if(L.snapshotSet({tickerRepeat:3}).tickerRepeat!==3)process.exit(29);"
            "console.log('ok');"
        )
        r = subprocess.run([node, "-e", code], cwd=ROOT, capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)


if __name__ == "__main__":
    unittest.main()
