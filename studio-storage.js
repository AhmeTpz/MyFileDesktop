import {
  serializeTimelineProject,
  validateTimelineProject,
  getAllTracks,
} from "./shared/media-timeline.js";

// Only edit parameters live in browser storage; native builds keep the same
// library in the app data directory together with approved source references.
export function createStudioStorage(
  native,
  getFiles,
  storage = globalThis.localStorage,
) {
  const key = "convertorxp.studio.projects.v1";
  const read = () => {
    const data = JSON.parse(
      storage.getItem(key) ||
        '{"version":1,"projects":[],"lastProjectId":null}',
    );
    if (data.version !== 1 || !Array.isArray(data.projects))
      throw Error("Stüdyo proje kaydı okunamadı.");
    return data;
  };
  return {
    async list() {
      if (native?.listStudioProjects) return native.listStudioProjects();
      const data = read();
      return data.projects
        .map((p) => ({
          id: p.id,
          name: p.name,
          originId: p.originId || null,
          updatedAt: p.updatedAt,
          last: p.id === data.lastProjectId,
        }))
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async save(project) {
      validateTimelineProject(project, { allowEmpty: true });
      const snapshot = serializeTimelineProject(project);
      if (native?.saveLocalStudioProject)
        return native.saveLocalStudioProject(snapshot);
      const data = read(),
        index = data.projects.findIndex((p) => p.id === snapshot.id);
      snapshot.updatedAt = Date.now();
      if (index < 0) data.projects.push(snapshot);
      else data.projects[index] = snapshot;
      data.lastProjectId = snapshot.id;
      storage.setItem(key, JSON.stringify(data));
      return { id: snapshot.id };
    },
    async load(id) {
      if (native?.loadStudioProject) return native.loadStudioProject(id);
      const snapshot = read().projects.find((p) => p.id === id);
      if (!snapshot) throw Error("Proje bulunamadı.");
      const project = validateTimelineProject(structuredClone(snapshot), {
          allowEmpty: true,
        }),
        files = getFiles();
      for (const track of getAllTracks(project))
        for (const clip of track.clips) {
          const direct = files.find((e) => e.id === clip.fileId),
            matches = files.filter((e) => e.name === clip.name);
          const e = direct || (matches.length === 1 ? matches[0] : null);
          if (!e)
            throw Error(
              "Proje kayıtlı. Devam etmek için kaynak dosyayı yeniden ekleyin: " +
                clip.name,
            );
          clip.fileId = e.id;
          clip.fileUrl = e.url || e.previewURL;
        }
      delete project.updatedAt;
      return project;
    },
  };
}
