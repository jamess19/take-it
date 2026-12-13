// Test hiển thị ghi chú (GFM qua marked). Chạy: npm test
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const js = (f) => fs.readFileSync(path.join(__dirname, "..", "public", "js", f), "utf8");
const Markdown = vm.runInThisContext(`${js("vendor/marked.umd.js")}\n${js("markdown.js")}\nMarkdown;`);
const render = (src) => Markdown.render(src).replace(/ data-line="\d+"/g, "").replace(/\n/g, "");

test("render: khối GFM cơ bản", () => {
  const cases = [
    { name: "tiêu đề 1–6", src: "# A\n###### F\nx", want: "<h1>A</h1><h6>F</h6><p>x</p>" },
    { name: "xuống dòng 1 lần = <br>", src: "dòng 1\ndòng 2", want: "<p>dòng 1<br>dòng 2</p>" },
    { name: "danh sách số bắt đầu từ 3", src: "3. a\n4. b", want: '<ol start="3"><li>a</li><li>b</li></ol>' },
    { name: "lồng nhau", src: "- a\n  - b", want: "<ul><li>a<ul><li>b</li></ul></li></ul>" },
    { name: "gạch ngang", src: "~~bỏ~~", want: "<p><del>bỏ</del></p>" },
    { name: "link tự nhận", src: "xem https://x.dev", want: '<p>xem <a href="https://x.dev" target="_blank" rel="noopener noreferrer">https://x.dev</a></p>' },
    { name: "khối code có ngôn ngữ", src: "```js\nlet a = '<b>';\n```", want: '<pre><code class="language-js">let a = &#39;&lt;b&gt;&#39;;</code></pre>' },
    { name: "rỗng", src: "", want: "" },
  ];
  for (const c of cases) assert.equal(render(c.src), c.want, c.name);
});

test("render: bảng có căn lề", () => {
  const html = render("| Tên | Số |\n| :-- | --: |\n| a | 1 |");
  assert.match(html, /<th align="left">Tên<\/th><th align="right">Số<\/th>/);
  assert.match(html, /<td align="left">a<\/td><td align="right">1<\/td>/);
});

test("render: khối ghi chú kiểu GitHub", () => {
  const cases = [
    { kind: "NOTE", cls: "note", title: "Ghi chú" },
    { kind: "tip", cls: "tip", title: "Mẹo" },
    { kind: "IMPORTANT", cls: "important", title: "Quan trọng" },
    { kind: "WARNING", cls: "warning", title: "Cảnh báo" },
    { kind: "CAUTION", cls: "caution", title: "Thận trọng" },
  ];
  for (const c of cases) {
    assert.equal(render(`> [!${c.kind}]\n> Nội dung **đậm**`),
      `<div class="md-alert md-alert-${c.cls}"><p class="md-alert-title">${c.title}</p><p>Nội dung <strong>đậm</strong></p></div>`, c.kind);
  }
  assert.equal(render("> trích dẫn thường"), "<blockquote><p>trích dẫn thường</p></blockquote>");
  assert.equal(render("> [!OTHER]\n> x"), "<blockquote><p>[!OTHER]<br>x</p></blockquote>", "loại lạ → trích dẫn thường");
});

test("render: chặn HTML và URL nguy hiểm (XSS)", () => {
  const cases = [
    { src: "<script>alert(1)</script>", bad: /<script/i },
    { src: "<img src=x onerror=alert(1)>", bad: /<img/i },
    { src: "a <b onmouseover=alert(1)>x</b>", bad: /<b /i },
    { src: "[x](javascript:alert(1))", bad: /href/i },
    { src: "[x](JaVaScRiPt:alert(1))", bad: /href/i },
    { src: "[x](data:text/html,<script>alert(1)</script>)", bad: /href|<script/i },
    { src: "![x](javascript:alert(1))", bad: /<img/i },
    { src: '[x](https://a.b "t\\" onmouseover=\\"alert(1)")', bad: /" onmouseover=/i },
  ];
  for (const c of cases) assert.doesNotMatch(Markdown.render(c.src), c.bad, c.src);
  assert.match(render("<b>x</b>"), /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(render("![logo](https://a.b/l.png)"), /<img src="https:\/\/a.b\/l.png" alt="logo" loading="lazy">/);
  assert.match(render("[mail](mailto:a@b.c)"), /href="mailto:a@b.c"/);
});

test("render: ô việc đánh số theo thứ tự, kể cả trong trích dẫn / khối ghi chú", () => {
  const html = render("- [ ] một\n- [x] **hai**\n  - [ ] con\n\n> - [ ] trích\n\n> [!NOTE]\n> - [x] trong ghi chú");
  assert.match(html, /<li class="md-task"><label><input type="checkbox" data-task="0"><span>một<\/span><\/label><\/li>/);
  assert.match(html, /<li class="md-task is-checked"><label><input type="checkbox" data-task="1" checked><span><strong>hai<\/strong><\/span><\/label><ul>/);
  assert.match(html, /data-task="2"><span>con/);
  assert.match(html, /data-task="3"><span>trích/);
  assert.match(html, /data-task="4" checked><span>trong ghi chú/);
});

test("toggleTask khớp với thứ tự render, bỏ qua khối code và ô không có chữ", () => {
  const src = "- [ ] a\n```\n- [ ] trong code\n```\n- [ ] \n> - [X] b\n1. [ ] c";
  const ids = [...Markdown.render(src).matchAll(/data-task="(\d+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(ids, [0, 1, 2]);
  assert.equal(Markdown.toggleTask(src, 0), src.replace("- [ ] a", "- [x] a"));
  assert.equal(Markdown.toggleTask(src, 1), src.replace("[X] b", "[ ] b"));
  assert.equal(Markdown.toggleTask(src, 2), src.replace("1. [ ] c", "1. [x] c"));
  assert.equal(Markdown.toggleTask(src, 3), src, "ngoài phạm vi → giữ nguyên");
});

test("render: mục rỗng của mẫu báo cáo không hiện, khối có data-line đúng dòng", () => {
  const src = "🕒 09:00\n\n## Mục tiêu\n\n\n## Đã làm\n- \n\n## Vướng mắc\n- việc A\n\n## Bước tiếp theo\n- ";
  const html = Markdown.render(src);
  assert.doesNotMatch(html, /Mục tiêu|Đã làm|Bước tiếp theo/);
  assert.match(html, /<p data-line="0">🕒 09:00<\/p>/);
  assert.match(html, /<h2 data-line="8">Vướng mắc<\/h2>/);
  assert.match(html, /<ul data-line="9">/);
  assert.doesNotMatch(html, /<li><\/li>/);
});

test("render: mục cha có mục con có nội dung thì vẫn hiện", () => {
  assert.match(render("## Cha\n### Con\nnội dung"), /<h2>Cha<\/h2><h3>Con<\/h3>/);
});

test("plain bỏ ký hiệu Markdown", () => {
  assert.equal(
    Markdown.plain("## Mục tiêu\n- [x] **xong** việc\n> [!NOTE]\n> ý\n| a | b |\n| --- | --- |\n| 1 | 2 |\n[link](https://a.b)"),
    "Mục tiêu xong việc ý a b 1 2 link",
  );
  assert.equal(Markdown.plain(""), "");
});

test("relaxIndent: đoạn thụt sâu không thuộc danh sách → chữ thường / danh sách, không thành khối code", () => {
  const cases = [
    { name: "danh sách thụt sau dòng trống (không có danh sách trước)", src: "Ý chính\n\n    - a\n      - b",
      want: "Ý chính\n\n- a\n  - b" },
    { name: "trích dẫn thụt sâu bên trong", src: ">     \"Xin chào\" → model", want: "> \"Xin chào\" → model" },
    { name: "đoạn văn thụt sâu", src: "\n    chữ dài\n    dòng 2", want: "\nchữ dài\ndòng 2" },
    { name: "mục con sau dòng trống trong danh sách → giữ (vẫn là mục con)", src: "- a\n\n    - b", want: "- a\n\n    - b" },
    { name: "mục con liền dưới → giữ", src: "- a\n    - b", want: "- a\n    - b" },
    { name: "dòng nối tiếp đoạn văn → giữ", src: "chữ\n    tiếp", want: "chữ\n    tiếp" },
    { name: "khối ``` giữ nguyên thụt lề", src: "```\n    code\n```", want: "```\n    code\n```" },
    { name: "Tab tính là 4 cột", src: "\t- a\n\t\t- b", want: "- a\n    - b" },
  ];
  for (const c of cases) assert.equal(Markdown.relaxIndent(c.src), c.want, c.name);
});

test("render: ví dụ thật — trích dẫn cắt ngang danh sách rồi thụt tiếp → không còn khối code", () => {
  const src = "- LLM\n    - Quy trình:\n>     \"Xin chào\" → tokenizer.encode → model\n\n    - Sampling\n      - Temperature\n        - [ ] T thấp";
  const html = Markdown.render(src);
  assert.doesNotMatch(html, /<pre|<code/);
  assert.match(html, /<blockquote data-line="2">\s*<p>&quot;Xin chào&quot;/);
  assert.match(html, /<li>Sampling<ul>\s*<li>Temperature<ul>\s*<li class="md-task"><label><input type="checkbox" data-task="0">/);
  assert.equal(Markdown.toggleTask(src, 0), src.replace("- [ ] T thấp", "- [x] T thấp"));
});

test("render: khối code bằng ``` vẫn là khối code", () => {
  assert.match(Markdown.render("```\n    if (a) {}\n```"), /<pre data-line="0"><code>    if \(a\) \{\}/);
});
