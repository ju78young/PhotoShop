# LiveCG Studio (PhotoShop) — 방송용 이미지 편집기

포토샵 구독 없이, 방송 현장에서 자주 쓰는 작업만 모아 만든 무료 프로그램입니다.
**설치형(`LiveCGStudio-Setup-v<버전>.exe`)으로 설치해 바로가기로 실행**하고, 사진은 내 컴퓨터 안에서만 처리됩니다.

제작: Jang Juyoung

## 기능

- **작업창**: 화면에 꽉 차게 열리고 작업창은 스크롤되지 않습니다. 모니터 설정에서 **1920×1080 / QHD(2560×1440)**에 맞출 수 있고, 색상·글자 크기·폰트 같은 기본 설정은 **아래쪽 메뉴**에 있습니다. 여권사진은 누끼·변환 안에서 들어갑니다.
- **AI 자동 누끼 · 변환**: 웹페이지 주소를 넣으면 페이지 속 이미지를 전부 가져와, 캡처를 붙여넣거나(Ctrl+V) 파일을 여러 개 골라도 **BiRefNet lite AI 모델(MIT)**이 자동으로 누끼를 따서 하나하나 저장할 수 있습니다. 모델(약 100MB)은 처음 한 번만 내려받아 보관하고, 사진은 내 컴퓨터 안에서만 처리됩니다. 배경 클릭, **영역을 마우스로 긁어 그 부분만 남기기/지우기**로 손 다듬기, 배경 채우기, PNG·TGA·JPG·WEBP 저장도 됩니다.
- **여권사진**: 35×45mm(413×531px) 안내선에 맞춰 끌어서 위치 조정, 확대·기울기, 배경색, 1장 저장과 4×6인치 인화용 8장 배열 저장.
- **뉴스자막**: 1920×1080. 실제 방송 자막 **형태 6종**(하단 제목바 · 싱크자막 · 속보 바 · 이름자막 · 정보 박스 · 토네이도 기본형) 템플릿. 글자 스타일(B·I·테두리·그림자·자간·정렬)·색·폰트를 고쳐 **내 템플릿으로 저장**할 수 있고, 로고는 PNG/GIF 이미지로 올려 왼쪽 블록에 넣습니다(GIF 계속 재생). **↔ 스크롤** 탭에서 스크롤 띠자막(하단 스크롤·속보 스크롤)을 편집해 방송송출 목록에 넣습니다. 왼쪽에는 현재 방송송출 목록이 있어 눌러서 불러오고 수정 저장할 수 있습니다.
- **예능자막**: 런닝맨·1박 2일·나 혼자 산다·유 퀴즈·놀면 뭐하니?·전지적 참견 시점·미운 우리 새끼·나는 SOLO·지구오락실·흑백요리사 등 프로그램별 템플릿, 내 템플릿 저장 가능. **✂ 누끼·변환은 v1.8.5부터 이 예능자막 탭 안쪽 서브탭**입니다.
- **방송송출 (장면 플레이리스트)**: Play-Recoder처럼 왼쪽에 **썸네일이 있는 장면 플레이리스트**가 있고, 가운데에 **PVW 스탠바이 / PGM 송출 모니터**가 나란히 있습니다. 비주얼리서치 토네이도 CG처럼 왼쪽 **페이지 목록**이 **한 번에 20~30줄** 보이고, ↑↓로 장면을 고른 뒤 **엔터는 스탠바이만**, **스페이스바는 TAKE 송출**(다음 장면 자동 스탠바이)입니다. 급한 수정은 방송송출 화면의 **페이지 편집(급한 수정) 칸**에서 제목·부제·이름 등을 바로 고치면 PVW/PGM에 즉시 반영됩니다. 파이널컷 프로·프리미어에서 내보낸 **자막 파일(SRT·VTT·FCPXML·프리미어 XML)**을 [자막 불러오기]로 페이지 목록에 한꺼번에 넣을 수 있습니다(글자·시간만 가져오고 모양은 고른 뉴스/예능 템플릿 사용, .mogrt 디자인 자체는 재현 불가). 장면마다 [▶ 송출]로 바로 내보낼 수도 있습니다. 장면은 뉴스·예능·썸네일을 쌓아 장마다 편집(자동 저장)하고, 저장 목록을 **PNG/TGA 선택**해 ZIP으로 한꺼번에(001부터) 또는 하나하나 내보냅니다. **네이버 시계 연동** 방송사 시계, **하단 스크롤 흘리기**를 얹을 수 있습니다. 덱링크 Fill/Key 분리 출력(1080i59.94 기본, Shaped/Straight, Key 반전)으로 스위처 DSK에 물리는 문자발생기로 쓸 수 있으며, 덱링크 포함 ffmpeg 빌드와 Blackmagic Desktop Video가 필요합니다.
- **🏷️ 로고송출 (방송송출과 같은 2분할 PVW/PGM · 로고 전용 DeckLink Fill/Key 별도 송출)**: `📡 방송송출` 바로 오른쪽 탭입니다. `📡 방송송출`과 같은 **상단 툴바 + 왼쪽 `로고송출 목록` + 가운데 2분할 `PVW 스탠바이` / `PGM 송출` + 하단 설정** 구조로, 선택한 슬롯 하나가 PVW에 올라가고 **TAKE**를 누르면 기존 로고를 `clearRect`로 깨끗이 지운 뒤 새 로고 하나만 PGM으로 절체합니다(기본 단일 슬롯 · `겹침 표시`를 켤 때만 체크한 로고를 동시에 표시). 툴바에 **스탠바이 · TAKE · 다음 TAKE · 화면 비우기 · 시계 · LIVE · 로고 송출 켜기/끄기**를 두고, PVW 화면에서 로고를 끌어 위치·모서리로 크기·휠로 투명도를 조절합니다. **실제 UBC 방송 스타일**의 투명 배경 로고 `UBC`, `UBC | SBS`, `UBC + 시계`(2줄째 `21(월) | 07:02` 실시간), `UBC | SBS + 시계 LIVE`(시계 오른쪽에 `LIVE` 글자), `UBC 2열 날씨`(울산 | 맑음 / 3°C), `화면해설방송 제작 고지`를 버튼으로 바로 넣을 수 있고, **PNG·SVG·GIF·JPG·WEBP·WebM·MOV·MP4** 파일을 여러 개 한 번에 임포트해 슬롯·플레이리스트·프로그램별 로고 세트로 관리합니다. 방송송출·로고송출은 서로 완전히 독립된 두 번째 DeckLink Fill/Key 파이프라인(4출력 기준 방송송출 1·2번, 로고송출 3·4번 포트)이며, `📡 방송송출` 하단의 **로고송출 미니 리모컨**으로 자막 송출 중에도 로고송출을 켜고 끌 수 있습니다. 방송송출 PGM에는 로고가 합성되지 않습니다. v1.8.2부터 `↔ 스크롤` 탭에서 만든 스크롤 목록이 로고송출 탭의 **📜 스크롤 송출** 패널에 그대로 보이고, 칩을 눌러 선택한 뒤 **[▶ 스크롤 ON]** 을 누르면 로고 출력·PGM 미리보기 하단에 띠가 합성되어 저장된 반복 횟수(기본 2회)를 마치면 자동으로 빠집니다(재생 중 [■ 스크롤 OFF (정지)] 로 즉시 중단). 방송송출 탭의 스크롤은 기존처럼 TAKE 후 스페이스바로 제어합니다.
- **기본 폰트**: 저작권 없는 SIL OFL 폰트(Pretendard·Black Han Sans·Jua·Do Hyeon·Noto Sans KR·Nanum Gothic)를 프로그램에 넣어 뒀습니다.
- **썸네일**: 1280×720 유튜브 썸네일. 배경 사진 끌어서 조정, 어둡게, 큰 제목·배지, 글자 위치, JPG/PNG 저장.

## 사용법

1. 릴리즈에서 **`LiveCGStudio-Setup-v<버전>.exe`(설치형, 현장 표준)** 를 받아 실행합니다. (기존 단일 파일 `PhotoShop.exe` · 포터블 ZIP도 병행 배포되지만, 방송 현장 PC에는 설치형을 권장합니다.)
2. 주소창·탭 없는 **앱 창**이 열리면 위쪽 탭에서 작업을 고릅니다. (엣지/크롬이 없으면 기본 브라우저로 열립니다.)
3. 사진을 끌어다 놓고 저장하면, 화면 위쪽에 보이는 **저장 경로** 폴더에 파일이 들어가고 전체 경로가 표시됩니다. 저장 경로는 직접 바꿀 수 있습니다. (설치형은 `LiveCGStudio.exe` + `_internal\` 폴더로 설치되며, 폰트·화면은 `_internal\static` 안에 들어 있고 AI 모델만 처음 한 번 내려받습니다.)
4. 시작 메뉴의 **LiveCG Studio**로 실행합니다. 설치할 때 바탕화면 바로가기를 체크했다면 바탕화면에도 생기고, 오른쪽 위 **[바로가기 만들기]**로 언제든 바탕화면 바로가기를 만들 수 있습니다.
5. 끝낼 때는 오른쪽 위 **[종료]** 버튼을 누르세요. 창만 닫으면 프로그램이 뒤에 남아 있을 수 있습니다.

**업데이트**: 실행하면 자동으로 새 버전을 확인하고, 오른쪽 위 **[🔄 업데이트]** 버튼(또는 설정 탭의 **[업데이트 확인]**)으로 언제든 다시 확인할 수 있습니다. 새 버전이 있으면 화면 위쪽에 **`새 버전 vX.X.X 출시`** 알림과 **[⬇ 릴리즈 페이지(다운로드) 열기]** 버튼이 뜨고, 누르면 GitHub 릴리즈 페이지가 새 창으로 열립니다. 이미 최신이면 `최신 버전입니다 (v1.6.17)`으로 알려 줍니다. (v1.6.13부터 자동 다운로드·재시작 교체는 지원하지 않습니다 — 새 `LiveCGStudio-Setup-v<버전>.exe`를 내려받아 실행해 덮어쓰면 됩니다.)

### 설치형(Setup.exe) — 설치 위치 · 데이터 보존 · 삭제

- **설치 위치**: 기본은 모든 사용자 설치로 `C:\Program Files\LiveCG Studio\` (`LiveCGStudio.exe` + `_internal\`). 관리자 권한이 없으면 설치 첫 화면에서 **내 계정만**을 골라 `%LOCALAPPDATA%\Programs\LiveCG Studio\` 에 설치할 수 있습니다.
- **아이콘**: 시작 메뉴에 `LiveCG Studio` · `LiveCG Studio 제거`가 생기고, 바탕화면 바로가기는 설치할 때 **선택(기본 체크)** 입니다. 설치형에서는 앱이 바탕화면 바로가기를 자동으로 다시 만들지 않고, 화면의 **[바로가기]** 버튼은 그대로 동작합니다.
- **업데이트**: 새 버전 알림 → **[릴리즈 페이지 열기]** → 새 `LiveCGStudio-Setup-v<버전>.exe`를 실행해 덮어쓰면 됩니다. 실행 중인 설치형 앱은 설치 관리자가 닫고 교체합니다.
- **사용자 데이터 보존(업데이트 · 재설치 · 삭제 때도 유지)**:
  - 서버 데이터: `%APPDATA%\PhotoShop\` — `settings.json`, `ai_config.json`, `fonts\`, `templates\`, `logos\`
  - 화면 목록 · 로고 세트 · 템플릿(`localStorage`): 앱 창 주소 `http://127.0.0.1:8795` 출처에 저장되어, 포트가 그대로라 보존됩니다.
  - 설치형은 위 폴더를 지우지 않습니다. 완전히 지우려면 제거 뒤 `%APPDATA%\PhotoShop` 폴더를 직접 삭제하세요.
- **삭제**: Windows **설정 → 앱 → 설치된 앱**(또는 제어판 → 프로그램 및 기능)에서 `LiveCG Studio` 제거, 또는 시작 메뉴의 **LiveCG Studio 제거**. 프로그램 파일 · 아이콘 · 시작 메뉴가 정리되고 사용자 데이터는 남습니다.
- **ffmpeg(DeckLink 송출용)**: 설치 폴더 최상위 `{app}\ffmpeg.exe` 에 두면 인식합니다(Program Files 에 쓰려면 관리자 권한 필요 — 설정의 사용자 지정 ffmpeg 경로를 쓰는 편이 간단합니다).
- **병행 파일**: `LiveCGStudio-Portable-v<버전>-windows.zip`(압축을 풀면 최상위에 `LiveCGStudio.exe`), `PhotoShop.exe` · `PhotoShop-windows.zip`(기존 단일 파일 호환용 — 가볍게 테스트할 때만).
- **기존 단일 `PhotoShop.exe`에서 옮겨오기**: 옛 앱을 오른쪽 위 **[종료]**로 닫은 뒤 `LiveCGStudio-Setup-v<버전>.exe`를 실행하세요. 같은 `%APPDATA%\PhotoShop` 데이터와 `http://127.0.0.1:8795` 화면 목록을 그대로 이어서 씁니다.

창은 하나만 열립니다. 이미 열려 있을 때 exe를 또 눌러도 새 창이 열리지 않고, 주소로 새 창을 열면 "이미 다른 창에서 열려 있습니다" 안내와 함께 [이 창에서 사용하기] 버튼으로 넘겨받을 수 있습니다.

> **새 exe를 눌렀는데 옛 버전(v1.0.0 등) 화면이 뜨면**: 옛 프로그램이 뒤에 살아 있는 것입니다. v1.2.0부터는 새 exe가 옛 버전을 종료시키고 넘겨받으니 새 exe를 한 번 더 실행하세요. 그래도 안 되면 작업 관리자(Ctrl+Shift+Esc)에서 PhotoShop을 종료한 뒤 새 exe를 실행하세요.

## 개발

- `server.py` — 표준 라이브러리만 쓰는 로컬 서버 (기본 포트 **8795**, `PHOTOSHOP_PORT` 환경변수로 변경 가능. GitHub Actions CI 스모크 테스트(.github/workflows/build-windows.yml)는 `GITHUB_ACTIONS=true`일 때만 `8791`을 써서 그대로 통과합니다.)
- `static/index.html`, `static/app.js` — 화면과 이미지 처리 (브라우저 캔버스)
- 테스트: `python3 -m pytest tests/` (v1.8.6부터 `tests/conftest.py` 가 Open-Meteo·naver 시계 외부 접속을 모의 응답으로 바꿔 오프라인에서도 빠르게 돕니다). Chromium(Playwright)을 띄우는 느린 브라우저 테스트는 `LIVECG_SKIP_BROWSER=1 python3 -m pytest tests/ -q` 로 건너뛰어 빠르게 회귀할 수 있습니다. `python3 -m unittest discover tests` 도 되지만 이때는 외부 접속 모의가 적용되지 않습니다.
- 윈도우 실행 파일은 태그(`v*`)를 밀거나 Actions **Build Windows**를 수동 실행(`workflow_dispatch`, `release_tag` 입력)하면 GitHub Actions가 빌드해 릴리즈에 올립니다.
  - PyInstaller onedir `dist\LiveCGStudio\LiveCGStudio.exe` → Inno Setup `installer\LiveCGStudio.iss` → `dist\LiveCGStudio-Setup-v<버전>.exe` (설치형, 현장 표준). 같은 빌드에서 onedir 포터블 ZIP과 호환용 단일 `PhotoShop.exe` · `PhotoShop-windows.zip`도 함께 만듭니다.
  - 로컬 설치형 빌드(Windows): `iscc /DMyAppVersion=<버전> installer\LiveCGStudio.iss` (사전: `dist\LiveCGStudio\` onedir 결과)
  - Windows 빌드 워크플로는 `.github/workflows/build-windows.yml` 하나입니다(v1.8.6에서 워크플로와 같아진 빌드 초안 파일은 삭제). 토큰에 workflows 권한이 없으면 GitHub 웹 편집기에서 수정하세요.

## 버전

### v1.8.6 — 🔍 버그수정(감사) 보강 · 로고송출 스크롤 카드 3개 바로 노출·카드에서 편집 · 단축키 안전
- **단축키 안전**: 확인창·로고 스크롤 목록·누끼 보관함 같은 대화상자가 열려 있으면 방송송출·로고송출 단축키(방향키·Space·Enter)를 무시하고 대화상자가 키를 처리한다. Ctrl/Alt/Meta 조합키가 함께 눌린 키는 송출·시계·날씨·사용자 단축키로 동작하지 않는다(긴급 비우기 `Alt+Esc`·`Ctrl+Shift+X`는 그대로).
- **저장 안전**: 앱 설정(`settings.json`)을 임시 파일+fsync+`os.replace` 로 원자적 저장하고 실패를 `500 ok:false` 로 전파하며, 깨진 파일은 `settings.json.bak` 으로 보존한다. 저장 파일은 배타 생성(`xb`)으로 덮어쓰기·동시 저장 충돌을 막는다. 장면 목록은 저장 실패 배너를 계속 표시하고, 서버 자동 백업(`/api/store-backup` → `data/backups/store-backup.json`)으로 복구한다(`[서버 백업에서 복구]`).
- **🏷️ 로고송출 스크롤 카드**: 로고 세트처럼 큰 카드 3개(제목·본문 2줄·반복 배지·라벨/속도)를 바로 노출한다. 카드 클릭=선택만, 카드의 ✏ 버튼·두 번 클릭으로 `↔ 스크롤` 탭 편집기로 이동. 3개 초과분은 `[📜 스크롤 목록 전체 (N개)]` 모달에서 고르며, 선택창은 선택만 하고 송출은 `[▶ 스크롤 ON]` 으로만 한다. 상단 툴바 `📜 스크롤` 칩은 로고송출 스크롤 상태와 동기화되고, 왼쪽 패널을 컴팩트하게 유지해 14개 로고가 한눈에 보인다.
- **점검·정리**: 자막·목록 JSON·로고 세트·날씨의 `innerHTML` 경로를 악성 페이로드로 점검(재현 안 됨). 워크플로와 바이트까지 같아진 빌드 초안 파일 삭제, `editor.js`·`logo.js`·`server.py` 분리 계획 문서 `docs/v1.8.6-split-plan.md` 추가(코드 변경 없음).
- **테스트**: 외부 접속(Open-Meteo·naver 시계) 모의 응답과 `LIVECG_SKIP_BROWSER=1` 빠른 회귀 모드 추가. 전체 407건 중 406 passed · 1 skipped · 0 failed(skip 1건은 node 미설치 환경의 `test_live_data_overlay`).
- **버전 표기**: `server.VERSION` · 화면 버전 표시 · 내보내기 JSON `version` · `LOGO_PRESET_EXPORT_VERSION` · `installer/LiveCGStudio.iss` 기본 버전을 `1.8.6` 로 올렸다. **미검증**: Windows 실기기 · 실제 DeckLink/로고 출력 실송출.

### v1.8.5 — ↔ 스크롤 편집 중 정지 미리보기 · [✔ 확인] 재생 · 스크롤 추가/수정 UX · 로고송출 스크롤 목록 선택 · 누끼 → 예능자막 안쪽
- **무엇이 바뀌었나**: `↔ 스크롤` 탭에서 글을 고치는 동안 미리보기 문구가 끝없이 흘러가던 것을 **편집 중에는 정지(문구 첫머리)** 로 두고, **[✔ 확인]** 을 눌러 저장할 때만 반복 횟수만큼 재생한다(재생 중 입력하면 즉시 정지). 실제 송출(`state.scrollSeq`·PVW/PGM·로고송출 스크롤)은 그대로다.
- **스크롤 추가/수정**: 편집 패널 맨 위에 큰 **[＋ 새 스크롤 추가]**, 아래 **[✔ 확인]** 버튼·상태 표시. 템플릿 클릭이 입력한 문구·라벨을 덮어쓰지 않고, '수정 → 새 페이지로 목록 추가' 시 수정하던 항목에 먼저 저장한 뒤 사본을 만든다(제작 초안 workEditing 누수도 차단).
- **🏷️ 로고송출 탭 📜 스크롤 송출**: 작은 칩 대신 **[📜 스크롤 목록 보고 선택]** 버튼 → 제목·본문 여러 줄 미리보기·라벨/속도/글자/반복이 보이는 목록 모달에서 클릭 선택 → **[▶ 스크롤 ON]**(2회 자동 OFF·중복 방지·v1.8.4 부드러움 그대로).
- **✂ 누끼·변환 → 🎉 예능자막 탭 안쪽 서브탭** 으로 이동(상단 탭에서 제거, 기능·ID·API 그대로).
- **테스트**: 신규 `tests/test_scroll_edit_pause.py` 9건, 전체 379건 중 378 passed · 1 skipped · 0 failed. 자세한 내용은 `docs/v1.8.5-scroll-edit-pause.md`.
- **버전 표기**: `server.VERSION` · 화면 버전 표시 · 내보내기 JSON `version` · `LOGO_PRESET_EXPORT_VERSION` · `installer/LiveCGStudio.iss` 기본 버전을 `1.8.5` 로 올렸다. **미검증**: Windows 실기기 · 실제 DeckLink/로고 출력 실송출.

### v1.8.4 — 🎞️ 스크롤 부드러움 개선 (미리보기 rAF · 자체 엔진 프레임 페이싱 · CasparCG 템플릿 GPU 이동)
- **무엇이 바뀌었나**: 스크롤 띠가 미리보기(📡 방송송출 PVW/PGM · 🏷️ 로고송출 · ↔ 스크롤 제작 탭)와 실제 송출(CasparCG 템플릿 · 자체 엔진 DeckLink 프레임)에서 `50ms` 틱(최대 20fps, 로고송출 탭 12fps)으로 '툭툭' 건너뛰던 것을 **둘 다** 부드럽게 고쳤다.
- **미리보기**: 스크롤이 대기/재생 중이거나 GIF·영상이 보이는 동안만 `requestAnimationFrame` 루프(`scrollPreviewRafLoop`)로 약 60fps 로 그린다. 스크롤·GIF·영상이 없는 정적 화면이거나 창이 숨겨지면 루프를 멈춘다(정적 화면 다시 그리기 0회). 로고송출 탭의 `+80ms`(12fps) 제한도 활성 스크롤에서는 해제된다. ↔ 스크롤 제작 탭 미리보기도 33ms(약 30fps) → rAF 주기.
- **자체 엔진 송출**: `sending` 단일 비행을 유지한 채, 스크롤 재생 중에는 이전 프레임이 끝나는 즉시 **16~50ms 적응 간격**(실제 소요 시간 기반, 33ms 초과 과부하 시 후퇴)으로 다음 프레임을 보낸다. 대기(`lead`)·정지 스크롤은 프레임을 반복 전송하지 않고, CasparCG 모드에서는 스크롤 프레임을 보내지 않는다(레이어 20 템플릿이 직접 흐름). 로고 출력도 스크롤 합성 중 같은 적응 간격으로 보낸다. v1.8.3 의 `seq`/`sync_seq` 경합 가드·`cg_engine.py`·`casparcg_adapter.py` 는 그대로다.
- **합성 비용**: 스크롤 장면 합성이 매 프레임 1920×1080 캔버스 3장을 새로 만들던 것을 스크래치 캔버스 재사용으로 바꿔 합성 1회 약 20ms → 약 1ms(헤드리스 측정)로 줄였다. 방금 합성한 PGM 프레임을 다시 합성하지 않고 그대로 전송한다.
- **CasparCG HTML 템플릿(`livecg_scroll.html`)**: 매 프레임 `left` 정수 px(`Math.round`) 대신 `transform: translate3d(소수 px,0,0)`(`will-change: transform`, `left: 0` 고정)로 서브픽셀 이동하고, rAF 타임스탬프(단조 고해상도 시계)로 위치를 계산한다. 외부 `started_at` 은 `update()` 때 한 번만 기준선으로 바꿔 같은 `started_at` 재전송에도 흐름이 튀지 않는다.
- **측정(헤드리스 Chromium · 소프트웨어 캔버스)**: 템플릿 1초 61프레임 모두 서브픽셀·정확히 380px 이동 · 방송송출 미리보기 약 58~61fps · 자체 엔진 송출 프레임 약 40~57fps(최대 간격 29~34ms) · 로고송출 미리보기 약 55~64fps · 로고 출력 약 32~52fps · 정지 후 전부 0. 수정 전은 각각 20fps · 20fps · 12fps · 20fps.
- **테스트**: 신규 `tests/test_smooth_scroll.py` 6건(템플릿 서브픽셀·rAF / 방송송출·로고송출 미리보기 fps·정지 / 자체 엔진 프레임 페이싱·단일 비행·순번 단조 / 정적 화면 rAF 없음 / CasparCG 모드 스크롤 프레임 미전송). `test_casparcg_output.py` 템플릿 이동 단언을 `left` → `translate3d` 로 갱신(33건 유지). 사양 `docs/v1.8.4-smooth-scroll.md`.
- **버전 표기**: `server.VERSION` · 화면 버전 표시 · 내보내기 JSON `version` · `LOGO_PRESET_EXPORT_VERSION` · `installer/LiveCGStudio.iss` 기본 버전을 `1.8.4` 로 올렸다. **미검증**: Windows 실기기 · 실제 `casparcg.exe` HTML producer · DeckLink 59.94fps 실송출 · GPU 가속 캔버스 실측.

### v1.8.3 — 🧹 비운 자막 부활 경합 · Esc 비우기 지연 수정 (송출 엔진 sync 순번 · 비우기 즉시 반영)
- **무엇이 고쳐졌나**: CasparCG 모드에서 `Esc`/`[화면 비우기]` 로 자막을 비운 뒤 스크롤을 TAKE→재생하면 간헐적으로 레이어 10 에 `CG 1-10 ADD \"livecg_subtitle\" 1` 이 다시 나가 **비운 자막이 되살아나던** 타이밍 경합. 그리고 `Esc` 비우기 후 300ms 안에 PGM 이 비워지지 않는 간헐 지연.
- **원인**: ① `/api/engine/sync` 스냅샷에 순번이 없어, HTTP 요청이 뒤바뀌어 도착하면 **비우기 전에 만든 낡은 스냅샷**(자막 PGM + 스크롤 대기)이 비우기·스크롤 TAKE 뒤에 엔진에 반영됐다(브리지의 비우기 유예는 스크롤 TAKE 스냅샷이 도착하는 순간 해제됨). ② `cgClear()` 가 `/api/cg/clear` **응답을 기다린 뒤에야** 로컬 PGM 상태를 비워, 서버가 늦으면 비우기가 그만큼 늦게 보이고 그 사이 TAKE 한 새 상태를 낡은 비우기 결과가 덮어썼다.
- **수정**: `engineSyncNow()` 마다 `seq` 를 +1 해 스냅샷을 만든 순서를 싣고, `cg_engine.CgEngine.sync()` 는 이미 반영한 순번 이하의 스냅샷을 무시한다(새 화면은 순번을 새로 시작, 순번 없는 예전 형식은 그대로 반영). `cgPost()` 의 `/clear` 요청에 그 시점의 `sync_seq` 를 실어 `/api/cg/clear` 가 엔진 기준선(`request_clear(sync_seq=...)`)을 올린다. `cgClear()` 는 클릭 즉시 PGM·스크롤 상태를 비우고(응답은 상태 표시에만) `btnCgClear` 핸들러 중복을 없앴다.
- **테스트**: 신규 5건 — 뒤바뀐 sync/비우기 기준선 3건(`TestV183ClearRaceGuard`), 응답이 늦어도 클릭 즉시 비워지고 sync 순번이 증가하는지 + 응답 대기 중 스크롤 TAKE 가 덮이지 않는지 헤드리스 Chromium E2E 2건(`TestV183ClearE2E`). 사양 `docs/v1.8.3-clear-race.md`.
- **버전 표기**: `server.VERSION` · 화면 버전 표시 · 내보내기 JSON `version` · `LOGO_PRESET_EXPORT_VERSION` · `installer/LiveCGStudio.iss` 기본 버전을 `1.8.3` 으로 올렸다. **미검증**: Windows 실기기 · 실제 `casparcg.exe` 실송출(이번 수정은 가짜 AMCP 서버와 헤드리스 Chromium 으로만 검증).

### v1.8.2 — 🏷️ 로고송출 중 스크롤 띠 합성 + 📜 스크롤 송출 (로고송출 탭에서 선택 → 스크롤 ON → 2회 후 자동 OFF)
- **무엇이 고쳐졌나**: v1.6.11 에서 로고송출이 별도 파이프라인(LOGO_OUT)으로 나뉘면서 `composeLogoOutput()`·로고송출 PGM 미리보기(`drawLogoOutputPreviews`)가 로고·시계·날씨만 그리고 `↔ 스크롤` 탭에서 만든 스크롤 띠(`state.scrollSeq`)를 전혀 합성하지 않았다 — 로고송출 중 스크롤을 흘려도 볼 수 없었다. 이제 활성 스크롤(`lead`/`playing`)이 로고 출력과 로고송출 PGM 미리보기 하단에 함께 합성된다.
- **합성 방식**: `drawScrollScene(..., {ctx})` 로 기존 스크롤 띠 그리기 함수를 그대로 재사용해 이미 그려진 캔버스 위에 띠만 얹는다(지우지 않음). `composeLogoOutput(now, {scroll})` 기본 ON.
- **중복 송출 방지**: CasparCG 모드는 레이어 20 이 스크롤을 따로 송출하므로 로고 레이어(30)에는 넣지 않는다(`state.engineMode==="casparcg"` 는 로고 출력에서 스크롤 합성 OFF, 미리보기에는 표시). 자체 엔진에서도 방송송출(CG)이 지금 같은 스크롤 장면을 내보내는 중이면(`state.cgRunning && state.cgPgmId===scene.id`) LOGO_OUT 에는 겹쳐 그리지 않는다.
- **프레임 갱신**: `logoOutAnimated()`·`logoOutTick()` 이 활성 스크롤을 반영해 재생 중에는 매 틱(50ms) 새 프레임을 보낸다. 스크롤이 멈추거나 자동 아웃되면 즉시 `logoOutInvalidate()` → 띠 없는 깨끗한 프레임이 한 장 더 나간다.
- **🏷️ 로고송출 탭 [📜 스크롤 송출]**: `↔ 스크롤` 탭에서 만든 스크롤 장면(`state.scenes` 의 `type==="scroll"`)을 그대로 읽어 한 줄 칩 목록으로 보여 주고(데이터 중복 저장 없음), 칩을 눌러 선택한 뒤 **[▶ 스크롤 ON]** 을 누르면 방송송출과 같은 `state.scrollSeq` 시퀀스(`origin:"logo"`)로 즉시 재생 → 장면에 저장된 반복 횟수(없으면 2회)를 마치면 자동 아웃 → `idle` 로 끝나 버튼이 [▶ 스크롤 ON] 으로 돌아온다. 재생 중에는 [■ 스크롤 OFF (정지)] 로 바뀌고 `1/2회 재생 중 · 자동 OFF` 를 표시하며, 누르면 즉시 중단·제거. 제작·편집 폼은 넣지 않는다(역할 분담: `↔ 스크롤` 탭 = 제작 전용 / `🏷️ 로고송출` 탭 = 선택만 / `📡 방송송출` 탭 = 기존처럼 불러와 스페이스바).
- **테스트**: 신규 `tests/test_logo_scroll_composite.py` 5건(헤드리스 Chromium E2E — 목록 표시·선택·스크롤 ON → 로고 출력/미리보기 띠 픽셀·프레임 애니메이션 → 2회 후 자동 OFF·정지 → CasparCG 모드 미합성 → CG 중복 방지 → 방송송출 Space 회귀). 스크린샷 `downloads/livecg_v182_logo_scroll_1_idle.png` ~ `_5_1440.png`. 사양 `docs/v1.8.2-logo-scroll-composite.md`.
- **버전 표기**: `server.VERSION` · 화면 버전 표시 · 내보내기 JSON `version` · `LOGO_PRESET_EXPORT_VERSION` · `installer/LiveCGStudio.iss` 기본 버전을 `1.8.2` 로 올렸다. **미검증**: Windows 실기기 · DeckLink 실송출, 실제 스크롤 속도에서의 프레임 송출 부하.

### v1.8.1 — 🎛️ CasparCG 실송출 연결 (자막·스크롤·로고·시계/날씨가 실제 AMCP 명령으로 나간다 · HTML 템플릿 4종 · DeckLink 충돌 방지)
- **무엇이 되나**: v1.8.0 은 CasparCG 를 자동으로 띄우고 `VERSION` 까지 물어보는 데까지였다. v1.8.1 은 `⚙ 설정 → 송출 엔진 = CasparCG 백그라운드 연동` 일 때 **방송송출 [송출 켜기] · TAKE · 비우기(Esc) · 스크롤 재생/정지 · 로고 송출 ON/OFF · 시계·날씨 ON/OFF** 가 실제로 `CG 1-10/20/30/40 ADD · UPDATE · STOP` · `CLEAR` · `MIXER OPACITY` 명령을 보내고, CasparCG HTML 템플릿(`casparcg_templates/livecg_subtitle.html` · `livecg_scroll.html` · `livecg_logo.html` · `livecg_clock_weather.html` — `play/stop/next/update` 표준 JS 인터페이스)이 그 데이터를 그립니다.
- **레이어 매핑**: **10 자막** = 브라우저가 그린 캔버스 프레임을 PNG 로 바꿔 풀프레임 이미지 송출(서버가 다시 그리지 않음) · **20 스크롤** = 문구·라벨·색·크기·속도(px/s)·반복·방향·대기/재생을 템플릿이 직접 흘림 · **30 로고** = 로고 프레임에서 로고 영역만 잘라낸 PNG + 위치·크기·투명도, ON `MIXER 1-30 OPACITY 0 → 1 <ms>` · OFF `MIXER 1-30 OPACITY 0 <ms>` 뒤 `CG 1-30 STOP` · **40 시계·날씨** = `clock_sync` 오프셋·박스 위치·디자인·날씨 도시 항목. 레이어별 payload 서명을 비교해 같은 내용이면 다시 보내지 않습니다.
- **템플릿 자동 배포·PNG 자산**: `casparcg.config` 를 쓸 때마다 `casparcg_templates/*.html` 4종을 `%APPDATA%\PhotoShop\casparcg\templates\` 로 자동 복사(`sync_templates()`). 템플릿은 이미지를 `http://127.0.0.1:<포트>/api/engine/caspar/asset/subtitle.png?v=N` · `logo.png?v=N` (GET, `image/png`, no-store) 으로 읽습니다. 템플릿 데이터는 `k=v&k=v` URL-encoded(한글은 그대로 두고 구분자만 `%XX`) 또는 JSON 문자열을 `update(rawData)` 가 받습니다. AMCP 한 줄 상한을 8192자로 늘리고 명령·로그는 240자에서 자릅니다.
- **DeckLink 충돌 방지**: CasparCG 모드에서는 `/api/cg/start` · `/api/logo-out/start` 가 자체 FFmpeg DeckLink 프로세스를 띄우지 않고(`find_ffmpeg`·`CG.start`·`LOGO_OUT.start` 호출 0건) `casparcg_active` 상태(`running:true · fill:"CasparCG" · key:"10/20"|"30/40"`)를 돌려줍니다. `/api/cg/status`·`/api/logo-out/status` 도 같은 값으로 답하고, CasparCG 모드로 저장·시작할 때 자체 FFmpeg 이 돌고 있으면 `CG.stop()`·`LOGO_OUT.stop()` 으로 포트를 비웁니다. 화면의 상태 표시는 `CasparCG ON AIR`.
- **현장 점검**: `GET /api/engine/caspar/status` 의 `output` 에 연결·레이어별 `active`/템플릿/갱신 시각·마지막 명령·최근 20개 명령(잘림)·오류 수·마지막 오류·자막/로고 자산·템플릿 복사 결과를 요약합니다. `/api/cg/clear`·`/api/logo-out/clear` 는 엔진 상태(`cg_engine.request_clear`)도 즉시 비웁니다. `/api/clock` 은 `clock_sync` 도 갱신합니다.
- **Windows 빌드 워크플로**: `.github/workflows/build-windows.yml` — `pip install --upgrade pip pyinstaller pillow` · `--add-data "casparcg_templates;casparcg_templates"` · `--hidden-import PIL` · onedir 레이아웃 검사에 템플릿 4종과 `_internal\PIL` 확인 추가(v1.8.1 때의 빌드 초안 파일은 워크플로와 같아져 v1.8.6에서 삭제).
- **테스트·문서**: 신규 `tests/test_casparcg_output.py` 28건(템플릿 4종 Chromium 실행 · 가짜 AMCP TCP 서버로 레이어 10/20/30/40 의 실제 `CG ADD/UPDATE/STOP`·`CLEAR`·`MIXER` 수신 · HTTP API · 자체 FFmpeg 호출 0건 · 헤드리스 Chromium E2E 전체 흐름, 스크린샷 `downloads/livecg_v181_casparcg_wired.png`). `tests/test_app.py` 의 출력 오류 상태 문구 단언을 실제 `logo.js` 문구 두 가지(`실제 송출되지 않았습니다` / `실제 DeckLink로 송출되지 않았습니다`) 모두 허용하도록 맞췄습니다. 사양은 `docs/v1.8.1-casparcg-output.md`.
- **버전 표기**: `server.VERSION` · 화면 버전 표시 · 내보내기 JSON `version` · `LOGO_PRESET_EXPORT_VERSION` · `installer/LiveCGStudio.iss` 기본 버전을 `1.8.1` 로 올려 `main` 에 병합·태그 `v1.8.1` 으로 배포했습니다. **미검증**: Windows 실기기 · 실제 `casparcg.exe` HTML producer · DeckLink 실송출 · 24시간 운용.

### v1.8.0 — 🎬 CasparCG 백그라운드 자동 연동 (별도 실행 없이 켜고 끄는 송출 엔진 · 정각 동기화)
- **송출 엔진 선택(⚙ 설정 → 🎬 송출 엔진)**: 기존 `자체` 엔진(DeckLink Fill/Key · ffmpeg)에 더해 `CasparCG` 엔진을 고를 수 있습니다. 설정 탭 최상단에서 엔진 모드·`casparcg.exe` 경로·AMCP 호스트/포트·방송 포맷(`1080i59.94`·`1080p59.94`·`2160p59.94` → CasparCG `1080i5994`·`1080p5994`·`2160p5994`)·DeckLink 구성(1채널 Fill/Key 2포트 또는 2채널 4포트)·`창 닫아도 송출 유지 (24/7)`·새벽 자동 재기동 시각을 정하고 `[설정 저장] [XML 미리보기] [연결 테스트] [시작] [중지]` 로 운영합니다.
- **별도로 CasparCG를 실행할 필요 없음**: CasparCG 모드가 켜져 있으면 LiveCG Studio 기동 시 `casparcg.exe` 경로를 자동 탐색(앱 폴더 `casparcg/casparcg.exe` → `C:\CasparCG\Server\` → `C:\Program Files\CasparCG\` → `PATH`/환경변수, `[🔍 경로 자동 찾기]` 버튼)하고, 먼저 AMCP `127.0.0.1:5250` 에 `VERSION` 을 물어 이미 떠 있는지 확인합니다. 꺼져 있을 때만 `casparcg.config`(XML)를 자동 생성해 콘솔 창 없이 백그라운드로 실행합니다(`자동 실행 (별도 실행 불필요)` 기본 ON). 밖에서 직접 띄운 CasparCG는 중복 실행하지 않고 연결만 하며, 이 앱이 시작하지 않은 인스턴스는 `[중지]` 로 죽이지 않습니다.
- **24시간 방송 운용**: `창 닫아도 송출 유지 (24/7)`(`keep_alive_on_close`, 기본 ON)로 앱을 닫아도 CasparCG 송출이 이어지고, 명시적 `[중지]` 때만 종료합니다. `새벽 자동 재기동 시각`(`daily_restart_time`, 기본 꺼짐)을 켜면 하루 한 번 정해진 시각에 다시 띄웁니다.
- **AMCP 제어·레이어 매핑·정각 동기화**: AMCP TCP 클라이언트(`VERSION`·`PLAY`·`STOP`·`CLEAR`·`CG ADD/UPDATE/STOP`·`MIXER OPACITY`, 타임아웃·1회 재연결)로 자막·스크롤·로고·시계/날씨를 레이어 `10=자막 · 20=스크롤 · 30=로고 · 40=시계/날씨` 에 올립니다. `cg_engine.py` 에 `next_second_delay_ms()`·`next_second_align_ms()`·`CgEngine.sync_clock()` 을 추가해 `cg_state`·`lite_state` 응답에 `clock_sync`(오프셋·동기화 시각·다음 초 정각까지 남은 ms)를 넣었습니다.
- **서버 API**: `GET /api/engine/caspar/status`, `POST /api/engine/caspar/config` · `start` · `stop` · `test` · `preview-xml` · `detect` (세션 토큰 보호). `server.py` 의 PyInstaller 포함 경로로 `casparcg_adapter.py` 가 자동 포함됩니다.
- **테스트·문서**: 신규 `tests/test_casparcg.py` 47건(가짜 AMCP TCP 서버 · XML 유효성 · exe 자동 탐색 · 모의 프로세스 라이프사이클 · HTTP API · `clock_sync` · 헤드리스 Chromium E2E). 전체 `325 passed / 1 skipped(환경 node 없음) / 0 failed`. 설계·사양·문제 해결은 `docs/v1.8.0-casparcg.md`.
- **미검증**: Windows 실기기 · 실제 `casparcg.exe` · DeckLink 실제 Fill/Key 송출 · 24시간 실운용은 미검증입니다(단위·API·모의 프로세스·가짜 AMCP·헤드리스 Chromium까지 검증). CasparCG는 GPLv3 외부 바이너리로 따로 설치해 연결합니다.

### v1.7.0 — 🏗️ 구조 대개편 4단계 (안전망 E2E · 도메인 모듈 분리 · 렌더 입력칸 분리 · 송출 엔진 서버 이전)
- **1단계 — 안전망·타이머 지연 방지·클릭 가림 수정**: 앱 창(Edge/Chrome `--app`) 실행 플래그에 백그라운드 스로틀링 해제 3종(`--disable-background-timer-throttling`·`--disable-renderer-backgrounding`·`--disable-backgrounding-occluded-windows`)을 추가했습니다. `↔ 스크롤` 탭이 `live-data-overlay.js` 때문에 숨겨지던 것을 다시 표시하고, 실시간 데이터 패널(`#liveDataPanel`)은 닫힌 채 시작해 `[📡 데이터 입력]` 을 누를 때만 열도록 해 로고송출 화면 클릭 가림을 없앴습니다. 신규 `tests/test_e2e_broadcast_safety.py`: TAKE→비우기→늦은 프레임 무시 · 끝난 스크롤 재TAKE · 자동 넘김 스크롤 대기 · 로고 시계 초 갱신 · 겹침 Esc/TAKE 복귀 · 스크롤 탭/패널 기본값 · 커서 보존 · 새로고침 복원.
- **2단계 — 중복 함수 정리·`static/js/` 도메인 모듈 분리**: 텍스트 스캔에서 같은 이름이 두 번 나온 함수 30개 중 진짜 최상위 중복 선언 26개(JS 호이스팅상 뒤 선언이 이기므로 앞의 옛 정의는 죽은 코드)를 제거했습니다. `static/app.js`(12,919줄)를 `static/js/` 6개 모듈(총 12,450줄 — `core.js`·`editor.js`·`broadcast.js`·`scroll.js`·`logo.js`·`boot.js`)로 나누고, 실행문은 `boot.js` 에 모아 원래 순서대로 실행해 전역 함수 이름·호출부 호환을 그대로 유지했습니다.
- **3단계 — `composeBroadcast` 편집 입력칸 분리(커서 튐 제거)**: `renderSceneCanvas` 가 `applyScene(scene)` 으로 편집 입력칸 DOM에 값을 썼다가 `snapshotAll/restoreAll` 로 되돌리던 것을, 장면 데이터(`sceneFieldsForRender(scene)`)에서 직접 그리도록 바꿨습니다. 장면 렌더 중에는 `window.__lcgRenderFields`·`__lcgRenderTpl` 로 가상 입력값을 돌려주고, `renderSceneFinal`·`sceneThumb`·내보내기의 `snapshotAll/restoreAll` DOM 쓰기를 제거해 50ms 갱신·썸네일 생성 때마다 입력 중인 칸의 커서가 끝으로 튀던 문제를 없앴습니다.
- **4단계 — 송출 상태·타이머 엔진 서버 이전(`cg_engine.py`)**: 서버가 `cg_engine.CgEngine` 으로 CG(PGM 장면·인덱스·시작 시각·스크롤 시퀀스·자동 넘김)와 LOGO_OUT(ON/OFF·현재/선택 슬롯·겹침·플레이리스트·시계/날씨 레이어·크로스페이드) 상태의 진실의 원천을 보유합니다. `POST /api/engine/sync`(디바운스 120ms, `pagehide` 때 `keepalive`), `GET /api/cg/state`·`GET /api/logo-out/state`(새로고침·재접속 복원), `GET /api/engine/state?since=`(600ms 폴링)를 추가했습니다. 백그라운드 스레드 `cg-engine`(0.1초 tick)은 클라이언트가 2.5초 넘게 무응답이면(창이 닫히거나 타이머가 멈추면) 스크롤 반복 완료→자동 아웃+`CG.clear`, 자동 넘김→다음 장면 전진, 로고 플레이리스트→다음 슬롯 전진, 시계 초 갱신을 서버에서 이어서 진행합니다. 한글 TTF 글꼴이 있으면 Pillow 로 스크롤 띠 프레임을 직접 합성합니다(`render_scroll_ticker_frame`).
- **4K 가변 해상도 기반(`CG_W`/`CG_H`)**: 새 엔진 코드는 `1920`/`1080` 매직넘버 대신 `cg_engine.CG_W`/`CG_H` 기본 상수와 `CgEngine(width=, height=)`·`render_scroll_ticker_frame(..., width=, height=)` 파라미터를 쓰고, 서버는 기존 `server.CG_W`/`CG_H` 를 넘깁니다. 향후 4K UHD 전환은 `CG_W/CG_H` 상수·`CG_FORMATS`·CSS·캔버스 크기 변경으로 열리며, **4K UI·실송출은 이번 버전에서 미검증·범위 밖**입니다.
- **버전 표기·테스트**: `server.py` `VERSION`·화면 버전 표시(`verNow`·`settingsVersion`)·내보내기 JSON `version`·`LOGO_PRESET_EXPORT_VERSION`·`installer/LiveCGStudio.iss` 기본 버전을 `1.7.0` 로 올렸습니다. 테스트 `278 passed, 0 failed, 1 skip` (`tests/test_app.py`·`tests/test_cg_engine.py`·`tests/test_e2e_broadcast_safety.py`·`tests/test_broadcast_fixes.py`·`tests/test_live_data_overlay.py`).
- **미검증**: Windows 실기기·DeckLink 4출력 실송출·4K 실송출은 미검증입니다(단위·E2E는 가짜 ffmpeg 프로세스와 헤드리스 Chromium 으로 검증). 설계 메모는 `docs/v1.7.0-architecture.md`.

### v1.6.24 — 🛡️ 방송 송출 버그 5건 수정 (늦은 프레임 덮어쓰기 · 끝난 스크롤 재TAKE 빈 화면 · 자동 넘김의 스크롤 끊김 · 로고 시계 정지 · 겹침 모드 Esc)
- **늦은 프레임 덮어쓰기 방지**: 화면(`X-Frame-Client`)마다 마지막으로 반영한 요청 순번(`X-Frame-Seq`)을 `CgOutput`이 기억해, 통신이 늦게 도착한 이전 프레임이 그 뒤의 비우기·TAKE 를 덮지 않습니다(방송송출 `/api/cg/frame`·`/api/cg/clear`, 로고송출 `/api/logo-out/frame`·`/api/logo-out/clear` 공통, 순번이 없거나 잘못된 요청은 검사하지 않음).
- **끝난 스크롤 재TAKE 빈 화면 수정**: 스크롤 장면을 TAKE 할 때 첫 프레임을 만들기 전에 `scrollSeqBeginLead(scene)` 로 '대기' 상태부터 시작해, 지난 '아웃(`out`)' 상태 때문에 빈 화면이 송출되던 문제를 고쳤습니다. TAKE 가 도중에 취소·실패하면 이전 스크롤 상태로 되돌립니다. 정지 썸네일·PNG 내보내기(`staticShot`)에서는 `out` 이어도 스크롤 문구가 보입니다.
- **자동 넘김의 스크롤 끊김 수정**: 자동 TAKE(`autoTakeTick`)가 현재 PGM 스크롤이 대기(`lead`)·재생(`playing`) 중이면 넘기지 않아, 스크롤을 끝까지 보여 준 뒤 다음 장면으로 넘어갑니다.
- **로고 시계 정지 수정**: 로고송출에서 시계·날씨 레이어가 켜져 있으면 초가 바뀔 때마다(`state.logoOut.clockSec`) 프레임을 다시 보내 초 표시가 멈추지 않습니다.
- **겹침 표시 모드 화면 비우기(Esc) 수정**: 겹침 표시(`logoOverlap`) 상태에서 `logoClearPgm`(Esc·화면 비우기)을 해도 체크한 로고가 계속 나가던 문제를 `state.logoOverlapCleared` 플래그로 고쳤습니다. TAKE·LOGO 송출 ON·세트 재생·겹침 토글 때 해제됩니다.
- **버전 표기·테스트**: `server.py` `VERSION`·화면 버전 표시·내보내기 JSON `version`·`installer/LiveCGStudio.iss` 기본 버전을 `1.6.24` 로 올렸습니다. `tests/test_broadcast_fixes.py` 신규 추가(늦은 순번 프레임 무시·새 순번/번호 없는 프레임 반영·잘못된 값 무시·클라이언트 토큰)와 `TestV1616LogoOffFadeOut`·`TestV1621ScrollPreviewRepaint` 토큰 갱신을 포함해 테스트를 실행해 확인했습니다.

### v1.6.21 — 🖼️ 스크롤 미리보기 재생 중 PGM 미갱신 수정 · 정지 썸네일/PNG 내보내기에 스크롤 문구 표시
- **재생 중 PGM 미리보기 갱신**: 50ms 미리보기 갱신 루프가 송출(DeckLink)이 켜져 있거나 PVW 장면이 움직이는 장면일 때만 `drawCgPvw` 를 다시 불러서, 송출 꺼짐 상태에서 스크롤 장면을 TAKE 하고 `▶ 스크롤 재생` 을 누르면 `재생 N/N회차` 표시만 바뀌고 PGM 미리보기는 오프셋 0(오른쪽 바깥)에서 멈춘 프레임만 보이던 문제를 고쳤습니다. 스크롤 시퀀스가 대기(`lead`)·재생(`playing`) 중이거나 PGM 장면이 움직이는 장면(스크롤·GIF·영상)이면 DeckLink 송출 상태와 무관하게 미리보기를 갱신합니다.
- **정지 미리보기에서 스크롤 문구**: 목록 썸네일·전체 PNG 내보내기처럼 시각(`now`)을 넘기지 않는 정지 미리보기에서는 대기(`lead`) 장면이어도 스크롤 문구가 라벨 오른쪽에서 시작해 보이도록 했습니다(종전엔 라벨 띠만 빈 채로 나왔습니다). PVW/PGM 대기 프레임은 종전처럼 라벨만 표시합니다.
- **버전 표기·테스트**: `server.py` `VERSION`·화면 버전 표시·내보내기 JSON `version` 을 `1.6.21` 로 올렸습니다. `TestV1621ScrollPreviewRepaint` 신규 추가(정적 토큰 · 송출 꺼짐에서 PGM 스크롤 재생 프레임 갱신·자동 아웃 · 정지 썸네일/PNG 문구 표시)와 기존 테스트를 함께 통과합니다.

### v1.6.20 — 🛡️ 방송 로고 송출 안정성 5항목(실제 송출 상태 분리 · 비동기 경합 방지 · 자동·수동 재생 분리 · 고유 ID 목록 추적 · 페이드/단축키) + 크로스페이드 시간 조절 · 1920×1080 풀화면 맞춤
- **실제 송출 상태 분리**: `state.logoOut.outputState` 를 `off` / `decklink`(DeckLink 실제 출력 성공) / `preview`(미리보기 전용 — 장치 미연결·미설정, 실제 출력 없음) / `error`(출력 오류)로 나눴습니다. 칩·탈리·미니 리모컨·PGM 램프가 각각 `ON AIR`(빨강) / `PREVIEW`(노랑) / `ERROR` / `OFF` 로 표시되고, **DeckLink 시작에 실패하면 실제로 송출되지 않은 상태(`outputState="error"`, `onAir=false`)로 표시**해 실제 송출 중인 것처럼 보이지 않습니다. 미리보기 전용 모드에서는 탈리·버튼이 붉은 ON AIR 색이 아니라 노란 미리보기 색으로 표시되고 덱링크 표시(`로고 DeckLink OFF · 미리보기 전용`)도 장치 상태와 일치합니다.
- **비동기 요청 경합 방지**: `logoBroadcastOn`/`logoBroadcastOff`/`logoOutStart`/`logoOutPush` 를 전수 정리했습니다. ON 시작 때 세대 번호(`generation`)와 시작 시점 스냅샷(`logoPlayCmdSnapshot`)을 찍어, 기다리는 동안 **OFF 명령이 오면 이전 ON 결과로 재송출하지 않고**(OFF 최우선), `logoOutStart` 도 늦게 끝난 이전 세대 결과로 현재 상태를 덮지 않습니다. `logoOutPush` 는 전송 시작 시 `pushRev`·세대를 기억해 전송 중 새 송출 상태가 생기면 `dirty` 를 유지하고 `pendingPush` 로 최신 프레임을 다시 보내며, 상태 조회(`refreshLogoOutStatus`)도 순서 번호로 이전 응답을 무시합니다. 타임아웃·예외 때는 `finally` 의 잠금 소유권 토큰으로 `busy`/`toggling`/`sending`/`onPending` 이 정상 해제됩니다.
- **자동·수동 재생 상태 분리**: 목록 선택(PVW) · PVW 스탠바이 · PGM 송출 · 자동 세트 재생을 `state.logoPlay.manual`/`playing`/`curId`/`cmdSeq` 로 분리했습니다. 비동기 ON 은 요청 시작 시점에 대상과 모드를 스냅샷으로 확정하고, 시작 대기 중 사용자가 수동 TAKE 를 하면 자동 재생을 다시 시작하지 않습니다. 자동 재생 중 `Enter` 스탠바이·행 선택·`↑↓`·시간 뱃지는 `logoManualTakeover()` 로 **현재 PGM 을 유지한 채 자동 타이머만 정지**하고, 수동 `Space` TAKE(`logoTakeSlot`) 이후에는 자동 재생이 다시 실행되지 않습니다.
- **로고 목록·재생 안정성(고유 ID 추적)**: 재생 중 현재 항목을 배열 인덱스 대신 고유 ID(`state.logoPlay.curId`)로 관리하고 `logoPlayReconcile()` 로 인덱스만 맞춥니다. 재생 중 다른 항목의 **삭제·추가·순서 변경(▲▼·드래그)에도 현재 PGM 이 바뀌지 않습니다**(지금 송출 중인 항목 자체를 지웠을 때만 다음 항목으로 넘어감). **반복(순환) 기본값을 OFF**(`loop=false`, 체크박스 기본 해제)로 바꿔 기본은 **마지막 항목에서 유지**하고, `반복` 체크박스를 명시적으로 켤 때만 순환합니다. `logoPlaylistTick` 은 `lastTickAt` 기준 dt 를 1.5초로 제한(`LOGO_PLAYLIST_MAX_DT_MS`)해 긴 프레임 지연·절전 복귀 때 재생 시간이 한꺼번에 건너뛰지 않습니다.
- **페이드 및 단축키**: `logoFadeBegin`/`logoPgmFadeStart` 마다 세대(seq·generation)를 찍어 **연속 TAKE 때 이전 페이드 작업이 새 송출 상태를 덮지 않게** 했고, `logoOutSync` 는 페이드(`fadeUntil`) 도중 0ms 프레임으로 새 페이드를 덮지 않습니다. `Space`/`Enter`/`Esc` 단축키는 `e.repeat` 중복 실행을 막았고(방송송출 `Enter` 스탠바이 포함), `input`/`textarea`/`select`/`contentEditable` 포커스 중에는 가로채지 않고, **버튼에 포커스가 있어도 `preventDefault`+`stopPropagation` 으로 단축키만 실행되어 버튼 클릭과 겹치지 않게** 했습니다.
- **크로스페이드(전환) 시간 조절**: 로고 세트 패널에 `크로스페이드 [0.45]초` 입력(`#logoCrossfadeSec`, 0~3초, 0.05초 단위, `localStorage` `photoshop-logo-xfade-sec` 저장·복원, 기본 0.45초 = 기존 동작)을 추가했습니다. 화면해설 고지(`notice`) ↔ 로고(`logo`) 전환의 **자동 세트 재생(`logoPlaylistTick`) · 수동 `Space` TAKE · 로고 세트 원클릭 전환** 모두 `logoFadeMs()` 를 실제 페이드 지속 시간으로 써서 서버 프레임 `fade=` 와 PVW/PGM 미리보기에 반영되고, **0초는 하드컷**(이전 페이드 무효화 + `fade=0` 즉시 전송)입니다.
- **1920×1080 풀화면 맞춤 버튼**: 로고 편집 패널 X·Y·너비·높이 입력 옆에 `⛶ 1920×1080 원본 맞춤`(`#btnLogoFitFull`)을 추가했습니다. 한 번 누르면 선택 항목이 `x=0, y=0, w=1920, h=1080` 으로 설정되고 저장(`logoItemsSave`)·입력칸 동기화(`loadLogoEditor`)·스테이지/프리뷰/송출 프레임 갱신(`logoRedrawAll`, dirty)까지 처리합니다. 기존 PNG 임포트 기본 배치(우상단)는 그대로입니다.
- **버전 표기·테스트**: 화면 버전 표시와 로고 세트 내보내기 JSON `version` 을 `1.6.20` 으로 올렸습니다. `TestV1620LogoStabilityAndCrossfade` 신규 추가(ON/OFF 연속 입력 · 지연 응답 세대 안전 · 장치 시작 실패 표시 · 자동↔수동 전환 · 목록 변경 시 PGM 유지 · 마지막 항목 유지 · 크로스페이드 시간 적용·0초 하드컷 · 연속 TAKE 페이드 세대 · 풀화면 맞춤 · 단축키 안전)와 기존 228개 테스트를 함께 통과합니다. 기존 테스트 중 장치 미설정(미리보기) 상태를 예전처럼 `ON AIR` 로 표시하도록 기대하던 부분만 v1.6.20 의 `PREVIEW` 표시에 맞게 조정했습니다.

### v1.6.19 — 🏷️ 로고송출 목록·세트·수동송출 개편(상단 개별 로고 14개 한눈에 · 하단 로고 세트 큰 버튼 · Enter 스탠바이 → Space TAKE→다음 줄 자동 스탠바이 · 세트 우클릭 ✏️ 편집)
- **상단 개별 로고 목록(≤14 한눈에)**: 좌측 패널 맨 위에 로고 목록을 컴팩트한 한 줄 행으로 올려 **14개까지 스크롤 없이 한눈에** 보이게 했습니다(목록 높이는 내용만큼만, 최소 150px·최대 400px). 각 행에 번호·이름·표시 시간과 함께 **PGM 송출 중(빨간 `ON`)** / **PVW 스탠바이(초록 `PVW`)** 상태 태그를 표시하고, 선택 행은 파란 테두리로 강조합니다. `＋ 파일 추가`·`＋ 빈 페이지` 버튼은 그대로 유지합니다.
- **하단 `📁 로고 세트` 큰 버튼 카드**: 남는 높이를 전부 쓰는 큼직한 카드 버튼(최소 58px·최대 158px)으로 키웠습니다. 카드마다 `▶` 아이콘·세트 이름(16px 굵게)·`구간 1→2 · 화면해설방송 제작 고지(5초) → UBC(계속)`처럼 **포함 로고 순서와 표시 시간**이 한눈에 읽히고, 한 번 누르면 즉시 `LOGO 송출 ON` + 그 세트가 송출됩니다. 지금 재생 중인 세트는 붉은 ON AIR 색으로 강조하고, 세트가 많으면 목록 안에서 스크롤됩니다.
- **플레이리스트 이상 동작 원인 수정**: ① `LOGO 송출 ON` 이 항상 `logoAutoPlaylistStart()` 로 체크된 전체 목록 순환을 시작해 수동으로 고른 로고를 무시하던 문제 ② 자동 세트(구간)가 마지막 항목을 `hold` 로 계속 재생 중일 때 `Enter`(스탠바이)가 `mode/sectionIds` 를 지우고 `state.logoPgmId` 가 비어 있어 **PGM 송출이 빈 화면이 되던 문제** ③ 자동 세트가 넘어갈 때 PVW 스탠바이가 현재 항목에 머물러 PVW/PGM 이 어긋나던 문제 ④ 수동 `Space` TAKE 가 자동 세트 타이머를 멈추지 않고 `sectionIds` 를 지워 세트 저장 구간이 풀리던 문제를 고쳤습니다.
- **수동 스위처 흐름(↑↓ → Enter → Space)**: `↑↓`·행 클릭으로 PVW 를 고르고 `Enter` = PVW 스탠바이, `Space`(또는 `TAKE`) = PVW 로고를 PGM 으로 **0.45초 크로스페이드**(LOGO 송출 ON 중이면 `/api/logo-out/frame?fade=450`)로 절체합니다. 절체 직후 **목록의 아래 줄(다음 항목)이 PVW 스탠바이로 자동 이동**해 `Space` 한 번으로 `1번 송출(2번 대기) → 2번 송출(3번 대기) → …` 진행됩니다. **마지막 항목에서는 순환하지 않고 그 항목을 그대로 유지**합니다(기본값).
- **수동 스탠바이 상태에서 `LOGO 송출 ON`**: `↑↓`·행 클릭·`Enter` 등 수동 선택이 있은 뒤 `LOGO 송출 ON` 을 누르면 자동 플레이리스트를 시작하지 않고 **그 PVW 스탠바이 로고를 바로 PGM 에 페이드 인 송출**하고 아래 줄을 PVW 스탠바이로 올립니다. 자동 로고 세트(세트 버튼·짝수 구간 실행·전체 순환)는 기존처럼 자동 재생(`state.logoPlay.manual=false`)됩니다.
- **자동 세트 ↔ 수동 전환 충돌 차단**: 자동 세트 재생 중 `Enter` 를 누르면 **지금 송출 중인 로고를 PGM 에 고정**한 채 타이머만 멈추고 수동 스탠바이로 전환합니다(ON AIR 가 비지 않음). 자동 세트 재생 중 `Space` 를 누르면 자동 타이머를 깔끔히 멈추고 PVW 스탠바이(세트의 다음 항목)를 PGM 으로 TAKE 한 뒤 수동 전환으로 넘어갑니다. 자동 세트가 넘어갈 때마다 PVW 도 그 순서의 다음 항목으로 함께 옮겨집니다.
- **`LOGO 송출 OFF` 상태의 `Space`**: DeckLink 송출(`/api/logo-out/start`)을 의도치 않게 켜지 않고 기존 규칙대로 PGM 미리보기만 절체하며, 토스트에 `LOGO 송출 OFF — PGM 미리보기만 (송출은 [LOGO 송출 ON])` 안내를 표시합니다.
- **다음 TAKE 버튼**: `다음 TAKE` 는 지금 PGM(없으면 선택 슬롯)의 아래 줄을 바로 TAKE 합니다(마지막이면 처음으로 순환).
- **로고 세트 우클릭 `✏️ 편집 (편집모드)`**: 로고 세트 카드를 우클릭하면 나오는 메뉴 맨 위에 **`✏️ 편집 (편집모드)`** 를 추가했습니다. 누르면 그 세트 구성이 작업 목록에 불러와지면서 즉시 `편집모드` 로 전환되고(세트 카드에 노란 테두리·편집 패널 제목 `✏️ 세트 '…' 편집 · 항목`), 항목·순서·표시 시간·이름·위치를 고치면 **그 세트에 바로 자동 반영·저장**됩니다. `[📡 편집 완료 · 송출모드로]` 를 누르면 `로고 세트 '…' 편집 내용을 반영하고 송출모드로 전환했습니다` 토스트와 함께 송출모드로 돌아옵니다.
- **기존 기능 유지**: 우클릭 컨텍스트 메뉴(목록 행·빈 영역·세트 행·세트 영역·PVW·PGM), 단일 `LOGO 송출 ON/OFF` 토글(DeckLink 유지·페이드), 스플리터 크기 조절(`◀ 좁게`/`넓게 ▶`), `✏ 편집모드` 전환, v1.6.18 의 요청 타임아웃·잠금 소유권 토큰·세대 경합·`?v=__APP_VERSION__` 수정은 그대로입니다.
- **버전 표기·내보내기 JSON**: 화면 버전 표시와 장면 목록/제작 목록·로고 세트 내보내기 JSON의 `version`을 `1.6.19`로 올렸습니다.
- **테스트**: `TestV1619LogoManualAndLayout` 신규 추가 — 14개 로고가 스크롤 없이 다 보이는지·로고 세트 버튼이 큰지, `1번 Enter 스탠바이 → LOGO 송출 ON → Space → PGM 1번·PVW 2번 → Space → PGM 2번·PVW 3번 → 마지막 항목 유지`, LOGO 송출 OFF 상태의 Space 안전 처리, 자동 세트 재생 중 Enter/ Space 수동 전환(타이머 정지·PGM 유지·자동 세트 충돌 방지), 로고 세트 우클릭 `✏️ 편집 (편집모드)` 메뉴와 편집 내용 세트 반영을 검증합니다.

### v1.6.18 — 🛡️ LOGO 송출 OFF 잔여 버그 4건 검증·수정(요청 타임아웃 · 잠금 소유권 토큰 · OFF/ON 프레임 경합 · `?v=` 플레이스홀더)
- **요청 타임아웃 (`app.js`)**: `cgPost` 와 `sendLogoFrame` 에 `AbortController` 타임아웃을 걸어 서버가 응답 없이 멈춰도 `logoOutStart`/`logoFadeOutOnly`/`logoOutPush` 가 영구 대기하지 않습니다. 기본 8초(`CG_POST_TIMEOUT_MS`), OFF 경로(`/api/logo-out/clear`·`/api/logo-out/stop`)는 3초(`CG_POST_SHORT_TIMEOUT_MS`)로 더 짧게 기다리고 타임아웃 시 `{ok:false,error:"timeout"}` 을 돌려줍니다. `logoOutPush` 는 타임아웃이면 `null` 을 반환하고 `sending` 을 풉니다.
- **DeckLink clear 실패 재시도·경고**: `LOGO 송출 OFF` 의 `/api/logo-out/clear` 가 실패하면 `logoOutClearDeckWithRetry` 가 한 번 재시도하고, 두 번 모두 실패하면 `DeckLink 출력 정리 실패 — 화면과 실제 송출이 다를 수 있음` 토스트를 띄웁니다.
- **잠금 소유권 토큰 (`app.js`)**: `busy`/`toggling` 잠금을 잡을 때마다 증가하는 토큰(`logoOutMarkBusy`/`logoOutMarkToggling`)을 저장하고 `finally` 에서는 자기 토큰일 때만 해제(`logoOutReleaseBusy`/`logoOutReleaseToggling`)합니다. 8초 스테일 해제 뒤 새 작업이 잡은 잠금을 늦게 끝난 이전 요청의 `finally` 가 풀지 못합니다.
- **OFF·ON 마지막 프레임 경합**: `state.logoOut.generation` 세대 번호를 ON/OFF 때마다 올리고, `logoOutPush` 가 전송을 시작할 때의 세대와 응답 시점 세대가 다르면 그 결과를 무시합니다. OFF 상태였다면 `clear` 를 한 번 더 보내, clear 보다 늦게 도착한 ON 프레임 뒤에 로고가 남지 않게 합니다.
- **버전 쿼리 플레이스홀더**: `index.html` 은 `<script src="app.js?v=__APP_VERSION__"></script>` 처럼 플레이스홀더를 쓰고 `_serve_index_with_token` 이 매 요청마다 `VERSION` 으로 치환합니다. 버전을 올릴 때 `?v=` 를 손으로 고치다 빠뜨릴 일이 없습니다.
- **버전 표기·내보내기 JSON**: 화면 버전 표시와 장면 목록/제작 목록·로고 세트 내보내기 JSON의 `version`을 `1.6.18`로 올렸습니다.
- **테스트**: `TestV1618LogoOffRobustness` 신규 추가 — cgPost 기본 8초·clear/stop 3초 타임아웃과 AbortController 중단, 프레임 타임아웃 시 `sending` 해제, clear 실패 1회 재시도와 2회 실패 경고 토스트, 스테일 해제 뒤 잠금 토큰 소유권(busy/toggling), ON 마지막 프레임이 clear 보다 늦게 반영돼도 추가 clear 로 정리되는지, `?v=__APP_VERSION__` 가 응답에서 항상 `VERSION` 과 일치하는지를 검증합니다.

### v1.6.17 — 🔄 업데이트 후 옛 스크립트 캐시로 `LOGO 송출 OFF`가 먹통 되던 문제 해결(캐시 금지 헤더 · `?v=1.6.17`) · 모든 영역 우클릭 메뉴(PGM 포함) · 목록 화면 상시 `＋ 파일 추가`
- **원인 규명**: v1.6.16 실사용에서 `LOGO 송출 OFF`를 눌러도 반응이 없던 것은 화면(`index.html` 새 단일 토글 버튼·ON AIR 탈리)은 새 버전인데 브라우저/WebView가 옛 `app.js`를 HTTP 캐시로 계속 쓰면서 클릭 이벤트가 새 버튼에 연결되지 않았던 것입니다. `Ctrl+Shift+R`로 캐시를 비우자 즉시 정상 동작했습니다.
- **정적 파일 캐시 원천 차단 (`server.py`)**: `Handler`가 HTML·JS·CSS(`/`, `/index.html`, `*.js`, `*.css`, `/static/` 아래 같은 확장자) 응답에 항상 `Cache-Control: no-store, no-cache, must-revalidate, max-age=0`, `Pragma: no-cache`, `Expires: 0`을 강제합니다. `_serve_index_with_token`·`SimpleHTTPRequestHandler` 어느 경로로 나가든 `send_header`/`end_headers`에서 덮어씁니다. 글꼴(`/fonts/`)·로고 원본(`/logos/`)·API JSON의 캐시 정책은 그대로입니다.
- **`index.html` 버전 쿼리**: `<script src="stickers.js?v=1.6.17">`, `<script src="app.js?v=1.6.17">`로 불러 업데이트 직후 구버전 스크립트가 절대 남지 않게 했습니다.
- **`LOGO 송출 OFF` 잠금 방어 (`app.js`)**: `state.logoOut.busy`/`toggling` 잠금이 응답 없는 요청으로 굳어도 `LOGO_LOCK_STALE_MS`(8초)가 지나면 저절로 풀리고(`logoOutBusyFresh`/`logoOutTogglingFresh`/`logoOutLocked`), **ON AIR 상태에서는 잠금과 상관없이 `LOGO 송출 OFF`를 우선 처리**(`logoBroadcastOff(true)`)합니다. ON·장치 끄기·화면 비우기도 같은 잠금 판정을 씁니다.
- **PGM 미리보기 페이드 아웃 재검증**: `LOGO 송출 OFF` 직후 `logoFadeOutOnly()`가 `logoPgmFadeStart({kind:"out"})`를 걸고 `requestAnimationFrame`으로 `#cvLogoPgm`을 450ms 동안 1→0으로 매 프레임 페이드 아웃한 뒤 `PGM 없음`으로 떨어뜨립니다. 브라우저 테스트에서 t≈0ms·200ms·550ms 픽셀을 직접 측정해 단계적으로 옅어지고 마지막에 빈 화면이 되는 것을 확인합니다.
- **우클릭 컨텍스트 메뉴 전 영역 활성화**: `#logoItemList` 행은 기존 로고 메뉴를, **빈 영역**은 `📁 파일에서 로고 추가...`·`＋ 빈 페이지 추가`·`＋ UBC 기본 로고 추가`·`▶ 전체 순환`/`■ 정지`·`⭐ 기본 세트 채우기` 메뉴를 띄웁니다. `#logoPresetList` 행은 세트 메뉴, `📁 로고 세트` 영역 빈 곳은 세트 추가·내보내기/불러오기·기본 세트 채우기 메뉴입니다. `#cvLogoPvw`에 이어 **`#cvLogoPgm`에도 우클릭 메뉴**(`● LOGO 송출 ON/OFF`·`⬛ 로고 화면 비우기`·`✏ 편집모드 켜기`/`📡 송출모드로 전환`·편집 대상·`📁 파일에서 로고 추가...`·`🔌 덱링크 장치 끄기`)를 추가했습니다. 모든 핸들러가 `preventDefault()`+`stopPropagation()`으로 브라우저 기본 메뉴를 막고 `#logoCtxMenu`(z-index 99999)를 엽니다.
- **목록 화면 상시 `＋ 파일 추가`**: 좌측 `📋 로고 순서` 목록 바로 위에 `＋ 파일 추가`(`#btnLogoListAddFile`)와 `＋ 빈 페이지`(`#btnLogoListAddBlank`)를 두었고 **`📡 송출모드`에서도 항상 보입니다**. 누르면 `#logoAddFile` 파일 선택창이 열려 PNG·SVG·GIF·영상 로고를 목록에 바로 추가합니다. 우클릭 메뉴에도 `📁 파일에서 로고 추가...` 항목을 넣었습니다.
- **버전 표기·내보내기 JSON**: 화면 버전 표시와 장면 목록/제작 목록·로고 세트 내보내기 JSON의 `version`을 `1.6.17`로 올렸습니다.
- **테스트**: `TestV1617CacheAndLogoMenu` 신규 추가 — HTML·JS·CSS 응답의 캐시 금지 헤더와 `?v=1.6.17` 쿼리, 글꼴 캐시 유지, 잠금이 굳어도 OFF가 동작하는지, OFF 직후 PGM 페이드 아웃을 t=0/200/550ms에 픽셀로 측정, 모든 영역(행·빈 영역·PVW·PGM) 우클릭 메뉴가 실제 마우스 우클릭에 뜨고 항목이 동작하는지, 송출모드에서 목록 `＋ 파일 추가` 버튼이 보이고 파일 선택창을 여는지를 검증합니다.

### v1.6.16 — 🏷️ LOGO 송출 OFF 페이드 아웃(DeckLink 유지) · 고정 단일 토글 버튼 · 로고 좌표 불변 · 로고송출 미리보기 크기 조절
- **`LOGO 송출 OFF` = 페이드 아웃만 (DeckLink 장치 유지)**: 상단/미니 리모컨 `LOGO 송출 OFF`를 눌러도 이제 `/api/logo-out/stop`으로 DeckLink 하드웨어 출력을 끄지 않습니다. 플레이리스트만 멈추고 `LOGO_OUT.clear(fade_ms=450)`으로 현재 프레임을 투명으로 부드럽게 페이드 아웃하며, DeckLink Fill/Key 출력은 계속 살아 있습니다(글리치·재초기화 지연 방지). `PGM` 미리보기(`#cvLogoPgm`)도 0.45초 페이드 아웃 뒤 `PGM 없음` 상태로 넘어갑니다. 하단 `📡 로고 전용 DeckLink 송출` 설정의 작은 **`🔌 덱링크 장치 끄기`** 버튼(`#btnLogoOutDeckStop`)을 눌렀을 때만 장치를 실제로 내립니다.
- **`LOGO 송출 ON` · 고정 단일 토글 버튼**: 상단 `LOGO 송출 ON`/`LOGO 송출 OFF` 두 버튼과 방송송출 미니 리모컨의 두 버튼을 없애고, 같은 자리에서 색·라벨만 바뀌는 **고정 폭 단일 토글 버튼**(`#btnLogoOutToggle` · `#btnRemoteLogoOutToggle`)으로 바꿨습니다. 꺼짐은 어두운 회색 `LOGO 송출 OFF`, 켜짐은 붉은 `● LOGO 송출 ON`(ON AIR 색). ON 시 DeckLink가 이미 실행 중이면 장치를 재시작하지 않고 선택된 로고/세트를 `fade=450`으로 페이드 인하며, 꺼져 있을 때만 `/api/logo-out/start`를 1회 호출합니다. `로고 표시 ON` 체크박스 OFF/ON도 같은 페이드 전환을 따릅니다.
- **`ON`·세트 실행 시 로고 위치·크기(`x, y, w, h`) 불변**: `logoBroadcastOn` · `logoAutoPlaylistStart` · `logoRunSectionIds` · `applyLogoPreset`(로고 세트 클릭/불러오기)은 사용자가 맞춰 둔 좌표를 재계산하거나 덮어쓰지 않습니다. 특히 세트 적용 시 `logoPreserveGeometryFromCurrent`로 현재 목록의 같은 슬롯(`id → presetKey → 이름+종류`)의 `x, y, w, h`를 그대로 보존합니다. 1회성 레거시 마이그레이션도 이미 `builtin`/`presetKey`가 있는 슬롯은 건드리지 않습니다.
- **로고송출 PVW/PGM 미리보기 화면 크기 조절**: 방송송출 탭과 똑같이 `#logoLayout`에도 경계 드래그 스플리터(`.split-v`/`.split-h`)와 좌측 `◀ 좁게`/`넓게 ▶`(`#btnLogoListNarrow`/`#btnLogoListWide`)를 추가하고, 바뀐 폭·높이를 `photoshop-layout-size`에 저장하며 `fitCgMonitors($("logoCenter"))`로 PVW/PGM 캔버스 크기를 다시 맞춥니다.
- **페이드 로직 보완(`server.py`)**: `CgOutput.set_frame`이 목표 프레임이 투명이면 `out`(전체 페이드 시간 동안 알파 페이드 아웃), 출발점이 투명이면 `in`(전체 페이드 인), 둘 다 내용이 있으면 기존 절반씩 `cross`로 처리합니다. `/api/logo-out/clear`는 `fade`(0~5000ms)를 안전하게 파싱해 응답에도 `fade`를 돌려줍니다.
- **버전 표기·내보내기 JSON**: 화면 버전 표시와 장면 목록/제작 목록 내보내기 JSON, 로고 세트 내보내기 JSON의 `version`을 `1.6.16`으로 올렸습니다.
- **테스트**: `TestV1616LogoOffFadeOut` 신규 추가 — LOGO 송출 OFF 시 `/api/logo-out/stop` 미호출·`/api/logo-out/clear(fade=450)` 호출·DeckLink 유지, PGM 미리보기 페이드 아웃, 단일 토글 버튼 고정 폭/라벨/색 전환, DeckLink 장치 끄기 버튼, `ON`·세트 적용 시 좌표 불변, 로고송출 미리보기 크기 조절, 서버 `CgOutput` 페이드 아웃/인을 검증합니다.

### v1.6.15 — 🏷️ 기본 로고 6종·기본 로고 세트 3개 자동 시드 · 로고 세트 내보내기/불러오기(.json)
- **첫 실행 기본 로고 6종 자동 시드**: 깨끗한 `localStorage`에서 처음 `🏷️ 로고송출` 탭을 열면 목록이 텅 비어 있던 문제를 고쳤습니다. 1회성 플래그(`photoshop-logo-seeded` = `v1.6.15`)를 두어 **아직 시드된 적이 없고 `logoItems`가 비어 있을 때** 기본 로고 6종을 실무 순서로 자동 생성합니다 — ①`화면해설방송 제작 고지`(`hdnotice`, 5초) ②`UBC`(`ubc`) ③`UBC | SBS`(`ubcsbs`) ④`UBC + 시계`(`ubcclock`) ⑤`UBC | SBS + 시계 LIVE`(`ubcsbsclocklive`) ⑥`UBC 2열 날씨`(`ubcweather`). 모두 1920×1080 우상단 기본 위치이고, 편집모드에서 고친 기본 템플릿(`photoshop-logo-default-overrides`)이 있으면 그 내용으로 만듭니다.
- **기본 로고 세트 3개 자동 시드**: `logoPresets`가 비어 있을 때 실무형 세트 3개를 자동 생성해 저장합니다 — **`1→2 화면해설 · UBC`**(화면해설 고지 5초 → UBC 유지), **`3→4 화면해설 · UBC|SBS`**, **`5→6 화면해설 · UBC+시계 LIVE`**. 각 세트는 자체 1·2번 슬롯(`화면해설방송 제작 고지(5초)` → 대상 로고(유지))을 품고 `구간 1→2`로 동작합니다. 세트 버튼을 누르면 해당 세트가 적용되면서 바로 `LOGO 송출 ON` + 구간 송출이 시작됩니다. 사용자가 지운 뒤에는 1회 시드 플래그 때문에 다시 생기지 않습니다.
- **`⭐ 기본 세트 채우기` 보조 버튼**: 실수로 전부 지웠을 때 좌측 로고 세트 영역의 `⭐ 기본 세트 채우기` 버튼으로 빠진 기본 로고·기본 세트만 다시 채울 수 있습니다(기존 사용자 항목·세트는 보존).
- **`📤 세트 내보내기` / `📥 세트 불러오기`(.json)**: 좌측 `📁 로고 세트` 영역에 두 버튼(`📤 내보내기` / `📥 불러오기`)과 숨겨진 파일 입력(`#logoPresetFile`, `accept=".json"`)을 추가했습니다. 내보내기는 현재 `state.logoPresets`와 `state.logoItems`를 담은 JSON(`LiveCG-로고세트.json`)을 내려받습니다. 불러오기는 JSON 파일에서 유효한 로고 세트(`presets`) 또는 로고 슬롯(`items`)을 골라 현재 목록/세트에 안전하게 추가하고(이름 중복 시 ` (2)` 같은 새 이름, 슬롯 id 재발급·`sectionIds` 재매핑) `localStorage`에 저장하며, 첫 번째 불러온 세트를 바로 적용합니다.
- **목록 최상단 · 단순 UI**: 내가 만든 로고 목록(`#logoItemList`)을 좌측 최상단 `📋 로고 순서`(번호·이름·시간 뱃지)로 올리고, `📁 로고 세트` 영역은 목록 아래에 컴팩트하게 두었습니다. 숫자만 있던 `1→2`/`3→4`/`5단독` 빠른 구간 버튼·중복 조작줄·긴 줄글 안내는 화면에서 감췄고, 저장된 로고 세트 버튼에는 **`화면해설방송 제작 고지(5초) → UBC(계속)`**처럼 실제 로고 이름과 표시 시간이 그대로 보입니다. 기본 템플릿 관리(6종 추가·편집·덮어쓰기·복원)는 `🛠 기본 로고 관리` 접이식 토글로 정리했습니다.
- **표시 시간 빠른 선택**: 하단 편집기 `표시 시간(초)` 옆에 **`계속`·`3초`·`5초`·`10초`** 칩 버튼을 추가해 누르면 즉시 저장됩니다(현재 값 강조). 로고 목록 행 오른쪽 시간 뱃지를 **클릭하면 `계속 → 3초 → 5초 → 10초` 순환**, 우클릭 메뉴에서도 시간을 바로 바꿉니다.
- **우클릭 컨텍스트 메뉴**: 로고 목록 행 우클릭 → `👁️ PVW 스탠바이`·`🔴 PGM TAKE`·`⏱ 표시시간(계속/3초/5초/10초)`·`✏ 편집모드에서 변경`·`🏷️ 이름 바꾸기`·`📍 기본 위치(우상단)로`·`⬆ 위로`/`⬇ 아래로`·`＋ 새 항목 추가 (복제)`·`＋ 빈 페이지 추가`·`🗑 삭제`. 로고 세트 행 우클릭 → `＋ 현재 구성으로 새 세트 추가`·`🏷️ 세트 이름 변경`·`💾 현재 목록으로 세트 덮어쓰기`·`🗑 세트 삭제`. PVW 캔버스 우클릭 → `🔴 PGM TAKE`·`✏ 편집모드 켜기`/`📡 송출모드로 전환`·대상 전환(`🏷️ 로고`/`⏱ 시계`/`🌤 날씨`, 편집모드일 때)·`＋ 복제해 새 슬롯 추가`·`📍 선택 대상 기본 위치로`·`🗑 현재 슬롯 삭제`·`⬛ 로고 화면 비우기`. 메뉴는 화면 밖으로 잘리지 않게 클램핑되고 바깥 클릭·`Esc`로 닫힙니다. 이름 변경 등 입력은 앱 모달(`appModalPrompt`)을 씁니다.
- **편집 완료 → 송출모드 바로 전환**: 상단 모드 버튼은 송출모드일 때 `✏ 편집모드`, 편집모드일 때 **`📡 송출모드로 돌아가기 (편집모드 ON)`**으로 현재 상태와 동작을 한눈에 보여 줍니다. 하단 편집 패널에도 **`📡 편집 완료 · 송출모드로`** 버튼을 추가해, 저장되지 않은 변경이 있으면 자동 저장 후 바로 송출모드로 돌아가며 `송출모드로 전환했습니다 (편집 내용 반영됨)` 토스트를 띄웁니다.
- **버전 표기·내보내기 JSON**: 화면 버전 표시와 장면 목록/제작 목록 내보내기 JSON의 `version`을 `1.6.15`로 올렸습니다.
- **테스트**: `TestV1615DefaultLogoSeeds` 신규 추가 — 깨끗한 `localStorage`에서 `🏷️ 로고송출`을 열자마자 기본 로고 6종(순서·`presetKey`·표시 시간)과 기본 로고 세트 3개(실제 로고 이름·시간 표시)가 목록 아래에 보이는지, 기본 세트 클릭 시 `LOGO 송출 ON` + `구간 1→2` 송출 시작·`5초 → 유지` 전환, 1회 시드 플래그(지운 뒤 다시 생기지 않음)와 `⭐ 기본 세트 채우기`, 표시 시간 칩(계속/3초/5초/10초)·시간 뱃지 클릭 순환, 로고 목록·로고 세트·PVW 우클릭 메뉴 동작(클램핑·Esc·바깥 클릭·이름 변경·복제·빈 페이지·이동·삭제·세트 추가/이름 변경/덮어쓰기/삭제·편집모드/대상 전환), `📡 편집 완료 · 송출모드로` 자동 저장+전환, 세트 내보내기(JSON 파일 다운로드)와 JSON 파일 업로드 후 세트 목록 반영을 검증합니다.

### v1.6.14 — 🏷️ 로고송출 📡 송출모드(리모컨) / ✏ 편집모드 · 좌측 로고 세트 원클릭 ON · 크로스페이드 · 기본 템플릿 6종 편집 · 시계·날씨 이관
- **📡 송출모드(기본) / ✏ 편집모드 분리**: 기본 상태는 순수 리모컨입니다. 좌측 로고 세트·로고 목록, 가운데 PVW/PGM, 상단 툴바(`스탠바이`·`TAKE`·`다음 TAKE`·`화면 비우기`, `F7 시계`·`F8 날씨`·`LIVE` ON/OFF, `LOGO 송출 ON/OFF`), 하단 `📡 로고 전용 DeckLink 송출`만 남고 PVW 드래그·하단 세부 편집 패널·기본 템플릿 편집기는 숨겨집니다. 상단 **`✏ 편집모드`** 버튼을 켜면 PVW에서 로고·시계·날씨를 직접 클릭·끌어 이동·모서리 크기 조절이 활성화되고, 하단 편집 패널과 기본 템플릿 편집기가 열립니다. 다시 끄면 송출모드로 돌아갑니다.
- **선택 로고 편집 저장 명확화**: 하단 로고 편집기에 **`💾 수정 저장`**(현재 슬롯에 확정 반영·저장)과 **`＋ 새 슬롯으로 복제`** 버튼을 추가했습니다. 1줄 문구(`UBC` / `UBC | SBS` / 직접 입력), 2줄 시계·LIVE 문구(`LIVE` 문구 직접 입력)·크기·글자색, 화면해설 고지·공지 배너(제목·본문·폰트·제목/본문 크기·줄간격·글자색·배경색·배경 투명도·둥글기·테두리), 위치·크기·투명도·표시 시간을 모두 편집합니다.
- **좌측 로고 세트(원클릭 자동 `LOGO 송출 ON`)**: 우측 하단에 있던 `▶ 로고 플레이리스트 · 프로그램별 로고 세트` 패널을 **좌측 `로고송출 목록` 위쪽**으로 옮겼습니다. `1→2`, `3→4`, `5→6…` 짝수 구간 원클릭 버튼과 이름을 적어 **`💾 세트 저장`**으로 여러 세트를 등록·수정·삭제합니다. 저장된 세트 버튼을 누르면 세트가 적용되면서 **자동으로 `LOGO 송출 ON`(`logoBroadcastOn`) + 플레이리스트/구간 송출이 바로 시작**됩니다.
- **로고 전환 크로스페이드(약 0.45초)**: 플레이리스트·선택 구간 실행 중 로고가 A → B로 바뀔 때 이전 로고 페이드아웃 + 새 로고 페이드인이 겹쳐 그려집니다. `PVW`/`PGM` 미리보기와 DeckLink로 보내는 실제 `LOGO_OUT` 프레임(`composeLogoOutput`)에 똑같이 적용됩니다.
- **기본 템플릿 6종 자체 편집·덮어쓰기·복원**: `UBC`, `UBC | SBS`, `UBC + 시계`, `UBC | SBS + 시계 LIVE`, `UBC 2열 날씨`, `화면해설방송 제작 고지` 기본 템플릿을 편집모드에서 불러와 이름·문구·옵션·크기·색을 고치고 **`💾 기본 템플릿에 덮어쓰기`** 저장(`localStorage` `photoshop-logo-default-overrides`)하거나 **`↺ 기본값 복원`**할 수 있습니다. 다음부터 그 템플릿 버튼을 누르면 수정된 내용대로 새 슬롯이 추가됩니다. `화면해설방송 제작 고지`는 실시간 캔버스(`kind:"notice"`)로 그려 목록에 추가된 슬롯 자체도 하단 편집기에서 문구·색상·크기를 바로 편집합니다.
- **시계·날씨를 `📡 방송송출` → `🏷️ 로고송출`로 완전 이관**: 방송송출 상단 `F7 시계`/`F8 날씨` 버튼과 하단 시계·날씨 디자인 패널을 로고송출 탭으로 옮겨(툴바 `F7 시계`·`F8 날씨`, 하단 `🕒 시계 편집`·`🌤 날씨 편집`) `PVW`/`PGM`/`LOGO_OUT`에 **로고 + 시계 + 날씨**가 함께 합성되도록 했습니다. `composeBroadcast`(방송송출 PGM/자막 Fill·Key)에는 시계·날씨를 더 이상 중복 합성하지 않으며, 방송송출 탭에는 **로고송출 미니 리모컨**만 남습니다.
- **편집 대상(로고 / 시계 / 날씨) 전환**: 편집모드 PVW에서 대상 박스를 직접 클릭·드래그·모서리 리사이즈하고, 선택 대상에 맞춰 하단 패널이 `로고 편집` / `🕒 시계 편집` / `🌤 날씨 편집`으로 전환됩니다. 시계는 폰트·시간/날짜 크기·글자색·배경색·배경 투명도·둥글기·테두리·배치·요일·시간/날짜 개별 X/Y 오프셋·박스 X/Y/너비/높이·24/12시간제·날짜 표시·네이버 시각 연동/동기화 상태, 날씨는 배치 레이아웃(UBC 2열·가로 등)·로고 날씨 배치·폰트·크기·글자색·배경색·투명도·둥글기·테두리·도시 순환/고정·순환 간격(초)·박스 X/Y/너비/높이·`↻ 새로고침`을 모두 편집합니다. 시계·날씨 레이어는 `F7`/`F8`로 켜고 끕니다.
- **버전 표기·내보내기 JSON**: 화면 버전 표시와 내보내기 JSON의 `version`을 `1.6.14`로 올렸습니다.
- **테스트**: `TestV1614LogoEditModes` 신규 추가 — 좌측 다중 로고 세트 저장·세트 클릭 시 `LOGO 송출 ON`+자동 송출, 크로스페이드 중간 알파, 기본 템플릿 편집·덮어쓰기·재적용·복원, 선택 로고 `💾 수정 저장`·복제, 송출모드/편집모드 전환·PVW 드래그 활성/잠금, 시계·날씨 편집·PVW 이동/리사이즈·방송송출 미합성 검증. 기존 방송송출 시계·날씨 테스트는 이관된 로고송출 구조에 맞게 정리했습니다.

### v1.6.13 — 🏷️ 로고송출 기본 로고 우상단 배치 · 실제 UBC·SBS 워드마크 · v1.6.11 파란 박스 로고 자동 마이그레이션 · 키보드 단축키 · LOGO 송출 ON/OFF·플레이리스트 자동 송출 · 자동 업데이트 교체 제거(새 버전 알림·릴리즈 열기)
- **기본 로고 위치 우상단 통일**: `UBC`, `UBC | SBS`, `UBC + 시계`, `UBC | SBS + 시계 LIVE`, `UBC 2열 날씨`, `화면해설방송 제작 고지` 기본 프리셋을 모두 1920×1080 **우상단**(위 56px · 오른쪽 여백 120px, `x = 1920 - 120 - 슬롯 너비`)에 배치합니다. 로고 내용도 슬롯 오른쪽에 맞춰 정렬되고, 하단 **[기본 위치]** 버튼도 우상단 기본 위치로 돌아갑니다. 새로 임포트한 로고 파일의 기본 위치도 우상단입니다.
- **UBC·SBS 실제 방송 워드마크**: 1줄 `UBC | SBS` 를 일반 글꼴 대신 실제 UBC·SBS 방송 로고처럼 **굵고 둥근 볼드 벡터 글리프 패스**로 그립니다. 가운데 `|` 는 깔끔하고 얇은 흰색 세로선이고, 2줄 `21(월) | 07:02`(같은 폭으로 정갈하게 압축한 흰 글자 + 은은한 그림자)는 1줄 오른쪽에 맞춰 오른쪽 정렬하며, `LIVE` 를 켜면 시계 줄 오른쪽에 깔끔한 흰색 `LIVE` 글자가 붙습니다. 배경은 완전 투명합니다.
- **v1.6.11 파란 박스 기본 로고 자동 마이그레이션**: 업데이트 후 처음 열 때 `localStorage`(`photoshop-logo-items`)에 남아 있던 예전 `v1.6.11` 파란 박스/네이비 박스 기본 로고 5종(`UBC`, `UBC SBS`, `UBC + LIVE`, `UBC SBS + LIVE`, `화면해설방송 제작 고지`)을 그림 색·크기로 확인해 새 투명 배경·우상단 기본 슬롯으로 1회 자동 교체합니다. **사용자가 직접 임포트(PNG/SVG/GIF/영상)한 슬롯은 절대 건드리지 않으며**, 이미 직접 옮긴 위치·크기는 그대로 보존하고, 1회성 플래그(`photoshop-logo-layout-version`)로 이후 다시 옮긴 위치를 되돌리지 않습니다. `v1.6.12` 기본 로고가 옛 좌상단 기본 값(`48, 40`)에 그대로 있던 경우도 우상단으로 옮깁니다.
- **버전 표기·내보내기 JSON**: 화면 버전 표시와 장면 목록/제작 목록 내보내기 JSON의 `version`을 `1.6.13`으로 올렸습니다.
- **🏷️ 로고송출 탭 키보드 단축키 (`📡 방송송출`과 동일)**: `🏷️ 로고송출` 탭이 활성일 때 텍스트 입력칸에 포커스가 없으면 `↑` / `↓` ( `PageUp` / `PageDown` / `Home` / `End` 포함)로 로고 목록 선택을 이동하고(선택 행 스크롤·강조·PVW 미리보기 갱신), `Enter`(또는 단축키 `standby`)는 선택한 로고를 **PVW 스탠바이**, `Space`(또는 단축키 `take`)는 **PGM TAKE 송출**(`e.preventDefault()` · 키 반복 무시), `Esc` / `Alt+Esc` / `Ctrl+Shift+X`(또는 단축키 `clear`)는 로고 화면을 투명으로 비웁니다. 입력칸 포커스 중에는 일반 키를 가로채지 않습니다.
- **상단 `LOGO 송출 ON` / `LOGO 송출 OFF` 고대비 전원 버튼**: 기존 작은 `로고 송출 켜기` / `로고 송출 끄기` 버튼을 멀리서도 한눈에 들어오는 큰 대형 고대비 버튼으로 바꿨습니다. ON AIR 때 `LOGO 송출 ON` 버튼이 붉은색으로 점등되고 **붉은 `ON AIR` 탈리 램프**가 점멸하며, `LOGO 송출 OFF` · `로고 DeckLink` 표시등도 함께 바뀝니다. `📡 방송송출` 탭의 **로고송출 미니 리모컨**(`LOGO 송출 ON/OFF` · 상태 칩)과 ON/OFF 상태·탈리 점등이 정확히 동기화됩니다.
- **`LOGO 송출 ON` 시 로고 플레이리스트 자동 송출**: 상단(또는 미니 리모컨) `LOGO 송출 ON`을 누르면 로고 전용 DeckLink 출력(`logoOutStart`)과 함께 체크된 로고 **플레이리스트가 자동으로 시작**되어 표시 시간에 따라 플레이리스트처럼 순환 송출됩니다(선택 구간 모드가 있으면 그 구간 실행 · 체크된 항목이 1개뿐이거나 표시 시간이 0초면 해당 로고를 즉시 PGM에 올려 유지). `LOGO 송출 OFF`를 누르면 플레이리스트 재생을 멈추고(`logoPlayStop`) 로고 DeckLink 송출을 끕니다(`logoOutStop`). DeckLink가 연결되지 않은 환경에서도 UI·PGM 상태는 정상 ON AIR로 동작합니다.
- **자동 교체 제거 · 새 버전 알림 · 릴리즈 페이지 열기**: `server.py`의 `Updater`에서 백그라운드 다운로드·SHA-256 검증·ZIP 해제·교체 스크립트(`apply-update.ps1`/`apply-update.bat`/`apply-update.sh`) 생성·강제 종료 후 재시작 실행을 모두 제거하고, GitHub 최신 릴리즈 버전 확인(`check_async` · `ensure_checked` · `status`)과 **`release_url` 반환**만 남겼습니다. `/api/update/status` · `/api/update/check`는 그대로 동작하고, `/api/update/apply` · `/api/update/restart`는 자동 교체 없이 `release_url` 안내만 돌려줍니다. UI에서도 다운로드 진행률·교체 로그·재시작 교체 버튼을 없애고, 새 버전이 감지되면 **`새 버전 vX.X.X 출시`** 알림과 **릴리즈 페이지(다운로드 창)를 여는 버튼**(`window.open(release_url, "_blank")`)만 표시합니다. 이미 최신이면 `최신 버전입니다 (v1.6.15)`으로 간단히 알려 줍니다.
- **테스트**: `TestV1613LogoUpright` · `TestV1613LogoShortcutPower` 신규 추가 — 우상단 기본 좌표·[기본 위치] 복귀·벡터 워드마크/시계 레이아웃·v1.6.11 파란 박스 로고 자동 마이그레이션(사용자 임포트·직접 옮긴 위치 보존), 그리고 `page-logo` 에서 `↓` → `Enter` → `Space` 키 선택·PVW·PGM TAKE·Esc 비우기, 상단 `LOGO 송출 ON` 클릭 시 플레이리스트 자동 시작·ON AIR 탈리 점등·미니 리모컨 동기화·`OFF` 정지 검증.

### v1.6.12 — 🏷️ 로고송출 탭 2분할 PVW/PGM 개편 · UBC 실시간 시계·LIVE·2열 날씨 · 기본 로고 전면 개편
- **`🏷️ 로고송출` 탭을 방송송출과 같은 구조로**: 거대한 단일 `로고 작업창`을 없앴습니다. `상단 툴바 + 왼쪽 로고송출 목록 + 가운데 2분할 PVW 스탠바이 / PGM 송출 + 하단 설정(선택 로고 편집 · 로고 전용 DeckLink · 플레이리스트/세트)`으로 `📡 방송송출` 탭과 동일하게 통일했습니다.
- **단일 슬롯 PVW → PGM 절체(겹침 버그 해결)**: 기본값에서 여러 슬롯이 동시에 겹쳐 그려지던 현상을 없앴습니다. 선택한 슬롯 하나가 PVW에 올라가고 **[TAKE]**를 누르면 PGM 캔버스를 `clearRect`로 깨끗이 지운 뒤 새 로고 하나만 절체합니다. 툴바에 **[스탠바이] · [TAKE] · [다음 TAKE] · [화면 비우기] · [시계] · [LIVE] · [로고 송출 켜기/끄기]**를 두었고, 체크한 로고를 겹쳐 표시하는 **`겹침 표시`** 옵션은 기본 OFF로 유지했습니다.
- **UBC 실제 방송 로고 디자인(투명 배경)**: 파란 배경 박스를 없애고 투명 배경 위 굵은 흰/밝은 회색 산세리프 글자 + 얇은 어두운 외곽선·그림자 + 세로 구분선(`|`)으로 `UBC`, `UBC | SBS`, `UBC + 시계`, `UBC | SBS + 시계 LIVE`를 캔버스로 그립니다. PVW에서 끌어 위치·모서리로 크기·휠로 투명도를 조절하며, 하단 편집칸에서 1줄 문구(`UBC` / `UBC | SBS`)·시계·LIVE·글자색을 바꿉니다.
- **2줄 실시간 시계 + LIVE**: 2줄째에 `21(월) | 07:02`(일(요일) | 시:분)을 실시간으로 갱신하고, **LIVE**를 켜면 시계 줄 오른쪽에 `LIVE` 글자만 깔끔하게 추가합니다(`21(월) | 07:02  LIVE`). 로고 전용 출력에도 1초 간격으로 갱신됩니다.
- **UBC 2열 날씨 스타일**: `📡 방송송출` 날씨 배치에 **`UBC 2열 (박스 없음 · | 구분)`**을 추가해 `울산 | 맑음` / `3°C`를 테두리·배경 박스 없이 흰 글자로 표시합니다. `🏷️ 로고송출`에도 **`UBC 2열 날씨`** 슬롯(원하면 위에 시계·LIVE 줄 추가)을 넣었습니다.
- **화면해설방송 제작 고지·임포트 유지**: `화면해설방송 제작 고지`와 `＋ 공지 배너`·`＋ LIVE 글자`도 박스형에서 투명 배경 + 흰 글자 방송 스타일로 다듬었습니다. PNG·SVG·GIF·영상(WebM/MOV/MP4) 다중 임포트와 플레이리스트·선택 구간 실행·프로그램별 로고 세트 저장은 그대로 동작합니다.
- **버전 표기·내보내기 JSON**: 화면 버전 표시와 장면 목록/제작 목록 내보내기 JSON의 `version`을 `1.6.12`로 올렸습니다.
- **테스트**: `TestV1612LogoPvw` 신규 추가 — 단일 슬롯 PVW→PGM `clearRect` 절체·겹침 옵션·실시간 시계/LIVE 토글·UBC 2열 날씨(방송송출·로고송출)·기본 로고 6종·버전/문서 토큰. 기존 v1.6.11 테스트는 새 로고송출 화면에 맞게 갱신했습니다.

### v1.6.11 — 🏷️ 로고송출 탭: 로고 전용 DeckLink Fill/Key 별도 송출 · 사전 테스트 로고 4종 + 화면해설방송 제작 고지 · 파일 임포트
- **탭 위치·이름**: `🏷 로고` 탭을 **`🏷️ 로고송출`**로 바꾸고, 상단 내비게이션에서 **`📡 방송송출` 바로 오른쪽(2번째)**으로 옮겼습니다.
- **로고 전용 별도 DeckLink Fill/Key 출력**: `server.py`에 `LOGO_OUT`(로고 전용 `CgOutput`)을 추가해 방송송출(`CG`)과 **상태·프레임·프로세스가 완전히 독립된 두 번째 파이프라인**으로 분리했습니다. 로고송출 탭에서 **로고 Fill/Key 포트(`logo_fill_device`·`logo_key_device`)**, 방송 포맷, Fill 방식(Shaped/Straight), Key 반전을 따로 설정하고 **로고 송출 켜기/끄기/화면 비우기**를 제어합니다. 4출력 DeckLink 기준 방송송출(1·2번 포트)·로고송출(3·4번 포트)로 나누어 쓸 수 있습니다.
- **독립 로고 PVW / 로고 PGM**: 로고송출 탭 하단에 **로고 PVW**(선택 슬롯 미리보기)와 **로고 PGM**(실제 로고 전용 출력으로 나가는 화면 · ON AIR 램프)을 추가하고, **[▶ 로고 TAKE (PVW → PGM)]** 버튼을 넣었습니다.
- **방송송출은 자막 전용, 로고는 미니 리모컨만**: `📡 방송송출` 탭에서 로고 표시 토글·로고 합성·`F9 로고` 제어를 완전히 제거했습니다. 방송송출 PGM에는 로고가 **이중 합성되지 않으며**, 하단 `시계·날씨` 옆에 **로고송출 미니 리모컨**(현재 로고 DeckLink ON/OFF 상태·로고송출 ON/OFF·현재 슬롯 확인·◀ 이전 / 다음 ▶·슬롯 선택 전환·구간 실행·전체 순환·`🏷️ 로고송출` 탭 열기)만 두었습니다. 미니 리모컨은 제어만 하고, 로고 파일·크기·플레이리스트·장치 설정은 모두 로고송출 탭에서 합니다.
- **사전 테스트용 기본 로고 4종 + 화면해설방송 제작 고지**: 투명 PNG로 `UBC`, `UBC SBS`(2단 병기), `UBC + LIVE`(2줄), `UBC SBS + LIVE`(2줄), 그리고 `화면해설방송 제작 고지` 프리셋을 탑재했습니다. **⭐ 기본 제공 로고** 버튼으로 하나씩 넣거나 **[＋ 기본 5종 한 번에]**로 바로 테스트할 수 있습니다.
- **로고 파일 임포트**: `PNG · SVG · GIF · JPG · WEBP · WEBM · MOV · MP4`를 **여러 개 한 번에** 임포트할 수 있습니다(`.svg` 업로드·서빙 추가). 로고 작업창에서 끌어 위치·모서리 핸들로 크기·휠로 투명도를 조절하고 플레이리스트 슬롯에 저장합니다.
- **방송송출에서 로고 코드 완전 분리**: `F9 로고` 단축키·버튼, `ovLogoOn`·`ovLogoFile`·`ovLogoPos`·`ovLogoSize`와 방송송출 PGM의 로고 합성(`setLogoImage`·`drawBroadcastOverlay` 로고 분기)을 제거했습니다. 방송송출 전체 비우기는 자막·시계·날씨·스크롤만 비우고 로고송출 파이프라인은 건드리지 않습니다.
- **버전 표기·내보내기 JSON**: 화면 버전 표시와 장면 목록/제작 목록 내보내기 JSON의 `version`을 `1.6.11`으로 올렸습니다.
- **테스트**: `TestV1611LogoBroadcast` 신규 추가 — 로고 전용 DeckLink 파이프라인 독립성·`/api/logo-out/*` API·탭 위치·미니 리모컨·기본 로고 4종+고지·SVG/멀티 파일 임포트·방송송출 PGM 이중 합성 없음.

### v1.6.10 — 1920×1080 UI 글자·여백 슬림화 · 툴바 1줄 · 시계/로고 한 화면에
- **방송 콘솔형 컴팩트 UI(1920×1080 기준)**: 상단 로고(`34px → 22px`), 탭 버튼(`20px/52px → 14.5px/38px`), 툴바 버튼(`15px/40px → 13px/32px`, `TAKE 14.5px`, `F7 시계·F8 날씨·F9 로고 14.5px/36px/96px`), 본문 기본 글자(`15px → 13px`)를 줄여 전체 화면이 한눈에 들어오도록 다듬었습니다.
- **방송송출 툴바 1줄 고정**: `송출 켜기 · 송출 중지 · DeckLink OFF · 세이프가드 ON`이 둘째 줄로 떨어지지 않도록 툴바 높이·패딩·간격을 줄였고, 1900px 미만(키 안내)과 1720px 미만(브랜드 포함)에서는 툴바 보조 표기를 접어 좁은 FHD 창(Windows 125% 배율 등)에서도 1줄을 유지합니다.
- **아래 3칸(`급한 수정` · `Attributes` · `시계·로고`)이 1920×1080 한 화면에**: 하단 패널 기본 높이를 `480px`로 넓히고 카드 패딩·입력 높이·글자를 슬림화했습니다. `시계·로고`는 시계 / 로고 / 전국 날씨(3열)로 나뉘어 스크롤 없이 전부 보입니다. (QHD·4K UHD는 비례 축소)
- **`라벨` 입력칸 폭 확보**: `급한 수정`의 `라벨` 칸을 3칸 폭으로 넓혀 `프라임뉴스` 같은 4~5글자가 잘리지 않고 보입니다.
- **`▶ 스크롤 재생 (Space)` 버튼 겹침 수정**: 낮은 창(`max-height:820px`)에서 PGM 모니터 오른쪽 아래에 겹쳐 있던 버튼을 모니터 바로 아래 줄에 그대로 두고, 캔버스가 남는 높이에 맞춰 줄어들게 했습니다.
- **제작 탭(뉴스자막·예능자막·스크롤)도 슬림화**: 목록 항목·편집칸·세부 설정·디자인 요소 속성 글자를 12~13.5px 수준으로 줄여 하단 `PNG 저장`·`TGA 저장`·`새 페이지로 목록 추가`까지 잘리지 않고 보입니다.
- **버전 표기·내보내기 JSON**: 화면 버전 표시와 장면 목록/제작 목록 내보내기 JSON의 `version`을 `1.6.10`으로 올렸습니다.

### v1.6.9 — 기본 포트 8795 분리(누룽지 다이어리 8791 충돌 방지) · 서비스워커 자동 해제
- **기본 포트 `8791` → `8795`**: 같은 PC에서 쓰는 `누룽지 다이어리 PC`(8791 포트 + `sw.js` 서비스워커)와 주소가 겹치지 않도록 LiveCG Studio 로컬 서버의 기본 포트를 8795로 옮겼습니다. 바탕화면 바로가기·앱 창 주소·실행 중 감지·옛 버전 종료·Host/Origin 검증 모두 `PORT` 값을 따르므로 8795로 통일됩니다.
- **`PHOTOSHOP_PORT` 환경변수**: 다른 포트로 띄우고 싶을 때 `PHOTOSHOP_PORT=8800`처럼 지정하면 그 포트를 씁니다.
- **CI 스모크 테스트 호환**: `.github/workflows/build-windows.yml`은 수정하지 않았습니다. GitHub Actions(`GITHUB_ACTIONS=true`)에서 빌드한 `PhotoShop.exe`는 기존 스모크 테스트 주소인 8791로 뜨고, 사용자의 Windows PC에서 실행할 때는 항상 8795로 뜹니다.
- **서비스워커 자동 해제**: `static/index.html` 첫 스크립트에서 `navigator.serviceWorker.getRegistrations()`로 남아 있는 서비스워커 등록을 모두 해제해, 이전에 캐시된 `sw.js`가 화면·요청을 가로채지 않도록 했습니다.
- **버전 표기·내보내기 JSON**: 화면 버전 표시와 장면 목록/제작 목록 내보내기 JSON의 `version`을 `1.6.9`로 올렸습니다.

### v1.6.8 — 실사용 4대 요청 · 제작 목록 분리 · 예능 프로그램 편집 · 누끼 보관함(내장 106종) · 보안/안정화
- **AI 자동누끼 → 복사 → 붙여넣기**: 누끼·변환 탭에 **[📋 누끼 복사]**(내부 `state.cutClipboard` + 브라우저 클립보드 동시 저장)를 추가하고, 뉴스자막·예능자막·썸네일 탭에 **[📋 누끼 붙여넣기]** 버튼과 `Ctrl+V` 우선 분기를 넣었습니다. 누끼 클립보드가 있으면 스크린샷 스타일 복제보다 누끼 이미지 요소를 먼저 캔버스에 붙여넣습니다.
- **제작 탭 세이프가드 토글**: 뉴스자막·예능자막 작업창 상단 바에 **[🛡️ 세이프가드 ON/OFF]**를 추가해 제작 중에도 90% Action Safe · 80% Title Safe 선을 켜고 끕니다(송출·저장에는 안 찍힘).
- **예능 바 형태 편집·회전**: 예능자막/요소 속성에서 **바 길이(너비) · 바 높이 · 색상 · 투명도 · 회전(각도 °)**을 조절하고, `drawDesignElement`·`drawFun`·`composeBroadcast`에 중심 기준 `rotation`을 실제 반영합니다. 빠른 바 프리셋(둥근 알약 바 · 기울어진 리본(-4°) · 형광펜 밑줄 바 · 2단 강조 바)과 예능 이모티콘 팔레트 12종(⚡💢💦💖✨❓❗🔥😂👏🎉💣)도 추가했습니다.
- **작업창 클릭·드래그 이동**: `#cvFun`에서 디자인 요소(`rect`/`text`/`sticker`)뿐 아니라 **예능 메인 자막 글자**도 클릭해 끌어 이동(`fX`/`fY`)할 수 있게 했고, 회전한 요소도 정확히 집히도록 히트 테스트를 회전 보정합니다.
- **템플릿 깊은 복사 분리**: `FUN_PACKS`·예능 프로그램 세부 스타일·`customShapesList` 프리셋에서 적용할 때 항상 깊은 복사로 현재 작업 초안만 수정해 원본·다른 템플릿이 글자 수정으로 오염되지 않습니다.
- **제작 목록과 방송송출 목록 분리**: 뉴스자막 왼쪽은 **📰 뉴스 제작 목록**(`state.newsWorkList`, `photoshop-news-worklist`), 예능자막 왼쪽은 **🎉 예능 제작 목록**(`state.funWorkList`, `photoshop-fun-worklist`)이 되었고, [새 페이지로 목록 추가]는 방송송출 목록을 건드리지 않고 제작 목록에 쌓입니다. 클릭·드래그 정렬·수정 저장·삭제·JSON 저장/불러오기·전체 PNG·**[📡 방송송출 목록으로 보내기](선택/전체)**를 지원하며, 방송송출 탭의 목록 불러오기로도 그대로 넣을 수 있습니다.
- **예능 프로그램 추가·수정·삭제**: 예능자막 탭에서 **[＋ 프로그램 추가]**(인앱 입력 모달, 기본 세부 스타일 5종) · **[✏ 이름 수정]** · **[🗑 삭제]** · **[↺ 기본값 복원]**을 제공하고, 세부 스타일 카드마다 **[💾 현재 디자인을 이 스타일에 덮어쓰기] · [＋ 새 세부 스타일 추가] · [🗑 세부 스타일 삭제]**를 추가했습니다. 사용자 편집 상태는 `photoshop-fun-programs`에 영구 저장됩니다.
- **누끼 보관함 + 기본 내장 스티커 106종**: 누끼 탭 **[💾 누끼 보관함 저장]**(이름 지정/자동, 최대 512px로 가볍게 저장)과 뉴스·예능·썸네일의 **[📚 누끼 보관함]** 모달에 **카테고리 필터·이름 검색·클릭 삽입·삭제**를 넣었습니다. `static/stickers.js`가 **5개 카테고리 × 21종 이상 = 106종** 방송용 투명 스티커(감정·리액션 / 예능 도장·배지 / 뉴스·방송 / 화살표·말풍선 / 소품·날씨)를 캔버스로 가볍게 생성합니다.
- **템플릿 변환·폰트 다운로드 설정 통합**: `⚙ 설정` 맨 위 **📦 템플릿 변환 · 폰트 다운로드** 카드로 FCP(.moti/.zip)·다빈치(.setting/.drfx)·프리미어(.mogrt)·투명 PNG/JPG 변환과 폰트 추가/눈누 열기를 모으고, **보낼 대상 메뉴(뉴스/예능/둘 다)**와 **[변환해서 해당 메뉴로 바로 이동]** 옵션을 넣었습니다. 제작 탭의 중복 변환 버튼은 정리했습니다.
- **보안**: 로컬 서버가 `Host`/`Origin`(127.0.0.1·localhost:현재 포트) 외 요청을 403으로 거부하고, 실행마다 새로 만드는 `SESSION_TOKEN`을 index.html에 주입해 모든 상태 변경 POST에 `X-LiveCG-Token`을 요구합니다. `/api/save`는 기본 저장 폴더·등록한 내보내기 폴더 밖(임의 경로·`~`·`../`·시스템 폴더) 쓰기를 차단하고, `/api/cg/devices`·`/api/cg/start`는 요청의 임의 ffmpeg 경로를 무시하고 서버가 찾은 바이너리만 씁니다. `/api/ai/test`는 provider/endpoint가 저장 설정과 다르면 저장된 API 키를 절대 보내지 않습니다.
- **안정화**: [전체 비우기]·[화면 비우기] 시 자동 넘김(TAKE)을 즉시 끄고, `Shift+Esc`(브라우저 작업 관리자 충돌) 대신 **Alt+Esc / Ctrl+Shift+X**로 바꿨습니다(UI 표기 일치, Shift+Esc는 구형 별칭). Windows 업데이트 스크립트는 `Get-Process -Name` 대신 **자기 PID + 실행 경로 일치**로만 종료·재실행 확인을 해 Adobe Photoshop을 건드리지 않으며, 릴리즈 asset `digest`(sha256)를 필수 검증합니다. 바로가기 자동 생성은 최초 1회 여부를 `settings.json(shortcut_initialized)`에 기록해 지운 바로가기를 매번 다시 만들지 않고, 설정 탭 **[실행 시 바탕화면 바로가기 자동 유지]** 토글로 다시 켤 수 있습니다. `Content-Length` 파싱 예외/크기 상한, `loadStore` null/손상 방어, `fetch_url` DNS 핀닝 + 리다이렉트 차단, 소스 업데이트 스크립트 `Test-Path` 괄호 수정, Pillow `get_flattened_data()` 호환 폴백을 적용했습니다.

### v1.6.7 — 현장 운영자 6대 개선 + 상단 바로가기·업데이트 버튼 + 새 브랜드 아이콘
- **목록 마우스 드래그 순서 변경**: 방송송출 `페이지 목록`, 뉴스·예능·스크롤 왼쪽 `방송송출 목록`, 로고 탭 `로고·공지 목록`에서 항목을 마우스로 끌어 놓아 순서를 바꿉니다. 드래그 중 위/아래 삽입선(`drag-insert-before`/`drag-insert-after`)을 표시하고, 놓는 즉시 `scenes` 배열을 재정렬해 `localStorage`에 저장하며 장면 `id` 기준으로 PVW·PGM·선택·편집 참조를 안전하게 유지합니다.
- **스크롤 `Space` 2연타 재생 + 큰 재생 버튼**: `Enter`=스탠바이, `Space` 첫 번째=스크롤 대기(`lead`) 상태로 PGM 송출, PGM이 스크롤 `lead`일 때 `Space`를 한 번 더 누르면 바로 스크롤 재생(`playing`)을 시작합니다. PGM 모니터 바로 아래에 큰 **[▶ 스크롤 재생 (Space)]** · **[■ 정지/아웃]** 버튼을 추가하고 대기/재생 상태에 따라 강조·활성화합니다.
- **전체 비우기(`⏹ 전체 비우기`, `Shift+Esc`)**: 기존 `화면 비우기`(자막만)와 별개로 자막 + F7 시계 + F8 날씨 + F9 로고 + 스크롤을 한 번에 모두 끄고 검은(투명) 화면으로 내보냅니다.
- **날씨(F8) 테두리 ON/OFF + 배치 4종**: `전국 현재 날씨 상시 레이어`에 `테두리` 체크박스(`ovWeatherBorder`)와 배치 선택(`ovWeatherLayout` — `2줄 기본`, `한 줄 가로`, `세로 중앙 정렬`, `미니 칩`)을 추가했습니다. `weatherLayoutPlan`·`drawWeatherBox`·`composeBroadcast` 송출 프레임에 동일 반영되고 설정은 자동 저장됩니다.
- **예능 프로그램별 세부 스타일 묶음**: 예능자막 템플릿에서 런닝맨·1박 2일·나 혼자 산다·유 퀴즈·놀면 뭐하니?·전지적 참견 시점·미운 우리 새끼를 선택하면 `메인 말자막`, `좌상단 상황·장소 배지`, `출연자 이름표`, `미션·점수 박스`, `포인트 리액션` 5종 카드가 펼쳐집니다. 카드를 누르면 작업창에 즉시 적용되어 글자·디자인을 고친 뒤 목록에 추가할 수 있고, **[프로그램 세트 전체 목록 추가]**로 5종을 방송송출 목록에 한 번에 넣을 수 있습니다.
- **로고(F9) 빈 페이지 슬롯 + 선택 구간 자동 체인지**: 로고 탭에 **[＋ 빈 페이지]**를 추가해 아무것도 표시하지 않는 공백 슬롯을 만들 수 있고, 15개 이상 슬롯도 번호·스크롤 목록으로 관리합니다. 시작 슬롯을 고르고 **[▶ 선택 구간 실행 (N번 → N+1번 유지)]**를 누르면 N번이 표시 시간만큼 나간 뒤 N+1번으로 자동 전환되어 그대로 유지됩니다(기존 전체 순환 플레이리스트와 함께 사용). 방송송출 `시계·로고` 영역에도 저장된 슬롯·구간을 바로 고르는 빠른 선택기(`▶ 슬롯 전환`, `▶ 구간 실행`, `↻ 전체 순환`)를 넣었습니다.
- **상단 헤더에 바로가기·업데이트 버튼 상시 표시**: 화면 크기에 따라 설정 탭 아래로 가려지던 버튼을 상단 헤더 오른쪽(`제작: Jang Juyoung · v1.6.7`과 `종료` 사이)에 **[🔗 바로가기]** · **[🔄 업데이트]** 컴팩트 버튼으로 항상 표시합니다(설정 탭 기존 버튼과 같은 동작 공유).
- **바탕화면 바로가기 자동 생성**: Windows에서 `.exe`(frozen)로 실행하면 시작 시 백그라운드 스레드가 바탕화면 `LiveCG Studio.lnk`가 없거나 대상 exe 경로가 바뀐 경우 자동으로 `create_desktop_shortcut()`을 호출해 바로가기를 만듭니다(`PHOTOSHOP_NO_AUTO_SHORTCUT=1`로 끌 수 있고 소스 실행에서는 동작하지 않음). `shortcut_icon`은 아이콘 파일 내용이 바뀌면 매번 덮어써 새 아이콘이 바로 적용됩니다.
- **새 LiveCG Studio 아이콘**: `static/icon.ico`(256·128·64·48·32·16 멀티 사이즈)와 `static/icon.png`을 다크 네이비 콘솔 배지 + 빨간 ON AIR 탈리·LIVE + `CG` 심볼 + 청록·파랑 자막 바 디자인으로 새로 제작했습니다(미리보기 `downloads/livecg_icon_preview.png`).

### v1.6.6 — 방송 안정화·버그 일괄 수정 + 뉴스 CG AI 도우미
- **시계(F7) 자동 배치**: 크기 54·60·80·96 × 표시 형식(시:분:초/시:분, 24·12시간) × 요일 표시 × 세 가지 배치(시계 위·날짜 아래, 날짜 위·시계 아래, 한 줄 가로)에서 두 줄 높이를 계산해 글꼴을 자동 축소·배분합니다. 글자가 서로 겹치거나 하단 테두리에 닿지 않습니다.
- **날씨(F8) 오프라인 안전화**: Open-Meteo 실패 시 가짜 겨울 기온을 정상 데이터처럼 덮어쓰지 않습니다. 서버 실패 응답은 `ok:false, fallback:true`, 기온은 `null`이며, 클라이언트는 마지막 정상 캐시(`photoshop-weather-cache`)를 보존합니다. 정상 데이터가 없거나 30분을 넘긴 값은 방송 프레임(PVW·PGM·`composeBroadcast`)에서 기온 대신 `--℃`로 표시하고, 조작 패널에 `오프라인/데이터 오래됨` 상태 칩을 표시합니다. 알 수 없는 날씨 코드(`None`, `-1`)는 `맑음`이 아니라 `알 수 없음`/`--`입니다. 실패 후 45초 재시도 간격을 두고, `_WEATHER_LOCK`은 캐시 읽기/쓰기에만 짧게 잡으며, `zip(WEATHER_CITIES, items)` 길이를 검증합니다.
- **날씨 순환·설정**: 4초 순환이 8초로 건너뛰지 않도록 시간 기반 인덱스(`Math.floor(Date.now()/4000)`)를 씁니다. `⚙ 설정 → 날씨 표시·갱신 주기`에서 갱신 주기(기본 10분)와 표시 도시를 선택·편집합니다.
- **스크롤 시퀀스 통일**: `drawScrollScene`과 `scrollSeqTick`이 실제 라벨 폭·굵기·기울임·자간을 반영한 단일 span 계산을 공유하고, `out`이 되는 순간 한 곳(`scrollSeqAutoOut`)에서 정확히 자동 아웃합니다. 구버전 중복 `drawScrollScene`을 제거했습니다. PVW·PGM 옆에 `스크롤: 대기 / 재생 n/m회차 / 아웃` 상태와 **[■ 정지/즉시 아웃]** 버튼을 추가했습니다.
- **저장·편집 안정성**: `saveStore` 가 `QuotaExceededError` 를 감지해 큰 data URL 정리·서버 백업을 안내하는 토스트를 띄웁니다. 커스텀 프리셋 `[×]`/`[삭제]`·같은 이름 덮어쓰기는 인앱 확인 모달로 물어보고, 이름 변경도 인앱 입력 모달로 바꿔 WebView2 에서 동작합니다. 인라인 편집은 한글 IME 조합 중 저장을 미루고(`compositionstart`/`compositionend`), 이모지 서로게이트 쌍이 split 되지 않게 spans 경계를 보호합니다.
- **단축키 겹침 정리**: 저장된 단축키의 중복을 검사해 자동으로 충돌을 풀고 경고를 남기며, 다른 키를 지정하면 자동으로 자리를 바꿔 알려 줍니다.
- **썸네일 JPG 예상 크기 일치**: 예상 크기와 실제 저장이 같은 깨끗한 캔버스(선택 상자 제외 + 투명 영역 흰색 평탄화)를 사용하고, 디바운스 + 단일 실행 보호로 JPEG 인코딩이 몰리지 않습니다.
- **영상 로고 스트리밍**: `/logos/` 가 `Range`(206 Partial Content)·`Accept-Ranges`·청크 스트리밍·`Cache-Control: immutable` 을 지원하고, 60MB 업로드는 `.part` 파일로 청크 스트리밍 저장합니다.
- **백업 버전·요약**: 목록/프리셋 백업 JSON에 `backupVersion` 을 넣고 불러오기 시 형식을 검증하며 `n개 추가 / m개 덮어씀` 요약 토스트를 표시합니다. 프리셋 백업/불러오기 버튼을 추가했습니다.
- **🤖 뉴스 CG AI 도우미(방송 사전제작용)**: `⚙ 설정 → AI 도우미 연결`에서 제공자(로컬 Ollama · OpenAI 호환 API · Gemini API · 규칙 기반), 엔드포인트, 모델명, API 키를 설정하고 `/api/ai/status`·`/api/ai/test` 로 연결을 확인합니다(키는 화면·응답에 다시 표시하지 않고 메모리/로컬 설정 파일에만 저장하며 소스에 하드코딩하지 않음). `뉴스자막 → 🤖 AI 기사→CG 자동 제작` 은 기사 원고·.txt 파일을 `하단 제목바 + 이름자막 + 핵심 싱크자막(여러 장) + 숫자/일정 정보 박스`로 분배해 미리보기 후 목록에 한 번에 추가하며, `[하단]`·`[싱크]`·`[이름]`·`[속보]`·`[정보]` 태그를 정확히 인식합니다. AI 미연결·실패 시에도 스마트 규칙 파서가 즉시 동작합니다.
- **🔍 AI 송출 전 검수**: 현재 페이지 목록 전체에서 날짜/요일 불일치, 단위 표기 오류, 맞춤법/띄어쓰기 의심, 방송 부적합/금지어, 중복 문장, 개인정보 노출을 항목별로 표시하고 누르면 해당 장면 편집으로 바로 이동합니다. AI 연결 시 AI 검수 결과를 합쳐 보여 주고, 미연결 시에도 기본 규칙 검수는 즉시 동작합니다.
- **⏰ 시계(F7) 날짜·시간 개별 조절**: 기존 배치(시계 위·날짜 아래 / 날짜 위·시계 아래 / 한 줄 가로)는 기본 시작 배치로 유지하고, **시간 크기**(`ovClockSize`)와 `시간 X`·`시간 Y`, **날짜 크기**(`ovClockDateSize` — 0이면 자동 비율), `날짜 X`·`날짜 Y`를 따로 조절합니다(`clockLayoutPlan`·`drawClockBox`·`composeBroadcast` 공통 반영). PVW/PGM에서 시계·날짜 글자를 각각 직접 끌어 이동하고, 글자 위에서 마우스 휠로 그 요소의 크기를 바꾸며, `[위치 초기화]`로 기본 정렬로 되돌립니다. 모든 값은 입력 즉시 `localStorage`에 자동 저장되고, 기본값(dx=0, dy=0)에서는 기존 A1 겹침 방지 픽셀 검사를 그대로 통과합니다.
- **🧑‍💼 싱크자막 이름·직함 표시·개별 이동**: `뉴스자막 → 싱크자막`에 이름·직함을 입력하면 발언 바 위 흰색 이름 상자(왼쪽 강조 띠 포함)로 깔끔하게 그려지며 캔버스·PVW·PGM·`composeBroadcast`에 동일하게 나옵니다. `이름 X`·`이름 Y`로 이름 상자만 따로 옮기거나 뉴스 작업창·PVW/PGM에서 직접 끌어 이동하고, 내 모양 프리셋·내 템플릿·목록 저장에 함께 보존됩니다. AI 기사→CG(`🤖 AI 기사→CG`)와 규칙 파서는 기사에 발언자가 있으면 `[이름]`/`[싱크]` 태그(`이름 직함 | 발언`, `이름/직함: 발언`, `이름 직함` 줄)에서 이름·직함을 찾아 싱크 장면에 채우고, AI 응답에도 발언자 `name`·`role`을 요청합니다.
- **🏷 로고 탭 (다중 로고·공지 배너 플레이리스트)**: 새 `🏷 로고` 탭에서 PNG/GIF/영상 로고와 공지 배너를 여러 개 올려 1920×1080 작업창에서 각각 체크박스 ON/OFF·드래그 이동·모서리 비율 유지 크기·휠 투명도 조절(자동 저장)하고, `LIVE 배지`·`화면해설방송 공지` 빠른 추가 버튼을 제공합니다. 항목별 표시 시간(0=계속)과 `반복`으로 `▶ 시작`하면 켜진 항목만 순서대로 자동 체인지(`■ 정지`·`⏭ 다음`)되고, 프로그램별 **로고 세트 프리셋**을 저장·적용합니다. F9(`ovLogoOn`)를 켜면 PVW·PGM·`composeBroadcast`·DeckLink 송출에 현재 로고 목록이 합성되며, 기존 단일 로고(`logoSrc`)는 목록이 비었을 때 폴백으로 유지합니다.
- **🎨 파이널컷 Lower Third 기본 내장 프리셋 3종**: 구글 드라이브 `파이널컷템플릿`의 Mixkit Lower Third(`.moti` + `Media`) 3종 — 브러시 스타일(671)·그래피티 스텐실(673)·모던 플래시(675) — 을 분석·변환해 `FCP · 브러시 로우어서드`, `FCP · 그래피티 스텐실`, `FCP · 모던 플래시 로우어서드`로 기본 내장했습니다. 텍스트·배경 바·테두리·이미지 요소 모두 작업창에서 바로 편집 가능하고, 커스텀 프리셋과 똑같이 적용·덮어쓰기·이름 변경·삭제(삭제·수정 상태는 `photoshop-builtin-shapes-overrides`에 저장)할 수 있습니다. 브러시 스트로크·스프레이 이미지는 경량 PNG(`static/tpl/`, 각 30~46KB)로 넣었고, 이미지가 늦게 로드돼도 화면을 자동으로 다시 그립니다.
- **📷 스크린샷 → 자막 스타일 자동 복제**: `뉴스자막`·`예능자막` 탭의 `[📷 스크린샷 복제]` 버튼으로 방송 화면 캡처를 올리거나 작업창에서 이미지를 붙여넣기(Ctrl+V)하면 `POST /api/ai/vision-template` 이 자막 박스·텍스트 요소(위치·크기·배경색·글자색·굵기·테두리·그림자·둥글기)와 42종 내장 한글 폰트 중 어울리는 폰트를 추천해 현재 작업창에 디자인 요소로 바로 적용합니다. AI(Gemini·OpenAI 호환·로컬 Ollama 비전 모델)가 연결돼 있으면 이미지를 멀티모달로 보내 JSON 요소를 받고, 미연결이거나 비전 미지원·실패 시에는 서버 Pillow 이미지 분석으로 지배 색·강조색·하단 자막 바 영역을 찾아 편집 가능한 기본 프리셋으로 안전하게 폴백합니다. 적용 직후 글자·위치·폰트를 다듬고 `[저장]`으로 내 모양 프리셋에 남길 수 있습니다.

### v1.6.5 — 방송 7대 기능 확장 + 썸네일 스튜디오 + 인라인 자막 입력
- **스크롤 송출 시퀀스**: 스크롤 장면을 TAKE하면 스크롤 문구가 바로 흐르지 않고 앞 라벨/배경 바만 나온 대기 상태로 시작합니다. 툴바·스크롤 탭의 **[▶ 스크롤 재생]**을 누르면 설정한 횟수(기본 2회, 1~5회)만큼 반복 재생한 뒤 **자동 아웃(화면 비우기)**됩니다. PVW·PGM·`composeBroadcast` 송출 프레임이 같은 상태 머신을 씁니다.
- **작업창 인라인 자막 입력**: 뉴스자막·예능자막·썸네일 작업창과 방송송출 PVW에서 자막 글자(템플릿 제목·라벨·부제·배지, 디자인 텍스트 요소)를 **더블클릭**하면 캔버스 위 해당 위치에 반투명 입력창이 겹쳐 열립니다. 그 자리에서 바로 타이핑·줄바꿈·드래그 선택 후 색·굵게(B)·기울임(I)·크기 부분 서식을 적용합니다.
- **시계(F7) 배치 옵션**: 시계 위/날짜 아래, 날짜 위/시계 아래, 한 줄 가로 배치를 고르고 요일 표시(예: `12월 20일 (일)`)를 켜고 끌 수 있습니다. 캔버스·송출 프레임에 동일하게 반영됩니다.
- **F8 전국 현재 날씨 상시 레이어**: Open-Meteo(무료, API 키 불필요)에서 울산·부산·서울·인천·대전·대구·광주·제주 등 주요 도시 현재 기온·날씨를 10분마다(수동 새로고침 포함) 갱신해 캐시합니다. 고정 도시 또는 4초 자동 순환 모드, 글꼴·크기·색·배경·모서리 설정, PVW/PGM 드래그·크기 조절을 지원하며 오프라인에서는 마지막 값/안전 폴백으로 동작합니다.
- **F9 로고 + 영상 무한 루프**: 상시 기능키를 `F7 시계 · F8 날씨 · F9 로고`로 정리했습니다(기존 저장 단축키 자동 마이그레이션). 로고에 `.webm`·`.mp4`·`.mov` 영상을 올리면 `muted loop autoplay`로 첫 프레임부터 무한 루프 재생되며(투명 알파 WebM/MOV 포함) 캔버스·송출 프레임에 매 프레임 합성됩니다.
- **부분 서식(Rich Text / spans)**: 뉴스·예능·썸네일·디자인 텍스트에서 글자 일부를 드래그 선택한 뒤 글자색·B·I·글자 크기를 바꾸면 선택 구간에만 `spans`가 적용되어 캔버스와 송출 프레임에 그대로 렌더링됩니다. 선택 없이 바꾸면 기존처럼 전체 스타일에 적용되고 부분 서식 초기화 버튼을 제공합니다.
- **커스텀 모양 프리셋**: [현재 디자인을 프리셋으로 저장] · [기본 복사] · [이름 변경] · [프리셋 덮어쓰기] · [삭제]로 내 모양 프리셋을 직접 제작·관리합니다. `localStorage`에 저장되고 목록 JSON 백업/불러오기에도 `customShapes`로 포함됩니다.
- **썸네일 스튜디오 대개편**: 비율·해상도 프리셋(16:9 1280×720/1920×1080, 쇼츠·릴스 9:16 1080×1920, 정방형 1:1), 실전 템플릿 6종(뉴스 속보·단독형, VS 반반 대조형, 예능 임팩트형, 인물 인터뷰형, 라디오·감성형, 빈 썸네일), 배경 단색/2색 그라데이션/이미지 + 블러·딤(비네트)·집중선, 누끼 스티커(흰색/노란색 외곽선·드롭 섀도우·드래그/모서리 크기), 원클릭 강조 배지·스티커(속보·단독·LIVE·충격·NEW·화살표·동그라미·네모), 여러 텍스트 박스·형광펜 바, 약 320px 유튜브 피드 미리보기, PNG 및 **유튜브 2MB 이내 자동 압축 JPG 저장**(예상 파일 크기 표시), 누끼 탭 [썸네일로 보내기] 추가.
- 테스트: 기존 101건 + v1.6.5 신규(스크롤 2회 자동 아웃·인라인 편집·시계 배치·F8 날씨·F9 영상 로고·부분 서식 spans·커스텀 프리셋·썸네일 스튜디오·레이아웃) 전부 통과.

### v1.6.4 — LiveCG Studio
- **앱 이름 `LiveCG Studio`**: 상단 로고·HTML 제목·창 제목·바탕화면 바로가기(`LiveCG Studio.lnk`)를 바꿨습니다. GitHub 저장소·`PhotoShop.exe` 실행 파일명·자동 업데이트 자산 경로는 이전 버전과 호환되게 그대로 둡니다.
- **자동 업데이트 수정**: 다운로드 이후 단계별 로그를 UI(`#updateLog`)에 표시하고, 다운로드가 끝나면 자동으로 분리된 교체 스크립트(PowerShell, `CREATE_NO_WINDOW`/`DETACHED_PROCESS`)를 띄워 exe를 교체·재실행합니다. 포터블 ZIP과 단일 `PhotoShop.exe` 자산을 모두 지원하며, 서버 종료 뒤 프로세스를 확실히 정리합니다.
- **모든 작업창 검정 배경**: PVW/PGM·뉴스·예능·스크롤·누끼 등 작업 캔버스를 송출화면처럼 `#000` 검정으로 통일했습니다(내보내기·송출 알파는 유지).
- **방송 세이프가드**: Action Safe 90% · Title Safe 80% · 중앙 십자선 · 코너 마크를 표시하며 툴바와 설정에서 켜고 끌 수 있습니다(기본 켜짐 · 송출/PNG/TGA에는 찍히지 않음).
- **PGM/PVW 잔상·중복 표시 완전 수정**: PGM 캔버스도 매 프레임 `clearRect` 후 검정 배경으로 새로 그려 시계·로고 드래그 잔상과 `PGM 없음` 문구 겹침을 없앴습니다.
- **모든 목록창 우클릭 메뉴**: 방송송출·뉴스·예능·스크롤 목록에서 오른쪽 버튼으로 빈 페이지 추가 · 스탠바이 · 즉시 TAKE · 편집 · 복제 · 삭제를 실행합니다(화면 밖으로 잘리지 않게 보정).
- **자막 디자인 도구**: 텍스트·사각형/바·PNG/GIF 이미지 요소를 추가하고 글꼴·크기·굵게/기울임·색·배경색/투명도·모서리·테두리·그림자·정렬·투명도·레이어 순서·복제·삭제·X/Y/크기를 하단 세부 설정에서 편집합니다. `토네이도` 브랜딩 문구는 삭제했습니다.
- **시계(F7) 디자인 + 드래그**: 시계 글꼴·크기·글자색·배경색/투명도/모서리·표시 형식(시:분:초/시:분, 24/12시간)·날짜·테두리를 설정하고, 시계·로고를 PVW·PGM 화면에서 끌어 위치를 옮깁니다(좌표 저장, 송출 반영).
- **모든 작업창 드래그·크기 조절**: PVW·PGM·뉴스·예능 작업창에서 자막 요소를 클릭해 선택 → 끌어서 이동 → 모서리 핸들로 크기 조절까지 바로 반영합니다.
- **누끼 이미지 전달·클립보드**: 누끼를 딴 이미지를 [뉴스자막으로 보내기]/[예능자막으로 보내기]로 이미지 레이어에 바로 추가하고, `Ctrl+C` → 뉴스·예능 작업창에서 `Ctrl+V`로 붙여 넣습니다.
- **레이아웃 정리**: 방송송출은 좌 페이지 목록 + 우 상단 PVW/PGM + 우 하단 설정(급한 수정·Attributes·시계/로고), 뉴스·예능·스크롤은 상단 3단(목록 · 16:9 작업창 · 템플릿/디자인 요소 추가) + 하단 넓은 세부 설정으로 통일했습니다. 4K(150~200% 배율)·FHD·HD에서 겹침 0을 확인했습니다.

### v1.6.3
- **방송송출 TAKE 안정화**: `cgTake()`에 단일 전환 잠금(transition lock)을 적용해 진행 중 중복 TAKE를 차단하고 `try/finally`로 예외가 나도 잠금을 반드시 해제합니다. 자동 TAKE(`autoTakeTick`)도 같은 잠금 경로를 탑니다.
- **장면 고유 id 기반 PVW/PGM 추적**: 배열 인덱스 대신 장면 `id`로 실제 송출 중인 PGM과 스탠바이 PVW·선택을 관리합니다. 순서 변경(`↑`/`↓`)·복제·삭제·목록 불러오기 뒤에도 id 기준으로 다시 계산하며, 송출 중이던 PGM 장면을 목록에서 지우면 화면이 갑자기 비지 않도록 그 장면을 송출 유지(held)로 붙잡습니다. 합성 중 예외가 나도 PGM은 마지막 정상 화면을 유지합니다.
- **DeckLink / FFmpeg 송출 안정화**: `CgOutput`이 ffmpeg 프로세스 종료(`poll`)·stderr 오류·`stdin.write` 실패를 감지해 `status()`의 `alive`, `last_error`, `exit_code`에 기록하고 UI에도 표시합니다. `stop()`은 stdin 닫기 → `terminate()` → `wait()` → `kill()` → 스레드 join 후 프레임 버퍼를 초기화하며, `start/stop/set_frame/clear/status`를 Lock으로 보호합니다. 페이드 도중 새 프레임이 들어오면 지금 보이는 중간 프레임에서 이어 최신 목표로 매끄럽게 전환합니다. Fill/Key 출력 명령·프레임 파이프 동기화를 점검했습니다(실제 DeckLink 하드웨어 출력은 하드웨어가 있는 환경에서 추가 확인 필요).
- **GIF 애니메이션·메모리 관리**: GIF 캐시 개수(8개)·메모리(48MB) 상한과 LRU 방출, `ImageBitmap.close()`로 비트맵 명시 해제, 프레임 수(240)·파일 크기(20MB) 제한, 손상/대용량 GIF의 `try/catch` + 안내 토스트 폴백, 미리보기·송출 동일 프레임 시각(`performance.now()`), 보이지 않는 탭·화면의 GIF 루프 렌더링 최소화.
- **목록 저장/불러오기 검증**: JSON 스키마·필수 필드 검증, 잘못된 장면은 건너뛰고 개수 안내, 누락 필드는 안전 기본값으로 보완, 이전 버전(v1.6.2 이하, `id` 없는 목록·배열 형식) 호환. 기존 목록이 있으면 **이어 붙이기 / 덮어쓰기 / 취소**를 고르는 확인창을 띄웁니다(취소·Esc는 아무것도 바꾸지 않음). 100건 이상 대량 목록도 한 번에 불러오고, 송출 중이면 PGM/PVW 상태를 보존합니다.
- **단축키 입력 간섭 제거**: `<input>`·`<textarea>`·`<select>`·`contentEditable`에 포커스가 있으면 Enter·Space·Esc 같은 일반 키 단축키를 가로채지 않습니다. `F7`·`F8` 펑션키 전역 토글만 입력 중에도 동작합니다.
- **4K/QHD/FHD + Windows DPI 배율 대응**: 창 크기를 줄이면 목록 폭·아래 패널 높이를 자동으로 제한해 가운데 PVW/PGM 잘림이 0이 되고, 캔버스를 16:9로 영역에 맞춥니다. 스플리터로 조절한 배치를 저장했더라도 작은 창에서는 패널 최소 크기를 지킵니다. 낮은 창(HD 125~200% 축소 등)에서는 머리글·툴바·아래 3칸을 압축합니다.

### v1.6.2
- **4K(3840×2160)·QHD(2560×1440) 방송송출 레이아웃 붕괴 수정**: 예전 QHD 전용 그리드 규칙(`.layout.broadcast`)이 토네이도 레이아웃의 3행 그리드를 덮어쓰던 충돌을 고쳐, 4K·QHD·FHD 모두에서 툴바–목록/PVW·PGM–아래 3칸이 위에서 아래까지 빈틈없이 차고 잘림이 없습니다(`grid-template-areas:"toolbar toolbar" "left center" "left bottom"` — 왼쪽 페이지 목록이 전체 높이를 차지).
- **모니터 프리셋에 `4K UHD 3840×2160` 추가**: 자동 맞춤이 창 폭 3200px 이상을 4K로 인식하고, `body[data-monitor="uhd"]` 전용 글자 크기·툴바·목록·아래 3칸 변수(`--playlistw`, `--bcast-bottomh`, `--tbarh` 등)로 4K에서도 글씨가 작아 보이지 않게 키웠습니다. QHD도 한 단계 키움.
- **1920×1080 로고 `P` 잘림 · 하단 잘림 수정**: 헤더·여백·높이를 정리해 모든 해상도에서 좌우·상하 스크롤·잘림 0(로고 `PhotoShop` 전체 표시, 아래 3칸이 화면 안에 들어옴).
- **뉴스자막 템플릿을 방송사별 → 자막 ‘형태’ 6종 1열로**: `하단 제목바` · `싱크자막`(왼쪽 블록 + `이름 | 직함` + 2줄 발언 바) · `속보 바` · `이름자막` · `정보 박스` · `토네이도 기본형`. 글자 로고(뱃지)는 없앴고 **로고 이미지(PNG/GIF) 업로드**(왼쪽 블록 표시, GIF 계속 재생)로 바꿨습니다.
- **글자 스타일 속성 강화**: 굵게(단일 굵기 웹폰트도 눈에 띄게) · 기울임 · 테두리 색/굵기 · 그림자 · 자간(-4~20) · 정렬(좌/중/우) · 글꼴 · 크기 · 색 · X/Y · 크기% · 초기화. 색 적용 대상(글자색/테두리색/배경·강조색) + 14색 팔레트 + 직접 색 고르기. 뉴스·예능·스크롤·썸네일 제작 탭에도 같은 스타일 도구(B·I·그림자 등)를 넣었습니다.
- **GIF 로고가 실제로 움직임**: `ImageDecoder`로 프레임을 모두 디코딩해 뉴스 미리보기·PVW·PGM·DeckLink 송출·[F8] 로고 오버레이에서 계속 재생합니다(재생 안 되면 숨은 `<img>` 폴백).
- **`↔ 스크롤` 탭 분리**: 스크롤 띠자막을 별도 제작 탭(목록·편집·실제 흐르는 미리보기·속도/방향/글자 크기/색/스타일)으로 독립.
- **⚙ 설정 탭 신설**: 모니터 해상도 프리셋, DeckLink 송출 설정, **단축키 설정**(기본 F7 시계 · F8 로고 · Enter 스탠바이 · Space TAKE · Esc 화면 비우기, 버튼을 누른 뒤 원하는 키로 변경·기본값 복원, 툴바/목록 배지 자동 갱신), 폰트 관리, 저장 경로·바로가기·업데이트·GPU 상태, 장면 내보내기·목록 파일.
- **목록 저장/불러오기 · 전체 PNG 한꺼번에(ZIP)**: 방송송출과 뉴스·예능·스크롤 제작 탭 왼쪽 목록에 `💾 목록 저장` · `📂 목록 불러오기`(이어 붙이기/덮어쓰기) · `🖼 전체 PNG`를 추가. 방송송출 목록 각 줄에 `스탠바이` · `▶ TAKE` · `✎` 버튼과 툴바 `스탠바이` 버튼 추가.
- **미리보기 작업창 조작**: 뉴스·예능·스크롤·썸네일 미리보기를 끌면 위치 이동(모서리를 끌면 크기), 클릭하면 바로 글자 입력칸으로 포커스. PVW도 끌기·클릭(급한 수정으로 이동) 동작.
- **레이아웃 스플리터 강화**: 왼쪽 목록 ↔ 가운데, 모니터 ↔ 아래 영역 경계를 끌어 폭·높이 조절(두 번 누르면 기본값), 목록 헤더 `◀ 좁게` · `넓게 ▶` 버튼.
- **바로가기 만들기 수정**: Windows 실제 바탕화면 경로(레지스트리·OneDrive·한글 `바탕 화면`)를 정확히 찾고, PowerShell `-EncodedCommand`(UTF-16LE)로 한글 경로·설명이 깨지지 않는 `.lnk`를 만들며 아이콘(`PhotoShop.ico`)을 지정합니다.

### v1.6.1
- **송출·제작 분리**: `📡 방송송출` 탭에서 오른쪽 **Templates** 사이드바를 없애 순수 송출 화면만 남기고(왼쪽 페이지 목록 + 가운데 PVW/PGM + 아래 급한 수정·Attributes·시계·로고/DeckLink/내보내기), 템플릿(뉴스 12·예능 12·스크롤 2)·모양 프리셋·컬러 팔레트·내 템플릿(변환 포함)·`+ 템플릿 변환 추가`는 `📰 뉴스자막`·`🎉 예능자막` 제작 탭으로 옮겼습니다.
- **PVW/PGM 모니터 확대 · 여백 축소**: Templates 패널이 빠진 가로 공간을 PVW 스탠바이 / PGM 송출 모니터가 채워 1920×1080에서 **751×422**, 1440×900에서 **531×298** 로 커졌습니다(이전 594×334 / 392×221). 아래 3칸(급한 수정 · Attributes · 시계·로고/DeckLink/내보내기)은 글자를 키우고 불필요한 내부 여백을 줄였으며 두 해상도 모두 문서 스크롤 0입니다.
- **제작 탭 왼쪽 방송송출 목록**: `뉴스자막`·`예능자막` 탭 왼쪽에 현재 방송송출 페이지 목록이 생겼습니다. 목록을 누르면 해당 자막(뉴스/스크롤/예능/변환 템플릿)이 제작 편집기로 불러와지고, 고친 뒤 **[↻ 목록 항목 수정 저장]** 또는 **[새 페이지로 목록 추가]**로 송출 목록에 반영합니다. 흐름: 템플릿 고르기 → 편집 → 목록 추가 → 방송송출에서 TAKE.
- **뉴스자막 탭 스크롤 띠자막 편집**: `📰 뉴스자막` ↔ `↔ 스크롤 띠자막` 전환에서 `하단 스크롤`·`속보 스크롤` 템플릿을 고르고 라벨·문구를 입력하면 실제 송출처럼 흐르는 미리보기로 확인한 뒤 바로 **[새 페이지로 목록 추가]**로 넘깁니다. 속도·방향·글자 크기·라벨 색·배경바·글자색은 아래 기본 설정에서 바꿉니다.
- **송출 중 글자 수정 유지**: 방송송출 화면의 `급한 수정`(라벨·제목·부제·이름·직함 / 예능 자막 / 스크롤 문구)과 `Attributes · 속성`(글꼴·글자 크기·색·테두리·위치·스크롤 속성)은 그대로 남아 송출 중에도 즉시 수정됩니다.

### v1.6.0
- **📡 방송송출 탭을 송출 중심 토네이도(Tornado 3D) CG 4분할 UI로 개편** (기본 진입 화면, `#1e232a`~`#2a3038` 다크 테마, 한 화면 스크롤 없음)
  - 상단 툴바: **`[F7] 시계` · `[F8] 로고` 상시 레이어 ON/OFF** (켜면 빨간 ON-AIR 불빛, 페이지가 바뀌어도 유지 · 입력칸에 포커스가 있어도 F7/F8 동작), TAKE / 다음 TAKE / 화면 비우기 / 자동 TAKE / 송출 켜기·중지 / DeckLink 상태 표시
  - 왼쪽: 페이지 목록 **20~30줄 얇은 목록 ↔ 썸네일 보기 전환**, ↑↓ 선택 · Enter 스탠바이(PVW) · Space TAKE(PGM)
  - 가운데: **PVW 스탠바이 / PGM 송출 모니터 나란히** (Play-Recoder 방식) — PVW를 끌면 자막·시계·로고 위치, 모서리를 끌면 크기 조절(실시간 반영)
  - 오른쪽: **Templates(뉴스 12 · 스크롤 2 · 예능 12 · 내 템플릿) + 모양 프리셋 + 컬러 팔레트** — 클릭 한 번으로 새 페이지 추가/스타일 적용
  - 아래쪽: **급한 수정**(제목·부제·이름·직함·스크롤 문구) + **Attributes**(글꼴·글자 크기·색·테두리·X/Y/크기% 위치 미세조정, 스크롤 속도·방향·배경바·글자색, 시계·로고 위치/크기, 초기화) + 설정 탭(시계·로고 / DeckLink / 내보내기). 입력 즉시 PVW, 송출 중이면 PGM에도 반영
- **스크롤(띠자막) 템플릿**: `하단 스크롤` · `속보 스크롤` — 오른쪽 Templates·템플릿으로 페이지 추가 메뉴에서 클릭 한 번으로 만들고, 송출하면 실제로 흐르며 문구·속도·방향·배경바·글자색·크기를 속성창에서 바로 고칩니다 (상시 F9 레이어 대신 페이지로 제작)
- **기본 한국어 폰트 42종 내장** (OFL 등 무료 라이선스, woff2 서브셋 약 12MB): Pretendard·Noto Sans/Serif KR·Nanum Gothic/Myeongjo/Pen/Brush/Gothic Coding·Nanum Square Neo·IBM Plex Sans KR·SUIT·Spoqa Han Sans Neo·LINE Seed KR·MaruBuri·Gowun Dodum/Batang·Hahmlet·Black Han Sans·Jua·Do Hyeon·Bagel Fat One·Gasoek One·Orbit·Gugi·Stylish·Dokdo·Single Day·Moirai One·Black And White Picture·Grandiflora One·Song Myung·Diphylleia·Sunflower·Cute Font·Poor Story·Yeon Sung·Gaegu·Dongle·Hi Melody·Gamja Flower·East Sea Dokdo·Kirang Haerang — 글꼴 드롭다운에서 **카테고리별(고딕/명조/제목/손글씨) + 폰트 모양 미리보기**로 고릅니다
- **[+ 폰트 추가 / 눈누 열기]**: 눈누(noonnu.cc) 등에서 받은 `.ttf .otf .woff2 .woff`를 앱 안에서 바로 추가 → 로컬 PhotoShop 데이터 `fonts/` 폴더에 저장되고 '내가 추가한 폰트' 그룹에 즉시 나타납니다
- **[+ 템플릿 변환 추가]**: 파이널컷 `.moti`/`.zip`(Media 이미지 포함), 다빈치 `.setting`/`.drfx`, 프리미어 `.mogrt`(정의 JSON·썸네일, `.aegraphic` 디자인 자체는 재현 불가 안내), 투명 PNG/JPG 자막틀 이미지를 내 템플릿으로 변환 → 오른쪽 Templates '내 템플릿'에서 바로 페이지 추가
- **제작 → 송출 흐름 연결**: 누끼·변환 탭에서 **[🎉 예능자막으로 보내기] / [📰 뉴스자막으로 보내기]** 원클릭 전달, 뉴스/예능 탭의 **[방송송출 목록에 추가]** 로 계속 다음 자막을 만들어 넘기면 탭 이동 없이 목록에 차곡차곡 쌓여 방송송출에서 바로 TAKE
- **GPU 자동 가속**: 서버 ONNX Runtime 프로바이더를 GPU 우선(CUDA→DirectML→CoreML→CPU 폴백) 자동 감지(`/api/ai/status`·`/api/health`, 누끼 탭 상태 표시), 앱 창(`--app=`)에 GPU 가속 플래그, ffmpeg `-hwaccel auto` 자동 적용
- **전용 아이콘**: CG 모니터 모양 `static/icon.png` + 멀티 사이즈 `static/icon.ico` (16~256px), HTML 파비콘 연결, [바로가기 만들기]에 .ico 아이콘 지정. Windows 빌드용 `--icon static/icon.ico`는 `.github/workflows/build-windows.yml` 참고

### v1.5.0
- 자막송출 목록을 얇은 줄로 바꿔 **한 번에 20~30줄** 표시 (플레이리스트 왼쪽 전체 높이, 줄 높이는 화면에 맞춰 자동 조절)
- **급한 수정 칸**을 방송송출 화면에 추가: 선택 장면의 제목·부제·이름·직함(예능/썸네일 글자)을 바로 고치면 입력 즉시 PVW/PGM 반영, 송출 중이면 PGM도 다시 나감
- 키 조작: **↑↓ 선택 · 엔터 = 스탠바이만 · 스페이스바 = TAKE 송출** (수정 칸에서 엔터 후 스페이스바로 바로 TAKE 가능)
- **템플릿으로 페이지 추가**: 방송송출 화면에서 뉴스/예능/내 템플릿을 불러와 새 페이지를 만들고 바로 글자 수정, 송출 중 **자동 TAKE**(3·5·10초)로 페이지가 바뀌며 송출
- **자막 불러오기**: 파이널컷 프로·프리미어 자막(SRT·VTT·FCPXML·프리미어 XML)을 페이지 목록으로 가져오기 (시간 표시 포함)

### v1.4.0
- 장면 목록을 Play-Recoder처럼 **썸네일 플레이리스트**로: 번호·썸네일·제목·종류, PVW 스탠바이/PGM 송출 중 표시, 장면마다 [▶ 송출]
- 오른쪽에 **PVW / PGM 모니터** 나란히, TAKE하면 다음 장면 자동 스탠바이
- 장면 개수 표기에서 최대 장수 표시 제거
- 좌측 플레이리스트 · 우측 작업창(PVW/PGM) · 아래 3단 기본 설정 배치, 경계를 끌어서 폭·높이 간격 조절 (두 번 누르면 기본값, 조절값 저장)

### v1.3.0
- 모든 창 작업창·메뉴 스크롤 없게 한 화면 맞춤, 모니터 설정 1920×1080/QHD, 기본 설정(색상·글자 크기·폰트)은 아래쪽 메뉴로
- 영역을 마우스로 긁어 그 부분만 남기기/지우기 누끼
- 여권사진은 상단 탭에서 빼고 누끼·변환 안에서 들어가게
- 장면·방송송출 통합: 목록 좌측, 장면 편집, GIF 로고, 네이버 시계 연동 방송사 시계, 하단 스크롤 흘리기
- 저장 목록 PNG/TGA 선택 내보내기
- [바로가기 만들기] 버튼으로 바탕화면 바로가기 생성
- 저장 경로를 화면 위에 표시하고 그 폴더에 바로 저장 (전체 경로 안내)

### v1.2.0
- **업데이트 확인 버튼** + 자동 업데이트 (새 버전 안내 → 받아서 재시작 때 교체)
- 새 exe 실행 시 옛 버전이 살아 있으면 종료시키고 넘겨받음 (옛 화면이 뜨던 문제 수정)
- 브라우저 탭이 아닌 주소창 없는 **앱 창**으로 열림
- [종료] 버튼으로 프로그램까지 완전히 종료

### v1.1.0
- AI 자동 누끼(BiRefNet lite): 웹페이지 주소·캡처 붙여넣기·여러 파일 → 자동 누끼 → 하나하나 저장
- 저작권 없는 기본 폰트 6종 내장 (SIL OFL)
- 방송사별 뉴스 템플릿 12종(UBC 상단 로고 기본)·예능 프로그램별 템플릿 12종, 수정해서 내 템플릿으로 저장
- 장면 순서 편집·자동 저장·ZIP 한꺼번에 내보내기
- 방송송출 모드: 덱링크 Fill/Key 분리 출력 문자발생기 (PVW/TAKE/PGM, 1080i59.94)

### v1.0.1
- 창 하나만 사용: exe를 또 눌러도 주인 창이 살아 있으면 새 탭을 열지 않고, 새 창은 오버레이로 막히며 [이 창에서 사용하기]로 넘겨받기 가능

### v1.0.0
- 누끼(배경 클릭 제거)·PNG/TGA/JPG/WEBP 변환·일괄 변환
- 여권사진 35×45mm + 인화용 8장 배열
- 뉴스자막 6종(UBC 방송자막 포함), 예능자막 6종, 썸네일 1280×720
- 투명 배경 PNG/TGA 저장 (방송 CG용)
