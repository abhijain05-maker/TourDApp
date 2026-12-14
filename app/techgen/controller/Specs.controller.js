sap.ui.define([
    "techgen/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/m/SelectDialog",
    "sap/m/StandardListItem",
    "sap/ui/model/Filter"
], function (BaseController, JSONModel, SelectDialog, StandardListItem, Filter) {
    "use strict";

    const STATE = { Final: "Success", Draft: "Information", Running: "Warning", Failed: "Error" };
    const FIELDS = "$select=ID,title,projectName,moduleName,status,errorMessage,modifiedAt&$expand=generatedSpecs($select=ID,version,status,isLatest,changes,modifiedAt)&$orderby=modifiedAt desc";
    const plural = function (n, sOne) {
        return n + " " + sOne + (n === 1 ? "" : "s");
    };

    // The Specification area of QuickDev: the documents of the open project.
    return BaseController.extend("techgen.controller.Specs", {
        onInit: function () {
            this.getView().setModel(new JSONModel({ loaded: false, skipped: false, ready: false, libraryText: "", documents: [], others: [] }), "view");
            this.matched("specs", function () {
                this._load();
            });
        },

        _load: async function (bQuiet) {
            const oModel = this.getView().getModel("view");
            const oComponent = this.getOwnerComponent();
            const sPid = oComponent.pid;
            if (this._pid !== sPid) {
                oModel.setProperty("/loaded", false);
                oModel.setProperty("/documents", []);
                oModel.setProperty("/others", []);
                oModel.setProperty("/skipped", false);
            }
            this._pid = sPid;
            clearTimeout(this._iPoll);

            return this.busy("The specifications could not be loaded.", async () => {
                const [oMine, oOthers, iGuidelines, iTemplates, oHome] = await Promise.all([
                    this.get(this.SPEC, "GenerationRequests?$filter=project_ID eq " + sPid + "&" + FIELDS),
                    this.get(this.SPEC, "GenerationRequests?$filter=project_ID eq null and generatedSpecs/any()&$select=ID,title,projectName,modifiedAt&$orderby=modifiedAt desc&$top=200"),
                    this.get(this.SPEC, "Guidelines?$filter=isActive eq true&$select=ID").then((o) => o.value.length),
                    this.get(this.SPEC, "WordTemplates?$filter=isActive eq true&$select=ID").then((o) => o.value.length),
                    oComponent.shell.refresh()
                ]);
                if (this._pid !== sPid) {
                    return;
                }
                const oProject = oHome && oHome.projects.find((o) => o.ID === sPid);
                // a request that was never started has nothing to show
                oModel.setProperty("/documents", (oMine.value || []).filter((o) => (o.generatedSpecs || []).length || o.status !== "Draft").map(this._row, this));
                oModel.setProperty("/others", oOthers.value);
                oModel.setProperty("/skipped", !!oProject && oProject.skipSteps.includes("spec"));
                oModel.setProperty("/ready", iGuidelines > 0 && iTemplates > 0);
                oModel.setProperty("/libraryText", iGuidelines || iTemplates
                    ? plural(iGuidelines, "guideline") + ", " + plural(iTemplates, "Word template")
                    : "Upload them once, for all projects");
                oModel.setProperty("/loaded", true);

                // one is being written: look again until it is there
                if (oMine.value.some((o) => o.status === "InProgress")) {
                    this._iPoll = setTimeout(() => {
                        const oLoc = oComponent.shell.getModel("app").getProperty("/loc");
                        if (oLoc.area === "spec" && oLoc.section === "documents" && oLoc.pid === sPid) {
                            this._load();
                        }
                    }, 4000);
                }
            }, bQuiet);
        },

        _row: function (oRequest) {
            const aSpecs = oRequest.generatedSpecs;
            const oLatest = aSpecs.find((o) => o.isLatest) || aSpecs.slice().sort((a, b) => b.version - a.version)[0];
            const sStatus = oRequest.status === "InProgress" ? "Running" : oLatest ? oLatest.status : "Failed";
            return {
                ID: oRequest.ID,
                specId: oLatest ? oLatest.ID : "",
                title: oRequest.title || "Technical Specification",
                statusText: sStatus === "Running" ? "Being written" : sStatus,
                state: STATE[sStatus] || "None",
                info: [
                    oLatest && "Version " + oLatest.version,
                    aSpecs.length > 1 && plural(aSpecs.length, "version"),
                    oRequest.moduleName,
                    this.formatDateTime((oLatest || oRequest).modifiedAt)
                ].filter(Boolean).join(" · "),
                more: oRequest.status === "Failed" ? "The last run failed: " + (oRequest.errorMessage || "") : (oLatest && oLatest.changes) || ""
            };
        },

        onExit: function () {
            clearTimeout(this._iPoll);
            BaseController.prototype.onExit.apply(this, arguments);
        },

        onNew: function () {
            this.nav("main");
        },

        onLibrary: function () {
            this.nav("settings");
        },

        onOpen: function (oEvent) {
            this.nav("result", { generatedSpecId: oEvent.getSource().getBindingContext("view").getProperty("specId") });
        },

        onVersions: function (oEvent) {
            this.nav("historyDetail", { requestId: oEvent.getSource().getBindingContext("view").getProperty("ID") });
        },

        onWord: function (oEvent) {
            const sSpecId = oEvent.getSource().getBindingContext("view").getProperty("specId");
            return this.busy("The download failed.", async () => {
                this.saveFile(await this.get(this.SPEC, "downloadTechSpec(generatedSpecId=" + sSpecId + ",format='DOCX')"));
            });
        },

        // ---------------------------------------------------------------- the step of the project

        onSkip: function () {
            return this._skip(true);
        },

        onUnskip: function () {
            return this._skip(false);
        },

        _skip: function (bSkip) {
            const oShell = this.getOwnerComponent().shell;
            const sPid = this._pid;
            return this.busy("The step was not changed.", async () => {
                await oShell.api.skipStep(sPid, "spec", bSkip);
                await oShell.refresh();
                if (bSkip) {
                    this.showToast("Specification is skipped for this project.");
                    oShell.go("p/" + sPid);
                } else {
                    this.getView().getModel("view").setProperty("/skipped", false);
                }
            });
        },

        /** Takes a specification of the separate app into this project. */
        onAddExisting: function () {
            const oDialog = new SelectDialog({
                title: "Add a specification to this project",
                noDataText: "Nothing to add: the separate TechGen app has no specification without a project.",
                liveChange: function (oEvent) {
                    oEvent.getParameter("itemsBinding").filter(new Filter("title", "Contains", oEvent.getParameter("value")));
                },
                confirm: (oEvent) => {
                    const sId = oEvent.getParameter("selectedItem").getBindingContext("view").getProperty("ID");
                    this.busy("The specification was not added.", async () => {
                        await this.post(this.SPEC, "assignProject", { requestId: sId, projectID: this._pid });
                        this.showToast("Added to this project.");
                        await this._load();
                    });
                }
            });
            this.getView().addDependent(oDialog);
            oDialog.bindAggregation("items", {
                path: "view>/others",
                template: new StandardListItem({ title: "{view>title}", description: "{view>projectName}", icon: "sap-icon://document-text" })
            });
            oDialog.open();
        }
    });
});
