sap.ui.define(["sap/ui/core/IconPool"], function (IconPool) {
	"use strict";

	/** An SAP icon as HTML, for the parts of the screens that are drawn as HTML (rows, diff, chips). */
	return {
		html(name, cls) {
			const info = IconPool.getIconInfo(name.startsWith("sap-icon://") ? name : "sap-icon://" + name);
			if (!info) return "";
			return `<span class="qdIco${cls ? " " + cls : ""}" aria-hidden="true" style="font-family:'${info.fontFamily}'">${info.content}</span>`;
		}
	};
});
