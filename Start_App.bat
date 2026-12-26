@echo off
chcp 65001 >nul
title تطبيق إدارة وجرد الأصناف
cls
echo =================================================================
echo        تطبيق إدارة وجرد الأصناف - وضع التشغيل الإنتاجي
echo =================================================================
echo.

:: Check if node_modules exists, if not install dependencies
if not exist "node_modules\" (
    echo [1/3] جاري تثبيت المكونات الأساسية للمرة الأولى...
    call npm install
    echo.
)

:: Build production bundle if dist does not exist
if not exist "dist\index.html" (
    echo [2/3] جاري تجهيز نسخة التشغيل الإنتاجية...
    call npm run build
    if errorlevel 1 (
        echo حدث خطأ أثناء تجهيز التطبيق.
        pause
        exit /b 1
    )
    echo.
)

echo [3/3] جاري تشغيل الخادم الإنتاجي وفتح المتصفح...
echo.

timeout /t 2 /nobreak >nul
start http://localhost:3000

call npm start
