import { mkdir, copyFile, readFile, writeFile } from "node:fs/promises";
import { DOMParser } from "@xmldom/xmldom";
await mkdir("dist", { recursive: true });
for (const file of [
  "index.html",
  "style.css",
  "studio.css",
  "app.js",
  "ICON.png",
  "background.jpeg",
  "desktop.js",
  "workspace-ui.js",
  "folder-explorer.js",
  "workspace.css",
  "appearance.js",
  "appearance.css",
  "file-icons.js",
  "video-thumbnail.js",
  "tray.js",
  "modern-launcher.js",
  "windows.js",
  "viewers.js",
  "editor.js",
  "image-engine.js",
  "web-image-output.js",
  "file-utils.js",
  "native-ui.js",
  "component-ui.js",
  "conversion-ui.js",
  "workbook-viewer.js",
  "i18n.js",
  "pdf-workspace.js",
  "paint-workspace.js",
  "collage-engine.js",
  "collage-window.js",
  "bg-remover.js",
  "bg-window.js",
  "picture-viewer.js",
  "media-trimmer.js",
  "quick-media.js",
  "quick-media-extras.js",
  "output-estimate-ui.js",
  "quick-media.css",
  "media-player.js",
  "media-preview.js",
  "media-editor.js",
  "studio-preview.js",
  "studio-storage.js",
  "media-timeline-engine.js",
  "notepad.js",
])
  await copyFile(file, `dist/${file}`);
const brandIcon = new DOMParser().parseFromString(
  await readFile("ICON.svg", "utf8"),
  "image/svg+xml",
);
const layerPaths = (id) =>
  Array.from(brandIcon.getElementById(id).getElementsByTagName("path"))
    .filter((path) => path.hasAttribute("fill"));
const pathMarkup = (path, color, outline = "") => {
  const d = path.getAttribute("d").replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  const rule = path.getAttribute("fill-rule") === "evenodd" ? ' fill-rule="evenodd"' : "";
  const frame = outline ? ` class="brand-outline-${outline}"` : "";
  return `<path d="${d}" fill="var(--brand-${color})"${frame}${rule}/>`;
};
// The source export draws four cards, then the foreground pictograms and center.
const [documentCard, videoCard, audioCard, imageCard] = layerPaths("COLOR2");
const [imageInset, videoGlyph, ...documentGlyphs] = layerPaths("COLOR1");
const audioInsetRef = brandIcon
  .getElementById("COLOR1")
  .getElementsByTagName("use")[0]
  .getAttribute("xlink:href");
const audioInset = brandIcon.getElementById(audioInsetRef.slice(1));
const [imageGlyph, ...audioGlyphs] = layerPaths("COLOR2.1");
const brandDefinitions = `<svg class="brand-definitions" width="0" height="0" aria-hidden="true"><defs>
<g id="brand-cards">${pathMarkup(documentCard, "document", "dark")}${pathMarkup(videoCard, "video", "dark")}${pathMarkup(audioCard, "audio-edge")}${pathMarkup(imageCard, "image-edge")}${pathMarkup(audioInset, "audio", "light")}${pathMarkup(imageInset, "image", "light")}</g>
<g id="brand-corner-marks">${pathMarkup(videoGlyph, "video-ink")}${pathMarkup(imageGlyph, "image-ink")}${documentGlyphs.map((p) => pathMarkup(p, "document-ink")).join("")}${audioGlyphs.map((p) => pathMarkup(p, "audio-ink")).join("")}</g>
<g id="brand-center-card">${pathMarkup(brandIcon.getElementById("COLOR2.2"), "center", "dark")}</g>
<g id="brand-center-mark">${layerPaths("COLOR1.2").map((p) => pathMarkup(p, "center-ink")).join("")}</g>
</defs></svg>`;
console.log("Static build ready: dist/");
const { version: packageVersion, build: { productName } } = JSON.parse(
  await readFile("package.json", "utf8"),
);
await writeFile(
  "dist/index.html",
  (await readFile("dist/index.html", "utf8")).replace(
    "<!-- app-version -->",
    `${productName} v${packageVersion}`,
  ).replace("<!-- brand-definitions -->", () => brandDefinitions),
);

await mkdir("dist/shared", { recursive: true });
for (const f of [
  "catalog.js",
  "ui-messages.js",
  "workspace-model.js",
  "media-formats.js",
  "player-state.js",
  "pdf-layout.js",
  "pdf-editor-model.js",
  "pdf-text-layout.js",
  "media-timeline.js",
  "media-export.js",
  "media-quick.js",
  "media-profiles.js",
  "media-effects.js",
  "media-shortcuts.js",
  "ui-input.js",
  "paint-model.js",
])
  await copyFile("shared/" + f, "dist/shared/" + f);
await mkdir("dist/vendor", { recursive: true });
await mkdir("dist/fonts", { recursive: true });
await copyFile("resources/fonts/NotoSans-Regular.ttf", "dist/fonts/NotoSans-Regular.ttf");
for (const f of ["pdf.mjs", "pdf.worker.mjs"])
  await copyFile("node_modules/pdfjs-dist/build/" + f, "dist/vendor/" + f);
await copyFile(
  "node_modules/pdf-lib/dist/pdf-lib.esm.min.js",
  "dist/vendor/pdf-lib.mjs",
);
await copyFile(
  "node_modules/fabric/dist/index.min.mjs",
  "dist/vendor/fabric.mjs",
);
for (const f of [
  "ort.min.mjs",
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.wasm",
  "ort-wasm-simd-threaded.jsep.mjs",
  "ort-wasm-simd-threaded.jsep.wasm",
]) {
  await copyFile("node_modules/onnxruntime-web/dist/" + f, "dist/vendor/" + f);
}
const safeCompileConstructor = `function compileConstructor(dtype, dimension) {
      var useGetters = dtype === "generic";
      var CTOR_LIST = CACHED_CONSTRUCTORS[dtype];
      if (dimension === -1) {
        function ViewNil(a) { this.data = a; }
        var nProto = ViewNil.prototype;
        nProto.dtype = dtype;
        nProto.index = function() { return -1; };
        nProto.size = 0;
        nProto.dimension = -1;
        nProto.shape = nProto.stride = nProto.order = [];
        nProto.lo = nProto.hi = nProto.transpose = nProto.step = function() { return new ViewNil(this.data); };
        nProto.get = nProto.set = function() {};
        nProto.pick = function() { return null; };
        return function(a) { return new ViewNil(a); };
      }
      if (dimension === 0) {
        function View0d(a, d) { this.data = a; this.offset = d | 0; }
        var zProto = View0d.prototype;
        zProto.dtype = dtype;
        zProto.index = function() { return this.offset; };
        zProto.dimension = 0;
        zProto.size = 1;
        zProto.shape = zProto.stride = zProto.order = [];
        zProto.lo = zProto.hi = zProto.transpose = zProto.step = function() { return new View0d(this.data, this.offset); };
        zProto.pick = function() { return CTOR_LIST[0](this.data); };
        zProto.valueOf = zProto.get = function() { return useGetters ? this.data.get(this.offset) : this.data[this.offset]; };
        zProto.set = function(v) { return useGetters ? this.data.set(this.offset, v) : (this.data[this.offset] = v); };
        return function(a, b, c, d) { return new View0d(a, d); };
      }
      function ViewNd(data, shape, stride, offset) {
        this.data = data;
        this.shape = shape.slice(0, dimension);
        this.stride = stride.slice(0, dimension);
        this.offset = offset | 0;
      }
      var proto = ViewNd.prototype;
      proto.dtype = dtype;
      proto.dimension = dimension;
      Object.defineProperty(proto, "size", {
        get: function() {
          var s = 1;
          for (var i = 0; i < dimension; ++i) s *= this.shape[i];
          return s;
        }
      });
      Object.defineProperty(proto, "order", {
        get: dimension === 1 ? function() { return [0]; } : order
      });
      proto.index = function() {
        var idx = this.offset;
        for (var i = 0; i < dimension; ++i) idx += this.stride[i] * arguments[i];
        return idx;
      };
      proto.get = function() {
        var idx = this.offset;
        for (var i = 0; i < dimension; ++i) idx += this.stride[i] * arguments[i];
        return useGetters ? this.data.get(idx) : this.data[idx];
      };
      proto.set = function() {
        var idx = this.offset;
        for (var i = 0; i < dimension; ++i) idx += this.stride[i] * arguments[i];
        var v = arguments[dimension];
        return useGetters ? this.data.set(idx, v) : (this.data[idx] = v);
      };
      proto.hi = function() {
        var newShape = new Array(dimension);
        for (var i = 0; i < dimension; ++i) {
          var a = arguments[i];
          newShape[i] = (typeof a !== "number" || a < 0) ? this.shape[i] : a | 0;
        }
        return new ViewNd(this.data, newShape, this.stride, this.offset);
      };
      proto.lo = function() {
        var b = this.offset;
        var newShape = this.shape.slice(0, dimension);
        for (var i = 0; i < dimension; ++i) {
          var a = arguments[i];
          if (typeof a === "number" && a >= 0) {
            var d = a | 0;
            b += this.stride[i] * d;
            newShape[i] -= d;
          }
        }
        return new ViewNd(this.data, newShape, this.stride, b);
      };
      proto.step = function() {
        var newShape = this.shape.slice(0, dimension);
        var newStride = this.stride.slice(0, dimension);
        var c = this.offset;
        for (var i = 0; i < dimension; ++i) {
          var a = arguments[i];
          if (typeof a === "number") {
            var d = a | 0;
            if (d < 0) {
              c += newStride[i] * (newShape[i] - 1);
              newShape[i] = Math.ceil(-newShape[i] / d);
            } else {
              newShape[i] = Math.ceil(newShape[i] / d);
            }
            newStride[i] *= d;
          }
        }
        return new ViewNd(this.data, newShape, newStride, c);
      };
      proto.transpose = function() {
        var newShape = new Array(dimension);
        var newStride = new Array(dimension);
        for (var i = 0; i < dimension; ++i) {
          var p = arguments[i] === undefined ? i : arguments[i] | 0;
          newShape[i] = this.shape[p];
          newStride[i] = this.stride[p];
        }
        return new ViewNd(this.data, newShape, newStride, this.offset);
      };
      proto.pick = function() {
        var a = [], b = [], c = this.offset;
        for (var i = 0; i < dimension; ++i) {
          var arg = arguments[i];
          if (typeof arg === "number" && arg >= 0) {
            c = (c + this.stride[i] * arg) | 0;
          } else {
            a.push(this.shape[i]);
            b.push(this.stride[i]);
          }
        }
        var ctor = CTOR_LIST[a.length + 1];
        return ctor(this.data, a, b, c);
      };
      return function(data, shape, stride, offset) {
        return new ViewNd(data, shape, stride, offset);
      };
    }`;

let imglySrc = await readFile(
  "node_modules/@imgly/background-removal/dist/index.mjs",
  "utf8",
);
imglySrc = imglySrc
  .replace(
    /function compileConstructor\(dtype, dimension\) \{[\s\S]*?return procedure\(CACHED_CONSTRUCTORS\[dtype\], order\);\s*\}/,
    safeCompileConstructor,
  )
  .replaceAll(
    '.getContext("2d")',
    '.getContext("2d", { willReadFrequently: true })',
  )
  .replace('import("onnxruntime-web/webgpu")', 'import("./ort.min.mjs")')
  .replace('import("onnxruntime-web")', 'import("./ort.min.mjs")')
  .replace(
    /const baseFilePath =[\s\S]*?ort2\.env\.wasm\.wasmPaths = \{[\s\S]*?\};/,
    'ort2.env.wasm.numThreads = 1; ort2.env.wasm.wasmPaths = { mjs: new URL("./ort-wasm-simd-threaded.mjs", import.meta.url).href, wasm: new URL("./ort-wasm-simd-threaded.wasm", import.meta.url).href };',
  );
await writeFile("dist/vendor/imgly-rembg.mjs", imglySrc, "utf8");
