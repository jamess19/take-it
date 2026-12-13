// Markdown rút gọn cho ghi chú báo cáo: hiển thị (thoát HTML trước rồi mới định dạng) và các thao tác soạn
// (tick ô việc, nối tiếp danh sách khi Enter, đổi ký hiệu đầu dòng, thụt lề).
const Markdown = (() => {
  const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const TASK = /^\[( |x|X)\]\s+(.*)$/;
  const FENCE = /^\s*```/;

  const escape = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // Định dạng trong dòng; `code` được giữ nguyên, không áp dụng đậm/nghiêng bên trong
  function inline(text) {
    return text.split(/(`[^`]+`)/).map((part, i) => {
      if (i % 2) return `<code>${escape(part.slice(1, -1))}</code>`;
      return escape(part)
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, "$1<em>$2</em>")
        .replace(/~~(.+?)~~/g, "<del>$1</del>");
    }).join("");
  }

  /**
   * Markdown → HTML. Ô việc `- [ ]` thành checkbox có data-task = thứ tự trong ghi chú (khớp toggleTask).
   * inert: ô việc chỉ để xem (dùng cho trích dẫn, vì toggleTask không đếm ô việc trong trích dẫn).
   */
  function render(src, { inert = false } = {}) {
    const lines = String(src || "").replace(/\r\n?/g, "\n").split("\n");
    let out = "";
    let para = [];
    let quote = [];
    const lists = []; // ngăn xếp danh sách lồng nhau: { indent, tag }
    let taskNo = 0;

    const flushPara = () => { if (para.length) out += `<p>${para.map(inline).join("<br>")}</p>`; para = []; };
    const flushQuote = () => { if (quote.length) out += `<blockquote>${render(quote.join("\n"), { inert: true })}</blockquote>`; quote = []; };
    const closeLists = (toIndent = -1) => {
      while (lists.length && lists[lists.length - 1].indent > toIndent) out += `</li></${lists.pop().tag}>`;
    };
    const flushAll = () => { flushPara(); flushQuote(); closeLists(); };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (FENCE.test(line)) {
        flushAll();
        const code = [];
        while (++i < lines.length && !FENCE.test(lines[i])) code.push(lines[i]);
        out += `<pre><code>${escape(code.join("\n"))}</code></pre>`;
        continue;
      }
      if (!line.trim()) { flushAll(); continue; }

      const q = line.match(/^\s*>\s?(.*)$/);
      if (q) { flushPara(); closeLists(); quote.push(q[1]); continue; }
      flushQuote();

      const h = line.match(/^(#{1,3})\s+(.*)$/);
      if (h) { flushAll(); out += `<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>`; continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flushAll(); out += "<hr>"; continue; }

      const li = line.match(LIST);
      if (li) {
        flushPara();
        const indent = li[1].replace(/\t/g, "  ").length;
        const tag = /\d/.test(li[2]) ? "ol" : "ul";
        closeLists(indent);
        const top = lists[lists.length - 1];
        if (!top || indent > top.indent) { lists.push({ indent, tag }); out += `<${tag}>`; }
        else if (top.tag !== tag) { out += `</li></${lists.pop().tag}><${tag}>`; lists.push({ indent, tag }); }
        else out += "</li>";
        const task = li[3].match(TASK);
        if (task) {
          const checked = task[1] !== " ";
          out += `<li class="md-task${checked ? " is-checked" : ""}"><label><input type="checkbox"${inert ? " disabled" : ` data-task="${taskNo++}"`}${checked ? " checked" : ""}><span>${inline(task[2])}</span></label>`;
        } else {
          out += `<li>${inline(li[3])}`;
        }
        continue;
      }
      closeLists();
      para.push(line.trim());
    }
    flushAll();
    return out;
  }

  /** Đảo trạng thái ô việc thứ `index` (đếm giống render, bỏ qua khối code). */
  function toggleTask(src, index) {
    let n = 0;
    let inCode = false;
    return src.split("\n").map((line) => {
      if (FENCE.test(line)) { inCode = !inCode; return line; }
      if (inCode) return line;
      const m = line.match(/^(\s*(?:[-*+]|\d+[.)])\s+)\[( |x|X)\](\s)/);
      if (!m || n++ !== index) return line;
      return `${m[1]}[${m[2] === " " ? "x" : " "}]${line.slice(m[0].length - 1)}`;
    }).join("\n");
  }

  /** Chữ trơn cho đoạn trích: bỏ ký hiệu Markdown. */
  function plain(src) {
    return String(src || "")
      .replace(/^\s*```.*$/gm, "")
      .replace(/^\s*#{1,6}\s+/gm, "")
      .replace(/^\s*>\s?/gm, "")
      .replace(/^\s*([-*+]|\d+[.)])\s+(\[( |x|X)\]\s+)?/gm, "")
      .replace(/^\s*([-*_])(\s*\1){2,}\s*$/gm, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|~~|`)/g, "")
      .replace(/(^|\s)\*(\S[^*]*)\*/g, "$1$2")
      .replace(/\s+/g, " ")
      .trim();
  }

  /**
   * Enter ở cuối một mục danh sách. `before` = phần dòng trước con trỏ.
   * Trả về { prefix } để chèn dòng mới, { exit: true } khi mục đang trống (thoát danh sách), null nếu không phải danh sách.
   */
  function continueList(before) {
    const m = before.match(/^(\s*)([-*+]|\d+)([.)])?\s+(\[( |x|X)\]\s+)?(.*)$/);
    if (!m || (/\d/.test(m[2]) && !m[3])) return null;
    if (!m[6].trim()) return { exit: true };
    const marker = /\d/.test(m[2]) ? `${Number(m[2]) + 1}${m[3]}` : m[2];
    return { prefix: `${m[1]}${marker} ${m[4] ? "[ ] " : ""}` };
  }

  const PREFIX = { heading: "## ", bullet: "- ", task: "- [ ] " };
  const MARKER = /^(\s*)(#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[( |x|X)\]\s+)?)?/;

  /** Đặt ký hiệu đầu dòng (mục / gạch đầu dòng / ô việc); bấm lại đúng loại đang có thì bỏ. */
  function setLinePrefix(line, kind) {
    const m = line.match(MARKER);
    const indent = kind === "heading" ? "" : m[1];
    const current = m[2] || "";
    const rest = line.slice(m[0].length);
    const same = kind === "heading" ? /^#/.test(current)
      : kind === "task" ? m[3] !== undefined
      : /^[-*+]/.test(current) && m[3] === undefined;
    return same ? `${m[1]}${rest}` : `${indent}${PREFIX[kind]}${rest}`;
  }

  /** Thụt (+1) hoặc lùi (-1) 2 khoảng trắng cho từng dòng. */
  function shiftLines(text, dir) {
    return text.split("\n").map((l) => (dir > 0 ? `  ${l}` : l.replace(/^( {1,2}|\t)/, ""))).join("\n");
  }

  const isListLine = (line) => LIST.test(line);

  return { render, toggleTask, plain, continueList, setLinePrefix, shiftLines, isListLine };
})();
