const string={type:'string'};
const tool=(name,description,properties={},required=[])=>({type:'function',function:{name,description,parameters:{type:'object',properties,required,additionalProperties:false}}});
export const DATA_CONNECTION_TOOLS=[
 tool('tiles3d_connections_list','List saved 3D service connections and whether their credentials are ready. Secret values are never returned. Use connectionId with data_download_plan.'),
 tool('tiles3d_connection_prepare','Prepare a 3D service connection on user request. direct uses a credential-free tileset URL; cesiumIon uses an assetId. If authentication or request headers are needed, the user enters values in the 3D connections panel; do not ask for tokens in chat or put them in tool arguments. requiredHeaders contains header names only, including Authorization or Referer when actually required. This creates configuration, not a download.',{name:string,kind:{type:'string',enum:['direct','cesiumIon']},tilesetUrl:string,assetId:{type:'integer',minimum:1},requiredHeaders:{type:'array',items:string,maxItems:16}},['name','kind']),
 tool('tiles3d_connection_test','Test a saved 3D service using credentials from the native secure store. Reports actual connection readiness; does not download the dataset.',{connectionId:string},['connectionId']),
];

const vectorConnection=DATA_CONNECTION_TOOLS.find(t=>t.function.name==='tiles3d_connection_prepare').function;
vectorConnection.parameters.properties.kind.enum=["direct", "cesiumIon", "mvt", "poi"];
vectorConnection.parameters.properties.requiredQuery={"type": "array", "items": {"type": "string"}, "maxItems": 16};
vectorConnection.description="Prepare a saved MVT, POI, or 3D data connection. For kind=poi use the exact built-in Amap/Baidu endpoint from data_source_resolve; native chooses key/ak and the user enters its value in the local connection panel. No key values in chat/tool arguments. MVT uses a tile template and requiredQuery names. "+vectorConnection.description;
DATA_CONNECTION_TOOLS.find(t=>t.function.name==='tiles3d_connections_list').function.description='List the current account\'s saved POI, MVT and 3D data connections by ID, kind, public endpoint and credential readiness. Reuse a matching saved connection before preparing another one or asking the user to enter a key again. Secret values are never returned.';
DATA_CONNECTION_TOOLS.find(t=>t.function.name==='tiles3d_connection_test').function.description='Test a saved POI, MVT or 3D connection using native credentials. POI testing sends one small-area sample query and checks provider business status. A successful test proves this API request, not complete dataset coverage or a real-world POI census.';
