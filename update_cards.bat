@echo off
chcp 65001 >nul
setlocal
set PYTHONUTF8=1

cd /d "%~dp0"

set "PY_CMD="
where python >nul 2>nul
if not errorlevel 1 (
  set "PY_CMD=python"
) else (
  where py >nul 2>nul
  if not errorlevel 1 (
    set "PY_CMD=py -3"
  )
)

if "%PY_CMD%"=="" (
  echo [エラー] Python が見つかりません。Python 3 をインストールしてから再実行してください。
  pause
  exit /b 1
)

echo ========================================================
echo   NIJISANJI 7 Colors カードデータ取得・効果実装ツール
echo ========================================================
echo   [1] 公式カード取得 + テキストから効果自動実装 (おすすめ)
echo   [2] 公式カード取得のみ (新規カード・不足画像DL)
echo   [3] テキストから効果自動実装のみ (既存JSONを再解析)
echo   [4] 既存公式カードも最新化 + 効果を再解析
echo   [5] 効果解析ドライラン (JSONを変更せず変換率レポート確認)
echo ========================================================
set "MODE=1"
set /p MODE="実行する処理を選択してください [1-5] (Enterで 1): "

if "%MODE%"=="2" goto run_fetch
if "%MODE%"=="3" goto run_parse
if "%MODE%"=="4" goto run_full_refresh
if "%MODE%"=="5" goto run_dry
goto run_both

:run_both
echo.
%PY_CMD% scripts\fetch_cards.py
if errorlevel 1 goto on_error
echo.
%PY_CMD% scripts\parse_effects.py
if errorlevel 1 goto on_error
goto on_done

:run_fetch
echo.
%PY_CMD% scripts\fetch_cards.py
if errorlevel 1 goto on_error
goto on_done

:run_parse
echo.
%PY_CMD% scripts\parse_effects.py
if errorlevel 1 goto on_error
goto on_done

:run_full_refresh
echo.
%PY_CMD% scripts\fetch_cards.py --update-existing
if errorlevel 1 goto on_error
echo.
%PY_CMD% scripts\parse_effects.py
if errorlevel 1 goto on_error
goto on_done

:run_dry
echo.
%PY_CMD% scripts\parse_effects.py --dry-run
if errorlevel 1 goto on_error
goto on_done

:on_error
echo.
echo [エラー] 処理中に問題が発生しました。ログを確認してください。
pause
exit /b 1

:on_done
echo.
echo ========================================================
echo   完了しました！ (サーバー起動中なら管理画面で即反映されます)
echo ========================================================
pause
exit /b 0
