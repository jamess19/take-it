// Hiển thị ghi chú theo GitHub Flavored Markdown (GFM) bằng thư viện marked (public/js/vendor/marked.umd.js).
// An toàn: HTML gõ trong ghi chú hiện thành chữ; link/ảnh chỉ nhận http(s) (link thêm mailto).
// Thêm: khối ghi chú kiểu GitHub (> [!NOTE] …), ô việc bấm được, mỗi khối có data-line = dòng bắt đầu (để giữ chỗ khi Xem ⇄ Sửa).
const Markdown = (() => {
  const ALERTS = { note: "Ghi chú", tip: "Mẹo", important: "Quan trọng", warning: "Cảnh báo", caution: "Thận trọng" };
  const ALERT = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i;
  const SAFE_LINK = /^(https?:|mailto:)/i;
  const SAFE_IMAGE = /^https?:/i;
  // Ô việc như marked hiểu: ký hiệu danh sách (có thể nằm trong trích dẫn) + [ ]/[x] + có chữ phía sau
  const TASK_LINE = /^((?:[ \t]*>[ \t]?)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[( |x|X)\]([ \t]+\S)/;
  const FENCE = /^(?:[ \t]*>[ \t]?)*[ \t]*(`{3,}|~{3,})/;

  const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  let taskNo = 0; // đếm ô việc theo thứ tự hiển thị trong 1 lần render

  const md = new marked.Marked({ gfm: true, breaks: true }); // breaks: Enter 1 lần là xuống dòng (như ô bình luận GitHub)
  md.use({
    renderer: {
      html: ({ text }) => escape(text),
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens);
        if (!SAFE_LINK.test(href)) return text;
        return `<a href="${escape(href)}"${title ? ` title="${escape(title)}"` : ""} target="_blank" rel="noopener noreferrer">${text}</a>`;
      },
      image({ href, title, text }) {
        if (!SAFE_IMAGE.test(href)) return escape(text);
        return `<img src="${escape(href)}" alt="${escape(text)}"${title ? ` title="${escape(title)}"` : ""} loading="lazy">`;
      },
      checkbox: ({ checked }) => `<input type="checkbox" data-task="${taskNo++}"${checked ? " checked" : ""}>`,
      // Ô việc: bọc chữ trong label để bấm chữ cũng tick, gạch ngang chỉ phần chữ (không lan sang danh sách con)
      listitem(item) {
        if (!item.task || item.tokens[0]?.type !== "checkbox") return false;
        const [box, first, ...rest] = item.tokens;
        const label = `${this.checkbox(box)}<span>${first ? this.parser.parse([first]) : ""}</span>`;
        return `<li class="md-task${item.checked ? " is-checked" : ""}"><label>${label}</label>${this.parser.parse(rest)}</li>\n`;
      },
      blockquote({ text }) {
        const m = text.match(ALERT);
        if (!m) return false;
        const kind = m[1].toLowerCase();
        const body = this.parser.parse(md.lexer(text.slice(m[0].length)));
        return `<div class="md-alert md-alert-${kind}"><p class="md-alert-title">${ALERTS[kind]}</p>${body}</div>\n`;
      },
    },
  });

  const LIST_START = /^[ \t]*([-*+]|\d{1,9}[.)])([ \t]|$)/;
  const QUOTE_PREFIX = /^(?:[ \t]*>[ \t]?)*/;
  const indentOf = (s) => (s.match(/^[ \t]*/)[0]).replace(/\t/g, "    ").length;

  /**
   * Ghi chú hay dùng Tab để thụt phân cấp → đoạn thụt ≥ 4 dấu cách mà không thuộc danh sách nào
   * (theo chuẩn sẽ thành khối code) được lùi về như chữ thường, giữ thụt tương đối giữa các dòng.
   * Khối code chỉ tạo bằng ``` hoặc ~~~. Không đổi số dòng (data-line, vị trí ô việc vẫn khớp).
   */
  function relaxIndent(src) {
    const lines = src.split("\n");
    let fence = null;
    let prev = null;      // dòng trước: { depth, blank }
    let inList = false;   // đang trong danh sách (cùng mức trích dẫn) → thụt sâu là mục con / nội dung mục
    let shift = 0;        // đang lùi khối: số cột cần lùi (0 = không)
    let shiftDepth = -1;
    return lines.map((line) => {
      const q = line.match(QUOTE_PREFIX)[0];
      const inner = line.slice(q.length);
      const depth = (q.match(/>/g) || []).length;
      const f = inner.match(/^[ \t]*(`{3,}|~{3,})/);
      if (fence || f) {
        if (f && (!fence || (f[1][0] === fence[0] && f[1].length >= fence.length))) fence = fence ? null : f[1];
        prev = { depth, blank: false };
        return line;
      }
      const blank = !inner.trim();
      if (blank) { shift = 0; prev = { depth, blank: true }; return line; }
      if (!prev || prev.depth !== depth) { inList = false; shift = 0; }
      const startsBlock = !prev || prev.blank || prev.depth !== depth;
      const ind = indentOf(inner);
      if (shift && shiftDepth !== depth) shift = 0;
      if (!shift && startsBlock && ind >= 4 && !inList) { shift = ind; shiftDepth = depth; }
      let out = inner;
      if (shift) out = " ".repeat(Math.max(0, ind - shift)) + inner.replace(/^[ \t]*/, "");
      if (LIST_START.test(out)) inList = true;
      else if (!indentOf(out)) inList = false;
      prev = { depth, blank: false };
      return q + out;
    }).join("\n");
  }

  const lineCount = (s) => (s.match(/\n/g) || []).length;
  const isEmptyList = (t) => t.type === "list" && t.items.every((it) => !it.task && !it.text.trim());

  // Mục (tiêu đề) không có nội dung tới tiêu đề cùng cấp/cao hơn tiếp theo → ẩn khi xem (vd khung báo cáo chưa điền)
  function isEmptySection(tokens, i) {
    for (let j = i + 1; j < tokens.length; j++) {
      const t = tokens[j];
      if (t.type === "space" || isEmptyList(t)) continue;
      return t.type === "heading" && t.depth <= tokens[i].depth;
    }
    return true;
  }

  /** Vị trí (chỉ số ký tự của "[") các ô việc theo thứ tự, bỏ qua khối code. */
  function taskPositions(src) {
    const out = [];
    let fence = null;
    let pos = 0;
    for (const line of src.split("\n")) {
      const f = line.match(FENCE);
      if (f && (!fence || (f[1][0] === fence[0] && f[1].length >= fence.length))) fence = fence ? null : f[1];
      else if (!fence) {
        const m = line.match(TASK_LINE);
        if (m) out.push(pos + m[1].length);
      }
      pos += line.length + 1;
    }
    return out;
  }

  /**
   * Markdown → HTML. Khối cấp ngoài cùng có data-line (dòng bắt đầu, đếm từ 0).
   * Ô việc có data-task = thứ tự; nếu cách đếm của toggleTask lệch với marked (trường hợp hiếm) thì ô việc chỉ để xem.
   */
  function render(src) {
    src = String(src || "").replace(/\r\n?/g, "\n");
    const tokens = md.lexer(relaxIndent(src));
    taskNo = 0;
    let line = 0;
    let html = "";
    tokens.forEach((t, i) => {
      const start = line;
      line += lineCount(t.raw);
      if (t.type === "space" || isEmptyList(t) || (t.type === "heading" && isEmptySection(tokens, i))) return;
      const one = [t];
      one.links = tokens.links; // link dạng [chữ][mã] cần bảng tham chiếu của cả ghi chú
      html += md.parser(one).replace(/^<([a-z][a-z0-9]*)/i, `<$1 data-line="${start}"`);
    });
    if (taskNo !== taskPositions(src).length) html = html.replace(/ data-task="\d+"/g, " disabled");
    return html;
  }

  /** Đảo [ ] ⇄ [x] của ô việc thứ `index` (đếm giống render). */
  function toggleTask(src, index) {
    const at = taskPositions(src)[index];
    if (at === undefined) return src;
    return `${src.slice(0, at)}[${src[at + 1] === " " ? "x" : " "}]${src.slice(at + 3)}`;
  }

  /** Chữ trơn cho đoạn trích: bỏ ký hiệu Markdown. */
  function plain(src) {
    return String(src || "")
      .replace(/^\s*(```|~~~).*$/gm, "")
      .replace(/^\s*>?\s*\[!(note|tip|important|warning|caution)\]\s*$/gim, "")
      .replace(/^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-*:?\s*$/gm, "") // dòng kẻ của bảng
      .replace(/^\s*#{1,6}\s+/gm, "")
      .replace(/^\s*(>\s?)+/gm, "")
      .replace(/^\s*([-*+]|\d+[.)])\s+(\[( |x|X)\]\s+)?/gm, "")
      .replace(/^\s*([-*_])(\s*\1){2,}\s*$/gm, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\|/g, " ")
      .replace(/(\*\*|__|~~|`)/g, "")
      .replace(/(^|\s)[*_](\S[^*_]*)[*_]/g, "$1$2")
      .replace(/\s+/g, " ")
      .trim();
  }

  return { render, toggleTask, plain, relaxIndent, ALERTS };
})();
