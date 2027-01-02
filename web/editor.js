// Small signed edits share a dialog. Keep values and show a reason if the node refuses.
import { $, el } from "./ui.js";
import { sheet } from "./parts.js";

export const field = (label, input) => el("label", { className: "field" }, el("span", {}, label), input);
export function choice(options, selected) {
  const select = el("select", { required: true }, ...options.map(([value, label]) => el("option", { value }, label)));
  if (selected != null) select.value = selected;
  return select;
}
export function editForm(title, contents, label, save, { danger = false, extra } = {}) {
  const dialog = $("sheet"), error = el("p", { className: "error", aria: { role: "alert" } });
  const submit = el("button", { className: danger ? "danger" : "primary" }, label);
  const form = el("form", { className: "edit-form", onsubmit: async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    error.textContent = "";
    try {
      const result = await save();
      if (!form.isConnected) return;
      if (result?.ok) dialog.close();
      else error.textContent = result?.receipt?.why ?? result ?? "Could not save this change.";
    } catch (e) {
      error.textContent = e.message;
    } finally { submit.disabled = false; }
  } }, ...contents, error, el("footer", {}, extra, el("button", { type: "button", onclick: () => dialog.close() }, "Cancel"), submit));
  sheet(title, [form]);
  form.querySelector("input:not([type=checkbox]), select")?.focus();
}
