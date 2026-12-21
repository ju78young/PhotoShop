## LiveCG Studio v1.6.17

v1.6.16 실사용에서 `LOGO 송출 OFF`를 눌러도 반응이 없던 문제를 고쳤습니다. 원인은 화면(`index.html`, 새 단일 토글 버튼)은 새 버전인데 브라우저/WebView 가 옛 `app.js`를 HTTP 캐시로 계속 쓰면서 클릭 이벤트가 새 버튼에 연결되지 않았던 것입니다(`Ctrl+Shift+R` 후 정상 동작 확인). 이제 HTML·JS·CSS 응답에 캐시 금지 헤더를 강제하고 스크립트를 `?v=1.6.17`로 불러 업데이트 직후 구버전 스크립트가 남지 않게 했습니다. 함께 `LOGO 송출 OFF` 잠금 방어와 PGM 미리보기 페이드 아웃을 재검증했고, 로고송출 탭 **모든 영역의 우클릭 메뉴(PGM 캔버스 포함)**와 **목록 화면 상시 `＋ 파일 추가` 버튼**을 넣었습니다.

### 1. 정적 파일 캐시 금지 헤더 (`server.py`) + `?v=1.6.17` (`index.html`)

- `Handler`가 HTML·JS·CSS(`/`, `/index.html`, `*.js`, `*.css`, `/static/` 아래 같은 확장자) 응답에 항상 `Cache-Control: no-store, no-cache, must-revalidate, max-age=0`, `Pragma: no-cache`, `Expires: 0`을 강제합니다(`send_header`/`end_headers` 오버라이드 — 토큰이 주입되는 index.html 경로와 `SimpleHTTPRequestHandler` 경로 모두).
- 글꼴(`/fonts/`)·로고 원본(`/logos/`)·API JSON의 기존 캐시 정책은 그대로입니다.
- `index.html` 은 `<script src="stickers.js?v=1.6.17">`, `<script src="app.js?v=1.6.17">`로 불러 구버전 스크립트가 절대 남지 않습니다.

### 2. `LOGO 송출 OFF` 잠금 방어 (`app.js`)

- `state.logoOut.busy`/`toggling` 잠금이 응답 없는 요청으로 굳어도 `LOGO_LOCK_STALE_MS`(8초)가 지나면 저절로 풀립니다(`logoOutBusyFresh`/`logoOutTogglingFresh`/`logoOutLocked`).
- **ON AIR 상태에서는 잠금과 상관없이 `LOGO 송출 OFF`를 우선 처리**합니다(`logoBroadcastOff(true)`).
- ON·장치 끄기·화면 비우기·`로고 표시 ON` 체크박스도 같은 잠금 판정과 시각 기록(`busyAt`/`togglingAt`)을 씁니다.

### 3. PGM 미리보기 페이드 아웃 재검증

- `LOGO 송출 OFF` 직후 `logoFadeOutOnly()`가 `logoPgmFadeStart({kind:"out"})`를 걸고 `requestAnimationFrame`으로 `#cvLogoPgm`을 450ms 동안 1→0으로 매 프레임 페이드 아웃한 뒤 `PGM 없음`으로 떨어뜨립니다.
- 브라우저 테스트에서 `t≈0ms`·`200ms`·`550ms`의 PGM 픽셀을 직접 측정해 단계적으로 옅어지다(0ms 거의 원래 색 → 200ms 약 60% → 550ms 완전히 빈 화면) `송출 로고 없음`·탈리 OFF가 되는 것을 확인했습니다.

### 4. 우클릭 컨텍스트 메뉴 전 영역 활성화 (`#logoCtxMenu`)

- `#logoItemList` 행 → 기존 로고 항목 메뉴(+ `📁 파일에서 로고 추가...`). **빈 영역** → `📁 파일에서 로고 추가...`·`＋ 빈 페이지 추가`·`＋ UBC 기본 로고 추가`·`▶ 전체 순환`·`■ 플레이리스트 정지`·`⭐ 기본 세트 채우기`.
- `#logoPresetList` 행 → 세트 메뉴. `📁 로고 세트` 영역 빈 곳 → `＋ 현재 구성으로 새 세트 추가`·`📤 로고 세트 내보내기`·`📥 로고 세트 불러오기...`·`⭐ 기본 세트 채우기`.
- `#cvLogoPvw` 에 이어 **`#cvLogoPgm` 에도 우클릭 메뉴** — `● LOGO 송출 ON/OFF`(현재 상태에 따라 라벨 전환)·`⬛ 로고 화면 비우기`·`✏ 편집모드 켜기`/`📡 송출모드로 전환`·편집 대상(`🏷 로고`/`⏱ 시계`/`🌤 날씨`, 편집모드일 때)·`📁 파일에서 로고 추가...`·`🔌 덱링크 장치 끄기`.
- 모든 핸들러가 `preventDefault()` + `stopPropagation()`으로 브라우저 기본 메뉴를 막고 `#logoCtxMenu`(z-index 99999)를 화면 안으로 클램핑해 띄웁니다.

### 5. 목록 화면 상시 `＋ 파일 추가` (송출모드 포함)

- 좌측 `📋 로고 순서` 목록 바로 위에 `＋ 파일 추가`(`#btnLogoListAddFile`)와 `＋ 빈 페이지`(`#btnLogoListAddBlank`)를 두었고 **`📡 송출모드`에서도 항상 보입니다**(기존 파일 추가 줄은 편집모드에서만 보임).
- 누르면 `#logoAddFile` 파일 선택창이 열려 PNG·SVG·GIF·영상 로고를 목록에 바로 추가합니다. 목록 우클릭 메뉴에도 `📁 파일에서 로고 추가...`를 넣었습니다.

### 검증 결과

- `TestV1617CacheAndLogoMenu` 신규 추가 — 캐시 금지 헤더(HTML·JS·CSS·HEAD, 글꼴 캐시 유지), `?v=1.6.17` 쿼리, 잠금이 굳어도 ON AIR 면 OFF 우선·8초 스테일 해제, PGM 페이드 아웃 t=0/200/550ms 픽셀 측정, 실제 마우스 우클릭으로 6개 영역 메뉴 표시·최상단(`elementFromPoint`)·기본 메뉴 차단·항목 클릭 동작, 송출모드에서 `＋ 파일 추가` 버튼 노출과 파일 선택창 호출을 검증합니다.
- 전체 테스트 `pytest tests/test_app.py` 통과(214개).
