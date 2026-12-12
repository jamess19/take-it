// Test các hàm thuần của lịch tuần. Chạy: npm test (node --test, không cần thư viện ngoài).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// File giao diện là script thường (không phải module) → nạp như script trình duyệt rồi lấy biến ra.
// Chạy cùng ngữ cảnh với test để mảng/đối tượng so sánh được bằng deepEqual.
function load() {
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", "public", "js", f), "utf8");
  return vm.runInThisContext(`${read("time-utils.js")}\n${read("week-view.js")}\n({ TimeUtils, WeekView });`);
}
const { WeekView } = load();

const at = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const pad = (n) => String(n).padStart(2, "0");
const toLocal = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const startOf = (t) => new Date(t.start || t.due).getTime();

let seq = 0;
function task(fields) {
  seq += 1;
  return { id: `t${seq}`, title: `Việc ${seq}`, priority: "medium", done: false, duration: 0, createdAt: seq, ...fields };
}
// Việc bắt đầu lúc (y, m, d, h, min), kéo dài duration phút
function scheduled(y, m, d, h, min, duration, extra = {}) {
  const start = toLocal(at(y, m, d, h, min));
  const due = toLocal(at(y, m, d, h, min + duration));
  return task({ start, due, duration, ...extra });
}

test("weekStart trả về 0:00 thứ Hai của tuần", () => {
  const cases = [
    { name: "thứ Hai 0:00", ts: at(2026, 12, 14), want: at(2026, 12, 14) },
    { name: "giữa tuần", ts: at(2026, 12, 16, 15, 30), want: at(2026, 12, 14) },
    { name: "Chủ nhật 23:59 vẫn thuộc tuần trước", ts: at(2026, 12, 20, 23, 59), want: at(2026, 12, 14) },
    { name: "tuần vắt qua năm mới", ts: at(2027, 1, 1, 9), want: at(2026, 12, 28) },
  ];
  for (const c of cases) assert.equal(WeekView.weekStart(c.ts), c.want, c.name);
});

test("weekDays và shiftWeek luôn rơi đúng 0:00 kể cả qua tháng/năm", () => {
  const start = at(2026, 12, 28);
  const days = WeekView.weekDays(start);
  assert.equal(days.length, 7);
  assert.deepEqual(days.map((d) => new Date(d).getDate()), [28, 29, 30, 31, 1, 2, 3]);
  for (const d of days) assert.equal(new Date(d).getHours(), 0);
  assert.equal(WeekView.shiftWeek(start, 1), at(2027, 1, 4));
  assert.equal(WeekView.shiftWeek(start, -1), at(2026, 12, 21));
});

test("rangeLabel gọn khi cùng tháng, đủ ngày/tháng khi khác tháng", () => {
  assert.equal(WeekView.rangeLabel(at(2026, 12, 14)), "14 – 20/12");
  assert.equal(WeekView.rangeLabel(at(2026, 12, 28)), "28/12 – 3/1");
});

test("build chia việc vào đúng ngày, biên đầu/cuối tuần", () => {
  const start = at(2026, 12, 14);
  const now = at(2026, 12, 16, 10);
  const mondayMidnight = scheduled(2026, 12, 14, 0, 0, 30);
  const sundayLate = scheduled(2026, 12, 20, 23, 30, 20);
  const nextMonday = scheduled(2026, 12, 21, 0, 0, 30);
  const prevSunday = scheduled(2026, 12, 13, 23, 59, 0, { done: true });
  const model = WeekView.build([mondayMidnight, sundayLate, nextMonday, prevSunday], start, { startOf, now });

  assert.deepEqual(model.days[0].tasks.map((t) => t.id), [mondayMidnight.id]);
  assert.deepEqual(model.days[6].tasks.map((t) => t.id), [sundayLate.id]);
  assert.equal(model.count, 2, "việc tuần sau và việc đã xong tuần trước không tính");
  assert.equal(model.minutes, 50);
  assert.equal(model.days[2].isToday, true);
  assert.equal(model.days.filter((d) => d.isToday).length, 1);
});

test("build sắp theo giờ, cùng giờ thì ưu tiên cao trước; cộng thời lượng cả việc đã xong", () => {
  const start = at(2026, 12, 14);
  const late = scheduled(2026, 12, 15, 14, 0, 60);
  const earlyLow = scheduled(2026, 12, 15, 9, 0, 30, { priority: "low" });
  const earlyHigh = scheduled(2026, 12, 15, 9, 0, 45, { priority: "high", done: true });
  const model = WeekView.build([late, earlyLow, earlyHigh], start, { startOf, now: at(2026, 12, 14, 8) });

  assert.deepEqual(model.days[1].tasks.map((t) => t.id), [earlyHigh.id, earlyLow.id, late.id]);
  assert.equal(model.days[1].minutes, 135);
});

test("build: việc không có hạn và việc tồn từ trước", () => {
  const start = at(2026, 12, 14);
  const noDate = task({ due: null });
  const noDateDone = task({ due: null, done: true });
  const overdueOld = scheduled(2026, 12, 10, 9, 0, 30);
  const doneOld = scheduled(2026, 12, 10, 10, 0, 30, { done: true });
  const tasks = [noDate, noDateDone, overdueOld, doneOld];

  const current = WeekView.build(tasks, start, { startOf, now: at(2026, 12, 16, 10) });
  assert.deepEqual(current.unscheduled.map((t) => t.id), [noDate.id], "việc không hạn đã xong thì ẩn");
  assert.deepEqual(current.carried.map((t) => t.id), [overdueOld.id], "chỉ việc chưa xong");

  const future = WeekView.build(tasks, WeekView.shiftWeek(start, 1), { startOf, now: at(2026, 12, 16, 10) });
  assert.deepEqual(future.carried, [], "xem tuần khác thì không kéo việc tồn vào");
  assert.equal(future.isCurrent, false);
});

test("build tuần trống", () => {
  const model = WeekView.build([], at(2026, 12, 14), { startOf, now: at(2026, 12, 16) });
  assert.equal(model.count, 0);
  assert.equal(model.minutes, 0);
  assert.ok(model.days.every((d) => d.tasks.length === 0));
});

test("render thoát ký tự HTML trong tên việc và hiện khung giờ", () => {
  const start = at(2026, 12, 14);
  const now = at(2026, 12, 14, 8);
  const t = scheduled(2026, 12, 14, 9, 0, 90, { title: "<b>x</b>" });
  const model = WeekView.build([t], start, { startOf, now });
  const escapeHtml = (s) => s.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = WeekView.render(model, { category: () => "today", escapeHtml, startOf, now });
  assert.ok(html.includes("&lt;b&gt;x&lt;/b&gt;"));
  assert.ok(!html.includes("<b>x</b>"));
  assert.ok(html.includes("09:00–10:30"));
  assert.ok(html.includes("Tuần 14 – 20/12"));
});

test("tuần có đổi giờ mùa hè (chạy với TZ có DST) vẫn đủ 7 ngày lúc 0:00", () => {
  const start = WeekView.weekStart(at(2027, 3, 31, 12)); // EU đổi giờ 28/3, Mỹ 14/3
  for (const s of [start, WeekView.weekStart(at(2027, 3, 14, 12))]) {
    const days = WeekView.weekDays(s);
    for (const d of days) assert.equal(new Date(d).getHours(), 0);
    assert.equal(new Date(WeekView.shiftWeek(s, 1)).getDay(), 1);
  }
});
