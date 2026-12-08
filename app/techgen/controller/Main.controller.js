sap.ui.define([
    "techgen/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageBox"
], function (BaseController, JSONModel, MessageBox) {
    "use strict";

    const ALLOWED = ["pdf", "docx", "txt", "groovy", "iflw"];

    // title, description, step of the server
    const STEPS = [
        ["Read the functional specification", "Uploading your files and reading their text"],
        ["Choose the guidelines that apply", "Finding the parts that fit this specification", "reading"],
        ["Write the technical specification", "Following every section of your Word template", "writing"],
        ["Check and save", "Making sure that no section is missing", "checking"]
    ];

    const sizeText = function (iBytes) {
        return iBytes >= 1024 * 1024 ? (iBytes / 1024 / 1024).toFixed(2) + " MB" : (iBytes / 1024).toFixed(1) + " KB";
    };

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
                specialInstructions: ""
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
            ["title", "projectName", "moduleName", "applicationType", "specialInstructions"].forEach(function (sField) {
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
            const aIgnored = [];
            Array.from(oEvent.getParameter("files") || []).forEach((oFile) => {
                const sType = oFile.name.split(".").pop().toLowerCase();
                const bKnown = this._aFiles.some(function (o) {
                    return o.name === oFile.name && o.size === oFile.size && o.lastModified === oFile.lastModified;
                });
                if (!ALLOWED.includes(sType)) {
                    aIgnored.push(oFile.name);
                } else if (!bKnown) {
                    this._aFiles.push(oFile);
                }
            });
            this.byId("fsUploader").clear();
            this._showFiles();

            if (aIgnored.length) {
                MessageBox.warning(
                    "These files are not supported:\n\n" + aIgnored.join("\n") +
                    "\n\nUse " + ALLOWED.join(", ") + ". Save an old .doc file as .docx first."
                );
            }
        },

        onRemoveFile: function (oEvent) {
            this._aFiles.splice(oEvent.getParameter("listItem").getBindingContext("view").getProperty("index"), 1);
            this._showFiles();
        },

        _showFiles: function () {
            const oModel = this.getView().getModel("view");
            oModel.setProperty("/selectedFiles", this._aFiles.map(function (oFile, index) {
                return { index: index, name: oFile.name, sizeText: sizeText(oFile.size) };
            }));
            oModel.setProperty("/totalFileSizeText", "Total size: " + sizeText(this._aFiles.reduce(function (n, oFile) {
                return n + oFile.size;
            }, 0)));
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
                for (let i = 0; i < this._aFiles.length; i++) {
                    const oFile = this._aFiles[i];
                    this._oProgress.setProperty("/steps/0/description", "Reading " + oFile.name);
                    await this.post(this.SPEC, "InputDocuments", {
                        request_ID: sRequestId,
                        fileName: oFile.name,
                        mimeType: (oFile.type || "application/octet-stream").slice(0, 100),
                        content: await this.fileToBase64(oFile),
                        sequenceNo: i + 1
                    });
                }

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
