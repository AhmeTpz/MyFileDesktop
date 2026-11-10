export function studioShortcut(e) {
  if (e.altKey) return null;
  const key =
    e.code ||
    {
      " ": "Space",
      Delete: "Delete",
      Backspace: "Backspace",
      Home: "Home",
      End: "End",
    }[e.key] ||
    "Key" + (e.key || "").toUpperCase();
  if (e.ctrlKey || e.metaKey) {
    if (key === "KeyZ") return e.shiftKey ? "redo" : "undo";
    return (
      {
        KeyY: "redo",
        KeyC: "copy",
        KeyX: "cut",
        KeyV: "paste",
        KeyD: "duplicate",
        KeyS: "save-project",
        KeyO: "open-project",
        KeyE: "export",
        Equal: "zoom-in",
        Minus: "zoom-out",
      }[key] || null
    );
  }
  return (
    {
      Space: "play",
      KeyS: "split",
      Delete: e.shiftKey ? "ripple-delete" : "delete",
      Backspace: "delete",
      KeyI: "in",
      KeyO: "out",
      Home: "start",
      End: "end",
      ArrowLeft: "frame-back",
      ArrowRight: "frame-next",
      Comma: "frame-back",
      Period: "frame-next",
      Escape: "escape",
    }[key] || null
  );
}
