sap.ui.define([
    "techgen/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/core/routing/History"
], function (BaseController, JSONModel, UI5History) {
    "use strict";

    const STATE = { Final: "Success", Draft: "Information" };

    const toPlainText = function (sHtml) {
        return new DOMParser().parseFromString(String(sHtml || "").replace(/</g, " <"), "text/html").body.textContent.replace(/\s+/g, " ").trim();
    };

    return BaseController.extend("techgen.controller.HistoryDetail", {
        onInit: function () {
            this.getView().setModel(new JSONModel({ requestId: "", versionCount: 0, versions: [] }), "detail");
            this.matched("historyDetail", function (oArguments) {
                this._load(oArguments.requestId);
            });
        },

        refreshPage: function (bQuiet) {
            return this._load(this._sRequestId, bQuiet);
        },

        _load: function (sRequestId, bQuiet) {
            this._sRequestId = sRequestId;
            return this.busy("The versions could not be loaded.", async () => {
                const oRequest = await this.get(this.SPEC, "GenerationRequests(" + sRequestId + ")?$expand=generatedSpecs($orderby=version desc)");
                if (this._sRequestId !== sRequestId) {
                    return;
                }
                const aVersions = (oRequest.generatedSpecs || []).map((oSpec) => {
                    const sText = toPlainText(oSpec.html);
                    return {
                        ID: oSpec.ID,
                        versionLabel: "v" + oSpec.version,
                        status: oSpec.status,
                        statusState: STATE[oSpec.status] || "None",
                        isLatest: oSpec.isLatest,
                        updatedAtText: this.formatDateTime(oSpec.modifiedAt),
                        preview: sText.slice(0, 220) + (sText.length > 220 ? "..." : ""),
                        summary: [oSpec.changes, (this.getOwnerComponent().shell ? "" : "Model: " + (oSpec.modelName || "-"))].filter(Boolean).join(" | ")
                    };
                });
                this.getView().getModel("detail").setData({
                    requestId: sRequestId,
                    headerTitle: (!this.getOwnerComponent().shell && oRequest.projectName) || oRequest.title || "History",
                    headerSubtitle: oRequest.title || "",
                    moduleName: oRequest.moduleName || "-",
                    applicationType: oRequest.applicationType || "-",
                    errorMessage: oRequest.status === "Failed" ? oRequest.errorMessage : "",
                    versionCount: aVersions.length,
                    versions: aVersions
                });
            }, bQuiet);
        },

        onOpenVersion: function (oEvent) {
            this.nav("result", { generatedSpecId: oEvent.getSource().getBindingContext("detail").getProperty("ID") });
        },

        onDeleteVersionPress: async function (oEvent) {
            const oVersion = oEvent.getSource().getBindingContext("detail").getObject();
            if (!(await this.confirm("Delete " + oVersion.versionLabel + "? This cannot be undone.", "Delete version"))) {
                return;
            }
            await this.busy("The version was not deleted.", async () => {
                await this.remove(this.SPEC, "GeneratedSpecs(" + oVersion.ID + ")");
                this.showToast("Version deleted.");
                await this._load(this.getView().getModel("detail").getProperty("/requestId"));
            });
        },

        onDeleteAllPress: async function () {
            if (!(await this.confirm("Delete this specification with all its versions and uploaded files? This cannot be undone.", "Delete all"))) {
                return;
            }
            await this.busy("The specification was not deleted.", async () => {
                await this.remove(this.SPEC, "GenerationRequests(" + this.getView().getModel("detail").getProperty("/requestId") + ")");
                this.showToast("Deleted.");
                this.nav("history", {}, true);
            });
        },

        onNavBack: function () {
            if (this.getOwnerComponent().shell) {
                this.nav("specs");
            } else if (UI5History.getInstance().getPreviousHash() !== undefined) {
                window.history.go(-1);
            } else {
                this.nav("history", {}, true);
            }
        }
    });
});
