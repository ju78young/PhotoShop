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
        self.assertLess(html.index("app.js"), html.index("live-data-overlay.js"))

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
            "console.log('ok');"
        )
        r = subprocess.run([node, "-e", code], cwd=ROOT, capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)


if __name__ == "__main__":
    unittest.main()
