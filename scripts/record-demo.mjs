#!/usr/bin/env node
/**
 * Trailthread product demo recorder (Playwright Chromium, headless).
 *
 * Focus: "use anywhere to go everywhere" — catalog richness across Europe
 * (cities / hikes / parks / POIs) made interactive and shareable.
 *
 * Recordings:
 *   Landscape 1600×1000 @ deviceScaleFactor 2 → video 3200×2000
 *   Portrait  430×932  @ deviceScaleFactor 2 → video 860×1864
 *
 * Outputs under demo-video/:
 *   raw-landscape.mp4, raw-portrait.mp4
 *   clicks-landscape.json, clicks-portrait.json
 *   catalog-counts.json, recording-report.json
 *
 *   node scripts/record-demo.mjs
 *   node scripts/record-demo.mjs --only=landscape
 */

import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "demo-video");
const BASE_URL = process.env.TT_DEMO_URL || "http://127.0.0.1:5173";

const PROFILES = {
  landscape: {
    name: "landscape",
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 2,
    isMobile: false,
  },
  portrait: {
    name: "portrait",
    viewport: { width: 430, height: 932 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  },
};

const EUROPE = { center: [46.2, 5.5], zoom: 4.15 };
const DENSE_VIEW = { center: [44.5, 2.5], zoom: 5.6 };
const ROUTE_VIEW = { center: [44.8, 3.5], zoom: 4.6 };
const ROUTE_STOPS = [
  [38.7223, -9.1393],
  [37.3891, -5.9845],
  [41.3874, 2.1686],
  [42.83, -0.15],
  [45.9001, 6.9135],
  [45.4408, 12.3155],
];

/** Multi-country arc: use anywhere to go everywhere. */
const TRIP_STOPS = [
  { query: "Lisbon", name: "Lisbon", mode: null },
  { query: "Seville", name: "Seville", mode: "fly" },
  { query: "Barcelona", name: "Barcelona", mode: "train" },
  { query: "Pyrenees", name: "Pyrenees National Park", mode: "drive", kind: "park" },
  { query: "Tour du Mont Blanc", name: "Tour du Mont Blanc", mode: "hike", kind: "hike" },
  { query: "Venice", name: "Venice", mode: "train" },
];

const DEMO_META = {
  title: "Atlantic to Adriatic",
  description:
    "Six stops from Lisbon to Venice — cities, a Pyrenees park, and the Tour du Mont Blanc.",
  region: "Portugal · Spain · France · Italy",
  author: "Alex Demo",
  days: "6",
};

function parseArgs(argv) {
  const only = argv.find((a) => a.startsWith("--only="))?.split("=")[1];
  return {
    only: only && PROFILES[only] ? only : null,
    skipStills: argv.includes("--skip-stills"),
    skipPwa: argv.includes("--skip-pwa"),
  };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function ensureOutDir() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
}

function countCatalogs() {
  const script = `
import sqlite3, json, os
ROOT = ${JSON.stringify(ROOT)}
def q(db, sql):
  con = sqlite3.connect(os.path.join(ROOT, db))
  try: return con.execute(sql).fetchone()[0]
  finally: con.close()

# Exclude demo-seeded rows from headline counts when source='demo'
def q_real_cities():
  con = sqlite3.connect(os.path.join(ROOT, "Trip/cities/cities.db"))
  try:
    total = con.execute("select count(*) from cities").fetchone()[0]
    demo = con.execute("select count(*) from cities where source='demo'").fetchone()[0]
    europe = con.execute("select count(*) from cities where region_id='europe' and ifnull(source,'')!='demo'").fetchone()[0]
    oceania = con.execute("select count(*) from cities where region_id='oceania'").fetchone()[0]
    countries_eu = con.execute("select count(distinct cc) from cities where region_id='europe' and cc is not null and cc!=''").fetchone()[0]
    countries_all = con.execute("select count(distinct cc) from cities where cc is not null and cc!=''").fetchone()[0]
    return dict(total=total, demo_seeded=demo, real_total=total-demo, europe=europe, oceania=oceania,
                countries_europe=countries_eu, countries_all=countries_all)
  finally: con.close()

out = {
  "cities": q_real_cities(),
  "hikes": {
    "total": q("Trip/hikes/hikes.db", "select count(*) from hikes"),
    "europe": q("Trip/hikes/hikes.db", "select count(*) from hikes where region_id='europe'"),
    "oceania": q("Trip/hikes/hikes.db", "select count(*) from hikes where region_id='oceania'"),
  },
  "parks": {
    "total": q("Trip/parks/parks.db", "select count(*) from parks"),
    "europe": q("Trip/parks/parks.db", "select count(*) from parks where region_id='europe'"),
    "oceania": q("Trip/parks/parks.db", "select count(*) from parks where region_id='oceania'"),
  },
  "pois": {
    "total": q("Trip/poi/poi.db", "select count(*) from pois"),
    "europe": q("Trip/poi/poi.db", "select count(*) from pois where region_id='europe'"),
    "oceania": q("Trip/poi/poi.db", "select count(*) from pois where region_id='oceania'"),
  },
  "sources": ["OpenStreetMap", "Wikidata", "GeoNames"],
  "note": "Headline UI chip counts use the live Europe catalog (cities/hikes/parks/POIs). Demo-seeded Lucerne/Interlaken/Zermatt aliases are excluded from real_total."
}
print(json.dumps(out, indent=2))
`;
  const raw = execFileSync("python3", ["-c", script], { cwd: ROOT, encoding: "utf8" });
  const counts = JSON.parse(raw);
  fs.writeFileSync(path.join(OUT_DIR, "catalog-counts.json"), JSON.stringify(counts, null, 2));
  return counts;
}

async function mintOpeningJourney() {
  const body = {
    title: DEMO_META.title,
    description: DEMO_META.description,
    region: DEMO_META.region,
    author: DEMO_META.author,
    days: 6,
    emoji: "🧭",
    continent: "europe",
    stops: [
      { id: "lisbon-pt", name: "Lisbon", country: "Portugal", kind: "city", mode: "drive", stopType: "start", tagline: "Atlantic start on the Tagus", lat: 38.7223, lng: -9.1393 },
      { id: "seville-es", name: "Seville", country: "Spain", kind: "city", mode: "fly", stopType: "city", tagline: "Andalusian crossroads", lat: 37.3891, lng: -5.9845 },
      { id: "barcelona-es", name: "Barcelona", country: "Spain", kind: "city", mode: "train", stopType: "city", tagline: "Mediterranean rail hub", lat: 41.3874, lng: 2.1686 },
      { id: "pyrenees-national-park-france", name: "Pyrenees National Park", country: "France", kind: "park", mode: "drive", stopType: "city", tagline: "High mountain park on the border", lat: 42.83, lng: -0.15 },
      { id: "europe-124456", name: "Tour du Mont Blanc", country: "France", kind: "hike", mode: "hike", stopType: "city", tagline: "Classic Alps circuit near Lake Geneva", lat: 45.9001, lng: 6.9135 },
      { id: "venice-it", name: "Venice", country: "Italy", kind: "city", mode: "train", stopType: "end", tagline: "Adriatic finish", lat: 45.4408, lng: 12.3155 },
    ],
  };
  const res = await fetch(`${BASE_URL}/api/journeys/create`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Mint opening journey failed: ${res.status}`);
  const data = await res.json();
  if (!data.code) throw new Error("Mint opening journey returned no code");
  return data.code;
}

function installMapHook() {
  return `(() => {
  const hook = () => {
    if (!window.L?.Map || window.__ttMapHooked) return;
    window.__ttMapHooked = true;
    const orig = window.L.Map.prototype.initialize;
    window.L.Map.prototype.initialize = function (...args) {
      const result = orig.apply(this, args);
      window.__ttMap = this;
      return result;
    };
  };
  if (window.L) hook();
  else {
    let current;
    Object.defineProperty(window, "L", {
      configurable: true,
      enumerable: true,
      get() { return current; },
      set(v) { current = v; try { hook(); } catch (_) {} }
    });
  }
  // Recording-only: as soon as basemap chips exist, prefer satellite so the
  // video never sits on a blank MapLibre canvas between navigations.
  const preferSatellite = () => {
    const btn = document.querySelector('button[data-basemap="satellite"]');
    const map = document.getElementById("map");
    if (!btn || !map) return;
    if (!map.classList.contains("basemap-satellite")) btn.click();
  };
  const obs = new MutationObserver(() => preferSatellite());
  const start = () => {
    obs.observe(document.documentElement, { childList: true, subtree: true });
    preferSatellite();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();`;
}

async function preparePage(page) {
  // Recording-only CSS: Playwright's video compositor often drops Leaflet <img>
  // tiles that use CSS filters / opacity transitions — strip those so the map
  // actually appears in the webm (screenshots already worked without this).
  await page.addStyleTag({
    content: `
      vite-error-overlay, .vite-error-overlay,
      #webpack-dev-server-client-overlay,
      .cookie-banner, .cookie-consent, #cookie-banner, .cc-window, .osano-cm-window,
      .toast, .error-toast, .app-toast, [data-toast] {
        display: none !important; opacity: 0 !important; pointer-events: none !important;
      }
      /* Do NOT force height:100% on #layoutRoot/#map — that collapses the flex
         layout to ~0px in Playwright and leaves only the body gradient. */
      #map .leaflet-tile,
      #map.basemap-satellite .leaflet-tile-pane .leaflet-tile,
      #map.basemap-terrain .leaflet-tile-pane .leaflet-tile,
      #map.basemap-voyager .leaflet-tile-pane .leaflet-tile,
      #map.basemap-streets .leaflet-tile-pane .leaflet-tile,
      #map.basemap-light .leaflet-tile-pane .leaflet-tile,
      #map.basemap-dark .leaflet-tile-pane .leaflet-tile {
        filter: none !important;
        transition: none !important;
        opacity: 1 !important;
      }
      #map.basemap-transitioning .leaflet-tile-pane {
        opacity: 1 !important;
      }
      /* Recording-only: keep the basemap sharp and visible beside panels.
         App backdrops blur/dim the map, and phone sheets cover nearly the
         whole frame — both hide markers and the route in the video. */
      *, *::before, *::after {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
      }
      .dest-panel__backdrop,
      .mobile-sheet__backdrop,
      .trip-overlay.open,
      .favorites-overlay.is-open {
        background: transparent !important;
        opacity: 0 !important;
      }
      /* Journey sheets are translucent in the app; keep them readable without
         washing the satellite map into a pastel film. */
      .journey-panel {
        background: rgba(255, 255, 255, 0.96) !important;
      }
      .leaflet-pane.leaflet-routeLine-pane path {
        stroke-width: 7px !important;
        stroke-opacity: 1 !important;
      }
      .leaflet-pane.leaflet-routeGlow-pane path {
        stroke-width: 12px !important;
        stroke-opacity: 0.45 !important;
      }
      @media (max-width: 640px) {
        .mobile-sheet__panel {
          max-height: 52dvh !important;
        }
        .dest-panel__card {
          max-height: 50dvh !important;
        }
        /* Expanded phone journey panel otherwise covers ~72dvh and hides the route. */
        .journey-panel.is-expanded,
        .journey-panel:not(.is-peek):not(.collapsed):not(.journey-panel--empty) {
          max-height: 46dvh !important;
        }
        .dest-panel__scroll,
        .mobile-sheet__body,
        .journey-panel.is-expanded {
          overflow-y: auto !important;
        }
      }
    `,
  });
}

async function waitForMap(page, timeout = 25000) {
  await page.waitForFunction(() => Boolean(window.__ttMap), null, { timeout });
}

/** Count loaded Leaflet raster tile images currently in the DOM. */
async function countLoadedTiles(page) {
  return page.evaluate(
    () =>
      [...document.querySelectorAll(".leaflet-tile-container img")].filter(
        (img) => img.complete && img.naturalWidth > 0
      ).length
  );
}

/**
 * Wait until the active basemap has painted.
 * For raster layers: Leaflet 'load' + no pending tile images + min loaded count.
 * For vector (MapLibre): gl 'idle' (fallback only — recordings prefer raster).
 */
async function waitForTiles(page, { minMs = 400, maxMs = 12000, minTiles = 6 } = {}) {
  const start = Date.now();
  await sleep(minMs);
  try {
    await page.evaluate(
      async ({ maxWait, minTiles: need }) => {
        const map = window.__ttMap;
        if (!map) return;
        const deadline = Date.now() + maxWait;

        // Prefer waiting on raster tile layers (Esri / OpenTopoMap).
        const rasterLayers = [];
        map.eachLayer((layer) => {
          if (layer instanceof L.TileLayer && typeof layer.on === "function") {
            rasterLayers.push(layer);
          }
        });

        if (rasterLayers.length) {
          await Promise.all(
            rasterLayers.map(
              (layer) =>
                new Promise((resolve) => {
                  let done = false;
                  const finish = () => {
                    if (done) return;
                    done = true;
                    resolve();
                  };
                  layer.once("load", finish);
                  // If already idle, 'load' may have fired — poll images.
                  const poll = () => {
                    const pending = [...document.querySelectorAll(".leaflet-tile-container img")].filter(
                      (img) => !img.complete || img.naturalWidth === 0
                    );
                    const good = [...document.querySelectorAll(".leaflet-tile-container img")].filter(
                      (img) => img.complete && img.naturalWidth > 0
                    );
                    if (pending.length === 0 && good.length >= need) finish();
                    else if (Date.now() > deadline) finish();
                    else setTimeout(poll, 120);
                  };
                  poll();
                  setTimeout(finish, Math.max(500, deadline - Date.now()));
                })
            )
          );
        } else {
          // Vector basemap fallback
          let gl = null;
          map.eachLayer((layer) => {
            if (gl) return;
            if (typeof layer.getMaplibreMap === "function") gl = layer.getMaplibreMap();
            else if (layer._glMap) gl = layer._glMap;
          });
          if (gl) {
            await new Promise((resolve) => {
              gl.once("idle", resolve);
              setTimeout(resolve, Math.min(2500, Math.max(400, deadline - Date.now())));
            });
          }
        }

        // Drain any still-loading tile images.
        const pending = [...document.querySelectorAll(".leaflet-tile-container img")].filter(
          (img) => !img.complete || img.naturalWidth === 0
        );
        if (pending.length) {
          await Promise.all(
            pending.map(
              (img) =>
                new Promise((resolve) => {
                  if (img.complete && img.naturalWidth) return resolve();
                  img.addEventListener("load", resolve, { once: true });
                  img.addEventListener("error", resolve, { once: true });
                  setTimeout(resolve, 2000);
                })
            )
          );
        }
      },
      { maxWait: Math.max(500, maxMs - (Date.now() - start)), minTiles }
    );
  } catch {
    // keep going — caller may assert tile count
  }
  // Brief settle so the video compositor catches the painted tiles.
  await sleep(350);
}

async function fitRoute(page, profile, { sheetOpen = false } = {}) {
  await page.evaluate(
    ({ stops, mobile, sheetOpen: sheet }) => {
      const map = window.__ttMap;
      if (!map || !window.L) return;
      try {
        map.stop();
        const bounds = window.L.latLngBounds(stops);
        map.fitBounds(bounds, {
          paddingTopLeft: mobile ? [28, 78] : [56, 48],
          paddingBottomRight: mobile ? [28, sheet ? 500 : 210] : [sheet ? 500 : 72, 56],
          maxZoom: 5.4,
          animate: false,
        });
        map.invalidateSize(true);
      } catch (_) {
        // ignore
      }
    },
    { stops: ROUTE_STOPS, mobile: Boolean(profile.isMobile), sheetOpen }
  );
  await waitForTiles(page, { minMs: 350, maxMs: 10000, minTiles: 6 });
}

async function flyTo(page, center, zoom, duration = 0.9) {
  await page.evaluate(
    ({ center, zoom, duration }) => {
      const map = window.__ttMap;
      if (!map) return;
      try {
        map.stop();
        map.flyTo(center, zoom, { duration, easeLinearity: 0.22, noMoveStart: false });
      } catch (err) {
        try {
          map.setView(center, zoom, { animate: false });
        } catch (_) {
          // ignore maplibre race
        }
      }
    },
    { center, zoom, duration }
  );
  await sleep(duration * 1000 + 450);
  await waitForTiles(page, { minMs: 300, maxMs: 10000, minTiles: 6 });
}

/**
 * Force Esri satellite (raster) so Playwright video captures real map tiles.
 * MapLibre vector canvases are unreliable in headless recordings on this VM.
 */
async function ensureRasterBasemap(page, { minTiles = 8 } = {}) {
  // Prefer DOM clicks over nav waits — mobile layers sheet can hang for tens of seconds.
  // Open the sheet only long enough to reach the satellite chip, then close it
  // so the opening shot is the route, not the controls panel.
  const already = await page.evaluate(() =>
    Boolean(document.getElementById("map")?.classList.contains("basemap-satellite"))
  );
  if (already) {
    const tiles = await countLoadedTiles(page);
    if (tiles >= minTiles) return tiles;
    await waitForTiles(page, { minMs: 300, maxMs: 8000, minTiles });
    const settled = await countLoadedTiles(page);
    if (settled >= minTiles) return settled;
  }
  await page.evaluate(() => {
    const drawer = document.getElementById("mapControlsDrawer");
    if (drawer) drawer.open = true;
    const sheet = document.getElementById("mobileControlsSheet");
    const btn = document.querySelector('button[data-basemap="satellite"]');
    if (!btn && sheet) {
      sheet.hidden = false;
      sheet.classList.add("open", "is-open");
    }
    document.querySelector('button[data-basemap="satellite"]')?.click();
  });
  await page
    .waitForFunction(
      () => document.getElementById("map")?.classList.contains("basemap-satellite"),
      null,
      { timeout: 5000 }
    )
    .catch(() => {});
  await waitForTiles(page, { minMs: 400, maxMs: 8000, minTiles });
  let tiles = await countLoadedTiles(page);
  if (tiles < minTiles) {
    await page.evaluate(() => document.querySelector('button[data-basemap="terrain"]')?.click());
    await page
      .waitForFunction(
        () => document.getElementById("map")?.classList.contains("basemap-terrain"),
        null,
        { timeout: 4000 }
      )
      .catch(() => {});
    await waitForTiles(page, { minMs: 400, maxMs: 8000, minTiles });
    tiles = await countLoadedTiles(page);
  }
  await page.evaluate(() => {
    const drawer = document.getElementById("mapControlsDrawer");
    if (drawer) drawer.open = false;
    const sheet = document.getElementById("mobileControlsSheet");
    if (sheet) {
      sheet.hidden = true;
      sheet.classList.remove("open", "is-open");
    }
    document.querySelectorAll("[data-mobile-sheet-close]").forEach((el) => el.click());
    try {
      window.__ttMap?.invalidateSize(true);
    } catch (_) {}
  });
  await sleep(150);
  return tiles;
}

function makeClickTracker(profile) {
  const clicks = [];
  const t0 = Date.now();
  const scale = profile.deviceScaleFactor;
  return {
    clicks,
    scale,
    elapsed() {
      return Number(((Date.now() - t0) / 1000).toFixed(2));
    },
    mark(label, x = 0, y = 0) {
      clicks.push({ t: Number(((Date.now() - t0) / 1000).toFixed(2)), x, y, label });
    },
    async click(page, locator, label, options = {}) {
      const target = typeof locator === "string" ? page.locator(locator).first() : locator;
      await target.waitFor({ state: "attached", timeout: options.timeout ?? 15000 });
      await sleep(options.prePause ?? 400);
      // Prefer scrolling into view inside overlay panels
      try {
        await target.scrollIntoViewIfNeeded();
      } catch {
        // ignore
      }
      let box = await target.boundingBox();
      if (!box || box.width < 1 || box.height < 1) {
        // Fallback: DOM click when outside viewport (welcome / builder footer)
        const t = Number(((Date.now() - t0) / 1000).toFixed(2));
        clicks.push({ t, x: 0, y: 0, label });
        await target.evaluate((el) => el.click());
        await sleep(options.postPause ?? 400);
        return { t, x: 0, y: 0, label };
      }
      const x = Math.round((box.x + box.width / 2) * scale);
      const y = Math.round((box.y + box.height / 2) * scale);
      const t = Number(((Date.now() - t0) / 1000).toFixed(2));
      clicks.push({ t, x, y, label });
      try {
        await target.click({ timeout: 6000, force: true });
      } catch {
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      }
      await sleep(options.postPause ?? 400);
      return { t, x, y, label };
    },
  };
}

async function humanType(page, selector, text, { delay = 32 } = {}) {
  const input = page.locator(selector).first();
  await input.waitFor({ state: "attached", timeout: 10000 });
  try {
    await input.scrollIntoViewIfNeeded();
  } catch {
    // ignore
  }
  // Scroll parent overlay panels so the field is on-screen
  await input.evaluate((el) => {
    let node = el.parentElement;
    while (node) {
      if (node.scrollHeight > node.clientHeight + 20) {
        const top = el.getBoundingClientRect().top - node.getBoundingClientRect().top + node.scrollTop - 40;
        node.scrollTo({ top: Math.max(0, top), behavior: "instant" });
        break;
      }
      node = node.parentElement;
    }
  }).catch(() => {});
  await sleep(200);
  const box = await input.boundingBox();
  if (box && box.y >= 0 && box.y < 2000) {
    await input.click({ force: true }).catch(() => {});
    await input.fill("");
    await input.type(text, { delay });
  } else {
    // Outside viewport (common for journey code field under a tall overlay) — set via DOM + input events
    await input.evaluate((el, value) => {
      el.focus();
      el.value = "";
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }, text);
    await sleep(Math.min(1200, delay * text.length));
  }
}

async function dismissWelcome(page, tracker) {
  await page.waitForSelector("#welcomeOverlay.open #welcomeExploreBtn, #welcomeExploreBtn", {
    timeout: 20000,
  });
  // Wait until overlay is actually open (class) if possible
  await page.waitForFunction(
    () => document.getElementById("welcomeOverlay")?.classList.contains("open"),
    null,
    { timeout: 10000 }
  ).catch(() => {});
  await tracker.click(page, "#welcomeExploreBtn", "Explore the Europe catalog");
  await page.waitForFunction(
    () => !document.getElementById("welcomeOverlay")?.classList.contains("open"),
    null,
    { timeout: 8000 }
  ).catch(() => {});
  await sleep(500);
}

async function openMapControls(page, tracker, profile) {
  if (profile.isMobile) {
    await page.evaluate(() => {
      document.querySelector('#mobileBottomNav [data-nav="layers"]')?.click();
      const sheet = document.getElementById("mobileControlsSheet");
      if (sheet) {
        sheet.hidden = false;
        sheet.classList.add("open", "is-open");
      }
    });
    tracker.mark("Open map layers");
    await page.evaluate(() => {
      document.getElementById("exploreCitiesChip")?.scrollIntoView({ block: "center", inline: "nearest" });
    });
    await sleep(350);
    return;
  }
  await page.evaluate(() => {
    const drawer = document.getElementById("mapControlsDrawer");
    if (drawer) drawer.open = true;
  });
  await sleep(300);
  tracker.mark("Open map layer controls");
}

async function closeMapControls(page, profile) {
  if (profile.isMobile) {
    const close = page.locator("#mobileControlsSheet .mobile-sheet__close, #mobileControlsSheet [data-mobile-sheet-close]").first();
    if (await close.count()) {
      await close.click({ force: true }).catch(() => {});
      await sleep(250);
    }
    await page.evaluate(() => {
      const sheet = document.getElementById("mobileControlsSheet");
      if (sheet) {
        sheet.hidden = true;
        sheet.classList.remove("open", "is-open");
      }
    });
    await page
      .waitForFunction(() => {
        const sheet = document.getElementById("mobileControlsSheet");
        return !sheet || sheet.hidden || getComputedStyle(sheet).display === "none";
      }, null, { timeout: 3000 })
      .catch(() => {});
    return;
  }
  await page.evaluate(() => {
    const drawer = document.getElementById("mapControlsDrawer");
    if (drawer) drawer.open = false;
  });
}

/** Close leftover city cards, country dossiers, and Leaflet popups so the map stays visible. */
async function dismissMapChrome(page) {
  await page.evaluate(() => {
    document.querySelectorAll("[data-place-story-close], [data-country-close]").forEach((el) => el.click());
    document.querySelectorAll(".leaflet-popup-close-button").forEach((el) => el.click());
    try {
      window.__ttMap?.closePopup();
    } catch (_) {
      // ignore
    }
    const sheet = document.getElementById("mobileControlsSheet");
    if (sheet) {
      sheet.hidden = true;
      sheet.classList.remove("open", "is-open");
    }
  });
  await sleep(150);
}

/** Wait until the journey route panes contain drawn legs. */
async function waitForRoute(page, { minPaths = 4, maxMs = 12000 } = {}) {
  try {
    await page.waitForFunction(
      (need) => {
        const paths = [...document.querySelectorAll(".leaflet-routeLine-pane path")];
        if (paths.length < need) return false;
        const boxes = paths
          .map((path) => path.getBoundingClientRect())
          .filter((box) => box.width > 8 || box.height > 8);
        if (boxes.length < need) return false;
        const left = Math.min(...boxes.map((box) => box.left));
        const right = Math.max(...boxes.map((box) => box.right));
        const top = Math.min(...boxes.map((box) => box.top));
        const bottom = Math.max(...boxes.map((box) => box.bottom));
        return right - left > 80 && bottom - top > 40;
      },
      minPaths,
      { timeout: maxMs }
    );
    return true;
  } catch {
    return false;
  }
}

async function setLayer(page, tracker, chipId, wantOn, label) {
  const chip = page.locator(`#${chipId}`);
  await chip.waitFor({ state: "attached", timeout: 10000 });
  const active = (await chip.getAttribute("data-active")) === "true";
  if (active !== wantOn) {
    await tracker.click(page, chip, label);
  } else {
    tracker.mark(`${label} (already ${wantOn ? "on" : "off"})`);
    await sleep(350);
  }
}

async function collapsePanel(page) {
  await page.evaluate(() => {
    const panel = document.getElementById("itineraryPanel");
    if (panel && !panel.classList.contains("collapsed")) {
      document.getElementById("collapsePanelButton")?.click();
    }
  });
  await sleep(350);
}

async function openJourneysOverlay(page, tracker, profile) {
  // Close leftover sheets that can swallow clicks
  await page.evaluate(() => {
    document.querySelectorAll(
      "[data-country-close], [data-place-story-close], [data-hike-story-close], [data-mobile-sheet-close]"
    ).forEach((el) => el.click());
  });
  await sleep(100);

  if (profile.isMobile) {
    await tracker.click(page, '#mobileBottomNav [data-nav="journeys"]', "Open journeys", {
      prePause: 200,
      postPause: 200,
      timeout: 5000,
    });
  } else {
    await tracker.click(page, "#openJourneysMenuButton", "Open journeys", {
      prePause: 200,
      postPause: 200,
      timeout: 5000,
    });
  }

  let visible = await page.evaluate(() => {
    const el = document.getElementById("tripOverlay");
    return Boolean(el && el.classList.contains("open"));
  });
  if (!visible) {
    // Active journey makes the button deselect first — second click opens library
    if (!profile.isMobile) {
      await tracker.click(page, "#openJourneysMenuButton", "Open journeys library", {
        prePause: 150,
        postPause: 150,
        timeout: 4000,
      });
    } else {
      await page.locator('#mobileBottomNav [data-nav="journeys"]').click({ force: true }).catch(() => {});
      await sleep(200);
    }
    visible = await page.evaluate(() => {
      const el = document.getElementById("tripOverlay");
      return Boolean(el && el.classList.contains("open"));
    });
  }
  if (!visible) {
    await page.evaluate(() => {
      const overlay = document.getElementById("tripOverlay");
      if (overlay) {
        overlay.classList.remove("hidden");
        overlay.classList.add("open");
      }
    });
    tracker.mark("Force-open journeys overlay");
  }
  await page.locator("#openJourneyBuilderBtn").waitFor({ state: "attached", timeout: 3000 }).catch(() => {});
  await sleep(150);
}

async function addBuilderStop(page, tracker, stop) {
  const input = page.locator("#builderSearchInput").first();
  await input.scrollIntoViewIfNeeded().catch(() => {});
  await input.click({ force: true }).catch(() => {});
  await input.fill("");
  // Type first 3 chars slowly, then fill rest for pace
  const q = stop.query;
  if (q.length > 3) {
    await input.type(q.slice(0, 3), { delay: 40 });
    await input.fill(q);
    await input.evaluate((el) => el.dispatchEvent(new Event("input", { bubbles: true })));
  } else {
    await input.type(q, { delay: 40 });
  }
  await sleep(450);
  const option = page
    .locator("#builderSearchResults .city-search__option")
    .filter({ hasText: new RegExp(stop.name, "i") })
    .first();
  await option.waitFor({ state: "visible", timeout: 12000 });
  await tracker.click(page, option, `Add stop: ${stop.name}`);
  await sleep(400);
}

async function setBuilderModes(page, tracker) {
  const modes = TRIP_STOPS.map((s) => s.mode).filter(Boolean);
  for (let i = 0; i < modes.length; i++) {
    const index = i + 1;
    const select = page.locator(`select[data-stop-mode="${index}"]`);
    if (!(await select.count())) continue;
    await select.scrollIntoViewIfNeeded().catch(() => {});
    await sleep(400);
    const box = await select.boundingBox();
    if (box) {
      tracker.clicks.push({
        t: tracker.elapsed(),
        x: Math.round((box.x + box.width / 2) * tracker.scale),
        y: Math.round((box.y + box.height / 2) * tracker.scale),
        label: `Set leg to ${modes[i]}`,
      });
    } else {
      tracker.mark(`Set leg to ${modes[i]}`);
    }
    await select.selectOption(modes[i]);
    await sleep(350);
  }
}

async function fillBuilderMeta(page, tracker) {
  const meta = page.locator("#builderMeta");
  if (await meta.count()) {
    const open = await meta.evaluate((el) => el.open);
    if (!open) {
      await tracker.click(page, "#builderMeta > summary", "Open journey details", {
        prePause: 200,
        postPause: 150,
      });
    }
  }
  // Fill quickly — visible but not a typing marathon
  for (const [sel, val] of [
    ["#builderTitle", DEMO_META.title],
    ["#builderDescription", DEMO_META.description],
    ["#builderDays", DEMO_META.days],
    ["#builderRegion", DEMO_META.region],
    ["#builderAuthor", DEMO_META.author],
  ]) {
    await page.locator(sel).fill(val);
    await sleep(120);
  }
  tracker.mark("Filled journey details (Alex Demo)");
}

/**
 * Full walkthrough. Skips any step that fails soft-checks; records skips.
 */
async function runWalkthrough(page, profile, openingCode) {
  const tracker = makeClickTracker(profile);
  const skipped = [];
  const notes = [];

  // ——— 1. Opening: finished multi-day route ———
  await page.goto(`${BASE_URL}/?journey=${encodeURIComponent(openingCode)}`, {
    waitUntil: "domcontentloaded",
    timeout: 60000,
  });
  await preparePage(page);
  await waitForMap(page);
  // Switch basemap immediately so early video frames aren't MapLibre-blank
  await page.evaluate(() => {
    const drawer = document.getElementById("mapControlsDrawer");
    if (drawer) drawer.open = true;
    document.querySelector('button[data-basemap="satellite"]')?.click();
  });
  await page.waitForFunction(
    () => {
      const title = document.getElementById("tripTitle")?.textContent || "";
      return /Atlantic to Adriatic|Adriatic/i.test(title);
    },
    null,
    { timeout: 25000 }
  );
  await page.locator("#mapHintDismiss").click({ force: true }).catch(() => {});
  const openTiles = await ensureRasterBasemap(page);
  notes.push(`Opening raster tiles: ${openTiles}`);
  if (!profile.isMobile) await collapsePanel(page);
  else {
    await page.locator('#mobileBottomNav [data-nav="map"]').click({ force: true }).catch(() => {});
    await page.locator("#collapsePanelButton").click({ force: true }).catch(() => {});
  }
  await fitRoute(page, profile);
  await dismissMapChrome(page);
  const openingRoute = await waitForRoute(page, { minPaths: 4, maxMs: 14000 });
  if (!openingRoute) notes.push("Opening route legs did not finish drawing");
  await waitForTiles(page, { minMs: 800, maxMs: 12000, minTiles: 8 });
  tracker.mark("Opening: finished Atlantic-to-Adriatic route across Europe");
  await sleep(profile.isMobile ? 2800 : 3400);

  // ——— 2. Europe overview — catalog density ———
  await page.goto(`${BASE_URL}/`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await preparePage(page);
  await waitForMap(page);
  await dismissWelcome(page, tracker);
  await page.locator("#mapHintDismiss").click({ force: true }).catch(() => {});
  await ensureRasterBasemap(page);
  await flyTo(page, EUROPE.center, EUROPE.zoom, 0.85);
  tracker.mark("Europe overview — catalog density");
  await sleep(600);

  await openMapControls(page, tracker, profile);
  await setLayer(page, tracker, "exploreCitiesChip", false, "Hide cities");
  await setLayer(page, tracker, "exploreHikesChip", false, "Hide trails");
  await setLayer(page, tracker, "exploreParksChip", false, "Hide parks");
  await setLayer(page, tracker, "explorePoisChip", false, "Hide landmarks");
  await sleep(120);
  await setLayer(page, tracker, "exploreCitiesChip", true, "Show cities layer");
  await sleep(profile.isMobile ? 280 : 400);
  await setLayer(page, tracker, "exploreHikesChip", true, "Show hiking trails layer");
  await sleep(profile.isMobile ? 250 : 350);
  await setLayer(page, tracker, "exploreParksChip", true, "Show national parks layer");
  await sleep(profile.isMobile ? 250 : 350);
  await setLayer(page, tracker, "explorePoisChip", true, "Show points of interest layer");
  await sleep(profile.isMobile ? 300 : 400);
  await closeMapControls(page, profile);
  await flyTo(page, DENSE_VIEW.center, DENSE_VIEW.zoom, 0.85);
  tracker.mark("Zoom in — cities, parks, trails, landmarks together");
  await sleep(500);

  // ——— 3–4. Search + city details + country dossier (hard-capped) ———
  await page.evaluate(() => {
    const sheet = document.getElementById("mobileControlsSheet");
    if (sheet) {
      sheet.hidden = true;
      sheet.classList.remove("open", "is-open");
    }
    document.querySelectorAll("[data-mobile-sheet-close]").forEach((el) => el.click());
  });
  const searchBudgetMs = profile.isMobile ? 18000 : 28000;
  const searchStarted = Date.now();
  try {
    if (profile.isMobile) {
      const iconBtn = page.locator("#citySearchIconButton");
      if (await iconBtn.isVisible().catch(() => false)) {
        await tracker.click(page, iconBtn, "Open search", { prePause: 150, postPause: 150, timeout: 4000 });
      }
    }
    await humanType(page, "#citySearchInput", "Barcelona", { delay: profile.isMobile ? 20 : 28 });
    await sleep(profile.isMobile ? 350 : 500);
    const cityOpt = page.locator("#citySearchResults .city-search__option").filter({ hasText: /Barcelona/i }).first();
    await cityOpt.waitFor({ state: "visible", timeout: 4000 });
    await tracker.click(page, cityOpt, "Open Barcelona city details", {
      prePause: 180,
      postPause: 180,
      timeout: 5000,
    });
    await waitForTiles(page, { minMs: 250, maxMs: 6000, minTiles: 4 });
    await sleep(profile.isMobile ? 1400 : 1600);
    await dismissMapChrome(page);
    tracker.mark("Close city details");
    await sleep(200);

    if (Date.now() - searchStarted < searchBudgetMs - 5000) {
      await humanType(page, "#citySearchInput", "Spain", { delay: profile.isMobile ? 20 : 28 });
      await sleep(profile.isMobile ? 300 : 450);
      const countryOpt = page
        .locator("#citySearchResults .city-search__option")
        .filter({ hasText: /COUNTRY|Country/i })
        .first();
      await countryOpt.waitFor({ state: "visible", timeout: 4000 });
      await tracker.click(page, countryOpt, "Open Spain country dossier", {
        prePause: 180,
        postPause: 180,
        timeout: 5000,
      });
      await waitForTiles(page, { minMs: 250, maxMs: 6000, minTiles: 4 });
      await sleep(profile.isMobile ? 1400 : 1600);
      const dossierOk = await page.evaluate(() => {
        const el = document.getElementById("countryDossier");
        return Boolean(el && !el.hidden && el.classList.contains("is-open"));
      });
      if (!dossierOk) skipped.push("Country dossier did not open for Spain");
      await dismissMapChrome(page);
      tracker.mark("Close country dossier");
      await sleep(200);
    } else {
      skipped.push("Skipped country dossier to keep pacing");
    }
  } catch (err) {
    skipped.push(`Search/city/country skipped: ${err.message}`);
    await dismissMapChrome(page);
  }

  // Clear search
  await page.locator("#citySearchClear").click({ force: true }).catch(() => {});
  await page.evaluate(() => {
    const input = document.getElementById("citySearchInput");
    if (input) {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });

  // ——— 5. Build multi-country trip (park + hike) ———
  await dismissMapChrome(page);
  await openJourneysOverlay(page, tracker, profile);
  await tracker.click(page, "#openJourneyBuilderBtn", "Open journey builder", {
    prePause: 250,
    postPause: 200,
  });
  await sleep(300);
  let builderOpen = await page.evaluate(() => {
    const el = document.getElementById("journeyBuilder");
    return Boolean(el && !el.hidden && el.classList.contains("is-open"));
  });
  if (!builderOpen) {
    await page.locator("#openJourneyBuilderBtn").evaluate((el) => el.click());
    await sleep(350);
    builderOpen = await page.evaluate(() => {
      const el = document.getElementById("journeyBuilder");
      if (!el) return false;
      el.hidden = false;
      el.classList.add("is-open");
      document.body.classList.add("journey-builder-open");
      return true;
    });
    if (builderOpen) tracker.mark("Journey builder opened (fallback)");
    else skipped.push("Journey builder failed to open");
  }
  await sleep(200);

  await dismissMapChrome(page);
  await fillBuilderMeta(page, tracker);
  await fitRoute(page, profile, { sheetOpen: true });

  for (const stop of TRIP_STOPS) {
    try {
      await addBuilderStop(page, tracker, stop);
    } catch (err) {
      skipped.push(`Could not add stop ${stop.name}: ${err.message}`);
    }
  }
  await setBuilderModes(page, tracker);
  await sleep(500);

  await page.locator("#builderMint").scrollIntoViewIfNeeded().catch(() => {});
  const mintDisabled = await page.locator("#builderMint").isDisabled().catch(() => true);
  if (mintDisabled) {
    skipped.push("Mint button disabled — not enough stops");
  } else {
    await tracker.click(page, "#builderMint", "Create shareable journey code");
    await page.locator("#builderResult:not([hidden]) #builderResultCode").waitFor({ timeout: 15000 });
    await sleep(800);
  }

  const mintedCode = ((await page.locator("#builderResultCode").textContent().catch(() => "")) || "").trim();
  if (!mintedCode || mintedCode === "—" || mintedCode === "USE LINK") {
    skipped.push(`Share code mint incomplete (got "${mintedCode}")`);
    notes.push("Will fall back to opening-code for reopen step if needed");
  } else {
    tracker.mark(`Share code ready: ${mintedCode}`);
    await page.locator("#builderResult").scrollIntoViewIfNeeded().catch(() => {});
    await page.evaluate(() => {
      document.getElementById("builderResult")?.scrollIntoView({ block: "center", inline: "nearest" });
    });
    await sleep(1100);
  }

  // ——— 6. Open journey → route on map ———
  const openBtn = page.locator("#builderResultOpen");
  if (await openBtn.isVisible().catch(() => false)) {
    await dismissMapChrome(page);
    await tracker.click(page, openBtn, "Open shared journey on the map");
    await page.waitForFunction(
      () => /Atlantic to Adriatic|Adriatic/i.test(document.getElementById("tripTitle")?.textContent || ""),
      null,
      { timeout: 20000 }
    ).catch(() => {});
    await ensureRasterBasemap(page);
    await dismissMapChrome(page);
    const openedRoute = await waitForRoute(page, { minPaths: 4, maxMs: 14000 });
    if (!openedRoute) notes.push("Opened journey route legs did not finish drawing");
    tracker.mark("Route with fly / train / drive / hike legs");
    if (!profile.isMobile) {
      await page.locator('.hud-nav-item[data-view="map"]').click({ force: true }).catch(() => {});
      await collapsePanel(page);
    } else {
      await page.locator('#mobileBottomNav [data-nav="map"]').click({ force: true }).catch(() => {});
      await page.locator("#collapsePanelButton").click({ force: true }).catch(() => {});
    }
    await fitRoute(page, profile);
    await sleep(900);
  } else {
    skipped.push("Open minted journey button not available");
  }

  // ——— 7. Day-by-day / story itinerary ———
  if (profile.isMobile) {
    const collapseBtn = page.locator("#collapsePanelButton");
    if (await collapseBtn.isVisible().catch(() => false)) {
      await tracker.click(page, collapseBtn, "Show day-by-day itinerary");
      await sleep(900);
    } else {
      skipped.push("Mobile itinerary panel toggle not visible");
    }
  } else {
    const storyTab = page.locator('.hud-nav-item[data-view="story"]');
    const disabled = await storyTab.getAttribute("aria-disabled").catch(() => null);
    if (disabled === "true") {
      skipped.push("Story tab disabled — itinerary view unavailable");
    } else {
      await tracker.click(page, storyTab, "Show day-by-day itinerary");
      await sleep(900);
    }
  }

  // ——— 8. Plan together: reopen via share code ———
  const codeForReopen = mintedCode && mintedCode !== "—" && mintedCode !== "USE LINK" ? mintedCode : openingCode;
  await openJourneysOverlay(page, tracker, profile);
  await humanType(page, "#journeyCodeInput", codeForReopen, { delay: 65 });
  tracker.mark(`Enter share code ${codeForReopen}`);
  await sleep(600);
  // Submit form
  const submit = page.locator("#journeyCodeForm button[type=\"submit\"]");
  if (await submit.count()) {
    await tracker.click(page, submit, "Open journey from share code");
  } else {
    await page.locator("#journeyCodeForm").evaluate((form) => form.requestSubmit());
    tracker.mark("Submit share code form");
  }
  await page
    .waitForFunction(
      () => /Atlantic to Adriatic|Adriatic/i.test(document.getElementById("tripTitle")?.textContent || ""),
      null,
      { timeout: 20000 }
    )
    .catch(() => {});
  // Collapse immediately so the reopened route is on the map, not under the sheet.
  if (!profile.isMobile) {
    await page.locator('.hud-nav-item[data-view="map"]').click({ force: true }).catch(() => {});
    await collapsePanel(page);
  } else {
    await page.locator('#mobileBottomNav [data-nav="map"]').click({ force: true }).catch(() => {});
    await page.evaluate(() => {
      const panel = document.getElementById("itineraryPanel");
      panel?.classList.remove("is-expanded");
      panel?.classList.add("is-peek");
    });
    await page.locator("#collapsePanelButton").click({ force: true }).catch(() => {});
  }
  await ensureRasterBasemap(page);
  await dismissMapChrome(page);
  await fitRoute(page, profile);
  const endRoute = await waitForRoute(page, { minPaths: 4, maxMs: 14000 });
  if (!endRoute) notes.push("Reopened journey route legs did not finish drawing");
  await waitForTiles(page, { minMs: 400, maxMs: 10000, minTiles: 6 });
  tracker.mark("End on full shared Europe route — plan together");
  await sleep(2800);

  return {
    clicks: tracker.clicks,
    duration: tracker.elapsed(),
    mintedCode,
    codeForReopen,
    skipped,
    notes,
  };
}

async function convertWebmToMp4(webmPath, mp4Path, { targetWidth, targetHeight } = {}) {
  // Probe input size; upscale only if recorded at CSS viewport.
  let iw = 0;
  let ih = 0;
  try {
    const probe = execFileSync(
      "ffprobe",
      ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=s=x:p=0", webmPath],
      { encoding: "utf8" }
    ).trim();
    const [w, h] = probe.split("x").map(Number);
    iw = w;
    ih = h;
  } catch {
    // fall through
  }

  const args = ["-y", "-i", webmPath];
  const tw = targetWidth || (iw === 1600 ? 3200 : iw === 430 ? 860 : 0);
  const th = targetHeight || (ih === 1000 ? 2000 : ih === 932 ? 1864 : 0);
  if (tw && th && (iw !== tw || ih !== th)) {
    args.push("-vf", `scale=${tw}:${th}:flags=lanczos`);
  }
  args.push("-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-r", "30", mp4Path);
  execFileSync("ffmpeg", args, { stdio: "inherit" });
}

/**
 * Mild speed-up only (≤1.3×). Prefer cutting waits in the script over compressing.
 * Returns { durationSec, timeCompressionFactor, timeCompressedFromSec }.
 */
function maybeTimeCompress(mp4Path, { maxSec = 80, maxFactor = 1.3 } = {}) {
  const dur = Number(
    execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", mp4Path],
      { encoding: "utf8" }
    ).trim()
  );
  if (!(dur > maxSec)) {
    return { durationSec: Number(dur.toFixed(2)), timeCompressionFactor: 1, timeCompressedFromSec: null };
  }
  const factor = Math.min(maxFactor, dur / maxSec);
  if (factor <= 1.01) {
    return { durationSec: Number(dur.toFixed(2)), timeCompressionFactor: 1, timeCompressedFromSec: null };
  }
  const tmp = mp4Path.replace(/\.mp4$/, ".speed.mp4");
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-i",
      mp4Path,
      "-filter:v",
      `setpts=PTS/${factor.toFixed(6)}`,
      "-an",
      "-c:v",
      "libx264",
      "-crf",
      "18",
      "-pix_fmt",
      "yuv420p",
      "-r",
      "30",
      tmp,
    ],
    { stdio: "inherit" }
  );
  fs.renameSync(tmp, mp4Path);
  const newDur = Number(
    execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", mp4Path],
      { encoding: "utf8" }
    ).trim()
  );
  return {
    durationSec: Number(newDur.toFixed(2)),
    timeCompressionFactor: Number(factor.toFixed(3)),
    timeCompressedFromSec: Number(dur.toFixed(2)),
  };
}

/**
 * Score the map band of a check frame. A real basemap has colour variance and
 * is not a near-white sheet. Markers/route add saturated pixels that UI chrome
 * alone does not.
 */
function scoreMapBand(pngPath, profileName) {
  const raw = execFileSync(
    "ffmpeg",
    ["-y", "-i", pngPath, "-vf", "scale=200:-1,format=rgb24", "-f", "rawvideo", "pipe:1"],
    { stdio: ["ignore", "pipe", "pipe"] }
  );
  const width = 200;
  const height = Math.round(raw.length / (width * 3));
  const portrait = profileName === "portrait";
  const x0 = 0;
  const x1 = portrait ? width : Math.round(width * 0.62);
  const y0 = Math.round(height * (portrait ? 0.08 : 0.06));
  const y1 = Math.round(height * (portrait ? 0.46 : 0.94));

  let n = 0;
  let sum = 0;
  let sumSq = 0;
  let white = 0;
  let chroma = 0;
  const buckets = new Set();
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 3;
      const r = raw[i];
      const g = raw[i + 1];
      const b = raw[i + 2];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      n++;
      sum += lum;
      sumSq += lum * lum;
      if (r > 228 && g > 228 && b > 228) white++;
      if (max - min > 28) chroma++;
      buckets.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
    }
  }
  const mean = sum / n;
  const std = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
  const whiteFrac = white / n;
  const chromaFrac = chroma / n;
  // Sharp satellite frames land well above 140 colour buckets. A blurred strip
  // behind a full-screen sheet, or a near-white panel, falls below these cuts.
  const ok = std >= 22 && whiteFrac < 0.35 && chromaFrac >= 0.08 && buckets.size >= 140;
  return {
    ok,
    std: Number(std.toFixed(1)),
    whiteFrac: Number(whiteFrac.toFixed(3)),
    chromaFrac: Number(chromaFrac.toFixed(3)),
    colorBuckets: buckets.size,
    band: { x0, x1, y0, y1, width, height },
  };
}

/**
 * Pull check frames and fail if the map band is blank, blurred into a wash,
 * or covered by a panel. Returns list of per-timestamp scores.
 */
function verifyVideoFrames(mp4Path, profileName, timestamps = [2, 10, 20, 30, 40, 50, 60]) {
  const outDir = path.join(OUT_DIR, "check-frames");
  fs.mkdirSync(outDir, { recursive: true });
  const results = [];
  let dur = 999;
  try {
    dur = Number(
      execFileSync(
        "ffprobe",
        ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", mp4Path],
        { encoding: "utf8" }
      ).trim()
    );
  } catch {
    // ignore
  }
  for (const t of timestamps) {
    if (t >= dur - 0.4) {
      results.push({ t, file: null, ok: false, reason: `timestamp ${t}s is past video duration ${dur.toFixed(2)}s` });
      continue;
    }
    const file = path.join(outDir, `${profileName}-t${String(t).padStart(2, "0")}.png`);
    execFileSync(
      "ffmpeg",
      ["-y", "-ss", String(t), "-i", mp4Path, "-frames:v", "1", "-update", "1", file],
      { stdio: "pipe" }
    );
    const artifact = path.join("/opt/cursor/artifacts", `check-${profileName}-t${String(t).padStart(2, "0")}.png`);
    try {
      fs.copyFileSync(file, artifact);
    } catch {
      // optional
    }
    const score = scoreMapBand(file, profileName);
    results.push({
      t,
      file: path.basename(file),
      artifact: path.basename(artifact),
      ...score,
    });
  }
  const bad = results.filter((r) => !r.ok);
  if (bad.length) {
    throw new Error(
      `Video ${path.basename(mp4Path)} failed map-frame checks at t=[${bad.map((b) => b.t).join(",")}]: ${JSON.stringify(bad)}`
    );
  }
  return results;
}

async function recordProfile(profile, openingCode) {
  const videoDir = path.join(OUT_DIR, `.playwright-${profile.name}`);
  fs.rmSync(videoDir, { recursive: true, force: true });
  fs.mkdirSync(videoDir, { recursive: true });

  const browser = await chromium.launch({
    headless: true,
    args: [
      "--autoplay-policy=no-user-gesture-required",
      "--use-gl=angle",
      "--use-angle=swiftshader-webgl",
    ],
  });

  const targetVideo = {
    width: profile.viewport.width * profile.deviceScaleFactor,
    height: profile.viewport.height * profile.deviceScaleFactor,
  };

  const context = await browser.newContext({
    viewport: profile.viewport,
    deviceScaleFactor: profile.deviceScaleFactor,
    isMobile: Boolean(profile.isMobile),
    hasTouch: Boolean(profile.hasTouch),
    // Record at CSS viewport; Playwright letterboxes when size ≠ viewport, which
    // left the map as a tiny corner on a grey 3200×2000 canvas. Upscale in ffmpeg.
    recordVideo: {
      dir: videoDir,
      size: profile.viewport,
    },
    reducedMotion: "no-preference",
  });

  await context.addInitScript(installMapHook());
  await context.addInitScript(() => {
    const apply = () => {
      document.documentElement.style.height = "100%";
      document.documentElement.style.width = "100%";
      if (document.body) {
        document.body.style.height = "100%";
        document.body.style.width = "100%";
        document.body.style.margin = "0";
      }
    };
    document.addEventListener("DOMContentLoaded", apply);
  });

  const page = await context.newPage();
  let result;
  try {
    result = await runWalkthrough(page, profile, openingCode);
  } finally {
    await page.close();
    await context.close();
    await browser.close();
  }

  const videos = fs.readdirSync(videoDir).filter((f) => f.endsWith(".webm"));
  if (!videos.length) throw new Error(`No Playwright video for ${profile.name}`);
  const webmPath = path.join(videoDir, videos[0]);
  const mp4Path = path.join(OUT_DIR, `raw-${profile.name}.mp4`);
  convertWebmToMp4(webmPath, mp4Path, {
    targetWidth: targetVideo.width,
    targetHeight: targetVideo.height,
  });

  const compress = maybeTimeCompress(mp4Path, { maxSec: 80, maxFactor: 1.3 });
  let clicks = result.clicks;
  if (compress.timeCompressionFactor > 1.01) {
    clicks = clicks.map((c) => ({
      ...c,
      t: Number((c.t / compress.timeCompressionFactor).toFixed(2)),
    }));
  }

  const clicksPath = path.join(OUT_DIR, `clicks-${profile.name}.json`);
  fs.writeFileSync(
    clicksPath,
    JSON.stringify(
      {
        profile: profile.name,
        viewport: profile.viewport,
        deviceScaleFactor: profile.deviceScaleFactor,
        videoPixels: targetVideo,
        durationSec: compress.durationSec,
        mintedCode: result.mintedCode,
        clicks,
        ...(compress.timeCompressedFromSec
          ? {
              timeCompressedFromSec: compress.timeCompressedFromSec,
              timeCompressionFactor: compress.timeCompressionFactor,
            }
          : { timeCompressionFactor: 1 }),
      },
      null,
      2
    )
  );

  const checkFrames = verifyVideoFrames(mp4Path, profile.name);

  const stat = fs.statSync(mp4Path);
  let mediaSize = { width: targetVideo.width, height: targetVideo.height };
  try {
    const wh = execFileSync(
      "ffprobe",
      ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=s=x:p=0", mp4Path],
      { encoding: "utf8" }
    ).trim();
    const [w, h] = wh.split("x").map(Number);
    mediaSize = { width: w, height: h };
  } catch {
    // keep target
  }

  fs.rmSync(videoDir, { recursive: true, force: true });
  try {
    fs.copyFileSync(mp4Path, path.join("/opt/cursor/artifacts", path.basename(mp4Path)));
  } catch {
    // optional
  }

  return {
    profile: profile.name,
    mp4: path.basename(mp4Path),
    clicksFile: path.basename(clicksPath),
    bytes: stat.size,
    durationSec: compress.durationSec,
    videoSize: mediaSize,
    clickCount: clicks.length,
    mintedCode: result.mintedCode,
    skipped: result.skipped,
    notes: result.notes,
    timeCompressionFactor: compress.timeCompressionFactor,
    timeCompressedFromSec: compress.timeCompressedFromSec,
    checkFrames,
  };
}

async function waitForServer(url = BASE_URL) {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 304) return;
    } catch {
      // retry
    }
    await sleep(500);
  }
  throw new Error(`Server not reachable at ${url}`);
}

async function captureFinishedRouteStills(openingCode) {
  const browser = await chromium.launch({
    headless: true,
    args: ["--use-gl=angle", "--use-angle=swiftshader-webgl"],
  });
  const results = [];
  for (const profile of [PROFILES.landscape, PROFILES.portrait]) {
    const context = await browser.newContext({
      viewport: profile.viewport,
      deviceScaleFactor: profile.deviceScaleFactor,
      isMobile: Boolean(profile.isMobile),
      hasTouch: Boolean(profile.hasTouch),
    });
    await context.addInitScript(installMapHook());
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/?journey=${encodeURIComponent(openingCode)}`, {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
    await preparePage(page);
    await waitForMap(page);
    await page.waitForFunction(
      () => /Atlantic to Adriatic|Adriatic/i.test(document.getElementById("tripTitle")?.textContent || ""),
      null,
      { timeout: 25000 }
    );
    await page.locator("#mapHintDismiss").click({ force: true }).catch(() => {});
    const tiles = await ensureRasterBasemap(page, { minTiles: 8 });
    await page.evaluate(() => {
      document.getElementById("collapsePanelButton")?.click();
      document.querySelector('.hud-nav-item[data-view="map"]')?.click();
      document.querySelector('#mobileBottomNav [data-nav="map"]')?.click();
    });
    await sleep(400);
    if (profile.isMobile) {
      await page.locator("#collapsePanelButton").click({ force: true }).catch(() => {});
      await sleep(300);
    }
    await fitRoute(page, profile);
    await dismissMapChrome(page);
    const routeReady = await waitForRoute(page, { minPaths: 4, maxMs: 14000 });
    if (!routeReady) {
      throw new Error(`Still ${profile.name} route legs did not draw`);
    }
    await waitForTiles(page, { minMs: 900, maxMs: 12000, minTiles: 8 });
    const finalTiles = await countLoadedTiles(page);
    const out = path.join(OUT_DIR, `still-${profile.name}.png`);
    await page.screenshot({ path: out, type: "png" });
    results.push({
      file: path.basename(out),
      bytes: fs.statSync(out).size,
      profile: profile.name,
      rasterTiles: Math.max(tiles, finalTiles),
    });
    try {
      fs.copyFileSync(out, path.join("/opt/cursor/artifacts", path.basename(out)));
    } catch {
      // optional
    }
    await context.close();
  }
  await browser.close();
  return results;
}

/**
 * Production-only PWA check (SW is unregistered in Vite DEV).
 * Records a short portrait clip if the offline shell responds.
 */
async function recordPwaClip(previewUrl = process.env.TT_PREVIEW_URL || "http://127.0.0.1:4173") {
  const pwaReport = {
    previewUrl,
    serviceWorkerRegistersInDev: false,
    serviceWorkerRegistersInProduction: null,
    offlineShellWorks: false,
    manifestPresent: false,
    installableSignals: {},
    recorded: false,
    skippedReason: null,
  };

  try {
    await waitForServer(previewUrl);
  } catch {
    pwaReport.skippedReason = `Preview server not reachable at ${previewUrl}`;
    return pwaReport;
  }

  const videoDir = path.join(OUT_DIR, ".playwright-pwa");
  fs.rmSync(videoDir, { recursive: true, force: true });
  fs.mkdirSync(videoDir, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: PROFILES.portrait.viewport,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    serviceWorkers: "allow",
    recordVideo: { dir: videoDir, size: PROFILES.portrait.viewport },
  });
  const page = await context.newPage();
  try {
    await page.goto(previewUrl, { waitUntil: "networkidle", timeout: 60000 });
    await preparePage(page);
    await sleep(2000);

    // Dismiss welcome if present so the map/shell is visible
    const welcomeOpen = await page.evaluate(() =>
      document.getElementById("welcomeOverlay")?.classList.contains("open")
    );
    if (welcomeOpen) {
      await page.locator("#welcomeExploreBtn").evaluate((el) => el.click()).catch(() => {});
      await sleep(600);
    }
    await page.locator("#mapHintDismiss").click({ force: true }).catch(() => {});

    const regs = await page.evaluate(async () => {
      const list = await navigator.serviceWorker.getRegistrations();
      return {
        count: list.length,
        active: !!list[0]?.active,
        controller: !!navigator.serviceWorker.controller,
        script: list[0]?.active?.scriptURL || null,
      };
    });
    pwaReport.serviceWorkerRegistersInProduction = regs.count > 0 && regs.active;

    const manifestLink = await page.locator('link[rel="manifest"]').getAttribute("href");
    if (manifestLink) {
      const manifest = await page.evaluate(async (href) => {
        const res = await fetch(href);
        return res.json();
      }, new URL(manifestLink, previewUrl).href);
      pwaReport.manifestPresent = true;
      pwaReport.installableSignals = {
        name: manifest.name,
        short_name: manifest.short_name,
        display: manifest.display,
        start_url: manifest.start_url,
        icons: (manifest.icons || []).map((i) => ({ src: i.src, type: i.type, sizes: i.sizes })),
        theme_color: manifest.theme_color,
      };
    }

    // Reload so SW controls the page, then go offline and reopen shell
    await page.reload({ waitUntil: "networkidle" });
    await sleep(900);
    await context.setOffline(true);
    const offlineNav = await page
      .goto(previewUrl, { waitUntil: "domcontentloaded", timeout: 15000 })
      .then(async (resp) => ({
        ok: true,
        status: resp?.status() || 0,
        title: await page.title(),
      }))
      .catch((err) => ({ ok: false, error: err.message }));
    pwaReport.offlineShellWorks = Boolean(offlineNav.ok && offlineNav.status === 200);

    if (!pwaReport.offlineShellWorks) {
      pwaReport.skippedReason = `Offline navigation failed: ${JSON.stringify(offlineNav)}`;
      await context.setOffline(false);
      return pwaReport;
    }

    // Hold on the offline shell for the clip (total ~6–7s of intentional offline view)
    await sleep(1800);
    await page.evaluate(() => { document.title = "Trailthread — Offline shell"; }).catch(() => {});
    await sleep(2200);
    await context.setOffline(false);
    pwaReport.recorded = true;
  } finally {
    await page.close();
    await context.close();
    await browser.close();
  }

  if (pwaReport.recorded) {
    const videos = fs.readdirSync(videoDir).filter((f) => f.endsWith(".webm"));
    if (videos.length) {
      const webmPath = path.join(videoDir, videos[0]);
      const mp4Path = path.join(OUT_DIR, "extra-pwa.mp4");
      convertWebmToMp4(webmPath, mp4Path, { targetWidth: 860, targetHeight: 1864 });
      // Keep PWA clip in the 5–8s band
      const dur = Number(
        execFileSync(
          "ffprobe",
          ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", mp4Path],
          { encoding: "utf8" }
        ).trim()
      );
      if (dur > 8.2) {
        const trim = mp4Path.replace(/\.mp4$/, ".trim.mp4");
        execFileSync(
          "ffmpeg",
          ["-y", "-i", mp4Path, "-t", "7.2", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-r", "30", trim],
          { stdio: "inherit" }
        );
        fs.renameSync(trim, mp4Path);
      }
      const stat = fs.statSync(mp4Path);
      let durationSec = null;
      try {
        durationSec = Number(
          Number(
            execFileSync(
              "ffprobe",
              ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", mp4Path],
              { encoding: "utf8" }
            ).trim()
          ).toFixed(2)
        );
      } catch {
        // ignore
      }
      pwaReport.file = "extra-pwa.mp4";
      pwaReport.bytes = stat.size;
      pwaReport.durationSec = durationSec;
      try {
        fs.copyFileSync(mp4Path, path.join("/opt/cursor/artifacts", "extra-pwa.mp4"));
      } catch {
        // optional
      }
    }
  }
  fs.rmSync(videoDir, { recursive: true, force: true });
  return pwaReport;
}

function buildInfrastructureReport(pwaReport) {
  return {
    hosting: {
      platform: "Vercel",
      evidence: ["vercel.json framework=vite", "api/*.js serverless handlers", "rewrites for /api/*"],
      build: "npm run build → dist/",
      runtimeApis: [
        "api/cities.js",
        "api/hikes.js",
        "api/parks.js",
        "api/poi.js",
        "api/country.js",
        "api/journeys.js",
      ],
      localDev: "Vite middleware plugins under server/ share api/_lib/handlers with production",
    },
    dataStorage: {
      catalogs: "SQLite files under Trip/*/ loaded with sql.js (WASM) in api/_lib/sql-shared.js",
      journeyCodesProduction:
        "Upstash Redis via @upstash/redis when KV_REST_API_URL/TOKEN or UPSTASH_REDIS_REST_* are set (api/_lib/handlers/journeys.js)",
      journeyCodesDev: "JSON files under Trip/shared-journeys/ when Redis env vars are absent",
    },
    pwa: {
      manifest: "manifest.webmanifest linked from index.html (name, short_name, display=standalone, start_url=/?source=pwa, SVG icon)",
      serviceWorkerFile: "service-worker.js — precaches app shell; stale-while-revalidate for GET /api and Trip assets; cache-first photos; network-only non-GET",
      registersInProduction: pwaReport.serviceWorkerRegistersInProduction,
      registersInDev: false,
      devNote: "app.js registerServiceWorker() unregisters all SWs when import.meta.env.DEV is true",
      offlineShellWorks: pwaReport.offlineShellWorks,
      installableSignals: pwaReport.installableSignals,
      testedAgainst: pwaReport.previewUrl,
      clip: pwaReport.recorded ? pwaReport.file : null,
      clipSkippedReason: pwaReport.skippedReason,
    },
    phoneLayout: {
      breakpoints: {
        phone: "max-width 640px (phoneMq in app.js)",
        compactControls: "max-width 980px moves map controls into #mobileControlsSheet",
      },
      chrome:
        "#mobileBottomNav (Map / Explore / Journeys / Saved / Layers) shown at ≤640px; layers open a bottom sheet; journey panel becomes a bottom sheet with expand/collapse",
      evidence: ["styles.css .mobile-bottom-nav @media (max-width: 640px)", "app.js phoneMq / mobileQuery"],
    },
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  ensureOutDir();
  const catalogCounts = countCatalogs();
  console.log("[record-demo] catalog counts", JSON.stringify(catalogCounts, null, 2));

  await waitForServer();

  // Soft-check that trip stops resolve in the live catalog
  for (const stop of TRIP_STOPS) {
    const endpoints =
      stop.kind === "park"
        ? ["parks"]
        : stop.kind === "hike"
          ? ["hikes"]
          : ["cities"];
    let found = false;
    for (const kind of endpoints) {
      const data = await fetch(
        `${BASE_URL}/api/${kind}/search?q=${encodeURIComponent(stop.query)}`
      ).then((r) => r.json());
      if (data.results?.some((r) => new RegExp(stop.name, "i").test(r.name || ""))) {
        found = true;
        break;
      }
    }
    if (!found) console.warn(`[record-demo] catalog miss for stop: ${stop.name}`);
  }

  const openingCode = await mintOpeningJourney();
  console.log("[record-demo] opening journey:", openingCode);

  let stills = [];
  if (args.skipStills) {
    stills = ["still-landscape.png", "still-portrait.png"]
      .filter((f) => fs.existsSync(path.join(OUT_DIR, f)))
      .map((f) => ({ file: f, bytes: fs.statSync(path.join(OUT_DIR, f)).size, note: "reused existing" }));
    console.log("\n[record-demo] skipping stills capture", stills);
  } else {
    console.log("\n[record-demo] capturing finished-route stills…");
    stills = await captureFinishedRouteStills(openingCode);
    for (const s of stills) {
      if ((s.rasterTiles || 0) < 6) {
        throw new Error(`Still ${s.file} has only ${s.rasterTiles} raster tiles — map did not paint`);
      }
      console.log("[record-demo] still ok", s);
    }
  }

  const profiles = args.only ? [PROFILES[args.only]] : [PROFILES.landscape, PROFILES.portrait];
  const reports = [];
  for (const profile of profiles) {
    console.log(`\n[record-demo] recording ${profile.name}…`);
    const report = await recordProfile(profile, openingCode);
    reports.push(report);
    console.log(report);
  }

  let pwaReport;
  if (args.skipPwa || args.only) {
    pwaReport = {
      recorded: false,
      skippedReason: args.skipPwa ? "skipped with --skip-pwa" : "skipped with --only",
    };
  } else {
    console.log("\n[record-demo] testing PWA / offline and recording extra clip if viable…");
    pwaReport = await recordPwaClip();
  }
  console.log(pwaReport);

  const infrastructure = buildInfrastructureReport(
    pwaReport.recorded || pwaReport.offlineShellWorks != null
      ? pwaReport
      : {
          previewUrl: null,
          serviceWorkerRegistersInProduction: null,
          offlineShellWorks: null,
          installableSignals: {},
          recorded: false,
          skippedReason: pwaReport.skippedReason || "PWA not tested this run",
        }
  );

  const summary = {
    theme: "use anywhere to go everywhere — adaptable, accessible infrastructure",
    trip: {
      title: DEMO_META.title,
      stops: TRIP_STOPS.map((s) => s.name),
      modes: ["fly", "train", "drive", "hike", "train"],
      author: DEMO_META.author,
    },
    openingCode,
    catalogCounts,
    stills,
    reports,
    pwa: pwaReport,
    infrastructure,
  };
  fs.writeFileSync(path.join(OUT_DIR, "recording-report.json"), JSON.stringify(summary, null, 2));
  console.log("\n[record-demo] done");
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
