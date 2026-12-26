/* Runs before React, the GIS bundles and local-record initialization. */
(() => {
  const boot = document.getElementById('geod-startup-boot');
  if (!boot) return;

  // Match the app before the first visible frame, including an explicit
  // preference opposite to the OS. A damaged locale must not reset the theme.
  let theme, language;
  try {
    theme = localStorage.getItem('geod-agent-theme');
    language = JSON.parse(localStorage.getItem('geod-agent-language-v1') || '{}').language;
  } catch { /* Preferences can be unavailable in the recovery view. */ }
  if (theme !== 'dark' && theme !== 'light') {
    theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  const english = language === 'en' || (language !== 'zh-CN' && !navigator.language.toLowerCase().startsWith('zh'));
  if (english) {
    boot.lang = 'en';
    boot.querySelector('[role="status"]')?.setAttribute('aria-label', 'Starting GeoD Agent');
  }

  const invoke = (command, args) => window.__TAURI_INTERNALS__?.invoke(command, args);
  const windowCommand = action => {
    void invoke('plugin:window|' + action, { label: 'main' })?.catch(() => {});
  };
  const labels = { minimize: 'Minimize', toggle_maximize: 'Maximize or restore', close: 'Close to tray' };
  for (const button of boot.querySelectorAll('[data-boot-window]')) {
    const action = button.dataset.bootWindow;
    if (english) button.setAttribute('aria-label', labels[action]);
    button.addEventListener('click', () => windowCommand(action));
  }
  boot.querySelector('.startup-boot-titlebar')?.addEventListener('mousedown', event => {
    if (event.button === 0 && !event.target.closest('button')) {
      windowCommand(event.detail === 2 ? 'toggle_maximize' : 'start_dragging');
    }
  });

  // The native G is already visible. Tell Windows to reveal the app only
  // after React has replaced the bootstrap surface. Hidden WebViews may
  // suspend rAF, so this signal also has a bounded, one-shot timer.
  const nativeIntro = window.__GEOD_DESKTOP_INTRO__ === true;
  const showContent = () => new Promise(resolve => {
    let sent = false;
    const send = () => {
      if (sent) return;
      sent = true;
      try {
        void window.__TAURI_INTERNALS__?.invoke('desktop_boot_ready', {})?.catch(() => {});
      } finally { resolve(); }
    };
    requestAnimationFrame(() => requestAnimationFrame(send));
    setTimeout(send, 80);
  });
  if (nativeIntro) {
    boot.setAttribute('data-native-intro', '');
    setTimeout(() => {
      if (!boot.isConnected || boot.inert) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'startup-reload';
      button.textContent = english ? 'Taking longer than usual. Reload' : '启动时间较长，重新加载';
      button.onclick = () => location.reload();
      boot.appendChild(button);
    }, 10500);
  }

  let resolveReady, finished;
  const state = window.__GEOD_STARTUP__ = {
    ready: new Promise(resolve => { resolveReady = resolve; }),
    startedAt: 0,
    nativeIntro,
    finish() {
      if (finished) return finished;
      boot.classList.add('startup-boot--leaving');
      boot.inert = true;
      observer.disconnect();
      if (nativeIntro) {
        boot.remove();
        finished = showContent();
        return finished;
      }
      const fade = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 140;
      finished = new Promise(resolve => setTimeout(() => { boot.remove(); resolve(); }, fade));
      return finished;
    },
  };
  const observer = new MutationObserver(() => {
    if (document.querySelector('#root .local-state-recovery')) void state.finish();
  });
  observer.observe(document.getElementById('root'), { childList: true, subtree: true });
  if (nativeIntro) {
    state.startedAt = performance.now();
    resolveReady();
    return;
  }
  // Hidden WebViews can suspend animation frames; the timeout prevents a
  // circular wait between first paint and showing the native window.
  let revealed = false;
  const reveal = async () => {
    if (revealed) return;
    revealed = true;
    try { await invoke('desktop_boot_ready', {}); } catch { /* Older development binaries remain usable. */ }
    state.startedAt = performance.now();
    resolveReady();
  };
  requestAnimationFrame(() => requestAnimationFrame(reveal));
  setTimeout(reveal, 80);
})();
