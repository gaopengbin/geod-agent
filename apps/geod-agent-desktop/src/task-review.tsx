import { useEffect, useState } from "react";
import { t } from "./i18n";
import { api, desktopAvailable, errorMessage, type ArtifactPreview, type Job, type Manifest } from "./api";
import "./task-review.css";

export type ReviewField = [string, string, string?];

// Approval belongs to a version, never to the location of a checkbox in React.
// Reset in render so a replacement cannot be started for one frame using the old check.
export function useTaskReview(id: string, hash: string, fields: ReviewField[]) {
  const current = { id, hash, fields, checked: false, changes: [] as string[] };
  const [review, setReview] = useState(current);
  if (review.hash !== hash || review.id !== id) {
    if (review.id === id) current.changes = fields.flatMap(([label, value, signature], index) => {
      const [, previous, key] = review.fields[index] ?? [];
      if (previous === value && signature === key) return [];
      return previous && previous !== value ? [`${label} · ${previous} → ${value}`] : [label];
    });
    if (review.id === id && !current.changes.length) current.changes.push(t("计划版本"));
    setReview(current);
  }
  return { checked: review.checked, setChecked: (checked: boolean) => setReview({ ...review, checked }),
    changes: review.changes };
}

export function ReviewChanges({ changes }: { changes: string[] }) {
  return changes.length ? <div className="task-review-change" role="alert"><strong>{t("计划已变更，请重新核对")}</strong>
    {changes.map(change => <div key={change}>{change}</div>)}</div> : null;
}

export function ReviewSummary({ fields, changes }: { fields: ReviewField[]; changes: string[] }) {
  return <>
    <ReviewChanges changes={changes}/>
    <dl className="task-review-fields">{fields.map(([label, value]) =>
      <div key={label}><dt>{label}</dt><dd>{value || t("未提供")}</dd></div>)}</dl>
  </>;
}

// Native inspection enforces artwork hashes and provenance. The job and its
// returned manifest also need to describe the same terminal result.
export function inspectedArtifacts(job: Job | null, manifest: Manifest | null): manifest is Manifest {
  if (!manifest?.assets?.length || !manifest.quality) return false;
  const {status, missingTiles} = manifest.quality;
  return job?.state === "completed" && status === "complete" && missingTiles === 0 ||
    job?.state === "partial" && status === "partial" && missingTiles > 0;
}

interface Inspection {
  id: string;
  manifest?: Manifest;
  preview?: ArtifactPreview | null;
  inspectionError?: string;
  previewError?: string;
}

export function useInspectedArtifacts(job: Job | null, revision: number) {
  const id = job && (job.state === "completed" || job.state === "partial") ? job.jobId : "";
  const [result, setResult] = useState<Inspection>({ id: "" });
  useEffect(() => {
    if (!desktopAvailable || !id) { setResult({ id: "" }); return; }
    let active = true;
    setResult({ id });
    // Preview decoding is optional. It must never hide a verified directory or
    // block polling for the next worker event.
    void api.artifactsInspect(id).then(checked => {
      if (!active) return;
      if (!inspectedArtifacts(job, checked)) {
        setResult({ id, inspectionError: t("文件清单与任务状态不一致，请重新核验。") });
        return;
      }
      setResult({ id, manifest: checked });
      void api.artifactPreview(id).then(preview => {
        if (active) setResult({ id, manifest: checked, preview });
      }).catch(cause => {
        if (active) setResult({ id, manifest: checked, previewError: errorMessage(cause) });
      });
    }).catch(cause => {
      if (active) setResult({ id, inspectionError: errorMessage(cause) });
    });
    return () => { active = false; };
  }, [id, job?.state, job?.planHash, revision]);
  return id && result.id === id && inspectedArtifacts(job, result.manifest ?? null) ? result
    : { id, inspectionError: id && result.id === id ? result.inspectionError : undefined } as Inspection;
}
