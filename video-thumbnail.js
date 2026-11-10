const waiting = new WeakMap();
const pending = new Map();
const cache = new Map();
const queue = [];
let running = 0;
let observer;

function decodeFrame(source) {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    let target = 0;
    const timeout = setTimeout(() => finish(null), 5000);
    function finish(frame) {
      clearTimeout(timeout);
      video.onloadedmetadata =
        video.onloadeddata =
        video.onseeked =
        video.onerror =
          null;
      video.removeAttribute("src");
      video.load();
      resolve(frame);
    }
    function capture() {
      if (
        video.seeking ||
        video.readyState < 2 ||
        Math.abs(video.currentTime - target) > 0.05
      )
        return;
      if (!video.videoWidth || !video.videoHeight) return finish(null);
      const canvas = document.createElement("canvas");
      const scale = Math.min(
        1,
        144 / Math.max(video.videoWidth, video.videoHeight),
      );
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      try {
        canvas
          .getContext("2d")
          .drawImage(video, 0, 0, canvas.width, canvas.height);
        finish(canvas.toDataURL("image/jpeg", 0.84));
      } catch {
        finish(null);
      }
    }
    video.onloadedmetadata = () => {
      if (!video.videoWidth) return finish(null);
      if (Number.isFinite(video.duration) && video.duration > 0.2) {
        target = Math.min(1.5, video.duration * 0.18);
        video.currentTime = target;
      }
    };
    video.onloadeddata = video.onseeked = capture;
    video.onerror = () => finish(null);
    video.src = source;
  });
}

function pump() {
  while (running < 2 && queue.length) {
    const source = queue.shift();
    const requests = pending.get(source);
    if (![...requests.keys()].some((slot) => slot.isConnected)) {
      pending.delete(source);
      continue;
    }
    running++;
    decodeFrame(source).then((frame) => {
      cache.set(source, frame);
      if (cache.size > 80) cache.delete(cache.keys().next().value);
      pending.delete(source);
      running--;
      for (const [slot, show] of requests) {
        if (slot.isConnected && frame) show(frame);
      }
      pump();
    });
  }
}

export function stopVideoThumbnail(slot) {
  observer?.unobserve(slot);
  waiting.delete(slot);
}

export function requestVideoThumbnail(slot, source, show) {
  observer ??= new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      const request = waiting.get(target);
      if (!request) continue;
      if (!target.isConnected) {
        stopVideoThumbnail(target);
        continue;
      }
      if (!isIntersecting) continue;
      stopVideoThumbnail(target);
      if (cache.has(request.source)) {
        const frame = cache.get(request.source);
        if (frame) request.show(frame);
        continue;
      }
      if (!pending.has(request.source)) {
        pending.set(request.source, new Map());
        queue.push(request.source);
      }
      pending.get(request.source).set(target, request.show);
    }
    pump();
  });
  waiting.set(slot, { source, show });
  observer.observe(slot);
}
