sap.ui.define([], function () {
	"use strict";

	const rtf = typeof Intl !== "undefined" && Intl.RelativeTimeFormat ? new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }) : null;

	return {
		/** "3 minutes ago", "yesterday", or a date when it is long ago. */
		ago(value) {
			if (!value) return "";
			const d = new Date(value);
			if (isNaN(d)) return "";
			const s = Math.round((d.getTime() - Date.now()) / 1000);
			const abs = Math.abs(s);
			if (!rtf) return d.toLocaleString();
			if (abs < 45) return rtf.format(0, "second").replace(/^in 0 seconds$/, "just now");
			if (abs < 3600) return rtf.format(Math.round(s / 60), "minute");
			if (abs < 86400) return rtf.format(Math.round(s / 3600), "hour");
			if (abs < 86400 * 7) return rtf.format(Math.round(s / 86400), "day");
			return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
		},

		date(value) {
			if (!value) return "";
			const d = new Date(value);
			return isNaN(d) ? "" : d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
		},

		duration(from, to) {
			if (!from || !to) return "";
			const s = Math.max(0, Math.round((new Date(to) - new Date(from)) / 1000));
			return s < 60 ? s + " s" : Math.floor(s / 60) + " min " + (s % 60) + " s";
		},

		initials(name) {
			const parts = String(name || "?").replace(/[@.].*$/, "").split(/[\s._-]+/).filter(Boolean);
			return ((parts[0] || "?")[0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
		},

		/** A colour from a name, so a person keeps the same avatar colour everywhere. */
		hue(name) {
			let h = 0;
			for (const c of String(name || "")) h = (h * 31 + c.charCodeAt(0)) % 360;
			return h;
		},

		escape(text) {
			return String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
		},

		short(sha) {
			return /^[0-9a-f]{12,}$/i.test(String(sha || "")) ? String(sha).slice(0, 7) : String(sha || "");
		}
	};
});
