// Sample data for the Files and Safe providers, so the explorer, the details pages and
// the Dapps pane have something to show while their UI is designed. Served to
// every fixture as /_common/seed.js (serve.js); a fixture passes its own plan.
//
//   await window.dappSeed.run(dapp, { private: [...], shared: [...], safe: [...] }, test)
//
// Each files entry is [name, maker], a maker returns { data, type }, and the
// list it is in is its mark. A safe entry is [key, value]. Writing twice
// overwrites, so the button can be pressed again after a wipe.
(function () {
  const enc = new TextEncoder();
  const text = (s, type) => () => ({ data: s, type });
  const json = (obj) => () => ({ data: JSON.stringify(obj, null, 2), type: 'application/json' });

  async function raster(type, w, h, hue, label, quality) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, `hsl(${hue} 70% 55%)`);
    grad.addColorStop(1, `hsl(${(hue + 60) % 360} 70% 35%)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,.85)';
    g.font = `bold ${Math.round(h / 6)}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(label, w / 2, h / 2);
    const blob = await new Promise((r) => c.toBlob(r, type, quality));
    return { data: new Uint8Array(await blob.arrayBuffer()), type };
  }
  const png = (w, h, hue, label) => () => raster('image/png', w, h, hue, label);
  const jpeg = (w, h, hue, label) => () => raster('image/jpeg', w, h, hue, label, 0.8);
  const webp = (w, h, hue, label) => () => raster('image/webp', w, h, hue, label, 0.8);

  const svg = (label, hue) =>
    text(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 120"><rect width="240" height="120" rx="12" fill="hsl(${hue} 60% 45%)"/><text x="120" y="68" font-family="system-ui" font-size="28" fill="#fff" text-anchor="middle">${label}</text></svg>\n`,
      'image/svg+xml'
    );

  const pdf = (title) =>
    text(
      `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n4 0 obj << /Length 60 >> stream\nBT /F1 18 Tf 24 70 Td (${title.replace(/[()\\]/g, '')}) Tj ET\nendstream endobj\n5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`,
      'application/pdf'
    );

  // A short sine tone, 16-bit mono PCM.
  const wav = (seconds, freq) => () => {
    const rate = 8000,
      n = Math.round(rate * seconds),
      b = new ArrayBuffer(44 + n * 2),
      v = new DataView(b);
    const str = (o, s) => {
      for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
    };
    str(0, 'RIFF');
    v.setUint32(4, 36 + n * 2, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, rate, true);
    v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    str(36, 'data');
    v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++)
      v.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 12000), true);
    return { data: new Uint8Array(b), type: 'audio/wav' };
  };

  // Opaque bytes of a given size; the first bytes match no magic number.
  const bin = (size) => () => {
    const u = new Uint8Array(size);
    for (let i = 0; i < size; i++) u[i] = (i * 7 + 3) & 255;
    return { data: u, type: 'application/octet-stream' };
  };

  async function run(dapp, plan, test) {
    let n = 0;
    for (const visibility of ['private', 'shared']) {
      for (const [name, make] of plan[visibility] || []) {
        await test(`seed ${name} (${visibility})`, async () => {
          const { data, type } = await make();
          const e = await dapp.files.write({ name, data, type, visibility });
          n++;
          return `${e.size} B, ${e.type || type}`;
        });
      }
    }
    for (const [key, value] of plan.safe || []) {
      await test(`seed safe ${key}`, async () => {
        const e = await dapp.safe.set({ key, value });
        n++;
        return `${e.kind}, ${e.size} B`;
      });
    }
    return n;
  }

  window.dappSeed = { run, text, json, png, jpeg, webp, svg, pdf, wav, bin, enc };
})();
