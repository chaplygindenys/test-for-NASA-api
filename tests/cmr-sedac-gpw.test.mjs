#!/usr/bin/env node
import assert from 'node:assert';

// If Node < 18:
// const { default: fetch } = await import("node-fetch"); globalThis.fetch = fetch;

const fetchJson = async (u) => {
  const r = await fetch(u, { headers: { Accept: 'application/json' } });
  assert(r.ok, `HTTP ${r.status} for ${u}`);
  return r.json();
};

const main = async () => {
  // провайдер SEDAC, шукаємо ключові слова GPW v4
  const url =
    'https://cmr.earthdata.nasa.gov/search/collections.json?provider=SEDAC&keyword=GPW%20v4&page_size=10';
  const data = await fetchJson(url);
  const items = data.feed?.entry ?? [];
  assert(items.length, 'No SEDAC GPWv4 collections found');
  console.log('Found GPWv4 collections:', items.length);

  // Виведемо перші 3 з короткою інфою
  items.slice(0, 3).forEach((c, i) => {
    console.log(
      `#${i + 1} ${c.short_name} v${c.version_id} | ${c.id}\n` +
        `  ${c.dataset_id?.slice(0, 120) ?? ''}...`,
    );
  });

  // Примітка: для завантажень з SEDAC часто потрібен Earthdata Login
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
