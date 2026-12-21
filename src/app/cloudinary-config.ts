export const CLOUDINARY_CONFIG = {
  // Inserisci qui i due valori pubblici della tua dashboard Cloudinary (NO API Secret!).
  cloudName: 'iz8nuqe3',
  uploadPreset: 'presetprimacomunione',
  folder: 'prima-comunione',
} as const;

export const MAX_ORIGINAL_PHOTO_BYTES = 25 * 1024 * 1024; // 25 MB per file

export interface CloudinaryUploadResult {
  secureUrl: string;
  publicId: string;
  width: number;
  height: number;
  bytes: number;
  originalFilename: string;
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

export function uploadOriginalToCloudinary(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<CloudinaryUploadResult> {
  if (!isCloudinaryConfigured()) {
    return Promise.reject(
      new Error(
        'Archivio Cloudinary non ancora configurato: inserisci cloudName e uploadPreset in src/app/cloudinary-config.ts.',
      ),
    );
  }

  if (!file.type.startsWith('image/') && !/\.(heic|heif|jpg|jpeg|png|webp)$/i.test(file.name)) {
    return Promise.reject(
      new Error('Formato non supportato: scegli un file immagine.'),
    );
  }

  if (file.size > MAX_ORIGINAL_PHOTO_BYTES) {
    return Promise.reject(
      new Error('File troppo grande (massimo 25 MB per singola foto).'),
    );
  }

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(
    CLOUDINARY_CONFIG.cloudName.trim(),
  )}/image/upload`;

  const formData = new FormData();
  formData.append('file', file);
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
        bytes: Number(body['bytes'] ?? file.size),
        originalFilename: String(body['original_filename'] ?? file.name),
      });
    };

    xhr.onerror = () => {
      reject(new Error('Errore di rete durante il caricamento della foto.'));
    };

    xhr.send(formData);
  });
}
