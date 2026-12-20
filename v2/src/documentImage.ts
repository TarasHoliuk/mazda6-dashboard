// Preserve small JPEG scans without copying APP metadata or thumbnails.
// Fall back to canvas for EXIF orientation and other formats.
function scanBytes(bytes: Uint8Array) {
  if (bytes[0] !== 255 || bytes[1] !== 216) return;
  const parts = [bytes.slice(0, 2)];
  let supported = false;
  segments: for (let i = 2; i + 4 < bytes.length; ) {
    if (bytes[i] !== 255) return;
    const tag = bytes[i + 1],
      size = bytes[i + 2] * 256 + bytes[i + 3];
    if (size < 2 || i + 2 + size > bytes.length) return;
    if (tag === 192 || tag === 194) supported = true;
    if (tag === 225) return;
    if (tag === 218 && supported) {
      for (let j = i + size + 2; j < bytes.length - 1; j++) {
        if (bytes[j] !== 255) continue;
        const k = bytes[j + 1];
        if (k === 0 || (k >= 208 && k <= 215)) continue;
        if (k !== 217) {
          parts.push(bytes.slice(i, j));
          i = j;
          continue segments;
        }
        parts.push(bytes.slice(i, j + 2));
        return btoa(
          parts
            .map((part) => {
              let s = "";
              for (let p = 0; p < part.length; p += 8192)
                s += String.fromCharCode(...part.subarray(p, p + 8192));
              return s;
            })
            .join(""),
        );
      }
      return;
    }
    if (tag < 224) parts.push(bytes.slice(i, i + size + 2));
    i += size + 2;
  }
}
export async function encode(file: File) {
  if (!/image\/(png|jpeg|webp)$/.test(file.type) || file.size > 12000000)
    throw Error();
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    if (scale === 1 && file.type === "image/jpeg" && file.size < 630000) {
      const scan = scanBytes(new Uint8Array(await file.arrayBuffer()));
      if (scan) return scan;
    }
    const c = document.createElement("canvas");
    c.width = Math.round(image.width * scale);
    c.height = Math.round(image.height * scale);
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(image, 0, 0, c.width, c.height);
    for (const quality of [0.93, 0.84, 0.74, 0.62]) {
      const encoded = c.toDataURL("image/jpeg", quality).split(",")[1];
      if (encoded.length < 850000) return encoded;
    }
    throw Error("Зменште розмір фото.");
  } finally {
    image.close();
  }
}
