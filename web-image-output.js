import { createCanvas, exportCanvas } from "./image-engine.js";
// Used by web conversion and its size estimate, so dimensions/alpha/encoding agree.
export async function prepareWebImage(group, o) {
  const vertical = o.operation === "merge" && o.direction === "vertical";
  let w, h;
  if (o.operation === "merge") {
    w = vertical
      ? Math.max(...group.map((e) => e.width))
      : group.reduce((n, e) => n + e.width, 0);
    h = vertical
      ? group.reduce((n, e) => n + e.height, 0)
      : Math.max(...group.map((e) => e.height));
  } else {
    w =
      o.operation === "resize"
        ? o.width
        : o.operation === "rotate"
          ? group[0].height
          : group[0].width;
    h =
      o.operation === "resize"
        ? Math.max(1, Math.round((group[0].height * w) / group[0].width))
        : o.operation === "rotate"
          ? group[0].width
          : group[0].height;
  }
  const c = createCanvas(w, h),
    g = c.getContext("2d");
  try {
    if (o.operation === "merge" || o.format === "jpg") {
      g.fillStyle = o.background;
      g.fillRect(0, 0, w, h);
    }
    let x = 0,
      y = 0;
    for (const e of group) {
      const img = await createImageBitmap(e.file);
      try {
        if (o.operation === "rotate") {
          g.translate(w, 0);
          g.rotate(Math.PI / 2);
          g.drawImage(img, 0, 0);
        } else if (o.operation === "merge") {
          g.drawImage(img, x, y);
          if (vertical) y += e.height;
          else x += e.width;
        } else g.drawImage(img, 0, 0, w, h);
      } finally {
        img.close();
      }
    }
    return {
      blob: await exportCanvas(c, o.format, o.quality, o.background),
      width: w,
      height: h,
    };
  } finally {
    c.width = c.height = 1;
  }
}
