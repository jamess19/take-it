// Test thao tác soạn Markdown (Enter, Tab, bảng, thanh định dạng). Chạy: npm test
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const MdEdit = vm.runInThisContext(`${fs.readFileSync(path.join(__dirname, "..", "public", "js", "md-edit.js"), "utf8")}\nMdEdit;`);

// Viết trạng thái bằng "‸" là con trỏ, "«…»" là vùng chọn (không trùng ký hiệu Markdown như [ ] hay |)
function st(text) {
  if (text.includes("«")) {
    const a = text.indexOf("«");
    const b = text.indexOf("»") - 1;
    return { value: text.replace("«", "").replace("»", ""), start: a, end: b };
  }
  const i = text.indexOf("‸");
  return { value: text.replace("‸", ""), start: i, end: i };
}
function show(s) {
  if (!s) return null;
  return s.start === s.end ? `${s.value.slice(0, s.start)}‸${s.value.slice(s.start)}`
    : `${s.value.slice(0, s.start)}«${s.value.slice(s.start, s.end)}»${s.value.slice(s.end)}`;
}
const run = (fn, input, ...args) => show(fn(st(input), ...args));

test("Enter: danh sách, ô việc, số, trích dẫn, khối code", () => {
  const cases = [
    { name: "nối gạch đầu dòng", in: "- a‸", want: "- a\n- ‸" },
    { name: "ô việc mới chưa tick", in: "- [x] a‸", want: "- [x] a\n- [ ] ‸" },
    { name: "số tăng dần", in: "9. a‸", want: "9. a\n10. ‸" },
    { name: "giữ thụt lề", in: "  * a‸", want: "  * a\n  * ‸" },
    { name: "con trỏ giữa mục → phần sau sang mục mới", in: "- ab‸cd", want: "- ab\n- ‸cd" },
    { name: "mục trống → thoát", in: "- a\n- ‸", want: "- a\n‸" },
    { name: "ô việc trống → thoát", in: "- [ ] ‸", want: "‸" },
    { name: "trích dẫn nối tiếp", in: "> ý‸", want: "> ý\n> ‸" },
    { name: "danh sách trong trích dẫn", in: "> - a‸", want: "> - a\n> - ‸" },
    { name: "mục trống trong trích dẫn → giữ >", in: "> - ‸", want: "> ‸" },
    { name: "trích dẫn trống → thoát", in: "> a\n> ‸", want: "> a\n‸" },
    { name: "khối ghi chú", in: "> [!NOTE]‸", want: "> [!NOTE]\n> ‸" },
    { name: "trong code giữ thụt lề", in: "```\n  if (a) {‸", want: "```\n  if (a) {\n  ‸" },
    { name: "trong code không tự thêm -", in: "```\n- a‸", want: null },
    { name: "đoạn thường → để trình duyệt", in: "chữ‸", want: null },
    { name: "năm không phải danh sách", in: "2026 là‸", want: null },
    { name: "đang bôi đen → không xử lý", in: "- «a»", want: null },
  ];
  for (const c of cases) assert.equal(run(MdEdit.onEnter, c.in), c.want, c.name);
});

test("Enter trong bảng: thêm hàng, hàng cuối trống thì thoát", () => {
  assert.equal(run(MdEdit.onEnter, "| a | b |\n| --- | --- |\n| 1 | 2‸ |"),
    "| a   | b   |\n| --- | --- |\n| 1   | 2   |\n| ‸    |     |");
  assert.equal(run(MdEdit.onEnter, "| a‸ | b |\n| --- | --- |\n| 1 | 2 |"),
    "| a   | b   |\n| --- | --- |\n| ‸    |     |\n| 1   | 2   |", "ở hàng tiêu đề → hàng mới dưới dòng kẻ");
  assert.equal(run(MdEdit.onEnter, "| a | b |\n| --- | --- |\n| ‸ | |"),
    "| a | b |\n| --- | --- |\n‸", "hàng cuối trống → bỏ hàng, thoát bảng");
});

test("Tab trong bảng: căn cột, sang ô kế, thêm hàng ở ô cuối; Shift+Tab lùi", () => {
  const src = (at) => `| Tên${at === 0 ? "‸" : ""} | Số |\n|:--|--:|\n| táo${at === 2 ? "‸" : ""} | 12${at === 3 ? "‸" : ""} |`;
  assert.equal(run(MdEdit.onTab, src(0), false), "| Tên | «Số»  |\n| :-- | --: |\n| táo | 12  |");
  assert.equal(run(MdEdit.onTab, src(2), false), "| Tên | Số  |\n| :-- | --: |\n| táo | «12»  |");
  assert.equal(run(MdEdit.onTab, src(3), false), "| Tên | Số  |\n| :-- | --: |\n| táo | 12  |\n| ‸    |     |", "ô cuối → thêm hàng");
  assert.equal(run(MdEdit.onTab, src(2), true), "| Tên | «Số»  |\n| :-- | --: |\n| táo | 12  |", "Shift+Tab ô đầu hàng → ô cuối hàng trên");
  assert.equal(run(MdEdit.onTab, src(0), true), "| «Tên» | Số  |\n| :-- | --: |\n| táo | 12  |", "Shift+Tab ô đầu bảng → đứng yên");
});

test("Tab trong khối code không coi | là bảng", () => {
  assert.equal(run(MdEdit.onTab, "```\n| a |‸\n| --- |\n```", false), "```\n| a |  ‸\n| --- |\n```");
});

test("formatTable căn đều theo ô dài nhất, giữ căn lề", () => {
  const { lines } = MdEdit.formatTable(["|a|bbbb|c|", "|:-:|-|--:|", "|xxxxx||1|"]);
  assert.deepEqual(lines, [
    "| a     | bbbb | c   |",
    "| :---: | ---- | --: |",
    "| xxxxx |      | 1   |",
  ]);
});

test("Tab ngoài bảng: danh sách thụt/lùi, chỗ khác chèn 2 khoảng trắng", () => {
  const cases = [
    { name: "thụt mục", in: "- a‸", back: false, want: "  - a‸" },
    { name: "lùi mục", in: "  - a‸", back: true, want: "- a‸" },
    { name: "mục trong trích dẫn", in: "> - a‸", back: false, want: ">   - a‸" },
    { name: "nhiều dòng", in: "«- a\n- b»", back: false, want: "«  - a\n  - b»" },
    { name: "chữ thường → 2 khoảng trắng", in: "ab‸c", back: false, want: "ab  ‸c" },
    { name: "Shift+Tab chữ thường có thụt", in: "  ab‸", back: true, want: "ab‸" },
    { name: "Shift+Tab không có gì để lùi → giữ nguyên", in: "ab‸", back: true, want: "ab‸" },
  ];
  for (const c of cases) assert.equal(run(MdEdit.onTab, c.in, c.back), c.want, c.name);
});

test("setPrefix: đặt / đổi / bỏ ký hiệu đầu dòng", () => {
  const cases = [
    { in: "việc‸", kind: "bullet", want: "- việc‸" },
    { in: "- việc‸", kind: "bullet", want: "việc‸" },
    { in: "- việc‸", kind: "task", want: "- [ ] việc‸" },
    { in: "- [x] việc‸", kind: "task", want: "việc‸" },
    { in: "1. việc‸", kind: "bullet", want: "- việc‸" },
    { in: "«a\nb»", kind: "number", want: "«1. a\n2. b»" },
    { in: "## Mục‸", kind: "h2", want: "Mục‸" },
    { in: "## Mục‸", kind: "h1", want: "# Mục‸" },
    { in: "- việc‸", kind: "h3", want: "### việc‸" },
    { in: "  - con‸", kind: "task", want: "  - [ ] con‸" },
    { in: "> ý‸", kind: "bullet", want: "> - ý‸" },
    { in: "«a\nb»", kind: "quote", want: "«> a\n> b»" },
    { in: "«> a\n> b»", kind: "quote", want: "«a\nb»" },
    { in: "‸", kind: "bullet", want: "- ‸" },
  ];
  for (const c of cases) assert.equal(run(MdEdit.setPrefix, c.in, c.kind), c.want, `${c.in} → ${c.kind}`);
});

test("wrap / link: bọc, bỏ bọc, chọn sẵn chỗ cần gõ", () => {
  assert.equal(run(MdEdit.wrap, "a «chữ» b", "**"), "a **«chữ»** b");
  assert.equal(run(MdEdit.wrap, "a **«chữ»** b", "**"), "a «chữ» b");
  assert.equal(run(MdEdit.wrap, "a «**chữ**» b", "**"), "a «chữ» b");
  assert.equal(run(MdEdit.wrap, "a ‸", "`"), "a `‸`");
  assert.equal(run(MdEdit.link, "xem «docs»"), "xem [docs](«https://»)");
  assert.equal(run(MdEdit.link, "«https://x.dev»"), "[‸](https://x.dev)");
});

test("insertBlock: bảng / đường kẻ / code / khối ghi chú cách dòng trống", () => {
  assert.equal(run(MdEdit.insertBlock, "đoạn‸", "table"),
    "đoạn\n\n| «Cột 1» | Cột 2 | Cột 3 |\n| ----- | ----- | ----- |\n|       |       |       |\n");
  assert.equal(run(MdEdit.insertBlock, "đoạn\n‸", "hr"), "đoạn\n\n---‸\n");
  assert.equal(run(MdEdit.insertBlock, "‸\n\nsau", "hr"), "---‸\n\nsau");
  assert.equal(run(MdEdit.insertBlock, "‸", "code"), "```\n‸\n```\n");
  assert.equal(run(MdEdit.insertBlock, "‸", "alert", "warning"), "> [!WARNING]\n> ‸\n");
  assert.equal(run(MdEdit.insertBlock, "«dòng 1\ndòng 2»", "alert", "tip"), "«> [!TIP]\n> dòng 1\n> dòng 2»\n");
});
