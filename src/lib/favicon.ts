/**
 * Dynamically synchronizes the browser tab favicon (<link rel="icon">, shortcut icon,
 * apple-touch-icon) with the active website logo configured in uiSettings.logoUrl.
 * Falls back cleanly to the branded /favicon.svg icon when no custom logo is set.
 */

const DEFAULT_FAVICON_HREF = '/favicon.svg';
const DEFAULT_FAVICON_TYPE = 'image/svg+xml';
const ICON_LINK_DEFINITIONS: Array<{ id: string; rel: string }> = [
  { id: 'app-favicon', rel: 'icon' },
  { id: 'app-shortcut-icon', rel: 'shortcut icon' },
  { id: 'app-apple-touch-icon', rel: 'apple-touch-icon' },
];

function applyIconHref(href: string, type?: string): void {
  if (typeof document === 'undefined' || !document.head) return;

  for (const def of ICON_LINK_DEFINITIONS) {
    let link = document.getElementById(def.id) as HTMLLinkElement | null;
    if (!link) {
      link = document.querySelector(`link[rel="${def.rel}"]`) as HTMLLinkElement | null;
    }
    if (!link) {
      link = document.createElement('link');
      link.id = def.id;
      link.rel = def.rel;
      document.head.appendChild(link);
    }

    if (def.rel !== 'apple-touch-icon') {
      if (type) {
        link.type = type;
      } else {
        link.removeAttribute('type');
      }
    }
    link.href = href;
  }
}

function inferImageMimeType(url: string): string | undefined {
  const trimmed = url.trim().toLowerCase();
  if (trimmed.startsWith('data:image/')) {
    const endIdx = trimmed.indexOf(';');
    if (endIdx > 5) return trimmed.slice(5, endIdx);
  }
  if (trimmed.endsWith('.svg')) return 'image/svg+xml';
  if (trimmed.endsWith('.png')) return 'image/png';
  if (trimmed.endsWith('.webp')) return 'image/webp';
  if (trimmed.endsWith('.ico')) return 'image/x-icon';
  if (trimmed.endsWith('.jpg') || trimmed.endsWith('.jpeg')) return 'image/jpeg';
  return undefined;
}

/**
 * Renders the provided logo image into a crisp square 128x128 transparent PNG,
 * trimming excess empty transparent borders so the logo fills the browser tab icon clearly.
 */
function renderSquareFaviconDataUrl(img: HTMLImageElement): string | null {
  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;
  if (!naturalW || !naturalH) return null;

  // Limit analysis canvas size for fast bounding-box scan on huge high-res logos
  const maxScanDim = 512;
  const scanScale = Math.min(1, maxScanDim / Math.max(naturalW, naturalH));
  const scanW = Math.max(1, Math.round(naturalW * scanScale));
  const scanH = Math.max(1, Math.round(naturalH * scanScale));

  const scanCanvas = document.createElement('canvas');
  scanCanvas.width = scanW;
  scanCanvas.height = scanH;
  const scanCtx = scanCanvas.getContext('2d');
  if (!scanCtx) return null;

  scanCtx.drawImage(img, 0, 0, scanW, scanH);

  let cropX = 0;
  let cropY = 0;
  let cropW = scanW;
  let cropH = scanH;

  try {
    const pixels = scanCtx.getImageData(0, 0, scanW, scanH).data;
    let minX = scanW;
    let minY = scanH;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < scanH; y++) {
      const rowOffset = y * scanW * 4;
      for (let x = 0; x < scanW; x++) {
        const alpha = pixels[rowOffset + x * 4 + 3];
        if (alpha > 10) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX >= minX && maxY >= minY) {
      cropX = minX;
      cropY = minY;
      cropW = maxX - minX + 1;
      cropH = maxY - minY + 1;
    }
  } catch {
    // Tainted canvas (external URL without CORS headers) -> caller will fall back to raw URL
    return null;
  }

  const outSize = 128;
  const padding = 8;
  const targetMax = outSize - padding * 2;
  const scale = Math.min(targetMax / cropW, targetMax / cropH);
  const drawW = Math.max(1, Math.round(cropW * scale));
  const drawH = Math.max(1, Math.round(cropH * scale));
  const destX = Math.round((outSize - drawW) / 2);
  const destY = Math.round((outSize - drawH) / 2);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outSize;
  outCanvas.height = outSize;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return null;

  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(
    scanCanvas,
    cropX,
    cropY,
    cropW,
    cropH,
    destX,
    destY,
    drawW,
    drawH
  );

  try {
    return outCanvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

export function syncFaviconWithLogo(logoUrl?: string): () => void {
  const trimmed = logoUrl?.trim() || '';
  if (!trimmed) {
    applyIconHref(DEFAULT_FAVICON_HREF, DEFAULT_FAVICON_TYPE);
    return () => {};
  }

  let cancelled = false;
  const fallbackMime = inferImageMimeType(trimmed);

  // Immediately set the raw URL first so the tab updates without delay,
  // then upgrade to a square-fitted 128x128 PNG once loaded if possible.
  applyIconHref(trimmed, fallbackMime);

  const img = new Image();
  if (/^https?:\/\//i.test(trimmed)) {
    img.crossOrigin = 'anonymous';
  }

  img.onload = () => {
    if (cancelled) return;
    // Keep crisp vector SVG as-is for primary icon if it's already an SVG
    if (fallbackMime === 'image/svg+xml') {
      applyIconHref(trimmed, 'image/svg+xml');
      return;
    }
    const squarePng = renderSquareFaviconDataUrl(img);
    if (!cancelled && squarePng) {
      applyIconHref(squarePng, 'image/png');
    }
  };

  img.onerror = () => {
    if (cancelled) return;
    // If CORS prevented Image() loading with crossOrigin='anonymous', keep raw href
    // because <link rel="icon"> loads cross-origin images without CORS;
    // for invalid data URLs or broken local paths, revert to default SVG favicon.
    if (!/^https?:\/\//i.test(trimmed)) {
      applyIconHref(DEFAULT_FAVICON_HREF, DEFAULT_FAVICON_TYPE);
    }
  };

  img.src = trimmed;

  return () => {
    cancelled = true;
  };
}
