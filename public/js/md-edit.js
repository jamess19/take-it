// Thao tác soạn Markdown trên chữ thuần, không đụng DOM (test được bằng node).
// Mỗi hàm nhận trạng thái { value, start, end } (vùng chọn) và trả về trạng thái mới, hoặc null nếu không xử lý.
const MdEdit = (() => {
  const QUOTE = /^((?:[ \t]*>[ \t]?)+)/;
  const LIST = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(\[( |x|X)\][ \t]+)?/;
  const HEADING = /^#{1,6}[ \t]+/;
  const FENCE = /^(?:[ \t]*>[ \t]?)*[ \t]*(`{3,}|~{3,})/;
  const SEP_CELL = /^\s*:?-+:?\s*$/;

  const width = (s) => [...s].length; // đếm theo ký tự, không theo đơn vị UTF-16 (emoji)
  const lineStart = (v, pos) => (pos ? v.lastIndexOf("\n", pos - 1) + 1 : 0);
  const lineEnd = (v, pos) => { const e = v.indexOf("\n", pos); return e < 0 ? v.length : e; };

  // Thay đoạn [from, to) bằng text; con trỏ đặt theo selStart/selEnd tính từ đầu đoạn mới
  function replace(st, from, to, text, selStart = text.length, selEnd = selStart) {
    return { value: st.value.slice(0, from) + text + st.value.slice(to), start: from + selStart, end: from + selEnd };
  }
  const insert = (st, text) => replace(st, st.start, st.end, text);

  // Các dòng chứa vùng chọn; chọn tới đầu dòng sau thì không tính dòng đó
  function selectedLines(st) {
    const endPos = st.end > st.start && st.value[st.end - 1] === "\n" ? st.end - 1 : st.end;
    return [lineStart(st.value, st.start), lineEnd(st.value, endPos)];
  }

  // Đổi từng dòng đang chọn; 1 dòng + không bôi đen → con trỏ đi theo độ dài thay đổi, ngược lại chọn cả khối mới
  function mapLines(st, fn) {
    const [from, to] = selectedLines(st);
    const old = st.value.slice(from, to);
    const next = fn(old.split("\n")).join("\n");
    if (next === old) return null;
    if (!old.includes("\n") && st.start === st.end) {
      const pos = Math.max(0, st.start - from + next.length - old.length);
      return replace(st, from, to, next, pos);
    }
    return replace(st, from, to, next, 0, next.length);
  }

  function inFence(v, pos) {
    let fence = null;
    for (const line of v.slice(0, lineStart(v, pos)).split("\n")) {
      const f = line.match(FENCE);
      if (f && (!fence || (f[1][0] === fence[0] && f[1].length >= fence.length))) fence = fence ? null : f[1];
    }
    return !!fence;
  }

  const splitQuote = (line) => { const q = (line.match(QUOTE) || [""])[0]; return [q, line.slice(q.length)]; };
  const quotePrefix = (q) => `${q.replace(/[ \t]+$/, "")} `;

  // ---------- Bảng ----------
  const isRow = (line) => /^\s*\|/.test(line);
  function splitRow(line) {
    let s = line.trim().replace(/^\|/, "");
    if (/[^\\]\|$/.test(s) || s === "|") s = s.slice(0, -1);
    return s.split(/(?<!\\)\|/).map((c) => c.trim());
  }
  const isSep = (line) => { const cells = splitRow(line); return cells.length > 0 && cells.every((c) => SEP_CELL.test(c)); };

  function tableAt(v, pos) {
    const ls = lineStart(v, pos);
    if (!isRow(v.slice(ls, lineEnd(v, pos)))) return null;
    let from = ls;
    while (from > 0) {
      const prev = lineStart(v, from - 1);
      if (!isRow(v.slice(prev, from - 1))) break;
      from = prev;
    }
    let to = lineEnd(v, pos);
    while (to < v.length) {
      const next = lineEnd(v, to + 1);
      if (!isRow(v.slice(to + 1, next))) break;
      to = next;
    }
    const lines = v.slice(from, to).split("\n");
    if (lines.length < 2 || !isSep(lines[1])) return null;
    return { from, to, lines, row: v.slice(from, ls).split("\n").length - 1 };
  }

  /** Căn thẳng cột. Trả về các dòng mới và vị trí nội dung từng ô: cells[row][col] = [đầu, cuối] trong dòng. */
  function formatTable(lines) {
    const rows = lines.map(splitRow);
    const cols = Math.max(...rows.map((r) => r.length));
    const align = Array.from({ length: cols }, (_, i) => {
      const c = rows[1][i] || "";
      return c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : "";
    });
    const w = Array.from({ length: cols }, (_, i) =>
      Math.max(3, ...rows.filter((_, r) => r !== 1).map((r) => width(r[i] || ""))));
    const cells = [];
    const out = rows.map((r, ri) => {
      let line = "|";
      const pos = [];
      for (let i = 0; i < cols; i++) {
        let text;
        if (ri === 1) {
          const dash = "-".repeat(w[i] - (align[i] === "center" ? 2 : align[i] ? 1 : 0));
          text = align[i] === "center" ? `:${dash}:` : align[i] === "left" ? `:${dash}` : align[i] === "right" ? `${dash}:` : dash;
        } else {
          text = r[i] || "";
          pos.push([line.length + 1, line.length + 1 + text.length]);
          text += " ".repeat(w[i] - width(text));
        }
        line += ` ${text} |`;
      }
      cells.push(pos);
      return line;
    });
    return { lines: out, cells };
  }

  // Cột của con trỏ trong 1 dòng bảng: số "|" (không thoát) đứng trước con trỏ, trừ "|" đầu dòng
  const colAt = (line, col) => Math.max(0, (line.slice(0, col).match(/(?<!\\)\|/g) || []).length - 1);

  function rebuild(st, t, lines, row, col) {
    const { lines: out, cells } = formatTable(lines);
    const text = out.join("\n");
    const lineOffset = out.slice(0, row).reduce((n, l) => n + l.length + 1, 0);
    const [a, b] = cells[row][Math.min(col, cells[row].length - 1)];
    return replace(st, t.from, t.to, text, lineOffset + a, lineOffset + b);
  }

  /** Tab / Shift+Tab trong bảng: căn cột, sang ô kế / ô trước; Tab ở ô cuối thì thêm hàng. */
  function tableTab(st, back) {
    const t = tableAt(st.value, st.start);
    if (!t) return null;
    const ls = lineStart(st.value, st.start);
    const cols = splitRow(t.lines[0]).length;
    let row = t.row === 1 ? 0 : t.row;
    let col = Math.min(colAt(st.value.slice(ls, lineEnd(st.value, st.start)), st.start - ls), cols - 1);
    const lines = [...t.lines];
    if (!back) {
      col += 1;
      if (col >= cols) { col = 0; row = row === 0 ? 2 : row + 1; }
      if (row >= lines.length) lines.push(`|${" |".repeat(cols)}`);
    } else {
      col -= 1;
      if (col < 0) {
        if (row === 0) col = 0;
        else { row = row === 2 ? 0 : row - 1; col = cols - 1; }
      }
    }
    return rebuild(st, t, lines, row, col);
  }

  /** Enter trong bảng: thêm hàng dưới; hàng cuối đang trống thì bỏ hàng đó và thoát bảng. */
  function tableEnter(st) {
    const t = tableAt(st.value, st.start);
    if (!t) return null;
    const cols = splitRow(t.lines[0]).length;
    const last = t.row === t.lines.length - 1;
    if (t.row >= 2 && last && splitRow(t.lines[t.row]).every((c) => !c)) {
      const ls = lineStart(st.value, st.start);
      return replace(st, ls, lineEnd(st.value, st.start), "");
    }
    const at = Math.max(t.row, 1) + 1; // ở hàng tiêu đề → hàng mới nằm dưới dòng kẻ
    const lines = [...t.lines];
    lines.splice(at, 0, `|${" |".repeat(cols)}`);
    return rebuild(st, t, lines, at, 0);
  }

  // ---------- Danh sách / trích dẫn ----------
  /** Mục danh sách → ký hiệu cho dòng mới: { prefix } | { exit: true } (mục trống) | null (không phải danh sách). */
  function continueList(before) {
    const m = before.match(LIST);
    if (!m) return null;
    if (!before.slice(m[0].length).trim()) return { exit: true, marker: m[0] };
    const n = m[2].match(/^(\d+)([.)])$/);
    const marker = n ? `${Number(n[1]) + 1}${n[2]}` : m[2];
    return { prefix: `${m[1]}${marker}${m[3]}${m[4] ? "[ ] " : ""}` };
  }

  /** Enter: nối danh sách / trích dẫn / bảng, giữ thụt lề trong khối code. */
  function onEnter(st) {
    if (st.start !== st.end) return null;
    const v = st.value;
    const ls = lineStart(v, st.start);
    const before = v.slice(ls, st.start);
    const after = v.slice(st.start, lineEnd(v, st.start));
    if (inFence(v, st.start)) {
      const indent = before.match(/^(?:[ \t]*>[ \t]?)*[ \t]*/)[0];
      return indent ? insert(st, `\n${indent}`) : null;
    }
    const table = tableEnter(st);
    if (table) return table;

    const [q, inner] = splitQuote(before);
    const cont = continueList(inner);
    if (cont?.exit) {
      if (after.trim()) return null;
      return replace(st, ls, st.start, q); // mục trống → bỏ ký hiệu danh sách, giữ trích dẫn (nếu có)
    }
    if (q) {
      if (!inner.trim() && !after.trim()) return replace(st, ls, st.start, ""); // dòng "> " trống → thoát trích dẫn
      return insert(st, `\n${quotePrefix(q)}${cont?.prefix || ""}`);
    }
    return cont ? insert(st, `\n${cont.prefix}`) : null;
  }

  // ---------- Tab ----------
  const shiftLine = (line, dir) => {
    const [q, rest] = splitQuote(line);
    return dir > 0 ? `${q}  ${rest}` : q + rest.replace(/^( {1,2}|\t)/, "");
  };

  /** Tab / Shift+Tab: bảng → chuyển ô; danh sách → thụt/lùi mục; chỗ khác → chèn / bỏ 2 khoảng trắng. */
  function onTab(st, back) {
    if (!inFence(st.value, st.start)) {
      const table = tableTab(st, back);
      if (table) return table;
    }
    const [from, to] = selectedLines(st);
    const lines = st.value.slice(from, to).split("\n");
    const inList = lines.some((l) => LIST.test(splitQuote(l)[1]));
    if (!back && !inList && st.start === st.end) return insert(st, "  ");
    return mapLines(st, (ls) => ls.map((l) => shiftLine(l, back ? -1 : 1))) || st;
  }

  // ---------- Thanh định dạng ----------
  const strip = (rest) => rest.replace(HEADING, "").replace(LIST, "");

  /** Ký hiệu đầu dòng: h1/h2/h3 · bullet · number · task · quote. Mọi dòng đã đúng loại → bỏ ký hiệu. */
  function setPrefix(st, kind) {
    return mapLines(st, (lines) => {
      if (kind === "quote") {
        const all = lines.every((l) => QUOTE.test(l));
        return lines.map((l) => (all ? l.replace(/^[ \t]*>[ \t]?/, "") : `> ${l}`));
      }
      const parts = lines.map((l) => splitQuote(l));
      const has = ([, r]) => {
        const m = r.match(LIST);
        if (kind[0] === "h") return r.startsWith(`${"#".repeat(Number(kind[1]))} `);
        if (!m) return false;
        if (kind === "task") return !!m[4];
        if (kind === "number") return /\d/.test(m[2]) && !m[4];
        return !/\d/.test(m[2]) && !m[4];
      };
      const off = parts.every(has);
      return parts.map(([q, r], i) => {
        const indent = kind[0] === "h" ? "" : (r.match(/^[ \t]*/) || [""])[0];
        const body = strip(r.replace(/^[ \t]*/, ""));
        if (off) return q + indent + body;
        const mark = kind[0] === "h" ? `${"#".repeat(Number(kind[1]))} `
          : kind === "number" ? `${i + 1}. ` : kind === "task" ? "- [ ] " : "- ";
        return q + indent + mark + body;
      });
    });
  }

  /** Bọc chữ: ** (đậm), * (nghiêng), ~~ (gạch), ` (code). Đã bọc → bỏ. Không chọn gì → chèn cặp, con trỏ ở giữa. */
  function wrap(st, mark) {
    const v = st.value;
    const sel = v.slice(st.start, st.end);
    const n = mark.length;
    if (v.slice(st.start - n, st.start) === mark && v.slice(st.end, st.end + n) === mark) {
      return replace(st, st.start - n, st.end + n, sel, 0, sel.length);
    }
    if (sel.length >= 2 * n && sel.startsWith(mark) && sel.endsWith(mark)) {
      const inner = sel.slice(n, -n);
      return replace(st, st.start, st.end, inner, 0, inner.length);
    }
    return replace(st, st.start, st.end, mark + sel + mark, n, n + sel.length);
  }

  /** Link: chọn chữ → [chữ](https://) chọn sẵn URL; chọn URL → [](URL) con trỏ vào chỗ gõ chữ. */
  function link(st) {
    const sel = st.value.slice(st.start, st.end);
    if (/^(https?:\/\/|mailto:)\S+$/i.test(sel)) return replace(st, st.start, st.end, `[](${sel})`, 1);
    const text = `[${sel}](https://)`;
    return replace(st, st.start, st.end, text, sel.length + 3, text.length - 1);
  }

  /** Chèn khối riêng (bảng, đường kẻ, khối code, khối ghi chú) cách dòng trống với chữ xung quanh. */
  function insertBlock(st, kind, alert = "note") {
    const v = st.value;
    const hasSel = st.start !== st.end;
    const [from, to] = hasSel ? selectedLines(st) : [st.start, st.end];
    const sel = hasSel ? v.slice(from, to) : "";
    let text;
    let caret;
    if (kind === "table") {
      text = "| Cột 1 | Cột 2 | Cột 3 |\n| ----- | ----- | ----- |\n|       |       |       |";
      caret = [2, 7];
    } else if (kind === "hr") {
      text = "---";
      caret = [3, 3];
    } else if (kind === "code") {
      text = `\`\`\`\n${sel}\n\`\`\``;
      caret = [4, 4 + sel.length];
    } else if (kind === "alert") {
      const body = (sel || "").split("\n").map((l) => `> ${l}`).join("\n");
      text = `> [!${alert.toUpperCase()}]\n${body}`;
      caret = sel ? [0, text.length] : [text.length, text.length];
    } else return null;
    const prev = v.slice(0, from);
    const next = v.slice(to);
    const lead = !prev ? "" : prev.endsWith("\n\n") ? "" : prev.endsWith("\n") ? "\n" : "\n\n";
    const trail = !next ? "\n" : next.startsWith("\n\n") ? "" : next.startsWith("\n") ? "\n" : "\n\n";
    return replace(st, from, to, lead + text + trail, lead.length + caret[0], lead.length + caret[1]);
  }

  return { onEnter, onTab, setPrefix, wrap, link, insertBlock, continueList, formatTable };
})();
