"use strict";
(() => {
  const $ = selector => document.querySelector(selector);
  const list = $("#list"), query = $("#query"), tail = $("#tail"), pinned = $("#pinned");
  const esc = value => String(value).replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const icon = name => '<svg aria-hidden="true"><use href="#' + name + '"/></svg>';
  const dot = '<span class="dot">·</span>';
  const norm = text => text.normalize("NFKC").toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
  const statusLabel = { supported: "特定条件下有实证支持", historical: "历史观点", disputed: "存在争议",
    refuted: "已被反驳", contextual: "依语境理解", untested: "尚待检验" };
  const access = { abstract: "摘要", full: "全文", metadata: "书目信息", excerpt: "节选" };
  const titles = { feed: "漫游", deck: "卡片", gallery: "图集", recent: "最近读过", saved: "我的收藏", search: "搜索", related: "换个视角" };
  const pager = $("#pager");
  const viewer = $("#viewer"), canvas = $("#canvas"), photo = $("#photo");
  const galleryIds = () => feed.ids.filter(id => cards.get(id).preview);
  const key = "itsyouke.bility.v1";
  const cache = new Map(), stack = [];
  let cards, catalog, local, index, view, feed, deckView, lastTab = "recent", allIds, state = {};
  let top = 0, frame, timer, toastTimer, ticket = 0, painted = false, blocked = false;
  const makeView = (mode, props = {}) => ({
    mode, open: new Set(), refs: new Set(), notes: new Set(), ids: [], anchor: null, limit: 14, ...props
  });
  const active = () => view.mode === "search" ? view.scope : view.mode;
  const historyIds = type => Object.keys(state[type]).filter(id => cards.has(id))
    .sort((a, b) => state[type][b] - state[type][a]);

  function toast(message, undo) {
    const el = $("#toast");
    clearTimeout(toastTimer);
    el.textContent = message;
    if (undo) {
      const b = document.createElement("button");
      b.textContent = "撤销";
      b.onclick = () => { el.textContent = ""; undo(); };
      el.append(b);
    }
    toastTimer = setTimeout(() => el.textContent = "", undo ? 4000 : 2200);
  }

  // The trial bundle is generated locally and excluded from the public site.
  async function json(path) {
    const response = await fetch("./data/" + path, { cache: "no-cache" });
    if (!response.ok) throw new Error("读取数据失败 " + response.status);
    return response.json();
  }

  async function loadCatalog() {
    const disk = location.protocol === "file:";
    if (!window.BILITY_LOCAL && !disk) {
      const published = await json("catalog.json");
      const host = location.hostname;
      if (published.count || !/^(localhost|127\.|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\])/.test(host)) return published;
    }
    if (!window.BILITY_LOCAL) {
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "./local-data.js";
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      });
    }
    local = window.BILITY_LOCAL;
    return local.catalog;
  }

  function entry(id) {
    if (local) return Promise.resolve(local.entries[id]);
    if (!cache.has(id)) {
      cache.set(id, json(cards.get(id).file).catch(error => { cache.delete(id); throw error; }));
    }
    return cache.get(id);
  }

  function nextRound(previous) {
    const pool = [...allIds];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    if (previous && pool.length > 1 && pool[0] === previous) {
      const j = 1 + Math.floor(Math.random() * (pool.length - 1));
      [pool[0], pool[j]] = [pool[j], pool[0]];
    }
    return pool;
  }

  function save() {
    if (!feed || blocked) return;
    try { localStorage.setItem(key, JSON.stringify(state)); }
    catch {
      blocked = true;
      toast("当前浏览器无法保存记录，本次阅读仍可继续");
    }
  }

  // Anchor the current article, not a page pixel count that changes when other articles expand.
  function remember() {
    if (!painted || !list.children.length) return;
    if (view.mode === "deck") return;
    const current = list.children[0].getBoundingClientRect().top >= top
      ? list.firstElementChild : [...list.children].find(el => el.getBoundingClientRect().bottom > top + 1);
    if (!current) return;
    const rect = current.getBoundingClientRect();
    view.anchor = { id: current.dataset.id, offset: rect.top - top };
  }

  function restore(v) {
    const el = v.anchor && document.getElementById(v.anchor.id);
    if (el) window.scrollBy(0, el.getBoundingClientRect().top - top - v.anchor.offset);
    else window.scrollTo(0, 0);
    updatePin();
  }

  function updatePin() {
    const current = [...list.querySelectorAll(".open")].find(el => {
      const rect = el.getBoundingClientRect();
      return rect.bottom > top + 65 && el.querySelector(".heading").getBoundingClientRect().bottom <= top;
    });
    pinned.hidden = !current;
    if (!current) { pinned.dataset.id = ""; return; }
    if (pinned.dataset.id !== current.id) {
      pinned.dataset.id = current.id;
      pinned.innerHTML = heading(cards.get(current.id), true);
    }
    pinned.style.transform = "translateY(" + Math.min(0, current.getBoundingClientRect().bottom - top - 106) + "px)";
  }

  function scrollUpdate() {
    if (!painted) return;
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; updatePin(); });
    clearTimeout(timer);
    timer = setTimeout(() => { remember(); if (view === feed) save(); }, 180);
  }

  function sizeBar() {
    top = $("header").offsetHeight;
    document.documentElement.style.setProperty("--top", top + "px");
  }

  function showHeader() {
    const searching = view.mode === "search", related = view.mode === "related";
    const section = active();
    $("#nav").hidden = searching || related;
    $("#subnav").hidden = !["recent", "saved"].includes(section) || searching;
    $("#back").hidden = !related;
    $("#search").hidden = !searching;
    if (related) $("#back span").textContent = view.parentTitle ? "返回「" + view.parentTitle + "」" : view.returnLabel;
    if (searching) {
      query.value = view.query;
      query.placeholder = section === "feed" ? "搜索名称、学者或正文" : "搜索" + titles[section];
    }
    document.title = titles[view.mode] + " · Bility";
    const label = section === "feed" ? "全部条目" : titles[section];
    $('[data-action="search"]').setAttribute("aria-label", "搜索" + label);
    for (const b of document.querySelectorAll("#nav button, #subnav button")) {
      const which = b.dataset.action;
      if (which === section || (which === "traces" && ["saved", "recent"].includes(section))) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
    pinned.hidden = true;
    pinned.dataset.id = "";
    sizeBar();
  }

  function highlighted(text) {
    if (!view.query?.trim()) return esc(text);
    const q = view.query.trim().toLowerCase();
    const start = text.toLowerCase().indexOf(q);
    return start < 0 ? esc(text) : esc(text.slice(0, start)) + "<mark>" + esc(text.slice(start, start + q.length)) + "</mark>" + esc(text.slice(start + q.length));
  }

  function bookmarkButton(c) {
    const saved = !!state.saved[c.id];
    return `<button class="icon end bookmark" data-action="bookmark" aria-pressed="${saved}" aria-label="${saved ? "取消收藏" : "收藏"}${esc(c.title)}">${icon("bookmark")}</button>`;
  }

  function heading(c, compact = false) {
    const action = compact ? "collapse" : "toggle";
    const title = compact ? esc(c.title) : highlighted(c.title);
    const english = c.originalTitle ? ' <em lang="en">' + highlighted(c.originalTitle) + "</em>" : "";
    return `<div class="heading">
      <h2><button class="name" data-action="${action}" aria-controls="body-${c.id}" aria-expanded="${view.open.has(c.id)}"><span>${title}</span>${english}</button></h2>
      ${bookmarkButton(c)}
    </div>`;
  }

  function asset(id, img) {
    const file = local?.images?.[id + "/" + img.src];
    if (file?.src) return file;
    const variant = catalog.images?.[img.src];
    if (!file && variant) return { ...variant, src: "./data/" + img.src, small: "./data/" + variant.small };
    return { src: file || "./data/" + img.src };
  }

  function artwork(id, img, cover = false, tile = false) {
    const { width, height, src, small } = asset(id, img);
    const size = width && height ? ' width="' + width + '" height="' + height + '"' : "";
    const tag = '<img ' + (cover ? 'fetchpriority="high"' : 'loading="lazy"') +
      ' decoding="async"' + size + ' src="' + esc(small || src) + '" alt="' + esc(img.alt) + '">';
    if (tile) return tag;
    return `<figure class="${cover ? "cover" : "illustration"}">
      <button class="art" data-action="picture" data-file="${esc(img.src)}" aria-label="查看大图，${esc(img.alt)}">
        ${tag}
      </button>
      <figcaption>
        ${cover ? "" : '<span class="caption">' + highlighted(img.caption) + '</span>'}
        <span class="credit">${esc(img.credit)}</span>
        <button data-action="picture" data-file="${esc(img.src)}" class="enlarge" aria-label="查看大图">${icon("expand")}</button>
      </figcaption>
    </figure>`;
  }

  function tile(id) {
    const c = cards.get(id);
    return `<button class="tile" data-id="${id}" id="${id}" data-action="read">
      ${artwork(id, c.preview, false, true)}
      <span>${highlighted(c.title)}${c.imageCount > 1 ? '<small>' + c.imageCount + ' 图</small>' : ''}</span>
      <small>${esc(c.disciplines[0])}${dot}<span class="byline">${esc(c.preview.credit.replace("Bility · ", ""))}</span></small>
    </button>`;
  }

  // Keep results and puzzle solutions in their original sections.
  const revealInBody = new Set(["b000001", "b000004", "b000012", "b000018", "b000022", "b000023", "b000027"]);
  function slide(id, n) {
    const c = cards.get(id);
    const illustrated = c.preview && !revealInBody.has(id);
    const warning = c.caution ? '<span class="warning">' + esc(statusLabel[c.evidenceStatus]) + '</span>' : '';
    return `<section class="page" id="${id}" data-id="${id}" aria-label="第 ${n+1} 张，${esc(c.title)}">
      <div class="sheet ${illustrated ? "pictured" : "prose"}">
        <div class="kicker"><span>${esc(c.disciplines[0])}${c.minutes ? dot + "约 " + c.minutes + " 分钟" : ""}</span>${bookmarkButton(c)}</div>
        <h2><button data-action="read">${esc(c.title)}${c.originalTitle ? '<em lang="en">' + esc(c.originalTitle) + '</em>' : ""}</button></h2>
        ${illustrated ? artwork(id, c.preview) : '<div class="ornament" aria-hidden="true"></div>'}
        <div class="excerpt">${warning}<p>${esc(c.intro.text)}</p></div>
        <button class="read-on" data-action="read">阅读全文 ${icon("arrow")}</button>
      </div>
    </section>`;
  }

  // Keep just one card mounted. The next card is created only after release and exit.
  let drag, turning = false, wheelTime = 0, wheelDistance = 0, wheelUsed = false;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  function renderDeck(v) {
    const n = v.position, last = n === v.ids.length - 1;
    list.innerHTML = slide(v.ids[n], n);
    list.scrollTop = 0;
    $("#position").textContent = String(n + 1).padStart(2, "0") + " / " + v.ids.length;
    $(".track span").style.width = (n + 1) / v.ids.length * 100 + "%";
    $("#swipe-hint").hidden = n !== 0 || last;
    pager.querySelector('[data-action="prev"]').disabled = !n;
    pager.querySelector('[data-action="next"]').hidden = last;
    pager.querySelector('[data-action="again"]').hidden = !last;
    window.scrollTo(0, 0);
    painted = true;
  }

  async function animatePage(page, frames, duration, easing) {
    if (!reduced.matches && page.animate) {
      const motion = page.animate(frames, { duration, easing, fill: "forwards" });
      await motion.finished.catch(() => {});
      motion.cancel();
    }
  }

  async function turn(direction, again = false) {
    if (view !== deckView || turning || drag || !list.firstElementChild) return;
    const page = list.firstElementChild, serial = ticket;
    const next = view.position + direction;
    const start = page.style.transform || "none";
    turning = true;
    try {
      if (!direction || (!again && !view.ids[next])) {
        if (start !== "none") {
          await animatePage(page, [{transform: start}, {transform: "none"}], 270, "cubic-bezier(.18,1.38,.32,1)");
          page.style.transform = "";
        }
        return;
      }
      await animatePage(page, [
        { transform: start, opacity: 1 },
        { transform: `translate3d(8%,${-104 * direction}%,0) rotate(${direction * 10}deg) scale(.9)`, opacity: 0 }
      ], 185, "cubic-bezier(.38,.02,.74,.48)");
      if (ticket !== serial) return;
      if (again) view.ids = nextRound(view.ids.at(-1));
      view.position = again ? 0 : next;
      renderDeck(view);
      await animatePage(list.firstElementChild, [
        { transform: `translateY(${direction * 9}%) scale(.83) rotate(${-direction * 4}deg)`, opacity: 0 },
        { transform: `translateY(${-direction * .7}%) scale(1.012) rotate(${direction * .35}deg)`, opacity: 1, offset: .76 },
        { transform: "none", opacity: 1 }
      ], 310, "cubic-bezier(.18,.72,.32,1)");
    } finally {
      if (ticket === serial) turning = false;
    }
  }

  list.addEventListener("dragstart", e => { if (view === deckView) e.preventDefault(); });
  list.addEventListener("pointerdown", e => {
    if (!deckView || view !== deckView || turning || !allIds.length) return;
    if (!e.isPrimary) { cancelDrag(); return; }
    if (e.button !== 0) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp, scroll: list.scrollTop };
  });
  list.addEventListener("pointermove", e => {
    if (drag?.id !== e.pointerId) return;
    const dy = e.clientY - drag.y;
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.x, dy) < 8) return;
      if (Math.abs(e.clientX - drag.x) > Math.abs(dy)) { drag = null; return; }
      drag.moved = true;
      list.setPointerCapture(e.pointerId);
      // Allow large fonts to scroll inside an oversized card before turning it.
      drag.scrolling = dy > 0 ? drag.scroll > 1 : drag.scroll + list.clientHeight < list.scrollHeight - 1;
    }
    if (drag.scrolling) { list.scrollTop = drag.scroll - dy; return; }
    const canTurn = view.ids[view.position - Math.sign(dy)];
    const distance = dy / (1 + Math.abs(dy) / (list.clientHeight * (canTurn ? .62 : .07)));
    const t = distance / list.clientHeight;
    if (!reduced.matches) list.firstElementChild.style.transform =
      `translateY(${distance}px) rotate(${-t * 9}deg) scale(${1 - .19 * Math.abs(t)})`;
  });
  function cancelDrag() {
    const moved = drag?.moved;
    drag = null;
    if (moved) turn(0);
  }
  list.addEventListener("pointercancel", cancelDrag);
  // A touch starting on a child releases its implicit capture when the list takes over.
  list.addEventListener("lostpointercapture", e => {
    if (e.target === list && drag?.id === e.pointerId) cancelDrag();
  });
  list.addEventListener("pointerup", e => {
    if (drag?.id !== e.pointerId) return;
    const start = drag;
    drag = null;
    if (!start.moved || start.scrolling) return;
    const dy = start.y - e.clientY, distance = Math.abs(dy);
    const flick = distance >= 40 && distance / Math.max(1, e.timeStamp - start.time) > .65;
    const committed = distance >= Math.min(100, list.clientHeight * .16) || flick;
    turn(committed ? Math.sign(dy) : 0);
  });
  list.addEventListener("wheel", e => {
    if (view !== deckView || e.ctrlKey || !e.deltaY || !allIds.length) return;
    if (e.deltaY > 0 ? list.scrollTop + list.clientHeight < list.scrollHeight - 1 : list.scrollTop > 1) return;
    e.preventDefault();
    if (e.timeStamp - wheelTime > 180 || wheelDistance * e.deltaY < 0) {
      wheelDistance = 0;
      wheelUsed = false;
    }
    wheelTime = e.timeStamp;
    wheelDistance += e.deltaY * (e.deltaMode ? 32 : 1);
    if (wheelUsed || Math.abs(wheelDistance) < 35) return;
    wheelUsed = true;
    turn(Math.sign(wheelDistance));
  }, { passive: false });

  function card(id) {
    const c = cards.get(id), open = view.open.has(id);
    // Only show an early preview for selected landscapes, never a puzzle's solution.
    const lead = view === feed && id === feed.ids[0] && c.preview && ["b000029","b000035","b000036","b000031"].includes(id);
    const author = c.people.length ? dot + highlighted(c.people[0].name) + (c.people.length > 1 ? " 等" : "") : "";
    const warning = c.caution ? '<span class="warning">' + esc(statusLabel[c.evidenceStatus]) + "</span>" : "";
    const count = c.imageCount && !lead ? '<span class="count">' + icon("picture") + c.imageCount + '</span>' : "";
    return `<article id="${id}" data-id="${id}" class="${lead ? "lead " : ""}${open ? "open" : ""}">
      ${heading(c)}
      <div class="meta">${highlighted(c.disciplines[0])}${author}${c.minutes ? dot + "约 " + c.minutes + " 分钟" : ""}${count}${warning}</div>
      ${lead ? artwork(id, c.preview, true) : ""}
      <button class="intro" data-action="toggle" aria-expanded="${open}" aria-controls="body-${id}">${highlighted(c.intro.text)}<span class="more">阅读全文 ${icon("arrow")}</span></button>
      <div id="body-${id}" class="body" ${open ? "" : "hidden"}></div>
    </article>`;
  }

  function bibliography(e) {
    const people = (e.people || []).map(p => esc(p.name) + "（" + esc(p.role) + "）").join("、");
    const rows = e.sources.map(s => {
      const citation = esc(s.citation);
      const link = /^https?:\/\//i.test(s.url || "")
        ? `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${citation}${icon("external")}</a>`
        : `<span>${citation}</span>`;
      return `<li>${link}<p>${access[s.access]}${dot}${esc(s.locator)}</p></li>`;
    }).join("");
    return `<div class="sources" id="sources-${e.id}" ${view.refs.has(e.id) ? "" : "hidden"}>
      ${people ? "<p>" + people + "</p>" : ""}<ol>${rows}</ol>
      <p>核对日期${dot}${esc(e.review.checkedOn)}</p>
    </div>`;
  }

  function body(e) {
    const hint = { example: "举例", analogy: "类比", editorial: "编辑推论", view: "观点", finding: "研究发现" };
    const evidence = `<details class="details" ${view.notes.has(e.id) ? "open" : ""}>
      <summary>${esc(e.kind)}${dot}${statusLabel[e.evidence.status]} ${icon("arrow")}</summary>
      <p>${esc(e.evidence.note)}</p>
      <p>引言${dot}${hint[e.intro.type]}　${e.disciplines.map(esc).join("、")}</p>
    </details>`;
    const sections = e.sections.map(s => {
      const paragraphs = s.paragraphs.map((p, i) => {
        const type = ["example", "analogy"].includes(p.type) && p.type !== s.paragraphs[i-1]?.type;
        return '<p class="bodytext">' + (type ? '<span class="label">' + hint[p.type] + '</span>' : "") + highlighted(p.text) + "</p>";
      }).join("");
      const figures = (s.images || []).map(img => artwork(e.id, img)).join("");
      return (s.heading ? "<h3>" + highlighted(s.heading) + "</h3>" : "") + paragraphs + figures;
    }).join("");
    const related = (e.related || []).filter(r => cards.has(r.targetId) && !stack.some(v => v.mode === "related" && v.ids.includes(r.targetId)));
    const links = related.map(r => `<button class="topic" data-action="related" data-target="${r.targetId}">${esc(cards.get(r.targetId).title)} ${icon("arrow")}</button><p>${esc(r.reason)}</p>`).join("");
    return evidence + sections + (links ? '<aside class="related"><h3>换个视角</h3>' + links + '</aside>' : "") +
      `<div class="foot">
        <button class="action source-toggle" data-action="sources" aria-expanded="${view.refs.has(e.id)}" aria-controls="sources-${e.id}">原文出处 ${icon("arrow")}</button>
        <button class="action collapse" data-action="collapse">收起 ${icon("arrow")}</button>
      </div>` + bibliography(e);
  }

  async function openBody(el, markRead = false) {
    const v = view, id = el.id, target = el.querySelector(".body");
    target.hidden = false;
    target.setAttribute("aria-busy", "true");
    try {
      const data = await entry(id);
      if (v !== view || target.hidden || !el.isConnected) return;
      target.innerHTML = body(data);
      if (markRead) {
        state.recent[id] = Date.now();
        save();
      }
    } catch {
      target.innerHTML = '<p class="error">正文加载失败。<button class="action" data-action="retry">重新加载</button></p>';
    } finally {
      target.removeAttribute("aria-busy");
    }
  }

  function toggle(el, expand) {
    const id = el.id;
    const above = el.getBoundingClientRect().top < top;
    el.classList.toggle("open", expand);
    el.querySelectorAll('[data-action="toggle"]').forEach(b => b.setAttribute("aria-expanded", expand));
    if (expand) {
      view.open.add(id);
      openBody(el, true);
      if (above && el.classList.contains("lead")) el.scrollIntoView({ block: "start" });
    } else {
      view.open.delete(id);
      view.refs.delete(id);
      view.notes.delete(id);
      el.querySelector(".body").hidden = true;
      el.querySelector(".body").replaceChildren();
      if (above) el.scrollIntoView({ block: "start" });
      el.querySelector(".name").focus({ preventScroll: true });
    }
    updatePin();
    remember();
    save();
  }

  function emptyState() {
    const msg = view.mode === "search" && view.query.trim()
      ? ["find", "没有找到相关条目", "试试别名、学者或文中的一小段话。", "clear", "清空搜索"]
      : active() === "saved"
      ? ["bookmark", "还没有收藏", "轻触标题旁的书签，留住想再读的文章。", "feed", "去漫游"]
      : active() === "recent"
      ? ["bookmark", "还没有阅读记录", "展开读过的文章会留在这里。", "feed", "去漫游"]
      : ["bookmark", "暂无条目", "这份知识库暂时没有可阅读的内容。"];
    const [symbol, title, text, act, button] = msg;
    tail.innerHTML = `<div class="empty">${icon(symbol)}<h2>${title}</h2><p>${text}</p></div>` +
      (act ? `<button data-action="${act}">${button}</button>` : "");
  }

  const observer = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting) && list.childElementCount < view.ids.length) {
      view.limit += 14;
      append();
    }
  }, { rootMargin: "850px 0px" });

  function append() {
    const from = list.childElementCount;
    const added = view.ids.slice(from, view.limit);
    list.insertAdjacentHTML("beforeend", added.map(active() === "gallery" ? tile : card).join(""));
    observer.disconnect();
    tail.replaceChildren();
    if (!view.ids.length) emptyState();
    else if (list.childElementCount < view.ids.length) observer.observe(tail);
    else if (view === feed) tail.innerHTML = '<button data-action="shuffle">再漫游一轮</button>';
    else if (view.mode === "related") tail.innerHTML = '<button data-action="back">' + (view.parentTitle ? "返回原文" : view.returnLabel) + '</button>';
    return Promise.all(added.filter(id => view.open.has(id)).map(id =>
      openBody(document.getElementById(id), view.mode === "related")));
  }

  async function render() {
    const serial = ++ticket, v = view;
    drag = null;
    turning = false;
    painted = false;
    observer.disconnect();
    list.replaceChildren();
    list.classList.toggle("gallery", active() === "gallery");
    const deck = v.mode === "deck" && allIds.length > 0;
    list.parentElement.classList.toggle("deck", deck);
    pager.hidden = !deck;
    tail.replaceChildren();
    showHeader();
    const notice = $("#notice");
    notice.hidden = true;
    if (deck) return renderDeck(v);
    if (v.mode === "gallery") {
      v.ids = galleryIds();
      notice.textContent = v.ids.length + " 篇文章" + "　·　" + v.ids.reduce((sum, id) => sum + cards.get(id).imageCount, 0) + " 张插图";
      notice.hidden = false;
    }
    if (v.mode === "recent" || v.mode === "saved") v.ids = historyIds(v.mode);
    if (v.mode === "search") {
      const term = norm(v.query);
      $('[data-action="clear"]').hidden = !v.query;
      const ids = v.scope === "feed" ? feed.ids : v.scope === "gallery" ? galleryIds() : historyIds(v.scope);
      if (term) {
        try {
          if (!index) index = local ? Promise.resolve(local.index) :
            Promise.all(catalog.searchFiles.map(json)).then(parts => Object.assign({}, ...parts));
          const data = await index;
          if (serial !== ticket) return;
          const terms = term.split(" ");
          const rank = id => norm(cards.get(id).title) === term ? 0 :
            [cards.get(id).title, cards.get(id).originalTitle || ""].some(s => norm(s).includes(term)) ? 1 : 2;
          v.ids = ids.filter(id => {
            const text = norm(data[id] || "");
            return terms.every(t => text.includes(t));
          }).sort((a, b) => rank(a) - rank(b));
        } catch {
          index = null;
          if (serial === ticket) tail.innerHTML = '<button data-action="refresh">搜索未能加载，点击重试</button>';
          return;
        }
      } else v.ids = ids;
      const scope = v.scope === "feed" ? "全部条目" : titles[v.scope];
      notice.textContent = scope + " · " + v.ids.length + " 篇";
      notice.hidden = false;
    }
    if (v.anchor) v.limit = Math.max(v.limit, v.ids.indexOf(v.anchor.id) + 5);
    await append();
    if (serial !== ticket) return;
    painted = true;
    restore(v);
  }

  function go(next, push = false) {
    remember();
    save();
    if (push) {
      stack.push(view);
      try { history.pushState({ bility: stack.length }, ""); } catch { /* Local documents may lack history. */ }
    } else if (next.mode === "deck" || view.mode === "deck") {
      try { history.replaceState(history.state, "", next.mode === "deck" ? "#cards" : location.href.split("#")[0]); } catch {}
    }
    view = next;
    render();
  }

  function pop() {
    if (!stack.length) return;
    view = stack.pop();
    render();
  }

  function back() {
    if (stack.length && history.state?.bility === stack.length) history.back();
    else pop();
  }

  function bookmark(id) {
    const prev = state.saved[id];
    if (prev) delete state.saved[id];
    else state.saved[id] = Date.now();
    save();
    document.querySelectorAll('[data-id="' + id + '"] .bookmark').forEach(b => {
      b.setAttribute("aria-pressed", !prev);
      b.setAttribute("aria-label", (prev ? "收藏" : "取消收藏") + cards.get(id).title);
    });
    if (prev && active() === "saved") {
      const el = document.getElementById(id);
      const i = view.ids.indexOf(id);
      const nearby = view.ids[i + 1] || view.ids[i - 1];
      const pos = el.getBoundingClientRect().top;
      view.anchor = nearby ? { id: nearby, offset: Math.max(0, pos - top) } : null;
      render();
      toast("已取消收藏", () => {
        state.saved[id] = prev;
        save();
        if (active() === "saved") { remember(); render(); }
      });
    }
  }

  function search() {
    view.query = query.value;
    view.limit = 14;
    view.anchor = null;
    view.open.clear();
    view.refs.clear();
    view.notes.clear();
    render();
  }

  function zoom(event) {
    const rect = photo.getBoundingClientRect();
    const large = !canvas.classList.contains("large");
    const x = event ? (event.clientX - rect.left) / rect.width : .5;
    const y = event ? (event.clientY - rect.top) / rect.height : .5;
    canvas.classList.toggle("large", large);
    const control = viewer.querySelector('[data-action="zoom"]');
    control.textContent = large ? "适应屏幕" : "放大";
    control.setAttribute("aria-pressed", String(large));
    if (large) {
      photo.style.width = Math.max(rect.width * 2.5, canvas.clientWidth) + "px";
      canvas.scrollLeft = photo.offsetWidth * x - canvas.clientWidth / 2;
      canvas.scrollTop = photo.offsetHeight * y - canvas.clientHeight / 2;
    } else photo.style.removeProperty("width");
  }

  async function showPicture(id, file) {
    const data = await entry(id);
    const img = data.sections.flatMap(s => s.images || []).find(i => i.src === file);
    if (!img || viewer.open) return;
    const { src, width, height } = asset(id, img);
    $("#photo-title").textContent = data.title;
    $("#photo-caption").innerHTML = esc(img.caption) + '<span class="credit">' + esc(img.credit) + '</span>';
    photo.alt = img.alt;
    photo.style.aspectRatio = width && height ? width + "/" + height : "auto";
    photo.src = src;
    viewer.showModal();
    $("#photo-caption").scrollTop = 0;
    try { history.pushState({ picture: true, bility: stack.length }, ""); } catch {}
  }

  function closePicture() {
    if (canvas.classList.contains("large")) zoom();
    viewer.close();
    photo.removeAttribute("src");
  }

  function dismiss() {
    if (history.state?.picture) history.back();
    else closePicture();
  }
  viewer.addEventListener("cancel", event => { event.preventDefault(); dismiss(); });
  photo.addEventListener("click", zoom);
  canvas.addEventListener("click", event => { if (event.target === canvas) dismiss(); });

  document.addEventListener("click", event => {
    const button = event.target.closest("[data-action]");
    if (!button || !view || (turning && button.closest(".deck"))) return;
    const act = button.dataset.action;
    const id = button.closest("[data-id]")?.dataset.id;
    const el = id && document.getElementById(id);
    switch (act) {
      case "picture": showPicture(id, button.dataset.file).catch(() => toast("图片未能打开，请重试")); break;
      case "zoom": zoom(); break;
      case "dismiss": dismiss(); break;
      case "deck": if (view !== deckView) go(deckView); break;
      case "prev": turn(-1); break;
      case "next": turn(1); break;
      case "again": turn(1, true); break;
      case "gallery":
        if (view.mode !== "gallery") go(makeView("gallery"));
        else window.scrollTo(0, 0);
        break;
      case "read":
        go(makeView("related", { ids: [id], open: new Set([id]), returnLabel: view.mode === "deck" ? "返回卡片" : "返回图集" }), true);
        break;
      case "feed":
        if (view.mode === "search") { back(); return; }
        if (view !== feed) go(feed);
        else window.scrollTo(0, 0);
        break;
      case "traces":
      case "saved":
      case "recent": {
        const tab = act === "traces" ? lastTab : act;
        lastTab = tab;
        if (view.mode !== tab) go(makeView(tab));
        else window.scrollTo(0, 0);
        break;
      }
      case "bookmark": bookmark(id); break;
      case "toggle": toggle(el, !view.open.has(id)); break;
      case "collapse":
        if (view.mode === "related") back();
        else toggle(el, false);
        break;
      case "retry": openBody(el, true); break;
      case "refresh": render(); break;
      case "sources": {
        const panel = el.querySelector(".sources");
        panel.hidden = !panel.hidden;
        button.setAttribute("aria-expanded", !panel.hidden);
        if (panel.hidden) view.refs.delete(id);
        else {
          view.refs.add(id);
          if (panel.getBoundingClientRect().bottom > innerHeight) {
            window.scrollBy(0, button.getBoundingClientRect().top - top - 64);
          }
        }
        remember();
        save();
        break;
      }
      case "search":
        go(makeView("search", { query: "", scope: view.mode === "deck" ? "feed" : view.mode }), true);
        query.focus({ preventScroll: true });
        break;
      case "clear": query.value = ""; search(); query.focus({ preventScroll: true }); break;
      case "cancel":
      case "back": query.blur(); back(); break;
      case "related": {
        const target = button.dataset.target;
        go(makeView("related", { ids: [target], open: new Set([target]), parentTitle: cards.get(id).title }), true);
        break;
      }
      case "shuffle":
        feed = makeView("feed", { ids: nextRound(feed.ids.at(-1)) });
        go(feed);
        break;
      case "reload": location.reload(); break;
    }
  });
  $("#search").addEventListener("submit", e => { e.preventDefault(); query.blur(); });
  list.addEventListener("toggle", event => {
    if (!event.target.matches(".details")) return;
    const id = event.target.closest("article").id;
    if (event.target.open) view.notes.add(id);
    else view.notes.delete(id);
    save();
  }, true);
  query.addEventListener("input", e => { if (!e.isComposing) search(); });
  query.addEventListener("compositionend", search);
  list.addEventListener("pointerdown", () => query.blur(), { passive: true });
  addEventListener("keydown", e => {
    if (view?.mode === "deck" && !viewer.open && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const step = { ArrowUp: -1, ArrowDown: 1, PageUp: -1, PageDown: 1 }[e.key];
      if (step) { e.preventDefault(); turn(step); }
    }
    if (e.key === "Escape" && !viewer.open && stack.length) { e.preventDefault(); back(); }
  });
  addEventListener("popstate", event => {
    if (viewer.open) closePicture();
    else if (!event.state?.picture) pop();
  });
  addEventListener("hashchange", () => {
    if (!view || stack.length || viewer.open) return;
    if (location.hash === "#cards" && view !== deckView) go(deckView);
    else if (!location.hash && view.mode === "deck") go(feed);
  });
  addEventListener("scroll", scrollUpdate, { passive: true });
  addEventListener("resize", () => { sizeBar(); updatePin(); });
  const flush = () => { remember(); save(); };
  addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });

  async function start() {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    catalog = await loadCatalog();
    cards = new Map(catalog.entries.map(c => [c.id, c]));
    allIds = [...cards.keys()];
    try { state = JSON.parse(localStorage.getItem(key)) || {}; } catch { state = {}; }
    state.saved ||= {};
    state.recent ||= {};
    const ids = nextRound(state.first || state.feed?.ids?.[0]);
    // Order and reading positions belong to this visit, including returns from articles.
    state = { saved: state.saved, recent: state.recent, first: ids[0] };
    feed = makeView("feed", { ids });
    deckView = makeView("deck", { ids, position: 0 });
    view = location.hash === "#cards" ? deckView : feed;
    await render();
    save();
  }
  start().catch(error => {
    console.error(error);
    tail.innerHTML = '<div class="empty"><h2>未能打开知识库</h2><p>请检查本地数据文件是否完整。</p></div><button onclick="location.reload()">重新加载</button>';
  });
})();
