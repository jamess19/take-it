// Ghi chú thực hiện: mỗi việc có thể có nhiều ghi chú có tên (kiểu báo cáo).
// - Trang "Ghi chú" (sidebar, #notes): danh sách mọi ghi chú của mọi việc.
// - Trang soạn lớn (#note/<id>): tab các ghi chú của cùng việc, nút Lưu / Tạo mới,
//   đóng khi còn thay đổi chưa lưu thì hỏi Lưu / Không lưu / Huỷ.
const Notes = (() => {
  const $ = (sel) => document.querySelector(sel);
  const NOTE_HASH = /^#note\/([A-Za-z0-9_-]+)$/;
  // Khung báo cáo, dòng đầu ghi sẵn thời điểm chèn
  const template = (at) =>
    `🕒 ${fmtTime(at)} · ${new Date(at).toLocaleDateString("vi-VN")}\n\n## Mục tiêu\n\n\n## Đã làm\n- \n\n## Vướng mắc\n- \n\n## Bước tiếp theo\n- \n`;

  let notes = Storage.loadNotes();
  let deps = {};            // hàm lấy từ app.js: findTask, liveTasks, toast, escapeHtml, uid, allowed, baseHash
  let current = null;       // ghi chú đang mở: { id, taskId, title, body, createdAt, isNew }
  let openedInApp = false;  // mở bằng nút trong app (có mục lịch sử để Back) hay mở thẳng từ đường dẫn
  let query = "";
  let mode = "edit";        // "view": xem bản định dạng · "edit": sửa chữ Markdown

  // ---------- Dữ liệu ----------
  const live = () => notes.filter((n) => !n.deleted);
  const find = (id) => notes.find((n) => n.id === id);
  const ofTask = (taskId) => live().filter((n) => n.taskId === taskId).sort((a, b) => a.createdAt - b.createdAt);
  const idFromHash = () => (location.hash.match(NOTE_HASH) || [])[1] || null;
  const pad = (n) => String(n).padStart(2, "0");
  const fmtDate = (at) => { const d = new Date(at); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`; };
  const fmtTime = (at) => { const d = new Date(at); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const fmtWhen = (at) => (new Date(at).toDateString() === new Date().toDateString() ? `hôm nay ${fmtTime(at)}` : `${fmtTime(at)} ${fmtDate(at)}`);
  const defaultTitle = (at) => `Ghi chú ${fmtDate(at)}`;
  const words = (text) => (text.match(/\S+/g) || []).length;

  // Lưu xuống máy; các ghi chú truyền vào là ghi chú vừa đổi → cập nhật mốc thời gian và đánh dấu để đồng bộ
  function persist(...changed) {
    for (const n of changed) {
      n.updatedAt = Date.now();
      TaskSync.markNoteDirty(n.id);
    }
    Storage.saveNotes(notes);
  }

  // ---------- Trang soạn ----------
  const dlg = () => $("#note-dialog");
  const titleInput = () => $("#note-name");
  const editor = () => $("#note-editor");
  const preview = () => $("#note-preview");

  // Ghi chú có nội dung mở ở chế độ Xem; trống thì vào thẳng Sửa
  function setMode(next, { focus = false } = {}) {
    mode = next;
    const view = mode === "view";
    preview().hidden = !view;
    editor().hidden = view;
    $("#note-tools").hidden = view;
    closeMenu();
    $("#note-mode").textContent = view ? "✎ Sửa" : "👁 Xem";
    refreshState();
    if (!view && focus) {
      const ed = editor();
      ed.focus({ preventScroll: true });
      ed.setSelectionRange(ed.value.length, ed.value.length);
    }
  }

  // ---------- Giữ đúng chỗ đang đọc khi chuyển Xem ⇄ Sửa ----------
  // Vùng cuộn: khung soạn (máy tính) hoặc cả trang (điện thoại, dạng trang có thanh trên dính)
  const scrollTop = () => (isPage() ? window.scrollY : $("#note-scroll").scrollTop);
  const scrollByPx = (dy) => {
    if (isPage()) window.scrollTo(window.scrollX, window.scrollY + dy);
    else $("#note-scroll").scrollTop += dy;
  };
  const viewTop = () => (isPage() ? $(".note-top").getBoundingClientRect().bottom : $("#note-scroll").getBoundingClientRect().top);
  const viewBottom = () => (isPage() ? window.innerHeight : $("#note-scroll").getBoundingClientRect().bottom);

  // Toạ độ y (so với mép trên ô soạn) của đầu từng dòng, đo bằng bản sao ẩn cùng font/chiều rộng (dòng dài có xuống dòng)
  function lineYs() {
    const ed = editor();
    const cs = getComputedStyle(ed);
    const m = document.createElement("div");
    for (const k of ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "wordSpacing", "tabSize", "paddingTop", "paddingLeft", "paddingRight"]) m.style[k] = cs[k];
    Object.assign(m.style, { position: "absolute", visibility: "hidden", top: "0", left: "-9999px", whiteSpace: "pre-wrap", overflowWrap: "break-word", boxSizing: "border-box", width: `${ed.clientWidth}px` });
    const marks = ed.value.split("\n").map((line) => {
      const mark = document.createElement("span");
      m.append(mark, `${line}\n`);
      return mark;
    });
    document.body.append(m);
    const ys = marks.map((mark) => mark.offsetTop);
    m.remove();
    return ys;
  }
  const lineIndex = (value, line) => value.split("\n").slice(0, line).reduce((n, l) => n + l.length + 1, 0);
  const blocks = () => [...preview().querySelectorAll(":scope > [data-line]")];

  /** Sang Sửa: mở đúng khối đang đọc (khối bấm đúp, hoặc khối đầu tiên còn thấy), con trỏ ở đầu khối đó. */
  function showEdit(block) {
    block ||= blocks().find((b) => b.getBoundingClientRect().bottom > viewTop() + 1);
    const line = block ? Number(block.dataset.line) : null;
    const dy = block ? block.getBoundingClientRect().top - viewTop() : 0;
    setMode("edit");
    const ed = editor();
    const at = line === null ? ed.value.length : lineIndex(ed.value, line);
    ed.focus({ preventScroll: true });
    ed.setSelectionRange(at, at);
    if (line !== null) scrollByPx(ed.getBoundingClientRect().top + (lineYs()[line] || 0) - viewTop() - dy);
  }

  /** Sang Xem: giữ chỗ theo dòng có con trỏ (nếu đang thấy), không thì theo dòng đầu tiên còn thấy. */
  function showView() {
    const ed = editor();
    const ys = lineYs();
    const top = ed.getBoundingClientRect().top;
    const caretLine = ed.value.slice(0, ed.selectionStart).split("\n").length - 1;
    const caretY = top + ys[caretLine];
    const line = caretY >= viewTop() && caretY < viewBottom() ? caretLine
      : Math.max(0, ys.findIndex((y) => top + y >= viewTop()));
    const dy = top + ys[line] - viewTop();
    setMode("view");
    const target = blocks().filter((b) => Number(b.dataset.line) <= line).pop() || blocks()[0];
    if (target) scrollByPx(target.getBoundingClientRect().top - viewTop() - dy);
  }
  const toggleMode = () => (mode === "view" ? showEdit() : showView());

  // Có thay đổi chưa lưu? (ghi chú mới: có gõ gì là tính)
  function edited() {
    if (!current) return false;
    return titleInput().value.trim() !== current.title || editor().value !== current.body;
  }

  function setState(text, kind = "") {
    const el = $("#note-state");
    el.textContent = text;
    el.dataset.state = kind;
  }

  function refreshState() {
    if (!current) return;
    if (edited()) setState("Chưa lưu", "dirty");
    else if (current.isNew) setState("Ghi chú mới", "");
    else setState(`Đã lưu ${fmtWhen(find(current.id)?.updatedAt || Date.now())}`, "saved");
    $("#note-save").disabled = !edited();
    $("#note-tpl-hint").hidden = mode === "view" || editor().value.trim() !== "";
    if (mode === "view") preview().innerHTML = Markdown.render(editor().value);
    else autosize();
  }

  /** Lưu ghi chú đang mở. Trả về true nếu vừa ghi thay đổi, false nếu không có gì để lưu. */
  function saveCurrent() {
    if (!current || !edited()) return false;
    const title = titleInput().value.trim().slice(0, 200) || defaultTitle(current.createdAt);
    const body = editor().value.slice(0, 50000);
    let n = find(current.id);
    if (!n) {
      n = { id: current.id, taskId: current.taskId, title, body, createdAt: current.createdAt, deleted: false };
      notes.push(n);
    } else {
      Object.assign(n, { title, body, deleted: false });
    }
    persist(n);
    current = { ...current, title, body, isNew: false };
    titleInput().value = title;
    renderTabs();
    refreshState();
    deps.onChange();
    return true;
  }

  function discardCurrent() {
    if (!current) return;
    titleInput().value = current.title;
    editor().value = current.body;
    refreshState();
  }

  // Hỏi khi còn thay đổi chưa lưu. Kết quả: "save" | "discard" | "cancel"
  function askUnsaved() {
    if (!edited()) return Promise.resolve("discard");
    const ask = $("#unsaved-dialog");
    const name = titleInput().value.trim() || current.title || "ghi chú mới";
    $("#unsaved-name").textContent = name;
    return new Promise((resolve) => {
      const done = (v) => { ask.onclose = null; ask.close(); resolve(v); };
      $("#unsaved-save").onclick = () => done("save");
      $("#unsaved-discard").onclick = () => done("discard");
      $("#unsaved-cancel").onclick = () => done("cancel");
      ask.oncancel = (e) => { e.preventDefault(); done("cancel"); };
      ask.onclick = (e) => { if (e.target === ask) done("cancel"); }; // bấm ra ngoài = Huỷ
      ask.showModal();
      $("#unsaved-save").focus();
    });
  }

  /** Trước khi rời ghi chú đang mở: hỏi nếu cần. Trả về false nếu người dùng chọn Huỷ (ở lại). */
  async function leaveCurrent() {
    const choice = await askUnsaved();
    if (choice === "cancel") return false;
    if (choice === "save") { if (saveCurrent()) savedJustNow = true; }
    else discardCurrent();
    return true;
  }
  let savedJustNow = false; // vừa chọn "Lưu" ở hộp thoại hỏi → báo sau khi trang đóng

  // Báo "đã lưu" ngay trong trang soạn (toast chung của app bị lớp phủ của trang soạn che mất)
  let flashTimer = null;
  function flashSaved() {
    const el = $("#note-saved-toast");
    const btn = $("#note-save");
    el.hidden = false;
    el.classList.remove("show");
    void el.offsetWidth; // chạy lại hiệu ứng khi bấm lưu liên tiếp
    el.classList.add("show");
    btn.classList.add("is-saved");
    btn.textContent = "✓ Đã lưu";
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      el.classList.remove("show");
      btn.classList.remove("is-saved");
      btn.textContent = "Lưu";
    }, 1600);
  }

  // Nút Lưu: lưu xong về chế độ Xem để đọc lại. ⌘/Ctrl+S thì vẫn ở lại Sửa để gõ tiếp.
  function saveWithFeedback({ toView = false } = {}) {
    if (!saveCurrent()) return;
    flashSaved();
    if (toView && mode === "edit" && editor().value.trim()) showView();
  }

  // Bấm ô việc ở chế độ Xem: đảo [ ]/[x]. Không có thay đổi nào khác chưa lưu → lưu luôn;
  // đang có (vd đổi tên chưa lưu) → chỉ tick, để người dùng tự quyết khi nào lưu
  function toggleTaskBox(index) {
    const dirty = edited();
    editor().value = Markdown.toggleTask(editor().value, index);
    if (!dirty) saveCurrent();
    refreshState();
  }

  // Đổi đường dẫn sang ghi chú khác (giữ 1 mục lịch sử cho cả phiên soạn)
  function goTo(id) {
    const hash = `#note/${id}`;
    if (location.hash === hash) return syncWithHash();
    if (dlg().open) history.replaceState(null, "", hash);
    else history.pushState(null, "", hash);
    syncWithHash();
  }

  let draft = null; // ghi chú mới chưa lưu (chỉ nằm trong bộ nhớ)

  function makeDraft(taskId) {
    draft = { id: deps.uid(), taskId, title: "", body: "", createdAt: Date.now(), isNew: true };
    return draft;
  }

  /** Mở ghi chú của 1 việc từ thẻ việc: ghi chú sửa gần nhất, chưa có thì tạo mới. */
  function openForTask(taskId) {
    const list = ofTask(taskId);
    openedInApp = true;
    if (list.length) goTo(list.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a)).id);
    else goTo(makeDraft(taskId).id);
  }

  function openNote(id) {
    openedInApp = true;
    goTo(id);
  }

  async function createNew(taskId) {
    if (dlg().open && !(await leaveCurrent())) return;
    if (!dlg().open) openedInApp = true;
    goTo(makeDraft(taskId).id);
  }

  async function switchTo(id) {
    if (current?.id === id) return;
    if (!(await leaveCurrent())) return;
    goTo(id);
  }

  async function close() {
    savedJustNow = false;
    if (!(await leaveCurrent())) return;
    if (savedJustNow) deps.toast("✓ Đã lưu ghi chú", { timeout: 2500 });
    draft = null;
    current = null;
    if (idFromHash()) {
      if (openedInApp) history.back(); // popstate sẽ đóng trang
      else { history.replaceState(null, "", deps.baseHash() || location.pathname); syncWithHash(); }
    } else syncWithHash();
    openedInApp = false;
  }

  /** Đồng bộ trang soạn theo đường dẫn (#note/<id>): mở / đổi ghi chú / đóng. */
  function syncWithHash() {
    const id = idFromHash();
    const saved = id && find(id);
    const note = !id || !deps.allowed() ? null
      : saved && !saved.deleted ? { ...saved, isNew: false }
      : draft && draft.id === id ? draft : null;
    // Rời ghi chú bằng nút Back của trình duyệt (không qua nút đóng): tự lưu để không mất chữ
    if (current && current.id !== note?.id && edited()) saveCurrent();
    if (!note) {
      PageDialog.close(dlg());
      current = null;
      return;
    }
    const changed = current?.id !== note.id || !dlg().open;
    if (current?.id !== note.id) {
      current = { id: note.id, taskId: note.taskId, title: note.title, body: note.body, createdAt: note.createdAt, isNew: note.isNew };
      titleInput().value = note.title;
      editor().value = note.body;
      $("#note-scroll").scrollTop = 0;
      setMode(note.body.trim() ? "view" : "edit");
    }
    renderHead();
    renderTabs();
    refreshState();
    if (!dlg().open) PageDialog.open(dlg());
    autosize(); // đo chiều cao sau khi trang đã hiện
    if (!changed) return;
    if (isPage()) {
      // Điện thoại: lên đầu trang, không tự focus (bàn phím chỉ hiện khi người dùng chạm vào ô)
      window.scrollTo(0, 0);
      return;
    }
    // Máy tính: hiện từ đầu (tên ở trên), đang Sửa thì con trỏ chờ ở cuối nội dung
    if (note.isNew || !note.title) titleInput().focus({ preventScroll: true });
    else if (mode === "edit") { const ed = editor(); ed.focus({ preventScroll: true }); ed.setSelectionRange(ed.value.length, ed.value.length); }
    $("#note-scroll").scrollTop = 0;
  }

  // Máy tính: popup lớn. Điện thoại: trang riêng (xem page-dialog.js)
  const isPage = () => PageDialog.isPage(dlg());

  // Thanh trên: tên việc mà ghi chú gắn vào
  function renderHead() {
    if (!current) return;
    const t = deps.findTask(current.taskId);
    const alive = t && !t.deleted;
    $("#note-task-title").textContent = alive ? t.title : "Việc đã xoá";
  }

  // Hàng tab: các ghi chú của cùng việc + nút tạo mới
  function renderTabs() {
    if (!current) return;
    const list = ofTask(current.taskId);
    if (current.isNew) list.push(current);
    $("#note-tabs").innerHTML = list.map((n) => `
      <button type="button" class="note-tab ${n.id === current.id ? "active" : ""}" data-note-tab="${n.id}" role="tab"
        aria-selected="${n.id === current.id}">${deps.escapeHtml(n.title || "Ghi chú mới")}</button>`).join("")
      + `<button type="button" class="note-tab note-tab-new" id="note-new" title="Tạo ghi chú mới" aria-label="Tạo ghi chú mới">＋</button>`;
  }

  // Ô nội dung cao theo chữ → tên và nội dung cuộn chung trong vùng viết
  // Đặt "auto" để đo làm vùng cuộn co lại trong chốc lát → trình duyệt kéo vị trí cuộn về đầu.
  // Nhớ vị trí cuộn (khung soạn trên máy tính, cả trang trên điện thoại) rồi trả lại để không nhảy khi gõ/dán.
  function autosize() {
    const ed = editor();
    const box = $("#note-scroll");
    const boxTop = box.scrollTop;
    const pageTop = window.scrollY;
    ed.style.height = "auto";
    ed.style.height = `${ed.scrollHeight}px`;
    if (box.scrollTop !== boxTop) box.scrollTop = boxTop;
    if (window.scrollY !== pageTop) window.scrollTo(window.scrollX, pageTop);
  }

  // Chèn chữ tại con trỏ (giữ được Undo của trình duyệt)
  function insertAtCursor(text) {
    const ed = editor();
    ed.focus();
    if (!document.execCommand || !document.execCommand("insertText", false, text)) {
      ed.setRangeText(text, ed.selectionStart, ed.selectionEnd, "end");
    }
    refreshState();
  }

  // ---------- Gõ nhanh Markdown (logic ở md-edit.js) ----------
  const selState = () => { const ed = editor(); return { value: ed.value, start: ed.selectionStart, end: ed.selectionEnd }; };

  /** Áp dụng trạng thái mới: chỉ thay đoạn khác nhau qua insertText (giữ Undo của trình duyệt), rồi đặt vùng chọn. */
  function applyEdit(next) {
    if (!next) return false;
    const ed = editor();
    const old = ed.value;
    if (old !== next.value) {
      let a = 0;
      while (a < old.length && a < next.value.length && old[a] === next.value[a]) a++;
      let b = 0;
      while (b < old.length - a && b < next.value.length - a && old[old.length - 1 - b] === next.value[next.value.length - 1 - b]) b++;
      ed.setSelectionRange(a, old.length - b);
      insertAtCursor(next.value.slice(a, next.value.length - b));
    }
    ed.setSelectionRange(next.start, next.end);
    return true;
  }

  const WRAP = { bold: "**", italic: "*", strike: "~~", code: "`" };
  function runFormat(kind, arg) {
    const st = selState();
    if (WRAP[kind]) return applyEdit(MdEdit.wrap(st, WRAP[kind]));
    if (kind === "link") return applyEdit(MdEdit.link(st));
    if (["table", "hr", "codeblock", "alert"].includes(kind)) return applyEdit(MdEdit.insertBlock(st, kind === "codeblock" ? "code" : kind, arg));
    return applyEdit(MdEdit.setPrefix(st, kind)); // h1/h2/h3, bullet, number, task, quote
  }

  function onEditorKey(e) {
    if (e.isComposing || e.keyCode === 229) return; // đang gõ dấu tiếng Việt (bộ gõ) → để trình duyệt xử lý
    const mod = e.metaKey || e.ctrlKey;
    const short = { b: "bold", i: "italic", k: "link" }[e.key.toLowerCase()];
    if (mod && short && !e.shiftKey && !e.altKey) { e.preventDefault(); runFormat(short); return; }
    if (e.key === "Enter" && !e.shiftKey && !mod && !e.altKey) {
      const next = MdEdit.onEnter(selState());
      if (next) { e.preventDefault(); applyEdit(next); }
      return;
    }
    // Tab luôn dùng để soạn (bảng / thụt lề); rời ô soạn bằng Esc hoặc chuột
    if (e.key === "Tab" && !mod && !e.altKey) { e.preventDefault(); applyEdit(MdEdit.onTab(selState(), e.shiftKey)); }
  }

  // Menu thả xuống (Mục, Ghi chú): đặt cố định theo vị trí nút để không bị thanh cuộn ngang cắt mất
  const MENUS = {
    heading: [["h1", "Tiêu đề 1", "#"], ["h2", "Tiêu đề 2", "##"], ["h3", "Tiêu đề 3", "###"]],
    alert: Object.entries(Markdown.ALERTS).map(([k, label]) => [k, label, `[!${k.toUpperCase()}]`]),
  };
  function openMenu(btn) {
    const menu = $("#note-menu");
    const name = btn.dataset.menu;
    if (!menu.hidden && menu.dataset.for === name) return closeMenu();
    menu.dataset.for = name;
    menu.innerHTML = MENUS[name].map(([value, label, hint]) =>
      `<button type="button" role="menuitem" data-pick="${value}" class="${name === "alert" ? `pick-alert pick-${value}` : `pick-${value}`}"><span>${label}</span><small>${hint}</small></button>`).join("");
    const r = btn.getBoundingClientRect();
    menu.hidden = false;
    menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${r.bottom + 4}px`;
  }
  function closeMenu() { $("#note-menu").hidden = true; }

  // Chèn khung báo cáo (có sẵn thời gian), rồi đặt con trỏ vào dòng "Mục tiêu" để gõ luôn
  function insertTemplate() {
    if (mode === "view") setMode("edit");
    const ed = editor();
    const lead = ed.value && !ed.value.endsWith("\n") ? "\n\n" : ed.value ? "\n" : "";
    const start = ed.selectionStart;
    const text = template(Date.now());
    insertAtCursor(lead + text);
    const caret = start + lead.length + text.indexOf("## Mục tiêu\n") + "## Mục tiêu\n".length;
    ed.setSelectionRange(caret, caret);
  }

  function deleteCurrent() {
    if (!current) return;
    const name = titleInput().value.trim() || current.title || "ghi chú mới";
    if (!confirm(`Xoá ghi chú “${name}”?`)) return;
    const taskId = current.taskId;
    const n = find(current.id);
    if (n) {
      n.deleted = true;
      persist(n);
      deps.toast(`Đã xoá ghi chú <b>${deps.escapeHtml(n.title)}</b>`, {
        timeout: 6000,
        actions: [{ label: "Hoàn tác", primary: true, onClick: () => { n.deleted = false; persist(n); deps.onChange(); renderTabs(); } }],
      });
    }
    draft = null;
    const rest = ofTask(taskId);
    current = null;
    deps.onChange();
    if (rest.length) goTo(rest[rest.length - 1].id);
    else { openedInApp ? history.back() : history.replaceState(null, "", deps.baseHash() || location.pathname); syncWithHash(); openedInApp = false; }
  }

  // ---------- Trang danh sách "Ghi chú" ----------
  function renderPage() {
    const q = query.trim().toLowerCase();
    const all = live();
    const list = all
      .filter((n) => !q || [n.title, n.body, deps.findTask(n.taskId)?.title].some((x) => (x || "").toLowerCase().includes(q)))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    $("#notes-total").textContent = q ? `${list.length}/${all.length}` : all.length || "";
    $("#notes-list").innerHTML = list.map((n) => {
      const t = deps.findTask(n.taskId);
      const alive = t && !t.deleted;
      const excerpt = Markdown.plain(n.body).slice(0, 220);
      return `
        <li class="note-card" data-note="${n.id}" tabindex="0" role="button" aria-label="Mở ghi chú ${deps.escapeHtml(n.title)}">
          <div class="note-card-head">
            <span class="note-card-task ${alive ? (t.done ? "is-done" : "") : "is-gone"}">📌 ${alive ? deps.escapeHtml(t.title) : "Việc đã xoá"}</span>
            <time>${fmtWhen(n.updatedAt)}</time>
          </div>
          <h3 title="${deps.escapeHtml(n.title)}">${deps.escapeHtml(n.title)}</h3>
          ${excerpt ? `<p>${deps.escapeHtml(excerpt)}</p>` : `<p class="muted">Chưa có nội dung</p>`}
          <small>${words(n.body)} từ</small>
        </li>`;
    }).join("");
    const empty = list.length === 0;
    $("#notes-empty").hidden = !empty;
    if (empty) {
      $("#notes-empty-title").textContent = q ? "Không tìm thấy" : "Chưa có ghi chú nào";
      $("#notes-empty-text").textContent = q ? `Không có ghi chú nào khớp "${query}".`
        : "Tạo ghi chú ở khung phía trên, hoặc bấm 📝 Ghi chú trên thẻ việc.";
    }
    // Ô chọn việc để tạo ghi chú mới: việc chưa xong lên trước
    const sel = $("#notes-task");
    const keep = sel.value;
    const tasks = deps.liveTasks().sort((a, b) => Number(a.done) - Number(b.done) || b.createdAt - a.createdAt);
    sel.innerHTML = `<option value="">Chọn việc…</option>` + tasks.map((t) =>
      `<option value="${t.id}">${t.done ? "✓ " : ""}${deps.escapeHtml(t.title)}</option>`).join("");
    if (tasks.some((t) => t.id === keep)) sel.value = keep;
    $("#notes-create").disabled = !sel.value;
  }

  // ---------- Khởi tạo ----------
  function init(d) {
    deps = d;
    $("#note-close").onclick = close;
    $("#note-save").onclick = () => saveWithFeedback({ toView: true });
    $("#note-mode").onclick = toggleMode;
    preview().addEventListener("change", (e) => {
      const box = e.target.closest("input[data-task]");
      if (box) toggleTaskBox(Number(box.dataset.task));
    });
    preview().addEventListener("dblclick", (e) => {
      if (!e.target.closest("a, label")) showEdit(e.target.closest("#note-preview > [data-line]"));
    });
    // Giữ con trỏ trong ô soạn khi bấm nút định dạng / mục menu (không mất vùng chọn, điện thoại không tắt bàn phím)
    const keepFocus = (e) => { if (e.target.closest("button")) e.preventDefault(); };
    $("#note-tools").addEventListener("pointerdown", keepFocus);
    $("#note-menu").addEventListener("pointerdown", keepFocus);
    $("#note-tools").onclick = (e) => {
      const btn = e.target.closest("[data-md], [data-menu]");
      if (!btn) return;
      if (btn.dataset.menu) return openMenu(btn);
      closeMenu();
      runFormat(btn.dataset.md);
    };
    $("#note-menu").onclick = (e) => {
      const item = e.target.closest("[data-pick]");
      if (!item) return;
      const kind = $("#note-menu").dataset.for;
      closeMenu();
      if (kind === "alert") runFormat("alert", item.dataset.pick);
      else runFormat(item.dataset.pick);
    };
    dlg().addEventListener("pointerdown", (e) => { if (!e.target.closest("#note-menu, [data-menu]")) closeMenu(); });
    $("#note-tools").addEventListener("scroll", closeMenu);
    editor().addEventListener("keydown", onEditorKey);
    $("#note-delete").onclick = deleteCurrent;
    $("#note-template").onclick = insertTemplate;
    $("#note-tpl-hint").onclick = insertTemplate;
    // Bấm vào khoảng trống vùng viết thì đưa con trỏ vào nội dung
    // Bấm ra ngoài trang soạn (vùng nền mờ) thì đóng — vẫn hỏi lưu nếu còn thay đổi
    // (chỉ khi nhấn chuột cũng ở ngoài: bôi đen chữ rồi kéo ra ngoài thì không đóng)
    let downOutside = false;
    dlg().addEventListener("pointerdown", (e) => { downOutside = e.target === dlg(); });
    dlg().addEventListener("click", (e) => {
      if (e.target === dlg() && downOutside && !isPage()) return close();
      if (mode === "edit" && (e.target === $("#note-scroll") || e.target.classList.contains("note-sheet"))) editor().focus();
    });
    titleInput().addEventListener("input", () => { refreshState(); });
    titleInput().addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); editor().focus(); } });
    editor().addEventListener("input", refreshState);
    $("#note-tabs").onclick = (e) => {
      if (e.target.closest("#note-new")) return createNew(current.taskId);
      const tab = e.target.closest("[data-note-tab]");
      if (tab) switchTo(tab.dataset.noteTab);
    };
    // Esc / nút Back của Android: hỏi lưu như nút đóng
    // Esc: đang mở menu định dạng thì chỉ đóng menu
    const onEscape = () => ($("#note-menu").hidden ? close() : closeMenu());
    dlg().addEventListener("cancel", (e) => { e.preventDefault(); onEscape(); });
    PageDialog.attach(dlg(), onEscape);
    window.addEventListener("resize", () => { if (dlg().open) autosize(); });
    dlg().addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); saveWithFeedback(); }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "e") { e.preventDefault(); toggleMode(); }
    });
    // Đóng tab / tải lại trang khi còn thay đổi chưa lưu → trình duyệt hỏi
    window.addEventListener("beforeunload", (e) => { if (edited()) { e.preventDefault(); e.returnValue = ""; } });

    // Trang danh sách
    $("#notes-search").oninput = (e) => { query = e.target.value; renderPage(); };
    $("#notes-task").onchange = () => { $("#notes-create").disabled = !$("#notes-task").value; };
    $("#notes-create").onclick = () => { const id = $("#notes-task").value; if (id) createNew(id); };
    const openCard = (e) => {
      const card = e.target.closest("[data-note]");
      if (card) openNote(card.dataset.note);
    };
    $("#notes-list").onclick = openCard;
    $("#notes-list").onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openCard(e); } };
  }

  return {
    init,
    renderPage,
    syncWithHash,
    openForTask,
    renderHead: () => { if (dlg().open) renderHead(); },
    isOpen: () => dlg().open,
    hasHash: () => !!idFromHash(),
    countFor: (taskId) => ofTask(taskId).length,
    all: () => notes,
    live,
    /** Thay toàn bộ (sau khi đồng bộ). Ghi chú đang mở mà không sửa dở thì cập nhật theo bản mới. */
    replaceAll(list) {
      notes = list;
      Storage.saveNotes(notes);
      // Mở bằng đường dẫn trên máy chưa có ghi chú này → vừa đồng bộ về thì mở
      if (!dlg().open) return idFromHash() ? syncWithHash() : undefined;
      const n = current && !current.isNew ? find(current.id) : null;
      if (current && !current.isNew && (!n || n.deleted)) return syncWithHash();
      if (n && !edited() && (n.title !== current.title || n.body !== current.body)) {
        current = { ...current, title: n.title, body: n.body };
        titleInput().value = n.title;
        editor().value = n.body;
      }
      renderTabs();
      refreshState();
    },
    clear() { notes = []; draft = null; Storage.saveNotes([]); },
  };
})();
