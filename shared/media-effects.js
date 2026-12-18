export function fadeGain(t, duration, o) {
  return Math.max(
    0,
    Math.min(
      1,
      o.fadeIn ? t / o.fadeIn : 1,
      o.fadeOut ? (duration - t) / o.fadeOut : 1,
    ),
  );
}
export function atempoFilters(speed) {
  const filters = [];
  while (speed < 0.5) {
    filters.push("atempo=0.5");
    speed *= 2;
  }
  while (speed > 2) {
    filters.push("atempo=2");
    speed /= 2;
  }
  if (Math.abs(speed - 1) > 1e-8) filters.push(`atempo=${speed}`);
  return filters;
}
const stamp = (s) => {
  const v = s.replace(",", ".").split(":").map(Number);
  if (
    v.length < 2 ||
    v.length > 3 ||
    v.some((n) => !Number.isFinite(n) || n < 0) ||
    v.at(-1) >= 60 ||
    (v.length === 3 && v[1] >= 60)
  )
    throw Error("Altyazıda geçersiz zaman.");
  return v.reduce((n, x) => n * 60 + x, 0);
};
export function parseSubtitles(text) {
  if (typeof text !== "string" || text.length > 2_000_000)
    throw Error("Altyazı dosyası çok büyük.");
  const blocks = text
      .replace(/^\uFEFF/, "")
      .replace(/\r\n?/g, "\n")
      .trim()
      .split(/\n\s*\n/),
    cues = [];
  for (const block of blocks) {
    const lines = block.split("\n");
    if (/^(WEBVTT|NOTE(?:\s|$)|STYLE(?:\s|$)|REGION(?:\s|$))/.test(lines[0]))
      continue;
    const at = lines.findIndex((line) => line.includes("-->"));
    if (at < 0) {
      if (block.trim()) throw Error("Altyazı zaman aralığı okunamadı.");
      continue;
    }
    const match = lines[at].match(
      /^\s*([\d:.,]+)\s*-->\s*([\d:.,]+)(?:\s+.*)?$/,
    );
    if (!match) throw Error("Altyazı zaman aralığı geçersiz.");
    const start = stamp(match[1]),
      end = stamp(match[2]);
    if (end <= start) throw Error("Altyazı bitişi başlangıçtan sonra olmalı.");
    const body = lines
      .slice(at + 1)
      .join("\n")
      .replace(/<[^>]*>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&")
      .replace(/&nbsp;/g, " ");
    if (body.trim()) cues.push({ start, end, text: body });
    if (cues.length > 20000) throw Error("Altyazı satır sayısı sınırı aşıldı.");
  }
  if (!cues.length) throw Error("Geçerli SRT/VTT altyazısı bulunamadı.");
  return cues.sort((a, b) => a.start - b.start);
}
export function activeSubtitle(cues, time, offset = 0) {
  return cues
    .filter((c) => time >= c.start + offset && time < c.end + offset)
    .map((c) => c.text)
    .join("\n");
}
export function wrapText(ctx, text, maxWidth) {
  const result = [];
  for (const paragraph of String(text).split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? line + " " + word : word;
      if (line && ctx.measureText(candidate).width > maxWidth) {
        result.push(line);
        line = word;
      } else line = candidate;
    }
    result.push(line);
  }
  return result;
}
// Parameter-only history. Continuous input is coalesced until blur/pointerup.
export function createSettingsHistory(limit = 60) {
  let values = [],
    index = -1;
  return {
    reset(value) {
      values = [JSON.stringify(value)];
      index = 0;
    },
    push(value) {
      const s = JSON.stringify(value);
      if (s === values[index]) return;
      values.splice(index + 1);
      values.push(s);
      if (values.length > limit) values.shift();
      index = values.length - 1;
    },
    undo() {
      return index > 0 ? JSON.parse(values[--index]) : null;
    },
    redo() {
      return index + 1 < values.length ? JSON.parse(values[++index]) : null;
    },
    get canUndo() {
      return index > 0;
    },
    get canRedo() {
      return index + 1 < values.length;
    },
  };
}
export function channelMatrixGains(mode = "original") {
  if (mode === "mono") return [0.5, 0.5, 0.5, 0.5];
  if (mode === "left" || mode === "left-stereo") return [1, 0, 1, 0];
  if (mode === "right" || mode === "right-stereo") return [0, 1, 0, 1];
  return [1, 0, 0, 1];
}
export function createChannelRouter(context, outputNode) {
  if (!context?.createChannelSplitter || !context?.createChannelMerger)
    return {
      input: outputNode,
      setMode() {},
      dispose() {},
    };
  const input = context.createGain();
  input.channelCount = 2;
  input.channelCountMode = "explicit";
  input.channelInterpretation = "speakers";
  const splitter = context.createChannelSplitter(2);
  const merger = context.createChannelMerger(2);
  const [ll, rl, lr, rr] = [0, 1, 2, 3].map(() => context.createGain());
  input.connect(splitter);
  splitter.connect(ll, 0);
  splitter.connect(rl, 1);
  splitter.connect(lr, 0);
  splitter.connect(rr, 1);
  ll.connect(merger, 0, 0);
  rl.connect(merger, 0, 0);
  lr.connect(merger, 0, 1);
  rr.connect(merger, 0, 1);
  merger.connect(outputNode);
  return {
    input,
    setMode(mode = "original") {
      const [a, b, c, d] = channelMatrixGains(mode);
      ll.gain.value = a;
      rl.gain.value = b;
      lr.gain.value = c;
      rr.gain.value = d;
    },
    dispose() {
      for (const node of [input, splitter, ll, rl, lr, rr, merger])
        try {
          node.disconnect();
        } catch {}
    },
  };
}
