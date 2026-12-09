const zipInput = document.getElementById("zipInput");
const chooseZipButton = document.getElementById("chooseZip");
const clearButton = document.getElementById("clearSelection");
const statusBox = document.getElementById("status");
const summaryPanel = document.getElementById("summaryPanel");
const filesPanel = document.getElementById("filesPanel");
const fileFilter = document.getElementById("fileFilter");
const nameFilter = document.getElementById("nameFilter");

let discoveredFiles = [];
let selectedWorldName = "選択したワールド";
let currentZip = null;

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

  // ZIP内の先頭にワールド名などのルートフォルダがある場合は取り除く。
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
      return { path, name: fileName, kind, dimensionKey: dim.key,
        dimensionLabel: dim.label, size: entry._data && entry._data.uncompressedSize || 0,
        compressedSize: entry._data && entry._data.compressedSize || 0, entry };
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
  summaryPanel.classList.remove("hidden");filesPanel.classList.remove("hidden");clearButton.disabled=false;updateFileTable();
}
function updateFileTable() {
  const kind=fileFilter.value,query=nameFilter.value.trim().toLowerCase();
  const filtered=discoveredFiles.filter(file=>(kind==="all"||file.kind===kind)&&(!query||file.name.toLowerCase().includes(query)||file.path.toLowerCase().includes(query)||file.dimensionLabel.toLowerCase().includes(query)));
  const tbody=document.getElementById("fileTable");tbody.replaceChildren();
  for(const file of filtered){const row=document.createElement("tr");[file.dimensionLabel,file.kind,file.name,formatBytes(file.size)].forEach((value,index)=>{const cell=document.createElement("td");cell.textContent=value;if(index===2)cell.className="filename";row.append(cell);});row.title=file.path;tbody.append(row);}
  document.getElementById("fileShown").textContent=`${filtered.length.toLocaleString("ja-JP")} / ${discoveredFiles.length.toLocaleString("ja-JP")} ファイルを表示中`;
}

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
    renderResults(discoveredFiles);
    const regionCount=discoveredFiles.filter(f=>f.kind==="region").length;
    const poiCount=discoveredFiles.filter(f=>f.kind==="poi").length;
    if(!discoveredFiles.length){setStatus("ZIPファイルは開けましたが、region / poi 内の .mca ファイルが見つかりませんでした。ワールドフォルダ全体を圧縮したか確認してください。","error");}
    else setStatus(`ZIPを読み込みました。region：${regionCount} 件、poi：${poiCount} 件。ファイルの内容はまだ展開しておらず、構成のみ確認しています。`,"success");
  } catch(error) {
    console.error(error);
    discoveredFiles=[];currentZip=null;
    setStatus(`ZIPファイルを読み込めませんでした。破損していないZIPか確認してください。(${error.message||"不明なエラー"})`,"error");
  } finally {chooseZipButton.disabled=false;}
}
function clearSelection(){
  discoveredFiles=[];currentZip=null;selectedWorldName="選択したワールド";zipInput.value="";
  summaryPanel.classList.add("hidden");filesPanel.classList.add("hidden");clearButton.disabled=true;
  setStatus("選択を解除しました。");
}
chooseZipButton.addEventListener("click",()=>zipInput.click());
zipInput.addEventListener("change",handleZipSelection);
clearButton.addEventListener("click",clearSelection);
fileFilter.addEventListener("change",updateFileTable);
nameFilter.addEventListener("input",updateFileTable);
