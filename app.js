const folderInput = document.getElementById("folderInput");
const chooseFolderButton = document.getElementById("chooseFolder");
const clearButton = document.getElementById("clearSelection");
const statusBox = document.getElementById("status");
const summaryPanel = document.getElementById("summaryPanel");
const filesPanel = document.getElementById("filesPanel");
const fileFilter = document.getElementById("fileFilter");
const nameFilter = document.getElementById("nameFilter");

let discoveredFiles = [];
let selectedWorldName = "選択したワールド";

function setStatus(message, type = "") {
  statusBox.textContent = message;
  statusBox.className = `status ${type}`.trim();
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
}

function normalizePath(path) {
  return path.replaceAll("\\", "/").replace(/^\/+/, "");
}

function identifyDimension(path, kind) {
  const segments = normalizePath(path).split("/");
  const kindIndex = segments.lastIndexOf(kind);
  if (kindIndex < 0) return null;

  // webkitRelativePath includes the selected world folder as its first segment.
  const before = segments.slice(1, kindIndex);
  if (before.length === 0) {
    return { key: "overworld", label: "オーバーワールド" };
  }

  if (before.length === 1 && before[0] === "DIM-1") {
    return { key: "the_nether", label: "ネザー（旧形式 DIM-1）" };
  }
  if (before.length === 1 && before[0] === "DIM1") {
    return { key: "the_end", label: "エンド（旧形式 DIM1）" };
  }

  const dimIndex = before.lastIndexOf("dimensions");
  if (dimIndex >= 0 && before.length >= dimIndex + 3) {
    const namespace = before[dimIndex + 1];
    const dimension = before[dimIndex + 2];
    const key = `${namespace}:${dimension}`;
    const known = {
      "minecraft:overworld": "オーバーワールド",
      "minecraft:the_nether": "ネザー",
      "minecraft:the_end": "エンド"
    };
    return { key, label: known[key] || `${namespace}：${dimension}` };
  }

  return { key: before.join("/"), label: before.join("/") };
}

function classifyFile(file) {
  const path = normalizePath(file.webkitRelativePath || file.name);
  const segments = path.split("/");
  const fileName = segments.at(-1);
  if (!fileName || !fileName.toLowerCase().endsWith(".mca")) return null;

  for (const kind of ["region", "poi"]) {
    if (segments.includes(kind)) {
      const dim = identifyDimension(path, kind);
      if (!dim) continue;
      return {
        path, name: fileName, kind,
        dimensionKey: dim.key,
        dimensionLabel: dim.label,
        size: file.size,
        lastModified: file.lastModified,
        file
      };
    }
  }
  return null;
}

function renderResults(files) {
  const dimensions = new Map();
  for (const file of files) {
    if (!dimensions.has(file.dimensionKey)) {
      dimensions.set(file.dimensionKey, { label: file.dimensionLabel, region: 0, poi: 0 });
    }
    dimensions.get(file.dimensionKey)[file.kind]++;
  }

  const regionCount = files.filter(f => f.kind === "region").length;
  const poiCount = files.filter(f => f.kind === "poi").length;
  document.getElementById("worldLabel").textContent = `読み込んだワールド：${selectedWorldName}`;
  document.getElementById("regionCount").textContent = regionCount.toLocaleString("ja-JP");
  document.getElementById("poiCount").textContent = poiCount.toLocaleString("ja-JP");
  document.getElementById("dimensionCount").textContent = dimensions.size.toLocaleString("ja-JP");

  const dimensionList = document.getElementById("dimensionList");
  dimensionList.replaceChildren();
  if (dimensions.size === 0) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "region / poi フォルダ内に .mca ファイルが見つかりませんでした。ワールドフォルダそのものを選択したか確認してください。";
    dimensionList.append(empty);
  } else {
    for (const dim of dimensions.values()) {
      const card = document.createElement("div");
      card.className = "dimension-card";
      const title = document.createElement("div");
      title.className = "dimension-title";
      title.textContent = dim.label;
      const counts = document.createElement("div");
      counts.className = "counts";
      const region = document.createElement("span");
      region.className = "count-pill";
      region.textContent = `region：${dim.region} ファイル`;
      const poi = document.createElement("span");
      poi.className = "count-pill";
      poi.textContent = `poi：${dim.poi} ファイル`;
      counts.append(region, poi);
      card.append(title, counts);
      dimensionList.append(card);
    }
  }

  summaryPanel.classList.remove("hidden");
  filesPanel.classList.remove("hidden");
  clearButton.disabled = false;
  updateFileTable();
}

function updateFileTable() {
  const kind = fileFilter.value;
  const query = nameFilter.value.trim().toLowerCase();
  const filtered = discoveredFiles.filter(file => {
    const kindMatch = kind === "all" || file.kind === kind;
    const queryMatch = !query || file.name.toLowerCase().includes(query) ||
      file.path.toLowerCase().includes(query) || file.dimensionLabel.toLowerCase().includes(query);
    return kindMatch && queryMatch;
  });

  const tbody = document.getElementById("fileTable");
  tbody.replaceChildren();
  for (const file of filtered) {
    const row = document.createElement("tr");
    [file.dimensionLabel, file.kind, file.name, formatBytes(file.size)].forEach((value, index) => {
      const cell = document.createElement("td");
      cell.textContent = value;
      if (index === 2) cell.className = "filename";
      row.append(cell);
    });
    row.title = file.path;
    tbody.append(row);
  }
  document.getElementById("fileShown").textContent =
    `${filtered.length.toLocaleString("ja-JP")} / ${discoveredFiles.length.toLocaleString("ja-JP")} ファイルを表示中`;
}

function handleFolderSelection() {
  const selected = Array.from(folderInput.files || []);
  if (selected.length === 0) {
    setStatus("フォルダが選択されませんでした。");
    return;
  }

  selectedWorldName = (selected[0].webkitRelativePath || "").split("/")[0] || "選択したワールド";
  setStatus("選択したフォルダ内のファイルを確認しています…");

  discoveredFiles = selected.map(classifyFile).filter(Boolean);
  renderResults(discoveredFiles);

  const regionCount = discoveredFiles.filter(f => f.kind === "region").length;
  const poiCount = discoveredFiles.filter(f => f.kind === "poi").length;
  setStatus(`フォルダを読み込みました。region：${regionCount} 件、poi：${poiCount} 件。`, "success");
}

function clearSelection() {
  discoveredFiles = [];
  selectedWorldName = "選択したワールド";
  folderInput.value = "";
  summaryPanel.classList.add("hidden");
  filesPanel.classList.add("hidden");
  clearButton.disabled = true;
  setStatus("選択を解除しました。");
}

chooseFolderButton.addEventListener("click", () => folderInput.click());
folderInput.addEventListener("change", handleFolderSelection);
clearButton.addEventListener("click", clearSelection);
fileFilter.addEventListener("change", updateFileTable);
nameFilter.addEventListener("input", updateFileTable);
