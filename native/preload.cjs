const { contextBridge, ipcRenderer, webUtils } = require("electron");
const invoke = (name, ...args) => ipcRenderer.invoke("cxp:" + name, ...args);
contextBridge.exposeInMainWorld("convertorDesktop", {
  state: () => invoke("state"),
  setLocale: (locale) => invoke("locale", locale),
  selectFiles: (destination) => invoke("select", false, destination),
  selectFolder: (destination) => invoke("select", true, destination),
  dropFiles: (files, destination) =>
    invoke(
      "drop",
      Array.from(files)
        .map((file) => webUtils.getPathForFile(file))
        .filter(Boolean),
      destination,
    ),
  startDrag: (ids) => ipcRenderer.send("cxp:startDrag", ids),
  saveWorkspace: (entries, ui) => invoke("workspace", entries, ui),
  renameEntry: (id, name, revision) =>
    invoke("renameEntry", id, name, revision),
  remove: (ids) => invoke("remove", ids),
  duplicate: (ids) => invoke("duplicate", ids),
  saveBlob: (bytes, name, destination) =>
    invoke("blob", bytes, name, destination),
  createFolder: (name, parentId) => invoke("createFolder", name, parentId),
  moveEntries: (ids, parentId) => invoke("moveEntries", ids, parentId),
  copyEntry: (id, destination) => invoke("copyEntry", id, destination),
  exportEntries: (ids) => invoke("exportEntries", ids),
  cancelTransfer: () => invoke("cancelTransfer"),
  overwriteEntry: (id, bytes) => invoke("overwriteEntry", id, bytes),
  writeClipboard: (payload) => invoke("writeClipboard", payload),
  saveAs: (id) => invoke("saveAs", id),
  reveal: (id) => invoke("reveal", id),
  submit: (request) => invoke("submit", request),
  inspectMedia: (id) => invoke("inspectMedia", id),
  estimateOutput: (request) => invoke("estimateOutput", request),
  releaseOutputEstimate: (ids) => invoke("releaseOutputEstimate", ids),
  selectQuickAsset: (kind, folderId) =>
    invoke("selectQuickAsset", kind, folderId),
  quickAssetInfo: (id, revision, kind, encoding) =>
    invoke("quickAssetInfo", id, revision, kind, encoding),
  mediaWaveform: (id) => invoke("mediaWaveform", id),
  takeOpenProjects: () => invoke("takeOpenProjects"),
  onOpenProjects: (callback) => {
    const fn = () => callback();
    ipcRenderer.on("cxp:openProjects", fn);
    return () => ipcRenderer.removeListener("cxp:openProjects", fn);
  },
  prepareMediaPreview: (id, settings) =>
    invoke("prepareMediaPreview", id, settings),
  releaseMediaPreview: (id) => invoke("releaseMediaPreview", id),
  saveStudioProject: (project) => invoke("saveStudioProject", project),
  saveLocalStudioProject: (project) =>
    invoke("saveLocalStudioProject", project),
  listStudioProjects: () => invoke("listStudioProjects"),
  loadStudioProject: (id) => invoke("loadStudioProject", id),
  openStudioProjectEntry: (id, replacements) =>
    invoke("openStudioProjectEntry", id, replacements),
  copyStudioProject: (project, destination) =>
    invoke("copyStudioProject", project, destination),
  openStudioProject: () => invoke("openStudioProject"),
  previewDocument: (id) => invoke("previewDocument", id),
  openWorkbook: (id) => invoke("openWorkbook", id),
  readWorkbook: (token, sheet, row, column) => invoke("readWorkbook", token, sheet, row, column),
  closeWorkbook: (token) => invoke("closeWorkbook", token),
  pdfSources: (ids) => invoke("pdfSources", ids),
  readPdfDraft: (id) => invoke("readPdfDraft", id),
  writePdfDraft: (id, revision, draft) => invoke("writePdfDraft", id, revision, draft),
  pinPdfBase: (id, revision) => invoke("pinPdfBase", id, revision),
  bindPdfBase: (id, revision, token) => invoke("bindPdfBase", id, revision, token),
  releasePdfCandidate: (id) => invoke("releasePdfCandidate", id),
  preparePdfSource: (id, password, scan) => invoke("preparePdfSource", id, password, scan),
  previewPdfEdit: (request) => invoke("previewPdfEdit", request),
  printPdfCandidate: (id) => invoke("printPdfCandidate", id),
  savePdfCandidate: (id, destination, external) => invoke("savePdfCandidate", id, destination, external),
  cancel: (id) => invoke("cancel", id),
  retry: (id) => invoke("retry", id),
  installPackage: (id) => invoke("install", id, false),
  importPackage: (id) => invoke("install", id, true),
  readClipboard: () => invoke("readClipboard"),
  readText: (id, encoding) => invoke("readText", id, encoding),
  onChange: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("cxp:change", listener);
    return () => ipcRenderer.removeListener("cxp:change", listener);
  },
});
