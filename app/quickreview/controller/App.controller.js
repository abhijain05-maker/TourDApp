sap.ui.define(["quickreview/controller/BaseController"], function (BaseController) {
	"use strict";

	// The root of the Review area. The header, the menu, the search and the theme belong to the QuickDev shell.
	return BaseController.extend("quickreview.controller.App", {
		onInit() {
			this.getView().addStyleClass(this.getOwnerComponent().getContentDensityClass());
		}
	});
});
