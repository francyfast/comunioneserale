export interface ImageCompressOptions {
  maxWidth: number;
  maxHeight: number;
  quality?: number;
  cropSquare?: boolean;
  maxChars?: number;
}

export interface LoadedImageSource {
  dataUrl: string;
  image: HTMLImageElement;
  naturalWidth: number;
  naturalHeight: number;
}

export interface ImageCropState {
  zoom: number;
  panX: number; // 0 = left edge, 0.5 = center, 1 = right edge
  panY: number; // 0 = top edge, 0.5 = center, 1 = bottom edge
}

export interface CropRenderOptions {
  outputWidth: number;
  outputHeight: number;
  quality?: number;
  maxChars?: number;
}

export function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((p) => p.length > 0);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Formato immagine non valido.'));
      }
    };
    reader.onerror = () => reject(new Error('Impossibile leggere il file.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Immagine non valida o danneggiata.'));
    img.src = src;
  });
}

export async function loadImageFile(file: File): Promise<LoadedImageSource> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Seleziona un file immagine valido (JPG, PNG o WebP).');
  }
  const dataUrl = await readFileAsDataUrl(file);
  const image = await loadImage(dataUrl);
  return {
    dataUrl,
    image,
    naturalWidth: image.naturalWidth || image.width,
    naturalHeight: image.naturalHeight || image.height,
  };
}

export function computeCropLayout(
  naturalWidth: number,
  naturalHeight: number,
  targetWidth: number,
  targetHeight: number,
  crop: ImageCropState,
): { drawW: number; drawH: number; dx: number; dy: number; slackX: number; slackY: number } {
  const safeW = Math.max(1, naturalWidth);
  const safeH = Math.max(1, naturalHeight);
  const safeZoom = Math.min(3, Math.max(1, crop.zoom));
  const safePanX = Math.min(1, Math.max(0, crop.panX));
  const safePanY = Math.min(1, Math.max(0, crop.panY));

  const baseScale = Math.max(targetWidth / safeW, targetHeight / safeH);
  const scale = baseScale * safeZoom;
  const drawW = safeW * scale;
  const drawH = safeH * scale;
  const slackX = Math.max(0, drawW - targetWidth);
  const slackY = Math.max(0, drawH - targetHeight);

  return {
    drawW,
    drawH,
    dx: -slackX * safePanX,
    dy: -slackY * safePanY,
    slackX,
    slackY,
  };
}

export function renderCroppedImage(
  source: LoadedImageSource,
  options: CropRenderOptions,
  crop: ImageCropState,
): string {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Elaborazione immagine non supportata dal browser.');
  }

  const outW = Math.max(1, Math.round(options.outputWidth));
  const outH = Math.max(1, Math.round(options.outputHeight));
  const layout = computeCropLayout(
    source.naturalWidth,
    source.naturalHeight,
    outW,
    outH,
    crop,
  );

  canvas.width = outW;
  canvas.height = outH;
  ctx.fillStyle = '#FEF9F3';
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(source.image, layout.dx, layout.dy, layout.drawW, layout.drawH);

  const maxChars = options.maxChars ?? 180000;
  let quality = options.quality ?? 0.74;
  let result = canvas.toDataURL('image/jpeg', quality);

  while (result.length > maxChars && quality > 0.35) {
    quality -= 0.12;
    result = canvas.toDataURL('image/jpeg', quality);
  }

  if (result.length > maxChars) {
    throw new Error(
      'Foto troppo pesante anche dopo la compressione. Prova con un altro file.',
    );
  }

  return result;
}

export async function compressImageFile(
  file: File,
  options: ImageCompressOptions,
): Promise<string> {
  const loaded = await loadImageFile(file);
  if (options.cropSquare) {
    return renderCroppedImage(
      loaded,
      {
        outputWidth: options.maxWidth,
        outputHeight: options.maxWidth,
        quality: options.quality,
        maxChars: options.maxChars,
      },
      { zoom: 1, panX: 0.5, panY: 0.25 },
    );
  }

  const ratio = Math.min(
    options.maxWidth / loaded.naturalWidth,
    options.maxHeight / loaded.naturalHeight,
    1,
  );
  const dw = Math.max(1, Math.round(loaded.naturalWidth * ratio));
  const dh = Math.max(1, Math.round(loaded.naturalHeight * ratio));

  return renderCroppedImage(
    loaded,
    {
      outputWidth: dw,
      outputHeight: dh,
      quality: options.quality,
      maxChars: options.maxChars,
    },
    { zoom: 1, panX: 0.5, panY: 0.5 },
  );
}
