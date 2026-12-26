export type WorkspaceMode = "focus" | "map" | "tasks";
export const conversationMinWidth = 480;
export function workspaceArrangement(mode: WorkspaceMode, width: number, sidebarCollapsed = false) {
  const density = width >= 1440 ? "wide" : width >= 1120 ? "overlay" : width >= 1000 ? "compact" : "single";
  const rail = sidebarCollapsed || density === "compact" || density === "single";
  const sidebar = rail ? 64 : 224;
  const mapSplit = mode !== "focus" && density !== "single";
  const conversation = Math.max(conversationMinWidth, Math.min(560, Math.round((width - sidebar) * .36)));
  const defaults = mapSplit ? [sidebar, width - sidebar - conversation, conversation] : [sidebar, width - sidebar];
  const sidebarMin = rail ? 64 : 180;
  const minimums = mapSplit ? [sidebarMin, 240, conversationMinWidth] : [sidebarMin, Math.min(conversationMinWidth, width - sidebar)];
  return { density, rail, mapSplit, key: `${density}-${mapSplit ? "map-chat" : "2"}${rail && density !== "compact" && density !== "single" ? "-rail" : ""}`, defaults, minimums };
}

// A smaller window selects another arrangement instead of scaling down every panel.
export function fitPanelWidths(preferred: number[], width: number, minimums: number[]) {
  const total = preferred.reduce((sum, n) => sum + n, 0);
  const minimumTotal = minimums.reduce((sum, n) => sum + n, 0);
  const extra = preferred.map((n, i) => Math.max(0, n - minimums[i]));
  const extraTotal = extra.reduce((sum, n) => sum + n, 0);
  if (total === width && preferred.every((n, i) => n >= minimums[i])) return preferred;
  return minimums.map((n, i) => n + Math.max(0, width - minimumTotal) * (extraTotal ? extra[i] / extraTotal : i === minimums.length - 1 ? 1 : 0));
}

// Resize the nearest panel first, then borrow remaining space from its neighbours.
export function resizePanelWidths(initial: number[], minimums: number[], index: number, delta: number) {
  const next = [...initial];
  const donors = delta >= 0
    ? initial.map((_, i) => i).filter(i => i > index)
    : initial.map((_, i) => i).filter(i => i <= index).reverse();
  const receiver = delta >= 0 ? index : index + 1;
  const available = donors.reduce((sum, i) => sum + Math.max(0, initial[i] - minimums[i]), 0);
  let remaining = Math.min(Math.abs(delta), available);
  next[receiver] += remaining;
  for (const donor of donors) {
    const take = Math.min(remaining, Math.max(0, initial[donor] - minimums[donor]));
    next[donor] -= take;
    remaining -= take;
  }
  return next;
}
