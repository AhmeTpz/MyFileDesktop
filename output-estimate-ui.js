import { estimateLabel, formatBytes } from "./shared/media-profiles.js";
// No output entry is created by an estimate. A stale reply can never replace a newer one.
export function mountOutputEstimate(
  host,
  api,
  getRequest,
  getSourceBytes,
  measureButton,
) {
  host.classList.add("output-estimate");
  host.setAttribute("role", "status");
  let generation = 0,
    timer,
    ids = [],
    disposed = false,
    reading = false,
    finished = false,
    measuring = false;
  const setMeasuring = (active) => {
    measuring = active;
    if (measureButton)
      measureButton.textContent = active ? "Ölçümü iptal et" : "Boyutu ölç";
  };
  const show = (text) => {
    if (!disposed)
      host.textContent = `${formatBytes(getSourceBytes())} → ${text}`;
  };
  const release = (old) => {
    if (!old.length) return;
    if (api?.releaseOutputEstimate)
      void api.releaseOutputEstimate(old).catch(() => {});
    else for (const id of old) void api?.cancel?.(id).catch(() => {});
  };
  const cancel = () => {
    release(ids);
    ids = [];
  };
  async function update() {
    if (disposed || !ids.length || reading || finished) return;
    const g = generation;
    reading = true;
    try {
      const state = await api.state();
      if (disposed || g !== generation) return;
      const jobs = ids.map((id) => state.jobs.find((j) => j.id === id));
      const failed = jobs.find(
        (j) => j && ["failed", "cancelled", "interrupted"].includes(j.status),
      );
      if (failed) {
        finished = true;
        setMeasuring(false);
        show(
          "Boyut hesaplanamadı · " +
            (failed.message || "Tekrar deneyebilirsin."),
        );
        return;
      }
      if (!jobs.every((j) => j?.status === "completed" && j.estimateResult)) {
        if (measureButton) {
          const progress = jobs[0]?.progress;
          show(
            progress > 0 && progress < 100
              ? `Ölçülüyor · %${Math.floor(progress)}`
              : "Ölçüm için kodlanıyor…",
          );
        }
        return;
      }
      finished = true;
      setMeasuring(false);
      const result = jobs.reduce(
        (a, j) => ({
          minBytes: a.minBytes + j.estimateResult.minBytes,
          maxBytes: a.maxBytes + j.estimateResult.maxBytes,
        }),
        { minBytes: 0, maxBytes: 0 },
      );
      show(
        (measureButton ? "Ölçülen çıktı · " : "Yaklaşık ") +
          estimateLabel(result) +
          (jobs.length > 1 ? " · toplam" : ""),
      );
      if (jobs.length > 1) {
        host.replaceChildren();
        for (const j of jobs) {
          const row = document.createElement("div"),
            e = state.entries.find((e) => e.id === j.inputIds[0]);
          row.textContent =
            (e?.name || "Dosya") +
            " · Yaklaşık " +
            estimateLabel(j.estimateResult);
          host.append(row);
        }
        const total = document.createElement("strong");
        total.textContent = "Toplam · Yaklaşık " + estimateLabel(result);
        host.append(total);
      }
    } catch {
      if (g === generation) {
        finished = true;
        setMeasuring(false);
        show("Boyut bilgisi alınamadı.");
      }
    } finally {
      reading = false;
    }
  }
  function reset() {
    generation++;
    clearTimeout(timer);
    cancel();
    finished = false;
    setMeasuring(false);
  }
  async function measure(g) {
    try {
      const request = getRequest();
      if (!request) {
        show("Ayarları tamamla.");
        setMeasuring(false);
        return;
      }
      const next = await api.estimateOutput(request);
      if (disposed || g !== generation) {
        release(next);
        return;
      }
      ids = next;
      await update();
    } catch (e) {
      if (g === generation) {
        setMeasuring(false);
        show("Boyut hesaplanamadı · " + e.message);
      }
    }
  }
  function schedule() {
    reset();
    if (!api?.estimateOutput) {
      show("Boyut hesabı bu ortamda kullanılamıyor.");
      return;
    }
    if (measureButton) {
      show("Çıktı boyutu ölçülebilir");
      return;
    }
    show("Boyut hesaplanıyor…");
    const g = generation;
    timer = setTimeout(() => void measure(g), 700);
  }
  if (measureButton)
    measureButton.onclick = () => {
      if (measuring) {
        schedule();
        return;
      }
      reset();
      setMeasuring(true);
      show("Ölçüm için kodlanıyor…");
      void measure(generation);
    };
  const unsub = api?.onChange?.(() => void update()),
    poll = setInterval(() => void update(), 1000);
  return {
    schedule,
    actual(bytes) {
      reset();
      host.textContent = "Gerçek çıktı boyutu · " + formatBytes(bytes);
    },
    dispose() {
      disposed = true;
      reset();
      clearInterval(poll);
      if (measureButton) measureButton.onclick = null;
      unsub?.();
    },
  };
}
