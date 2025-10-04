#!/usr/bin/env node
import assert from 'node:assert';

const ll = { lat: 52.661, lon: -8.626 };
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

const CAP_URL = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml';

const main = async () => {
  const cap = await fetchTxt(CAP_URL);
  const blk = cap
    .split('<Layer>')
    .slice(1)
    .map((s) => s.split('</Layer>')[0]);
  const night = blk.find((L) =>
    /<ows:Identifier>MODIS_.*Land_Surface_Temp.*_Night<\/ows:Identifier>/i.test(L),
  );
  if (!night) throw new Error('No MODIS Night LST layer found');
  const id = (night.match(/<ows:Identifier>([^<]+)<\/ows:Identifier>/) || [])[1];
  const tms = (night.match(/<TileMatrixSet>([^<]+)<\/TileMatrixSet>/) || [])[1];

  const descUrl = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/wmts.cgi?Service=WMTS&Request=DescribeDomains&Version=1.0.0&layer=${id}&tilematrixset=${tms}&TIME=all`;
  const desc = await fetchTxt(descUrl);
  const dates = desc.match(/\d{4}-\d{2}-\d{2}/g) || [];
  const date = dates[dates.length - 1];

  const mz = (tms.match(/Level(\d+)/) || [])[1];
  const z = mz ? parseInt(mz, 10) : 7;
  const { x, y } = xyz(ll.lat, ll.lon, z);

  const tileUrl = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${id}/default/${date}/${tms}/${z}/${y}/${x}.png`;
  const r = await fetch(tileUrl);
  assert(r.ok, `Night tile fetch failed ${r.status}`);
  const ctype = r.headers.get('content-type') || '';
  assert(/image\/(png|jpeg)/i.test(ctype));
  console.log('Night LST tile OK:', id, date, ctype);
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
