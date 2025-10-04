#!/usr/bin/env node
import assert from 'node:assert';

// If Node < 18:
// const { default: fetch } = await import("node-fetch"); globalThis.fetch = fetch;

const bbox = '-8.8,52.5,-8.4,52.8'; // Limerick AOI
const since = new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString().slice(0, 10);
const until = new Date().toISOString().slice(0, 10);

// 1) Знаходимо collection_concept_id для ECO_L2T_LSTE (v2) у провайдері LPCLOUD
const collectionsUrl =
  'https://cmr.earthdata.nasa.gov/search/collections.json?provider=LPCLOUD&short_name=ECO_L2T_LSTE&page_size=5';

const fetchJson = async (u) => {
  const r = await fetch(u, { headers: { Accept: 'application/json' } });
  assert(r.ok, `HTTP ${r.status} for ${u}`);
  return r.json();
};

const main = async () => {
  const col = await fetchJson(collectionsUrl);
  const entries = col.feed?.entry ?? [];
  assert(entries.length, 'ECOSTRESS collection not found');
  // вибираємо v2 якщо є
  const picked = entries.find((e) => e.version_id === '2') || entries[0];
  const cid = picked.id;
  console.log('ECOSTRESS collection:', picked.short_name, 'v' + picked.version_id, cid);

  // 2) Шукаємо гранули у bbox і часовому інтервалі
  const granulesUrl =
    `https://cmr.earthdata.nasa.gov/search/granules.json?collection_concept_id=${cid}` +
    `&bounding_box=${bbox}&temporal[]=${since}T00:00:00Z,${until}T23:59:59Z&page_size=10`;

  const gr = await fetchJson(granulesUrl);
  const items = gr.feed?.entry ?? [];
  console.log(`Granules last 90d near Limerick: ${items.length}`);
  if (items[0]) {
    console.log('Sample granule:', items[0].title);
    // за потреби можна взяти HTTPS data link:
    const links = items[0].links?.map((l) => l.href).filter(Boolean) ?? [];
    console.log('Links:', links.slice(0, 3));
  }
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
