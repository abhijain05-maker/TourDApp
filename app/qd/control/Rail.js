sap.ui.define(["sap/ui/core/Control", "sap/ui/core/IconPool", "qd/control/RailItem"], function (Control, IconPool) {
	"use strict";

	/**
	 * The navigation of the QuickDev apps: a slim column of icons at the left that opens over the content when the
	 * pointer (or the keyboard focus) is on it, and closes when it leaves; "pinned" keeps it open beside the content.
	 * Nothing moves while it opens, so the pages keep all the space.
	 */
	return Control.extend("qd.control.Rail", {
		metadata: {
			properties: {
				selectedKey: { type: "string", defaultValue: "" },
				pinned: { type: "boolean", defaultValue: false },
				pinText: { type: "string", defaultValue: "Keep the menu open" },
				unpinText: { type: "string", defaultValue: "Hide the menu automatically" },
				/** open on a phone (it is hidden there until the menu button is pressed) */
				open: { type: "boolean", defaultValue: false }
			},
			aggregations: { items: { type: "qd.control.RailItem", multiple: true, singularName: "item" } },
			defaultAggregation: "items",
			events: {
				select: { parameters: { key: { type: "string" }, item: { type: "qd.control.RailItem" } } },
				pinChange: { parameters: { pinned: { type: "boolean" } } }
			}
		},

		renderer: {
			apiVersion: 2,
			render(rm, rail) {
				rm.openStart("nav", rail).class("qdRail");
				if (rail.getPinned()) rm.class("qdRailPinned");
				if (rail.getOpen()) rm.class("qdRailOpen");
				rm.attr("aria-label", "Navigation").openEnd();
				rm.openStart("div").class("qdRailItems").openEnd();
				const selected = rail.getSelectedKey();
				for (const item of rail.getItems()) {
					if (!item.getVisible()) continue;
					if (item.getHeading()) {
						rm.openStart("div", item).class("qdRailHeading").openEnd().text(item.getText()).close("div");
						continue;
					}
					rm.openStart("a", item).class("qdRailItem");
					if (item.getKey() === selected) rm.class("qdRailSelected").attr("aria-current", "page");
					if (!item.getEnabled()) rm.class("qdRailDisabled").attr("aria-disabled", "true");
					rm.attr("href", "#").attr("data-key", item.getKey()).attr("title", item.getTooltip_AsString() || item.getText());
					rm.openEnd();
					const info = IconPool.getIconInfo(item.getIcon());
					rm.openStart("span").class("qdRailIcon").attr("aria-hidden", "true");
					if (info) rm.style("font-family", "'" + info.fontFamily + "'");
					rm.openEnd().text(info ? info.content : "").close("span");
					rm.openStart("span").class("qdRailText").openEnd().text(item.getText()).close("span");
					if (item.getBadge()) rm.openStart("span").class("qdRailBadge").openEnd().text(item.getBadge()).close("span");
					rm.close("a");
				}
				rm.close("div");
				// pin
				const pinned = rail.getPinned();
				rm.openStart("a").class("qdRailItem").class("qdRailPin").attr("href", "#").attr("data-pin", "1").attr("title", pinned ? rail.getUnpinText() : rail.getPinText()).openEnd();
				const pin = IconPool.getIconInfo(pinned ? "sap-icon://navigation-left-arrow" : "sap-icon://navigation-right-arrow");
				rm.openStart("span").class("qdRailIcon").style("font-family", "'" + pin.fontFamily + "'").attr("aria-hidden", "true").openEnd().text(pin.content).close("span");
				rm.openStart("span").class("qdRailText").openEnd().text(pinned ? rail.getUnpinText() : rail.getPinText()).close("span");
				rm.close("a");
				rm.close("nav");
			}
		},

		onclick(e) {
			const a = e.target.closest("a");
			if (!a || !this.getDomRef().contains(a)) return;
			e.preventDefault();
			if (a.dataset.pin) {
				const next = !this.getPinned();
				this.setPinned(next);
				this.firePinChange({ pinned: next });
				return;
			}
			const key = a.dataset.key;
			const item = this.getItems().find((i) => i.getKey() === key);
			if (!item || !item.getEnabled()) return;
			this.fireSelect({ key, item });
			// on a phone the menu closes after a choice; elsewhere it closes when the pointer leaves
			if (this.getOpen()) this.setOpen(false);
			a.blur();
		},

		onsapenter(e) {
			this.onclick(e);
		},

		onsapspace(e) {
			this.onclick(e);
		}
	});
});
