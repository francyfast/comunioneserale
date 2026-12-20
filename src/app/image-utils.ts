export interface ImageCompressOptions {
  maxWidth: number;
  maxHeight: number;
  quality?: number;
  cropSquare?: boolean;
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

export async function compressImageFile(
  file: File,
  options: ImageCompressOptions,
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Seleziona un file immagine valido (JPG, PNG o WebP).');
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadImage(rawDataUrl);

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Elaborazione immagine non supportata dal browser.');
  }

  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth || img.width;
  let sh = img.naturalHeight || img.height;
  let dw = options.maxWidth;
  let dh = options.maxHeight;

  if (options.cropSquare) {
    const side = Math.min(sw, sh);
    sx = (sw - side) / 2;
    sy = (sh - side) / 2;
    sw = side;
    sh = side;
    dw = options.maxWidth;
    dh = options.maxWidth;
  } else {
    const ratio = Math.min(options.maxWidth / sw, options.maxHeight / sh, 1);
    dw = Math.max(1, Math.round(sw * ratio));
    dh = Math.max(1, Math.round(sh * ratio));
  }

  canvas.width = dw;
  canvas.height = dh;
  ctx.fillStyle = '#FEF9F3';
  ctx.fillRect(0, 0, dw, dh);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);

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
