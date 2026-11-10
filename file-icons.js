import {
  requestVideoThumbnail,
  stopVideoThumbnail,
} from "./video-thumbnail.js";
import { mediaKind } from "./shared/media-formats.js";
import { isProject } from "./shared/workspace-model.js";

const groups = {
  document: "doc docx odt rtf",
  slides: "ppt pptx odp",
  sheet: "xls xlsx ods",
  table: "csv tsv",
  image:
    "png apng jpg jpeg jpe jfif webp bmp tif tiff gif ico avif heic heif svg",
  pdf: "pdf",
  archive: "zip rar 7z tar gz",
  subtitle: "srt vtt",
  text: "txt log md",
  code: "json xml yaml yml html css js",
};
const families = new Map(
  Object.entries(groups).flatMap(([name, extensions]) =>
    extensions.split(" ").map((ext) => [ext, name]),
  ),
);

export function fileFamily(entry) {
  if (entry.kind === "folder") return "folder";
  if (isProject(entry)) return "project";
  const ext = entry.ext || entry.name?.match(/\.([^.]+)$/)?.[1] || "";
  return (
    mediaKind(entry) ||
    families.get(ext.toLowerCase()) ||
    (entry.image || entry.isImage || entry.previewImage ? "image" : "generic")
  );
}

const artwork = {
  folder:
    '<path fill="#ad721e" d="M3 10a3 3 0 0 1 3-3h10l4 4h14a3 3 0 0 1 3 3v18H3z"/><path fill="#fff5d7" d="M9 12h23v12H9z"/><path class="file-body" fill="#f6bb45" stroke="#945613" d="M5 16h30a2 2 0 0 1 2 2l-2 15a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2L3 18a2 2 0 0 1 2-2Z"/><path stroke="#ffdc78" d="M7 19h26"/>',
  document:
    '<path class="file-body" fill="#eef5ff" stroke="#285ba8" d="M7 3h18l9 9v22a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3z"/><path fill="#9fcbff" d="M25 3v9h9z"/><path fill="#3878cc" d="M7 12h5v22H7z"/><path stroke="#285ba8" d="M16 18h12m-12 5h12m-12 5h8"/>',
  slides:
    '<rect class="file-body" x="3" y="6" width="34" height="24" rx="3" fill="#fff3dc" stroke="#ab4e16"/><path fill="#dc6c2d" d="M4 7h32v5H4z"/><path stroke="#ab4e16" d="M20 30v4m-6 2h12m-3-18h8m-8 5h6"/><circle cx="13" cy="21" r="5" fill="#e2873d"/><path fill="#a94a1f" d="M13 16v5h5a5 5 0 0 0-5-5Z"/>',
  sheet:
    '<rect class="file-body" x="4" y="5" width="32" height="30" rx="3" fill="#f1fff5" stroke="#226849"/><path fill="#38845e" d="M5 8q0-2 2-2h26q2 0 2 2v7H5z"/><path fill="#bde4cb" d="M6 15h8v19H6z"/><path stroke="#499671" d="M6 21h28M6 27h28M14 15v19m10-19v19"/>',
  table:
    '<rect class="file-body" x="4" y="6" width="32" height="28" rx="3" fill="#e7f9ef" stroke="#26745b"/><path fill="#26745b" d="M5 7h30v8H5z"/><path stroke="#26745b" d="M9 20h7m7 0h8M9 27h7m7 0h8m-11-9v2m0 5v2"/>',
  image:
    '<rect class="file-body" x="3" y="6" width="34" height="28" rx="4" fill="#d3f1f5" stroke="#1d6773"/><circle cx="27" cy="14" r="3" fill="#d88d29"/><path fill="#3e8a7b" d="m5 29 10-12 7 8 5-5 8 8v4H5z"/>',
  audio:
    '<circle class="file-body" cx="20" cy="20" r="17" fill="#443065" stroke="#302044"/><circle cx="20" cy="20" r="13" fill="none" stroke="#a982d4" opacity=".54"/><circle cx="20" cy="20" r="9" fill="#8753b9"/><path fill="#fcf0ff" d="M19 25V13l9-2v4l-6 1v8c0 3-7 5-7 2 0-2 2-3 4-3z"/>',
  video:
    '<rect class="file-body" x="3" y="7" width="34" height="26" rx="4" fill="#224a7c" stroke="#16365b"/><path fill="#468fd2" d="M11 9h18v22H11z"/><path stroke="#bbddff" d="M6 13h2m-2 7h2m-2 7h2m24-14h2m-2 7h2m-2 7h2"/><path fill="#fff" d="m17 14 9 6-9 6z"/>',
  subtitle:
    '<path class="file-body" fill="#71478f" stroke="#4d2867" d="M7 7h26a4 4 0 0 1 4 4v15a4 4 0 0 1-4 4H18l-8 6v-6H7a4 4 0 0 1-4-4V11a4 4 0 0 1 4-4Z"/><path stroke="#fff" stroke-width="2" d="M17 16a4 4 0 1 0 0 7m12-7a4 4 0 1 0 0 7"/>',
  archive:
    '<rect class="file-body" x="4" y="11" width="32" height="24" rx="3" fill="#bd8051" stroke="#74452a"/><rect x="3" y="6" width="34" height="10" rx="2" fill="#ecb47c" stroke="#74452a"/><path fill="#74452a" d="M17 7h6v27h-6z"/><path fill="#fff1d5" d="M18 20h4v5h-4z"/>',
  text: '<rect class="file-body" x="8" y="4" width="26" height="33" rx="3" fill="#fff8de" stroke="#71634c"/><path stroke="#9e845b" d="M12 5v30m5-21h12m-12 5h12m-12 5h12m-12 5h7"/><path stroke="#5f6c81" d="M5 10h5m-5 7h5m-5 7h5m-5 7h5"/>',
  code: '<rect class="file-body" x="3" y="7" width="34" height="26" rx="4" fill="#193e43" stroke="#122d31"/><path stroke="#81d8c5" d="M6 13h28m-24 5 5 4-5 4m9 0h9"/><path stroke="#f2ca8f" d="M8 10h1m3 0h1"/>',
  project:
    '<rect class="file-body" x="4" y="13" width="32" height="22" rx="3" fill="#28405c" stroke="#192f48"/><path fill="#6e9cce" d="m4 9 30-5 2 7-30 5z"/><path stroke="#edf5ff" d="m10 8 5 5m6-7 5 5M8 23h22M8 29h22"/><path fill="#f0aa69" d="M9 21h8v4H9zm10 6h9v4h-9z"/>',
  pdf: '<path class="file-body" fill="#fff0ef" stroke="#a73541" d="M9 3h16l9 9v22a3 3 0 0 1-3 3H12a3 3 0 0 1-3-3z"/><path fill="#efacb0" d="M25 3v9h9z"/><rect x="4" y="17" width="31" height="14" rx="3" fill="#ad303d"/><text x="19.5" y="27.3" text-anchor="middle" fill="#fff" font-family="system-ui,sans-serif" font-size="9.5" font-weight="800">PDF</text>',
  generic:
    '<path class="file-body" fill="var(--icon-paper)" stroke="var(--icon-edge)" d="M8 3h17l9 9v22a3 3 0 0 1-3 3H11a3 3 0 0 1-3-3z"/><path fill="var(--icon-fold)" d="M25 3v9h9z"/>',
};

function showThumbnail(slot, source) {
  const image = new Image();
  image.alt = "";
  image.draggable = false;
  image.decoding = "async";
  image.className = "file-thumbnail";
  image.onload = () => {
    if (image.parentElement === slot) slot.classList.add("has-preview");
  };
  image.onerror = () => image.remove();
  slot.append(image);
  image.src = source;
}
export function updateFileIcon(tile, entry) {
  const family = fileFamily(entry);
  const source =
    !entry.missing && !entry.changed
      ? family === "video"
        ? entry.url
        : family === "image" && (entry.image || entry.previewImage)
          ? entry.previewURL || entry.url
          : ""
      : "";
  const extension = (
    entry.ext ||
    entry.name?.match(/\.([^.]+)$/)?.[1] ||
    ""
  ).toUpperCase();
  const revision = entry.revision || entry.modifiedAt || "";
  const key = JSON.stringify([family, source, revision, extension]);
  let slot = tile.firstElementChild;
  if (slot?.dataset.iconKey === key) return;
  if (!slot?.classList.contains("file-symbol")) {
    slot = document.createElement("span");
    slot.className = "file-symbol";
    slot.setAttribute("aria-hidden", "true");
    tile.prepend(slot);
  }
  stopVideoThumbnail(slot);
  slot.dataset.iconKey = key;
  slot.dataset.family = family;
  slot.classList.remove("has-preview");
  slot.innerHTML =
    '<svg viewBox="0 0 40 40" focusable="false" stroke-width="1.35" stroke-linejoin="round" stroke-linecap="round">' +
    artwork[family] +
    "</svg>";
  if (["generic", "audio"].includes(family) && extension) {
    const label = document.createElement("span");
    label.className = "file-extension";
    label.textContent = extension.slice(0, 6);
    slot.append(label);
  }
  if (!source) return;
  const preview =
    source.startsWith("blob:") || !revision
      ? source
      : source +
        (source.includes("?") ? "&" : "?") +
        "v=" +
        encodeURIComponent(revision);
  if (family === "video") {
    requestVideoThumbnail(slot, preview, (frame) => {
      if (slot.dataset.iconKey === key) showThumbnail(slot, frame);
    });
  } else {
    showThumbnail(slot, preview);
  }
}
