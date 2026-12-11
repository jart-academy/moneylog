@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo  우리집 머니로그 - 알림 서버 올리기
echo  =================================
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo  Node.js 가 설치되어 있지 않아요. 열리는 페이지에서 LTS 버전을 설치한 뒤 이 파일을 다시 실행해 주세요.
  start https://nodejs.org/ko
  pause
  exit /b 1
)
echo  [1/2] 구글 로그인 - 브라우저가 열리면 Firebase 를 만든 구글 계정으로 로그인해 주세요.
call npx -y firebase-tools@latest login
echo.
echo  [2/2] 알림 서버 준비 중 - 필요한 부품 설치 (1~2분)
call npm install --prefix functions --no-audit --no-fund
if errorlevel 1 (echo  부품 설치에 실패했어요. 이 창의 내용을 사진으로 찍어 보내 주세요. & pause & exit /b 1)
echo.
echo  알림 서버 올리는 중 - 처음엔 3~5분 걸릴 수 있어요.
call npx -y firebase-tools@latest deploy --only functions --project moneylog-c7a87 --force
echo.
if errorlevel 1 (echo  실패했어요. 이 창의 내용을 사진으로 찍어 보내 주세요.) else (echo  완료! 이제 이 창을 닫아도 돼요.)
pause
