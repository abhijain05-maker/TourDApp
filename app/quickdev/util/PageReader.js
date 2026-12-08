sap.ui.define([], function () {
	"use strict";

	// Reads what the user sees, as text for the QuickDev Agent: titles, fields with their values, tables and lists row by
	// row, the open dialog. Only what is visible is read. Never read: password fields and everything inside ".qdNoAi"
	// (a token that is shown once).

	const SKIP = new Set(["SCRIPT", "STYLE", "SVG", "NOSCRIPT", "TEMPLATE", "IFRAME", "CANVAS", "IMG", "VIDEO"]);
	const SKIP_CLASS = /(^|\s)(qdNoAi|qdIco|qdAgentPanel|qdAskPill|sapUiInvisibleText|sapUiPseudoInvisibleText|sapMMessageToast|cm-gutters|sapUiBlockLayer)(\s|$)/;
	// one line each: a table row, a list item
	const ROW = /^(TR|LI)$/;
	const INLINE = /^(SPAN|A|B|STRONG|I|EM|CODE|BDI|LABEL|SMALL|TD|TH|BUTTON)$/;
	const MAX_NODES = 12000;

	const squeeze = (s) => String(s || "").replace(/[\s ]+/g, " ").trim();

	function visible(el) {
		if (el.checkVisibility) return el.checkVisibility({ visibilityProperty: true });
		return el.getClientRects().length > 0;
	}

	/** The label of a field: aria-label, aria-labelledby, or the label that points at it. */
	function labelOf(el) {
		const own = el.getAttribute("aria-label");
		if (own) return squeeze(own);
		const ids = (el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
		const named = squeeze(ids.map((id) => (document.getElementById(id) || {}).textContent || "").join(" "));
		if (named) return named;
		const label = el.labels && el.labels[0];
		return label ? squeeze(label.textContent) : "";
	}

	function field(el) {
		if (el.type === "password" || el.type === "hidden" || el.type === "file") return "";
		const label = labelOf(el) || el.getAttribute("placeholder") || "";
		if (el.type === "checkbox" || el.type === "radio") return ""; // UI5 draws its own (role=checkbox)
		const value = el.tagName === "SELECT" ? (el.selectedOptions[0] || {}).text : el.value;
		return value ? `[${label ? label + ": " : ""}${squeeze(value) === value ? value : value.trim()}]` : label ? `[${label}: empty]` : "";
	}

	/** The visible text of an element. */
	function read(root, max) {
		if (!root) return "";
		const lines = [];
		let line = "";
		let size = 0;
		let nodes = 0;
		const end = () => {
			const t = line.replace(/[ \t]+/g, " ").replace(/( ·)+ *$/, "").replace(/^( ·)+ */, "").trim();
			if (t && t !== lines[lines.length - 1]) {
				lines.push(t);
				size += t.length + 1;
			}
			line = "";
		};
		const walk = (node, inRow) => {
			if (size > max || ++nodes > MAX_NODES) return;
			if (node.nodeType === 3) {
				const t = squeeze(node.nodeValue);
				if (t) line += (line && !line.endsWith(" ") ? " " : "") + t;
				return;
			}
			if (node.nodeType !== 1 || SKIP.has(node.tagName.toUpperCase())) return;
			const cls = typeof node.className === "string" ? node.className : "";
			if (SKIP_CLASS.test(cls) || !visible(node)) return;
			if (/^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName)) {
				const f = field(node);
				if (f) line += " " + f;
				if (!inRow) end();
				return;
			}
			const role = node.getAttribute("role");
			const isRow = ROW.test(node.tagName) || role === "row" || role === "listitem";
			const heading = /^H[1-6]$/.test(node.tagName) || role === "heading";
			const block = !inRow && !INLINE.test(node.tagName);
			if (isRow || heading || block) end();
			if (heading && !inRow) line = "# ";
			if (isRow) line = node.getAttribute("aria-selected") === "true" || node.dataset.picked === "true" ? "- (selected) " : "- ";
			if (role === "checkbox" || role === "radio" || role === "switch") line += node.getAttribute("aria-checked") === "true" ? " [x]" : " [ ]";
			for (const child of node.childNodes) {
				const before = line;
				walk(child, inRow || isRow);
				// the parts of a row stay apart
				if ((inRow || isRow) && child.nodeType === 1 && !INLINE.test(child.tagName) && line !== before) line += " ·";
				else if (/^T[DH]$/.test(child.tagName || "")) line += " |";
			}
			if (node.getAttribute("aria-pressed") === "true") line += " (on)";
			if (isRow || heading || block) end();
			if (line === "# " || line === "- ") line = "";
		};
		walk(root, false);
		end();
		const text = lines.filter((l) => l !== "#" && l !== "-").join("\n");
		return text.length > max ? text.slice(0, max) + "…" : text;
	}

	const dialogs = () => [...document.querySelectorAll(".sapMDialog")].filter(visible);

	return {
		read,
		dialogs,
		/** The page and the dialogs on top of it. */
		page(root) {
			const open = dialogs().map((d) => "Open dialog:\n" + read(d, 4000));
			return open.concat(read(root, open.length ? 4500 : 8500)).join("\n\n");
		}
	};
});
