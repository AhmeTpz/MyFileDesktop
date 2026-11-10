import { spawn } from "node:child_process";
import { inspectMedia } from "./studio.mjs";

// Decode incrementally; only 256 peaks and one incomplete float stay in memory.
export async function mediaWaveform(store, packs, id) {
  const entry = store.entries.get(id);
  if (!entry || entry.kind !== "file") throw Error("Medya bulunamadı.");
  const revision = store.revision(entry);
  await store.assertRevision(id, revision);
  const key = id + ":" + revision;
  store.waveformCache ||= new Map();
  if (store.waveformCache.has(key)) return store.waveformCache.get(key);
  const pending = (async () => {
    const info = await inspectMedia(store, packs, id);
    if (!info.hasAudio) return null;
    const exe = await packs.executable("media"),
      values = Array(256).fill(0),
      rate = 8000;
    await new Promise((resolve, reject) => {
      const proc = spawn(
        exe,
        [
          "-v",
          "error",
          "-nostdin",
          "-protocol_whitelist",
          "file,pipe,crypto",
          "-i",
          entry.path,
          "-map",
          `0:${info.audioIndex ?? "a:0"}`,
          "-vn",
          "-ac",
          "1",
          "-ar",
          String(rate),
          "-f",
          "f32le",
          "pipe:1",
        ],
        { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
      );
      let samples = 0,
        tail = Buffer.alloc(0),
        error = "",
        expired = false;
      const timer = setTimeout(
        () => {
          expired = true;
          proc.kill();
        },
        15 * 60 * 1000,
      );
      proc.stdout.on("data", (chunk) => {
        const data = tail.length ? Buffer.concat([tail, chunk]) : chunk,
          n = data.length - (data.length % 4);
        for (let i = 0; i < n; i += 4) {
          const x = Math.min(
              255,
              Math.floor((samples++ / (info.duration * rate)) * 256),
            ),
            v = Math.abs(data.readFloatLE(i));
          if (Number.isFinite(v))
            values[x] = Math.max(values[x], Math.min(1, v));
        }
        tail = data.subarray(n);
      });
      proc.stderr.on("data", (chunk) => {
        if (error.length < 2000) error += chunk;
      });
      proc.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      proc.on("close", (code) => {
        clearTimeout(timer);
        code === 0
          ? resolve()
          : reject(
              Error(
                expired
                  ? "Dalga biçimi süresi aşıldı."
                  : "Dalga biçimi hazırlanamadı: " + error.slice(-300),
              ),
            );
      });
    });
    await store.assertRevision(id, revision);
    return values;
  })();
  store.waveformCache.set(key, pending);
  if (store.waveformCache.size > 32)
    store.waveformCache.delete(store.waveformCache.keys().next().value);
  try {
    return await pending;
  } catch (e) {
    store.waveformCache.delete(key);
    throw e;
  }
}
