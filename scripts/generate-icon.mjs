// Generate z.ai app icon assets from the logo SVG using sharp.
// Inputs : /home/z/zai-mobile/assets/zai-logo.svg  (30x30 viewBox)
// Outputs: /home/z/zai-mobile/assets/images/icon.png            (1024x1024, iOS, full-bleed #2D2D2D)
//          /home/z/zai-mobile/assets/images/adaptive-foreground.png  (1024x1024, transparent, safe-zone)
//          /home/z/zai-mobile/assets/images/splash-icon.png     (1024x1024, transparent, big Z for splash)
//          /home/z/zai-mobile/assets/images/android-icon-foreground.png  (same as adaptive-foreground, alias)
//          /home/z/zai-mobile/assets/images/android-icon-background.png  (1024x1024, solid #2D2D2D)
//          /home/z/zai-mobile/assets/images/android-icon-monochrome.png  (1024x1024, white-on-transparent)
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';

const SVG_PATH = '/home/z/zai-mobile/assets/zai-logo.svg';
const OUT_DIR  = '/home/z/zai-mobile/assets/images';

const BRAND_DARK = '#2D2D2D';   // matches st194 fill — the z.ai rounded-square background
const SAFE_ZONE  = 0.61;        // 66/108 dp (Android adaptive icon safe zone)
const SIZE       = 1024;

const svgBuf = fs.readFileSync(SVG_PATH);

// 1. Render the original SVG at 1024x1024 (transparent outside the rounded square).
const rendered = await sharp(svgBuf, { density: 384 })
  .resize(SIZE, SIZE, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .png()
  .toBuffer();

// 2. icon.png  — iOS full-bleed: flatten transparency onto solid BRAND_DARK background.
//    (The SVG's rounded square becomes a full-bleed dark square with the white Z inside —
//    Apple's mask will round the corners.)
await sharp(rendered)
  .flatten({ background: BRAND_DARK })
  .png()
  .toFile(path.join(OUT_DIR, 'icon.png'));

// 3. adaptive-foreground.png  — Android adaptive icon foreground.
//    Scale the rendered logo (rounded square + Z) down so the rounded-square edge sits
//    inside the 61% safe zone, then composite onto a transparent 1024x1024 canvas.
const fgSize = Math.round(SIZE * SAFE_ZONE * 0.97);   // ~607px (rounded square ~64% of its own canvas → ~61% final)
const fgScaled = await sharp(rendered).resize(fgSize, fgSize, { fit: 'contain' }).png().toBuffer();
await sharp({
  create: { width: SIZE, height: SIZE, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }
})
  .composite([{ input: fgScaled, gravity: 'center' }])
  .png()
  .toFile(path.join(OUT_DIR, 'adaptive-foreground.png'));

// 3b. Expo template names android-icon-foreground.png — write the same bytes there too.
fs.copyFileSync(path.join(OUT_DIR, 'adaptive-foreground.png'),
                path.join(OUT_DIR, 'android-icon-foreground.png'));

// 4. android-icon-background.png — solid 1024x1024 BRAND_DARK fill.
await sharp({
  create: { width: SIZE, height: SIZE, channels: 3, background: BRAND_DARK }
})
  .png()
  .toFile(path.join(OUT_DIR, 'android-icon-background.png'));

// 5. splash-icon.png — bigger Z (no rounded square) centered, transparent bg, ~70% of canvas.
//    Re-render the SVG at higher density so the inner Z is crisp.
const splashSize = Math.round(SIZE * 0.70);   // 716px
const splashScaled = await sharp(rendered).resize(splashSize, splashSize, { fit: 'contain' }).png().toBuffer();
await sharp({
  create: { width: SIZE, height: SIZE, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }
})
  .composite([{ input: splashScaled, gravity: 'center' }])
  .png()
  .toFile(path.join(OUT_DIR, 'splash-icon.png'));

// 6. android-icon-monochrome.png — white-on-transparent, used for Android 13+ themed icon.
//    The Z mark is already white (st23=#FFFFFF) — same as adaptive-foreground, just keep it.
fs.copyFileSync(path.join(OUT_DIR, 'adaptive-foreground.png'),
                path.join(OUT_DIR, 'android-icon-monochrome.png'));

console.log('OK — generated icon.png, adaptive-foreground.png, android-icon-{foreground,background,monochrome}.png, splash-icon.png');
