const API_URL = "/api/xrsz";
// KV 审批完成后改为 false，页面会恢复账号登录和云端同步。
const TEMPORARY_LOCAL_MODE = true;
const OFFLINE_KEY = "xrsz-local-data-v1";
const DEMO_KEY = "xrsz-local-demo-v1";
const MIGRATED_BACKUP_KEY = "xrsz-migrated-backup-v1";
const sourceLabels = ["淘宝", "小红书", "闲鱼", "微店", "其他"];
const statusLabels = {
  placed: "下单",
  shipped: "发货",
  refunded: "退款",
  partial_refund: "部分退款",
};
const viewMeta = {
  overview: ["OVERVIEW", "经营概览"],
  products: ["PRODUCTS", "产品管理"],
  orders: ["ORDERS", "订单管理"],
  capacity: ["CAPACITY", "产能测算"],
};

const state = {
  data: createEmptyData(),
  localMode: false,
  storageKey: null,
  demoMode: false,
  currentView: "overview",
  saveQueue: Promise.resolve(),
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function createEmptyData() {
  return {
    version: 1,
    revision: 0,
    updatedAt: new Date().toISOString(),
    products: [],
    orders: [],
  };
}

function createDemoData() {
  const productId = makeId();
  const now = new Date();
  const date = toDateInput(now);
  const product = {
    id: productId,
    name: "桌面收纳架",
    sku: "PRINT-001",
    salePrice: 79,
    manualMinutes: 18,
    machineMinutes: 245,
    amortizationUnits: 100,
    rdItems: [
      { id: makeId(), name: "测试耗材", quantity: 2, unit: "卷", unitPrice: 50, date },
    ],
    materials: [
      { id: makeId(), name: "PLA 耗材", mode: "yield", packPrice: 50, packAmount: 5, unit: "卷", usage: 1 },
      { id: makeId(), name: "包装盒", mode: "direct", packPrice: 3.5, packAmount: 1, unit: "个", usage: 1 },
    ],
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  return {
    ...createEmptyData(),
    products: [product],
    orders: [
      {
        id: makeId(), source: "小红书", orderNumber: "DEMO-2026-001", orderDate: date,
        recipient: "示例客户", status: "shipped", actualReceived: 75, refundAmount: 0,
        shippingCost: 6, otherCost: 0, costIncurred: true, note: "本地演示订单",
        items: [{ id: makeId(), productId, productName: product.name, quantity: 1, unitPrice: 79, unitCostSnapshot: productUnitCost(product) }],
        createdAt: now.toISOString(), updatedAt: now.toISOString(),
      },
    ],
  };
}

function makeId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function money(value) {
  return new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" }).format(number(value));
}

function shortMoney(value) {
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(number(value));
}

function toDateInput(value) {
  const date = value instanceof Date ? value : new Date(value);
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function formatDate(value) {
  if (!value) return "未填写";
  return new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric" }).format(new Date(`${value}T00:00:00`));
}

function startOfMonth() {
  const date = new Date();
  date.setDate(1);
  return toDateInput(date);
}

function endOfMonth() {
  const date = new Date();
  date.setMonth(date.getMonth() + 1, 0);
  return toDateInput(date);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function materialUnitCost(item) {
  const price = number(item.packPrice);
  const amount = number(item.packAmount);
  if (item.mode === "direct") return price;
  if (amount <= 0) return 0;
  if (item.mode === "yield") return price / amount;
  return (price / amount) * number(item.usage);
}

function productRdCost(product) {
  return (product.rdItems || []).reduce((sum, item) => sum + number(item.quantity) * number(item.unitPrice), 0);
}

function productUnitCost(product) {
  return (product.materials || []).reduce((sum, item) => sum + materialUnitCost(item), 0);
}

function orderGross(order) {
  return (order.items || []).reduce((sum, item) => sum + number(item.quantity) * number(item.unitPrice), 0);
}

function orderProductionCost(order) {
  if (!order.costIncurred) return 0;
  return (order.items || []).reduce((sum, item) => sum + number(item.quantity) * number(item.unitCostSnapshot), 0);
}

function orderProfit(order) {
  return number(order.actualReceived) - orderProductionCost(order) - number(order.shippingCost) - number(order.otherCost);
}

function setSyncStatus(label, status = "saved") {
  const element = $("#sync-status");
  element.textContent = label;
  element.dataset.state = status;
}

let toastTimer;
function toast(message) {
  const element = $("#toast");
  element.textContent = message;
  element.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove("is-visible"), 2600);
}

async function apiRequest(method, body) {
  const response = await fetch(API_URL, {
    method,
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  let payload = {};
  try { payload = await response.json(); } catch { payload = {}; }
  if (!response.ok) {
    const error = new Error(payload.error || "请求失败，请稍后重试。");
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

function normalizeData(data) {
  const normalized = data && typeof data === "object" ? data : createEmptyData();
  normalized.version = 1;
  normalized.revision = number(normalized.revision);
  normalized.products = Array.isArray(normalized.products) ? normalized.products : [];
  normalized.orders = Array.isArray(normalized.orders) ? normalized.orders : [];
  return normalized;
}

function readLocalData(key) {
  const stored = localStorage.getItem(key);
  if (!stored) return null;
  try {
    return normalizeData(JSON.parse(stored));
  } catch {
    return null;
  }
}

function hasRecords(data) {
  return Boolean(data?.products?.length || data?.orders?.length);
}

async function loadSession() {
  if (new URLSearchParams(location.search).get("demo") === "1" && isLocalHost()) {
    enterLocalMode({ demo: true });
    return;
  }
  if (TEMPORARY_LOCAL_MODE) {
    enterLocalMode();
    return;
  }
  try {
    const payload = await apiRequest("GET");
    await enterCloudMode(payload.data);
  } catch (error) {
    if (error.status !== 401) $("#login-message").textContent = error.message;
    showLogin();
  }
}

function isLocalHost() {
  return ["localhost", "127.0.0.1"].includes(location.hostname);
}

function enterLocalMode({ demo = false } = {}) {
  state.localMode = true;
  state.demoMode = demo;
  state.storageKey = demo ? DEMO_KEY : OFFLINE_KEY;
  state.data = readLocalData(state.storageKey) || (demo ? createDemoData() : createEmptyData());
  showApp();
  setSyncStatus(demo ? "本地演示" : "仅本机保存", "local");
}

async function enterCloudMode(cloudData) {
  state.localMode = false;
  state.demoMode = false;
  state.storageKey = null;
  state.data = normalizeData(cloudData);
  showApp();

  const localData = readLocalData(OFFLINE_KEY);
  if (!hasRecords(localData)) return;

  const cloudHasRecords = hasRecords(state.data);
  const message = cloudHasRecords
    ? "检测到审批期间保存在本机的数据，但云端也已有记录。迁移会用本机账本覆盖云端账本，是否继续？取消后本机数据仍会保留。"
    : "检测到审批期间保存在本机的数据。是否现在迁移到云端？迁移成功前不会删除本机数据。";
  if (!confirm(message)) {
    toast("本机数据仍保留，可先导出 JSON 备份");
    return;
  }

  const localBackup = JSON.stringify(localData);
  localData.revision = state.data.revision;
  setSyncStatus("迁移中", "saving");
  try {
    const payload = await apiRequest("PUT", { data: localData, revision: localData.revision });
    localData.revision = number(payload.revision);
    state.data = localData;
    localStorage.setItem(MIGRATED_BACKUP_KEY, localBackup);
    localStorage.removeItem(OFFLINE_KEY);
    renderAll();
    setSyncStatus("已同步", "saved");
    toast("本机数据已迁移到云端");
  } catch (error) {
    setSyncStatus("迁移失败", "error");
    toast("迁移失败，本机数据仍然保留");
  }
}

function showLogin() {
  $("#login-view").hidden = false;
  $("#app-view").hidden = true;
}

function showApp() {
  $("#login-view").hidden = true;
  $("#app-view").hidden = false;
  $("#local-data-banner").hidden = !state.localMode;
  $("#logout-button").hidden = state.localMode;
  $("#local-warning-title").textContent = state.demoMode ? "当前为本地演示" : "当前数据仅保存在这台设备的这个浏览器";
  $("#local-warning-copy").textContent = state.demoMode
    ? "演示数据不会同步到云端，可通过数据备份导出。"
    : "清除浏览器数据、使用无痕窗口或更换设备时，记录不会自动保留。请定期导出 JSON 备份。";
  $("#backup-copy").textContent = state.localMode
    ? "导出完整数据文件，或导入之前的备份。导入会覆盖当前浏览器中的账本数据。"
    : "导出完整数据文件，或导入之前的备份。导入会覆盖当前账号数据。";
  setDefaultDates();
  renderAll();
}

function persistData(successMessage = "") {
  state.data.updatedAt = new Date().toISOString();
  setSyncStatus(state.localMode ? "保存中" : "同步中", "saving");
  state.saveQueue = state.saveQueue.then(async () => {
    if (state.localMode) {
      try {
        localStorage.setItem(state.storageKey, JSON.stringify(state.data));
        setSyncStatus(state.demoMode ? "本地演示" : "本机已保存", "local");
        if (successMessage) toast(successMessage);
        return;
      } catch (error) {
        setSyncStatus("保存失败", "error");
        toast("浏览器无法保存数据，请立即导出 JSON 备份");
        throw error;
      }
    }
    try {
      const payload = await apiRequest("PUT", { data: state.data, revision: state.data.revision });
      state.data.revision = number(payload.revision);
      setSyncStatus("已同步", "saved");
      if (successMessage) toast(successMessage);
    } catch (error) {
      if (error.status === 409 && error.payload?.data) {
        const backup = JSON.stringify(state.data, null, 2);
        downloadText(`xrsz-conflict-${Date.now()}.json`, backup);
        state.data = normalizeData(error.payload.data);
        renderAll();
        toast("发现其他设备的更新，当前改动已另存为备份。");
      }
      setSyncStatus("同步失败", "error");
      if (error.status === 401) showLogin();
      throw error;
    }
  }).catch(() => {});
  return state.saveQueue;
}

function setDefaultDates() {
  if (!$("#overview-from").value) $("#overview-from").value = startOfMonth();
  if (!$("#overview-to").value) $("#overview-to").value = endOfMonth();
  if (!$("#capacity-from").value) $("#capacity-from").value = startOfMonth();
  if (!$("#capacity-to").value) $("#capacity-to").value = endOfMonth();
}

function switchView(view) {
  state.currentView = view;
  $$(".nav-item").forEach((item) => item.classList.toggle("is-active", item.dataset.view === view));
  $$(".view").forEach((section) => section.classList.toggle("is-active", section.id === `${view}-view`));
  $("#view-eyebrow").textContent = viewMeta[view][0];
  $("#view-title").textContent = viewMeta[view][1];
  if (view === "capacity") renderCapacity();
}

function renderAll() {
  renderOverview();
  renderProducts();
  renderOrders();
  renderCapacityProductOptions();
  renderCapacity();
}

function ordersInRange(from, to) {
  return state.data.orders.filter((order) => (!from || order.orderDate >= from) && (!to || order.orderDate <= to));
}

function rdSpendInRange(from, to) {
  return state.data.products.reduce((sum, product) => sum + (product.rdItems || [])
    .filter((item) => (!from || item.date >= from) && (!to || item.date <= to))
    .reduce((itemSum, item) => itemSum + number(item.quantity) * number(item.unitPrice), 0), 0);
}

function renderOverview() {
  const from = $("#overview-from").value;
  const to = $("#overview-to").value;
  const orders = ordersInRange(from, to);
  const income = orders.reduce((sum, order) => sum + number(order.actualReceived), 0);
  const production = orders.reduce((sum, order) => sum + orderProductionCost(order) + number(order.shippingCost) + number(order.otherCost), 0);
  const rdSpend = rdSpendInRange(from, to);
  const profit = income - production - rdSpend;
  const refundCount = orders.filter((order) => ["refunded", "partial_refund"].includes(order.status)).length;
  const cards = [
    ["到手收入", money(income), "平台实际结算金额"],
    ["订单成本", money(production), "制作、运费及其他成本"],
    ["研发投入", money(rdSpend), "统计期内发生"],
    ["订单数量", `${orders.length} 单`, `${refundCount} 单涉及退款`],
    ["实际利润", money(profit), "收入减去全部统计期成本", "summary-card--profit"],
  ];
  $("#summary-cards").innerHTML = cards.map(([label, value, note, className = ""]) => `
    <article class="summary-card ${className}"><p>${label}</p><strong>${value}</strong><span>${note}</span></article>
  `).join("");

  const performance = new Map(state.data.products.map((product) => [product.id, { product, quantity: 0, income: 0, cost: 0 }]));
  orders.forEach((order) => {
    const gross = orderGross(order);
    (order.items || []).forEach((item) => {
      const entry = performance.get(item.productId);
      if (!entry) return;
      const lineGross = number(item.quantity) * number(item.unitPrice);
      const share = gross > 0 ? lineGross / gross : 0;
      entry.quantity += number(item.quantity);
      entry.income += number(order.actualReceived) * share;
      entry.cost += order.costIncurred ? number(item.quantity) * number(item.unitCostSnapshot) : 0;
      entry.cost += (number(order.shippingCost) + number(order.otherCost)) * share;
    });
  });
  const rows = [...performance.values()].filter((entry) => entry.quantity > 0);
  $("#product-performance").innerHTML = rows.length ? rows.map((entry) => `
    <tr><td><strong>${escapeHtml(entry.product.name)}</strong></td><td>${shortMoney(entry.quantity)}</td><td>${money(entry.income)}</td><td>${money(entry.cost)}</td><td><strong>${money(entry.income - entry.cost)}</strong></td></tr>
  `).join("") : '<tr><td colspan="5" class="empty-inline">这个时间范围内还没有订单。</td></tr>';

  const recent = [...state.data.orders].sort((a, b) => String(b.orderDate).localeCompare(String(a.orderDate))).slice(0, 6);
  $("#recent-orders").innerHTML = recent.length ? recent.map((order) => `
    <div class="recent-item"><strong>${escapeHtml(order.orderNumber)}</strong><span>${escapeHtml(order.source)} · ${formatDate(order.orderDate)} · ${escapeHtml(order.recipient)}</span><b>${money(order.actualReceived)}</b></div>
  `).join("") : '<div class="empty-inline">还没有订单记录。</div>';
}

function productSalesStats(productId) {
  let quantity = 0;
  let contribution = 0;
  state.data.orders.forEach((order) => {
    const gross = orderGross(order);
    (order.items || []).filter((item) => item.productId === productId).forEach((item) => {
      const lineGross = number(item.quantity) * number(item.unitPrice);
      const share = gross > 0 ? lineGross / gross : 0;
      quantity += number(item.quantity);
      contribution += number(order.actualReceived) * share;
      if (order.costIncurred) contribution -= number(item.quantity) * number(item.unitCostSnapshot);
      contribution -= (number(order.shippingCost) + number(order.otherCost)) * share;
    });
  });
  return { quantity, contribution };
}

function renderProducts() {
  const products = [...state.data.products].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  $("#products-empty").hidden = products.length > 0;
  $("#products-list").innerHTML = products.map((product) => {
    const unitCost = productUnitCost(product);
    const rdCost = productRdCost(product);
    const stats = productSalesStats(product.id);
    const remaining = Math.max(0, rdCost - stats.contribution);
    const time = Math.max(number(product.manualMinutes), number(product.machineMinutes));
    return `<article class="product-card">
      <div class="product-card__head"><div><h2>${escapeHtml(product.name)}</h2><p class="product-card__sku">${escapeHtml(product.sku || "未设置编号")}</p></div><strong class="product-card__price">${money(product.salePrice)}</strong></div>
      <div class="product-metrics">
        <div><span>单件制作成本</span><strong>${money(unitCost)}</strong></div>
        <div><span>单件预计利润</span><strong>${money(number(product.salePrice) - unitCost)}</strong></div>
        <div><span>研发总投入</span><strong>${money(rdCost)}</strong></div>
        <div><span>最长制作耗时</span><strong>${shortMoney(time)} 分钟</strong></div>
      </div>
      <div class="product-card__footer"><p>累计售出 ${shortMoney(stats.quantity)} 件 · 待回收研发成本 ${money(remaining)}</p><div><button class="text-button" data-edit-product="${product.id}" type="button">编辑</button><button class="text-button text-button--danger" data-delete-product="${product.id}" type="button">删除</button></div></div>
    </article>`;
  }).join("");
}

function filteredOrders() {
  const query = $("#order-search").value.trim().toLowerCase();
  const source = $("#order-source-filter").value;
  const status = $("#order-status-filter").value;
  return [...state.data.orders]
    .filter((order) => !query || `${order.orderNumber} ${order.recipient}`.toLowerCase().includes(query))
    .filter((order) => !source || order.source === source)
    .filter((order) => !status || order.status === status)
    .sort((a, b) => String(b.orderDate).localeCompare(String(a.orderDate)) || String(b.createdAt).localeCompare(String(a.createdAt)));
}

function renderOrders() {
  const orders = filteredOrders();
  $("#orders-table").innerHTML = orders.length ? orders.map((order) => {
    const productText = (order.items || []).map((item) => `${escapeHtml(item.productName)} × ${shortMoney(item.quantity)}`).join("、");
    const statusClass = order.status === "placed" ? "status-pill--placed" : ["refunded", "partial_refund"].includes(order.status) ? "status-pill--refunded" : "";
    return `<tr>
      <td><strong>${formatDate(order.orderDate)}</strong><span class="cell-note">${escapeHtml(order.orderNumber)}</span></td>
      <td>${escapeHtml(order.source)}</td><td>${escapeHtml(order.recipient)}</td><td>${productText || "-"}</td>
      <td><strong>${money(order.actualReceived)}</strong><span class="cell-note">利润 ${money(orderProfit(order))}</span></td>
      <td><span class="status-pill ${statusClass}">${statusLabels[order.status] || order.status}</span></td>
      <td><div class="table-actions"><button class="text-button" data-edit-order="${order.id}" type="button">编辑</button><button class="text-button text-button--danger" data-delete-order="${order.id}" type="button">删除</button></div></td>
    </tr>`;
  }).join("") : '<tr><td colspan="7" class="empty-inline">没有符合条件的订单。</td></tr>';
}

function renderCapacityProductOptions() {
  const select = $("#capacity-product");
  const current = select.value;
  select.innerHTML = state.data.products.length
    ? state.data.products.map((product) => `<option value="${product.id}">${escapeHtml(product.name)}</option>`).join("")
    : '<option value="">请先创建产品</option>';
  if (state.data.products.some((product) => product.id === current)) select.value = current;
}

function renderCapacity() {
  const product = state.data.products.find((item) => item.id === $("#capacity-product").value);
  if (!product) {
    $("#capacity-units").textContent = "0";
    $("#capacity-metrics").innerHTML = "";
    $("#capacity-note").textContent = "创建产品并填写制作耗时后即可测算。";
    return;
  }
  const from = new Date(`${$("#capacity-from").value}T00:00:00`);
  const to = new Date(`${$("#capacity-to").value}T00:00:00`);
  const calendarDays = Math.max(0, Math.floor((to - from) / 86400000) + 1);
  const workDays = calendarDays * Math.min(7, Math.max(1, number($("#capacity-days").value))) / 7;
  const hours = number($("#capacity-hours").value);
  const machines = Math.max(1, number($("#capacity-machines").value));
  const utilization = Math.min(1, Math.max(0, number($("#capacity-utilization").value) / 100));
  const availableMinutes = workDays * hours * 60 * utilization;
  const manualTime = number(product.manualMinutes);
  const machineTime = number(product.machineMinutes);
  const manualCapacity = manualTime > 0 ? availableMinutes / manualTime : Infinity;
  const machineCapacity = machineTime > 0 ? availableMinutes * machines / machineTime : Infinity;
  const rawCapacity = Math.min(manualCapacity, machineCapacity);
  const units = Number.isFinite(rawCapacity) ? Math.max(0, Math.floor(rawCapacity)) : 0;
  const revenue = units * number(product.salePrice);
  const productionCost = units * productUnitCost(product);
  const contribution = revenue - productionCost;
  const stats = productSalesStats(product.id);
  const remainingRd = Math.max(0, productRdCost(product) - stats.contribution);
  const afterRd = contribution - remainingRd;
  $("#capacity-units").textContent = shortMoney(units);
  $("#capacity-metrics").innerHTML = [
    ["预计到手收入", money(revenue)], ["预计制作成本", money(productionCost)],
    ["预计经营利润", money(contribution)], ["覆盖剩余研发后", money(afterRd)],
  ].map(([label, value]) => `<div class="metric-item"><span>${label}</span><strong>${value}</strong></div>`).join("");
  const bottleneck = manualCapacity < machineCapacity ? "人工时间" : machineCapacity < manualCapacity ? "设备时间" : "综合耗时";
  $("#capacity-note").textContent = `按约 ${Math.round(workDays * 10) / 10} 个工作日和 ${Math.round(utilization * 100)}% 利用率计算，当前产能瓶颈是${bottleneck}。结果未考虑实际销量上限。`;
}

function openProductDialog(product) {
  $("#product-form").reset();
  $("#product-id").value = product?.id || "";
  $("#product-dialog-title").textContent = product ? "编辑产品" : "新建产品";
  $("#product-name").value = product?.name || "";
  $("#product-sku").value = product?.sku || "";
  $("#product-price").value = product?.salePrice ?? "";
  $("#product-manual-time").value = product?.manualMinutes ?? 0;
  $("#product-machine-time").value = product?.machineMinutes ?? 0;
  $("#product-amortization").value = product?.amortizationUnits ?? 100;
  $("#rd-items").innerHTML = "";
  $("#material-items").innerHTML = "";
  (product?.rdItems || []).forEach(addRdRow);
  (product?.materials || []).forEach(addMaterialRow);
  updateProductFormTotals();
  $("#product-dialog").showModal();
}

function addRdRow(item = {}) {
  const row = $("#rd-item-template").content.firstElementChild.cloneNode(true);
  row.dataset.id = item.id || makeId();
  row.querySelector('[data-field="name"]').value = item.name || "";
  row.querySelector('[data-field="quantity"]').value = item.quantity ?? 1;
  row.querySelector('[data-field="unit"]').value = item.unit || "";
  row.querySelector('[data-field="unitPrice"]').value = item.unitPrice ?? "";
  row.querySelector('[data-field="date"]').value = item.date || toDateInput(new Date());
  $("#rd-items").append(row);
  updateCostRow(row);
}

function addMaterialRow(item = {}) {
  const row = $("#material-item-template").content.firstElementChild.cloneNode(true);
  row.dataset.id = item.id || makeId();
  ["name", "mode", "packPrice", "packAmount", "unit", "usage"].forEach((field) => {
    const input = row.querySelector(`[data-field="${field}"]`);
    if (input) input.value = item[field] ?? (field === "mode" ? "direct" : input.value);
  });
  $("#material-items").append(row);
  updateMaterialMode(row);
  updateCostRow(row);
}

function readRows(container, fields) {
  return $$(":scope > div", container).map((row) => {
    const result = { id: row.dataset.id || makeId() };
    fields.forEach((field) => {
      const value = row.querySelector(`[data-field="${field}"]`)?.value ?? "";
      result[field] = ["quantity", "unitPrice", "packPrice", "packAmount", "usage"].includes(field) ? number(value) : value.trim();
    });
    return result;
  });
}

function updateMaterialMode(row) {
  const mode = row.querySelector('[data-field="mode"]').value;
  const amount = row.querySelector('[data-field="packAmount"]');
  const unit = row.querySelector('[data-field="unit"]');
  const usage = row.querySelector('[data-field="usage"]');
  amount.placeholder = mode === "yield" ? "可制作件数" : mode === "usage" ? "整包总量" : "无需填写";
  amount.disabled = mode === "direct";
  unit.disabled = false;
  unit.placeholder = mode === "direct" ? "单位，如个" : "购买单位";
  usage.disabled = mode !== "usage";
}

function updateCostRow(row) {
  const total = row.querySelector("[data-total]");
  if (row.classList.contains("cost-row--rd")) {
    total.textContent = money(number(row.querySelector('[data-field="quantity"]').value) * number(row.querySelector('[data-field="unitPrice"]').value));
  } else {
    const item = readRows({ querySelectorAll: () => [row] }, ["mode", "packPrice", "packAmount", "usage"])[0];
    total.textContent = `${money(materialUnitCost(item))}/件`;
  }
}

function updateProductFormTotals() {
  $$(".cost-row", $("#product-form")).forEach(updateCostRow);
  const rdItems = readRows($("#rd-items"), ["quantity", "unitPrice"]);
  const materials = readRows($("#material-items"), ["mode", "packPrice", "packAmount", "usage"]);
  const rd = rdItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  const cost = materials.reduce((sum, item) => sum + materialUnitCost(item), 0);
  $("#product-rd-total").textContent = money(rd);
  $("#product-unit-cost").textContent = money(cost);
  $("#product-unit-profit").textContent = money(number($("#product-price").value) - cost);
}

function saveProduct(event) {
  event.preventDefault();
  const id = $("#product-id").value || makeId();
  const existing = state.data.products.find((product) => product.id === id);
  const now = new Date().toISOString();
  const product = {
    id,
    name: $("#product-name").value.trim(),
    sku: $("#product-sku").value.trim(),
    salePrice: number($("#product-price").value),
    manualMinutes: number($("#product-manual-time").value),
    machineMinutes: number($("#product-machine-time").value),
    amortizationUnits: Math.max(1, number($("#product-amortization").value)),
    rdItems: readRows($("#rd-items"), ["name", "quantity", "unit", "unitPrice", "date"]),
    materials: readRows($("#material-items"), ["name", "mode", "packPrice", "packAmount", "unit", "usage"]),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  if (existing) state.data.products.splice(state.data.products.indexOf(existing), 1, product);
  else state.data.products.push(product);
  $("#product-dialog").close();
  renderAll();
  persistData(existing ? "产品已更新" : "产品已创建");
}

function deleteProduct(id) {
  const product = state.data.products.find((item) => item.id === id);
  if (!product || !confirm(`确定删除“${product.name}”吗？历史订单会保留当时的名称和成本。`)) return;
  state.data.products = state.data.products.filter((item) => item.id !== id);
  renderAll();
  persistData("产品已删除");
}

function openOrderDialog(order) {
  if (!state.data.products.length && !order) {
    toast("请先创建一个产品。");
    switchView("products");
    return;
  }
  $("#order-form").reset();
  $("#order-id").value = order?.id || "";
  $("#order-dialog-title").textContent = order ? "编辑订单" : "新增订单";
  $("#order-source").value = order?.source || sourceLabels[0];
  $("#order-number").value = order?.orderNumber || "";
  $("#order-date").value = order?.orderDate || toDateInput(new Date());
  $("#order-recipient").value = order?.recipient || "";
  $("#order-status").value = order?.status || "placed";
  $("#order-cost-incurred").checked = order?.costIncurred ?? true;
  $("#order-received").value = order?.actualReceived ?? "";
  $("#order-refund").value = order?.refundAmount ?? 0;
  $("#order-shipping").value = order?.shippingCost ?? 0;
  $("#order-other-cost").value = order?.otherCost ?? 0;
  $("#order-note").value = order?.note || "";
  $("#order-form-message").textContent = "";
  $("#order-items").innerHTML = "";
  (order?.items || []).forEach(addOrderRow);
  if (!order?.items?.length) addOrderRow();
  updateOrderFormTotals(true);
  $("#order-dialog").showModal();
}

function addOrderRow(item = {}) {
  const row = $("#order-item-template").content.firstElementChild.cloneNode(true);
  row.dataset.id = item.id || makeId();
  row.dataset.costSnapshot = item.unitCostSnapshot ?? "";
  const select = row.querySelector('[data-field="productId"]');
  const missingProduct = item.productId && !state.data.products.some((product) => product.id === item.productId)
    ? `<option value="${item.productId}">${escapeHtml(item.productName || "已删除产品")}（已删除）</option>`
    : "";
  select.innerHTML = missingProduct + state.data.products.map((product) => `<option value="${product.id}">${escapeHtml(product.name)}</option>`).join("");
  select.value = item.productId || state.data.products[0]?.id || "";
  row.querySelector('[data-field="quantity"]').value = item.quantity ?? 1;
  const product = state.data.products.find((entry) => entry.id === select.value);
  row.querySelector('[data-field="unitPrice"]').value = item.unitPrice ?? product?.salePrice ?? 0;
  $("#order-items").append(row);
  updateOrderRow(row, Boolean(item.id));
}

function updateOrderRow(row, preserveSnapshot = false) {
  const product = state.data.products.find((item) => item.id === row.querySelector('[data-field="productId"]').value);
  if (!preserveSnapshot || row.dataset.snapshotProduct !== product?.id) {
    if (!row.dataset.costSnapshot) row.dataset.costSnapshot = productUnitCost(product || {});
  }
  row.dataset.snapshotProduct = product?.id || "";
  const total = number(row.querySelector('[data-field="quantity"]').value) * number(row.querySelector('[data-field="unitPrice"]').value);
  row.querySelector("[data-total]").textContent = money(total);
}

function updateOrderFormTotals(setReceived = false) {
  const rows = $$(".order-row", $("#order-items"));
  rows.forEach((row) => updateOrderRow(row, true));
  const gross = rows.reduce((sum, row) => sum + number(row.querySelector('[data-field="quantity"]').value) * number(row.querySelector('[data-field="unitPrice"]').value), 0);
  if (setReceived && !$("#order-received").value) $("#order-received").value = gross.toFixed(2);
  const cost = $("#order-cost-incurred").checked
    ? rows.reduce((sum, row) => sum + number(row.querySelector('[data-field="quantity"]').value) * number(row.dataset.costSnapshot), 0)
    : 0;
  const profit = number($("#order-received").value) - cost - number($("#order-shipping").value) - number($("#order-other-cost").value);
  $("#order-gross-total").textContent = money(gross);
  $("#order-cost-total").textContent = money(cost);
  $("#order-profit-total").textContent = money(profit);
}

function saveOrder(event) {
  event.preventDefault();
  const id = $("#order-id").value || makeId();
  const existing = state.data.orders.find((order) => order.id === id);
  const source = $("#order-source").value;
  const orderNumber = $("#order-number").value.trim();
  const duplicate = state.data.orders.find((order) => order.id !== id && order.source === source && order.orderNumber.toLowerCase() === orderNumber.toLowerCase());
  if (duplicate) {
    $("#order-form-message").textContent = "这个来源下已经存在相同订单号。";
    return;
  }
  const items = $$(".order-row", $("#order-items")).map((row) => {
    const productId = row.querySelector('[data-field="productId"]').value;
    const product = state.data.products.find((item) => item.id === productId);
    const oldLine = existing?.items?.find((item) => item.id === row.dataset.id);
    const sameProduct = oldLine?.productId === productId;
    return {
      id: row.dataset.id || makeId(), productId,
      productName: product?.name || oldLine?.productName || "已删除产品",
      quantity: Math.max(1, number(row.querySelector('[data-field="quantity"]').value)),
      unitPrice: number(row.querySelector('[data-field="unitPrice"]').value),
      unitCostSnapshot: sameProduct ? number(oldLine.unitCostSnapshot) : productUnitCost(product || {}),
    };
  });
  if (!items.length) {
    $("#order-form-message").textContent = "订单至少需要一个产品。";
    return;
  }
  const now = new Date().toISOString();
  const order = {
    id, source, orderNumber, orderDate: $("#order-date").value,
    recipient: $("#order-recipient").value.trim(), status: $("#order-status").value,
    costIncurred: $("#order-cost-incurred").checked,
    actualReceived: number($("#order-received").value), refundAmount: number($("#order-refund").value),
    shippingCost: number($("#order-shipping").value), otherCost: number($("#order-other-cost").value),
    note: $("#order-note").value.trim(), items,
    createdAt: existing?.createdAt || now, updatedAt: now,
  };
  if (existing) state.data.orders.splice(state.data.orders.indexOf(existing), 1, order);
  else state.data.orders.push(order);
  $("#order-dialog").close();
  renderAll();
  persistData(existing ? "订单已更新" : "订单已新增");
}

function deleteOrder(id) {
  const order = state.data.orders.find((item) => item.id === id);
  if (!order || !confirm(`确定删除订单 ${order.orderNumber} 吗？`)) return;
  state.data.orders = state.data.orders.filter((item) => item.id !== id);
  renderAll();
  persistData("订单已删除");
}

function downloadText(filename, content) {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportData() {
  downloadText(`xrsz-backup-${toDateInput(new Date())}.json`, JSON.stringify(state.data, null, 2));
  toast("备份文件已导出");
}

async function importData(file) {
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || !Array.isArray(parsed.products) || !Array.isArray(parsed.orders)) throw new Error("文件格式不正确。");
    if (!confirm("导入会覆盖当前产品和订单数据，确定继续吗？")) return;
    const revision = state.data.revision;
    state.data = normalizeData(parsed);
    state.data.revision = revision;
    renderAll();
    $("#backup-dialog").close();
    persistData("备份已导入");
  } catch (error) {
    toast(error.message || "无法读取备份文件");
  } finally {
    $("#import-data").value = "";
  }
}

function bindEvents() {
  $$(".nav-item").forEach((button) => button.addEventListener("click", () => switchView(button.dataset.view)));
  $("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = $("#login-message");
    message.textContent = "";
    const submit = event.submitter;
    submit.disabled = true;
    try {
      const payload = await apiRequest("POST", { username: $("#login-username").value.trim(), password: $("#login-password").value });
      await enterCloudMode(payload.data);
    } catch (error) {
      message.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
  $("#demo-login").addEventListener("click", () => enterLocalMode({ demo: true }));
  $("#logout-button").addEventListener("click", async () => {
    if (!state.localMode) { try { await apiRequest("DELETE"); } catch {} }
    state.localMode = false;
    state.demoMode = false;
    state.storageKey = null;
    state.data = createEmptyData();
    showLogin();
  });
  $("#backup-button").addEventListener("click", () => $("#backup-dialog").showModal());
  $("#local-backup-button").addEventListener("click", exportData);
  $("#export-data").addEventListener("click", exportData);
  $("#import-data").addEventListener("change", (event) => importData(event.target.files[0]));
  $$(".dialog-close").forEach((button) => button.addEventListener("click", () => button.closest("dialog").close()));

  $("#overview-this-month").addEventListener("click", () => {
    $("#overview-from").value = startOfMonth(); $("#overview-to").value = endOfMonth(); renderOverview();
  });
  ["#overview-from", "#overview-to"].forEach((selector) => $(selector).addEventListener("change", renderOverview));
  $("#add-product-button").addEventListener("click", () => openProductDialog());
  $("#product-form").addEventListener("submit", saveProduct);
  $("#add-rd-item").addEventListener("click", () => { addRdRow(); updateProductFormTotals(); });
  $("#add-material-item").addEventListener("click", () => { addMaterialRow(); updateProductFormTotals(); });
  $("#product-form").addEventListener("input", (event) => {
    const row = event.target.closest(".cost-row");
    if (row) updateCostRow(row);
    updateProductFormTotals();
  });
  $("#product-form").addEventListener("change", (event) => {
    const row = event.target.closest(".cost-row--material");
    if (row && event.target.dataset.field === "mode") updateMaterialMode(row);
    updateProductFormTotals();
  });
  $("#product-form").addEventListener("click", (event) => {
    if (!event.target.classList.contains("row-remove")) return;
    event.target.closest(".cost-row").remove(); updateProductFormTotals();
  });
  $("#products-list").addEventListener("click", (event) => {
    const editId = event.target.dataset.editProduct;
    const deleteId = event.target.dataset.deleteProduct;
    if (editId) openProductDialog(state.data.products.find((product) => product.id === editId));
    if (deleteId) deleteProduct(deleteId);
  });

  $("#add-order-button").addEventListener("click", () => openOrderDialog());
  $("#order-form").addEventListener("submit", saveOrder);
  $("#add-order-line").addEventListener("click", () => { addOrderRow(); updateOrderFormTotals(true); });
  $("#order-form").addEventListener("input", () => updateOrderFormTotals(false));
  $("#order-form").addEventListener("change", (event) => {
    const row = event.target.closest(".order-row");
    if (row && event.target.dataset.field === "productId") {
      const product = state.data.products.find((item) => item.id === event.target.value);
      row.querySelector('[data-field="unitPrice"]').value = product?.salePrice ?? 0;
      row.dataset.costSnapshot = productUnitCost(product || {});
      row.dataset.snapshotProduct = product?.id || "";
    }
    updateOrderFormTotals(false);
  });
  $("#order-form").addEventListener("click", (event) => {
    if (!event.target.classList.contains("row-remove")) return;
    event.target.closest(".order-row").remove(); updateOrderFormTotals(false);
  });
  $("#orders-table").addEventListener("click", (event) => {
    const editId = event.target.dataset.editOrder;
    const deleteId = event.target.dataset.deleteOrder;
    if (editId) openOrderDialog(state.data.orders.find((order) => order.id === editId));
    if (deleteId) deleteOrder(deleteId);
  });
  ["#order-search", "#order-source-filter", "#order-status-filter"].forEach((selector) => $(selector).addEventListener("input", renderOrders));
  ["#capacity-product", "#capacity-from", "#capacity-to", "#capacity-hours", "#capacity-days", "#capacity-machines", "#capacity-utilization"].forEach((selector) => $(selector).addEventListener("input", renderCapacity));
}

if (isLocalHost()) $("#demo-login").hidden = false;
bindEvents();
loadSession();
