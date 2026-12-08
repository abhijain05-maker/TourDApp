sap.ui.define(["sap/ui/core/Element", "qd/util/Icons", "quickdev/util/PageReader"], function (Element, Icons, PageReader) {
	"use strict";

	// "Ask AI": a small button that shows up on whatever the user points at (a cutover task, a readiness check, a finding, a
	// test case, a card) or on text the user marked. It puts that thing, with its values, into the QuickDev Agent's chat.
	// One mechanism for every page, so a new page has it without doing anything. "Pick from the page" (a button in the chat)
	// does the same with a tap, for touch screens.

	// the things that can be picked; the innermost one under the pointer counts. A page can add its own with data-qd-ask.
	const ITEMS = "[data-qd-ask], tr.sapMLIB, li.sapMLIB, .sapUiTableTr, .tourdCard, .qtCard, .qdCard, .qdProjCard, .qdAttn, .sapMMsgStrip";
	const WHERE = ".qdPages, .sapMDialog";
	const DWELL = 220; // ms the pointer rests before the button shows
	const HIDE = /^(ID|.*_ID|.*(hash|token|secret|password|html|icon|color|tooltip).*|.*State|__.*|createdBy|modifiedBy)$/i;
	const MAX_TEXT = 2500;

	const short = (s, n) => {
		const t = String(s || "").replace(/\s+/g, " ").trim();
		return t.length > n ? t.slice(0, n) + "…" : t;
	};

	/** The values behind a row: the object its list is bound to. */
	function valuesOf(el) {
		let c = Element.closestTo(el);
		for (let i = 0; c && i < 6; i++, c = c.getParent()) {
			const parent = c.getParent && c.getParent();
			const info = parent && parent.getBindingInfo && (parent.getBindingInfo("items") || parent.getBindingInfo("rows"));
			const ctx = info && c.getBindingContext && c.getBindingContext(info.model);
			// the same thing on the screen, not a list around it
			if (!ctx || !c.getDomRef() || !(c.getDomRef() === el || el.contains(c.getDomRef()))) {
				if (c.getDomRef && c.getDomRef() && !el.contains(c.getDomRef())) break;
				continue;
			}
			const o = ctx.getObject();
			if (!o || typeof o !== "object") return {};
			const out = {};
			if (o.ID) out.ID = String(o.ID);
			for (const [k, v] of Object.entries(o)) {
				if (Object.keys(out).length >= 30) break;
				if (HIDE.test(k) || v === null || v === "" || v === false) continue;
				if (typeof v === "string") out[k] = v.slice(0, 800);
				else if (typeof v === "number" || v === true) out[k] = v;
			}
			return out;
		}
		return {};
	}

	function AskAi(app, onPick) {
		this.app = app;
		this.onPick = onPick;
		this.picking = false;
		const pill = document.createElement("button");
		pill.type = "button";
		pill.className = "qdAskPill";
		pill.hidden = true;
		pill.innerHTML = `${Icons.html("ai")}<span></span>`;
		pill.lastElementChild.textContent = app.text("askAi");
		pill.title = app.text("askAiTip");
		// the marked text must survive the click
		pill.addEventListener("pointerdown", (e) => e.preventDefault());
		pill.addEventListener("click", (e) => {
			e.stopPropagation();
			const it = this._item;
			this._hide();
			if (it) this.onPick(it.el ? this.describe(it.el) : it);
		});
		pill.addEventListener("pointerleave", () => this._later());
		document.body.appendChild(pill);
		this.pill = pill;
		this._handlers = {
			pointerover: (e) => e.pointerType !== "touch" && this._over(e.target),
			focusin: (e) => this._over(e.target),
			pointerup: () => setTimeout(() => this._selection(), 10),
			scroll: () => this._hide(),
			click: (e) => this._click(e),
			keydown: (e) => {
				if (e.key === "Escape" && this.picking) {
					e.stopPropagation();
					this.pick(false);
				}
			}
		};
		for (const [type, fn] of Object.entries(this._handlers)) document.addEventListener(type, fn, true);
	}

	AskAi.prototype = {
		destroy() {
			for (const [type, fn] of Object.entries(this._handlers)) document.removeEventListener(type, fn, true);
			clearTimeout(this._show);
			clearTimeout(this._gone);
			this.pill.remove();
			this.pick(false);
		},

		_itemAt(target) {
			if (!target || !target.closest || !target.closest(WHERE) || target.closest(".qdNoAi")) return null;
			const el = target.closest(ITEMS) || target.closest(".sapMDialog");
			return el && el.getClientRects().length ? el : null;
		},

		_over(target) {
			if (target && target.closest && target.closest(".qdAskPill")) return clearTimeout(this._gone);
			const el = this._itemAt(target);
			if (this.picking) return this._mark(el);
			if (this._item && this._item.selection) return; // marked text: its button stays
			clearTimeout(this._show);
			if (!el) return this._later();
			if (this._item && this._item.el === el) return clearTimeout(this._gone);
			this._show = setTimeout(() => {
				if (!el.isConnected) return;
				const r = el.getBoundingClientRect();
				this._place({ el }, r.right - 14, r.top, true);
			}, DWELL);
		},

		/** On the top edge of the item, so it covers none of the buttons of a row. */
		_place(item, right, top, edge) {
			clearTimeout(this._gone);
			this._item = item;
			const p = this.pill;
			p.hidden = false;
			const h = p.offsetHeight;
			p.style.left = Math.max(4, Math.min(right - p.offsetWidth, window.innerWidth - p.offsetWidth - 4)) + "px";
			p.style.top = Math.max(4, edge ? top - h / 2 : top - h - 6) + "px";
		},

		_later() {
			clearTimeout(this._show);
			clearTimeout(this._gone);
			this._gone = setTimeout(() => this._hide(), 350);
		},

		_hide() {
			clearTimeout(this._show);
			clearTimeout(this._gone);
			this._item = null;
			this.pill.hidden = true;
		},

		/** Text the user marked on the page. */
		_selection() {
			const s = window.getSelection();
			const text = s && !s.isCollapsed ? s.toString().trim() : "";
			const node = s && s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement);
			if (text.length < 4 || !node || !node.closest(WHERE) || node.closest(".qdNoAi")) {
				if (this._item && this._item.selection) this._hide();
				return;
			}
			const r = s.getRangeAt(0).getBoundingClientRect();
			this._place({ selection: true, title: short(text, 60), text: text.slice(0, MAX_TEXT), where: this._where(), data: {} }, r.right, r.top, false);
		},

		_where() {
			const m = this.app.appModel();
			const project = m.getProperty("/project");
			return [project && project.name, this.app.crumbText(m.getProperty("/loc"))].filter(Boolean).join(" › ").replace(/\s+/g, " ");
		},

		/** An item as the agent gets it: { title, where, text, data }. */
		describe(el) {
			const data = valuesOf(el);
			const text = PageReader.read(el, MAX_TEXT);
			const head = el.querySelector(".sapMDialogTitle, .sapMTitle, h1, h2, h3, h4, h5, .tourdBold, .qtRowTitle, strong, .sapMSLITitle, .sapMSLITitleOnly");
			const field = el.querySelector(".tourdCoTitleInput input");
			const name = [data.title, data.name, field && field.value, head && head.textContent].find((x) => typeof x === "string" && x.trim());
			const no = data.code || (data.number ? "#" + data.number : "");
			return { title: short((no ? no + " " : "") + (name || text.replace(/^[#-]\s*/, "").split("\n")[0]), 90), where: this._where(), text, data };
		},

		// ------------------------------------------------------------ pick from the page

		pick(on) {
			this.picking = on;
			this._hide();
			this._mark(null);
			document.body.classList.toggle("qdPicking", on);
			if (this.onPicking) this.onPicking(on);
		},

		_mark(el) {
			if (this._marked) this._marked.classList.remove("qdPickMark");
			this._marked = el;
			if (el) el.classList.add("qdPickMark");
		},

		_click(e) {
			if (!this.picking || (e.target.closest && e.target.closest(".qdAgentPanel"))) return;
			const el = this._itemAt(e.target);
			if (!el && !(e.target.closest && e.target.closest(WHERE))) return; // the menu and the header keep working
			e.preventDefault();
			e.stopPropagation();
			if (!el) return;
			this.pick(false);
			this.onPick(this.describe(el));
		}
	};

	return AskAi;
});
