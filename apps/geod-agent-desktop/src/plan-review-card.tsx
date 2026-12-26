import { getLocale, t, localize } from "./i18n";
// i18n: presentation strings migrated
import { useState } from "react";
import { ArrowDownToLine, ShieldCheck, Trash } from "./icons";
import { Button } from "@/components/motion/button/base";
import { DownloadDecision } from "./task-inspector";
import { ReviewChanges, ReviewSummary, useTaskReview, type ReviewField } from "./task-review";
import { displayPath } from "./path-display";
import { errorMessage, type StoredPlan, type WorkspaceSettings } from "./api";

export function PlanReviewCard({ stored, title, permission, working = false, compact = false, externalErrors = false, onStart, onDiscard }: {
  stored: StoredPlan; permission?: WorkspaceSettings["permission"] | null; working?: boolean; compact?: boolean;
  title?: string;
  externalErrors?: boolean;
  onStart: (plan: StoredPlan) => Promise<void>; onDiscard: (plan: StoredPlan) => Promise<void>;
}) {
  const { plan, planId } = stored;
  const { spec } = plan;
  const overlays = spec.exportOptions?.overlaySources?.map(source => source.sourceId) ?? [];
  const fields: ReviewField[] = [
    [t("范围"), (spec.boundary ? t("多边形") : t("矩形范围")) + " · " + spec.bounds.map(n => Number(n.toFixed(6))).join(", "), JSON.stringify([spec.bounds,spec.boundary])],
    [t("图源"), [plan.sourceName, ...overlays].join(" + "), spec.sourceId],
    [t("层级"), "Z" + spec.zoomLevels.join(", ")],
    [t("输出"), spec.outputFormats.map(outputFormatLabel).join(" + ") + " · " + (spec.exportOptions?.targetCrs ?? "EPSG:3857"), JSON.stringify(spec.exportOptions)],
    [t("瓦片数量"), plan.totalTiles.toLocaleString(getLocale())],
    [t("建议空闲空间"), Number.isFinite(plan.requiredFreeDiskBytes) ? (plan.requiredFreeDiskBytes! / 1e9).toFixed(2) + " GB" : t("未知")],
    [t("保存位置"), displayPath(spec.outputDirectory)],
    [t("许可与署名"), [plan.license, plan.attribution].filter(Boolean).join(" · ")],
  ];
  const { checked, setChecked, changes } = useTaskReview(planId, plan.planHash, fields);
  const [action, setAction] = useState<"start" | "discard" | null>(null);
  const [error, setError] = useState("");
  const disabled = working || action !== null;
  async function run(next: "start" | "discard") {
    if (disabled) return;
    setAction(next); setError("");
    try { await (next === "start" ? onStart(stored) : onDiscard(stored)); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setAction(null); }
  }
  if (compact) return <section className="task-approval" data-plan-id={planId} aria-busy={action !== null} aria-label={title ?? t("待处理的影像计划")}>
    <ReviewChanges changes={changes}/>
    <DownloadDecision
      checkLabel={permission === "fullAccess" ? undefined : t("我已核对图源、范围、格式和保存位置")}
      checked={checked} onChecked={setChecked} busy={disabled} disabled={!permission} action={action}
      startLabel={permission === "fullAccess" ? t("开始下载") : t("确认并开始下载")}
      onStart={()=>void run("start")} onDiscard={()=>void run("discard")}
    />
    {error && !externalErrors && <p className="warning-text" role="alert">{localize(error)}</p>}
  </section>;
  return <section className="chat-plan-card plan-review-card" data-plan-id={stored.planId} aria-label={title ?? t("待处理的影像计划")} aria-busy={action !== null}>
    <div className="approval-title"><ShieldCheck size={18} /><strong>{title ?? stored.plan.sourceName}</strong><span className="plan-review-state">{permission === "fullAccess" ? t("待执行") : t("待确认")}</span></div>
    <ReviewSummary fields={fields} changes={changes}/>
    {permission !== "fullAccess" && <label className="check-row"><input type="checkbox" checked={checked} disabled={disabled} onChange={event => setChecked(event.target.checked)} /><span>{t("我已核对图源、范围、格式和保存位置")}</span></label>}
    <div className="plan-review-actions"><Button disabled={disabled || !permission || (permission !== "fullAccess" && !checked)} onClick={() => void run("start")}>{action === "start" ? <span className="task-spinner" /> : <ArrowDownToLine size={16} />}{action === "start" ? t("正在启动…") : permission === "fullAccess" ? t("开始下载") : t("确认并开始下载")}</Button>
      <Button variant="ghost" disabled={disabled} onClick={() => void run("discard")}>{action === "discard" ? <span className="task-spinner" /> : <Trash size={16} />}{action === "discard" ? t("丢弃中…") : t("丢弃")}</Button></div>
    {error && !externalErrors && <p className="warning-text" role="alert">{localize(error)}</p>}
  </section>;
}
import { outputFormatLabel } from "./output-formats";
