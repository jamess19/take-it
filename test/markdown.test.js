// Test Markdown rút gọn của ghi chú. Chạy: npm test
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const Markdown = vm.runInThisContext(
  `${fs.readFileSync(path.join(__dirname, "..", "public", "js", "markdown.js"), "utf8")}\nMarkdown;`,
);

test("render: các khối cơ bản", () => {
  const cases = [
    { name: "mục ##", src: "## Mục tiêu", want: "<h3>Mục tiêu</h3>" },
    { name: "# và ###", src: "# A\n### B", want: "<h2>A</h2><h4>B</h4>" },
    { name: "đoạn nhiều dòng", src: "dòng 1\ndòng 2", want: "<p>dòng 1<br>dòng 2</p>" },
    { name: "hai đoạn", src: "a\n\nb", want: "<p>a</p><p>b</p>" },
    { name: "gạch đầu dòng", src: "- a\n- b", want: "<ul><li>a</li><li>b</li></ul>" },
    { name: "danh sách số", src: "1. a\n2. b", want: "<ol><li>a</li><li>b</li></ol>" },
    { name: "lồng nhau", src: "- a\n  - b\n- c", want: "<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>" },
    { name: "đổi loại danh sách cùng cấp", src: "- a\n1. b", want: "<ul><li>a</li></ul><ol><li>b</li></ol>" },
    { name: "đường kẻ", src: "a\n\n---\n\nb", want: "<p>a</p><hr><p>b</p>" },
    { name: "trích dẫn", src: "> chú ý\n> dòng 2", want: "<blockquote><p>chú ý<br>dòng 2</p></blockquote>" },
    { name: "khối code giữ nguyên", src: "```\n**x** <b>\n```", want: "<pre><code>**x** &lt;b&gt;</code></pre>" },
    { name: "rỗng", src: "", want: "" },
    { name: "chỉ khoảng trắng", src: "  \n\n ", want: "" },
    { name: "gạch đầu dòng trống (mẫu báo cáo)", src: "## Đã làm\n- ", want: "<h3>Đã làm</h3><ul><li></li></ul>" },
  ];
  for (const c of cases) assert.equal(Markdown.render(c.src), c.want, c.name);
});

test("render: định dạng trong dòng", () => {
  const cases = [
    { src: "**đậm** và *nghiêng*", want: "<p><strong>đậm</strong> và <em>nghiêng</em></p>" },
    { src: "`a**b**`", want: "<p><code>a**b**</code></p>" },
    { src: "~~bỏ~~", want: "<p><del>bỏ</del></p>" },
    { src: "[docs](https://x.dev/a)", want: '<p><a href="https://x.dev/a" target="_blank" rel="noopener noreferrer">docs</a></p>' },
    { src: "2 * 3 * 4", want: "<p>2 * 3 * 4</p>" },
  ];
  for (const c of cases) assert.equal(Markdown.render(c.src), c.want, c.src);
});

test("render: thoát HTML, không cho link javascript:", () => {
  assert.equal(Markdown.render("<img src=x onerror=alert(1)>"), "<p>&lt;img src=x onerror=alert(1)&gt;</p>");
  assert.equal(Markdown.render("[x](javascript:alert(1))"), "<p>[x](javascript:alert(1))</p>");
  assert.equal(Markdown.render('**"a"**'), "<p><strong>&quot;a&quot;</strong></p>");
});

test("render: ô việc đánh số theo thứ tự, ô trong trích dẫn chỉ để xem", () => {
  const html = Markdown.render("- [ ] một\n- [x] hai\n> - [ ] trích\n\n1. [ ] ba");
  assert.match(html, /<li class="md-task"><label><input type="checkbox" data-task="0"><span>một<\/span>/);
  assert.match(html, /<li class="md-task is-checked"><label><input type="checkbox" data-task="1" checked><span>hai<\/span>/);
  assert.match(html, /<input type="checkbox" disabled><span>trích<\/span>/);
  assert.match(html, /data-task="2"><span>ba<\/span>/);
});

test("toggleTask đảo đúng ô, bỏ qua khối code và trích dẫn", () => {
  const src = "- [ ] a\n```\n- [ ] trong code\n```\n> - [ ] trích\n  - [X] b\n1. [ ] c";
  assert.equal(Markdown.toggleTask(src, 0), src.replace("- [ ] a", "- [x] a"));
  assert.equal(Markdown.toggleTask(src, 1), src.replace("[X] b", "[ ] b"));
  assert.equal(Markdown.toggleTask(src, 2), src.replace("1. [ ] c", "1. [x] c"));
  assert.equal(Markdown.toggleTask(src, 3), src, "ngoài phạm vi → giữ nguyên");
});

test("toggleTask và render đếm ô việc giống nhau", () => {
  const src = "- [ ] a\n```\n- [ ] x\n```\n> - [ ] q\n- [ ] b";
  const ids = [...Markdown.render(src).matchAll(/data-task="(\d+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(ids, [0, 1]);
  assert.match(Markdown.toggleTask(src, 1), /- \[x\] b$/);
});

test("plain bỏ ký hiệu Markdown", () => {
  assert.equal(Markdown.plain("🕒 10:00\n\n## Mục tiêu\n- [x] **xong** việc\n1. `code`\n> ý\n---\n[link](https://a.b)"),
    "🕒 10:00 Mục tiêu xong việc code ý link");
  assert.equal(Markdown.plain(""), "");
});

test("continueList khi nhấn Enter", () => {
  const cases = [
    { before: "- việc", want: { prefix: "- " } },
    { before: "  * việc", want: { prefix: "  * " } },
    { before: "- [x] xong", want: { prefix: "- [ ] " } },
    { before: "9. việc", want: { prefix: "10. " } },
    { before: "1) việc", want: { prefix: "2) " } },
    { before: "- ", want: { exit: true } },
    { before: "- [ ] ", want: { exit: true } },
    { before: "đoạn thường", want: null },
    { before: "2026 là năm", want: null },
    { before: "-không cách", want: null },
  ];
  for (const c of cases) assert.deepEqual(Markdown.continueList(c.before), c.want, c.before);
});

test("setLinePrefix đổi/bỏ ký hiệu đầu dòng", () => {
  const cases = [
    { line: "việc", kind: "bullet", want: "- việc" },
    { line: "- việc", kind: "bullet", want: "việc" },
    { line: "- việc", kind: "task", want: "- [ ] việc" },
    { line: "- [x] việc", kind: "task", want: "việc" },
    { line: "- [ ] việc", kind: "bullet", want: "- việc" },
    { line: "  - con", kind: "task", want: "  - [ ] con" },
    { line: "## Mục", kind: "heading", want: "Mục" },
    { line: "- việc", kind: "heading", want: "## việc" },
    { line: "1. việc", kind: "bullet", want: "- việc" },
    { line: "", kind: "bullet", want: "- " },
  ];
  for (const c of cases) assert.equal(Markdown.setLinePrefix(c.line, c.kind), c.want, `${c.line} → ${c.kind}`);
});

test("shiftLines thụt và lùi", () => {
  assert.equal(Markdown.shiftLines("- a\n- b", 1), "  - a\n  - b");
  assert.equal(Markdown.shiftLines("  - a\n- b\n\t- c", -1), "- a\n- b\n- c");
});
