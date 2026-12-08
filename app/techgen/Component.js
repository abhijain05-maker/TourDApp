sap.ui.define([
    "sap/ui/core/UIComponent",
    "sap/ui/core/mvc/View",
    "sap/ui/model/json/JSONModel"
], function (UIComponent, View, JSONModel) {
    "use strict";

    // TechGen runs on its own (index.html) and as the Specification area of QuickDev (componentData.suite). There the shell
    // has the header and the menu, the links start with p/{pid}/spec (routes "qd_..." of the manifest), and what is
    // generated belongs to the open project.
    return UIComponent.extend("techgen.Component", {
        metadata: {
            manifest: "json",
            interfaces: ["sap.ui.core.IAsyncContentCreation"]
        },

        init: function () {
            const oData = this.getComponentData() || {};
            this.shell = oData.suite ? oData.shell : null;
            this.pid = null;
            this.setModel(new JSONModel({ suite: !!this.shell }), "mode");
            UIComponent.prototype.init.apply(this, arguments);
            this.getRouter().attachBeforeRouteMatched(function (oEvent) {
                const sPid = oEvent.getParameter("arguments").pid;
                if (sPid) {
                    this.pid = sPid;
                }
            }, this);
            this.getRouter().initialize();
            this._keepFresh();
        },

        /** The controller of the page that is open; null while another area of QuickDev is. */
        _openController: function () {
            const oRoot = this.getRootControl();
            const bOpen = !this.shell || this.shell.getModel("app").getProperty("/loc/comp") === "techgen";
            const oPage = bOpen && oRoot && oRoot.byId("app").getCurrentPage();
            return oPage ? oPage.getController() : null;
        },

        /**
         * The open page follows what changes elsewhere, without a message: a guideline uploaded in another tab (the tabs tell
         * each other, see BaseController.request) or by somebody else (read again when the user comes back to this window).
         */
        _keepFresh: function () {
            let iTimer;
            this._fnFresh = () => {
                clearTimeout(iTimer);
                iTimer = setTimeout(() => {
                    const oController = !document.hidden && !this.bIsDestroyed && this._openController();
                    if (oController) {
                        oController.refreshPage(true);
                    }
                }, 300);
            };
            this._oChannel = new BroadcastChannel("techgen");
            this._oChannel.onmessage = this._fnFresh;
            window.addEventListener("focus", this._fnFresh);
            document.addEventListener("visibilitychange", this._fnFresh);
        },

        /** Called by BaseController after every change: the other tabs read again. */
        tellOthers: function () {
            this._oChannel.postMessage("changed");
        },

        exit: function () {
            this._oChannel.close();
            window.removeEventListener("focus", this._fnFresh);
            document.removeEventListener("visibilitychange", this._fnFresh);
        },

        /** The buttons of the QuickDev shell: "help" toggles the help panel of this area (false = not handled). */
        suiteAction: function (sName) {
            return sName === "help" || sName === "help-show" ? this._suiteHelp(sName === "help") : false;
        },

        /** The help panel is one per page. The topics come from scripts/own-help/techgen.mjs (npm run help:own). */
        _suiteHelp: function (bToggle) {
            const layer = sap.ui.require("tourd/HelpLayer");
            if (!layer) {
                sap.ui.require(["tourd/HelpLayer"], () => this._suiteHelp(bToggle));
                return true;
            }
            const bMine = this._helpSession && layer.getActive() === this._helpSession;
            if (bMine && bToggle) {
                layer.toggle();
            } else if (!bMine) {
                layer.start(sap.ui.require.toUrl("techgen/tourd/help.json"), { component: this, open: true }).then((session) => {
                    this._helpSession = session;
                });
            }
            return true;
        },

        createContent: function () {
            return this.shell
                ? View.create({ type: "XML", viewName: "techgen.view.Suite", id: this.createId("app") })
                : UIComponent.prototype.createContent.apply(this, arguments);
        }
    });
});
