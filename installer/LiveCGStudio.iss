; LiveCG Studio — Windows 설치형 (Inno Setup 6)
;
;   iscc installer\LiveCGStudio.iss
;   iscc /DMyAppVersion=1.6.20 installer\LiveCGStudio.iss
;
; 사전 준비: PyInstaller onedir 결과 dist\LiveCGStudio\ (최상위 LiveCGStudio.exe + _internal\)
;   python -m PyInstaller --onedir --clean --noconfirm --name LiveCGStudio ^
;       --icon "static\icon.ico" --add-data "static;static" server.py
;
; 사용자 데이터 보존:
;   - 서버 쪽 사용자 데이터(settings.json · ai_config.json · fonts\ · templates\ · logos\)는
;     설치 폴더({app})가 아니라 %APPDATA%\PhotoShop 에 저장되므로 업데이트·삭제 때 건드리지 않는다.
;   - 화면 목록·로고 세트(localStorage)는 http://127.0.0.1:8795 출처에 남아, 포트가 같으므로 그대로 보존된다.

#ifndef MyAppVersion
  #define MyAppVersion "1.6.20"
#endif

#define MyAppName "LiveCG Studio"
#define MyAppExeName "LiveCGStudio.exe"
#define MyAppPublisher "Jang Juyoung"
#define MyAppURL "https://github.com/ju78young/PhotoShop"
#define InstalledMarker ".installed-by-setup"

[Setup]
AppId={{C3F6A2D1-9B4E-4E7A-8D5C-2F1A6B9C0D3E}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}/releases
AppUpdatesURL={#MyAppURL}/releases
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
; 기본은 모든 사용자(Program Files). 관리자가 아니어도 '내 계정만' 설치를 고를 수 있다.
PrivilegesRequired=admin
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64
ArchitecturesInstallIn64BitMode=x64
OutputDir=..\dist
OutputBaseFilename=LiveCGStudio-Setup-v{#MyAppVersion}
SetupIconFile=..\static\icon.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName} {#MyAppVersion}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
; 실행 중인 설치형 앱은 설치 관리자가 닫고 교체한다(설치 뒤 자동 재실행은 하지 않음).
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "korean"; MessagesFile: "compiler:Languages\Korean.isl"

[Tasks]
; 바탕화면 바로가기는 선택 사항. 최초 설치 때만 기본 체크되고, 사용자가 해제하면 업그레이드 때도 유지된다.
Name: "desktopicon"; Description: "바탕화면에 LiveCG Studio 바로가기 만들기"; GroupDescription: "추가 작업:"; Flags: checkedonce

[Files]
; onedir 결과 전체 — 최상위 LiveCGStudio.exe + _internal\ (static · fonts · tpl · Python 런타임)
Source: "..\dist\LiveCGStudio\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
; 설치형 표식: 앱이 바탕화면 바로가기를 자동으로 다시 만들지 않게 한다(설치 작업 desktopicon 선택 존중).
Source: "installed.marker"; DestDir: "{app}"; DestName: "{#InstalledMarker}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\{#MyAppExeName}"; Comment: "LiveCG Studio — 방송용 자막·로고 송출"
Name: "{group}\{#MyAppName} 제거"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\{#MyAppExeName}"; Comment: "LiveCG Studio — 방송용 자막·로고 송출"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "지금 LiveCG Studio 실행"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; 프로그램 파일은 Inno가 자동으로 지운다. 아래는 앱이 [바로가기] 버튼으로 exe 옆에 만드는 아이콘과 빈 폴더만 정리.
; %APPDATA%\PhotoShop (설정 · AI 키 · 폰트 · 템플릿 · 로고)은 사용자 데이터이므로 지우지 않는다.
Type: files; Name: "{app}\LiveCGStudio.ico"
Type: files; Name: "{app}\PhotoShop.ico"
Type: dirifempty; Name: "{app}"
