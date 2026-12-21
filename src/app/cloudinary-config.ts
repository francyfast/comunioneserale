export const CLOUDINARY_CONFIG = {
  // Inserisci qui i due valori pubblici della tua dashboard Cloudinary (NO API Secret!).
  cloudName: 'iz8nuqe3',
  uploadPreset: 'presetprimacomunione',
  folder: 'prima-comunione',
} as const;

export const MAX_ORIGINAL_PHOTO_BYTES = 10 * 1024 * 1024; // 10 MB (limite piano gratuito Cloudinary)
const OPTIMIZED_TARGET_BYTES = 9.5 * 1024 * 1024;

export interface CloudinaryUploadResult {
  secureUrl: string;
  publicId: string;
  width: number;
  height: number;
  bytes: number;
  originalFilename: string;
  wasOptimized: boolean;
  originalBytes: number;
}

export function isCloudinaryConfigured(): boolean {
  return (
    CLOUDINARY_CONFIG.cloudName.trim().length > 0 &&
    CLOUDINARY_CONFIG.uploadPreset.trim().length > 0
  );
}

function injectCloudinaryTransform(secureUrl: string, transform: string): string {
  const marker = '/image/upload/';
  const idx = secureUrl.indexOf(marker);
  if (idx === -1) return secureUrl;
  const before = secureUrl.slice(0, idx + marker.length);
  const after = secureUrl.slice(idx + marker.length);
  return `${before}${transform}/${after}`;
}

export function buildCloudinaryThumbUrl(secureUrl: string): string {
  return injectCloudinaryTransform(secureUrl, 'c_limit,w_720,q_auto,f_auto');
}

export function buildCloudinaryDisplayUrl(secureUrl: string): string {
  return injectCloudinaryTransform(secureUrl, 'c_limit,w_1600,q_auto,f_auto');
}

export function buildCloudinaryDownloadUrl(secureUrl: string): string {
  return injectCloudinaryTransform(secureUrl, 'fl_attachment');
}

function canvasToJpegBlob(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Impossibile ottimizzare il file immagine.'));
        }
      },
      'image/jpeg',
      quality,
    );
  });
}

function loadBitmapFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(
        new Error(
          'Foto oltre 10 MB e formato non ridimensionabile dal browser. Converti in JPG o scegli un altro file.',
        ),
      );
    };
    img.src = objectUrl;
  });
}

async function optimizeOversizedImage(file: File): Promise<File> {
  const img = await loadBitmapFromFile(file);
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;

  // Keep print-ready resolution first, stepping down gently only if needed to fit <= 9.5 MB.
  const maxSides = [4096, 3600, 3000, 2400];
  const qualities = [0.9, 0.84, 0.78];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Ridimensionamento non supportato da questo browser.');
  }

  for (const maxSide of maxSides) {
    const scale = Math.min(maxSide / Math.max(natW, natH), 1);
    const dw = Math.max(1, Math.round(natW * scale));
    const dh = Math.max(1, Math.round(natH * scale));

    canvas.width = dw;
    canvas.height = dh;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, dw, dh);
    ctx.drawImage(img, 0, 0, dw, dh);

    for (const quality of qualities) {
      const blob = await canvasToJpegBlob(canvas, quality);
      if (blob.size <= OPTIMIZED_TARGET_BYTES) {
        const baseName = file.name.replace(/\.[^.]+$/, '') || 'ricordo';
        return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
      }
    }
  }

  throw new Error(
    'Foto ancora superiore a 10 MB dopo il ridimensionamento. Prova con un altro file.',
  );
}

export async function uploadOriginalToCloudinary(
  file: File,
  onProgress?: (percent: number) => void,
  onStatus?: (message: string) => void,
): Promise<CloudinaryUploadResult> {
  if (!isCloudinaryConfigured()) {
    throw new Error(
      'Archivio Cloudinary non ancora configurato: inserisci cloudName e uploadPreset in src/app/cloudinary-config.ts.',
    );
  }

  if (
    !file.type.startsWith('image/') &&
    !/\.(heic|heif|jpg|jpeg|png|webp)$/i.test(file.name)
  ) {
    throw new Error('Formato non supportato: scegli un file immagine.');
  }

  const originalBytes = file.size;
  let fileToUpload = file;
  let wasOptimized = false;

  if (file.size > MAX_ORIGINAL_PHOTO_BYTES) {
    onStatus?.('Oltre 10 MB: ottimizzazione qualità alta in corso...');
    fileToUpload = await optimizeOversizedImage(file);
    wasOptimized = true;
    onStatus?.('');
  }

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(
    CLOUDINARY_CONFIG.cloudName.trim(),
  )}/image/upload`;

  const formData = new FormData();
  formData.append('file', fileToUpload);
  formData.append('upload_preset', CLOUDINARY_CONFIG.uploadPreset.trim());
  if (CLOUDINARY_CONFIG.folder.trim()) {
    formData.append('folder', CLOUDINARY_CONFIG.folder.trim());
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint, true);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };

    xhr.onload = () => {
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(xhr.responseText || '{}') as Record<string, unknown>;
      } catch {
        reject(new Error('Risposta non valida dal server fotografico.'));
        return;
      }

      if (xhr.status < 200 || xhr.status >= 300) {
        const errObj = body['error'] as { message?: string } | undefined;
        reject(
          new Error(
            errObj?.message || `Caricamento fallito (codice ${xhr.status}).`,
          ),
        );
        return;
      }

      const secureUrl = String(body['secure_url'] ?? '');
      if (!secureUrl.startsWith('https://')) {
        reject(new Error('URL della foto non ricevuto correttamente.'));
        return;
      }

      resolve({
        secureUrl,
        publicId: String(body['public_id'] ?? ''),
        width: Number(body['width'] ?? 0),
        height: Number(body['height'] ?? 0),
        bytes: Number(body['bytes'] ?? fileToUpload.size),
        originalFilename: String(body['original_filename'] ?? fileToUpload.name),
        wasOptimized,
        originalBytes,
      });
    };

    xhr.onerror = () => {
      reject(new Error('Errore di rete durante il caricamento della foto.'));
    };

    xhr.send(formData);
  });
}
