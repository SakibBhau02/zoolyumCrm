@echo off
REM Dev stack (API + web) tuned for a public tunnel:
REM  - NEXT_PUBLIC_API_URL=/api  -> browser calls same origin, Next proxies to 127.0.0.1:4000
REM  - ALLOWED_DEV_ORIGINS       -> lets the kiri / cloudflare tunnel load /_next chunks
set NEXT_PUBLIC_API_URL=/api
set ALLOWED_DEV_ORIGINS=127.0.0.1,*.trycloudflare.com,*.ngrok-free.app,*.runkiri.cloud,*.runkiri.com
cd /d "%~dp0"
npm run dev > "%~dp0dev-public.log" 2>&1
