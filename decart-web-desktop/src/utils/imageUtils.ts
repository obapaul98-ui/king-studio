/**
 * Resizes and compresses an image file before sending it to the AI model.
 * Most AI models don't need multi-megapixel images for reference, and
 * large files can cause WebRTC signaling timeouts.
 */
export async function optimizeReferenceImage(
  file: File | Blob,
  maxDimension = 1024,
  quality = 0.85
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target?.result as string;
      img.onload = () => {
        const canvas = document.createElement("canvas");
        let width = img.width;
        let height = img.height;

        // Calculate aspect ratio resizing
        if (width > height) {
          if (width > maxDimension) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          }
        } else {
          if (height > maxDimension) {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }

        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Could not get canvas context"));
          return;
        }

        ctx.drawImage(img, 0, 0, width, height);

        // Export as compressed WebP or JPEG
        canvas.toBlob(
          (blob) => {
            if (blob) {
              console.log(
                `[ImageUtils] Optimized: ${width}x${height}, ${(blob.size / 1024).toFixed(1)}KB`
              );
              resolve(blob);
            } else {
              reject(new Error("Canvas toBlob failed"));
            }
          },
          "image/jpeg",
          quality
        );
      };
      img.onerror = () => reject(new Error("Image loading failed"));
    };
    reader.onerror = () => reject(new Error("FileReader failed"));
  });
}
