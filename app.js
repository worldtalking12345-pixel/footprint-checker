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

// A dimension key is derived from the path immediately preceding the region/poi directory.
function identifyDimension(path, kind) {
  const marker = `/${kind}/`;
  const normalized = `/${normalizePath(path)}`;
  const index = normalized.lastIndexOf(marker);
  if (index < 0) return null;

  const before = normalized.slice(1, index);
  if (!before) return { key: "overworld", label: "オーバーワールド" };

  const parts = before.split("/");
  if (parts.length === 1 && parts[0] === "DIM-1") {
    return { key: "the_nether", label: "ネザー（旧形式 DIM-1）" };
  }
  if (parts.length === 1 && parts[0] === "DIM1") {
    return { key: "the_end", label: "エンド（旧形式 DIM1）" };
  }

  // Current namespaced dimension layout: dimensions/<namespace>/<dimension>/region|poi
  const dimIndex = parts.lastIndexOf("dimensions");
  if (dimIndex >= 0 && parts.length >= dimIndex + 3) {
    const namespace = parts[dimIndex + 1];
    const dimension = parts[dimIndex + 2];
    const key = `${namespace}:${dimension}`;
    const known = {
      "minecraft:overworld": "オーバーワールド",
      "minecraft:the_nether": "ネザー",
      "minecraft:the_end": "エンド"
    };
    return { key, label: known[key] || `${namespace}：${dimension}` };
  }

  return { key: before, label: before };
}

function classifyFile(relativePath) {
  const path = normalizePath(relativePath);
  const segments = path.split("/");
  const fileName = segments.at(-1);
  if (!fileName || !fileName.toLowerCase().endsWith(".mca")) return null;

  for (const kind of ["region", "poi"]) {
    if (segments.includes(kind)) {
      const dim = identifyDimension(path, kind);
      if (!dim) continue;
      return {
        path,
        name: fileName,
        kind,
        dimensionKey: dim.key,
        dimensionLabel: dim.label
      };
    }
  }
  return null;
}

async function walkDirectory(handle, prefix = "") {
  const results = [];
  for await (const [name, entry] of handle.entries()) {
    const relative = prefix ? `${prefix}/${name}` : name;
    if (entry.kind === "directory") {
      results.push(...await walkDirectory(entry, relative));
    } else if (entry.kind === "file") {
      const record = classifyFile(relative);
      if (record) {
        const file = await entry.getFile();
        results.push({ ...record, size: file.size, lastModified: file.lastModified, file });
      }
    }
  }
  return results;
}

async function readFallbackInput(fileList) {
  const results = [];
  for (const file of fileList) {
    const relative = file.webkitRelativePath || file.name;
    const record = classifyFile(relative);
    if (record) {
      results.push({ ...record, size: file.size, lastModified: file.lastModified, file });
    }
  }
  return results;
}

function renderResults(files) {
  const dimensions = new Map();
  for (const file of files) {
    if (!dimensions.has(file.dimensionKey)) {
      dimensions.set(file.dimensionKey, {
        label: file.dimensionLabel, region: 0, poi: 0
      });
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
    for (const [key, dim] of dimensions) {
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
    const values = [
      file.dimensionLabel,
      file.kind,
      file.name,
      formatBytes(file.size)
    ];
    values.forEach((value, index) => {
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

async function chooseWorldFolder() {
  try {
    setStatus("フォルダを確認しています…");
    let files = [];

    if ("showDirectoryPicker" in window) {
      const directory = await window.showDirectoryPicker({ mode: "read" });
      selectedWorldName = directory.name || "選択したワールド";
      files = await walkDirectory(directory);
    } else {
      const input = document.createElement("input");
      input.type = "file";
      input.webkitdirectory = true;
      input.directory = true;
      input.multiple = true;
      input.addEventListener("change", async () => {
        if (!input.files.length) {
          setStatus("フォルダが選択されませんでした。");
          return;
        }
        const firstPath = input.files[0].webkitRelativePath || "";
        selectedWorldName = firstPath.split("/")[0] || "選択したワールド";
        setStatus("ファイル一覧を確認しています…");
        discoveredFiles = await readFallbackInput(input.files);
        renderResults(discoveredFiles);
        setStatus(`フォルダを読み込みました。region：${discoveredFiles.filter(f => f.kind === "region").length} 件、poi：${discoveredFiles.filter(f => f.kind === "poi").length} 件。`, "success");
      }, { once: true });
      input.click();
      return;
    }

    discoveredFiles = files;
    renderResults(discoveredFiles);
    setStatus(`フォルダを読み込みました。region：${files.filter(f => f.kind === "region").length} 件、poi：${files.filter(f => f.kind === "poi").length} 件。`, "success");
  } catch (error) {
    if (error.name === "AbortError") {
      setStatus("フォルダ選択をキャンセルしました。");
      return;
    }
    console.error(error);
    setStatus(`読み込み中にエラーが発生しました：${error.message || error}`, "error");
  }
}

function clearSelection() {
  discoveredFiles = [];
  selectedWorldName = "選択したワールド";
  summaryPanel.classList.add("hidden");
  filesPanel.classList.add("hidden");
  clearButton.disabled = true;
  setStatus("選択を解除しました。");
}

chooseFolderButton.addEventListener("click", chooseWorldFolder);
clearButton.addEventListener("click", clearSelection);
fileFilter.addEventListener("change", updateFileTable);
nameFilter.addEventListener("input", updateFileTable);
