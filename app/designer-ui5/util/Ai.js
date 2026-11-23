sap.ui.define([], function () {
	"use strict";

	// Which AI providers this server can use. The readiness and cutover helpers (explain a check, retrospective, import)
	// ask the server once and offer their AI step only when a provider is set up (Gemini or SAP Generative AI Hub).
	// The rule-based "provider" is not an AI and is left out.
	let cache = null;
	let at = 0;

	return {
		/** @returns {Promise<Array<{id: string, label: string, model: string}>>} the providers that are set up; [] when none or the server cannot say */
		async configured(api) {
			if (cache && Date.now() - at < 60000) return cache;
			try {
				cache = (await api.providers()).filter((p) => p.configured && p.id !== "rules");
				at = Date.now();
			} catch (e) {
				cache = [];
			}
			return cache;
		},

		/** Forgets the answer (a test or a changed server setting). */
		reset() {
			cache = null;
		}
	};
});
