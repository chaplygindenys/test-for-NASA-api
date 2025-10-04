#!/usr/bin/env node
/**
 * NASA API smoke-test (agent chain):
 * 1) Context maker -> місто, AOI, issue
 * 2) Planner       -> вибір NASA endpoint (GIBS WMTS) + пріоритетний LST-шар
 * 3) Retriever     -> завантажити Capabilities, взяти TileMatrixSet + TIME
 * 4) Executor      -> зібрати URL плитки, скачати і зберегти у файл
 * 5) Verifier      -> перевірити 200 OK, content-type, розмір
 * 6) Summarizer    -> вивести JSON-резюме
 */

import assert from 'node:assert';
import fs from 'node:fs/promises';
import path from 'node:path';

// ---- helpers ----
const fetchTxt = async (u) => (await fetch(u)).text();
const fetchBuf = async (u) => Buffer.from(await (await fetch(u)).arrayBuffer());
const toRad = (d) => (d * Math.PI) / 180;
const xyz = (lat, lon, z) => {
  const x = Math.floor(((lon + 180) / 360) * 2 ** z);
  const y = Math.floor(
    ((1 - Math.log(Math.tan(toRad(lat)) + 1 / Math.cos(toRad(lat))) / Math.PI) / 2) * 2 ** z,
  );
  return { x, y };
};

// ---- 1) Context maker ----
function contextMaker(argv = process.argv.slice(2)) {
  // Підтримуємо --city=, за замовчуванням Limerick
  const args = Object.fromEntries(
    argv.map((a) => {
      const [k, v] = a.replace(/^--/, '').split('=');
      return [k, v ?? true];
    }),
  );

  const cities = {
    Limerick: { lat: 52.661, lon: -8.626 },
    Dublin: { lat: 53.3498, lon: -6.2603 },
    Kyiv: { lat: 50.45, lon: 30.523 },
  };

  const city = args.city && cities[args.city] ? args.city : 'Limerick';
  const aoi = cities[city];
  const issue = args.issue || 'heat';

  console.log(`[context] city=${city} (${aoi.lat},${aoi.lon}) issue=${issue}`);
  return { city, aoi, issue };
}

// ---- 2) Planner ----
function planner(ctx) {
  const endpoint = 'GIBS WMTS (epsg3857/best)';
  // Пріоритет: MODIS Terra Day → Aqua Day → Terra Night → Aqua Night
  const prefer = [
    /<ows:Identifier>(MODIS_Terra_Land_Surface_Temp_Day)<\/ows:Identifier>/i,
    /<ows:Identifier>(MODIS_Aqua_Land_Surface_Temp_Day)<\/ows:Identifier>/i,
    /<ows:Identifier>(MODIS_Terra_Land_Surface_Temp_Night)<\/ows:Identifier>/i,
    /<ows:Identifier>(MODIS_Aqua_Land_Surface_Temp_Night)<\/ows:Identifier>/i,
  ];
  console.log(`[planner] endpoint=${endpoint}; prefer=MODIS LST (Day/Night)`);
  return { ...ctx, endpoint, prefer };
}

// ---- 3) Retriever ----
async function retriever(plan) {
  const CAP_URL = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml';

  const cap = await fetchTxt(CAP_URL);
  assert(cap.includes('<Capabilities'), 'No WMTS capabilities XML');

  const blocks = cap
    .split('<Layer>')
    .slice(1)
    .map((s) => s.split('</Layer>')[0]);

  // вибираємо шар за пріоритетами
  let id, tms;
  for (const rx of plan.prefer) {
    const hit = blocks.find((L) => rx.test(L));
    if (hit) {
      id = (hit.match(/<ows:Identifier>([^<]+)<\/ows:Identifier>/) || [])[1];
      tms = (hit.match(/<TileMatrixSet>([^<]+)<\/TileMatrixSet>/) || [])[1];
      break;
    }
  }
  // якщо не знайшли — будь-який LST
  if (!id || !tms) {
    for (const L of blocks) {
      const title = (L.match(/<ows:Title>([^<]+)<\/ows:Title>/) || [])[1] || '';
      if (/Land Surface Temp/i.test(title) || /Land Surface Temperature/i.test(title)) {
        id = (L.match(/<ows:Identifier>([^<]+)<\/ows:Identifier>/) || [])[1];
        tms = (L.match(/<TileMatrixSet>([^<]+)<\/TileMatrixSet>/) || [])[1];
        break;
      }
    }
  }
  assert(id && tms, 'No LST layer or TMS in capabilities');
  console.log(`[retriever] layer=${id}; tms=${tms}`);

  // TIME domain
  const descUrl = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/wmts.cgi?Service=WMTS&Request=DescribeDomains&Version=1.0.0&layer=${id}&tilematrixset=${tms}&TIME=all`;
  const desc = await fetchTxt(descUrl);
  const dates = desc.match(/\d{4}-\d{2}-\d{2}/g) || [];
  const date = dates.at(-1) || 'current';
  console.log(`[retriever] date=${date}`);

  // Zoom із TMS: GoogleMapsCompatible_LevelN -> N
  const mz = (tms.match(/Level(\d+)/) || [])[1];
  const z = mz ? parseInt(mz, 10) : 7;

  return { ...plan, id, tms, date, z };
}

// ---- 4) Executor ----
async function executor(st) {
  const { aoi, id, tms, date, z } = st;
  const { x, y } = xyz(aoi.lat, aoi.lon, z);

  const tileUrl = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${id}/default/${date}/${tms}/${z}/${y}/${x}.png`;
  const resp = await fetch(tileUrl);
  assert(resp.ok, `Tile fetch failed ${resp.status}`);

  const ctype = resp.headers.get('content-type') || '';
  assert(/image\/(png|jpeg)/i.test(ctype), `Unexpected content-type: ${ctype}`);

  const buf = Buffer.from(await resp.arrayBuffer());
  await fs.mkdir('out', { recursive: true });
  const fname = path.join(
    'out',
    `gibs_${id}_${st.city}_${date}_${tms}_z${z}_${y}_${x}.png`.replace(/[^\w\.-]+/g, '_'),
  );
  await fs.writeFile(fname, buf);

  console.log(`[executor] 200 ${ctype}; saved -> ${fname} (${buf.length} bytes)`);
  return { ...st, tileUrl, ctype, bytes: buf.length, file: fname };
}

// ---- 5) Verifier ----
function verifier(res) {
  assert(res.bytes > 1000, 'Tile seems too small');
  console.log('[verifier] tile size OK');
  return res;
}

// ---- 6) Summarizer ----
function summarizer(res) {
  const out = {
    city: res.city,
    layer_id: res.id,
    tms: res.tms,
    date: res.date,
    z: res.z,
    tile_url: res.tileUrl,
    file: res.file,
    content_type: res.ctype,
    bytes: res.bytes,
  };
  console.log('[summary]', JSON.stringify(out, null, 2));
  return out;
}

// ---- run chain ----
const ctx = contextMaker();
planner(ctx);
retriever(planner(ctx))
  .then(executor)
  .then(verifier)
  .then(summarizer)
  .catch((e) => {
    console.error('[error]', e.message);
    process.exit(1);
  });
