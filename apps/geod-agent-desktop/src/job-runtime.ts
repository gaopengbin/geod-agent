import type { Job, JobEvent, JobState } from "./api";

export function jobExecutionState(job: Pick<Job, "state">, workerActive?: boolean): JobState | "interrupted" {
  return workerActive === false && ["downloading", "processing", "verifying"].includes(job.state) ? "interrupted" : job.state;
}

export function tileProgressFacts(events: JobEvent[], totalTiles: number, previous?: { completedTiles?: number; progressRecordedAt?: string | null }) {
  const latest = [...events].reverse().find(event => event.completedTiles !== undefined);
  const highest = events.reduce<JobEvent | undefined>((best, event) => event.completedTiles !== undefined && (event.completedTiles >= (best?.completedTiles ?? -1)) ? event : best, undefined);
  const completed = highest?.completedTiles === undefined ? previous?.completedTiles : Math.max(highest.completedTiles, previous?.completedTiles ?? 0);
  return {
    completedTiles: completed,
    totalTiles: latest?.totalTiles ?? totalTiles,
    checkedTiles: latest?.completedTiles,
    checkingCache: completed !== undefined && latest?.completedTiles !== undefined && latest.completedTiles < completed,
    progressRecordedAt: highest?.completedTiles === completed ? highest?.occurredAt ?? null : previous?.progressRecordedAt ?? null,
  };
}

/** One progress reading for a selected job across its map, row and detail pane.
 * The ledger poll and the detail poll can finish in either order. A trailing
 * poll is not a cache recheck. A verified partial manifest is authoritative.
 */
export function selectedTileProgress(
  job: Job | null,
  events: JobEvent[],
  total: number,
  snapshot?: { job: Job | null; seq: number; totalTiles?: number; completedTiles?: number; checkingCache?: boolean },
  verifiedMissing?: number,
) {
  const scoped = job ? events.filter(e => e.jobId === job.jobId && (e.totalTiles == null || e.totalTiles === total)) : [];
  const observed = tileProgressFacts(scoped, total);
  if (!job) return observed;
  if (job.state === "completed" || (job.state === "partial" && verifiedMissing != null)) {
    return { ...observed, completedTiles: Math.max(0, total - (verifiedMissing ?? 0)), checkingCache: false };
  }
  if (!snapshot?.job || snapshot.job.jobId !== job.jobId || snapshot.job.planId !== job.planId ||
      snapshot.job.planHash !== job.planHash || (snapshot.totalTiles != null && snapshot.totalTiles !== total) ||
      snapshot.completedTiles == null || snapshot.completedTiles > total) return observed;
  const newer = snapshot.seq > (scoped.at(-1)?.seq ?? 0);
  const merged = tileProgressFacts(scoped, total, snapshot);
  if (!newer) return merged;
  return { ...merged, checkingCache: snapshot.checkingCache ?? false, checkedTiles: undefined };
}

export function jobStatusFacts(job: Job, workerActive: boolean, events: JobEvent[], totalTiles: number) {
  const progress = tileProgressFacts(events, totalTiles);
  const total = progress.totalTiles;
  const completed = job.state === "completed" ? total : progress.completedTiles;
  return {
    jobId: job.jobId, planId: job.planId, state: jobExecutionState(job, workerActive), ledgerState: job.state,
    workerActive, version: job.version, completedTiles: completed ?? null, totalTiles: total,
    percent: completed !== undefined && total > 0 ? Math.round(completed / total * 100) : null,
    checkingCache: workerActive && job.state === "downloading" && progress.checkingCache,
    checkedTiles: progress.checkingCache ? progress.checkedTiles : null,
    progressRecordedAt: progress.progressRecordedAt, checkedAt: new Date().toISOString(),
    latestError: [...events].reverse().find(event => event.errorCode)?.errorCode ?? null,
    monitoring: "desktop-background",
  };
}
