// Visual fixture only; the native SQLite migration and acknowledgement are
// covered independently. This page neither authenticates nor sends telemetry.
import {useState}from'react';import{createRoot}from'react-dom/client';
import{ModelMigrationNotice}from'../src/model-migration-notice';
import{setLanguagePreferences}from'../src/i18n';
import'../src/styles.css';import'../src/theme.css';
const params=new URLSearchParams(location.search);document.documentElement.dataset.theme=params.get('theme')??'light';
setLanguagePreferences({language:params.get('lang')==='en'?'en':'zh-CN',replyLanguage:'auto'});
function Harness(){const[visible,setVisible]=useState(true);return <main style={{maxWidth:720,margin:'40px auto',padding:16,color:'var(--app-text)',background:'var(--app-surface)'}}><ModelMigrationNotice notice={visible?{id:'fixture',provider:'DeepSeek',message:'Luna 赞助渠道已停用，已自动切换到 DeepSeek。已确认参数和任务进度已保留；后续模型调用使用 GeoD 托管额度。'}:null} onDismiss={()=>setVisible(false)}/></main>}
createRoot(document.getElementById('root')!).render(<Harness/>);
