import type { ReactNode } from "react";
import {
  Boxes, ChevronRight, Circle, CircleCheck, CircleDashed, CircleDot, CircleMinus,
  CirclePause, CircleX, Copyright, FileOutput, Folder, Grid2x2, HardDrive, Info,
  Layers, LoaderCircle, Scan, type LucideIcon,
} from "lucide-react";
import { NativeChatApprovalOption } from "@/orca/native-chat/prompts/NativeChatApprovalOption";
import type { StoredPlan } from "./api";
import { getLocale, t } from "./i18n";
import { outputFormatLabel } from "./output-formats";
import { displayPath } from "./path-display";
import { UiTooltip } from "./ui-tooltip";

const number = (n: number) => n.toLocaleString(getLocale());
export const taskBytes = (n: number) => n >= 1e9 ? (n / 1e9).toFixed(2) + " GB"
  : n >= 1e6 ? (n / 1e6).toFixed(1) + " MB" : n >= 1e3 ? (n / 1e3).toFixed(1) + " KB" : number(n) + " B";

const stateIcons: Record<string, LucideIcon> = {
  completed: CircleCheck, partial: CircleDot, failed: CircleX, interrupted: CircleX,
  cancelled: CircleMinus, discarded: CircleMinus, paused: CirclePause, queued: CircleDashed,
  downloading: LoaderCircle, verifying: LoaderCircle, processing: LoaderCircle,
  pending: CircleDashed, planned: CircleDashed,
};

export function TaskStateIcon({ state }: { state: string }) {
  const Icon = stateIcons[state] ?? Circle;
  return <Icon aria-hidden size={14} className={Icon === LoaderCircle ? "task-phase-spinner" : undefined}/>;
}

export function TaskState({ state, children }: { state: string; children: ReactNode }) {
  return <span className={'task-queue-state task-inspector-state state-' + state}>
    <TaskStateIcon state={state}/>{children}
  </span>;
}

function Property({ label, icon: Icon, children, help }: {
  label: string; icon: LucideIcon; children: ReactNode; help?: string;
}) {
  return <div className="task-property">
    <dt><Icon size={14} aria-hidden/><span>{label}</span></dt>
    <dd>{children}{help && <UiTooltip content={help} side="left">
      <span tabIndex={0} className="task-property-help" aria-label={help}><Info size={13} aria-hidden/></span>
    </UiTooltip>}</dd>
  </div>;
}

export function TaskPlanProperties({ stored, artifactBytes, dimensions, title }: {
  stored: StoredPlan; artifactBytes: number | null; dimensions: string[]; title?: string;
}) {
  const { plan } = stored;
  const { spec } = plan;
  const overlays = spec.exportOptions?.overlaySources ?? [];
  const bounds = spec.bounds.map(n => Number(n.toFixed(6)));
  const projection = spec.exportOptions?.targetCrs ?? "EPSG:3857";
  const grid = plan.tileGrids.map(g => g.pixelWidth + " × " + g.pixelHeight);
  const source = [plan.sourceName, ...overlays.map(layer => layer.sourceId)].join(" + ");
  return <dl className="task-properties">
    {source !== title && <Property label={t("图源")} icon={Layers}>{source}</Property>}
    <Property label={t("范围")} icon={Scan}>
      <details className="task-extent">
        <summary>
          <span>{spec.boundary ? t("多边形 · {0} 个面", {"0":spec.boundary.polygons.length}) : t("矩形范围")}</span>
          <ChevronRight size={13} aria-hidden/>
        </summary>
        <div>WGS84 / EPSG:4326</div>
        <p>{spec.boundary ? t("GeoTIFF、PNG 和 JPEG 按边界裁剪；瓦片容器保留源瓦片。") : t("按计划中的经纬度范围输出。")}</p>
      </details>
      <span className="task-bounds">
        <span>{bounds.slice(0,2).join(", ")}</span><span aria-hidden> → </span><span>{bounds.slice(2).join(", ")}</span>
      </span>
    </Property>
    <Property label={t("瓦片")} icon={Grid2x2}>
      <span className="task-values"><span>Z{spec.zoomLevels.join(", ")}</span><span>{t("{0} 张瓦片",{"0":number(plan.totalTiles)})}</span></span>
    </Property>
    <Property label={t("输出")} icon={FileOutput}>
      <span className="task-values"><span>{spec.outputFormats.map(outputFormatLabel).join(" + ")}</span><span>{projection}</span></span>
    </Property>
    <Property label={dimensions.length ? t("成果尺寸") : t("瓦片网格尺寸")} icon={Boxes}>{(dimensions.length ? dimensions : grid).join(" / ") || t("未知")}</Property>
    {artifactBytes !== null ?
      <Property label={t("成果大小")} icon={HardDrive} help={t("已核验成果文件的实际大小合计，不含下载缓存。")}>{taskBytes(artifactBytes)}</Property> :
      <Property label={t("建议空闲空间")} icon={HardDrive} help={t("包括成果、缓存和处理中临时文件的保守空间预算，不是最终文件大小。")}>
        {plan.requiredFreeDiskBytes != null ? taskBytes(plan.requiredFreeDiskBytes) : t("未知")}
      </Property>}
    <Property label={t("保存位置")} icon={Folder}>
      <bdi className="task-target-path" dir="ltr">{displayPath(spec.outputDirectory)}</bdi>
    </Property>
    <Property label={t("许可与署名")} icon={Copyright}>
      <span className="task-credits">{[plan.license,plan.attribution].filter(Boolean).join(" · ") || t("未提供")}</span>
    </Property>
  </dl>;
}

export function TaskPlanMetadata({ stored, jobId }: { stored: StoredPlan; jobId?: string }) {
  const { plan } = stored;
  const { exportOptions: options } = plan.spec;
  const resampling = {nearest:"最近邻",bilinear:"双线性",cubic:"三次卷积"};
  const parameters = [
    options?.resampling && t(resampling[options.resampling] ?? options.resampling),
    options?.compression === "none" ? t("不压缩") : options?.compression?.toUpperCase(),
    options?.buildPyramid == null ? null : options.buildPyramid ? t("构建金字塔") : t("不建金字塔"),
  ].filter(Boolean).join(" · ");
  return <details className="task-metadata">
    <summary><ChevronRight size={14} aria-hidden/>{t("更多参数")}</summary>
    <dl className="task-detail-list">
      {!!parameters && <div><dt>{t("导出参数")}</dt><dd>{parameters}</dd></div>}
      <div><dt>{t("解码量")}</dt><dd>{taskBytes(plan.decodedRgbaBytes)}</dd></div>
      <div><dt>{t("到期")}</dt><dd>{new Date(plan.expiresAt).toLocaleString(getLocale(), {hour12:false})}</dd></div>
      <div><dt>{t("计划 ID")}</dt><dd>{stored.planId}</dd></div>
      {jobId && <div><dt>{t("作业 ID")}</dt><dd>{jobId}</dd></div>}
      <div><dt>SHA-256</dt><dd>{plan.planHash}</dd></div>
    </dl>
  </details>;
}

// No default focus or Enter shortcut. The parent owns permission, review hash,
// stale-read guard and the specific task to which both callbacks are bound.
export function DownloadDecision({ checkLabel, checked, onChecked, busy, disabled, action, startLabel, onStart, onDiscard }: {
  checkLabel?: string; checked: boolean; onChecked: (checked: boolean) => void;
  busy: boolean; disabled: boolean; action?: "start" | "discard" | null;
  startLabel: string; onStart: () => void; onDiscard: () => void;
}) {
  return <div className="task-decision">
    {checkLabel && <label className="check-row">
      <input type="checkbox" checked={checked} disabled={busy} onChange={event=>onChecked(event.currentTarget.checked)}/>
      <span>{checkLabel}</span>
    </label>}
    <div className="task-decision-actions">
      <NativeChatApprovalOption label={action==="discard"?t("丢弃中…"):t("丢弃")} primary={false} ghost quiet disabled={busy} sending={action==="discard"} onClick={onDiscard}/>
      <NativeChatApprovalOption label={action==="start"?t("正在启动…"):startLabel} primary ghost={false} quiet disabled={busy || disabled || (!!checkLabel && !checked)} sending={action==="start"} onClick={onStart}/>
    </div>
  </div>;
}
