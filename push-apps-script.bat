@echo off
title Push Otomatis CBT Pro ke Google Apps Script ^& GitHub
echo ===========================================================
echo   Auto-Push CBT Pro ke Google Apps Script (clasp) ^& GitHub
echo ===========================================================
echo.
call npx --yes @google/clasp show-authorized-user
if errorlevel 1 (
  echo [INFO] Sesi login clasp belum aktif, membuka browser login...
  call npx --yes @google/clasp login
)
echo.
echo [INFO] Memeriksa daftar file di folder src...
call npx --yes @google/clasp show-file-status
echo.
echo [INFO] Mengunggah seluruh kode ke Google Apps Script...
call npx --yes @google/clasp push --force
if errorlevel 1 (
  echo [GAGAL] Push ke Google Apps Script gagal.
  pause
  exit /b 1
)
echo [SUKSES] Seluruh file berhasil di-push ke Google Apps Script!
echo.
echo [INFO] Memeriksa sinkronisasi Git ^& GitHub...
git rev-parse --is-inside-work-tree >nul 2>&1
if errorlevel 1 (
  echo [PERINGATAN] Folder ini belum menjadi repositori Git. Lewati push GitHub.
  goto :done
)
git add -A
git diff --cached --quiet
if errorlevel 1 (
  git commit -m "Auto-push CBT Pro"
  if errorlevel 1 (
    echo [PERINGATAN] Gagal membuat commit Git.
    goto :done
  )
) else (
  echo [INFO] Tidak ada perubahan lokal baru untuk di-commit.
)
git push origin main
if errorlevel 1 (
  echo [PERINGATAN] Push ke GitHub gagal. Periksa koneksi atau kredensial Git Anda.
) else (
  echo [SUKSES] Seluruh file berhasil disinkronkan ke GitHub ^(origin/main^)!
)
:done
echo.
pause
