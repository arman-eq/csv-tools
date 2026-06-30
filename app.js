/* ============================================================
   csvtools — all logic runs in the browser. No network calls.
   ============================================================ */
"use strict";

/* ---------- element refs ---------- */
const $ = (id) => document.getElementById(id);
const els = {
  dropzone: $("dropzone"), fileInput: $("fileInput"), error: $("errorBox"),
  workspace: $("workspace"), fileKind: $("fileKind"), fileName: $("fileName"),
  statRows: $("statRows"), statCols: $("statCols"), statSize: $("statSize"),
  resetBtn: $("resetBtn"), rowsInput: $("rowsInput"), rowsOf: $("rowsOf"),
  rerollBtn: $("rerollBtn"), presets: $("presets"), formatSelect: $("formatSelect"),
  cmdLine: $("cmdLine"), minimapFill: $("minimapFill"), minimapTrack: $("minimapTrack"),
  minimapEnd: $("minimapEnd"), previewBody: $("previewBody"), previewCount: $("previewCount"),
  downloadBtn: $("downloadBtn"), copyBtn: $("copyBtn"),
  segs: Array.from(document.querySelectorAll(".seg")),
  chips: Array.from(document.querySelectorAll(".chip")),
};

/* ---------- state ---------- */
const state = {
  loaded: false,
  format: "csv",      // input format: 'csv' | 'json'
  isNDJSON: false,
  baseName: "data",
  sizeBytes: 0,
  delimiter: ",",
  header: [],         // csv header (array of strings)
  rows: [],           // csv data rows (array of arrays)
  records: [],        // json records (array of any)
  columns: [],        // json column keys (first-seen order)
  total: 0,           // number of data rows / records
  mode: "head",
  n: 10,
  randomIdx: [],      // current random selection (sorted asc)
};

/* ---------- small helpers ---------- */
function formatBytes(b){
  if(b < 1024) return b + " B";
  if(b < 1048576) return (b/1024).toFixed(1) + " KB";
  if(b < 1073741824) return (b/1048576).toFixed(1) + " MB";
  return (b/1073741824).toFixed(2) + " GB";
}
function escapeHTML(s){
  return String(s).replace(/[&<>"']/g, (c) => (
    {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]
  ));
}
function showError(msg){
  els.error.textContent = msg;
  els.error.hidden = false;
}
function clearError(){ els.error.hidden = true; els.error.textContent = ""; }

/* ---------- delimiter sniffing ---------- */
function detectDelimiter(text){
  const firstLine = text.slice(0, text.indexOf("\n") === -1 ? text.length : text.indexOf("\n"));
  const candidates = [",",";","\t","|"];
  let best = ",", bestCount = 0;
  for(const d of candidates){
    let count = 0, inQ = false;
    for(let i=0;i<firstLine.length;i++){
      const ch = firstLine[i];
      if(ch === '"') inQ = !inQ;
      else if(ch === d && !inQ) count++;
    }
    if(count > bestCount){ bestCount = count; best = d; }
  }
  return best;
}

/* ---------- RFC-4180-ish CSV parser ----------
   Handles quoted fields, escaped quotes (""), embedded
   commas/newlines, and CRLF or LF line endings. ---------- */
function parseCSV(text, delimiter){
  if(text.charCodeAt(0) === 0xFEFF) text = text.slice(1); // strip BOM
  const out = [];
  let row = [], field = "", inQ = false, i = 0;
  const n = text.length;
  while(i < n){
    const c = text[i];
    if(inQ){
      if(c === '"'){
        if(text[i+1] === '"'){ field += '"'; i += 2; }
        else { inQ = false; i++; }
      } else { field += c; i++; }
    } else {
      if(c === '"'){ inQ = true; i++; }
      else if(c === delimiter){ row.push(field); field = ""; i++; }
      else if(c === "\n"){ row.push(field); out.push(row); row = []; field = ""; i++; }
      else if(c === "\r"){
        row.push(field); out.push(row); row = []; field = "";
        i += (text[i+1] === "\n") ? 2 : 1;
      } else { field += c; i++; }
    }
  }
  row.push(field); out.push(row);
  // drop a single trailing empty row produced by a final newline
  const last = out[out.length-1];
  if(out.length > 1 && last.length === 1 && last[0] === "") out.pop();
  return out;
}

/* ---------- CSV serializer ---------- */
function csvCell(v, delimiter){
  v = (v == null) ? "" : String(v);
  if(v.includes('"') || v.includes(delimiter) || v.includes("\n") || v.includes("\r"))
    return '"' + v.replace(/"/g,'""') + '"';
  return v;
}
function toCSV(header, rows, delimiter){
  const lines = [header.map((c)=>csvCell(c,delimiter)).join(delimiter)];
  for(const r of rows) lines.push(r.map((c)=>csvCell(c,delimiter)).join(delimiter));
  return lines.join("\n") + "\n";
}

/* ---------- JSON / NDJSON parsing ---------- */
function collectColumns(records){
  const seen = new Set(), cols = [];
  let allObjects = true;
  for(const rec of records){
    if(rec && typeof rec === "object" && !Array.isArray(rec)){
      for(const k of Object.keys(rec)) if(!seen.has(k)){ seen.add(k); cols.push(k); }
    } else { allObjects = false; }
  }
  return allObjects && cols.length ? cols : (cols.length ? cols : ["value"]);
}
function parseJSONFile(text){
  let data, records, ndjson = false;
  try{
    data = JSON.parse(text);
    if(Array.isArray(data)){
      records = data;
    } else if(data && typeof data === "object"){
      const arrKeys = Object.keys(data).filter((k)=>Array.isArray(data[k]));
      records = (arrKeys.length === 1) ? data[arrKeys[0]] : [data];
    } else {
      records = [data];
    }
  } catch(e){
    // try newline-delimited JSON
    const lines = text.split(/\r?\n/).filter((l)=>l.trim().length);
    try{ records = lines.map((l)=>JSON.parse(l)); ndjson = true; }
    catch(e2){ throw new Error("This file isn't valid JSON or NDJSON."); }
  }
  if(!Array.isArray(records)) records = [records];
  return { records, ndjson, columns: collectColumns(records) };
}

/* ---------- file loading ---------- */
function loadFile(file){
  clearError();
  if(!file) return;
  const name = file.name || "data";
  const dot = name.lastIndexOf(".");
  const ext = dot > -1 ? name.slice(dot+1).toLowerCase() : "";
  state.baseName = dot > -1 ? name.slice(0,dot) : name;
  state.sizeBytes = file.size;

  const reader = new FileReader();
  reader.onerror = () => showError("Couldn't read that file. Try again?");
  reader.onload = () => {
    try{ ingest(String(reader.result), ext, name); }
    catch(err){ showError(err.message || "Couldn't parse that file."); }
  };
  reader.readAsText(file);
}

function ingest(text, ext, name){
  if(!text || !text.trim()) throw new Error("That file looks empty.");
  const looksJSON = ext === "json" || ext === "ndjson" ||
    (ext !== "csv" && ext !== "tsv" && /^[\s]*[[{]/.test(text));

  if(looksJSON){
    const { records, ndjson, columns } = parseJSONFile(text);
    if(!records.length) throw new Error("No records found in that JSON file.");
    state.format = "json"; state.isNDJSON = ndjson;
    state.records = records; state.columns = columns;
    state.total = records.length;
    state.header = []; state.rows = [];
  } else {
    const delimiter = ext === "tsv" ? "\t" : detectDelimiter(text);
    const grid = parseCSV(text, delimiter);
    if(grid.length < 1) throw new Error("That file looks empty.");
    state.format = "csv"; state.isNDJSON = false;
    state.delimiter = delimiter;
    state.header = grid[0];
    state.rows = grid.slice(1);
    state.total = state.rows.length;
    state.records = []; state.columns = [];
  }
  onLoaded(name);
}

/* ---------- after a successful load ---------- */
function onLoaded(name){
  state.loaded = true;
  state.n = Math.min(10, state.total) || 1;
  state.mode = "head";

  els.fileKind.textContent = state.isNDJSON ? "NDJSON" : state.format.toUpperCase();
  els.fileName.textContent = name;
  els.statRows.textContent = state.total.toLocaleString();
  els.statCols.textContent = (state.format === "csv" ? state.header.length : state.columns.length).toLocaleString();
  els.statSize.textContent = formatBytes(state.sizeBytes);

  els.rowsInput.max = String(state.total);
  els.rowsInput.value = String(state.n);
  els.rowsOf.textContent = "of " + state.total.toLocaleString();

  // reflect default mode in the segmented control
  els.segs.forEach((s)=>s.setAttribute("aria-checked", String(s.dataset.mode === "head")));

  els.dropzone.hidden = true;
  els.workspace.hidden = false;
  rollRandom();
  update();
}

/* ---------- sampling ---------- */
function rollRandom(){
  const t = state.total, n = Math.min(state.n, t);
  const idx = Array.from({length:t}, (_,i)=>i);
  // partial Fisher–Yates: shuffle first n positions
  for(let i=0;i<n;i++){
    const j = i + Math.floor(Math.random() * (t - i));
    const tmp = idx[i]; idx[i] = idx[j]; idx[j] = tmp;
  }
  state.randomIdx = idx.slice(0,n).sort((a,b)=>a-b);
}
function currentIndices(){
  const t = state.total, n = Math.min(Math.max(state.n,1), t);
  if(state.mode === "head") return Array.from({length:n}, (_,i)=>i);
  if(state.mode === "tail") return Array.from({length:n}, (_,i)=>t-n+i);
  return state.randomIdx.slice(0,n);
}

/* ---------- format conversion helpers ---------- */
function valToCell(v){
  if(v == null) return "";
  if(typeof v === "object") return JSON.stringify(v);
  return String(v);
}
function recordToCells(rec, columns){
  if(rec && typeof rec === "object" && !Array.isArray(rec))
    return columns.map((c)=>valToCell(rec[c]));
  return columns.map((c, i)=> i === 0 ? valToCell(rec) : ""); // non-object record → single column
}
function rowToObject(header, row){
  const o = {};
  header.forEach((h,i)=>{ o[h] = row[i] != null ? row[i] : ""; });
  return o;
}
function resolveFormat(){
  const choice = els.formatSelect.value;
  return choice === "same" ? state.format : choice;
}

/* ---------- build the output for the current selection ---------- */
function buildOutput(indices){
  const outFmt = resolveFormat();
  if(outFmt === "csv"){
    let header, rows, delim = (state.format === "csv") ? state.delimiter : ",";
    if(state.format === "csv"){
      header = state.header;
      rows = indices.map((i)=>state.rows[i]);
    } else {
      header = state.columns;
      rows = indices.map((i)=>recordToCells(state.records[i], state.columns));
    }
    return { outFmt, ext:"csv", text: toCSV(header, rows, delim), table:{header, rows} };
  }
  // JSON output
  const selected = (state.format === "json")
    ? indices.map((i)=>state.records[i])
    : indices.map((i)=>rowToObject(state.header, state.rows[i]));
  const asNDJSON = state.isNDJSON && els.formatSelect.value === "same";
  const text = asNDJSON
    ? selected.map((r)=>JSON.stringify(r)).join("\n") + "\n"
    : JSON.stringify(selected, null, 2) + "\n";
  return { outFmt, ext: asNDJSON ? "ndjson" : "json", text, selected };
}

/* ---------- the live command line ---------- */
function inExt(){
  if(state.format === "csv") return state.delimiter === "\t" ? "tsv" : "csv";
  return state.isNDJSON ? "ndjson" : "json";
}
function renderCommand(out){
  const inName = state.baseName + "." + inExt();
  const outName = state.baseName + "." + state.mode + "-" + state.n + "." + out.ext;
  els.cmdLine.innerHTML =
    'csvtools <span class="flag">' + state.mode + "</span> " + state.n + " " +
    escapeHTML(inName) + ' <span class="redir">&gt;</span> ' + escapeHTML(outName);
}

/* ---------- the slice minimap ---------- */
function renderMinimap(indices){
  els.minimapEnd.textContent = "row " + state.total.toLocaleString();
  els.minimapTrack.querySelectorAll(".minimap__tick").forEach((t)=>t.remove());
  const fill = els.minimapFill, t = state.total, n = Math.min(state.n, t);
  if(state.mode === "random"){
    fill.style.height = "0";
    const denom = Math.max(t - 1, 1);
    const step = Math.max(1, Math.ceil(indices.length / 160)); // cap ticks drawn
    for(let k=0;k<indices.length;k+=step){
      const tick = document.createElement("div");
      tick.className = "minimap__tick";
      tick.style.top = (indices[k] / denom * 100) + "%";
      els.minimapTrack.appendChild(tick);
    }
  } else {
    const pct = t ? (n / t * 100) : 0;
    fill.style.height = pct + "%";
    fill.style.top = (state.mode === "head") ? "0" : (100 - pct) + "%";
  }
}

/* ---------- preview ---------- */
const MAX_PREVIEW_ROWS = 12, MAX_PREVIEW_COLS = 14;

function renderPreview(out, indices){
  const body = els.previewBody;
  if(out.outFmt === "csv"){
    els.previewCount.textContent = indices.length.toLocaleString() + " rows + header";
    body.innerHTML = tableHTML(out.table.header, out.table.rows, indices);
  } else {
    els.previewCount.textContent = indices.length.toLocaleString() + " records";
    const slice = out.selected.slice(0, 6);
    let txt = JSON.stringify(slice, null, 2);
    if(out.selected.length > slice.length) txt += "\n… " + (out.selected.length - slice.length).toLocaleString() + " more";
    body.innerHTML = '<pre class="code-preview">' + escapeHTML(txt) + "</pre>";
  }
}

function tableHTML(header, rows, indices){
  const cols = header.slice(0, MAX_PREVIEW_COLS);
  const extraCols = header.length - cols.length;
  let h = '<table class="tbl"><thead><tr><th class="rownum">#</th>';
  for(const c of cols) h += "<th>" + escapeHTML(c || "—") + "</th>";
  if(extraCols > 0) h += "<th>+" + extraCols + " more</th>";
  h += "</tr></thead><tbody>";
  const shown = rows.slice(0, MAX_PREVIEW_ROWS);
  shown.forEach((r, k)=>{
    h += '<tr><td class="rownum">' + (indices[k] + 1) + "</td>";
    for(let i=0;i<cols.length;i++) h += "<td>" + escapeHTML(r[i] != null ? r[i] : "") + "</td>";
    if(extraCols > 0) h += "<td>…</td>";
    h += "</tr>";
  });
  h += "</tbody></table>";
  if(rows.length > shown.length){
    h += '<div class="preview__empty">+ ' + (rows.length - shown.length).toLocaleString() + " more rows in the download</div>";
  }
  return h;
}

/* ---------- central update ---------- */
let latest = { text:"", ext:"csv" };

function clampN(){
  let v = parseInt(els.rowsInput.value, 10);
  if(isNaN(v) || v < 1) v = 1;
  if(v > state.total) v = state.total;
  state.n = v;
}
function update(){
  if(!state.loaded) return;
  clampN();
  // keep input + presets in sync
  if(String(state.n) !== els.rowsInput.value) els.rowsInput.value = String(state.n);
  els.chips.forEach((c)=>{
    const active = (c.dataset.n === "all") ? (state.n === state.total) : (parseInt(c.dataset.n,10) === state.n);
    c.classList.toggle("is-active", active);
  });
  // random selection must cover at least n picks
  if(state.mode === "random" && state.randomIdx.length < state.n) rollRandom();

  const indices = currentIndices();
  const out = buildOutput(indices);
  latest = { text: out.text, ext: out.ext };

  renderCommand(out);
  renderMinimap(indices);
  renderPreview(out, indices);
}

/* ---------- download & copy ---------- */
function download(){
  const name = state.baseName + "." + state.mode + "-" + state.n + "." + latest.ext;
  const mime = latest.ext === "csv" ? "text/csv" : "application/json";
  const blob = new Blob([latest.text], { type: mime + ";charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 1000);
}
async function copy(){
  try{
    await navigator.clipboard.writeText(latest.text);
    flashDone(els.copyBtn, "Copied ✓", "Copy to clipboard");
  } catch(e){
    showError("Couldn't copy — your browser may block clipboard access on this page.");
  }
}
function flashDone(btn, doneLabel, restore){
  btn.textContent = doneLabel; btn.classList.add("is-done");
  setTimeout(()=>{ btn.textContent = restore; btn.classList.remove("is-done"); }, 1600);
}

/* ---------- reset ---------- */
function reset(){
  state.loaded = false;
  els.workspace.hidden = true;
  els.dropzone.hidden = false;
  els.fileInput.value = "";
  clearError();
  els.dropzone.focus();
}

/* ---------- events ---------- */
function setMode(mode){
  state.mode = mode;
  els.segs.forEach((s)=>s.setAttribute("aria-checked", String(s.dataset.mode === mode)));
  els.rerollBtn.hidden = (mode !== "random");
  if(mode === "random") rollRandom();
  update();
}
els.segs.forEach((s)=> s.addEventListener("click", ()=>setMode(s.dataset.mode)));

function onRowsChange(){
  clampN();
  if(state.mode === "random") rollRandom(); // fresh, unbiased sample for the new size
  update();
}
els.rowsInput.addEventListener("input", onRowsChange);
els.rowsInput.addEventListener("blur", onRowsChange);
els.rerollBtn.addEventListener("click", ()=>{ rollRandom(); update(); });
els.formatSelect.addEventListener("change", update);

els.chips.forEach((c)=> c.addEventListener("click", ()=>{
  state.n = (c.dataset.n === "all") ? state.total : parseInt(c.dataset.n, 10);
  els.rowsInput.value = String(Math.min(state.n, state.total));
  if(state.mode === "random") rollRandom();
  update();
}));

els.downloadBtn.addEventListener("click", download);
els.copyBtn.addEventListener("click", copy);
els.resetBtn.addEventListener("click", reset);

/* ---------- drag & drop + file picker ---------- */
els.dropzone.addEventListener("click", ()=>els.fileInput.click());
els.dropzone.addEventListener("keydown", (e)=>{
  if(e.key === "Enter" || e.key === " "){ e.preventDefault(); els.fileInput.click(); }
});
els.fileInput.addEventListener("change", ()=>{ if(els.fileInput.files[0]) loadFile(els.fileInput.files[0]); });

["dragenter","dragover"].forEach((ev)=>
  els.dropzone.addEventListener(ev, (e)=>{ e.preventDefault(); els.dropzone.classList.add("is-drag"); }));
["dragleave","dragend"].forEach((ev)=>
  els.dropzone.addEventListener(ev, ()=>els.dropzone.classList.remove("is-drag")));
els.dropzone.addEventListener("drop", (e)=>{
  e.preventDefault();
  els.dropzone.classList.remove("is-drag");
  const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if(f) loadFile(f);
});

// prevent the browser from navigating away if a file is dropped outside the zone
["dragover","drop"].forEach((ev)=>
  window.addEventListener(ev, (e)=>{ if(e.target !== els.fileInput) e.preventDefault(); }));

/* ready */
