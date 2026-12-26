import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

/**
 * Generates a genuine multi-resolution Windows ICO file (`build/icon.ico`)
 * and 512x512 PNG (`build/icon.png`) directly from the existing HFC logo
 * (`public/assets/hfc_circle_logo.png`).
 *
 * Uses standard Vista+ PNG-in-ICO encoding (16, 24, 32, 48, 64, 128, 256 px),
 * so NSIS, Windows Explorer, Start Menu, taskbar, and Alt+Tab render crisp icons.
 */

const SOURCE_LOGO = path.resolve('public/assets/hfc_circle_logo.png');
const OUT_DIR = path.resolve('build');
const OUT_ICO = path.join(OUT_DIR, 'icon.ico');
const OUT_PNG = path.join(OUT_DIR, 'icon.png');
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256] as const;

function buildMultiResIcoBuffer(frames: Array<{ size: number; png: Buffer }>): Buffer {
  const headerSize = 6;
  const entrySize = 16;
  const directorySize = headerSize + entrySize * frames.length;

  const header = Buffer.alloc(directorySize);
  // ICONDIR header
  header.writeUInt16LE(0, 0); // Reserved (must be 0)
  header.writeUInt16LE(1, 2); // Resource type: 1 = ICO
  header.writeUInt16LE(frames.length, 4); // Image count

  let offset = directorySize;
  for (let i = 0; i < frames.length; i++) {
    const { size, png } = frames[i];
    const base = headerSize + i * entrySize;
    header.writeUInt8(size >= 256 ? 0 : size, base + 0); // Width (0 means 256)
    header.writeUInt8(size >= 256 ? 0 : size, base + 1); // Height (0 means 256)
    header.writeUInt8(0, base + 2); // Color palette count (0 for >= 8bpp)
    header.writeUInt8(0, base + 3); // Reserved
    header.writeUInt16LE(1, base + 4); // Color planes
    header.writeUInt16LE(32, base + 6); // Bits per pixel
    header.writeUInt32LE(png.length, base + 8); // Image data size in bytes
    header.writeUInt32LE(offset, base + 12); // Byte offset from start of file
    offset += png.length;
  }

  return Buffer.concat([header, ...frames.map((f) => f.png)]);
}

async function main(): Promise<void> {
  if (!fs.existsSync(SOURCE_LOGO)) {
    throw new Error(`Source HFC logo not found: ${SOURCE_LOGO}`);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Trim excess transparent/border margins and center cleanly on a square transparent canvas.
  const normalizedBase = await sharp(SOURCE_LOGO)
    .ensureAlpha()
    .resize(512, 512, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png({ compressionLevel: 9 })
    .toBuffer();

  fs.writeFileSync(OUT_PNG, normalizedBase);

  const frames: Array<{ size: number; png: Buffer }> = [];
  for (const size of ICO_SIZES) {
    const png = await sharp(normalizedBase)
      .resize(size, size, {
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .png({ compressionLevel: 9 })
      .toBuffer();
    frames.push({ size, png });
  }

  const icoBuffer = buildMultiResIcoBuffer(frames);
  fs.writeFileSync(OUT_ICO, icoBuffer);

  console.log(
    `Generated ${OUT_ICO} (${icoBuffer.length} bytes, sizes: ${ICO_SIZES.join(', ')} px)`
  );
  console.log(`Generated ${OUT_PNG} (${normalizedBase.length} bytes, 512x512 px)`);
}

main().catch((err) => {
  console.error('Failed to generate Windows icon:', err);
  process.exit(1);
});
