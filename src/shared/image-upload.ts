export const IMAGE_UPLOAD_TARGET_BYTES = 9 * 1024 * 1024;
export const IMAGE_UPLOAD_MAX_EDGE = 3840;

const SUPPORTED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export type PreparedImage = {
  file: File;
  compressed: boolean;
  originalBytes: number;
  finalBytes: number;
};

export function shouldCompressImage(file: Pick<File, 'type' | 'size'>): boolean {
  return SUPPORTED_IMAGE_TYPES.has(file.type) && file.size > IMAGE_UPLOAD_TARGET_BYTES;
}

export function fitWithinMaxEdge(width: number, height: number, maxEdge = IMAGE_UPLOAD_MAX_EDGE) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function buildWebpName(name: string): string {
  return `${name.replace(/\.[^.]+$/, '')}.webp`;
}

export function formatMegabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function canvasToWebp(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('浏览器无法生成 WebP 图片'));
    }, 'image/webp', quality);
  });
}

export async function prepareImageForUpload(file: File): Promise<PreparedImage> {
  if (!SUPPORTED_IMAGE_TYPES.has(file.type) || !shouldCompressImage(file)) {
    return { file, compressed: false, originalBytes: file.size, finalBytes: file.size };
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('图片解码失败，请换用标准 PNG、JPEG 或 WebP 文件');
  }

  try {
    let dimensions = fitWithinMaxEdge(bitmap.width, bitmap.height);
    let quality = 0.86;
    const canvas = document.createElement('canvas');

    for (let attempt = 0; attempt < 10; attempt += 1) {
      canvas.width = dimensions.width;
      canvas.height = dimensions.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('浏览器无法创建图片压缩画布');
      context.clearRect(0, 0, dimensions.width, dimensions.height);
      context.drawImage(bitmap, 0, 0, dimensions.width, dimensions.height);

      const blob = await canvasToWebp(canvas, quality);
      if (blob.size <= IMAGE_UPLOAD_TARGET_BYTES) {
        const output = new File([blob], buildWebpName(file.name), { type: 'image/webp' });
        return {
          file: output,
          compressed: true,
          originalBytes: file.size,
          finalBytes: output.size,
        };
      }

      if (quality > 0.58) {
        quality = Math.max(0.58, quality - 0.07);
      } else {
        dimensions = {
          width: Math.max(1, Math.round(dimensions.width * 0.85)),
          height: Math.max(1, Math.round(dimensions.height * 0.85)),
        };
      }
    }

    throw new Error('图片压缩后仍超过 9 MB，请换用分辨率更低的图片');
  } finally {
    bitmap.close();
  }
}
