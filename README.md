# Makers Market Dashboard
### by StarFighter Studio

> Market intelligence for 3D print sellers — Google Trends, Etsy integration, inventory tracking, and live printer monitoring.

---

## Features

- **📊 Market Data** — Live Google Trends data for 3D printed products (dragon, fidget, flexi, and more)
- **🏆 Top Products** — Best-selling products on Etsy with demand scores and niche opportunities
- **💰 Pricing & Margins** — Real cost breakdowns and the 3x pricing formula
- **🛒 Where to Sell** — Platform comparison (Etsy, Shopify, Amazon Handmade, Cults3D)
- **📅 Seasonal Planner** — Month-by-month demand calendar with clickable detail drawers
- **🚀 Business Tips** — Curated tactics from successful 3D print sellers
- **📦 Inventory Tracker** — Filament, resin, consumables, packaging — with low-stock alerts
- **🖨️ Printer Bay** — Live monitoring for Bambu Lab, Creality, Elegoo, OctoPrint printers
- **🏪 My Store** — Connect your Etsy shop for personalized AI tips and live store stats

---

## Development setup

```bash
npm install
npm start
```

> Requires Python 3.10+ for live Google Trends data:
> ```
> pip install pytrends
> ```
> Without Python, the app loads cached data automatically.

---

## Building for release

### Step 1 — Build Python executables
```
build-executables.bat
```
Compiles `fetch_trends.py` and `poll_printers.py` into standalone `.exe` files
(no Python required on end-user machines).

### Step 2 — Build the app
```bash
npm run build          # NSIS installer (direct download)
npm run build:store    # MSIX package (Windows Store)
npm run build:both     # Both
```

See **WINDOWS_STORE_GUIDE.md** for full submission instructions.

---

## Tech stack

| Layer | Technology |
|-------|-----------|
| App shell | Electron 28 |
| UI | Vanilla JS + CSS (single-file, no framework) |
| Charts | Chart.js 4 |
| Trends data | Python + pytrends (Google Trends) |
| Etsy OAuth | PKCE flow, custom `starfighter://` protocol |
| Storage | Electron userData (JSON files) |
| Packaging | electron-builder (NSIS + MSIX) |

---

## License
Copyright © 2026 StarFighter Studio. All rights reserved.
