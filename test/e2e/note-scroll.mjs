// Test trên Chrome thật (headless, điều khiển qua DevTools Protocol): gõ / dán giữa ghi chú dài không làm trang nhảy.
// Chạy: npm run test:e2e   (đường dẫn Chrome khác mặc định macOS → đặt CHROME_PATH)
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const INDEX = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "public", "index.html")).href;
const PORT = 9400 + Math.floor(Math.random() * 500);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "take-it-e2e-"));
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  "--window-size=1200,1000", "about:blank"], { stdio: "ignore" });
after(async () => {
  const exited = new Promise((r) => chrome.once("exit", r));
  chrome.kill();
  await exited; // Chrome còn ghi hồ sơ cho đến khi thoát hẳn
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); // Chrome có thể còn ghi vài file sau khi thoát
});

let ws;
let seq = 0;
const pending = new Map();
async function connect() {
  for (let i = 0; i < 50 && !ws; i++) {
    try {
      const page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === "page");
      if (page) ws = new WebSocket(page.webSocketDebuggerUrl);
    } catch { /* Chrome chưa sẵn sàng */ }
    if (!ws) await sleep(200);
  }
  assert.ok(ws, `Không mở được Chrome tại ${CHROME}`);
  await new Promise((r) => ws.addEventListener("open", r));
  ws.addEventListener("message", (m) => {
    const d = JSON.parse(m.data);
    pending.get(d.id)?.(d);
    pending.delete(d.id);
  });
}
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true });
  if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description);
  return r.result.result.value;
}
async function open(url) {
  await send("Page.navigate", { url });
  await sleep(1500);
}

test("gõ và dán giữa ghi chú dài: vị trí cuộn giữ nguyên, chữ chèn đúng chỗ con trỏ", async () => {
  await connect();
  await open(INDEX);
  const body = Array.from({ length: 150 }, (_, i) => `- dòng số ${i + 1} nội dung ghi chú`).join("\n");
  await evaluate(`(() => {
    const now = Date.now();
    localStorage.clear();
    localStorage.setItem("todo.tasks.v1", JSON.stringify([{ id: "t1", title: "Việc", note: "", start: null, duration: 0, due: null,
      remindBefore: -1, priority: "medium", done: false, createdAt: now, updatedAt: now }]));
    localStorage.setItem("todo.notes.v1", JSON.stringify([{ id: "n1", taskId: "t1", title: "Dài", body: ${JSON.stringify(body)},
      createdAt: now, updatedAt: now, deleted: false }]));
  })()`);
  // Đổi hash trên cùng trang không tải lại → cần reload để app đọc dữ liệu vừa nạp
  await evaluate(`location.hash = "#note/n1"; location.reload()`);
  await sleep(1500);
  assert.equal(await evaluate(`document.querySelector("#note-dialog").open`), true);

  await evaluate(`document.querySelector("#note-mode").click()`); // sang chế độ Sửa
  const top = await evaluate(`(() => {
    const ed = document.querySelector("#note-editor");
    const mark = "dòng số 100 nội dung";
    const i = ed.value.indexOf(mark) + mark.length;
    ed.focus();
    ed.setSelectionRange(i, i);
    const box = document.querySelector("#note-scroll");
    box.scrollTop = ed.offsetTop + (ed.scrollHeight * 100) / 150 - 300;
    window.__jumps = [];
    box.addEventListener("scroll", () => window.__jumps.push(Math.round(box.scrollTop)));
    return Math.round(box.scrollTop);
  })()`);
  assert.ok(top > 1000, `cần cuộn xuống sâu để test có ý nghĩa (đang ${top})`);

  for (const ch of "abc") await send("Input.insertText", { text: ch });
  await send("Input.insertText", { text: "\n- dán 1\n- dán 2\n- dán 3" });
  await sleep(150);

  assert.equal(await evaluate(`Math.round(document.querySelector("#note-scroll").scrollTop)`), top);
  // Sự kiện cuộn phát trễ 1 khung hình → có thể có 1 lần đúng bằng vị trí ban đầu (do test tự cuộn); không được có giá trị khác
  const jumps = await evaluate(`window.__jumps`);
  assert.deepEqual(jumps.filter((y) => y !== top), [], `vị trí cuộn bị nhảy: ${jumps.join(", ")}`);
  assert.ok(await evaluate(`document.querySelector("#note-editor").value.includes("dòng số 100 nội dungabc\\n- dán 1")`));
  await evaluate(`document.querySelector("#note-save").click()`); // lưu để lần tải lại sau không bị hỏi "rời trang?"
});

test("Xem → Sửa → Xem: giữ đúng đoạn đang đọc, con trỏ đặt ở đầu đoạn đó", async () => {
  const body = Array.from({ length: 80 }, (_, i) => `Đoạn ${i + 1}: nội dung đủ dài để chiếm chỗ trên màn hình.`).join("\n\n");
  await evaluate(`localStorage.setItem("todo.notes.v1", JSON.stringify([{ id: "n2", taskId: "t1", title: "Đọc", body: ${JSON.stringify(body)},
    createdAt: Date.now(), updatedAt: Date.now(), deleted: false }])); location.hash = "#note/n2"; location.reload()`);
  await sleep(1500);
  const topBlock = `(() => {
    const top = document.querySelector("#note-scroll").getBoundingClientRect().top;
    const b = [...document.querySelectorAll("#note-preview > [data-line]")].find((x) => x.getBoundingClientRect().bottom > top + 1);
    return b.textContent.split(":")[0];
  })()`;
  await evaluate(`(() => {
    const p = [...document.querySelectorAll("#note-preview p")].find((x) => x.textContent.startsWith("Đoạn 40:"));
    const box = document.querySelector("#note-scroll");
    box.scrollTop += p.getBoundingClientRect().top - box.getBoundingClientRect().top;
  })()`);
  assert.equal(await evaluate(topBlock), "Đoạn 40");

  await evaluate(`document.querySelector("#note-mode").click()`); // sang Sửa
  const caret = await evaluate(`(() => { const ed = document.querySelector("#note-editor"); return ed.value.slice(ed.selectionStart, ed.selectionStart + 8); })()`);
  assert.equal(caret, "Đoạn 40:");
  const caretOnScreen = await evaluate(`(() => {
    const box = document.querySelector("#note-scroll").getBoundingClientRect();
    const ed = document.querySelector("#note-editor").getBoundingClientRect();
    return ed.top < box.bottom && ed.bottom > box.top;
  })()`);
  assert.ok(caretOnScreen);

  await evaluate(`document.querySelector("#note-mode").click()`); // về Xem
  const back = Number((await evaluate(topBlock)).replace("Đoạn ", ""));
  assert.ok(back >= 39 && back <= 40, `về Xem lệch chỗ: đang ở đoạn ${back}`);
});
