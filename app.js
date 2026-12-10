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
function readChunkNbtInfo(buffer) {
  const view = new DataView(buffer);
  if (view.byteLength < 4 || view.getUint8(0) !== 10) throw new Error("NBTルートがCompoundではありません");
  let cursor = readU16(view, 1) + 3; // root compound name
  cursor = skipBytes(view, 3, readU16(view, 1));
  let status = null, dataVersion = null, xPos = null, zPos = null;
  let tagCount = 0;
  while (cursor < view.byteLength) {
    const type = view.getUint8(cursor++);
    if (type === 0) break;
    const named = readNbtString(view, cursor);
    const name = named.value;
    cursor = named.next;
    if (type === 8 && (name === "Status" || name === "status")) {
      const value = readNbtString(view, cursor);
      status = value.value;
      cursor = value.next;
    } else if (type === 3 && name === "DataVersion") {
      dataVersion = readI32(view, cursor);
      cursor += 4;
    } else if (type === 3 && name === "xPos") {
      xPos = readI32(view, cursor);
      cursor += 4;
    } else if (type === 3 && name === "zPos") {
      zPos = readI32(view, cursor);
      cursor += 4;
    } else {
      cursor = skipNbtPayload(type, view, cursor);
    }
    if (++tagCount > 100000) throw new Error("NBTタグ数が多すぎます");
  }
  return {status, dataVersion, xPos, zPos};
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
    errorReasons:new Map(), errorExamples:[], errors:[], mapChunks:[]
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
      const info = readChunkNbtInfo(nbtBuffer);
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

async function renderAnalysis(results) {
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
  for(let i=0;i<statusRows.length;i+=100){const frag=document.createDocumentFragment();for(const [status,count] of statusRows.slice(i,i+100)){const row=document.createElement('tr');const judgment=status==='minecraft:full'||status==='full'?'生成完了':status==='(Statusなし)'?'判定不可':'生成途中';[status,count.toLocaleString('ja-JP'),judgment].forEach(v=>{const c=document.createElement('td');c.textContent=v;row.append(c)});frag.append(row)}statusBody.append(frag);await yieldToBrowser()}
  const regionBody=document.getElementById('regionAnalysisTable'); regionBody.replaceChildren();
  for(let i=0;i<results.length;i+=100){const frag=document.createDocumentFragment();for(const file of results.slice(i,i+100)){const row=document.createElement('tr');[file.dimensionLabel,file.name,file.chunkCount,file.fullCount,file.incompleteCount,file.unknownCount,file.errorCount+file.unsupportedCount].forEach((v,j)=>{const c=document.createElement('td');c.textContent=String(v);if(j===1)c.className='filename';row.append(c)});if(file.fileError)row.title=file.fileError;frag.append(row)}regionBody.append(frag);await yieldToBrowser()}
  const errorBody=document.getElementById('errorTable'); errorBody.replaceChildren();
  for(let i=0;i<allErrors.length;i+=100){const frag=document.createDocumentFragment();for(const e of allErrors.slice(i,i+100)){const row=document.createElement('tr');[e.dimension,e.name,e.slot,e.chunkX??'-',e.chunkZ??'-',e.reason].forEach((v,j)=>{const c=document.createElement('td');c.textContent=String(v);if(j===1)c.className='filename';row.append(c)});row.title=e.path;frag.append(row)}errorBody.append(frag);await yieldToBrowser()}
  document.getElementById('errorCountLabel').textContent=`${allErrors.length.toLocaleString('ja-JP')} 件`;
  document.getElementById('downloadErrors').disabled=allErrors.length===0;
  const versionText=[...versions.entries()].map(([v,n])=>`${v}（${n}チャンク）`).join('、')||'取得できませんでした';
  const reasons=new Map();for(const file of results)for(const [reason,count] of file.errorReasons||[])addCount(reasons,reason,count);
  const top=[...reasons.entries()].sort((a,b)=>b[1]-a[1]).slice(0,5).map(([r,n])=>`${r}（${n}件）`).join(' / ');
  document.getElementById('analysisNote').textContent=`取得したDataVersion：${versionText}。生成完了はStatusが minecraft:full のものです。POIファイルのNBT解析は次の段階で行います。`+(top?`\nエラー内訳：${top}`:'');
  document.getElementById('analysisSummary').classList.remove('hidden'); lastAnalysis=results; showChunkMap(results); rebuildMapLookup();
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
    await renderAnalysis(results);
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


// Canvas chunk map: each parsed chunk is drawn as one small cell.
const mapCanvas = document.getElementById("chunkMap");
const mapCtx = mapCanvas.getContext("2d");
const mapWrap = mapCanvas.parentElement;
const mapTooltip = document.getElementById("mapTooltip");
const mapDimension = document.getElementById("mapDimension");
let mapChunks = [];
let mapView = {scale: 8, offsetX: 0, offsetY: 0};
let mapBounds = null;
let mapDragging = false;
let mapLastPointer = null;
let mapCssWidth = 0, mapCssHeight = 0;
function visibleMapChunks() {
  const selected = mapDimension.value;
  return selected === "all" ? mapChunks : mapChunks.filter(c => c.dimension === selected);
}
function resizeMapCanvas() {
  if (!mapCanvas || mapWrap.clientWidth === 0) return;
  const rect = mapWrap.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  mapCssWidth = rect.width; mapCssHeight = Math.max(420, Math.min(680, window.innerHeight * 0.68));
  mapCanvas.style.height = `${mapCssHeight}px`;
  mapCanvas.width = Math.round(mapCssWidth * dpr);
  mapCanvas.height = Math.round(mapCssHeight * dpr);
  mapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawChunkMap();
}
function mapWorldToScreen(x,z) { return {x:mapView.offsetX + x * mapView.scale, y:mapView.offsetY + z * mapView.scale}; }
function fitChunkMap() {
  const chunks = visibleMapChunks();
  if (!chunks.length || !mapCssWidth || !mapCssHeight) { drawChunkMap(); return; }
  let minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity;
  for (const c of chunks) { minX=Math.min(minX,c.x); minZ=Math.min(minZ,c.z); maxX=Math.max(maxX,c.x); maxZ=Math.max(maxZ,c.z); }
  mapBounds={minX,minZ,maxX,maxZ};
  const spanX=Math.max(1,maxX-minX+1), spanZ=Math.max(1,maxZ-minZ+1);
  const padding=28;
  mapView.scale=Math.max(0.35,Math.min(24,(Math.min((mapCssWidth-padding*2)/spanX,(mapCssHeight-padding*2)/spanZ))));
  mapView.offsetX=(mapCssWidth-spanX*mapView.scale)/2-minX*mapView.scale;
  mapView.offsetY=(mapCssHeight-spanZ*mapView.scale)/2-minZ*mapView.scale;
  drawChunkMap();
}
function drawChunkMap() {
  if (!mapCtx || !mapCssWidth || !mapCssHeight) return;
  mapCtx.clearRect(0,0,mapCssWidth,mapCssHeight);
  mapCtx.fillStyle="#f7faf7";mapCtx.fillRect(0,0,mapCssWidth,mapCssHeight);
  const chunks=visibleMapChunks();
  if (!chunks.length) { mapCtx.fillStyle="#68756c";mapCtx.font="14px system-ui";mapCtx.textAlign="center";mapCtx.fillText("表示できるチャンクがありません",mapCssWidth/2,mapCssHeight/2);return; }
  const s=mapView.scale;
  const colors={full:"#84cc16",incomplete:"#9ca3af",unknown:"#f59e0b"};
  // Avoid drawing sub-pixel gaps at low zoom levels.
  mapCtx.globalAlpha=0.96;
  for (const c of chunks) {
    const p=mapWorldToScreen(c.x,c.z);
    if(p.x+s<0||p.y+s<0||p.x>mapCssWidth||p.y>mapCssHeight)continue;
    mapCtx.fillStyle=colors[c.status]||colors.unknown;
    mapCtx.fillRect(Math.floor(p.x),Math.floor(p.y),Math.max(1,Math.ceil(s)),Math.max(1,Math.ceil(s)));
  }
  mapCtx.globalAlpha=1;
  document.getElementById("mapInfo").textContent=`表示中：${chunks.length.toLocaleString("ja-JP")} チャンク / 1チャンク＝16×16ブロック　·　マウスホイールで拡大・縮小、左ドラッグで移動`;
}
function setMapZoom(factor, clientX=mapCssWidth/2, clientY=mapCssHeight/2) {
  const before=mapView.scale; const after=Math.max(0.15,Math.min(80,before*factor));
  const rect=mapCanvas.getBoundingClientRect(); const px=clientX-rect.left, py=clientY-rect.top;
  const wx=(px-mapView.offsetX)/before, wz=(py-mapView.offsetY)/before;
  mapView.scale=after;mapView.offsetX=px-wx*after;mapView.offsetY=py-wz*after;drawChunkMap();
}
function showChunkMap(results) {
  mapChunks=results.flatMap(r=>r.mapChunks||[]);
  const dims=[...new Set(mapChunks.map(c=>c.dimension))].sort((a,b)=>a.localeCompare(b,"ja"));
  mapDimension.replaceChildren();
  const all=document.createElement("option");all.value="all";all.textContent="すべてのディメンション";mapDimension.append(all);
  for(const dim of dims){const option=document.createElement("option");option.value=dim;option.textContent=dim;mapDimension.append(option)}
  document.getElementById("mapPanel").classList.remove("hidden");
  requestAnimationFrame(()=>{resizeMapCanvas();fitChunkMap();});
}
mapDimension.addEventListener("change",fitChunkMap);
document.getElementById("mapFit").addEventListener("click",fitChunkMap);
document.getElementById("mapZoomIn").addEventListener("click",()=>setMapZoom(1.35));
document.getElementById("mapZoomOut").addEventListener("click",()=>setMapZoom(1/1.35));
mapCanvas.addEventListener("wheel",event=>{event.preventDefault();setMapZoom(event.deltaY<0?1.18:1/1.18,event.clientX,event.clientY);},{passive:false});
mapCanvas.addEventListener("pointerdown",event=>{if(event.button!==0)return;mapDragging=true;mapLastPointer={x:event.clientX,y:event.clientY};mapCanvas.setPointerCapture(event.pointerId);mapCanvas.classList.add("dragging");});
mapCanvas.addEventListener("pointermove",event=>{
  const rect=mapCanvas.getBoundingClientRect();
  if(mapDragging&&mapLastPointer){mapView.offsetX+=event.clientX-mapLastPointer.x;mapView.offsetY+=event.clientY-mapLastPointer.y;mapLastPointer={x:event.clientX,y:event.clientY};drawChunkMap();return;}
  const chunks=visibleMapChunks();if(!chunks.length)return;
  const wx=Math.floor((event.clientX-rect.left-mapView.offsetX)/mapView.scale), wz=Math.floor((event.clientY-rect.top-mapView.offsetY)/mapView.scale);
  // A lookup map keeps hover feedback quick even for large worlds.
  const chunk=mapChunkLookup.get(`${mapDimension.value}|${wx}|${wz}`)||mapChunkLookup.get(`all|${wx}|${wz}`);
  if(chunk){mapTooltip.textContent=`${chunk.dimension} / チャンク X: ${chunk.x}, Z: ${chunk.z} / ${chunk.statusText}`;mapTooltip.style.left=`${Math.min(event.clientX-rect.left+14,rect.width-280)}px`;mapTooltip.style.top=`${Math.max(8,event.clientY-rect.top+14)}px`;mapTooltip.classList.remove("hidden");}else mapTooltip.classList.add("hidden");
});
mapCanvas.addEventListener("pointerup",()=>{mapDragging=false;mapLastPointer=null;mapCanvas.classList.remove("dragging");});
mapCanvas.addEventListener("pointercancel",()=>{mapDragging=false;mapLastPointer=null;mapCanvas.classList.remove("dragging");});
mapCanvas.addEventListener("pointerleave",()=>{if(!mapDragging)mapTooltip.classList.add("hidden");});
let mapChunkLookup=new Map();
function rebuildMapLookup(){mapChunkLookup=new Map();for(const c of mapChunks){mapChunkLookup.set(`all|${c.x}|${c.z}`,c);mapChunkLookup.set(`${c.dimension}|${c.x}|${c.z}`,c);}}
window.addEventListener("resize",()=>{if(!document.getElementById("mapPanel").classList.contains("hidden"))resizeMapCanvas();});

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
    mapChunks=[]; mapChunkLookup.clear(); document.getElementById("mapPanel").classList.add("hidden");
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
