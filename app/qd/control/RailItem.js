sap.ui.define(["sap/ui/core/Element"], function (Element) {
	"use strict";

	/** One entry of the rail: an icon and a text; `heading` makes it a small section title instead. */
	return Element.extend("qd.control.RailItem", {
		metadata: {
			properties: {
				key: { type: "string", defaultValue: "" },
				text: { type: "string", defaultValue: "" },
				icon: { type: "sap.ui.core.URI", defaultValue: "" },
				badge: { type: "string", defaultValue: "" },
				enabled: { type: "boolean", defaultValue: true },
				visible: { type: "boolean", defaultValue: true },
				heading: { type: "boolean", defaultValue: false }
			}
		},

		// a change re-renders the rail
		setProperty(name, value, suppress) {
			Element.prototype.setProperty.call(this, name, value, suppress);
			const parent = this.getParent();
			if (parent && parent.invalidate) parent.invalidate();
			return this;
		}
	});
});
