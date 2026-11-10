export function isEditableTarget(target) {
  return !!target?.closest?.(
    'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]',
  );
}

export function canHandleWorkspaceShortcut(host, event) {
  if (
    !host?.isConnected ||
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    isEditableTarget(event.target)
  )
    return false;
  const window = host.closest(".xp-window");
  return !window || (!window.hidden && window.classList.contains("active"));
}
