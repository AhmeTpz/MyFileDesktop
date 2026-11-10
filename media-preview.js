import { quickDefaults } from "./shared/media-quick.js";
export async function compatiblePreview(api, id, onStatus = () => {}) {
  const info = await api.inspectMedia(id),
    settings = {
      ...quickDefaults(info, info.hasVideo ? "mp4" : "m4a", "proxy"),
      revision: info.revision,
    };
  const [jobId] = await api.prepareMediaPreview(id, settings);
  let unsubscribe;
  try {
    const url = await new Promise((resolve, reject) => {
      let busy = false,
        again = false,
        done = false;
      const check = async () => {
        if (done) return;
        if (busy) {
          again = true;
          return;
        }
        busy = true;
        try {
          const state = await api.state(),
            job = state.jobs.find((j) => j.id === jobId);
          if (!job) throw Error("Önizleme işlemi bulunamadı.");
          onStatus(
            job.status === "queued"
              ? "Önceki işlem tamamlanınca hazırlanacak…"
              : "Uyumlu önizleme hazırlanıyor…",
          );
          if (job.status === "completed") {
            done = true;
            resolve(job.previewURL);
          } else if (
            ["failed", "cancelled", "interrupted"].includes(job.status)
          ) {
            done = true;
            reject(Error(job.message));
          }
        } catch (e) {
          done = true;
          reject(e);
        } finally {
          busy = false;
          if (again && !done) {
            again = false;
            void check();
          }
        }
      };
      unsubscribe = api.onChange(check);
      void check();
    });
    return {
      url,
      revision: info.revision,
      release: () => api.releaseMediaPreview(jobId),
    };
  } catch (e) {
    await api.releaseMediaPreview(jobId);
    throw e;
  } finally {
    unsubscribe?.();
  }
}
