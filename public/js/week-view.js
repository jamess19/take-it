// Lịch tuần: chia việc vào 7 ngày (T2 → CN) theo giờ bắt đầu, cộng thời lượng mỗi ngày, dựng HTML.
const WeekView = (() => {
  const WEEKDAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
  const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

  // Dùng setDate thay vì cộng mili giây để ngày đổi giờ mùa hè (DST) vẫn đúng 0:00
  function addDays(ts, n) {
    const d = new Date(ts);
    d.setDate(d.getDate() + n);
    return d.getTime();
  }

  // 0:00 thứ Hai của tuần chứa ts
  function weekStart(ts) {
    const d = new Date(TimeUtils.startOfDay(ts));
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d.getTime();
  }

  const shiftWeek = (start, weeks) => addDays(start, weeks * 7);
  const weekDays = (start) => WEEKDAYS.map((_, i) => addDays(start, i));

  const dm = (ts) => { const d = new Date(ts); return `${d.getDate()}/${d.getMonth() + 1}`; };

  // "14 – 20/12" (cùng tháng) hoặc "28/12 – 3/1"
  function rangeLabel(start) {
    const end = addDays(start, 6);
    const s = new Date(start);
    const e = new Date(end);
    return s.getMonth() === e.getMonth() ? `${s.getDate()} – ${dm(end)}` : `${dm(start)} – ${dm(end)}`;
  }

  function byTime(startOf) {
    return (a, b) => startOf(a) - startOf(b)
      || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
      || (a.createdAt || 0) - (b.createdAt || 0);
  }

  // tasks: việc còn sống (đã lọc theo tìm kiếm). startOf(t): mốc bắt đầu (ms).
  // - days: việc có giờ bắt đầu trong tuần, kể cả việc đã xong
  // - carried: việc chưa xong bắt đầu trước tuần này — chỉ khi đang xem tuần hiện tại, để không sót
  // - unscheduled: việc chưa xong không có hạn
  function build(tasks, start, { startOf, now = Date.now() }) {
    const end = shiftWeek(start, 1);
    const isCurrent = start <= now && now < end;
    const days = weekDays(start).map((date) => ({ date, tasks: [], minutes: 0, isToday: TimeUtils.isSameDay(date, now) }));
    const carried = [];
    const unscheduled = [];

    for (const t of tasks) {
      if (!t.due) {
        if (!t.done) unscheduled.push(t);
        continue;
      }
      const s = startOf(t);
      if (s >= start && s < end) {
        const day = days.find((d, i) => i === 6 || s < days[i + 1].date);
        day.tasks.push(t);
        day.minutes += t.duration || 0;
      } else if (s < start && !t.done && isCurrent) {
        carried.push(t);
      }
    }
    const cmp = byTime(startOf);
    days.forEach((d) => d.tasks.sort(cmp));
    carried.sort(cmp);
    unscheduled.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || (a.createdAt || 0) - (b.createdAt || 0));

    return {
      start,
      isCurrent,
      days,
      carried,
      unscheduled,
      count: days.reduce((n, d) => n + d.tasks.length, 0),
      minutes: days.reduce((n, d) => n + d.minutes, 0),
    };
  }

  // ---------- Dựng HTML ----------
  const summary = (count, minutes) =>
    `${count} việc${minutes ? ` · ${TimeUtils.duration(minutes * TimeUtils.MIN)}` : ""}`;

  const dayLabel = (ts) => `${WEEKDAYS[(new Date(ts).getDay() + 6) % 7]} ${dm(ts)}`;

  const CHECK_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>`;

  // opts: { category, escapeHtml, startOf, now }
  function cardHtml(t, timeText, { category, escapeHtml, now }) {
    const cat = category(t, now);
    const cls = ["wk-task", `prio-${t.priority}`, cat === "done" && "is-done", cat === "overdue" && "is-overdue", cat === "doing" && "is-doing"]
      .filter(Boolean).join(" ");
    return `
      <li class="${cls}" data-id="${t.id}">
        <button class="check" data-action="toggle" aria-label="${t.done ? "Đánh dấu chưa xong" : "Đánh dấu đã xong"}">${CHECK_SVG}</button>
        <div class="wk-body" data-action="edit">
          ${timeText ? `<span class="wk-time">${cat === "doing" ? "▶ " : ""}${timeText}</span>` : ""}
          <span class="wk-title">${escapeHtml(t.title)}</span>
        </div>
      </li>`;
  }

  // "09:00–10:30" khi kết thúc cùng ngày, ngược lại chỉ giờ bắt đầu
  function timeRange(t, startOf) {
    const s = startOf(t);
    const e = TimeUtils.parse(t.due);
    return e > s && TimeUtils.isSameDay(s, e) ? `${TimeUtils.hhmm(s)}–${TimeUtils.hhmm(e)}` : TimeUtils.hhmm(s);
  }

  function extraHtml(title, tasks, timeOf, opts, cls = "") {
    if (!tasks.length) return "";
    return `
      <div class="group ${cls}">
        <h2 class="group-title">${title} <span>${tasks.length}</span></h2>
        <ul class="wk-tasks wk-extra-list">${tasks.map((t) => cardHtml(t, timeOf(t), opts)).join("")}</ul>
      </div>`;
  }

  function render(model, opts) {
    const { startOf } = opts;
    const daysHtml = model.days.map((d) => `
      <section class="${["wk-day", d.isToday && "is-today", !d.tasks.length && "is-empty"].filter(Boolean).join(" ")}">
        <header class="wk-day-head"><b>${dayLabel(d.date)}</b><small>${d.tasks.length ? summary(d.tasks.length, d.minutes) : "Trống"}</small></header>
        <ul class="wk-tasks">${d.tasks.map((t) => cardHtml(t, timeRange(t, startOf), opts)).join("")}</ul>
      </section>`).join("");

    return `
      <div class="wk-head">
        <div class="wk-nav">
          <button type="button" class="icon-btn wk-arrow" data-week="-1" aria-label="Tuần trước" title="Tuần trước">‹</button>
          <b class="wk-range">Tuần ${rangeLabel(model.start)}</b>
          <button type="button" class="icon-btn wk-arrow" data-week="1" aria-label="Tuần sau" title="Tuần sau">›</button>
          ${model.isCurrent ? "" : `<button type="button" class="chip-btn" data-week="0">Tuần này</button>`}
        </div>
        <span class="wk-total">${model.count ? `Tổng: ${summary(model.count, model.minutes)}` : "Tuần này chưa có việc nào"}</span>
      </div>
      <div class="wk-grid">${daysHtml}</div>
      ${extraHtml("Chưa xong từ trước", model.carried, (t) => TimeUtils.formatDue(startOf(t)), opts, "group-overdue")}
      ${extraHtml("Chưa xếp lịch", model.unscheduled, () => "", opts)}`;
  }

  return { weekStart, shiftWeek, weekDays, rangeLabel, build, render };
})();
