sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/m/MessageToast"
], function (Controller, MessageToast) {
    "use strict";

    return Controller.extend("techgen.controller.App", {
        onInit: function () {
            var oRouter = this.getOwnerComponent().getRouter();
            oRouter.attachRouteMatched(this._onRouteMatched, this);
        },

        onToggleSideContent: function () {
            var oToolPage = this.byId("toolPage");
            oToolPage.setSideExpanded(!oToolPage.getSideExpanded());
        },

        onItemSelect: function (oEvent) {
            var sKey = oEvent.getParameter("item").getKey();
            this._navByKey(sKey);
        },

        onRefresh: async function () {
            if ((await this.byId("app").getCurrentPage().getController().refreshPage()) !== false) {
                MessageToast.show("Refreshed.");
            }
        },

        onGoHome: function () {
            this._navByKey("home");
        },

        onGoHistory: function () {
            this._navByKey("history");
        },

        onGoSettings: function () {
            this._navByKey("settings");
        },

        _navByKey: function (sKey) {
            var oRouter = this.getOwnerComponent().getRouter();

            switch (sKey) {
                case "home":
                    oRouter.navTo("main");
                    break;
                case "history":
                    oRouter.navTo("history");
                    break;
                case "settings":
                    oRouter.navTo("settings");
                    break;
                default:
                    oRouter.navTo("main");
                    break;
            }
        },

        _onRouteMatched: function (oEvent) {
            // on a small screen the menu would cover the page
            if (window.innerWidth < 1024) {
                this.byId("toolPage").setSideExpanded(false);
            }

            var sRouteName = oEvent.getParameter("name");
            var sSelectedKey = "home";

            switch (sRouteName) {
                case "main":
                    sSelectedKey = "home";
                    break;
                case "history":
                case "historyDetail":
                    sSelectedKey = "history";
                    break;
                case "settings":
                    sSelectedKey = "settings";
                    break;
                case "result":
                    sSelectedKey = "home";
                    break;
                default:
                    sSelectedKey = "home";
                    break;
            }

            var oSideNavigation = this.byId("sideNavigation");
            if (oSideNavigation) {
                oSideNavigation.setSelectedKey(sSelectedKey);
            }
        }
    });
});
