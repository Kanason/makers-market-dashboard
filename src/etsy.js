/**
 * etsy.js — Etsy API v3 integration
 * Uses a custom protocol (starfighter://) for OAuth callback — no localhost server needed.
 * Register "starfighter://callback" as your Redirect URI in the Etsy Developer Portal.
 */

const { shell, app } = require('electron');
const https  = require('https');
const crypto = require('crypto');
const url    = require('url');
const fs     = require('fs');
const path   = require('path');

// ── IMPORTANT: Register this exact URL in the Etsy Developer Portal ──
const REDIRECT_URI = 'starfighter://callback';
const SCOPES       = 'listings_r transactions_r shops_r profile_r';

// ── Config file ─────────────────────────────────────────────────
// IMPORTANT: config must live in userData (writable) not app dir (read-only when packaged)
function getConfigPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function loadConfig() {
  try {
    const p = getConfigPath();
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));

    // One-time migration: if old src/config.json exists, carry the key over
    const legacyPath = path.join(__dirname, 'config.json');
    if (fs.existsSync(legacyPath)) {
      const legacy = JSON.parse(fs.readFileSync(legacyPath, 'utf8'));
      if (legacy.etsyApiKey) saveConfig(legacy); // write to new location
      return legacy;
    }
  } catch (e) {}
  return {};
}

function saveConfig(data) {
  try {
    const existing = loadConfig();
    const merged   = { ...existing, ...data };
    const dir = path.dirname(getConfigPath());
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(getConfigPath(), JSON.stringify(merged, null, 2), 'utf8');
  } catch (e) {
    console.error('[Config] Failed to save config:', e.message);
  }
}

function getApiKey() { return loadConfig().etsyApiKey || ''; }

// ── Runtime state ────────────────────────────────────────────────
let accessToken  = null;
let refreshToken = null;
let shopId       = null;
let codeVerifier = null;
let pendingResolve = null;
let pendingReject  = null;

// ── PKCE helpers ─────────────────────────────────────────────────
function base64url(buf) {
  return buf.toString('base64').replace(/\+/g,'-').replace(/\//g,'_').replace(/=/g,'');
}
function generateCodeVerifier()   { return base64url(crypto.randomBytes(32)); }
function generateCodeChallenge(v) { return base64url(crypto.createHash('sha256').update(v).digest()); }
function generateState()          { return base64url(crypto.randomBytes(16)); }

// ── Handle deep-link callback from system browser ─────────────────
// Call this from main.js: etsy.handleDeepLink(url)
function handleDeepLink(deepUrl) {
  console.log('[Etsy OAuth] Deep link received:', deepUrl);
  if (!pendingResolve) { console.warn('[Etsy OAuth] No pending login to resolve'); return; }

  try {
    // starfighter://callback?code=xxx&state=yyy
    // Node's url.parse handles custom schemes fine
    const parsed = url.parse(deepUrl, true);
    if (parsed.query.error) {
      const err = new Error('Etsy error: ' + parsed.query.error + ' — ' + (parsed.query.error_description || ''));
      const reject = pendingReject;
      pendingResolve = null; pendingReject = null;
      reject(err);
      return;
    }
    if (!parsed.query.code) {
      const reject = pendingReject;
      pendingResolve = null; pendingReject = null;
      reject(new Error('No authorization code returned from Etsy'));
      return;
    }
    const code = parsed.query.code;
    const apiKey = getApiKey();
    exchangeCode(code, apiKey)
      .then(tokens => {
        if (!tokens.access_token) throw new Error('No access_token in response: ' + JSON.stringify(tokens));
        accessToken  = tokens.access_token;
        refreshToken = tokens.refresh_token;
        console.log('[Etsy OAuth] Login successful, token received');
        const resolve = pendingResolve;
        pendingResolve = null; pendingReject = null;
        resolve(tokens);
      })
      .catch(err => {
        console.error('[Etsy OAuth] Token exchange failed:', err.message);
        const reject = pendingReject;
        pendingResolve = null; pendingReject = null;
        reject(err);
      });
  } catch (e) {
    const reject = pendingReject;
    pendingResolve = null; pendingReject = null;
    reject(e);
  }
}

// ── OAuth login — opens system browser, waits for deep link ──────
function startLogin() {
  return new Promise((resolve, reject) => {
    const apiKey = getApiKey();
    if (!apiKey) { reject(new Error('NO_API_KEY')); return; }

    // Cancel any previous pending login
    if (pendingReject) {
      pendingReject(new Error('Login cancelled — new login started'));
      pendingResolve = null; pendingReject = null;
    }

    codeVerifier = generateCodeVerifier();
    const codeChallenge = generateCodeChallenge(codeVerifier);
    const state = generateState();

    pendingResolve = resolve;
    pendingReject  = reject;

    const authUrl = 'https://www.etsy.com/oauth/connect?' + new URLSearchParams({
      response_type:         'code',
      redirect_uri:          REDIRECT_URI,
      scope:                 SCOPES,
      client_id:             apiKey,
      state:                 state,
      code_challenge:        codeChallenge,
      code_challenge_method: 'S256',
    }).toString();

    console.log('[Etsy OAuth] Opening browser:', authUrl);
    shell.openExternal(authUrl);

    // Timeout after 5 minutes if user doesn't complete login
    setTimeout(() => {
      if (pendingReject) {
        const reject = pendingReject;
        pendingResolve = null; pendingReject = null;
        reject(new Error('Login timed out after 5 minutes. Please try again.'));
      }
    }, 5 * 60 * 1000);
  });
}

// ── Token exchange ───────────────────────────────────────────────
function exchangeCode(code, apiKey) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      grant_type:    'authorization_code',
      client_id:     apiKey,
      redirect_uri:  REDIRECT_URI,
      code:          code,
      code_verifier: codeVerifier,
    });

    const req = https.request({
      hostname: 'api.etsy.com',
      path:     '/v3/public/oauth/token',
      method:   'POST',
      headers:  { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        console.log('[Etsy OAuth] Token response status:', res.statusCode);
        console.log('[Etsy OAuth] Token response body:', data.substring(0, 300));
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error('Token parse error: ' + data)); }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// ── API GET helper ───────────────────────────────────────────────
function apiGet(apiPath) {
  return new Promise((resolve, reject) => {
    if (!accessToken) { reject(new Error('Not signed in to Etsy')); return; }
    const apiKey = getApiKey();

    const req = https.request({
      hostname: 'openapi.etsy.com',
      path:     '/v3/application' + apiPath,
      method:   'GET',
      headers:  {
        'Authorization': 'Bearer ' + accessToken,
        'x-api-key':     apiKey,
      },
    }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (res.statusCode >= 400) reject(new Error('Etsy API ' + res.statusCode + ': ' + JSON.stringify(parsed)));
          else resolve(parsed);
        } catch (e) { reject(new Error('Parse error: ' + data.substring(0, 200))); }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

// ── Shop + listings + receipts ───────────────────────────────────
async function getMyShop() {
  const user  = await apiGet('/users/me');
  const shops = await apiGet('/users/' + user.user_id + '/shops');
  if (!shops.results || !shops.results.length) throw new Error('No Etsy shop found on this account.');
  shopId = shops.results[0].shop_id;
  return shops.results[0];
}

async function getListings(limit = 50) {
  const data = await apiGet('/shops/' + shopId + '/listings/active?limit=' + limit + '&includes=Images,MainImage');
  return data.results || [];
}

async function getReceipts(limit = 100) {
  try {
    const data = await apiGet('/shops/' + shopId + '/receipts?limit=' + limit + '&was_paid=true');
    return data.results || [];
  } catch (e) { return []; }
}

// ── AI tips ──────────────────────────────────────────────────────
function generateTips(shop, listings, receipts, trendData) {
  const tips = [];
  const listingTitles = listings.map(l => l.title.toLowerCase()).join(' ');

  const trendingProducts = (trendData && trendData.topSearched) ? trendData.topSearched : [];
  const missing = trendingProducts.filter(t => listingTitles.indexOf(t.query.toLowerCase()) < 0);
  if (missing.length) {
    tips.push({ type:'opportunity', icon:'🎯',
      title: 'Trending Product You\'re Missing',
      body: '"' + missing[0].query + '" is trending (score ' + missing[0].value + '/100) but isn\'t in your shop. First-mover advantage is real — add a listing now.',
      action: 'Create listing', actionUrl: 'https://www.etsy.com/your/shops/me/tools/listings/create' });
  }

  const soldIds = new Set(receipts.flatMap(r => (r.transactions||[]).map(t => t.listing_id)));
  const noSales = listings.filter(l => !soldIds.has(l.listing_id));
  if (noSales.length > 3) {
    tips.push({ type:'warning', icon:'😴',
      title: noSales.length + ' Listings Have Never Sold',
      body: 'These are dragging down your conversion rate. Try: better photos, lower price by 10–15%, or fresher titles with keyword-first ordering.',
      action: 'Review listings', actionUrl: 'https://www.etsy.com/your/shops/me/tools/listings' });
  }

  const rising = (trendData && trendData.risingSearched) ? trendData.risingSearched : [];
  const hotMissing = rising.filter(r => r.tier==='hot' && listingTitles.indexOf(r.query.toLowerCase()) < 0);
  if (hotMissing.length) {
    tips.push({ type:'hot', icon:'🔥',
      title: 'Hot Rising Trend: ' + hotMissing[0].query,
      body: '"' + hotMissing[0].query + '" is up +' + hotMissing[0].value + '% and not in your shop. Rising trends have far less competition than established keywords — act fast.',
      action: 'Search on Etsy', actionUrl: 'https://www.etsy.com/search?q=3d+printed+' + encodeURIComponent(hotMissing[0].query.toLowerCase()) });
  }

  if (listings.length < 10) {
    tips.push({ type:'growth', icon:'📦',
      title: 'Add More Listings (' + listings.length + ' active)',
      body: 'Shops with 15+ listings get significantly more Etsy search impressions. Each listing is an independent door into your shop — diversify your keyword coverage.',
      action: 'Add listing', actionUrl: 'https://www.etsy.com/your/shops/me/tools/listings/create' });
  }

  const month = new Date().getMonth();
  const seasonal = [
    { months:[0],    tip:"Valentine's Day is weeks away. Add heart-themed items and personalized gifts now to rank in time." },
    { months:[1],    tip:"Mother's Day is in May. List vases, planters, and personalized holders now — prep takes 6 weeks to rank." },
    { months:[2,3],  tip:"Spring/Easter season: pastel flexi animals and garden planters are selling well right now." },
    { months:[4],    tip:"Graduation gifts are selling — desk organizers, name plaques, and bookmarks are popular." },
    { months:[7,8],  tip:"Halloween demand spikes in September. List spooky decor, skulls, and pumpkins now." },
    { months:[9],    tip:"Start building Christmas inventory. Listings need 4–6 weeks to rank — the clock is ticking." },
    { months:[10],   tip:"Black Friday is next month. Set up a sale now; Etsy promotes sale listings heavily in November." },
    { months:[11],   tip:"Peak Christmas! Make sure processing times are accurate and stock is ready. Extend handling time if needed." },
  ];
  const s = seasonal.find(e => e.months.includes(month));
  if (s) tips.push({ type:'seasonal', icon:'📅', title:'Seasonal Opportunity', body: s.tip, action: null, actionUrl: null });

  return tips;
}

// ── Main store data fetch ────────────────────────────────────────
async function fetchStoreData(trendData) {
  const shop = await getMyShop();
  const [listings, receipts] = await Promise.all([ getListings(50), getReceipts(100) ]);

  let totalRevenue = 0, last30Revenue = 0;
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
  receipts.forEach(r => {
    const amt = (r.grandtotal && r.grandtotal.amount) ? r.grandtotal.amount / r.grandtotal.divisor : 0;
    totalRevenue += amt;
    if (r.create_timestamp * 1000 > cutoff) last30Revenue += amt;
  });

  const salesByListing = {};
  receipts.forEach(r => (r.transactions||[]).forEach(t => {
    salesByListing[t.listing_id] = (salesByListing[t.listing_id] || 0) + t.quantity;
  }));

  const topSellers = listings
    .map(l => ({ ...l, salesCount: salesByListing[l.listing_id] || 0 }))
    .sort((a,b) => b.salesCount - a.salesCount)
    .slice(0, 5);

  return {
    shop, listings, receipts,
    stats: {
      totalListings:  listings.length,
      totalOrders:    receipts.length,
      totalRevenue:   totalRevenue.toFixed(2),
      last30Revenue:  last30Revenue.toFixed(2),
    },
    topSellers,
    tips: generateTips(shop, listings, receipts, trendData),
  };
}

module.exports = {
  startLogin,
  handleDeepLink,
  fetchStoreData,
  isLoggedIn:  () => !!accessToken,
  logout:      () => { accessToken = null; refreshToken = null; shopId = null; },
  getApiKey,
  saveApiKey:  (key) => saveConfig({ etsyApiKey: key }),
  loadConfig,
};
