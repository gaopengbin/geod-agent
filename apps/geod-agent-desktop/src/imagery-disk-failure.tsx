import type { JobEvent } from "./api";
import { t } from "./i18n";
import { displayPath } from "./path-display";
import { Button } from "@/components/motion/button/base";

const size = (n:number) => !Number.isFinite(n) || n < 0 ? t("未知") :
  n === 0 ? "0 GB" : n < 1e7 ? "< 0.01 GB" : `${(n/1e9).toFixed(2)} GB`;

export function ImageryDiskFailure({event,onManageCache}:{event?:JobEvent;onManageCache?:()=>void}) {
  const diagnostic = event?.failureDiagnostic;
  const volumes = diagnostic?.kind === "storage" ? diagnostic.report.volumes : [];
  const shortage = volumes.filter(v => v.sufficient === false).flatMap(v => v.locations);
  const cache = shortage.some(loc => loc.role === "cache");
  const output = shortage.some(loc => loc.role !== "cache");
  const title = cache && output ? t("缓存和导出空间不足") : cache ? t("缓存盘空间不足") :
    output ? t("保存盘空间不足") : t("存储空间检查未通过");
  return <section className="task-network-failure" aria-label={t("存储空间检查")}>
    <strong role="alert">{title}</strong>
    {volumes.length > 0 ? volumes.map((volume,i) => {
      const { requiredBytes, availableBytes } = volume;
      const deficit = Number.isFinite(requiredBytes) && Number.isFinite(availableBytes) ?
        Math.max(0,requiredBytes - availableBytes) : NaN;
      return <div key={i} className="task-volume">
        <span>{volume.locations.map(l=> t(l.role==="cache" ? "瓦片缓存目录" : "保存及导出临时目录")).join(" + ")} · {t(volume.sufficient ? "通过" : "空间不足")}</span>
        <dl><div><dt>{t("需要")}</dt><dd>{size(requiredBytes)}</dd></div>
          <div><dt>{t("可用")}</dt><dd>{size(availableBytes)}</dd></div>
          <div><dt>{t("缺口")}</dt><dd>{size(deficit)}</dd></div></dl>
      </div>;
    }) : <p>{t("没有记录各盘余量，请同时检查缓存和保存目录。")}</p>}
    <p>{t("已下载的瓦片会保留。释放空间后可恢复原任务。")}</p>
    <details className="task-diagnostic"><summary>{t("诊断详情")}</summary>
      <code>{event?.errorCode}</code>
      <p>{t("以下为失败时的空间检查结果，重试会重新检查。")}</p>
      {volumes.flatMap(v=>v.locations).map((l,i)=><p className="task-full-path" key={i}>{t(l.role === "cache" ? "缓存" : "保存位置")} · {displayPath(l.path)} · {size(l.requiredBytes)}</p>)}
    </details>
    {onManageCache && (cache || !volumes.length) && <Button size="sm" variant="secondary" onClick={onManageCache}>{t("管理缓存位置")}</Button>}
  </section>;
}
