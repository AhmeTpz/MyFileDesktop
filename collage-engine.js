// MyFileDesktop — Multi-Photo Collage Engine (v0.10.0)
// Supports UNLIMITED images (2 to 20+), diverse templates (Hero, Grid, Masonry, Polaroid, Strips),
// custom borders, corner radius, tilts, and high-DPI rendering.

export const COLLAGE_TEMPLATES = {
  "2-h": { id: "2-h", name: "2 Yan Yana (1×2)", count: 2, icon: "▥" },
  "2-v": { id: "2-v", name: "2 Alt Alta (2×1)", count: 2, icon: "日" },
  "3-split": {
    id: "3-split",
    name: "3 Fotoğraf (1 Büyük + 2 Küçük)",
    count: 3,
    icon: "◫",
  },
  "3-h": { id: "3-h", name: "3 Sütun (1×3)", count: 3, icon: "川" },
  "4-grid": { id: "4-grid", name: "4 Eşit Izgara (2×2)", count: 4, icon: "田" },
  "4-feature": {
    id: "4-feature",
    name: "4 Fotoğraf (1 Üst + 3 Alt)",
    count: 4,
    icon: "☲",
  },
  "6-grid": { id: "6-grid", name: "6 Fotoğraf (2×3)", count: 6, icon: "⚏" },
};

export function autoTemplateForCount(count) {
  if (count <= 2) return "2-h";
  if (count === 3) return "3-split";
  if (count === 4) return "4-grid";
  return "6-grid";
}

export const COLLAGE_LAYOUTS = [
  { id: "auto-grid", name: "Eşit Izgara (Grid)", icon: "田", min: 2 },
  { id: "freeform", name: "Serbest Mod (Taşı / Boyutlandır)", icon: "🖐", min: 2 },
  { id: "hero-left", name: "Sol Büyük (Hero)", icon: "◫", min: 2 },
  { id: "hero-top", name: "Üst Büyük (Hero)", icon: "☲", min: 2 },
  { id: "masonry", name: "Asimetrik (Masonry)", icon: "▥", min: 3 },
  { id: "polaroid", name: "Polaroid / Eğik", icon: "🎴", min: 2 },
  { id: "strip-v", name: "Dikey Şerit (Photobooth)", icon: "目", min: 2 },
  { id: "strip-h", name: "Yatay Şerit (Panorama)", icon: "川", min: 2 },
];

/**
 * Computes bounding boxes and transforms for N images in given template.
 */
export function getCollageLayout({
  template = "auto-grid",
  imageCount,
  width = 1200,
  height = 1200,
  gap = 12,
  radius = 0,
  borderWidth = 0,
  borderColor = "#ffffff",
  tilt = 0,
}) {
  const count = Math.max(1, imageCount ?? COLLAGE_TEMPLATES[template]?.count ?? 4);
  const outerPad = gap;
  const innerW = width - outerPad * 2;
  const innerH = height - outerPad * 2;
  const cells = [];

  switch (template) {
    case "2-h": {
      const cellW = (innerW - gap) / 2;
      cells.push(
        { x: outerPad, y: outerPad, width: cellW, height: innerH, radius, angle: 0 },
        { x: outerPad + cellW + gap, y: outerPad, width: cellW, height: innerH, radius, angle: 0 },
      );
      break;
    }
    case "2-v": {
      const cellH = (innerH - gap) / 2;
      cells.push(
        { x: outerPad, y: outerPad, width: innerW, height: cellH, radius, angle: 0 },
        { x: outerPad, y: outerPad + cellH + gap, width: innerW, height: cellH, radius, angle: 0 },
      );
      break;
    }
    case "3-split": {
      const leftW = (innerW - gap) * 0.55;
      const rightW = innerW - gap - leftW;
      const rightH = (innerH - gap) / 2;
      cells.push(
        { x: outerPad, y: outerPad, width: leftW, height: innerH, radius, angle: 0 },
        { x: outerPad + leftW + gap, y: outerPad, width: rightW, height: rightH, radius, angle: 0 },
        { x: outerPad + leftW + gap, y: outerPad + rightH + gap, width: rightW, height: rightH, radius, angle: 0 },
      );
      break;
    }
    case "3-h": {
      const cellW = (innerW - gap * 2) / 3;
      for (let i = 0; i < 3; i++) {
        cells.push({ x: outerPad + i * (cellW + gap), y: outerPad, width: cellW, height: innerH, radius, angle: 0 });
      }
      break;
    }
    case "4-grid": {
      const cellW = (innerW - gap) / 2;
      const cellH = (innerH - gap) / 2;
      cells.push(
        { x: outerPad, y: outerPad, width: cellW, height: cellH, radius, angle: 0 },
        { x: outerPad + cellW + gap, y: outerPad, width: cellW, height: cellH, radius, angle: 0 },
        { x: outerPad, y: outerPad + cellH + gap, width: cellW, height: cellH, radius, angle: 0 },
        { x: outerPad + cellW + gap, y: outerPad + cellH + gap, width: cellW, height: cellH, radius, angle: 0 },
      );
      break;
    }
    case "4-feature": {
      const topH = (innerH - gap) * 0.6;
      const bottomH = innerH - gap - topH;
      const bottomW = (innerW - gap * 2) / 3;
      cells.push({ x: outerPad, y: outerPad, width: innerW, height: topH, radius, angle: 0 });
      for (let i = 0; i < 3; i++) {
        cells.push({ x: outerPad + i * (bottomW + gap), y: outerPad + topH + gap, width: bottomW, height: bottomH, radius, angle: 0 });
      }
      break;
    }
    case "6-grid": {
      const cols = 3;
      const rows = 2;
      const cellW = (innerW - gap * (cols - 1)) / cols;
      const cellH = (innerH - gap * (rows - 1)) / rows;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          cells.push({
            x: outerPad + c * (cellW + gap),
            y: outerPad + r * (cellH + gap),
            width: cellW,
            height: cellH,
            radius,
            angle: 0,
          });
        }
      }
      break;
    }
    case "hero-left": {
      if (count === 1) {
        cells.push({ x: outerPad, y: outerPad, width: innerW, height: innerH, radius, angle: 0 });
      } else {
        const heroW = (innerW - gap) * (count >= 5 ? 0.6 : 0.55);
        const rightW = innerW - gap - heroW;
        cells.push({
          x: outerPad,
          y: outerPad,
          width: heroW,
          height: innerH,
          radius,
          angle: 0,
          borderWidth,
          borderColor,
        });

        const subCount = count - 1;
        // If subCount <= 4, stack vertically; else 2 columns on the right
        const subCols = subCount > 4 ? 2 : 1;
        const subRows = Math.ceil(subCount / subCols);
        const subCellW = (rightW - gap * (subCols - 1)) / subCols;
        const subCellH = (innerH - gap * (subRows - 1)) / subRows;

        for (let i = 0; i < subCount; i++) {
          const col = i % subCols;
          const row = Math.floor(i / subCols);
          cells.push({
            x: outerPad + heroW + gap + col * (subCellW + gap),
            y: outerPad + row * (subCellH + gap),
            width: subCellW,
            height: subCellH,
            radius,
            angle: 0,
            borderWidth,
            borderColor,
          });
        }
      }
      break;
    }

    case "hero-top": {
      if (count === 1) {
        cells.push({ x: outerPad, y: outerPad, width: innerW, height: innerH, radius, angle: 0 });
      } else {
        const heroH = (innerH - gap) * 0.55;
        const bottomH = innerH - gap - heroH;
        cells.push({
          x: outerPad,
          y: outerPad,
          width: innerW,
          height: heroH,
          radius,
          angle: 0,
          borderWidth,
          borderColor,
        });

        const subCount = count - 1;
        const subCols = Math.min(subCount, 5);
        const subRows = Math.ceil(subCount / subCols);
        const subCellW = (innerW - gap * (subCols - 1)) / subCols;
        const subCellH = (bottomH - gap * (subRows - 1)) / subRows;

        for (let i = 0; i < subCount; i++) {
          const col = i % subCols;
          const row = Math.floor(i / subCols);
          cells.push({
            x: outerPad + col * (subCellW + gap),
            y: outerPad + heroH + gap + row * (subCellH + gap),
            width: subCellW,
            height: subCellH,
            radius,
            angle: 0,
            borderWidth,
            borderColor,
          });
        }
      }
      break;
    }

    case "strip-v": {
      const cellH = (innerH - gap * (count - 1)) / count;
      for (let i = 0; i < count; i++) {
        cells.push({
          x: outerPad,
          y: outerPad + i * (cellH + gap),
          width: innerW,
          height: cellH,
          radius,
          angle: 0,
          borderWidth,
          borderColor,
        });
      }
      break;
    }

    case "strip-h": {
      const cellW = (innerW - gap * (count - 1)) / count;
      for (let i = 0; i < count; i++) {
        cells.push({
          x: outerPad + i * (cellW + gap),
          y: outerPad,
          width: cellW,
          height: innerH,
          radius,
          angle: 0,
          borderWidth,
          borderColor,
        });
      }
      break;
    }

    case "masonry": {
      // Staggered columns
      const cols = count <= 3 ? 2 : count <= 7 ? 3 : 4;
      const colW = (innerW - gap * (cols - 1)) / cols;
      const colHeights = new Array(cols).fill(outerPad);
      const itemsPerCol = Math.ceil(count / cols);

      for (let i = 0; i < count; i++) {
        // Pick the shortest column
        let shortestCol = 0;
        for (let c = 1; c < cols; c++) {
          if (colHeights[c] < colHeights[shortestCol]) shortestCol = c;
        }

        // Vary heights slightly for authentic masonry feel
        const isTall = (i % 2 === 0);
        const targetH = isTall ? (innerH / itemsPerCol) * 1.15 : (innerH / itemsPerCol) * 0.85;
        const cellH = Math.min(targetH, innerH - (colHeights[shortestCol] - outerPad) - gap);

        cells.push({
          x: outerPad + shortestCol * (colW + gap),
          y: colHeights[shortestCol],
          width: colW,
          height: Math.max(50, cellH),
          radius,
          angle: 0,
          borderWidth,
          borderColor,
        });

        colHeights[shortestCol] += cellH + gap;
      }
      break;
    }

    case "polaroid": {
      // Grid with randomized/preset playful angles and polaroid borders
      const cols = count <= 2 ? count : count <= 4 ? 2 : count <= 9 ? 3 : 4;
      const rows = Math.ceil(count / cols);
      const cellW = (innerW - gap * (cols - 1)) / cols;
      const cellH = (innerH - gap * (rows - 1)) / rows;
      const angles = [-3.5, 2.8, -2.0, 3.2, -1.8, 2.4, -3.0, 1.9, -2.5, 3.0, -1.5, 2.2];

      for (let i = 0; i < count; i++) {
        const r = Math.floor(i / cols);
        const c = i % cols;
        const assignedAngle = tilt !== 0 ? (tilt * (i % 2 === 0 ? 1 : -1)) : (angles[i % angles.length]);
        cells.push({
          x: outerPad + c * (cellW + gap),
          y: outerPad + r * (cellH + gap),
          width: cellW,
          height: cellH,
          radius: Math.max(radius, 4),
          angle: assignedAngle,
          borderWidth: Math.max(borderWidth, 8),
          borderColor: borderColor || "#ffffff",
          shadow: true,
        });
      }
      break;
    }

    case "freeform": {
      // Pleasant staggered scatter layout with natural photo frames
      const cols = count <= 2 ? count : count <= 4 ? 2 : count <= 6 ? 3 : 4;
      const rows = Math.ceil(count / cols);
      const cellW = (innerW - gap * (cols - 1)) / cols;
      const cellH = (innerH - gap * (rows - 1)) / rows;
      const angles = [-3.5, 3.0, -2.0, 4.0, -3.0, 2.5, -4.0, 3.5];

      for (let i = 0; i < count; i++) {
        const c = i % cols;
        const r = Math.floor(i / cols);
        cells.push({
          x: outerPad + c * (cellW + gap),
          y: outerPad + r * (cellH + gap),
          width: cellW,
          height: cellH,
          radius: Math.max(radius, 4),
          angle: tilt !== 0 ? (tilt * (i % 2 === 0 ? 1 : -1)) : angles[i % angles.length],
          borderWidth: Math.max(borderWidth, 8),
          borderColor: borderColor || "#ffffff",
          shadow: true,
        });
      }
      break;
    }

    case "auto-grid":
    default: {
      // Optimal NxM grid for any count
      let cols = 1;
      let rows = 1;
      if (count === 2) {
        cols = width >= height ? 2 : 1;
        rows = width >= height ? 1 : 2;
      } else if (count === 3) {
        cols = 3;
        rows = 1;
      } else if (count === 4) {
        cols = 2;
        rows = 2;
      } else if (count <= 6) {
        cols = 3;
        rows = 2;
      } else if (count <= 8) {
        cols = 4;
        rows = 2;
      } else if (count <= 9) {
        cols = 3;
        rows = 3;
      } else if (count <= 12) {
        cols = 4;
        rows = 3;
      } else if (count <= 16) {
        cols = 4;
        rows = 4;
      } else {
        cols = 5;
        rows = Math.ceil(count / 5);
      }

      const cellW = (innerW - gap * (cols - 1)) / cols;
      const cellH = (innerH - gap * (rows - 1)) / rows;

      for (let i = 0; i < count; i++) {
        const r = Math.floor(i / cols);
        const c = i % cols;
        cells.push({
          x: outerPad + c * (cellW + gap),
          y: outerPad + r * (cellH + gap),
          width: cellW,
          height: cellH,
          radius,
          angle: tilt,
          borderWidth,
          borderColor,
        });
      }
      break;
    }
  }

  return cells;
}

export function drawRoundedRect(ctx, x, y, width, height, radius) {
  if (radius <= 0) {
    ctx.rect(x, y, width, height);
    return;
  }
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

export function drawCoverImage(ctx, img, x, y, width, height) {
  const imgRatio = img.width / img.height;
  const targetRatio = width / height;
  let sx, sy, sw, sh;

  if (imgRatio > targetRatio) {
    sh = img.height;
    sw = img.height * targetRatio;
    sx = (img.width - sw) / 2;
    sy = 0;
  } else {
    sw = img.width;
    sh = img.width / targetRatio;
    sx = 0;
    sy = (img.height - sh) / 2;
  }

  ctx.drawImage(img, sx, sy, sw, sh, x, y, width, height);
}

export function renderCollageToCanvas({
  canvas,
  cells,
  images = [],
  background = "#ffffff",
}) {
  const ctx = canvas.getContext("2d");
  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (background && background !== "transparent") {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  cells.forEach((cell, i) => {
    const img = images[i % images.length];
    ctx.save();

    const cx = cell.x + cell.width / 2;
    const cy = cell.y + cell.height / 2;

    if (cell.angle) {
      ctx.translate(cx, cy);
      ctx.rotate((cell.angle * Math.PI) / 180);
      ctx.translate(-cx, -cy);
    }

    if (cell.shadow) {
      ctx.shadowColor = "rgba(0, 0, 0, 0.28)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetX = 3;
      ctx.shadowOffsetY = 4;
    }

    // Outer Border / Frame
    if (cell.borderWidth && cell.borderWidth > 0) {
      ctx.fillStyle = cell.borderColor || "#ffffff";
      drawRoundedRect(ctx, cell.x, cell.y, cell.width, cell.height, cell.radius);
      ctx.fill();

      // Reset shadow before drawing image inside
      ctx.shadowColor = "transparent";

      const bw = cell.borderWidth;
      const innerX = cell.x + bw;
      const innerY = cell.y + bw;
      const innerW = Math.max(10, cell.width - bw * 2);
      const innerH = Math.max(10, cell.height - bw * 2);
      const innerRad = Math.max(0, cell.radius - bw / 2);

      ctx.save();
      drawRoundedRect(ctx, innerX, innerY, innerW, innerH, innerRad);
      ctx.clip();

      if (img && img.width && img.height) {
        drawCoverImage(ctx, img, innerX, innerY, innerW, innerH);
      } else {
        ctx.fillStyle = "#dcdcdc";
        ctx.fillRect(innerX, innerY, innerW, innerH);
      }
      ctx.restore();
    } else {
      drawRoundedRect(ctx, cell.x, cell.y, cell.width, cell.height, cell.radius);
      ctx.clip();

      if (img && img.width && img.height) {
        drawCoverImage(ctx, img, cell.x, cell.y, cell.width, cell.height);
      } else {
        ctx.fillStyle = "#e0e0e0";
        ctx.fillRect(cell.x, cell.y, cell.width, cell.height);
        ctx.fillStyle = "#888888";
        ctx.font = "bold 16px Tahoma, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(`Fotoğraf ${i + 1}`, cx, cy);
      }
    }

    ctx.restore();
  });

  ctx.restore();
}

/**
 * Checks whether point (px, py) lies inside a rectangle centered at (photo.x + photo.width/2, photo.y + photo.height/2)
 * rotated by photo.angle degrees.
 */
export function pointInRotatedRect(px, py, photo) {
  const cx = photo.x + photo.width / 2;
  const cy = photo.y + photo.height / 2;
  const rad = (-(photo.angle || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = px - cx;
  const dy = py - cy;
  const lx = cos * dx - sin * dy;
  const ly = sin * dx + cos * dy;

  const halfW = photo.width / 2;
  const halfH = photo.height / 2;

  return Math.abs(lx) <= halfW && Math.abs(ly) <= halfH;
}

/**
 * Checks if point (px, py) hits any corner or edge resize handle of a photo.
 * Returns "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" or null.
 */
export function getHitHandle(px, py, photo, hitRadius = 24) {
  const cx = photo.x + photo.width / 2;
  const cy = photo.y + photo.height / 2;
  const rad = (-(photo.angle || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = px - cx;
  const dy = py - cy;
  const lx = cos * dx - sin * dy;
  const ly = sin * dx + cos * dy;

  const halfW = photo.width / 2;
  const halfH = photo.height / 2;

  // 1. Corners (NW, NE, SE, SW)
  if (Math.hypot(lx - halfW, ly - halfH) <= hitRadius) return "se";
  if (Math.hypot(lx + halfW, ly - halfH) <= hitRadius) return "sw";
  if (Math.hypot(lx - halfW, ly + halfH) <= hitRadius) return "ne";
  if (Math.hypot(lx + halfW, ly + halfH) <= hitRadius) return "nw";

  // 2. Edges (Width: E, W / Height: N, S)
  if (Math.hypot(lx - halfW, ly) <= hitRadius) return "e";
  if (Math.hypot(lx + halfW, ly) <= hitRadius) return "w";
  if (Math.hypot(lx, ly + halfH) <= hitRadius) return "n";
  if (Math.hypot(lx, ly - halfH) <= hitRadius) return "s";

  return null;
}

/**
 * Draws an individual freeform photo with optional frame, shadow, and selection box.
 */
export function drawFreeformPhoto(
  ctx,
  photo,
  isSelected = false,
  isExporting = false,
  zoom = 1.0,
) {
  const {
    x,
    y,
    width,
    height,
    angle = 0,
    radius = 0,
    borderWidth = 0,
    borderColor = "#ffffff",
    shadow = true,
    img,
  } = photo;

  const cx = x + width / 2;
  const cy = y + height / 2;
  const halfW = width / 2;
  const halfH = height / 2;

  ctx.save();
  ctx.translate(cx, cy);
  if (angle) {
    ctx.rotate((angle * Math.PI) / 180);
  }

  // Soft drop shadow
  if (shadow) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetX = 3;
    ctx.shadowOffsetY = 5;
  }

  if (borderWidth > 0) {
    if (borderColor && borderColor !== "transparent") {
      ctx.fillStyle = borderColor;
      drawRoundedRect(ctx, -halfW, -halfH, width, height, radius);
      ctx.fill();
    }

    // Turn off shadow before drawing interior image
    ctx.shadowColor = "transparent";

    const bw = borderWidth;
    const innerW = Math.max(10, width - bw * 2);
    const innerH = Math.max(10, height - bw * 2);
    const innerRad = Math.max(0, radius - bw / 2);

    ctx.save();
    drawRoundedRect(ctx, -halfW + bw, -halfH + bw, innerW, innerH, innerRad);
    ctx.clip();

    if (img && (img.naturalWidth || img.width) && (img.naturalHeight || img.height)) {
      drawCoverImage(ctx, img, -halfW + bw, -halfH + bw, innerW, innerH);
    } else {
      ctx.fillStyle = "#dcdcdc";
      ctx.fillRect(-halfW + bw, -halfH + bw, innerW, innerH);
    }
    ctx.restore();
  } else {
    drawRoundedRect(ctx, -halfW, -halfH, width, height, radius);
    ctx.clip();

    if (img && (img.naturalWidth || img.width) && (img.naturalHeight || img.height)) {
      drawCoverImage(ctx, img, -halfW, -halfH, width, height);
    } else {
      ctx.fillStyle = "#e0e0e0";
      ctx.fillRect(-halfW, -halfH, width, height);
    }
  }

  // Windows XP Luna selection highlight and 8 resize handles
  if (isSelected && !isExporting) {
    ctx.shadowColor = "transparent";

    // Zoom-adaptive sizing so handles and borders are always crisp and visible on screen
    const safeZoom = Math.max(0.15, Math.min(3.0, zoom || 1.0));
    const handleSize = Math.max(12, Math.round(10 / safeZoom));
    const lineWidth = Math.max(2, Math.round(1.8 / safeZoom));
    const dashLength = Math.max(3, Math.round(4 / safeZoom));

    // Outer dashed blue selection box
    ctx.strokeStyle = "#0055ea";
    ctx.lineWidth = lineWidth;
    ctx.setLineDash([dashLength, dashLength]);
    ctx.strokeRect(-halfW - 2, -halfH - 2, width + 4, height + 4);

    // 8 Resize handles (4 corners + 4 edge midpoints)
    ctx.setLineDash([]);
    ctx.strokeStyle = "#0055ea";
    ctx.lineWidth = Math.max(1.5, Math.round(1.2 / safeZoom));

    const handles = [
      // Corners
      { id: "nw", x: -halfW - 2, y: -halfH - 2, bg: "#ffffff" },
      { id: "ne", x: halfW + 2, y: -halfH - 2, bg: "#ffffff" },
      { id: "sw", x: -halfW - 2, y: halfH + 2, bg: "#ffffff" },
      { id: "se", x: halfW + 2, y: halfH + 2, bg: "#dbe9ff" }, // highlight primary corner
      // Edges for adjusting width (E, W) and height (N, S)
      { id: "n", x: 0, y: -halfH - 2, bg: "#ffffff" },
      { id: "s", x: 0, y: halfH + 2, bg: "#ffffff" },
      { id: "w", x: -halfW - 2, y: 0, bg: "#ffffff" },
      { id: "e", x: halfW + 2, y: 0, bg: "#ffffff" },
    ];

    handles.forEach((h) => {
      ctx.fillStyle = h.bg;
      ctx.fillRect(h.x - handleSize / 2, h.y - handleSize / 2, handleSize, handleSize);
      ctx.strokeRect(h.x - handleSize / 2, h.y - handleSize / 2, handleSize, handleSize);
    });
  }

  ctx.restore();
}
