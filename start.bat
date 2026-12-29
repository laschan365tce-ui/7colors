@echo off
chcp 65001 >nul
setlocal

cd /d "%~dp0"

where npm >nul 2>nul
if errorlevel 1 (
  echo [エラー] npm が見つかりません。Node.js をインストールしてから再実行してください。
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo [エラー] 依存パッケージがありません。最初に npm install を実行してください。
  pause
  exit /b 1
)

echo ========================================================
echo   NIJISANJI 7 Colors Card Game (にじなな) 起動メニュー
echo ========================================================
echo   [1] 通常起動 (PC 1台でテスト / 同一LAN)
echo   [2] 友達とオンライン対戦 (対戦用共有URLを自動発行)
echo ========================================================
set "MODE=1"
set /p MODE="起動モードを選択してください [1/2] (Enterで 1): "

if "%MODE%"=="2" goto start_online
goto start_local

:start_online
echo.
echo --------------------------------------------------------
echo [オンライン対戦モード] を起動します
echo   1. ゲームサーバー (ポート 3001)
echo   2. Web画面 (ポート 5173)
echo   3. 友達用トンネル (Cloudflare Tunnel)
echo --------------------------------------------------------
start "7Colors Server" cmd /k "chcp 65001 >nul && cd /d ""%~dp0"" && npm run server"
start "7Colors Web" cmd /k "chcp 65001 >nul && cd /d ""%~dp0"" && npm run dev -- --open"
start "7Colors Online Tunnel" cmd /k "chcp 65001 >nul && cd /d ""%~dp0"" && echo ======================================================== && echo  友達に教えるURLを発行しています... && echo  数秒後に下に表示される [ https://...trycloudflare.com ] を && echo  友達に共有して同じルーム合言葉で入室してください。 && echo ======================================================== && npx --yes cloudflared tunnel --protocol http2 --url http://localhost:5173"
exit /b 0

:start_local
echo.
echo --------------------------------------------------------
echo [通常モード] サーバーと画面を起動します
echo --------------------------------------------------------
start "7Colors Server" cmd /k "chcp 65001 >nul && cd /d ""%~dp0"" && npm run server"
start "7Colors Web" cmd /k "chcp 65001 >nul && cd /d ""%~dp0"" && npm run dev -- --open"
exit /b 0
