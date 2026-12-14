sap.ui.define([
    "techgen/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageBox"
], function (BaseController, JSONModel, MessageBox) {
    "use strict";

    const INTEGRATION_FILES = ["iflw", "mmap", "opmap", "propdef", "wsdl", "xsd", "edmx"];

    // title, description, step of the server
    const STEPS = [
        ["Read the functional specification", "Uploading your files and reading their text"],
        ["Choose the guidelines that apply", "Finding the parts that fit this specification", "reading"],
        ["Write the technical specification", "Following every section of your Word template", "writing"],
        ["Check and save", "Making sure that no section and nothing of your files is missing", "checking"]
    ];

    return BaseController.extend("techgen.controller.Main", {
        onInit: function () {
            this._aFiles = [];
            this.getView().setModel(new JSONModel({
                guidelines: [],
                wordTemplates: [],
                ais: [],
                projects: [],
                selectedProject: "",
                loaded: false,
                selectedGuidelineKeys: [],
                selectedWordTemplateKey: "",
                selectedAi: "",
                selectedFiles: [],
                totalFileSizeText: "",
                title: "",
                projectName: "",
                moduleName: "",
                applicationType: "",
                specialInstructions: "",
                specType: "",
                integrationHint: ""
            }), "view");
            this.matched("main", function () {
                this._newProject();
                this._load();
            });
        },

        /** Inside QuickDev: another project starts with an empty wizard and its own name. */
        _newProject: function () {
            const oComponent = this.getOwnerComponent();
            if (!oComponent.shell || this._sPid === oComponent.pid) {
                return;
            }
            const bFirst = !this._sPid;
            const oProject = oComponent.shell.getModel("app").getProperty("/project") || {};
            const oModel = this.getView().getModel("view");
            this._sPid = oComponent.pid;
            this._aFiles = [];
            ["title", "projectName", "moduleName", "applicationType", "specialInstructions", "specType"].forEach(function (sField) {
                oModel.setProperty("/" + sField, "");
            });
            if (oProject.ID === this._sPid && oProject.name !== "…") {
                oModel.setProperty("/projectName", oProject.name);
            }
            this._showFiles();
            if (!bFirst) {
                this.byId("mainWizard").discardProgress(this.byId("stepGuidelines"));
            }
        },

        refreshPage: function (bQuiet) {
            // a generation is running: it uses what was chosen
            return this._oDialog && this._oDialog.isOpen() ? undefined : this._load(bQuiet);
        },

        _load: function (bQuiet) {
            const oModel = this.getView().getModel("view");
            return this.busy("The guidelines and templates could not be loaded.", async () => {
                const [oGuidelines, oTemplates, aAis, oProjects] = await Promise.all([
                    this.get(this.SPEC, "Guidelines?$filter=isActive eq true&$orderby=name"),
                    this.get(this.SPEC, "WordTemplates?$filter=isActive eq true&$orderby=name"),
                    this.loadAis(),
                    // the separate app offers the projects of QuickDev; it works without them
                    this.getOwnerComponent().shell ? { value: [] } : this.get("/odata/v4/tour", "Projects?$select=ID,name&$orderby=name").catch(function () {
                        return { value: [] };
                    })
                ]);
                const has = function (aRows, sId) {
                    return aRows.some(function (o) {
                        return o.ID === sId;
                    });
                };
                oModel.setProperty("/guidelines", oGuidelines.value);
                oModel.setProperty("/wordTemplates", oTemplates.value);
                oModel.setProperty("/ais", aAis);
                oModel.setProperty("/projects", [{ ID: "", name: "No project" }].concat(oProjects.value));
                if (!has(oProjects.value, oModel.getProperty("/selectedProject"))) {
                    oModel.setProperty("/selectedProject", "");
                }
                oModel.setProperty("/loaded", true);

                // what was chosen before stays, unless it is gone
                oModel.setProperty("/selectedGuidelineKeys", oModel.getProperty("/selectedGuidelineKeys").filter(function (sId) {
                    return has(oGuidelines.value, sId);
                }));
                if (!has(oTemplates.value, oModel.getProperty("/selectedWordTemplateKey"))) {
                    oModel.setProperty("/selectedWordTemplateKey", oTemplates.value.length ? oTemplates.value[0].ID : "");
                }
                if (!oModel.getProperty("/selectedAi")) {
                    oModel.setProperty("/selectedAi", (aAis.find(function (o) {
                        return o.isDefault;
                    }) || {}).id || "");
                }
                this.validate();
            }, bQuiet);
        },

        /** The project name follows the chosen project, unless the user typed another one. */
        onProjectChange: function () {
            const oModel = this.getView().getModel("view");
            const oProject = oModel.getProperty("/projects").find(function (o) {
                return o.ID && o.ID === oModel.getProperty("/selectedProject");
            });
            if (!oModel.getProperty("/projectName") || oModel.getProperty("/projectName") === this._sFilledName) {
                this._sFilledName = oProject ? oProject.name.slice(0, 150) : "";
                oModel.setProperty("/projectName", this._sFilledName);
            }
        },

        onGoToSettings: function () {
            this.nav("settings");
        },

        validate: function () {
            const oModel = this.getView().getModel("view");
            const oWizard = this.byId("mainWizard");
            [
                ["stepGuidelines", oModel.getProperty("/selectedGuidelineKeys").length > 0],
                ["stepWordTemplate", !!oModel.getProperty("/selectedWordTemplateKey")],
                ["stepFiles", this._aFiles.length > 0]
            ].forEach((aStep) => {
                oWizard[aStep[1] ? "validateStep" : "invalidateStep"](this.byId(aStep[0]));
            });
        },

        // ---------------------------------------------------------------- files

        onFsFilesChange: function (oEvent) {
            const sLeftOut = this.addFiles(this._aFiles, oEvent.getParameter("files"));
            this.byId("fsUploader").clear();
            this._showFiles();
            if (sLeftOut) {
                MessageBox.warning(sLeftOut);
            }
        },

        onRemoveFile: function (oEvent) {
            const sName = oEvent.getSource().getBindingContext("view").getProperty("name");
            this._aFiles.splice(oEvent.getSource().getBindingContext("view").getProperty("index"), 1);
            this._showFiles();
            this.showToast(sName + " removed.");
        },

        onRemoveAllFiles: function () {
            this._aFiles = [];
            this._showFiles();
            this.showToast("All files removed.");
        },

        _showFiles: function () {
            const oModel = this.getView().getModel("view");
            oModel.setProperty("/selectedFiles", this._aFiles.map((oFile, index) => {
                return { index: index, name: oFile.name, sizeText: this.sizeText(oFile.size) };
            }));
            oModel.setProperty("/totalFileSizeText", "Total size: " + this.sizeText(this._aFiles.reduce(function (n, oFile) {
                return n + oFile.size;
            }, 0)));
            // the server decides from the content; here only what the names tell
            const aTypes = this._aFiles.map(function (oFile) {
                return oFile.name.split(".").pop().toLowerCase();
            });
            const bIflow = aTypes.includes("iflw");
            oModel.setProperty("/integrationHint", bIflow
                ? "An iFlow is among the files: an integration specification (interface design document) is written from them."
                : aTypes.includes("zip") || aTypes.some(function (s) {
                    return INTEGRATION_FILES.includes(s);
                })
                    ? "Integration files are among them. When they hold an iFlow (an export of SAP Integration Suite is a .zip), an integration specification is written."
                    : "");
            this.validate();
        },

        // ---------------------------------------------------------------- generation

        onGeneratePress: async function () {
            const oData = this.getView().getModel("view").getData();

            if (!oData.selectedGuidelineKeys.length || !oData.selectedWordTemplateKey || !this._aFiles.length) {
                this.showError("Choose at least one guideline, a Word template and a functional specification file.");
                return;
            }

            let sRequestId = "";
            let bStarted = false;
            // the project of this run, also when the user moves on meanwhile
            const sPid = this.getOwnerComponent().pid;
            const oAi = oData.ais.find(function (o) {
                return o.id === oData.selectedAi;
            });
            await this.openProgress("Writing your technical specification", oAi ? oAi.text : "", STEPS);

            try {
                sRequestId = (await this.post(this.SPEC, "GenerationRequests", {
                    title: oData.title || "Technical Specification",
                    projectName: oData.projectName,
                    moduleName: oData.moduleName,
                    applicationType: oData.applicationType,
                    specialInstructions: oData.specialInstructions,
                    specType: oData.specType,
                    project_ID: sPid || oData.selectedProject || null,
                    wordTemplate_ID: oData.selectedWordTemplateKey,
                    aiProvider: oData.selectedAi
                })).ID;

                for (let i = 0; i < oData.selectedGuidelineKeys.length; i++) {
                    await this.post(this.SPEC, "RequestGuidelines", {
                        request_ID: sRequestId,
                        guideline_ID: oData.selectedGuidelineKeys[i],
                        sequenceNo: i + 1
                    });
                }
                await this.uploadFiles(sRequestId, this._aFiles, 1, (oFile) => {
                    this._oProgress.setProperty("/steps/0/description", "Reading " + oFile.name);
                });

                this.setProgress(1);
                await this.post(this.SPEC, "generateTechSpec", { requestId: sRequestId, provider: oData.selectedAi });
                bStarted = true;
                const sSpecId = await this.waitForSpec(sRequestId);
                await this.closeProgress(true);
                this.showToast("The technical specification is ready.");
                this.nav("result", { pid: sPid, generatedSpecId: sSpecId });
            } catch (oError) {
                this.closeProgress();
                // nothing came out of it: no empty entry in the history
                if (sRequestId && (!bStarted || oError.failed)) {
                    this.remove(this.SPEC, "GenerationRequests(" + sRequestId + ")").catch(function () {});
                }
                this.showError("The technical specification was not generated.\n\n" + oError.message);
            }
        }
    });
});
