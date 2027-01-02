// Channel calendars and the dated records this person can already see.
import { draw, el, icon, nameOf, onDay, shortDay } from "./ui.js";
import { DESK, P, channelOf, health, run } from "./platform.js";
import { openWindow } from "./os.js";
import { receiptOf } from "./parts.js";
import { choice, editForm, field } from "./editor.js";
import { invite, joinButton, joinCall } from "./calls.js";
import { openApp } from "./thin.js";

const pad = (v) => String(v).padStart(2, "0");
const dateOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeOf = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const print = (d, format) => d.toLocaleDateString("en-US", format);
const hour = (ms) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const button = (text, onclick, glyph, className = "") => el("button", { type: "button", onclick, className }, glyph && icon(glyph, 17), text);
const note = (text) => el("p", { className: "soft" }, text);
const send = (name, body, what) => run(DESK, `desk.${name}`, body, { place: "calendar", what });
const audience = (c) => c.kind === "assistant" ? "Only me" : c.kind === "direct" ? `Chat with ${nameOf(c.members.people.find((id) => id !== P.person))}` : `#${c.name}`;
const label = (c) => c.owner === "service_setup" ? c.name : `${c.name} · ${audience(channelOf(c.channel))}`;

function datedRecords() {
  return P.records.flatMap((r) => {
    const leave = r.app === "app_hr" && r.kind === "leave" && r.stage === "Approved";
    const booking = r.app === "app_rooms" && r.stage === "Booked";
    if (!leave && !booking) return [];
    const day = leave ? r.fields.from : r.fields.on;
    return [{ ...r, day, last: leave ? r.fields.to : day, calendar: "records", start: +onDay(day),
      title: leave ? `${nameOf(r.owner)} away` : r.title, detail: leave ? `Through ${shortDay(r.fields.to)}` : `${r.fields.room} · ${r.fields.time}` }];
  });
}

export function openCalendar() {
  return openWindow("calendar", { title: "Calendar", glyph: "calendar", accent: "#e79c7b", wide: 2 }, (w) => {
    const state = { day: dateOf(new Date()), calendar: "", person: P.person };
    const body = el("div", { className: "body schedule" });
    const again = (change) => { Object.assign(state, change); w.update(); };
    function addCalendar() {
      const name = el("input", { required: true, maxLength: 60, placeholder: "e.g. Project milestones" });
      const channels = [...P.channels].sort((a, b) => (b.kind === "assistant") - (a.kind === "assistant"));
      const channel = choice(channels.map((c) => [c.id, audience(c)]));
      editForm("Add calendar", [field("Calendar name", name), field("Share with", channel),
        note("Everyone in the chosen conversation can see events and schedule their own.")], "Add calendar", async () => {
        const r = await send("add_calendar", { name: name.value.trim(), channel: channel.value }, `Add calendar ${name.value.trim()}`);
        if (r.ok) again({ calendar: `cal_${r.id.slice(4)}` });
        return r;
      });
    }
    function removeCalendar(c) {
      editForm(`Remove ${c.name}?`, [note("This removes the empty calendar for everyone who shares it.")], "Remove calendar", async () => {
        const r = await send("remove_calendar", { calendar: c.id }, `Remove ${c.name}`);
        if (r.ok) again({ calendar: "" });
        return r;
      }, { danger: true });
    }
    function cancel(m) {
      editForm("Cancel event?", [el("p", {}, m.title), note("This removes the event from everyone's calendar.")], "Cancel event",
        () => send("cancel_meeting", { calendar: m.calendar, meeting: m.id, base: m.version }, `Cancel ${m.title}`), { danger: true });
    }
    function eventForm(list, selected, m) {
      const title = el("input", { value: m?.title ?? "", required: true, maxLength: 100, placeholder: "e.g. Planning review" });
      const calendar = choice(list.map((c) => [c.id, `${c.name} (${audience(channelOf(c.channel))})`]), m?.calendar ?? selected?.id);
      calendar.disabled = !!m;
      const date = el("input", { type: "date", value: m?.day ?? state.day, min: "1970-01-02", max: "2099-12-31", required: true });
      const from = el("input", { type: "time", required: true, value: m ? timeOf(new Date(m.start)) : "10:00" });
      const to = el("input", { type: "time", required: true, value: m ? timeOf(new Date(m.end)) : "10:30" });
      const video = el("input", { type: "checkbox", checked: !!m?.room });
      from.onchange = () => {
        if (!m && from.value) to.value = timeOf(new Date(Math.min(+new Date(`${date.value}T${from.value}`) + 1800000, +new Date(`${date.value}T23:59`))));
      };
      const extra = m && button("Cancel event", () => cancel(m), null, "quiet danger-text");
      editForm(m ? "Edit event" : "New event", [field("Event title", title), field("Calendar", calendar), field("Date", date),
        el("div", { className: "event-time" }, field("Starts", from), field("Ends", to)),
        note(`Times in ${Intl.DateTimeFormat().resolvedOptions().timeZone}`),
        el("label", { className: "video-option" }, video, icon("video"), "Add group video call (GVC)"),
        note("Calendar members can see this event. Anyone with a shared call link can join the video call.")],
      m ? "Save changes" : "Create event", async () => {
        const start = +new Date(`${date.value}T${from.value}`), end = +new Date(`${date.value}T${to.value}`);
        if (!(end > start)) return "Choose an end time after the start.";
        const r = await send("schedule", { calendar: calendar.value, meeting: m?.id, base: m?.version ?? 0, title: title.value.trim(), start, end, video: Number(video.checked) },
          `${m ? "Update" : "Schedule"} ${title.value.trim()}`);
        if (r.ok) again({ day: date.value, calendar: state.calendar && !m ? calendar.value : state.calendar });
        return r;
      }, { extra });
    }
    function display(list, records) {
      if (!list.length) return el("p", { className: "empty" }, P.ready ? "No calendars available." : health());
      const selected = list.find((c) => c.id === state.calendar);
      const filter = choice([["", "All calendars"], ...list.map((c) => [c.id, label(c)]), ["records", "Time away & bookings"]], state.calendar);
      filter.setAttribute("aria-label", "Filter calendars");
      filter.onchange = () => again({ calendar: filter.value });
      const all = [...list.flatMap((c) => c.meetings.map((m) => ({ ...m, day: dateOf(new Date(m.start)), last: dateOf(new Date(m.end - 1)), detail: c.name }))), ...records]
        .filter((m) => !state.calendar || m.calendar === state.calendar).sort((a, b) => a.start - b.start);
      const today = dateOf(new Date()), active = onDay(state.day);
      const d = (offset) => new Date(active.getFullYear(), active.getMonth(), offset, 12);
      const first = 1 - d(1).getDay();
      const month = (by) => again({ day: dateOf(new Date(active.getFullYear(), active.getMonth() + by, 1, 12)) });
      const arrow = (sign) => el("button", { type: "button", aria: { label: sign === 1 ? "Next month" : "Previous month" }, onclick: () => month(sign) }, icon(sign === 1 ? "next" : "back", 17));
      const on = (day) => all.filter((m) => m.day <= day && m.last >= day);
      const days = Array.from({ length: d(35 + first).getMonth() === active.getMonth() ? 42 : 35 }, (_, i) => {
        const value = d(i + first), day = dateOf(value), items = on(day);
        return el("button", { type: "button", className: value.getMonth() === active.getMonth() ? "" : "outside", data: { key: day },
          aria: { label: `${print(value, { dateStyle: "full" })}, ${items.length} events`, pressed: String(day === state.day), current: day === today ? "date" : null },
          onclick: () => again({ day }) }, String(value.getDate()),
          el("span", {}, ...items.slice(0, 3).map((m) => el("i", { className: m.room ? "video" : "" }))));
      });
      const chosen = on(state.day), next = all.filter((m) => m.day > state.day).slice(0, 4);
      const render = (m, future = false) => el("article", { className: "appointment" },
        el("div", { className: "time" }, future && button(shortDay(m.day), () => again({ day: m.day }), null, "quiet"),
          m.app ? "All day" : `${hour(m.start)} – ${hour(m.end)}`),
        el("h4", {}, m.title), note(m.app ? m.detail : `${m.detail} · ${nameOf(m.organizer)}`),
        el("div", { className: "acts" }, m.room && [joinButton(m.room, m.title), invite(m.room)],
          m.app ? button("Open", () => openApp(m.app)) : m.organizer === P.person && button("Edit", () => eventForm(list, selected, m), "pen")));
      return [
        el("div", { className: "calendar-bar" }, filter, button("Add calendar", addCalendar, "plus"),
          button("Start GVC", () => joinCall(null, channelOf((selected ?? list[0]).channel)), "video"),
          button("New event", () => eventForm(list, selected), "plus", "primary")),
        el("div", { className: "planner" },
          el("section", { className: "month" }, el("div", { className: "month-nav" }, el("h3", {}, print(active, { month: "long", year: "numeric" })),
            arrow(-1), button("Today", () => again({ day: today })), arrow(1)),
            el("div", { className: "month-grid" }, ...["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((t) => el("span", {}, t)), ...days),
            el("div", { className: "calendar-legend" }, el("i", {}), "Event", el("i", { className: "video" }), "Video call"),
            selected && el("div", { className: "selected-calendar" }, note(`Visible to ${audience(channelOf(selected.channel))}`),
              selected.owner === P.person && !selected.meetings.length && button("Remove calendar", () => removeCalendar(selected), null, "quiet"))),
          el("section", { className: "agenda" }, el("h3", {}, print(active, { weekday: "long", month: "short", day: "numeric" })),
            chosen.length ? chosen.map((m) => render(m)) : note("No events this day."),
            next.length > 0 && [el("h3", {}, "Coming up"), ...next.map((m) => render(m, true))])),
      ];
    }
    return { body, update() {
      receiptOf(w);
      if (state.person !== P.person) Object.assign(state, { person: P.person, calendar: "" });
      const list = P.calendars.filter((c) => channelOf(c.channel)).sort((a, b) => (b.name === "Personal") - (a.name === "Personal"));
      const records = datedRecords();
      draw(body, [state, list, records, P.channels.map((c) => c.id), P.ready, !P.ready && health()], () => display(list, records));
    } };
  });
}
