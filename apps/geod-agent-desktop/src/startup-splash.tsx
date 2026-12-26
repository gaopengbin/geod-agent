import { useEffect, useState } from "react";
import { t } from "./i18n";
import geodMark from "./brand/geod.svg?raw";
import "./startup-splash.css";

interface StartupBoot { ready:Promise<void>;startedAt:number;nativeIntro:boolean;finish:()=>Promise<void> }
declare global { interface Window { __GEOD_STARTUP__?:StartupBoot } }
/** The Windows overlay owns its own clock, starting before WebView2.
 * Only the web fallback needs a minimum here. Never add both delays. */
export function useStartupSplash(routeReady: boolean) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    if (!visible) return;
    const boot=window.__GEOD_STARTUP__;
    let disposed=false, frame=0, timer=0;
    const dismiss=()=>{
      if(disposed)return;
      setVisible(false);
      void boot?.finish();
    };
    const schedule=()=>{
      if(disposed)return;
      const webHold = boot && !boot.nativeIntro && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? Math.max(0, 1650 - (performance.now() - boot.startedAt)) : 0;
      const delay = Math.max(webHold, routeReady ? 0 : 450);
      if (delay > 0) {timer=window.setTimeout(dismiss,delay);return;}
      frame=requestAnimationFrame(dismiss);
      // WebView2 may suspend animation frames when restored from the tray.
      timer=window.setTimeout(dismiss,90);
    };
    if(boot)void boot.ready.then(schedule);else schedule();
    return()=>{disposed=true;cancelAnimationFrame(frame);clearTimeout(timer);};
  }, [visible,routeReady]);
  return visible;
}

export function StartupSplash() {
  if (document.getElementById("geod-startup-boot")) return null;
  return <section className="startup-splash" role="status" aria-label={t("正在启动 GeoD Agent")}>
    <div className="startup-wordmark" aria-hidden="true">
      <div className="startup-sign" dangerouslySetInnerHTML={{ __html: geodMark }}/>
      <div className="startup-name">GeoD <span>Agent</span></div>
    </div>
  </section>;
}
