sap.ui.define(["quickreview/util/Format", "quickreview/util/Icons"], function (Format, Icons) {
	"use strict";

	// The reviewed files as a unified diff (like a pull request's "Files changed"), with light syntax colours and the
	// findings shown under the lines they are about. Everything is escaped; the page wires clicks by data-* attributes.
	const esc = Format.escape;
	const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

	function parsePatch(patch) {
		const hunks = [];
		let cur = null;
		let o = 0;
		let n = 0;
		const body = String(patch || "").replace(/\r?\n$/, "");
		for (const raw of body ? body.split("\n") : []) {
			const m = HUNK.exec(raw);
			if (m) {
				o = Number(m[1]);
				n = Number(m[3]);
				cur = { header: raw, context: (m[5] || "").trim(), lines: [] };
				hunks.push(cur);
				continue;
			}
			if (!cur || raw.startsWith("\\")) continue;
			const sign = raw[0];
			const text = raw.slice(1).replace(/\r$/, "");
			if (sign === "+") cur.lines.push({ t: "add", text, old: null, new: n++ });
			else if (sign === "-") cur.lines.push({ t: "del", text, old: o++, new: null });
			else cur.lines.push({ t: "ctx", text, old: o++, new: n++ });
		}
		return hunks;
	}

	// ---- syntax colours: a small tokenizer, good enough to read code (not a parser)
	const JS_WORDS = new Set("const let var function return if else for while do switch case break continue new class extends import export from default async await try catch finally throw typeof instanceof in of this super null undefined true false yield static get set delete void".split(" "));
	const RULES = {
		js: /(\/\/.*$|\/\*.*?\*\/|"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*\b)/g,
		cds: /(\/\/.*$|\/\*.*?\*\/|"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$@][\w$.]*\b)/g,
		xml: /(<!--.*?-->|<\/?[\w:.-]+|\/?>|"[^"]*"?|'[^']*'?|\b[\w:.-]+(?==))/g
	};
	const CDS_WORDS = new Set("using namespace entity type aspect service annotate extend projection on as key many association composition to of select from where and or not null default virtual localized action function returns event view enum".split(" "));

	function langOf(path) {
		const p = String(path).toLowerCase();
		if (/\.(js|mjs|cjs|ts|tsx|jsx|json)$/.test(p)) return "js";
		if (/\.cds$/.test(p)) return "cds";
		if (/\.(xml|html|htm|svg)$/.test(p)) return "xml";
		return null;
	}

	function highlight(text, lang) {
		if (!lang) return esc(text);
		const re = RULES[lang];
		re.lastIndex = 0;
		let out = "";
		let at = 0;
		let m;
		while ((m = re.exec(text))) {
			const tok = m[0];
			out += esc(text.slice(at, m.index));
			at = m.index + tok.length;
			let cls = null;
			if (lang === "xml") {
				if (tok.startsWith("<!--")) cls = "c";
				else if (tok.startsWith("<") || tok.endsWith(">")) cls = "k";
				else if (tok[0] === '"' || tok[0] === "'") cls = "s";
				else cls = "a";
			} else if (tok.startsWith("//") || tok.startsWith("/*")) cls = "c";
			else if (/^["'`]/.test(tok)) cls = "s";
			else if (/^\d/.test(tok)) cls = "n";
			else if ((lang === "js" ? JS_WORDS : CDS_WORDS).has(lang === "cds" ? tok.toLowerCase() : tok)) cls = "k";
			else if (lang === "cds" && tok.startsWith("@")) cls = "a";
			out += cls ? `<span class="qrTok-${cls}">${esc(tok)}</span>` : esc(tok);
		}
		return out + esc(text.slice(at));
	}

	const STATUS = { added: ["A", "qrStatusA"], removed: ["D", "qrStatusD"], renamed: ["R", "qrStatusR"], modified: ["M", "qrStatusM"] };

	/**
	 * @param {object[]} files [{path, status, patch, additions, deletions}]
	 * @param {object[]} findings shown findings (filtered)
	 * @param {{selected?:string, severityLabel:(id)=>string, collapsed?:object, texts:object}} options
	 */
	function render(files, findings, options) {
		const byFile = new Map();
		for (const f of findings) {
			if (!byFile.has(f.file)) byFile.set(f.file, []);
			byFile.get(f.file).push(f);
		}
		const out = [];
		files.forEach((file, idx) => {
			const mine = byFile.get(file.path) || [];
			const byEnd = new Map();
			for (const f of mine) {
				const end = f.endLine || f.line;
				if (!byEnd.has(end)) byEnd.set(end, []);
				byEnd.get(end).push(f);
			}
			const marked = new Set();
			for (const f of mine) for (let l = f.line; l <= (f.endLine || f.line); l++) marked.add(l);
			const st = STATUS[file.status] || STATUS.modified;
			const collapsed = options.collapsed && options.collapsed[file.path];
			const chips = ["blocker", "major", "minor", "info"]
				.map((s) => [s, mine.filter((f) => f.severity === s).length])
				.filter(([, n]) => n)
				.map(([s, n]) => `<span class="qdChip qdChip-${s}">${n}</span>`)
				.join("");
			out.push(`<section class="qrFile${collapsed ? " qrFileCollapsed" : ""}" data-file-idx="${idx}" id="qrfile-${idx}">`);
			out.push(
				`<header class="qrFileHead" data-toggle-file="${esc(file.path)}"><span class="qrFileCaret">${Icons.html("slim-arrow-down")}</span><span class="qrStatus ${st[1]}">${st[0]}</span><span class="qrFilePath" title="${esc(file.path)}">${esc(file.oldPath && file.oldPath !== file.path ? file.oldPath + " → " + file.path : file.path)}</span><span class="qrFileChips">${chips}</span><span class="qrFileStat"><span class="qrPlus">+${file.additions || 0}</span> <span class="qrMinus">−${file.deletions || 0}</span></span></header>`
			);
			if (!collapsed) {
				const lang = langOf(file.path);
				const hunks = parsePatch(file.patch);
				out.push('<table class="qrDiff"><colgroup><col class="qrColNum"><col class="qrColNum"><col></colgroup><tbody>');
				if (!hunks.length) out.push(`<tr><td colspan="3" class="qrDiffEmpty">${esc(options.texts.noPatch)}</td></tr>`);
				for (const h of hunks) {
					out.push(`<tr class="qrHunk"><td colspan="2"></td><td>${esc(h.header.replace(/@@(.*)$/, "@@"))} <span class="qrHunkCtx">${esc(h.context)}</span></td></tr>`);
					for (const l of h.lines) {
						const cls = l.t === "add" ? "qrAdd" : l.t === "del" ? "qrDel" : "qrCtx";
						const flag = l.new !== null && marked.has(l.new) ? " qrMarked" : "";
						out.push(
							`<tr class="${cls}${flag}"${l.new !== null ? ` data-line="${l.new}"` : ""}><td class="qrNum">${l.old ?? ""}</td><td class="qrNum">${l.new ?? ""}</td><td class="qrCodeCell"><span class="qrSign">${l.t === "add" ? "+" : l.t === "del" ? "−" : " "}</span>${highlight(l.text, lang) || " "}</td></tr>`
						);
						if (l.new !== null && byEnd.has(l.new)) {
							for (const f of byEnd.get(l.new)) {
								const sel = f.ID === options.selected ? " qrNoteSelected" : "";
								const state = f.state !== "open" ? ` qrNote-${f.state}` : "";
								out.push(
									`<tr class="qrNoteRow"><td colspan="2"></td><td><div class="qrNote qrNote-${f.severity}${state}${sel}" data-fid="${f.ID}" id="qrnote-${f.ID}" tabindex="0"><span class="qdChip qdChip-${f.severity}">${esc(options.severityLabel(f.severity))}</span><span class="qrNoteTitle">${esc(f.title)}</span><span class="qrNoteRule">${esc(f.ruleCode)}</span>${f.state === "accepted" ? `<span class="qdChip qdChip-pass">${esc(options.texts.willFix)}</span>` : f.state === "dismissed" ? `<span class="qdChip">${esc(options.texts.dismissed)}</span>` : ""}</div></td></tr>`
								);
							}
						}
					}
				}
				out.push("</tbody></table>");
			}
			out.push("</section>");
		});
		return out.join("");
	}

	return { render, parsePatch, highlight, langOf };
});
