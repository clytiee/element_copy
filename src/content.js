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
  const modeText = copyMode === "rich" ? "富文本(文字+图片)" : "纯文本";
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
    } else {
      await navigator.clipboard.writeText(plainText);
      showTip(`✅ 纯文本复制成功`, "success");
    }
  } catch (err) {
    console.error(err);
    await navigator.clipboard.writeText(plainText);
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
