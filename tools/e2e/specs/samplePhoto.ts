import type { Page } from '@playwright/test';

export async function samplePhoto(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(async () => {
    const c = new OffscreenCanvas(2400, 1600);
    const ctx = c.getContext('2d') as OffscreenCanvasRenderingContext2D;
    const g = ctx.createLinearGradient(0, 0, 2400, 1600);
    g.addColorStop(0, '#c9c3b6');
    g.addColorStop(1, '#6f7c86');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 2400, 1600);
    ctx.fillStyle = '#9aa3aa';
    ctx.fillRect(500, 420, 1400, 760);
    ctx.fillStyle = '#3d454c';
    for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
      ctx.beginPath();
      ctx.arc(640 + i * 225, 560 + j * 240, 38, 0, Math.PI * 2);
      ctx.fill();
    }
    const blob = await c.convertToBlob({ type: 'image/png' });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  });
  return Buffer.from(b64, 'base64');
}
