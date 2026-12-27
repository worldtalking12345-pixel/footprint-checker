const zipInput = document.getElementById("zipInput");
const chooseZipButton = document.getElementById("chooseZip");
const clearButton = document.getElementById("clearSelection");
const statusBox = document.getElementById("status");
const summaryPanel = document.getElementById("summaryPanel");
const filesPanel = document.getElementById("filesPanel");
const analysisPanel = document.getElementById("analysisPanel");
const fileFilter = document.getElementById("fileFilter");
const nameFilter = document.getElementById("nameFilter");
const analyzeButton = document.getElementById("analyzeButton");

let discoveredFiles = [];
let selectedWorldName = "選択したワールド";
let currentZip = null;
let isAnalyzing = false;
let lastAnalysis = null;

function setStatus(message, type = "") {
  statusBox.textContent = message;
  statusBox.className = `status ${type}`.trim();
}
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
}
function normalizePath(path) { return path.replaceAll("\\", "/").replace(/^\/+/, ""); }

function identifyDimension(path, kind) {
  const segments = normalizePath(path).split("/").filter(Boolean);
  const kindIndex = segments.lastIndexOf(kind);
  if (kindIndex < 0) return null;
  const before = segments.slice(0, kindIndex);
  let relative = before;
  const dimensionsIndex = before.lastIndexOf("dimensions");
  if (dimensionsIndex >= 0) relative = before.slice(dimensionsIndex);
  else if (before.length && !["DIM-1", "DIM1"].includes(before.at(-1))) relative = before.slice(1);

  if (relative.length === 0) return { key: "overworld", label: "オーバーワールド" };
  if (relative.length === 1 && relative[0] === "DIM-1") return { key: "the_nether", label: "ネザー（旧形式 DIM-1）" };
  if (relative.length === 1 && relative[0] === "DIM1") return { key: "the_end", label: "エンド（旧形式 DIM1）" };
  if (relative[0] === "dimensions" && relative.length >= 3) {
    const namespace = relative[1], dimension = relative[2];
    const key = `${namespace}:${dimension}`;
    const known = {"minecraft:overworld":"オーバーワールド","minecraft:the_nether":"ネザー","minecraft:the_end":"エンド"};
    return { key, label: known[key] || `${namespace}：${dimension}` };
  }
  return { key: relative.join("/"), label: relative.join("/") };
}

function classifyEntry(entry) {
  const path = normalizePath(entry.name);
  const segments = path.split("/");
  const fileName = segments.at(-1);
  if (!fileName || !fileName.toLowerCase().endsWith(".mca")) return null;
  for (const kind of ["region", "poi"]) {
    if (segments.includes(kind)) {
      const dim = identifyDimension(path, kind);
      if (!dim) continue;
      const match = fileName.match(/^r\.(-?\d+)\.(-?\d+)\.mca$/i);
      return {
        path, name: fileName, kind, dimensionKey: dim.key,
        dimensionLabel: dim.label, size: entry._data?.uncompressedSize || 0,
        compressedSize: entry._data?.compressedSize || 0, entry,
        regionX: match ? Number(match[1]) : null,
        regionZ: match ? Number(match[2]) : null
      };
    }
  }
  return null;
}

function renderResults(files) {
  const dimensions = new Map();
  for (const file of files) {
    if (!dimensions.has(file.dimensionKey)) dimensions.set(file.dimensionKey, {label:file.dimensionLabel,region:0,poi:0});
    dimensions.get(file.dimensionKey)[file.kind]++;
  }
  document.getElementById("worldLabel").textContent = `読み込んだワールド：${selectedWorldName}`;
  document.getElementById("regionCount").textContent = files.filter(f=>f.kind==="region").length.toLocaleString("ja-JP");
  document.getElementById("poiCount").textContent = files.filter(f=>f.kind==="poi").length.toLocaleString("ja-JP");
  document.getElementById("dimensionCount").textContent = dimensions.size.toLocaleString("ja-JP");
  const dimensionList = document.getElementById("dimensionList");
  dimensionList.replaceChildren();
  if (!dimensions.size) {
    const empty = document.createElement("p"); empty.className="muted";
    empty.textContent="ZIP内に region / poi フォルダの .mca ファイルが見つかりませんでした。ワールドフォルダを圧縮したZIPか確認してください。";
    dimensionList.append(empty);
  } else {
    for (const dim of dimensions.values()) {
      const card=document.createElement("div");card.className="dimension-card";
      const title=document.createElement("div");title.className="dimension-title";title.textContent=dim.label;
      const counts=document.createElement("div");counts.className="counts";
      const region=document.createElement("span");region.className="count-pill";region.textContent=`region：${dim.region} ファイル`;
      const poi=document.createElement("span");poi.className="count-pill";poi.textContent=`poi：${dim.poi} ファイル`;
      counts.append(region,poi);card.append(title,counts);dimensionList.append(card);
    }
  }
  summaryPanel.classList.remove("hidden");
  filesPanel.classList.remove("hidden");
  analysisPanel.classList.remove("hidden");
  clearButton.disabled=false;
  analyzeButton.disabled = files.filter(f=>f.kind==="region").length === 0;
  updateFileTable();
}
function updateFileTable() {
  const kind=fileFilter.value,query=nameFilter.value.trim().toLowerCase();
  const filtered=discoveredFiles.filter(file=>(kind==="all"||file.kind===kind)&&(!query||file.name.toLowerCase().includes(query)||file.path.toLowerCase().includes(query)||file.dimensionLabel.toLowerCase().includes(query)));
  const tbody=document.getElementById("fileTable");tbody.replaceChildren();
  for(const file of filtered){const row=document.createElement("tr");[file.dimensionLabel,file.kind,file.name,formatBytes(file.size)].forEach((value,index)=>{const cell=document.createElement("td");cell.textContent=value;if(index===2)cell.className="filename";row.append(cell);});row.title=file.path;tbody.append(row);}
  document.getElementById("fileShown").textContent=`${filtered.length.toLocaleString("ja-JP")} / ${discoveredFiles.length.toLocaleString("ja-JP")} ファイルを表示中`;
}

function readI32(view, offset) {
  if (offset < 0 || offset + 4 > view.byteLength) throw new Error("NBTデータが途中で終わっています");
  return view.getInt32(offset, false);
}
function readU16(view, offset) {
  if (offset < 0 || offset + 2 > view.byteLength) throw new Error("NBTデータが途中で終わっています");
  return view.getUint16(offset, false);
}
function skipBytes(view, offset, count) {
  if (!Number.isSafeInteger(count) || count < 0 || offset + count > view.byteLength) throw new Error("NBTの長さ情報が不正です");
  return offset + count;
}
function skipNbtPayload(type, view, offset, depth = 0) {
  if (depth > 64) throw new Error("NBTの入れ子が深すぎます");
  switch (type) {
    case 1: return skipBytes(view, offset, 1);
    case 2: return skipBytes(view, offset, 2);
    case 3: case 5: return skipBytes(view, offset, 4);
    case 4: case 6: return skipBytes(view, offset, 8);
    case 7: {
      const length = readI32(view, offset);
      if (length < 0) throw new Error("NBT ByteArrayの長さが不正です");
      return skipBytes(view, offset + 4, length);
    }
    case 8: {
      const length = readU16(view, offset);
      return skipBytes(view, offset + 2, length);
    }
    case 9: {
      if (offset + 5 > view.byteLength) throw new Error("NBT Listが途中で終わっています");
      const childType = view.getUint8(offset);
      const length = readI32(view, offset + 1);
      if (length < 0 || length > 2000000) throw new Error("NBT Listの要素数が不正です");
      let cursor = offset + 5;
      for (let i = 0; i < length; i++) cursor = skipNbtPayload(childType, view, cursor, depth + 1);
      return cursor;
    }
    case 10: {
      let cursor = offset;
      let count = 0;
      while (true) {
        if (cursor >= view.byteLength) throw new Error("NBT Compoundが閉じられていません");
        const childType = view.getUint8(cursor++);
        if (childType === 0) return cursor;
        const nameLength = readU16(view, cursor);
        cursor = skipBytes(view, cursor + 2, nameLength);
        cursor = skipNbtPayload(childType, view, cursor, depth + 1);
        if (++count > 100000) throw new Error("NBT Compoundの要素数が多すぎます");
      }
    }
    case 11: case 12: {
      const length = readI32(view, offset);
      const width = type === 11 ? 4 : 8;
      if (length < 0 || length > 20000000) throw new Error("NBT配列の長さが不正です");
      return skipBytes(view, offset + 4, length * width);
    }
    default: throw new Error(`未対応のNBTタグ型です: ${type}`);
  }
}
function readNbtString(view, offset) {
  const length = readU16(view, offset);
  const start = offset + 2;
  const end = skipBytes(view, start, length);
  return { value: new TextDecoder("utf-8").decode(new Uint8Array(view.buffer, view.byteOffset + start, length)), next: end };
}
function parseNbtPayload(type, view, offset, depth = 0) {
  if (depth > 64) throw new Error("NBTの入れ子が深すぎます");
  switch (type) {
    case 1: return {value:view.getInt8(offset),next:skipBytes(view,offset,1)};
    case 2: return {value:view.getInt16(offset,false),next:skipBytes(view,offset,2)};
    case 3: return {value:readI32(view,offset),next:skipBytes(view,offset,4)};
    case 4: return {value:view.getBigInt64(offset,false),next:skipBytes(view,offset,8)};
    case 5: return {value:view.getFloat32(offset,false),next:skipBytes(view,offset,4)};
    case 6: return {value:view.getFloat64(offset,false),next:skipBytes(view,offset,8)};
    case 7: {
      const length=readI32(view,offset); if(length<0)throw new Error("NBT ByteArrayの長さが不正です");
      const start=offset+4,end=skipBytes(view,start,length);
      return {value:new Uint8Array(view.buffer,view.byteOffset+start,length),next:end};
    }
    case 8: { const item=readNbtString(view,offset); return {value:item.value,next:item.next}; }
    case 9: {
      if(offset+5>view.byteLength)throw new Error("NBT Listが途中で終わっています");
      const childType=view.getUint8(offset),length=readI32(view,offset+1);
      if(length<0||length>2000000)throw new Error("NBT Listの要素数が不正です");
      let cursor=offset+5; const values=new Array(length);
      for(let i=0;i<length;i++){const item=parseNbtPayload(childType,view,cursor,depth+1);values[i]=item.value;cursor=item.next;}
      return {value:values,next:cursor};
    }
    case 10: {
      const value=Object.create(null); let cursor=offset,count=0;
      while(true){
        if(cursor>=view.byteLength)throw new Error("NBT Compoundが閉じられていません");
        const childType=view.getUint8(cursor++); if(childType===0)break;
        const named=readNbtString(view,cursor); cursor=named.next;
        const item=parseNbtPayload(childType,view,cursor,depth+1); value[named.value]=item.value; cursor=item.next;
        if(++count>100000)throw new Error("NBT Compoundの要素数が多すぎます");
      }
      return {value,next:cursor};
    }
    case 11: {
      const length=readI32(view,offset);if(length<0||length>20000000)throw new Error("NBT IntArrayの長さが不正です");
      const start=offset+4,end=skipBytes(view,start,length*4),value=new Int32Array(length);
      for(let i=0;i<length;i++)value[i]=view.getInt32(start+i*4,false);
      return {value,next:end};
    }
    case 12: {
      const length=readI32(view,offset);if(length<0||length>20000000)throw new Error("NBT LongArrayの長さが不正です");
      const start=offset+4,end=skipBytes(view,start,length*8),value=new BigInt64Array(length);
      for(let i=0;i<length;i++)value[i]=view.getBigInt64(start+i*8,false);
      return {value,next:end};
    }
    default: throw new Error(`未対応のNBTタグ型です: ${type}`);
  }
}
function parseNbtRoot(buffer) {
  const view=new DataView(buffer);
  if(view.byteLength<4||view.getUint8(0)!==10)throw new Error("NBTルートがCompoundではありません");
  const rootName=readNbtString(view,1);
  return parseNbtPayload(10,view,rootName.next).value;
}
function readChunkNbtInfo(root) {
  const data=root.Level||root;
  const status=data.Status??data.status??root.Status??null;
  return {
    status:typeof status==="string"?status:null,
    dataVersion:Number.isInteger(root.DataVersion)?root.DataVersion:null,
    xPos:Number.isInteger(data.xPos)?data.xPos:null,
    zPos:Number.isInteger(data.zPos)?data.zPos:null
  };
}
const MARKER_TYPES = {
  nether_portal:{label:"ネザーポータル",color:"#a855f7",image:"assets/nether_portal.webp"},
  end_portal:{label:"エンドポータル",color:"#263238",image:"assets/end_portal.png"},
  beacon:{label:"ビーコン",color:"#06b6d4",image:"assets/beacon.png"},
  lodestone:{label:"ロードストーン",color:"#d97706",image:"assets/lodestone.png"}
};
function addMarker(target, dimension, type, x, y, z) {
  if(!MARKER_TYPES[type]||![x,y,z].every(Number.isFinite))return;
  target.push({dimension,type,x:Math.trunc(x),y:Math.trunc(y),z:Math.trunc(z)});
}
const markerImages = Object.fromEntries(Object.entries(MARKER_TYPES).map(([type, style]) => {
  const image = new Image(); image.onload = () => { if (typeof scheduleMapDraw === "function") scheduleMapDraw(); }; image.src = style.image; return [type, image];
}));
// Face-connected portal blocks are represented by one marker per connected structure.
function collapseAdjacentPortalMarkers(markers) {
  const output = [], groups = new Map();
  for (const marker of markers) {
    if (marker.type !== "nether_portal" && marker.type !== "end_portal") { output.push(marker); continue; }
    const groupKey = `${marker.dimension}|${marker.type}`;
    if (!groups.has(groupKey)) groups.set(groupKey, []);
    groups.get(groupKey).push(marker);
  }
  for (const group of groups.values()) {
    const byPos = new Map(group.map(m => [`${m.x},${m.y},${m.z}`, m]));
    const visited = new Set();
    for (const marker of group) {
      const start = `${marker.x},${marker.y},${marker.z}`;
      if (visited.has(start)) continue;
      visited.add(start);
      const queue = [marker]; let representative = marker;
      for (let q = 0; q < queue.length; q++) {
        const current = queue[q];
        if (current.y < representative.y || (current.y === representative.y && (current.x < representative.x || (current.x === representative.x && current.z < representative.z)))) representative = current;
        for (const [dx,dy,dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
          const key = `${current.x+dx},${current.y+dy},${current.z+dz}`;
          if (!visited.has(key) && byPos.has(key)) { visited.add(key); queue.push(byPos.get(key)); }
        }
      }
      output.push(representative);
    }
  }
  return output;
}
function collectRegionMarkers(root, dimension, chunkX, chunkZ, target) {
  const data=root.Level||root;
  const blockEntities=data.block_entities||data.TileEntities||[];
  for(const entity of blockEntities){
    const id=entity.id||entity.Id;
    if(id==="minecraft:beacon"||id==="Beacon")addMarker(target,dimension,"beacon",entity.x,entity.y,entity.z);
  }
  const sections=data.sections||data.Sections||[];
  for(const section of sections){
    const states=section.block_states||section.BlockStates;
    if(!states)continue;
    const palette=states.palette||states.Palette;
    if(!Array.isArray(palette)||!palette.length)continue;
    const paletteTypes=palette.map(entry=>{
      const name=entry.Name||entry.name||"";
      if(name==="minecraft:end_portal")return "end_portal";
      if(name==="minecraft:lodestone")return "lodestone";
      if(name==="minecraft:nether_portal")return "nether_portal";
      if(name==="minecraft:beacon")return "beacon";
      return null;
    });
    if(!paletteTypes.some(Boolean))continue;
    const sectionY=Number(section.Y??section.y??0);
    const packed=states.data||states.Data;
    if(!packed||palette.length===1){
      const type=paletteTypes[0]; if(!type)continue;
      for(let i=0;i<4096;i++)addMarker(target,dimension,type,chunkX*16+(i&15),sectionY*16+((i>>8)&15),chunkZ*16+((i>>4)&15));
      continue;
    }
    const bits=Math.max(4,Math.ceil(Math.log2(palette.length)));
    const perLong=Math.floor(64/bits),mask=(1n<<BigInt(bits))-1n;
    for(let i=0;i<4096;i++){
      const wordIndex=Math.floor(i/perLong); if(wordIndex>=packed.length)break;
      const word=BigInt.asUintN(64,packed[wordIndex]);
      const paletteIndex=Number((word>>BigInt((i%perLong)*bits))&mask);
      const type=paletteTypes[paletteIndex]; if(!type)continue;
      addMarker(target,dimension,type,chunkX*16+(i&15),sectionY*16+((i>>8)&15),chunkZ*16+((i>>4)&15));
    }
  }
}
function collectPoiMarkers(root, dimension, target) {
  const visited=new Set();
  function walk(value,depth=0){
    if(!value||typeof value!=="object"||depth>32||visited.has(value))return;
    visited.add(value);
    if(!ArrayBuffer.isView(value)&&!Array.isArray(value)){
      const type=String(value.type||value.Type||"").replace(/^minecraft:/,"");
      const pos=value.pos||value.Pos;
      if((type==="nether_portal"||type==="lodestone")&&pos&&pos.length>=3){
        addMarker(target,dimension,type,Number(pos[0]),Number(pos[1]),Number(pos[2]));
      }
      for(const child of Object.values(value))walk(child,depth+1);
    }else if(Array.isArray(value)){
      for(const child of value)walk(child,depth+1);
    }
  }
  walk(root);
}

async function decompressChunk(bytes, compression) {
  if (compression === 3) return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const format = compression === 2 ? "deflate" : compression === 1 ? "gzip" : null;
  if (!format) throw new UnsupportedCompressionError(compression);
  if (typeof DecompressionStream === "undefined") throw new Error("このブラウザは圧縮データの展開機能に対応していません");
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
  return await new Response(stream).arrayBuffer();
}
class UnsupportedCompressionError extends Error {
  constructor(code) { super(`圧縮方式 ${code} は現在未対応です`); this.code = code; }
}
function getMcaEntries(view) {
  const entries = [];
  for (let index = 0; index < 1024; index++) {
    const location = view.getUint32(index * 4, false);
    const sectorOffset = location >>> 8;
    const sectorCount = location & 0xff;
    if (sectorOffset === 0 && sectorCount === 0) continue;
    entries.push({index, sectorOffset, sectorCount, localX:index % 32, localZ:Math.floor(index / 32)});
  }
  return entries;
}
function addCount(map, key, amount = 1) { map.set(key, (map.get(key) || 0) + amount); }
function yieldToBrowser() { return new Promise(resolve => setTimeout(resolve, 0)); }

async function parseRegionFile(file) {
  const arrayBuffer = await file.entry.async("arraybuffer");
  const view = new DataView(arrayBuffer);
  const result = {
    path:file.path, name:file.name, dimensionLabel:file.dimensionLabel,
    chunkCount:0, fullCount:0, incompleteCount:0, unknownCount:0,
    errorCount:0, unsupportedCount:0, statuses:new Map(), dataVersions:new Map(),
    errorReasons:new Map(), errorExamples:[], errors:[], mapChunks:[], markers:[], markerErrors:0
  };
  if (view.byteLength < 8192) {
    result.errorCount++;
    result.fileError = "ファイルがヘッダーより小さい";
    result.errors.push({path:file.path, name:file.name, dimension:file.dimensionLabel, slot:"-", reason:result.fileError});
    return result;
  }
  const entries = getMcaEntries(view);
  const regionX = file.regionX, regionZ = file.regionZ;
  if (regionX === null || regionZ === null) {
    result.errorCount += entries.length || 1;
    result.fileError = "ファイル名が r.X.Z.mca 形式ではない";
    result.errors.push({path:file.path, name:file.name, dimension:file.dimensionLabel, slot:"-", reason:result.fileError});
    return result;
  }
  const dir = file.path.slice(0, file.path.lastIndexOf("/") + 1);
  for (const slot of entries) {
    result.chunkCount++;
    try {
      const {sectorOffset, sectorCount, localX, localZ} = slot;
      if (sectorOffset < 2 || sectorCount < 1) throw new Error("ヘッダー領域または無効なセクターを参照しています");
      const position = sectorOffset * 4096;
      if (position + 5 > view.byteLength) throw new Error("チャンク位置がファイル範囲外です");
      const length = view.getUint32(position, false);
      if (length < 1 || length + 4 > sectorCount * 4096 || position + 4 + length > view.byteLength) {
        throw new Error("チャンクデータの長さが不正です");
      }
      const compressionByte = view.getUint8(position + 4);
      const external = (compressionByte & 0x80) !== 0;
      const compression = compressionByte & 0x7f;
      let compressed;
      if (external) {
        const chunkX = regionX * 32 + localX;
        const chunkZ = regionZ * 32 + localZ;
        const externalPath = `${dir}c.${chunkX}.${chunkZ}.mcc`;
        const externalEntry = currentZip.file(externalPath);
        if (!externalEntry) throw new Error(`外部チャンクファイルがありません: ${externalPath}`);
        compressed = new Uint8Array(await externalEntry.async("arraybuffer"));
      } else {
        compressed = new Uint8Array(arrayBuffer, position + 5, length - 1);
      }
      const nbtBuffer = await decompressChunk(compressed, compression);
      const nbtRoot = parseNbtRoot(nbtBuffer);
      const info = readChunkNbtInfo(nbtRoot);
      if (info.dataVersion !== null) addCount(result.dataVersions, String(info.dataVersion));
      const chunkX = Number.isInteger(info.xPos) ? info.xPos : regionX * 32 + localX;
      const chunkZ = Number.isInteger(info.zPos) ? info.zPos : regionZ * 32 + localZ;
      let mapStatus = "unknown";
      if (info.status === null || info.status === "") {
        result.unknownCount++;
        addCount(result.statuses, "(Statusなし)");
      } else {
        addCount(result.statuses, info.status);
        if (info.status === "minecraft:full" || info.status === "full") { result.fullCount++; mapStatus = "full"; }
        else { result.incompleteCount++; mapStatus = "incomplete"; }
      }
      result.mapChunks.push({x:chunkX,z:chunkZ,status:mapStatus,dimension:file.dimensionLabel,statusText:info.status || "Statusなし"});
      try{collectRegionMarkers(nbtRoot,file.dimensionLabel,chunkX,chunkZ,result.markers);}
      catch(markerError){result.markerErrors++;}
    } catch (error) {
      if (error instanceof UnsupportedCompressionError) {
        result.unsupportedCount++;
        addCount(result.errorReasons, `未対応圧縮方式 ${error.code}`);
      } else {
        result.errorCount++;
        const reason = error && error.message ? error.message : String(error);
        addCount(result.errorReasons, reason);
        result.errors.push({path:file.path, name:file.name, dimension:file.dimensionLabel,
          slot:slot.index, chunkX:regionX * 32 + slot.localX,
          chunkZ:regionZ * 32 + slot.localZ, reason});
        if (result.errorExamples.length < 3) result.errorExamples.push(`slot ${slot.index}: ${reason}`);
      }
    }
  }
  return result;
}

async function parsePoiFile(file) {
  const result={path:file.path,name:file.name,dimensionLabel:file.dimensionLabel,markers:[],errors:[]};
  const arrayBuffer=await file.entry.async("arraybuffer"),view=new DataView(arrayBuffer);
  if(view.byteLength<8192){result.errors.push("ファイルがヘッダーより小さい");return result;}
  const regionX=file.regionX,regionZ=file.regionZ;
  if(regionX===null||regionZ===null){result.errors.push("ファイル名が r.X.Z.mca 形式ではない");return result;}
  const dir=file.path.slice(0,file.path.lastIndexOf("/")+1);
  for(const slot of getMcaEntries(view)){
    try{
      const {sectorOffset,sectorCount,localX,localZ}=slot;
      if(sectorOffset<2||sectorCount<1)continue;
      const position=sectorOffset*4096;
      if(position+5>view.byteLength)throw new Error("チャンク位置がファイル範囲外です");
      const length=view.getUint32(position,false);
      if(length<1||length+4>sectorCount*4096||position+4+length>view.byteLength)throw new Error("チャンクデータの長さが不正です");
      const compressionByte=view.getUint8(position+4),external=(compressionByte&0x80)!==0,compression=compressionByte&0x7f;
      let compressed;
      if(external){
        const externalPath=`${dir}c.${regionX*32+localX}.${regionZ*32+localZ}.mcc`;
        const externalEntry=currentZip.file(externalPath);if(!externalEntry)throw new Error(`外部チャンクファイルがありません: ${externalPath}`);
        compressed=new Uint8Array(await externalEntry.async("arraybuffer"));
      }else compressed=new Uint8Array(arrayBuffer,position+5,length-1);
      const nbtBuffer=await decompressChunk(compressed,compression);
      collectPoiMarkers(parseNbtRoot(nbtBuffer),file.dimensionLabel,result.markers);
    }catch(error){result.errors.push(`slot ${slot.index}: ${error.message||error}`);}
  }
  return result;
}

async function renderAnalysis(results, poiResults = []) {
  const totals={chunks:0,full:0,incomplete:0,unknown:0,errors:0,unsupported:0};
  const statuses=new Map(), versions=new Map(), allErrors=[];
  for(const file of results){
    totals.chunks+=file.chunkCount; totals.full+=file.fullCount; totals.incomplete+=file.incompleteCount;
    totals.unknown+=file.unknownCount; totals.errors+=file.errorCount; totals.unsupported+=file.unsupportedCount;
    for(const [k,v] of file.statuses)addCount(statuses,k,v);
    for(const [k,v] of file.dataVersions)addCount(versions,k,v);
    if(file.errors)allErrors.push(...file.errors);
  }
  for(const [id,key] of [['chunkTotal','chunks'],['chunkFull','full'],['chunkIncomplete','incomplete'],['chunkUnknown','unknown'],['chunkErrors','errors'],['chunkUnsupported','unsupported']])document.getElementById(id).textContent=totals[key].toLocaleString('ja-JP');
  const statusBody=document.getElementById('statusTable'); statusBody.replaceChildren();
  const statusRows=[...statuses.entries()].sort((a,b)=>b[1]-a[1]);
  for(let i=0;i<statusRows.length;i+=100){const frag=document.createDocumentFragment();for(const [status,count] of statusRows.slice(i,i+100)){const row=document.createElement('tr');const judgment=status==='minecraft:full'||status==='full'?'生成完了':status==='(Statusなし)'?'Status不明':'未生成';[status,count.toLocaleString('ja-JP'),judgment].forEach(v=>{const c=document.createElement('td');c.textContent=v;row.append(c)});frag.append(row)}statusBody.append(frag);await yieldToBrowser()}
  const regionBody=document.getElementById('regionAnalysisTable'); regionBody.replaceChildren();
  for(let i=0;i<results.length;i+=100){const frag=document.createDocumentFragment();for(const file of results.slice(i,i+100)){const row=document.createElement('tr');[file.dimensionLabel,file.name,file.chunkCount,file.fullCount,file.incompleteCount,file.unknownCount,file.errorCount+file.unsupportedCount].forEach((v,j)=>{const c=document.createElement('td');c.textContent=String(v);if(j===1)c.className='filename';row.append(c)});if(file.fileError)row.title=file.fileError;frag.append(row)}regionBody.append(frag);await yieldToBrowser()}
  const errorBody=document.getElementById('errorTable'); errorBody.replaceChildren();
  for(let i=0;i<allErrors.length;i+=100){const frag=document.createDocumentFragment();for(const e of allErrors.slice(i,i+100)){const row=document.createElement('tr');[e.dimension,e.name,e.slot,e.chunkX??'-',e.chunkZ??'-',e.reason].forEach((v,j)=>{const c=document.createElement('td');c.textContent=String(v);if(j===1)c.className='filename';row.append(c)});row.title=e.path;frag.append(row)}errorBody.append(frag);await yieldToBrowser()}
  document.getElementById('errorCountLabel').textContent=`${allErrors.length.toLocaleString('ja-JP')} 件`;
  document.getElementById('downloadErrors').disabled=allErrors.length===0;
  const versionText=[...versions.entries()].map(([v,n])=>`${v}（${n}チャンク）`).join('、')||'取得できませんでした';
  const reasons=new Map();for(const file of results)for(const [reason,count] of file.errorReasons||[])addCount(reasons,reason,count);
  const top=[...reasons.entries()].sort((a,b)=>b[1]-a[1]).slice(0,5).map(([r,n])=>`${r}（${n}件）`).join(' / ');
  document.getElementById('analysisNote').textContent=`取得したDataVersion：${versionText}。生成完了はStatusが minecraft:full のものです。`+(top?`\nエラー内訳：${top}`:'');
  const allDetected=[...results.flatMap(file=>file.markers||[]),...poiResults.flatMap(file=>file.markers||[])];
  const uniqueDetected=new Map();
  for(const marker of allDetected)uniqueDetected.set(`${marker.dimension}|${marker.type}|${marker.x}|${marker.y}|${marker.z}`,marker);
  const collapsedDetected=collapseAdjacentPortalMarkers([...uniqueDetected.values()]);
  const markerCounts=new Map();
  for(const marker of collapsedDetected)addCount(markerCounts,marker.type);
  const markerSummary=Object.keys(MARKER_TYPES).map(type=>`${MARKER_TYPES[type].label} ${markerCounts.get(type)||0}件`).join(' / ');
  const markerErrors=results.reduce((sum,file)=>sum+(file.markerErrors||0),0)+poiResults.reduce((sum,file)=>sum+(file.errors?.length||0),0);
  document.getElementById('analysisNote').textContent += `\n検出地点：${markerSummary}。特殊ブロック解析エラー ${markerErrors} 件。`;
  document.getElementById('analysisSummary').classList.remove('hidden'); lastAnalysis=results; lastAnalysis.poiResults=poiResults; showChunkMap(results,poiResults);
}
function downloadErrorCsv(){
  if(!lastAnalysis)return;const errors=lastAnalysis.flatMap(f=>f.errors||[]);if(!errors.length)return;
  const quote=v=>'"'+String(v??'').replaceAll('"','""')+'"';
  const rows=[['ディメンション','regionファイル','ZIP内パス','スロット番号','チャンクX','チャンクZ','原因'],...errors.map(e=>[e.dimension,e.name,e.path,e.slot,e.chunkX??'',e.chunkZ??'',e.reason])];
  const csv='\uFEFF'+rows.map(r=>r.map(quote).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='footprint_checker_errors.csv';document.body.append(a);a.click();a.remove();URL.revokeObjectURL(url);
}

async function startAnalysis() {
  if (!currentZip || isAnalyzing) return;
  const regionFiles = discoveredFiles.filter(file=>file.kind==="region");
  const poiFiles = discoveredFiles.filter(file=>file.kind==="poi");
  if (!regionFiles.length) { setStatus("解析できるregionファイルがありません。","error"); return; }
  isAnalyzing = true;
  analyzeButton.disabled = true;
  chooseZipButton.disabled = true;
  clearButton.disabled = true;
  document.getElementById("analysisProgressWrap").classList.remove("hidden");
  document.getElementById("analysisSummary").classList.add("hidden");
  const progress = document.getElementById("analysisProgress");
  const progressLabel = document.getElementById("progressLabel");
  const progressPercent = document.getElementById("progressPercent");
  const results = [];
  try {
    // Process a small number of region files concurrently. This keeps the
    // browser responsive while avoiding loading too many large region files at once.
    const concurrency = Math.min(4, Math.max(1, navigator.hardwareConcurrency ? Math.floor(navigator.hardwareConcurrency / 2) : 3));
    let nextIndex = 0;
    let completed = 0;
    const workers = Array.from({length: Math.min(concurrency, regionFiles.length)}, async (_, workerIndex) => {
      while (true) {
        const index = nextIndex++;
        if (index >= regionFiles.length) return;
        const file = regionFiles[index];
        progressLabel.textContent = `解析中：${file.dimensionLabel} / ${file.name} (${completed+1}/${regionFiles.length})`;
        const result = await parseRegionFile(file);
        results[index] = result;
        completed++;
        const percent = Math.round((completed / regionFiles.length) * 100);
        progress.value = percent;
        progressPercent.textContent = `${percent}%`;
        progressLabel.textContent = `解析中：${completed.toLocaleString("ja-JP")} / ${regionFiles.length.toLocaleString("ja-JP")} ファイル`;
        if (workerIndex === 0 || completed % 2 === 0) await yieldToBrowser();
      }
    });
    await Promise.all(workers);
    progressLabel.textContent = "解析結果を画面に反映しています…";
    await yieldToBrowser();
    const poiResults=[];
    for(let i=0;i<poiFiles.length;i++){
      progressLabel.textContent=`POI解析中：${i+1}/${poiFiles.length} (${poiFiles[i].name})`;
      poiResults.push(await parsePoiFile(poiFiles[i]));
      if(i%2===0)await yieldToBrowser();
    }
    await renderAnalysis(results,poiResults);
    const totals = results.reduce((a,r)=>({chunks:a.chunks+r.chunkCount,full:a.full+r.fullCount,errors:a.errors+r.errorCount+r.unsupportedCount}),{chunks:0,full:0,errors:0});
    setStatus(`チャンク解析が完了しました（最大${Math.min(4, Math.max(1, navigator.hardwareConcurrency ? Math.floor(navigator.hardwareConcurrency / 2) : 3))}ファイルを並列処理）。格納チャンク ${totals.chunks.toLocaleString("ja-JP")} 件、生成完了 ${totals.full.toLocaleString("ja-JP")} 件。${totals.errors ? `確認が必要なチャンクが ${totals.errors.toLocaleString("ja-JP")} 件あります。` : ""}`,"success");
    progressLabel.textContent = "解析完了";
  } catch(error) {
    console.error(error);
    setStatus(`チャンク解析中にエラーが発生しました：${error.message || error}`,"error");
  } finally {
    isAnalyzing = false;
    analyzeButton.disabled = false;
    chooseZipButton.disabled = false;
    clearButton.disabled = false;
  }
}


// Canvas chunk map: bounded square world view with per-region raster caches.
const mapCanvas = document.getElementById("chunkMap");
const mapCtx = mapCanvas.getContext("2d", { alpha: false });
const mapWrap = mapCanvas.parentElement;
const mapTooltip = document.getElementById("mapTooltip");
const mapDimension = document.getElementById("mapDimension");
let mapChunks = [];
let mapChunksByDimension = new Map();
let mapMarkersByDimension = new Map();
let mapMarkersByChunk = new Map();
let mapChunkLookup = new Map();
let mapTilesByDimension = new Map();
let mapView = {scale: 1, offsetX: 0, offsetY: 0}; // pixels per block
let mapRadiusChunks = 10;
let mapPlot = {x: 58, y: 18, size: 300};
let mapDragging = false;
let mapLastPointer = null;
let mapCssWidth = 0, mapCssHeight = 0;
let mapDrawPending = false;

const WORLD_BORDER_BLOCKS = 59999968;
const WORLD_HALF_BLOCKS = WORLD_BORDER_BLOCKS / 2;
const MAX_CHUNK_RADIUS = Math.floor(WORLD_HALF_BLOCKS / 16);

function visibleMapChunks() {
  return mapChunksByDimension.get(mapDimension.value) || [];
}
function calculateMapRadius(chunks) {
  let farthestDistance = 0;
  for (const chunk of chunks) {
    farthestDistance = Math.max(farthestDistance, Math.max(Math.abs(chunk.x), Math.abs(chunk.z)));
  }
  return Math.min(MAX_CHUNK_RADIUS, Math.ceil(farthestDistance) + 10);
}
function buildDimensionTileCache() {
  mapTilesByDimension = new Map();
  const REGIONS_PER_SUPERTILE = 4;
  const REGION_PIXELS = 32;
  const SUPERTILE_PIXELS = REGIONS_PER_SUPERTILE * REGION_PIXELS;
  for (const [dimension, chunks] of mapChunksByDimension) {
    // Combine 4x4 neighboring region rasters into one 128x128 supertile.
    // Fewer drawImage calls are needed during pan/zoom, especially in dense worlds.
    const columns = new Map();
    for (const chunk of chunks) {
      if (chunk.status !== "full" && chunk.status !== "unknown") continue;
      const rx = Math.floor(chunk.x / 32), rz = Math.floor(chunk.z / 32);
      const mx = Math.floor(rx / REGIONS_PER_SUPERTILE);
      const mz = Math.floor(rz / REGIONS_PER_SUPERTILE);
      let rows = columns.get(mx);
      if (!rows) columns.set(mx, rows = new Map());
      let tile = rows.get(mz);
      if (!tile) {
        const canvas = document.createElement("canvas");
        canvas.width = SUPERTILE_PIXELS;
        canvas.height = SUPERTILE_PIXELS;
        tile = {canvas, ctx: canvas.getContext("2d"), mx, mz};
        rows.set(mz, tile);
      }
      const localRx = ((rx % REGIONS_PER_SUPERTILE) + REGIONS_PER_SUPERTILE) % REGIONS_PER_SUPERTILE;
      const localRz = ((rz % REGIONS_PER_SUPERTILE) + REGIONS_PER_SUPERTILE) % REGIONS_PER_SUPERTILE;
      const localX = ((chunk.x % 32) + 32) % 32;
      const localZ = ((chunk.z % 32) + 32) % 32;
      tile.ctx.fillStyle = chunk.status === "full" ? "#08cf4b" : "#f59e0b";
      tile.ctx.fillRect(
        localRx * REGION_PIXELS + localX,
        (REGIONS_PER_SUPERTILE - 1 - localRz) * REGION_PIXELS + (31 - localZ),
        1, 1
      );
    }
    const rowsByX = new Map();
    for (const [mx, rows] of columns) {
      rowsByX.set(mx, { mzValues: [...rows.keys()].sort((a, b) => a - b), tiles: rows });
    }
    mapTilesByDimension.set(dimension, {
      mxValues: [...columns.keys()].sort((a, b) => a - b),
      rowsByX
    });
  }
}
function lowerBoundNumber(values, target) {
  let low = 0, high = values.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (values[mid] < target) low = mid + 1;
    else high = mid;
  }
  return low;
}
function scheduleMapDraw() {
  if (mapDrawPending) return;
  mapDrawPending = true;
  requestAnimationFrame(() => {
    mapDrawPending = false;
    drawChunkMap();
  });
}
function updateMapPlot() {
  const margins = {left: 58, right: 66, top: 18, bottom: 54};
  const availableWidth = Math.max(100, mapCssWidth - margins.left - margins.right);
  const availableHeight = Math.max(100, mapCssHeight - margins.top - margins.bottom);
  const size = Math.min(availableWidth, availableHeight);
  mapPlot = {
    x: margins.left + (availableWidth - size) / 2,
    y: margins.top + (availableHeight - size) / 2,
    size
  };
}
function resizeMapCanvas() {
  if (!mapCanvas || mapWrap.clientWidth === 0) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const maxSize = Math.max(240, Math.floor(window.innerHeight * 0.62));
  const displaySize = Math.min(mapWrap.clientWidth, maxSize);
  mapCssWidth = Math.max(240, Math.floor(displaySize));
  mapCssHeight = mapCssWidth;
  mapCanvas.style.width = `${mapCssWidth}px`;
  mapCanvas.style.height = `${mapCssHeight}px`;
  mapCanvas.width = Math.round(mapCssWidth * dpr);
  mapCanvas.height = Math.round(mapCssHeight * dpr);
  mapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  updateMapPlot();
  clampMapView();
  drawChunkMap();
}
function blockToScreen(blockX, blockZ) {
  return {
    x: mapPlot.x + mapPlot.size / 2 + blockX * mapView.scale + mapView.offsetX,
    y: mapPlot.y + mapPlot.size / 2 - blockZ * mapView.scale + mapView.offsetY
  };
}
function minimumMapScale() {
  return mapPlot.size / (mapRadiusChunks * 32);
}
function clampMapView() {
  const minScale = minimumMapScale();
  mapView.scale = Math.max(minScale, Math.min(80, mapView.scale));
  const halfVisible = mapPlot.size / (2 * mapView.scale);
  const halfWorld = mapRadiusChunks * 16;
  const maxCenter = Math.max(0, halfWorld - halfVisible);
  // World center in block coordinates is (-offsetX/scale, offsetY/scale).
  const centerX = Math.max(-maxCenter, Math.min(maxCenter, -mapView.offsetX / mapView.scale));
  const centerZ = Math.max(-maxCenter, Math.min(maxCenter, mapView.offsetY / mapView.scale));
  mapView.offsetX = -centerX * mapView.scale;
  mapView.offsetY = centerZ * mapView.scale;
}
function fitChunkMap() {
  const chunks = visibleMapChunks();
  mapRadiusChunks = calculateMapRadius(chunks);
  mapView.offsetX = 0;
  mapView.offsetY = 0;
  mapView.scale = minimumMapScale();
  clampMapView();
  drawChunkMap();
}
function niceTickStep(maxAbsBlock) {
  const target = Math.max(1, maxAbsBlock / 2);
  const power = Math.pow(10, Math.floor(Math.log10(target)));
  for (const multiplier of [1, 2, 5, 10]) {
    const step = multiplier * power;
    if (step >= target) return step;
  }
  return 10 * power;
}
function markerEnabled(type) {
  const control=document.getElementById(`show-${type}`);
  return !control||control.checked;
}
function drawMapMarkers(dimension) {
  const markers=mapMarkersByDimension.get(dimension)||[];
  for(const marker of markers){
    if(!markerEnabled(marker.type))continue;
    const screen=blockToScreen(marker.x+0.5,marker.z+0.5);
    if(screen.x<mapPlot.x-14||screen.x>mapPlot.x+mapPlot.size+14||screen.y<mapPlot.y-14||screen.y>mapPlot.y+mapPlot.size+14)continue;
    const style=MARKER_TYPES[marker.type], icon=markerImages[marker.type];
    mapCtx.save();
    // Fixed CSS-pixel icon size: zooming the map never shrinks the marker or its hit area.
    mapCtx.shadowColor="rgba(0,0,0,.55)"; mapCtx.shadowBlur=3; mapCtx.shadowOffsetX=0; mapCtx.shadowOffsetY=1;
    if(icon?.complete && icon.naturalWidth){
      mapCtx.drawImage(icon,screen.x-10,screen.y-10,20,20);
    }else{
      mapCtx.fillStyle=style.color;mapCtx.strokeStyle="#fff";mapCtx.lineWidth=2;
      mapCtx.beginPath();mapCtx.arc(screen.x,screen.y,8,0,Math.PI*2);mapCtx.fill();mapCtx.stroke();
    }
    mapCtx.restore();
  }
}
function findMarkerAtPointer(dimension, x, y) {
  const chunkX=Math.floor((((x-(mapPlot.x+mapPlot.size/2+mapView.offsetX))/mapView.scale))/16);
  const chunkZ=Math.floor((-(y-(mapPlot.y+mapPlot.size/2+mapView.offsetY))/mapView.scale)/16);
  let nearest=null, nearestDistance=Infinity;
  for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
    const list=mapMarkersByChunk.get(`${dimension}|${chunkX+dx}|${chunkZ+dz}`)||[];
    for(const marker of list){
      if(!markerEnabled(marker.type))continue;
      const point=blockToScreen(marker.x+0.5,marker.z+0.5);
      const distance=Math.hypot(point.x-x,point.y-y);
      if(distance<=14 && distance<nearestDistance){nearest=marker;nearestDistance=distance;}
    }
  }
  return nearest;
}

function drawChunkMap() {
  if (!mapCtx || !mapCssWidth || !mapCssHeight) return;
  mapCtx.clearRect(0, 0, mapCssWidth, mapCssHeight);
  mapCtx.fillStyle = "#ffffff";
  mapCtx.fillRect(0, 0, mapCssWidth, mapCssHeight);

  const plot = mapPlot;
  const centerX = plot.x + plot.size / 2 + mapView.offsetX;
  const centerY = plot.y + plot.size / 2 + mapView.offsetY;
  const halfWorld = mapRadiusChunks * 16;
  const worldTopLeft = blockToScreen(-halfWorld, halfWorld);
  const worldSize = halfWorld * 2 * mapView.scale;

  mapCtx.save();
  mapCtx.beginPath();
  mapCtx.rect(plot.x, plot.y, plot.size, plot.size);
  mapCtx.clip();
  mapCtx.fillStyle = "#bdbdbd";
  mapCtx.fillRect(worldTopLeft.x, worldTopLeft.y, worldSize, worldSize);

  // Resolve only tiles intersecting the visible world rectangle. The index is
  // sparse and sorted, so distant regions are not visited during pan/zoom.
  const tileIndex = mapTilesByDimension.get(mapDimension.value);
  if (tileIndex) {
    const scale = mapView.scale;
    const worldLeft = (plot.x - centerX) / scale;
    const worldRight = (plot.x + plot.size - centerX) / scale;
    const worldBottom = -(plot.y + plot.size - centerY) / scale;
    const worldTop = -(plot.y - centerY) / scale;
    const SUPER_BLOCKS = 2048; // 4x4 region files, each 512 blocks wide.
    const minMx = Math.floor(worldLeft / SUPER_BLOCKS);
    const maxMx = Math.floor(worldRight / SUPER_BLOCKS);
    const minMz = Math.floor(worldBottom / SUPER_BLOCKS);
    const maxMz = Math.floor(worldTop / SUPER_BLOCKS);
    const firstX = lowerBoundNumber(tileIndex.mxValues, minMx);
    mapCtx.imageSmoothingEnabled = false;
    for (let xi = firstX; xi < tileIndex.mxValues.length; xi++) {
      const mx = tileIndex.mxValues[xi];
      if (mx > maxMx) break;
      const column = tileIndex.rowsByX.get(mx);
      const firstZ = lowerBoundNumber(column.mzValues, minMz);
      for (let zi = firstZ; zi < column.mzValues.length; zi++) {
        const mz = column.mzValues[zi];
        if (mz > maxMz) break;
        const tile = column.tiles.get(mz);
        // Canvas Y grows downward; the supertile's top edge is at its high-Z edge.
        const topLeft = blockToScreen(mx * SUPER_BLOCKS, (mz + 1) * SUPER_BLOCKS);
        const tileSize = SUPER_BLOCKS * scale;
        mapCtx.drawImage(tile.canvas, topLeft.x, topLeft.y, tileSize, tileSize);
      }
    }
  }
  drawMapMarkers(mapDimension.value);
  mapCtx.restore();

  mapCtx.strokeStyle = "#202820";
  mapCtx.lineWidth = 2;
  mapCtx.strokeRect(plot.x, plot.y, plot.size, plot.size);
  mapCtx.fillStyle = "#202820";
  mapCtx.font = "12px system-ui, sans-serif";
  mapCtx.textAlign = "center";
  mapCtx.textBaseline = "top";

  const visibleHalfRange = Math.min(halfWorld, plot.size / (2 * mapView.scale));
  const tickStep = niceTickStep(visibleHalfRange);
  const firstTick = Math.ceil(-halfWorld / tickStep) * tickStep;
  for (let value = firstTick; value <= halfWorld; value += tickStep) {
    const x = centerX + value * mapView.scale;
    const y = centerY - value * mapView.scale;
    if (x >= plot.x && x <= plot.x + plot.size) {
      mapCtx.beginPath(); mapCtx.moveTo(x, plot.y + plot.size);
      mapCtx.lineTo(x, plot.y + plot.size + 5); mapCtx.stroke();
      mapCtx.fillText(value.toLocaleString("ja-JP"), x, plot.y + plot.size + 8);
    }
    if (y >= plot.y && y <= plot.y + plot.size) {
      mapCtx.beginPath(); mapCtx.moveTo(plot.x + plot.size, y);
      mapCtx.lineTo(plot.x + plot.size + 5, y); mapCtx.stroke();
      mapCtx.textAlign = "left"; mapCtx.textBaseline = "middle";
      mapCtx.fillText(value.toLocaleString("ja-JP"), plot.x + plot.size + 9, y);
      mapCtx.textAlign = "center"; mapCtx.textBaseline = "top";
    }
  }
  mapCtx.font = "bold 12px system-ui, sans-serif";
  mapCtx.textAlign = "center";
  mapCtx.fillText("X", plot.x + plot.size / 2, mapCssHeight - 14);
  mapCtx.save(); mapCtx.translate(mapCssWidth - 12, plot.y + plot.size / 2);
  mapCtx.rotate(-Math.PI / 2); mapCtx.fillText("Z", 0, 0); mapCtx.restore();
  document.getElementById("mapInfo").textContent =
    `表示範囲：中心から約${halfWorld.toLocaleString("ja-JP")}ブロック（正方形） · 緑：生成完了 / 橙：Status不明 / 灰：未生成`;
}
function setMapZoom(factor, clientX = null, clientY = null) {
  const before = mapView.scale;
  const rect = mapCanvas.getBoundingClientRect();
  const px = clientX == null ? mapPlot.x + mapPlot.size / 2 : clientX - rect.left;
  const py = clientY == null ? mapPlot.y + mapPlot.size / 2 : clientY - rect.top;
  const cx = mapPlot.x + mapPlot.size / 2;
  const cy = mapPlot.y + mapPlot.size / 2;
  const worldX = (px - cx - mapView.offsetX) / before;
  const worldZ = -(py - cy - mapView.offsetY) / before;
  mapView.scale = before * factor;
  const after = Math.max(minimumMapScale(), Math.min(80, mapView.scale));
  mapView.scale = after;
  mapView.offsetX = px - cx - worldX * after;
  mapView.offsetY = py - cy + worldZ * after;
  clampMapView();
  scheduleMapDraw();
}
function showChunkMap(results, poiResults = []) {
  mapChunks = results.flatMap(result => result.mapChunks || []);
  mapChunksByDimension = new Map();
  mapChunkLookup = new Map();
  mapMarkersByDimension = new Map();
  mapMarkersByChunk = new Map();
  const allMarkers=collapseAdjacentPortalMarkers([...results.flatMap(result=>result.markers||[]),...poiResults.flatMap(result=>result.markers||[])]);
  const seenMarkers=new Set();
  for(const marker of allMarkers){
    const key=`${marker.dimension}|${marker.type}|${marker.x}|${marker.y}|${marker.z}`;
    if(seenMarkers.has(key))continue;seenMarkers.add(key);
    if(!mapMarkersByDimension.has(marker.dimension))mapMarkersByDimension.set(marker.dimension,[]);
    mapMarkersByDimension.get(marker.dimension).push(marker);
    const chunkKey=`${marker.dimension}|${Math.floor(marker.x/16)}|${Math.floor(marker.z/16)}`;
    if(!mapMarkersByChunk.has(chunkKey))mapMarkersByChunk.set(chunkKey,[]);
    mapMarkersByChunk.get(chunkKey).push(marker);
  }
  for (const chunk of mapChunks) {
    if (!mapChunksByDimension.has(chunk.dimension)) mapChunksByDimension.set(chunk.dimension, []);
    mapChunksByDimension.get(chunk.dimension).push(chunk);
    mapChunkLookup.set(`${chunk.dimension}|${chunk.x}|${chunk.z}`, chunk);
  }
  buildDimensionTileCache();
  const dimensions = [...mapChunksByDimension.keys()].sort((a, b) => a.localeCompare(b, "ja"));
  mapDimension.replaceChildren();
  for (const dimension of dimensions) {
    const option = document.createElement("option"); option.value = dimension;
    option.textContent = dimension; mapDimension.append(option);
  }
  document.getElementById("mapPanel").classList.remove("hidden");
  requestAnimationFrame(() => { resizeMapCanvas(); fitChunkMap(); });
}
mapDimension.addEventListener("change", () => {
  mapTooltip.classList.add("hidden"); fitChunkMap();
});
document.getElementById("mapFit").addEventListener("click", fitChunkMap);
for(const type of Object.keys(MARKER_TYPES)){document.getElementById(`show-${type}`)?.addEventListener("change",()=>drawChunkMap());}
mapCanvas.addEventListener("wheel", event => {
  event.preventDefault(); setMapZoom(event.deltaY < 0 ? 1.18 : 1 / 1.18, event.clientX, event.clientY);
}, {passive: false});
mapCanvas.addEventListener("pointerdown", event => {
  if (event.button !== 0) return;
  mapDragging = true; mapLastPointer = {x: event.clientX, y: event.clientY};
  mapCanvas.setPointerCapture(event.pointerId); mapCanvas.classList.add("dragging");
});
mapCanvas.addEventListener("pointermove", event => {
  const rect = mapCanvas.getBoundingClientRect();
  if (mapDragging && mapLastPointer) {
    mapView.offsetX += event.clientX - mapLastPointer.x;
    mapView.offsetY += event.clientY - mapLastPointer.y;
    mapLastPointer = {x: event.clientX, y: event.clientY};
    clampMapView(); scheduleMapDraw(); return;
  }
  const selectedDimension = mapDimension.value;
  if (!selectedDimension) { mapTooltip.classList.add("hidden"); return; }
  const localX = event.clientX - rect.left, localY = event.clientY - rect.top;
  if (localX < mapPlot.x || localX > mapPlot.x + mapPlot.size ||
      localY < mapPlot.y || localY > mapPlot.y + mapPlot.size) {
    mapTooltip.classList.add("hidden"); return;
  }
  const centerX = mapPlot.x + mapPlot.size / 2 + mapView.offsetX;
  const centerY = mapPlot.y + mapPlot.size / 2 + mapView.offsetY;
  const blockX = Math.floor(((localX - centerX) / mapView.scale) / 16) * 16;
  const blockZ = Math.floor((-(localY - centerY) / mapView.scale) / 16) * 16;
  const chunkX = Math.floor(blockX / 16), chunkZ = Math.floor(blockZ / 16);
  const hoveredMarker=findMarkerAtPointer(selectedDimension,localX,localY);
  const chunk = mapChunkLookup.get(`${selectedDimension}|${chunkX}|${chunkZ}`);
  const statusLabel = !chunk ? "未生成" : chunk.status === "full" ? "生成完了" : chunk.status === "unknown" ? "Status不明" : "未生成";
  const markerList=(mapMarkersByChunk.get(`${selectedDimension}|${chunkX}|${chunkZ}`)||[]).filter(marker=>markerEnabled(marker.type));
  const markerText=hoveredMarker ? `${MARKER_TYPES[hoveredMarker.type].label}：X ${hoveredMarker.x}, Y ${hoveredMarker.y}, Z ${hoveredMarker.z}` : markerList.slice(0,8).map(marker=>`${MARKER_TYPES[marker.type].label}：X ${marker.x}, Y ${marker.y}, Z ${marker.z}`).join("\n");
  const moreMarkerText=!hoveredMarker&&markerList.length>8?`\nほか ${markerList.length-8} 件`:"";
  mapTooltip.textContent = `${selectedDimension} / X: ${chunkX * 16}, Z: ${chunkZ * 16} / ${statusLabel}`+(markerText?`\n${markerText}${moreMarkerText}`:"");
  mapTooltip.style.left = `${Math.max(8, Math.min(localX + 14, rect.width - 280))}px`;
  mapTooltip.style.top = `${Math.max(8, localY + 14)}px`;
  mapTooltip.classList.remove("hidden");
});
mapCanvas.addEventListener("pointerup", () => {
  mapDragging = false; mapLastPointer = null; mapCanvas.classList.remove("dragging");
});
mapCanvas.addEventListener("pointercancel", () => {
  mapDragging = false; mapLastPointer = null; mapCanvas.classList.remove("dragging");
});
mapCanvas.addEventListener("pointerleave", () => { if (!mapDragging) mapTooltip.classList.add("hidden"); });
window.addEventListener("resize", () => {
  if (!document.getElementById("mapPanel").classList.contains("hidden")) {
    resizeMapCanvas(); clampMapView(); drawChunkMap();
  }
});

async function handleZipSelection() {
  const file=zipInput.files && zipInput.files[0];
  if(!file){setStatus("ZIPファイルが選択されませんでした。");return;}
  if(!/\.zip$/i.test(file.name)){setStatus("ZIP形式のファイルを選択してください。","error");return;}
  setStatus(`ZIPファイルを確認しています… (${file.name} / ${formatBytes(file.size)})`);
  chooseZipButton.disabled=true;
  try {
    currentZip=await JSZip.loadAsync(file,{checkCRC32:false,createFolders:false});
    const entries=Object.values(currentZip.files).filter(entry=>!entry.dir);
    discoveredFiles=entries.map(classifyEntry).filter(Boolean);
    selectedWorldName=file.name.replace(/\.zip$/i,"");
    lastAnalysis=null;
    mapChunks=[]; mapChunkLookup.clear(); mapTilesByDimension.clear(); mapChunksByDimension.clear(); mapMarkersByDimension.clear(); mapMarkersByChunk.clear(); document.getElementById("mapPanel").classList.add("hidden");
    document.getElementById("analysisSummary").classList.add("hidden");
    document.getElementById("analysisProgressWrap").classList.add("hidden");
    document.getElementById("analysisProgress").value=0;
    renderResults(discoveredFiles);
    const regionCount=discoveredFiles.filter(f=>f.kind==="region").length;
    const poiCount=discoveredFiles.filter(f=>f.kind==="poi").length;
    if(!discoveredFiles.length){setStatus("ZIPファイルは開けましたが、region / poi 内の .mca ファイルが見つかりませんでした。ワールドフォルダ全体を圧縮したか確認してください。","error");}
    else setStatus(`ZIPを読み込みました。region：${regionCount} 件、poi：${poiCount} 件。次に「チャンク解析を開始」を押してください。`,"success");
  } catch(error) {
    console.error(error);
    discoveredFiles=[];currentZip=null;
    setStatus(`ZIPファイルを読み込めませんでした。破損していないZIPか確認してください。(${error.message||"不明なエラー"})`,"error");
  } finally {chooseZipButton.disabled=false;}
}
function clearSelection(){
  if(isAnalyzing) return;
  discoveredFiles=[];currentZip=null;selectedWorldName="選択したワールド";zipInput.value="";lastAnalysis=null;mapChunks=[];mapChunkLookup.clear();document.getElementById("mapPanel").classList.add("hidden");
  summaryPanel.classList.add("hidden");filesPanel.classList.add("hidden");analysisPanel.classList.add("hidden");
  document.getElementById("analysisSummary").classList.add("hidden");
  document.getElementById("analysisProgressWrap").classList.add("hidden");
  clearButton.disabled=true;analyzeButton.disabled=true;
  setStatus("選択を解除しました。");
}
chooseZipButton.addEventListener("click",()=>{if(!isAnalyzing)zipInput.click();});
zipInput.addEventListener("change",handleZipSelection);
clearButton.addEventListener("click",clearSelection);
fileFilter.addEventListener("change",updateFileTable);
nameFilter.addEventListener("input",updateFileTable);
analyzeButton.addEventListener("click",startAnalysis);
document.getElementById("downloadErrors").addEventListener("click",downloadErrorCsv);
