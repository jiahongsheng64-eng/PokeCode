// Render the checked-in SVG with Chromium. Run with Node and puppeteer installed.
const fs = require('node:fs/promises');
const path = require('node:path');
const puppeteer = require('puppeteer');

async function build() {
  const base = path.join(__dirname, '..', 'assets', 'icons', 'pokecode-shortcut');
  const svg = await fs.readFile(base + '.svg', 'utf8');
  const browser = await puppeteer.launch({headless: true});
  try {
    const page = await browser.newPage();
    const frames = [];
    const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
    const header = Buffer.alloc(6 + 16 * sizes.length);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(sizes.length, 4);
    let offset = header.length;
    for (const size of [...sizes, 1024]) {
      const data = await page.evaluate(async (source, n) => {
        // Align the cut and the central disc to the pixel grid at taskbar sizes.
        // Each tuple is [axis Y, cut thickness, outer radius, disc radius].
        const grid = {
          16: [6.5, 1, 3, 1.55],
          20: [8, 2, 3.6, 2],
          24: [10, 2, 4.2, 2.35],
          32: [13, 2, 5.5, 3],
        }[n];
        if (grid) {
          const [y, gap, r, dot] = grid;
          // Tilt only the stem. Snap the hub to a half pixel so it stays circular.
          const slope = Math.tan(7 * Math.PI / 180);
          const f = n / 256;
          const x = n / 2 + Math.round(slope * n * 0.23 * 2) / 2;
          const w = Math.round(n * 0.375);
          const a = Math.sqrt(r * r - gap * gap / 4);
          const left = x - w, right = x + w;
          const top = y - gap / 2, bottom = y + gap / 2;
          const edge = row => left - slope * (row - bottom);
          const stem = row => edge(row) + 58 * f;
          const base = 2 * y - 0.8;
          const svg = new DOMParser().parseFromString(source, 'image/svg+xml');
          svg.documentElement.setAttribute('viewBox', `0 0 ${n} ${n}`);
          svg.getElementById('cap').setAttribute('d',
            `M${left} ${top} C${left+5*f} ${y-55*f} ${x-57*f} 0.8 ${x-4*f} 0.8 H${x+4*f} ` +
            `C${x+57*f} 0.8 ${right-5*f} ${y-55*f} ${right} ${top} H${x+a} A${r} ${r} 0 0 0 ${x-a} ${top}Z`);
          svg.getElementById('stem').setAttribute('d',
            `M${left} ${bottom} H${x - a} A${r} ${r} 0 0 0 ${x + a} ${bottom} H${right} ` +
            `C${right-5*f} ${y+55*f} ${x+57*f} ${base} ${x+4*f} ${base} H${stem(base)} ` +
            `L${stem(217*f)} ${217*f} Q${stem(222*f)} ${222*f} ${stem(225*f)-5*f} ${225*f} ` +
            `L${edge(246*f)+11*f} ${246*f} Q${edge(251*f)} ${251*f} ${edge(239*f)} ${239*f}Z`);
          const hub = svg.getElementById('hub');
          hub.setAttribute('cx', x);
          hub.setAttribute('cy', y);
          hub.setAttribute('r', dot);
          source = new XMLSerializer().serializeToString(svg);
        }
        const img = new Image();
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(source);
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = n;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        if (n < 1024) {
          // Supersample the small curves without shifting the grid-aligned seam.
          const hi = document.createElement('canvas');
          hi.width = hi.height = 4 * n;
          hi.getContext('2d').drawImage(img, 0, 0, hi.width, hi.height);
          ctx.drawImage(hi, 0, 0, n, n);
        } else {
          ctx.drawImage(img, 0, 0, n, n);
        }
        return canvas.toDataURL().split(',')[1];
      }, svg, size);
      const bytes = Buffer.from(data, 'base64');
      if (size === 1024) {
        await fs.writeFile(base + '.png', bytes);
        break;
      }
      const i = 6 + frames.length * 16;
      header[i] = header[i+1] = size % 256;
      header.writeUInt16LE(1, i+4);
      header.writeUInt16LE(32, i+6);
      header.writeUInt32LE(bytes.length, i+8);
      header.writeUInt32LE(offset, i+12);
      frames.push(bytes);
      offset += bytes.length;
    }
    await fs.writeFile(base + '.ico', Buffer.concat([header, ...frames]));
  } finally {
    await browser.close();
  }
}

build().catch(error => { console.error(error); process.exitCode = 1; });
