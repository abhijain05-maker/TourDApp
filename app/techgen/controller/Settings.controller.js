sap.ui.define([
    "techgen/controller/BaseController",
    "sap/ui/model/json/JSONModel"
], function (BaseController, JSONModel) {
    "use strict";

    const itemOf = function (oEvent) {
        return oEvent.getSource().getBindingContext("view").getObject();
    };

    return BaseController.extend("techgen.controller.Settings", {
        onInit: function () {
            this._mFiles = {};
            this.getView().setModel(new JSONModel({
                guidelineForm: {},
                wordTemplateForm: {},
                guidelines: [],
                wordTemplates: []
            }), "view");
            this.matched("settings", function () {
                this._load();
            });
        },

        _load: function (bQuiet) {
            const oModel = this.getView().getModel("view");
            return this.busy("The settings could not be loaded.", async () => {
                const [oGuidelines, oTemplates] = await Promise.all([
                    this.get(this.ADMIN, "Guidelines?$select=ID,name,description,category,projectType,version,isActive,fileName&$orderby=name"),
                    this.get(this.ADMIN, "WordTemplates?$select=ID,name,description,version,isActive,fileName,profile&$orderby=name")
                ]);
                oTemplates.value.forEach(function (o) {
                    const oProfile = JSON.parse(o.profile || "{}");
                    const iSections = (oProfile.sections || []).length;
                    o.foundText = iSections
                        ? iSections + " sections found: " + oProfile.sections.map(function (s) {
                            return s.title;
                        }).join(", ")
                        : "No headings found: TechGen uses its standard sections";
                });
                oModel.setProperty("/guidelines", oGuidelines.value);
                oModel.setProperty("/wordTemplates", oTemplates.value);
            }, bQuiet);
        },

        onNavBack: function () {
            this.nav("main");
        },

        onFileChange: function (oEvent) {
            this._mFiles[oEvent.getSource().data("kind")] = (oEvent.getParameter("files") || [])[0] || null;
        },

        onSaveGuideline: function () {
            return this._upload("guideline", "Guidelines", "The guideline");
        },

        onSaveWordTemplate: function () {
            return this._upload("wordTemplate", "WordTemplates", "The Word template");
        },

        _upload: function (sKind, sEntitySet, sWhat) {
            const oModel = this.getView().getModel("view");
            const oForm = oModel.getProperty("/" + sKind + "Form");
            const oFile = this._mFiles[sKind];

            if (!oForm.name || !oFile) {
                this.showError("Enter a name and choose a file.");
                return undefined;
            }
            return this.busy(sWhat + " was not saved.", async () => {
                await this.post(this.ADMIN, sEntitySet, Object.assign({}, oForm, {
                    fileName: oFile.name,
                    mimeType: (oFile.type || "application/octet-stream").slice(0, 100),
                    content: await this.fileToBase64(oFile)
                }));
                oModel.setProperty("/" + sKind + "Form", {});
                this._mFiles[sKind] = null;
                this.byId(sKind + "Uploader").clear();
                this.showToast(sWhat + " was saved.");
                await this._load();
            });
        },

        onToggleGuideline: function (oEvent) {
            return this._toggle("setGuidelineActive", itemOf(oEvent));
        },

        onToggleWordTemplate: function (oEvent) {
            return this._toggle("setWordTemplateActive", itemOf(oEvent));
        },

        _toggle: function (sAction, oItem) {
            return this.busy("The status was not changed.", async () => {
                await this.post(this.ADMIN, sAction, { ID: oItem.ID, active: !oItem.isActive });
                await this._load();
            });
        },

        onDeleteGuideline: function (oEvent) {
            return this._delete("Guidelines", itemOf(oEvent), "");
        },

        onDeleteWordTemplate: function (oEvent) {
            return this._delete("WordTemplates", itemOf(oEvent), "\n\nSpecifications that use it can then only be downloaded as HTML.");
        },

        _delete: async function (sEntitySet, oItem, sMore) {
            if (!(await this.confirm("Delete \"" + oItem.name + "\"?" + sMore, "Delete"))) {
                return;
            }
            await this.busy("\"" + oItem.name + "\" was not deleted.", async () => {
                await this.remove(this.ADMIN, sEntitySet + "(" + oItem.ID + ")");
                this.showToast("Deleted.");
                await this._load();
            });
        },

        onDownloadWordTemplate: function (oEvent) {
            const oItem = itemOf(oEvent);
            return this.busy("The download failed.", async () => {
                this.saveFile(await this.get(this.ADMIN, "downloadWordTemplate(ID=" + oItem.ID + ")"));
            });
        }
    });
});
