import type { MouseEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { desktopAvailable } from "./api";

export function handleTitlebarMouseDown(event: MouseEvent<HTMLElement>) {
  const target = event.target as Element;
  if (!desktopAvailable || event.button !== 0 || !event.currentTarget.contains(target)) return;
  if (target.closest("button, a, input, select, textarea, [role='button'], [role='tab']")) return;
  const window = getCurrentWindow();
  void (event.detail === 2 ? window.toggleMaximize() : window.startDragging());
}
