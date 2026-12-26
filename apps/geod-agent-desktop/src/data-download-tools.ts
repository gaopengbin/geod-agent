import declared from "../src-tauri/codex-tools.json";
import {invoke}from '@tauri-apps/api/core';
import { api, type McpToolList } from "./api";
import { compactDataTask, dataDownloads, dataDownloadChanged, focusDataTask, previewDataTask } from "./data-downloads";
export const DATA_DOWNLOAD_ID = "builtin-data-downloads";
export function dataDownloadTools(): McpToolList { return { connectorId: DATA_DOWNLOAD_ID, name: "矢量与三维数据下载", tools: declared.filter(t => t.function.name.startsWith("data_download_")||['data_sources_list','data_source_resolve','data_local_inspect','data_regions_list','data_region_resolve','data_region_match'].includes(t.function.name)).map(({function:tool}) => ({name:tool.name,description:tool.description,inputSchema:tool.parameters})) }; }
export async function executeDataDownloadTool(conversationId: string, name: string, args: Record<string, unknown>, executionId: string,waitForApproval?:(check:()=>Promise<boolean>)=>Promise<void>) {
  if(name==='data_sources_list')return invoke('vector_sources_list',args);
  if(name==='data_source_resolve')return invoke('vector_source_resolve',{id:args.id});
  if(name==='data_region_match')return invoke(name,{...args,conversationId});
  if(name==='data_regions_list'||name==='data_region_resolve')return invoke(name,args);
  if(name==='data_local_inspect')return invoke('vector_local_inspect',{...args,conversationId});
  const workspace = await api.workspaceGet(conversationId);
  if (name === "data_download_plan") {
    // The foreground and background preserve the same raw conditions until
    // native validation. Do not drop provider-specific filters in a UI parser.
    const result=await invoke<Record<string,unknown>>('vector_source_plan',{conversationId,arguments:args,executionId});
    if(typeof result.taskId==='string'){dataDownloadChanged(conversationId,result.taskId);focusDataTask(conversationId,result.taskId,false);}
    return {...result,outputFormats:args.outputFormats??(args.kind==='tiles3d'?['3dtiles']:args.kind==='raster'?['geotiff']:args.kind==='regional'?['gpkg']:['geojson','gpkg'])};
  }
  if (name === "data_download_list") return { tasks: (await dataDownloads.list(conversationId)).map(compactDataTask) };
  const id = args.taskId;
  if (typeof id !== "string" || !id) throw new Error("请提供当前会话实际任务编号");
  if(name==="data_download_start"&&workspace.permission!=="fullAccess"&&waitForApproval){
    const planned=await dataDownloads.get(conversationId,id);
    if(planned.planHash!==args.planHash)throw new Error("计划参数已变化，请重新查看计划");
    const approved=await invoke<boolean>('data_download_approval_status',{conversationId,taskId:id,planHash:planned.planHash});
    if(!approved){
      focusDataTask(conversationId,id);
      await waitForApproval(async()=>{const current=await dataDownloads.get(conversationId,id);if(current.planHash!==planned.planHash||current.cleaned||current.status==="discarded")throw new Error("计划已变化或取消");return ["queued","downloading","verifying","completed","partial"].includes(current.status)||(current.updatedAt!==planned.updatedAt&&current.status!=="pending");});
      const task=await dataDownloads.get(conversationId,id);return compactDataTask(task);
    }
  }
  if (name === "data_download_load") return previewDataTask(conversationId, await dataDownloads.get(conversationId, id));
  const task = name === "data_download_get" ? await dataDownloads.get(conversationId, id)
    : name === "data_download_start" ? await dataDownloads.start(conversationId, id, typeof args.planHash === "string" ? args.planHash : "")
    : name === "data_download_cancel" ? await dataDownloads.cancel(conversationId, id)
    : name === "data_download_discard" ? await dataDownloads.discard(conversationId, id)
    : name === "data_download_cleanup" ? await dataDownloads.cleanup(conversationId,id,args.action as 'clean'|'restore')
    : name === "data_download_inspect" ? await dataDownloads.inspect(conversationId, id) : null;
  if (!task) throw new Error("数据下载工具不存在");
  dataDownloadChanged(conversationId, task.id); return compactDataTask(task);
}
