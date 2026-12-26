import { t } from "./i18n";
import type { useDownloadTelemetry } from "./use-download-telemetry";
import type { useActivityTelemetry } from "./use-activity-telemetry";

export interface PrivacyOptions {
  download: ReturnType<typeof useDownloadTelemetry>;
  activity: ReturnType<typeof useActivityTelemetry>;
}

export function privacySummary({download, activity}: PrivacyOptions) {
  const value=(ready:boolean, enabled:boolean)=>!ready ? t("未知") : enabled ? t("开") : t("关");
  return t("使用 {0} · 下载 {1}", {
    0:value(activity.ready && !activity.error,activity.enabled),
    1:value(!!download.diagnostic && !download.error,download.enabled)
  });
}

function PrivacySwitch({label, ready, enabled, busy, onToggle}:{
  label:string; ready:boolean; enabled:boolean; busy:boolean; onToggle:()=>void;
}) {
  if(!ready) return <span className="privacy-unknown">{t("状态未知")}</span>;
  return <button type="button" role="switch" className="desktop-settings-switch" aria-label={label}
    aria-checked={enabled} disabled={busy} onClick={onToggle}><span/></button>;
}

export function SettingsPrivacy({download,activity}: PrivacyOptions) {
  const {diagnostic:telemetryDiagnostic,error:telemetryError,enabled:telemetryEnabled}=download;
  return <>
    <section className="desktop-settings-section">
      <div className="desktop-settings-row">
        <div><strong>{t("Agent 使用统计")}</strong>
          <p>{t("默认开启，启动、自有渠道调用结果与可用 Token 用量会关联当前账号；不发送对话、模型名称、渠道地址或密钥。关闭会清除待上传记录，已发送的请求可能完成。下载统计单独控制。")}</p>
          {activity.error && <p role="alert">{t("使用统计状态暂不可读，将自动重查。")}</p>}
        </div>
        <PrivacySwitch label={t("Agent 使用统计")} ready={activity.ready&&!activity.error} enabled={activity.enabled}
          busy={activity.busy} onToggle={activity.toggle}/>
      </div>
    </section>
    <section className="desktop-settings-section">
      <div className="desktop-settings-row">
        <div><strong>{t("下载使用统计")}</strong>
          <p>{t("开启后，下载结果及脱敏图源、HTTP 状态、失败阶段、分盘空间数值会关联当前 GeoD 账号；不发送密钥、文件名、完整路径、坐标或对话，可随时关闭。")}</p>
          {telemetryEnabled && telemetryDiagnostic?.diagnosticsEnabled===false &&
            <p>{t("仅基础下载结果，详细诊断未开启。")}</p>}
          <p role="status">{telemetryError?t('下载统计状态暂不可读，请稍后重试。'):telemetryDiagnostic?.reason==='consent_disabled'?t('未开启下载统计，下载结果不会上报。'):telemetryDiagnostic?.reason==='collector_unavailable'?t('采集器暂不可用，下载不受影响；请重启应用或联系支持。'):telemetryDiagnostic?.reason==='no_download_observed'?t('已开启，尚未观测到新的下载任务。'):telemetryDiagnostic?.reason==='queued'?t('有 {0} 条结果等待上报。',{'0':String(telemetryDiagnostic.queuedEvents)}):telemetryDiagnostic?.reason==='transport_auth'?t('结果已保留，请重新登录后继续上报。'):telemetryDiagnostic?.reason==='transport_network'?t('结果已保留，网络恢复后会继续上报。'):telemetryDiagnostic?.reason==='transport_schema'?t('结果已保留，统计服务需更新后继续上报。'):telemetryDiagnostic?.reason==='reported'?t('最近一次上报已确认。'):telemetryDiagnostic?t('结果已保留，上报暂未确认。'):t('正在读取下载统计状态…')}</p>
        </div>
        <PrivacySwitch label={t("下载使用统计")} ready={!!telemetryDiagnostic&&!telemetryError} enabled={telemetryEnabled}
          busy={download.busy} onToggle={download.toggle}/>
      </div>
    </section>
  </>;
}
