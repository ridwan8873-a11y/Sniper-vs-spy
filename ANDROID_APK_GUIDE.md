# Android APK & Production Backend Deployment Guide — RAFKA STUDIOS

## 1. Deploy Backend (Node.js + WebSocket + PostgreSQL)
1. Deploy `server.ts` to any public Node.js host (Cloud Run, Railway, Render, Fly.io, or VPS) with HTTPS/WSS enabled.
2. Set the PostgreSQL environment variables (`SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`) and `SESSION_SECRET`.
3. Verify `GET https://YOUR_PUBLIC_BACKEND/api/health` returns `200 OK`.

## 2. Build Frontend & Android APK via Capacitor (GitHub Actions or Local)
1. Set environment variables before building the frontend bundle:
   ```bash
   export VITE_PUBLIC_API_URL="https://YOUR_PUBLIC_BACKEND"
   export VITE_PUBLIC_WS_URL="wss://YOUR_PUBLIC_BACKEND/ws"
   npm run build
   ```
2. Initialize Capacitor Android platform:
   ```bash
   npm install @capacitor/core @capacitor/cli @capacitor/android
   npx cap add android
   npx cap sync android
   ```
3. Enforce Fullscreen Landscape in `android/app/src/main/AndroidManifest.xml`:
   Add `android:screenOrientation="sensorLandscape"` to `<activity android:name=".MainActivity" ...>`.
4. Build APK:
   ```bash
   cd android && ./gradlew assembleRelease
   ```
