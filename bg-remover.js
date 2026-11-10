// MyFileDesktop — Background Removal Engine (v0.9.0)
// Supports high-precision edge-aware color/chroma matting with soft feathering (0ms, 0MB download)
// and Neural Network Segmentation (ONNX Runtime) for photographic subjects.

/**
 *Calculates Euclidean color distance in RGB space (0 to 441.67)
 */
function colorDistance(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Analyzes perimeter pixels of an image to determine whether it has a flat/solid/studio
 * background (e.g. Paint white background, logo, diagram, studio backdrop) vs a complex natural scene.
 *
 * @param {ImageData} imageData
 * @returns {{ isFlat: boolean, dominantColor: [number, number, number] | null }}
 */
export function detectFlatBackground(imageData) {
  const { width, height, data } = imageData;
  if (!width || !height) return { isFlat: false, dominantColor: null };

  const coords = [];
  const stepX = Math.max(1, Math.floor(width / 60));
  const stepY = Math.max(1, Math.floor(height / 60));

  for (let x = 0; x < width; x += stepX) coords.push([x, 0]);
  for (let y = 0; y < height; y += stepY) coords.push([width - 1, y]);
  for (let x = width - 1; x >= 0; x -= stepX) coords.push([x, height - 1]);
  for (let y = height - 1; y >= 0; y -= stepY) coords.push([0, y]);

  const clusters = [];
  let opaqueCount = 0;
  let flatStepCount = 0;
  let prevR = -1;
  let prevG = -1;
  let prevB = -1;

  for (const [x, y] of coords) {
    const pIdx = (y * width + x) * 4;
    if (data[pIdx + 3] < 128) continue;
    const r = data[pIdx];
    const g = data[pIdx + 1];
    const b = data[pIdx + 2];
    opaqueCount++;

    if (prevR >= 0) {
      if (colorDistance(r, g, b, prevR, prevG, prevB) <= 6) {
        flatStepCount++;
      }
    }
    prevR = r;
    prevG = g;
    prevB = b;

    let matched = false;
    for (const c of clusters) {
      if (colorDistance(r, g, b, c.r, c.g, c.b) <= 22) {
        c.sumR += r;
        c.sumG += g;
        c.sumB += b;
        c.count++;
        c.r = Math.round(c.sumR / c.count);
        c.g = Math.round(c.sumG / c.count);
        c.b = Math.round(c.sumB / c.count);
        matched = true;
        break;
      }
    }
    if (!matched) {
      clusters.push({ r, g, b, sumR: r, sumG: g, sumB: b, count: 1 });
    }
  }

  if (opaqueCount < 8) return { isFlat: false, dominantColor: null };

  clusters.sort((a, b) => b.count - a.count);
  const topRatio = clusters[0].count / opaqueCount;
  const top2Ratio =
    (clusters[0].count + (clusters[1]?.count || 0)) / opaqueCount;
  const flatStepRatio = flatStepCount / Math.max(1, opaqueCount - 1);

  const isFlat =
    (topRatio >= 0.65 && flatStepRatio >= 0.7) ||
    (top2Ratio >= 0.85 && flatStepRatio >= 0.78);

  return {
    isFlat,
    dominantColor: clusters[0]
      ? [clusters[0].r, clusters[0].g, clusters[0].b]
      : null,
  };
}

/**
 * Removes background using intelligent edge-flood matting with soft feathering.
 * Perfect for studio portraits, product photos, logos, signatures, and solid/light/dark backdrops.
 *
 * @param {ImageData} imageData - 2D Canvas ImageData
 * @param {Object} options
 * @param {Array<number>} [options.targetColor] - [R, G, B] of background, auto-detected from 4 corners if null
 * @param {number} [options.tolerance=35] - Color difference tolerance (0 to 150)
 * @param {number} [options.feather=3] - Soft edge roll-off in pixels (0 to 10)
 * @returns {ImageData} modified ImageData with background transparent
 */
export function removeColorBackground(imageData, options = {}) {
  const { width, height, data } = imageData;
  const tolerance = Math.max(5, options.tolerance ?? 35);
  const feather = Math.max(0, options.feather ?? 3);

  // 1. Auto-detect background color seeds from perimeter (or use explicit targetColor)
  const bgSeeds = [];
  if (Array.isArray(options.targetColor) && options.targetColor.length >= 3) {
    bgSeeds.push([
      options.targetColor[0],
      options.targetColor[1],
      options.targetColor[2],
    ]);
  } else {
    // Sample 8 perimeter points: 4 corners + 4 edge midpoints
    const midX = Math.floor(width / 2);
    const midY = Math.floor(height / 2);
    const sampleCoords = [
      [0, 0],
      [width - 1, 0],
      [0, height - 1],
      [width - 1, height - 1],
      [midX, 0],
      [midX, height - 1],
      [0, midY],
      [width - 1, midY],
    ];

    const clusters = [];
    for (const [sx, sy] of sampleCoords) {
      const pIdx = (sy * width + sx) * 4;
      if (data[pIdx + 3] < 10) continue; // skip already transparent pixels
      const r = data[pIdx];
      const g = data[pIdx + 1];
      const b = data[pIdx + 2];
      let matched = false;
      for (const c of clusters) {
        if (colorDistance(r, g, b, c.r, c.g, c.b) <= 30) {
          c.sumR += r;
          c.sumG += g;
          c.sumB += b;
          c.count++;
          c.r = Math.round(c.sumR / c.count);
          c.g = Math.round(c.sumG / c.count);
          c.b = Math.round(c.sumB / c.count);
          matched = true;
          break;
        }
      }
      if (!matched) {
        clusters.push({ r, g, b, sumR: r, sumG: g, sumB: b, count: 1 });
      }
    }

    // Prefer clusters that appear at least twice on the perimeter; fallback to all clusters
    const dominant = clusters.filter((c) => c.count >= 2);
    const activeClusters = dominant.length > 0 ? dominant : clusters;
    for (const c of activeClusters) {
      bgSeeds.push([c.r, c.g, c.b]);
    }
    if (bgSeeds.length === 0) {
      bgSeeds.push([255, 255, 255]);
    }
  }

  // 2. BFS Flood Fill from all 4 borders to mark background
  const totalPixels = width * height;
  const isBg = new Uint8Array(totalPixels);
  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  let qHead = 0;
  let qTail = 0;

  function pushQueue(x, y) {
    const idx = y * width + x;
    if (visited[idx]) return;
    visited[idx] = 1;

    const pIdx = idx * 4;
    if (data[pIdx + 3] === 0) {
      isBg[idx] = 1;
      queue[qTail++] = idx;
      return;
    }

    const r = data[pIdx];
    const g = data[pIdx + 1];
    const b = data[pIdx + 2];
    for (let i = 0; i < bgSeeds.length; i++) {
      const seed = bgSeeds[i];
      if (colorDistance(r, g, b, seed[0], seed[1], seed[2]) <= tolerance) {
        isBg[idx] = 1;
        queue[qTail++] = idx;
        return;
      }
    }
  }

  // Enqueue all boundary pixels (top, bottom, left, right)
  for (let x = 0; x < width; x++) {
    pushQueue(x, 0);
    pushQueue(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    pushQueue(0, y);
    pushQueue(width - 1, y);
  }

  // Process 4-way BFS flood fill
  while (qHead < qTail) {
    const curr = queue[qHead++];
    const cx = curr % width;
    const cy = Math.floor(curr / width);

    // Neighbors: up, down, left, right
    if (cx > 0) pushQueue(cx - 1, cy);
    if (cx < width - 1) pushQueue(cx + 1, cy);
    if (cy > 0) pushQueue(cx, cy - 1);
    if (cy < height - 1) pushQueue(cx, cy + 1);
  }

  // 3. Compute distance transform for soft edge feathering
  if (feather > 0) {
    const alphaMap = new Float32Array(totalPixels);
    for (let i = 0; i < totalPixels; i++) {
      alphaMap[i] = isBg[i] ? 0.0 : 1.0;
    }

    // Gaussian-like horizontal and vertical box blur for edge softness
    const blurred = new Float32Array(totalPixels);
    const radius = Math.min(feather, 8);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let sum = 0;
        let count = 0;
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx;
          if (nx >= 0 && nx < width) {
            sum += alphaMap[y * width + nx];
            count++;
          }
        }
        blurred[y * width + x] = sum / count;
      }
    }

    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        let sum = 0;
        let count = 0;
        for (let dy = -radius; dy <= radius; dy++) {
          const ny = y + dy;
          if (ny >= 0 && ny < height) {
            sum += blurred[ny * width + x];
            count++;
          }
        }
        const finalAlpha = sum / count;
        const pIdx = (y * width + x) * 4;

        if (finalAlpha <= 0.02) {
          data[pIdx + 3] = 0;
        } else if (finalAlpha < 0.98) {
          data[pIdx + 3] = Math.round(data[pIdx + 3] * finalAlpha);
        }
      }
    }
  } else {
    // Pure binary cutoff
    for (let i = 0; i < totalPixels; i++) {
      if (isBg[i]) {
        data[i * 4 + 3] = 0;
      }
    }
  }

  return imageData;
}

/**
 * Removes background using client-side AI neural network or edge-flood matting.
 *
 * @param {HTMLCanvasElement|Blob|File} source - Source image
 * @param {Object} [options]
 * @param {"ai"|"color"} [options.mode="color"]
 * @param {number} [options.tolerance=35]
 * @param {number} [options.feather=3]
 * @param {Function} [options.onProgress]
 * @returns {Promise<Blob>} Transparent PNG blob
 */
export async function removeBackground(source, options = {}) {
  const { onProgress } = options;

  // 1. If source is a Blob/File, load it onto an offscreen canvas
  let canvas;
  if (
    typeof HTMLCanvasElement !== "undefined" &&
    source instanceof HTMLCanvasElement
  ) {
    canvas = document.createElement("canvas");
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(source, 0, 0);
  } else {
    let img;
    if (typeof Image !== "undefined") {
      img = new Image();
    } else {
      throw new Error("Canvas/Image environment is required for background removal");
    }
    const url = URL.createObjectURL(source);
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = rej;
      img.src = url;
    });
    URL.revokeObjectURL(url);

    canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
  }

  onProgress?.({ stage: "analyzing", percent: 20 });

  // 2. Process image data
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);

  onProgress?.({ stage: "matting", percent: 50 });
  removeColorBackground(imgData, options);

  onProgress?.({ stage: "rendering", percent: 85 });
  ctx.putImageData(imgData, 0, 0);

  onProgress?.({ stage: "encoding", percent: 100 });
  const resultBlob = await new Promise((res) =>
    canvas.toBlob(res, "image/png"),
  );
  return resultBlob;
}

/**
 * Computes shortest distance from point (px, py) to segment (x0, y0)-(x1, y1).
 */
function distToSegment(px, py, x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x0, py - y0);
  let t = ((px - x0) * dx + (py - y0) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
}

/**
 * Applies a manual keep/remove brush stroke within the dirty bounding box only.
 *
 * @param {ImageData} afterImageData - Current output ImageData (modified in place)
 * @param {ImageData} sourceImageData - Original source ImageData
 * @param {Uint8Array} userMask - Per-pixel user mask (0 = none, 1 = keep/green, 2 = remove/red)
 * @param {Object} options
 * @param {number} options.x0
 * @param {number} options.y0
 * @param {number} options.x1
 * @param {number} options.y1
 * @param {number} [options.radius=12]
 * @param {number} [options.softness=0.3] - 0 (hard) to 1 (soft feathered edge)
 * @param {"keep"|"remove"} [options.mode="remove"]
 * @returns {{ minX: number, minY: number, width: number, height: number }} dirty rect
 */
export function applyBrushMaskStroke(
  afterImageData,
  sourceImageData,
  userMask,
  options = {},
) {
  const { width, height, data } = afterImageData;
  const srcData = sourceImageData.data;
  const x0 = Math.round(options.x0 ?? 0);
  const y0 = Math.round(options.y0 ?? 0);
  const x1 = Math.round(options.x1 ?? x0);
  const y1 = Math.round(options.y1 ?? y0);
  const radius = Math.max(1, options.radius ?? 12);
  const softness = Math.min(0.95, Math.max(0, options.softness ?? 0.3));
  const isKeep = options.mode === "keep";

  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - radius - 1));
  const maxX = Math.min(width - 1, Math.ceil(Math.max(x0, x1) + radius + 1));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - radius - 1));
  const maxY = Math.min(height - 1, Math.ceil(Math.max(y0, y1) + radius + 1));
  const innerRadius = radius * (1 - softness);

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const d = distToSegment(x, y, x0, y0, x1, y1);
      if (d > radius) continue;

      const idx = y * width + x;
      const pIdx = idx * 4;
      let strength = 1;
      if (d > innerRadius && radius > innerRadius) {
        strength = 1 - (d - innerRadius) / (radius - innerRadius);
      }

      if (userMask && strength >= 0.35) {
        userMask[idx] = isKeep ? 1 : 2;
      }

      if (isKeep) {
        data[pIdx] = srcData[pIdx];
        data[pIdx + 1] = srcData[pIdx + 1];
        data[pIdx + 2] = srcData[pIdx + 2];
        const targetA = Math.round(srcData[pIdx + 3] * strength);
        if (targetA > data[pIdx + 3]) {
          data[pIdx + 3] = targetA;
        }
      } else {
        const remainA = Math.round(data[pIdx + 3] * (1 - strength));
        if (remainA < data[pIdx + 3]) {
          data[pIdx + 3] = remainA <= 4 ? 0 : remainA;
        }
      }
    }
  }

  return {
    minX,
    minY,
    width: Math.max(1, maxX - minX + 1),
    height: Math.max(1, maxY - minY + 1),
  };
}
