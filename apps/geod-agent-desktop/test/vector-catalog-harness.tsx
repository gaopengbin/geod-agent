// Isolated UI fixture. Provider availability/authorization is not simulated as
// product evidence; no external requests or model calls occur on this page.
import{useState}from'react';import{createRoot}from'react-dom/client';
import{TooltipProvider}from'../src/ui-tooltip';import{SourcePage}from'../src/source-page';import{Tiles3dConnections,type PoiProvider}from'../src/tiles3d-connections';
import{setLanguagePreferences}from'../src/i18n';
import'../src/styles.css';import'../src/theme.css';import'../src/workspace.css';
const p=new URLSearchParams(location.search);document.documentElement.dataset.theme=p.get('theme')??'light';setLanguagePreferences({language:p.get('lang')==='en'?'en':'zh-CN',replyLanguage:'auto'});
const calls:{command:string;args:Record<string,unknown>}[]=[];let profiles:Record<string,unknown>[]=[];
Object.assign(window,{isTauri:true,vectorUiCalls:calls,vectorUses:[],__TAURI_INTERNALS__:{invoke:async(command:string,args:Record<string,unknown>={})=>{
 calls.push({command,args});if(command==='sources_list')return[];if(command==='tiles3d_connections_list')return profiles;
 if(command==='tiles3d_connection_prepare'){const d=args.draft as Record<string,unknown>;const profile={...d,id:'fixture-connection',revision:'fixture-revision',credentialReady:false};profiles=[profile];return profile;}
 if(command==='tiles3d_connection_save'){profiles=profiles.map(v=>({...v,credentialReady:true}));return profiles[0];}
 if(command==='vector_source_open')return{opened:true};throw Error('Unexpected UI fixture command: '+command);
}}});
function Harness(){const[provider,setProvider]=useState<PoiProvider|undefined>(),[connections,setConnections]=useState(false);return <TooltipProvider><div style={{height:'100vh',display:'grid',gridTemplateColumns:'0 minmax(0,1fr)',gridTemplateRows:'minmax(0,1fr)',background:'var(--app-surface)'}}><SourcePage active draft={null} reviewing={false} onSaved={()=>{}} onReturn={()=>{}} onOpenConnections={p=>{setProvider(p);setConnections(true);}} onUseSource={id=>(window as unknown as{vectorUses:string[]}).vectorUses.push(id)}/></div>{connections&&<Tiles3dConnections initialPoiProvider={provider} onClose={()=>setConnections(false)}/>}</TooltipProvider>}
createRoot(document.getElementById('root')!).render(<Harness/>);
