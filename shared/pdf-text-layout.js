function textItem(item, viewport) {
  if (!item.str?.trim() || !item.transform) return null;
  const [x, y] = viewport.convertToViewportPoint(
    item.transform[4],
    item.transform[5],
  );
  return {
    x,
    y,
    width: item.width,
    height: Math.max(1, item.height),
    text: item.str.trim(),
  };
}

function rowsFrom(items) {
  const rows = [];
  for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows.at(-1);
    if (row && Math.abs(row.y - item.y) < Math.max(2, item.height * 0.33))
      row.items.push(item);
    else rows.push({ y: item.y, items: [item] });
  }
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    row.cells = [];
    let previous;
    for (const item of row.items) {
      const gap = previous ? item.x - previous.x - previous.width : Infinity;
      if (gap > Math.max(12, item.height * 1.2))
        row.cells.push({ x: item.x, text: item.text });
      else row.cells.at(-1).text += " " + item.text;
      previous = item;
    }
    row.text = row.cells.map((cell) => cell.text).join(" ");
  }
  return rows;
}

export function extractPdfRows(content, viewport, region) {
  const items = content.items
    .map((item) => textItem(item, viewport))
    .filter(Boolean);
  return rowsFrom(
    region
      ? items.filter(
          (item) =>
            item.x < region[2] &&
            item.x + item.width > region[0] &&
            item.y > region[1] &&
            item.y - item.height < region[3],
        )
      : items,
  );
}
