#!/usr/bin/env node
// GIBS WMTS smoke-test: pick an LST layer, get TileMatrixSet, fetch a tile over Limerick
//    install node 20 +
//    npm run gibs

import assert from 'node:assert';

// If you're on Node < 18, uncomment the two lines below:
// const { default: fetch } = await import("node-fetch");
// globalThis.fetch = fetch;

const CAP_URL =
  process.env.GIBS_CAP_URL ||
  'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml';

const ll = { lat: 52.661, lon: -8.626 }; // Limerick

const toRad = (d) => (d * Math.PI) / 180;
const xyz = (lat, lon, z) => {
  const x = Math.floor(((lon + 180) / 360) * Math.pow(2, z));
  const y = Math.floor(
    ((1 - Math.log(Math.tan(toRad(lat)) + 1 / Math.cos(toRad(lat))) / Math.PI) / 2) *
      Math.pow(2, z),
  );
  return { x, y };
};

const fetchTxt = async (u) => (await fetch(u)).text();

/** Return all <Layer>...</Layer> blocks */
const getLayerBlocks = (xml) =>
  xml
    .split('<Layer>')
    .slice(1)
    .map((s) => s.split('</Layer>')[0]);

/** Extract id + tms from a layer block */
const idAndTms = (L) => {
  const id = (L.match(/<ows:Identifier>([^<]+)<\/ows:Identifier>/) || [])[1];
  const tms = (L.match(/<TileMatrixSet>([^<]+)<\/TileMatrixSet>/) || [])[1];
  return id && tms ? { id, tms } : null;
};

/** Prefer dynamic MODIS LST Day/Night; fallback: any LST (avoid UHI if possible) */
const pickLSTLayer = (xml) => {
  const blocks = getLayerBlocks(xml);

  // 1) Explicit priority list (captures Identifier exactly)
  const preferIdRegexes = [
    /<ows:Identifier>(MODIS_Terra_Land_Surface_Temp_Day)<\/ows:Identifier>/i,
    /<ows:Identifier>(MODIS_Aqua_Land_Surface_Temp_Day)<\/ows:Identifier>/i,
    /<ows:Identifier>(MODIS_Terra_Land_Surface_Temp_Night)<\/ows:Identifier>/i,
    /<ows:Identifier>(MODIS_Aqua_Land_Surface_Temp_Night)<\/ows:Identifier>/i,
  ];

  for (const rx of preferIdRegexes) {
    for (const L of blocks) {
      const m = L.match(rx);
      if (m) {
        const meta = idAndTms(L);
        if (meta) return { ...meta, dynamic: true };
      }
    }
  }

  // 2) Any MODIS layer that looks like LST (avoid UHI)
  for (const L of blocks) {
    const title = (L.match(/<ows:Title>([^<]+)<\/ows:Title>/) || [])[1] || '';
    const containsLST = /Land Surface Temp/i.test(title) || /Land Surface Temperature/i.test(title);
    const isMODIS = /MODIS_/i.test(L);
    const isUHI = /UHI|Urban Heat/i.test(title);
    if (containsLST && isMODIS && !isUHI) {
      const meta = idAndTms(L);
      if (meta) return { ...meta, dynamic: true };
    }
  }

  // 3) Fallback: any LST at all (may be static UHI)
  for (const L of blocks) {
    const title = (L.match(/<ows:Title>([^<]+)<\/ows:Title>/) || [])[1] || '';
    const containsLST = /Land Surface Temp/i.test(title) || /Land Surface Temperature/i.test(title);
    if (containsLST) {
      const meta = idAndTms(L);
      if (meta) {
        const dynamic = /MODIS_/i.test(meta.id);
        return { ...meta, dynamic };
      }
    }
  }

  return null;
};

/** Parse DescribeDomains TIME list and return the last available date (YYYY-MM-DD) */
const pickLastDate = (xml) => {
  const domain = (xml.match(/<Domain>([^<]+)<\/Domain>/) || [])[1];
  if (!domain) return null;
  // domain can be comma-separated list of dates or intervals
  const dates = domain.match(/\d{4}-\d{2}-\d{2}/g);
  if (dates && dates.length) return dates[dates.length - 1];
  return null;
};

const main = async () => {
  const cap = await fetchTxt(CAP_URL);
  assert(cap.includes('<Capabilities'), 'No WMTS capabilities XML');

  const meta = pickLSTLayer(cap);
  assert(meta, 'No LST layer found in capabilities');
  console.log('Picked LST layer:', meta);

  // For dynamic layers, ask for the TIME domain and pick the latest date.
  // For static layers (e.g., UHI 2013), DescribeDomains still returns a fixed date
  // (often '2899-12-31' as a placeholder) — that's fine.
  const descUrl = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/wmts.cgi?Service=WMTS&Request=DescribeDomains&Version=1.0.0&layer=${meta.id}&tilematrixset=${meta.tms}&TIME=all`;
  const desc = await fetchTxt(descUrl);
  let date = pickLastDate(desc) || 'current';
  console.log('Using date:', date);

  // Pick a zoom level from TileMatrixSet name (e.g., GoogleMapsCompatible_Level9 -> 9)
  const mz = (meta.tms.match(/Level(\d+)/) || [])[1];
  const z = mz ? parseInt(mz, 10) : 7; // sensible default
  const { x, y } = xyz(ll.lat, ll.lon, z);

  const tileUrl = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${meta.id}/default/${date}/${meta.tms}/${z}/${y}/${x}.png`;
  const res = await fetch(tileUrl);
  assert(res.ok, `Tile fetch failed ${res.status}`);
  const ctype = res.headers.get('content-type') || '';
  assert(/image\/(png|jpeg)/i.test(ctype), `Unexpected content-type: ${ctype}`);

  console.log('Tile OK:', tileUrl, ctype);
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
