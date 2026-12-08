// The page keeps its own errors, so the QuickDev Agent can troubleshoot what never reaches the server: UI5 or a file
// that did not load, a JavaScript error, a request that failed or was blocked (login, network). Loaded before UI5.
//
// Kept: time, kind (error | promise | request | resource | log), message, method, address without its query, status,
// the page (hash). Not kept: request or response bodies, headers, cookies. The newest 40, in this tab only.
// window.qdDiag.recent(n) gives the newest of the last 30 minutes; the agent sends them with a question.
(function () {
	"use strict";
	if (window.qdDiag) return;
	var MAX = 40;
	var list = [];
	var secret = /((?:password|passwd|secret|token|api[_-]?key|apikey|authorization|auth)["']?\s*[:=]\s*)(["']?)[^"'\s,}]{4,}/gi;

	function clip(s, n) {
		s = String(s == null ? "" : s).replace(/\s+/g, " ").replace(secret, "$1$2[redacted]").replace(/\bBearer\s+\S{8,}/g, "Bearer [redacted]");
		return s.length > n ? s.slice(0, n) + "…" : s;
	}
	function pathOf(url) {
		try {
			var u = new URL(String(url), location.href);
			return clip((u.origin === location.origin ? "" : u.origin) + u.pathname, 200);
		} catch (e) {
			return clip(String(url).split("?")[0], 200);
		}
	}
	function push(e) {
		e.at = new Date().toISOString();
		e.page = clip(location.hash || "#/", 120);
		var last = list[list.length - 1];
		// the same error again and again (a loop, a poll) counts once
		if (last && last.kind === e.kind && last.message === e.message && last.url === e.url) {
			last.at = e.at;
			last.repeated = (last.repeated || 1) + 1;
			return;
		}
		list.push(e);
		if (list.length > MAX) list.shift();
	}
	// the agent asks for its own background turn every second: a turn that is gone is not an error of the app
	var quiet = /\/agentStatus\(/;

	// JavaScript errors, and files that did not load (script, style, image: the capture phase sees them)
	window.addEventListener(
		"error",
		function (ev) {
			var t = ev.target;
			if (t && t !== window && (t.src || t.href)) push({ kind: "resource", message: "Could not load " + (t.tagName || "").toLowerCase(), url: pathOf(t.src || t.href) });
			else push({ kind: "error", message: clip((ev.message || "Script error") + (ev.filename ? " (" + pathOf(ev.filename) + ":" + ev.lineno + ")" : ""), 300) });
		},
		true
	);
	window.addEventListener("unhandledrejection", function (ev) {
		var r = ev.reason;
		push({ kind: "promise", message: clip((r && (r.message || r.toString())) || "A promise failed", 300) });
	});

	// fetch: a failed request (status >= 400) with the message of its answer, or one that did not get through
	if (window.fetch) {
		var origFetch = window.fetch;
		window.fetch = function (input, init) {
			var url = typeof input === "string" ? input : input && input.url;
			var method = (init && init.method) || (input && input.method) || "GET";
			return origFetch.apply(this, arguments).then(
				function (res) {
					// something was changed: other tabs read again (Component._keepFresh)
					if (res.ok && !/^(GET|HEAD)$/i.test(method) && String(url).indexOf("/odata/") >= 0) window.dispatchEvent(new Event("qd:changed"));
					if (res.status >= 400 && !quiet.test(url)) {
						res.clone()
							.text()
							.then(function (text) {
								var msg = res.statusText || "";
								try {
									var b = JSON.parse(text);
									msg = (b && b.error && (b.error.message || b.error)) || msg;
								} catch (e) {
									/* not JSON */
								}
								push({ kind: "request", method: method, url: pathOf(url), status: res.status, message: clip(msg, 300) });
							})
							.catch(function () {
								push({ kind: "request", method: method, url: pathOf(url), status: res.status, message: res.statusText || "" });
							});
					}
					return res;
				},
				function (err) {
					if (!(err && err.name === "AbortError")) push({ kind: "request", method: method, url: pathOf(url), status: 0, message: clip("No answer: " + ((err && err.message) || "network error"), 300) });
					throw err;
				}
			);
		};
	}

	// XMLHttpRequest (UI5 models and loaders use it)
	var XHR = window.XMLHttpRequest;
	if (XHR && XHR.prototype) {
		var open = XHR.prototype.open;
		var send = XHR.prototype.send;
		XHR.prototype.open = function (method, url) {
			this.__qd = { method: method, url: url };
			return open.apply(this, arguments);
		};
		XHR.prototype.send = function () {
			var x = this;
			x.addEventListener("loadend", function () {
				var m = x.__qd || {};
				if ((x.status >= 400 || x.status === 0) && !quiet.test(m.url)) {
					var msg = x.statusText || (x.status === 0 ? "No answer (network, blocked or cancelled)" : "");
					try {
						var b = JSON.parse(x.responseText);
						msg = (b && b.error && (b.error.message || b.error)) || msg;
					} catch (e) {
						/* not JSON, or not readable */
					}
					push({ kind: "request", method: m.method, url: pathOf(m.url), status: x.status, message: clip(msg, 300) });
				}
			});
			return send.apply(this, arguments);
		};
	}

	// UI5's own error log, once UI5 is there
	var tries = 0;
	(function attachLog() {
		if (window.sap && sap.ui && sap.ui.require) {
			sap.ui.require(["sap/base/Log"], function (Log) {
				Log.addLogListener({
					onLogEntry: function (e) {
						if (e.level <= Log.Level.ERROR) push({ kind: "log", message: clip(e.message + (e.component ? " [" + e.component + "]" : ""), 300) });
					}
				});
			});
		} else if (tries++ < 120) setTimeout(attachLog, 500);
	})();

	window.qdDiag = {
		/** The newest errors of the last 30 minutes (at most n). */
		recent: function (n) {
			var since = Date.now() - 30 * 60000;
			return list.filter(function (e) {
				return Date.parse(e.at) >= since;
			}).slice(-(n || 15));
		},
		clear: function () {
			list.length = 0;
		}
	};
})();
