# Playing **ASHLINE** on Your iPhone 15 Pro

ASHLINE is engineered specifically for the **iPhone 15 Pro** (`852 × 393` logical landscape, `2556 × 1179` Super Retina XDR, Dynamic Island & Home Indicator safe areas, WebGL2 ACES Filmic PBR + Bloom, multi-touch controls, and haptic feedback).

---

## Option 1 — Instant Fullscreen iPhone 15 Pro PWA (Recommended)
No Mac or Xcode needed:

1. Host the built `dist/` folder over HTTPS (or connect over your LAN / Cloudflare Tunnel / Netlify / Vercel / GitHub Pages).
2. Open the URL in **Safari on your iPhone 15 Pro**.
3. Tap the **Share** button (`□↑`) in Safari → scroll down and tap **Add to Home Screen**.
4. Launch **ASHLINE** from your Home Screen:
   - Opens **borderless fullscreen landscape** (`viewport-fit=cover` + Dynamic Island padding).
   - Locks controls to ergonomic dual-thumb FPS/TPS layout (floating left movement stick + right-thumb aim/fire-drag + crouch, roll, ADS, flare, EMP, reload, heal, interact).
   - Caches 3D Blender `.glb` models, PBR textures, and orchestral/choir `.mp3` tracks offline via `sw.js`.

---

## Option 2 — Native iOS App (`.ipa` via Capacitor + Xcode)
If you want a native App Store / TestFlight / sideloaded `.ipa` on your Mac with Xcode:

```bash
# 1. Build web production bundle
npm run build

# 2. Add iOS native project (run on macOS with Xcode & CocoaPods installed)
npx cap add ios
npx cap sync ios

# 3. Open in Xcode
npx cap open ios
```

Inside **Xcode**:
- Select target **App** → **General** → **Deployment Info**:
  - Set **Supported Interface Orientations (iPhone)** to **Landscape Left** and **Landscape Right** only.
  - Check **Requires full screen** and **Hide status bar**.
- Select your **Apple ID Team** under **Signing & Capabilities**, plug in your **iPhone 15 Pro** via USB-C, and press **Run (⌘R)**.

---

## Desktop Controls (For Quick Testing & Mouse/Keyboard Play)
- **Move / Sprint / Crouch / Roll**: `W A S D` · `Shift` · `C` · `Space`
- **Aim & Fire / ADS**: Click Canvas for Mouse Lock (or **Right-Click Drag** to look) · `Left Click` Fire · `Right Click` ADS
- **Reload / Swap / Loot & Extract**: `R` · `Q` · `F` (or `E`)
- **Meds / Acoustic Flare / EMP Charge**: `H` · `G` · `T`
- **Bag & Lockbox / Tactical Map / Pause**: `I` (or `B`) · `M` (or `Tab`) · `Esc`
