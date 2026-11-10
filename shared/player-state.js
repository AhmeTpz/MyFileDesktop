export function createPlaybackNavigation(random = Math.random) {
  let history = [],
    cursor = -1,
    bag = null;
  const record = (id) => {
    if (history[cursor] === id) return;
    history = history.slice(0, cursor + 1);
    history.push(id);
    cursor = history.length - 1;
  };
  return {
    record,
    resetShuffle() {
      bag = null;
    },
    next(ids, current, shuffle = false, automatic = false) {
      ids = [...new Set(ids)];
      if (!ids.length) return null;
      let next;
      if (shuffle) {
        if (bag === null) bag = ids.filter((id) => id !== current);
        bag = bag.filter((id) => ids.includes(id) && id !== current);
        if (!bag.length) {
          if (automatic) return null;
          bag = ids.filter((id) => id !== current);
        }
        if (!bag.length) next = automatic ? null : current;
        else next = bag.splice(Math.floor(random() * bag.length), 1)[0];
      } else {
        const i = ids.indexOf(current);
        next = ids[i + 1] || (automatic ? null : ids[0]);
      }
      if (next) record(next);
      return next;
    },
    previous(ids, current) {
      while (cursor > 0) {
        const id = history[--cursor];
        if (ids.includes(id)) return id;
      }
      return current;
    },
  };
}
export function srtToVtt(text) {
  text = String(text)
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n");
  if (/^WEBVTT(?:\s|$)/.test(text)) return text;
  if (!/\d{2}:\d{2}(?::\d{2})?[,\.]\d{3}\s*-->/.test(text))
    throw Error("Geçerli SRT/VTT altyazısı bulunamadı.");
  return "WEBVTT\n\n" + text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
}
