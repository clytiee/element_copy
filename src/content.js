let isPicking = false;
let highlightEl = null;
let labelEl = null;
let tooltipEl = null;
let currentEl = null;       // 当前目标元素（悬浮或键盘选中的）
let isLocked = false;       // 键盘选中后锁定，鼠标移动不再改写目标
let mouseX = 0, mouseY = 0, lockX = 0, lockY = 0;
const childMemory = new WeakMap(); // 父元素 -> 上次进入的子元素下标

function createTooltip() {
  const el = document.createElement("div");
  el.id = "ect-tooltip";
  document.body.appendChild(el);
  return el;
}
function showTip(msg, type = "info") {
  if (!tooltipEl) tooltipEl = createTooltip();
  tooltipEl.textContent = msg;
  tooltipEl.className = type;
  tooltipEl.style.display = "block";
  clearTimeout(showTip.timer);
  showTip.timer = setTimeout(() => {
    tooltipEl.style.display = "none";
  }, 1800);
}
function createHighlight() {
  const el = document.createElement("div");
  el.id = "ect-highlight";
  document.body.appendChild(el);
  return el;
}
function createLabel() {
  const el = document.createElement("div");
  el.id = "ect-label";
  document.body.appendChild(el);
  return el;
}
function describeEl(el) {
  let s = el.tagName.toLowerCase();
  if (el.id) s += `#${el.id}`;
  const cls = Array.from(el.classList || []).slice(0, 2);
  if (cls.length) s += "." + cls.join(".");
  return s;
}
/* ==================== HTML → Markdown ==================== */
const MD_SKIP_TAGS = new Set(["SCRIPT","STYLE","NOSCRIPT","TEMPLATE","HEAD","TITLE","META","LINK","CANVAS"]);
const MD_BLOCK_TAGS = new Set([
  "P","DIV","SECTION","ARTICLE","HEADER","FOOTER","MAIN","ASIDE","NAV",
  "FIGURE","FIGCAPTION","DETAILS","SUMMARY","FORM","FIELDSET","ADDRESS","CENTER","DL","DT","DD"
]);

function absUrl(url) {
  if (!url) return "";
  const u = String(url).trim();
  if (!u || u.startsWith("javascript:") || u.startsWith("data:") || u.startsWith("#")) return "";
  try { return new URL(u, location.href).href; } catch { return u; }
}

// 转义会被 Markdown 误解析的字符
function mdEscape(text) {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/([`*\[\]])/g, "\\$1")
    .replace(/^(\s*)(#{1,6}\s|[-+*]\s|\d+\.\s|>)/gm, "$1\\$2");
}

// 包裹行内样式时把首尾空白挪到标记外侧，避免 ** 强调** 这类失效写法
function mdWrap(inner, before, after) {
  const m = inner.match(/^([ \t\n]*)([\s\S]*?)([ \t\n]*)$/);
  if (!m || !m[2]) return inner;
  return m[1] + before + m[2] + after + m[3];
}

function mdInline(node, ctx) {
  return Array.from(node.childNodes).map(c => mdNode(c, ctx)).join("");
}

function mdNode(node, ctx = {}) {
  if (node.nodeType === Node.TEXT_NODE) {
    return mdEscape(node.nodeValue.replace(/[\s\u00a0]+/g, " "));
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const tag = node.tagName;
  if (MD_SKIP_TAGS.has(tag)) return "";

  switch (tag) {
    case "BR":
      return "  \n";
    case "HR":
      return "\n\n---\n\n";
    case "IMG": {
      const src = absUrl(node.getAttribute("src") || node.getAttribute("data-src"));
      if (!src) return "";
      const alt = (node.getAttribute("alt") || "").replace(/[\r\n]+/g, " ").trim();
      return `![${alt}](${src})`;
    }
    case "A": {
      const text = mdInline(node, ctx).trim();
      const href = absUrl(node.getAttribute("href"));
      if (!href) return text;
      return `[${text || href}](${href})`;
    }
    case "STRONG": case "B":
      return mdWrap(mdInline(node, ctx), "**", "**");
    case "EM": case "I":
      return mdWrap(mdInline(node, ctx), "*", "*");
    case "DEL": case "S": case "STRIKE":
      return mdWrap(mdInline(node, ctx), "~~", "~~");
    case "CODE": {
      const raw = node.textContent.replace(/[\r\n]+/g, " ");
      if (!raw.trim()) return "";
      const fence = raw.includes("`") ? "``" : "`";
      const pad = fence.length > 1 ? " " : "";
      return fence + pad + raw + pad + fence;
    }
    case "PRE": {
      const codeEl = node.querySelector("code") || node;
      const lang = ((codeEl.className || "").match(/language-([\w+#.-]+)/) || [])[1] || "";
      const raw = codeEl.textContent.replace(/\n+$/, "");
      if (!raw) return "";
      return `\n\n\`\`\`${lang}\n${raw}\n\`\`\`\n\n`;
    }
    case "H1": case "H2": case "H3": case "H4": case "H5": case "H6": {
      const text = mdInline(node, ctx).replace(/\s*\n\s*/g, " ").trim();
      return text ? `\n\n${"#".repeat(Number(tag[1]))} ${text}\n\n` : "";
    }
    case "BLOCKQUOTE": {
      const inner = mdInline(node, ctx).replace(/^\n+|\n+$/g, "");
      if (!inner) return "";
      const quoted = inner.split("\n").map(l => (l.trim() ? `> ${l}` : ">")).join("\n");
      return `\n\n${quoted}\n\n`;
    }
    case "UL": case "OL":
      return mdList(node, ctx);
    case "TABLE":
      return mdTable(node, ctx);
    case "LI":
      return mdListItem(node, ctx, ctx.listDepth || 0, 1);
    case "TD": case "TH":
      return mdCell(node, ctx);
    default: {
      const inner = mdInline(node, ctx);
      if (MD_BLOCK_TAGS.has(tag)) {
        const t = inner.replace(/^\n+|\n+$/g, "");
        return t ? `\n\n${t}\n\n` : "";
      }
      return inner;
    }
  }
}

function mdList(list, ctx) {
  const ordered = list.tagName === "OL";
  const start = parseInt(list.getAttribute("start") || "1", 10) || 1;
  const depth = ctx.listDepth || 0;
  const pad = "  ".repeat(depth);
  const items = Array.from(list.children).filter(c => c.tagName === "LI");
  const lines = [];
  let n = 0;
  for (const li of items) {
    const marker = ordered ? `${start + n++}.` : "-";
    lines.push(pad + marker + " " + mdListItem(li, ctx, depth, marker.length));
  }
  return lines.length ? `\n\n${lines.join("\n")}\n\n` : "";
}

function mdListItem(li, ctx, depth, markerLen) {
  const pad = "  ".repeat(depth) + " ".repeat(markerLen + 1);
  const parts = [];
  const nested = [];
  for (const child of li.childNodes) {
    if (child.nodeType === 1 && (child.tagName === "UL" || child.tagName === "OL")) nested.push(child);
    else parts.push(child);
  }
  let text = parts.map(c => mdNode(c, ctx)).join("").trim();
  text = text.replace(/\n{3,}/g, "\n\n").replace(/\n/g, `\n${pad}`);
  let out = text;
  for (const sub of nested) {
    const subText = mdList(sub, { ...ctx, listDepth: depth + 1 }).replace(/^\n+|\n+$/g, "");
    out += (out ? "\n" : "") + subText;
  }
  return out;
}

function mdCell(cell, ctx) {
  return mdInline(cell, ctx)
    .replace(/\|/g, "\\|")
    .replace(/\s*\n\s*/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function mdTable(table, ctx) {
  const rows = [];
  for (const tr of Array.from(table.querySelectorAll("tr"))) {
    if (tr.closest("table") !== table) continue;
    const cells = Array.from(tr.children).filter(c => c.tagName === "TD" || c.tagName === "TH");
    if (cells.length) rows.push(cells.map(c => mdCell(c, ctx)));
  }
  if (!rows.length) return "";
  const cols = Math.max(...rows.map(r => r.length));
  rows.forEach(r => { while (r.length < cols) r.push(""); });
  const line = arr => `| ${arr.join(" | ")} |`;
  const out = [line(rows[0]), line(new Array(cols).fill("---"))];
  for (let i = 1; i < rows.length; i++) out.push(line(rows[i]));
  return `\n\n${out.join("\n")}\n\n`;
}

function htmlToMarkdown(root) {
  let md = mdNode(root, {});
  md = md.replace(/\u00a0/g, " ");
  md = md.replace(/\n{3,}/g, "\n\n");
  return md.trim();
}

function updateHighlight(target) {
  if (!highlightEl) highlightEl = createHighlight();
  if (!labelEl) labelEl = createLabel();
  const rect = target.getBoundingClientRect();
  Object.assign(highlightEl.style, {
    top: `${rect.top + window.scrollY}px`,
    left: `${rect.left + window.scrollX}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    display: "block"
  });
  labelEl.textContent = describeEl(target);
  labelEl.style.display = "block";
  const labelTop = rect.top + window.scrollY - 22;
  Object.assign(labelEl.style, {
    top: `${labelTop < window.scrollY ? rect.bottom + window.scrollY + 2 : labelTop}px`,
    left: `${rect.left + window.scrollX}px`
  });
}
// 排除本扩展插入的节点与不可见元素
function getChildren(el) {
  return Array.from(el.children).filter(c => {
    if (c === highlightEl || c === labelEl || c === tooltipEl) return false;
    if (c.id === "ect-highlight" || c.id === "ect-label" || c.id === "ect-tooltip") return false;
    const r = c.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  });
}
function selectEl(el) {
  currentEl = el;
  isLocked = true;
  lockX = mouseX;
  lockY = mouseY;
  updateHighlight(el);
}
function pickParent() {
  const base = currentEl || document.body;
  const parent = base.parentElement;
  if (!parent || parent === document.documentElement) {
    showTip("已是最上级元素", "info");
    return;
  }
  const idx = getChildren(parent).indexOf(base);
  if (idx >= 0) childMemory.set(parent, idx);
  selectEl(parent);
}
function pickChild() {
  const base = currentEl || document.body;
  const kids = getChildren(base);
  if (!kids.length) {
    showTip("该元素没有可选的子元素", "info");
    return;
  }
  const idx = Math.min(childMemory.get(base) ?? 0, kids.length - 1);
  selectEl(kids[idx]);
}
function pickSibling(step) {
  const base = currentEl;
  if (!base || !base.parentElement) return;
  const parent = base.parentElement;
  const kids = getChildren(parent);
  const idx = kids.indexOf(base);
  if (idx < 0) return;
  const next = idx + step;
  if (next < 0 || next >= kids.length) {
    showTip(step > 0 ? "已是最后一个同级元素" : "已是第一个同级元素", "info");
    return;
  }
  childMemory.set(parent, next);
  selectEl(kids[next]);
}
function stopPick(showExitTip = false) {
  isPicking = false;
  currentEl = null;
  isLocked = false;
  if (highlightEl) highlightEl.style.display = "none";
  if (labelEl) labelEl.style.display = "none";
  if (showExitTip) {
    showTip("已退出拾取模式", "info");
  }
  document.removeEventListener("mousemove", onMouseMove);
  document.removeEventListener("click", onClickPick, true);
  document.removeEventListener("keydown", onEsc);
  document.removeEventListener("keydown", onPickKey, true);
}
async function startPick() {
  isPicking = true;
  const { copyMode = "rich", continuousCopy = false } = await chrome.storage.local.get(["copyMode","continuousCopy"]);
  const modeText = { rich: "富文本(文字+图片)", plain: "纯文本", markdown: "Markdown" }[copyMode] || "富文本(文字+图片)";
  const contText = continuousCopy ? "【连续】" : "";
  showTip(`拾取模式已开启${contText}【${modeText}】，点击复制，↑父级 ↓子级 ←→同级，Esc退出`, "info");

  document.addEventListener("mousemove", onMouseMove);
  document.addEventListener("click", onClickPick, true);
  document.addEventListener("keydown", onEsc);
  document.addEventListener("keydown", onPickKey, true);
}
function onMouseMove(e) {
  mouseX = e.clientX;
  mouseY = e.clientY;
  if (!isPicking) return;
  if (isLocked) {
    // 键盘锁定后，鼠标仅轻微抖动不改写目标；明显移动则恢复悬浮跟随
    if (Math.hypot(e.clientX - lockX, e.clientY - lockY) < 8) return;
    isLocked = false;
  }
  const t = e.target;
  if (!t || t.nodeType !== 1) return;
  if (t.id === "ect-highlight" || t.id === "ect-label" || t.id === "ect-tooltip") return;
  currentEl = t;
  updateHighlight(t);
}

function onPickKey(e) {
  if (!isPicking) return;
  const handled = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
  if (!handled.includes(e.key)) return;
  e.preventDefault();
  e.stopPropagation();
  if (!currentEl) currentEl = document.body;
  const before = currentEl;
  if (e.key === "ArrowUp") pickParent();
  else if (e.key === "ArrowDown") pickChild();
  else if (e.key === "ArrowRight") pickSibling(1);
  else pickSibling(-1);
  if (currentEl !== before) showTip(`已选中 ${describeEl(currentEl)}`, "info");
}

async function onClickPick(e) {
  e.preventDefault();
  e.stopPropagation();
  if (!isPicking) return;
  const { copyMode = "rich", continuousCopy = false } = await chrome.storage.local.get(["copyMode","continuousCopy"]);
  const target = (isLocked && currentEl) ? currentEl : e.target;
  const html = target.outerHTML;
  const plainText = target.innerText.trim();
  try {
    if (copyMode === "rich") {
      const blobHtml = new Blob([html], { type: "text/html" });
      const blobText = new Blob([plainText], { type: "text/plain" });
      const itemHtml = new ClipboardItem({
        "text/html": blobHtml,
        "text/plain": blobText
      });
      await navigator.clipboard.write([itemHtml]);
      showTip("✅ 富文本复制成功，可粘贴到 Word/Notion", "success");
    } else if (copyMode === "markdown") {
      const mdText = htmlToMarkdown(target);
      let done = false;
      try {
        const item = new ClipboardItem({
          "text/plain": new Blob([mdText], { type: "text/plain" }),
          "text/markdown": new Blob([mdText], { type: "text/markdown" })
        });
        await navigator.clipboard.write([item]);
        done = true;
      } catch (e) {
        // 部分浏览器不认 text/markdown，降级为纯文本写入
      }
      if (!done) await navigator.clipboard.writeText(mdText);
      showTip("✅ Markdown 复制成功", "success");
    } else {
      await navigator.clipboard.writeText(plainText);
      showTip(`✅ 纯文本复制成功`, "success");
    }
  } catch (err) {
    console.error(err);
    const fallback = copyMode === "markdown" ? htmlToMarkdown(target) : plainText;
    await navigator.clipboard.writeText(fallback);
    showTip(`⚠️ 复制异常，降级复制纯文本`, "error");
  }

  // 核心新增：只有非连续复制才退出拾取
  if(!continuousCopy){
    stopPick(false);
  } else {
    // 连续模式下解除锁定，恢复鼠标悬浮选取
    isLocked = false;
  }
}

function onEsc(e) {
  if (e.key === "Escape" && isPicking) {
    e.preventDefault();
    stopPick(true);
  }
}

chrome.runtime.onMessage.addListener(async (msg) => {
  if (msg.type === "TOGGLE_PICK") {
    if (isPicking) {
      stopPick(true);
    } else {
      await startPick();
    }
  }
});

window.addEventListener("pagehide", () => {
  if (highlightEl) highlightEl.remove();
  if (labelEl) labelEl.remove();
  if (tooltipEl) tooltipEl.remove();
});
