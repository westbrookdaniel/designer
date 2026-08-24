// Modal dialogs — replace prompt()/confirm() everywhere.

import { el } from "./util.js";

function build({ title, message, input, initial = "", confirmLabel, cancelLabel, danger }) {
  return new Promise((resolve) => {
    const overlay = el("div", "dialog-overlay");
    const panel = el("div", "dialog");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", title);

    const titleEl = el("div", "dialog-title", title);
    panel.append(titleEl);

    if (message) {
      const msg = el("div", "dialog-message");
      msg.textContent = message;
      panel.append(msg);
    }

    let field = null;
    if (input) {
      field = el("input", "rename-input dialog-input");
      field.value = initial;
      field.placeholder = typeof input === "string" ? input : "";
      panel.append(field);
    }

    const btnRow = el("div", "dialog-buttons");
    const cancelBtn = el("button", "ghostbtn", cancelLabel || "Cancel");
    const okBtn = el("button", (danger ? "dangerbtn" : "accentbtn") + " dialog-ok", confirmLabel || "OK");
    btnRow.append(cancelBtn, okBtn);
    panel.append(btnRow);

    overlay.append(panel);

    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      document.removeEventListener("keydown", onKey, true);
      overlay.remove();
      resolve(value);
    };

    const submit = () => finish(field ? field.value.trim() : true);
    const cancel = () => finish(field ? null : false);

    function onKey(e) {
      e.stopPropagation();
      if (e.key === "Escape") cancel();
      else if (e.key === "Enter") {
        e.preventDefault();
        submit();
      }
    }
    document.addEventListener("keydown", onKey, true);

    okBtn.addEventListener("click", submit);
    cancelBtn.addEventListener("click", cancel);
    overlay.addEventListener("pointerdown", (e) => {
      if (e.target === overlay) cancel();
    });

    document.body.append(overlay);
    if (field) {
      field.focus();
      field.select();
    } else {
      okBtn.focus();
    }
  });
}

/** Promise<string | null> — resolved with trimmed text or null on cancel. */
export function showPrompt(opts) {
  return build({ ...opts, input: opts.placeholder || "", confirmLabel: opts.confirm || "OK" });
}

/** Promise<boolean> */
export function showConfirm(opts) {
  return build({ ...opts, confirmLabel: opts.confirm || "OK" });
}
