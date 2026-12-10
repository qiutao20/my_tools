/* Local display preferences: sizes never enter planner JSON or cloud sync. */
(function (root) {
  const MIN_HEIGHT = 48;
  const MAX_HEIGHT = 480;
  const DEFAULT_HEIGHT = 64;
  const CYCLE_DEFAULT_HEIGHT = DEFAULT_HEIGHT * 1.5;
  const STORAGE_KEY = "daily-program.slot-heights.v1";
  function clampHeight(height) {
    return Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Number(height) || DEFAULT_HEIGHT)));
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { clampHeight, MIN_HEIGHT, MAX_HEIGHT, DEFAULT_HEIGHT };
    return;
  }
  let heights = {};
  try { heights = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"); }
  catch { heights = {}; }
  if (!heights || typeof heights !== "object" || Array.isArray(heights)) heights = {};
  const keyFor = slot => `${slot.dataset.dateKey}:${slot.dataset.slotIndex}`;
  function setHeight(slot, height) {
    const value = clampHeight(height);
    slot.style.height = `${value}px`;
    const handle = slot.closest(".day-slot-cell")?.querySelector(".slot-resize-handle");
    if (handle) handle.setAttribute("aria-valuenow", String(value));
    return value;
  }
  function applyHeight(slot) {
    const defaultHeight = slot.classList.contains("cycle-day-slot") ? CYCLE_DEFAULT_HEIGHT : DEFAULT_HEIGHT;
    setHeight(slot, heights[keyFor(slot)] || defaultHeight);
  }
  function persist(slot, height) {
    const key = keyFor(slot);
    if (height === null) delete heights[key];
    else heights[key] = clampHeight(height);
    document.querySelectorAll(".day-slot").forEach(other => {
      if (keyFor(other) === key) applyHeight(other);
    });
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(heights)); } catch { /* Resizing still works if storage is full. */ }
  }
  let drag = null;
  function finish(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const current = drag;
    drag = null;
    current.handle.classList.remove("resizing");
    persist(current.slot, Number.parseFloat(current.slot.style.height));
    if (current.handle.hasPointerCapture(event.pointerId)) current.handle.releasePointerCapture(event.pointerId);
  }
  document.addEventListener("pointerdown", event => {
    const handle = event.target.closest(".slot-resize-handle");
    if (!handle || (event.pointerType === "mouse" && event.button !== 0) || drag) return;
    const slot = handle.closest(".day-slot-cell").querySelector(".day-slot");
    event.preventDefault();
    handle.focus({ preventScroll: true });
    drag = { handle, slot, pointerId: event.pointerId, y: event.clientY, height: slot.getBoundingClientRect().height };
    handle.setPointerCapture(event.pointerId);
    handle.classList.add("resizing");
  });
  document.addEventListener("pointermove", event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.preventDefault();
    const height = setHeight(drag.slot, drag.height + event.clientY - drag.y);
    heights[keyFor(drag.slot)] = height;
  }, { passive: false });
  document.addEventListener("pointerup", finish);
  document.addEventListener("pointercancel", finish);
  document.addEventListener("lostpointercapture", finish);
  document.addEventListener("keydown", event => {
    const handle = event.target.closest(".slot-resize-handle");
    if (!handle || !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const slot = handle.closest(".day-slot-cell").querySelector(".day-slot");
    const height = event.key === "Home" ? null : event.key === "End" ? MAX_HEIGHT : slot.getBoundingClientRect().height + (event.key === "ArrowUp" ? -16 : 16);
    persist(slot, height);
  });
  document.addEventListener("dblclick", event => {
    const handle = event.target.closest(".slot-resize-handle");
    if (!handle) return;
    const slot = handle.closest(".day-slot-cell").querySelector(".day-slot");
    persist(slot, null);
  });
  root.PlannerSlotResize = {
    applyHeight,
    MIN_HEIGHT, MAX_HEIGHT, DEFAULT_HEIGHT
  };
})(globalThis);
