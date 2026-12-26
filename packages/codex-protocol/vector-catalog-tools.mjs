// Public source metadata discovery, with no credentials or download side effects.
export const VECTOR_CATALOG_TOOLS = [
  {
    "type": "function",
    "function": {
      "name": "data_sources_list",
      "description": "Search the built-in vector/POI source catalog and public shared-resource channels. Use before inventing a data URL or POI tag. Covers OSM topic presets, Amap/Baidu own-key POI APIs, Natural Earth and resource channels such as Overture, GeoNames, geoBoundaries, Geofabrik, BBBike, HDX and ArcGIS Hub. Entries marked channel require selecting and inspecting an actual dataset; they are not directly downloadable. API keys never belong in tool arguments. Read metadata only; do not execute external repository scripts.",
      "parameters": {
        "type": "object",
        "properties": {
          "query": {
            "type": "string"
          },
          "topic": {
            "type": "string",
            "enum": [
              "all",
              "poi",
              "transport",
              "buildings",
              "water",
              "land",
              "boundaries"
            ]
          },
          "region": {
            "type": "string",
            "enum": [
              "all",
              "china",
              "global"
            ]
          },
          "access":{"type":"string","enum":["all","no-key","requires-key","channels"],"description":"Narrow to plannable datasets needing no API key, own-key providers, or resource directories. No-key does not mean complete coverage or unrestricted licence."},
          "offset": {
            "type": "integer",
            "minimum": 0
          },
          "limit": {
            "type": "integer",
            "minimum": 1,
            "maximum": 20
          }
        },
        "required": [],
        "additionalProperties": false
      }
    }
  },
  {
    "type": "function",
    "function": {
      "name": "data_source_resolve",
      "description": "Read one actual catalog source by id and its planArguments/requiredParameters. For a downloadable preset, call data_download_plan with sourcePresetId and the confirmed bounds/boundaryId and targetCrs; native code pins its canonical source definition and rejects conflicts. POI APIs require a matching saved kind=poi connection and keyword/category. Resource channels require choosing an actual data file/service first.",
      "parameters": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          }
        },
        "required": [
          "id"
        ],
        "additionalProperties": false
      }
    }
  }
];
