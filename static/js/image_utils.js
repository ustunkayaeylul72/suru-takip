/**
 * Ön yüz görsel optimizasyonu:
 * - Yüklenen fotoğrafları otomatik olarak maksimum 800x800 px boyutuna küçültür.
 * - WebP (desteklenmiyorsa JPEG) formatında sıkıştırır.
 * - Lezyon fotoğraflarına tarih damgası basabilir.
 * - Küçük önizleme görsellerini IndexedDB'de önbellekler.
 */
const ImageUtils = (() => {
  const MAX_DIM = 800;

  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function canvasToBlob(canvas, mime, quality) {
    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), mime, quality);
    });
  }

  async function compressImage(file, options = {}) {
    const { maxSize = MAX_DIM, stampDate = null } = options;
    const img = await loadImageFromFile(file);

    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;
    if (width > maxSize || height > maxSize) {
      const ratio = Math.min(maxSize / width, maxSize / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, width, height);

    if (stampDate) {
      const label = `TARIH: ${stampDate}`;
      ctx.font = "bold 16px sans-serif";
      const textWidth = ctx.measureText(label).width;
      ctx.fillStyle = "rgba(17, 24, 39, 0.78)";
      ctx.fillRect(10, height - 38, textWidth + 20, 28);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(label, 20, height - 19);
    }

    let blob = await canvasToBlob(canvas, "image/webp", 0.82);
    let ext = "webp";
    if (!blob || blob.type !== "image/webp") {
      blob = await canvasToBlob(canvas, "image/jpeg", 0.84);
      ext = "jpg";
    }

    const baseName = (file.name || "foto").replace(/\.[^.]+$/, "");
    const compressedFile = new File([blob], `${baseName}.${ext}`, {
      type: blob.type,
    });

    // Küçük kart önbelleği için 160x160 küçük görsel üret
    const thumbCanvas = document.createElement("canvas");
    const tRatio = Math.min(160 / width, 160 / height, 1);
    thumbCanvas.width = Math.max(1, Math.round(width * tRatio));
    thumbCanvas.height = Math.max(1, Math.round(height * tRatio));
    thumbCanvas.getContext("2d").drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
    const thumbDataUrl = thumbCanvas.toDataURL("image/jpeg", 0.7);

    return { file: compressedFile, thumbDataUrl, width, height };
  }

  async function cachePhotoThumb(photoPath, dataUrl) {
    if (!photoPath || !dataUrl) return;
    await CacheStore.set("thumb_" + photoPath, dataUrl);
  }

  async function getPhotoSrc(photoPath) {
    if (!photoPath) return "";
    if (navigator.onLine) return photoPath;
    const cached = await CacheStore.get("thumb_" + photoPath);
    return cached || photoPath;
  }

  return { compressImage, cachePhotoThumb, getPhotoSrc };
})();
