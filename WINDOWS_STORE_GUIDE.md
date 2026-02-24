# Makers Market Dashboard — Windows Store Publishing Guide

## Overview
This app uses Electron + bundled Python executables (PyInstaller).
It targets Windows 10/11 x64 and is distributed as an MSIX package.

---

## Prerequisites

| Tool | Where to get it |
|------|----------------|
| Node.js 18+ | https://nodejs.org |
| Python 3.10–3.12 | https://python.org (check "Add to PATH") |
| Windows SDK | Via Visual Studio installer → "Windows 10/11 SDK" |
| Microsoft Partner Center account | https://partner.microsoft.com |

---

## Step 1 — Build the Python executables (one-time setup)

The app ships with two self-contained `.exe` files so users don't need Python.
Build them by running:

```
build-executables.bat
```

This runs PyInstaller and outputs:
- `src/python/dist/fetch_trends.exe`  (~25 MB)
- `src/python/dist/poll_printers.exe` (~8 MB)

> Re-run this any time you change `fetch_trends.py` or `poll_printers.py`.

---

## Step 2 — Get a code signing certificate

Windows Store apps **must** be signed. You have two options:

### Option A: Microsoft signs it (recommended for Store)
When you submit through Partner Center, Microsoft signs the package for you.
Skip manual signing — just build an unsigned MSIX.

### Option B: Self-signed (for sideloading / testing only)
```powershell
New-SelfSignedCertificate -Type Custom -Subject "CN=StarFighter Studio" `
  -KeyUsage DigitalSignature -FriendlyName "StarFighter Studio" `
  -CertStoreLocation "Cert:\CurrentUser\My" `
  -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
```

---

## Step 3 — Build the MSIX package

```bash
npm install
npm run build:store
```

Output: `dist/Makers Market Dashboard-1.0.0.appx`

---

## Step 4 — Required Store assets

Upload these in Partner Center → Packages → Store listings:

### Icons (PNG, no transparency on tiles)
| Asset | Size |
|-------|------|
| Square 44x44 logo | 44×44, 55×55, 66×66, 88×88, 176×176 |
| Square 150x150 logo | 150×150, 300×300 |
| Square 310x310 logo | 310×310 |
| Wide 310x150 logo | 310×150 |
| App icon (Store) | 1:1, minimum 300×300 |
| Store display image | 1366×768 (at least 1 required) |
| Screenshots | 1366×768 minimum, 4–10 recommended |

> **Tip:** Use the accent color `#ff6b35` (StarFighter orange) as your tile background.

### Store listing copy (suggested)

**Short description (≤100 chars):**
> Market intelligence dashboard for 3D print sellers on Etsy and beyond.

**Description:**
> Makers Market Dashboard gives 3D print sellers a real-time edge. See what's trending on Google Trends, track your Etsy shop performance, manage your filament inventory, and monitor your print farm — all in one beautiful dark-mode app.
>
> Features:
> • Live Google Trends data for 3D printed products
> • Etsy store integration — orders, listings, revenue, personalized tips
> • Seasonal demand planner with month-by-month breakdown
> • Inventory tracker for filament, resin, consumables & packaging
> • Live printer bay monitoring (Bambu Lab, Creality, OctoPrint)
> • Platform comparison — Etsy, Shopify, Amazon Handmade & more
> • Pricing & margin calculator

**Keywords:** 3d printing, etsy seller, inventory, market research, google trends, bambu lab, filament tracker, print farm

---

## Step 5 — Partner Center submission

1. Go to https://partner.microsoft.com/en-us/dashboard
2. Create a new app → Reserve the name "Makers Market Dashboard"
3. Fill in pricing (suggest: free with optional paid tier, or $4.99)
4. Upload your MSIX from `dist/`
5. Upload screenshots and store assets
6. Set age rating: Everyone (no violence/mature content)
7. Set category: **Productivity → Business**
8. Submit for certification (~1–3 business days)

---

## Step 6 — Etsy Developer Portal update

When selling publicly, update your Etsy app's allowed redirect URIs:
- Keep: `starfighter://callback`
- The deep-link protocol is declared in the MSIX manifest automatically via `package.json → build.appx.protocols`

---

## Build commands reference

| Command | Output |
|---------|--------|
| `npm start` | Run in dev mode |
| `npm run build` | NSIS installer (non-Store distribution) |
| `npm run build:store` | MSIX for Windows Store |
| `npm run build:both` | Both NSIS + MSIX |
| `build-executables.bat` | Compile Python → .exe files |

---

## File structure
```
etsy-dashboard-app/
├── src/
│   ├── main.js          — Electron main process
│   ├── preload.js       — IPC bridge (contextBridge)
│   ├── etsy.js          — Etsy OAuth + API
│   ├── index.html       — Full UI (single file)
│   └── python/
│       ├── fetch_trends.py    — Google Trends fetcher
│       ├── poll_printers.py   — Printer live data
│       └── dist/              — Built executables (gitignored)
│           ├── fetch_trends.exe
│           └── poll_printers.exe
├── assets/
│   └── icon.ico
├── build-executables.bat
├── package.json
└── WINDOWS_STORE_GUIDE.md
```

---

## Common issues

**"The package could not be installed" on sideload**
→ You need to trust your signing cert. Run:
`Add-AppxPackage -Path .\dist\*.appx`
Or install the cert first: `certutil -addstore TrustedPeople your-cert.cer`

**Etsy login opens browser but doesn't return**
→ The `starfighter://` protocol must be registered. It is — but if sideloading, 
you may need to run the MSIX installer (not just the unpacked folder) for protocol registration to work.

**Python executable blocked by antivirus**
→ PyInstaller-built executables sometimes trigger false positives. Submit to your AV vendor for whitelisting, 
or sign the exe with the same code signing cert.

**"Publisher mismatch" error on MSIX build**
→ Update `build.appx.publisher` in `package.json` to match your Partner Center account's publisher CN exactly.
