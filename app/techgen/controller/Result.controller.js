sap.ui.define([
    "techgen/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/ui/core/routing/History",
    "sap/m/MessageBox"
], function (BaseController, JSONModel, History, MessageBox) {
    "use strict";

    // title, description, step of the server
    const CHANGE = [
        ["Find the sections to change", "Comparing your instruction with the document", "reading"],
        ["Write the change", "All other sections stay as they are", "writing"],
        ["Put it into the document", "Saving the new version", "checking"]
    ];
    const REWRITE = [
        ["Choose the guidelines that apply", "Finding the parts that fit this specification", "reading"],
        ["Write the technical specification", "Following every section of your Word template", "writing"],
        ["Check and save", "Making sure that no section is missing", "checking"]
    ];

    return BaseController.extend("techgen.controller.Result", {
        onInit: function () {
            this.getView().setModel(new JSONModel({
                spec: {},
                request: {},
                templateText: "",
                guidelinesText: "",
                ais: [],
                selectedAi: "",
                refinementInstruction: "",
                isFullView: false,
                working: false
            }), "view");
            this.matched("result", function (oArguments) {
                this._load(oArguments.generatedSpecId);
            });
        },

        onNavBack: function () {
            if (this.getOwnerComponent().shell) {
                this.nav("specs");
            } else if (History.getInstance().getPreviousHash() !== undefined) {
                window.history.go(-1);
            } else {
                this.nav("main");
            }
        },

        onToggleFullView: function () {
            const oModel = this.getView().getModel("view");
            oModel.setProperty("/isFullView", !oModel.getProperty("/isFullView"));
        },

        refreshPage: function (bQuiet) {
            // the text of a version never changes: only the button reads it again, so nobody loses the place while reading
            return bQuiet || this.getView().getModel("view").getProperty("/working") ? undefined : this._load(this._sSpecId);
        },

        _load: function (sSpecId) {
            this._sSpecId = sSpecId;
            const oModel = this.getView().getModel("view");
            return this.busy("The specification could not be loaded.", async () => {
                this._show("");
                const oSpec = await this.get(this.SPEC, "GeneratedSpecs(" + sSpecId + ")?$select=ID,request_ID,version,status,isLatest,modelName,notes,changes");
                const [oRequest, oFile, aAis] = await Promise.all([
                    this.get(this.SPEC, "GenerationRequests(" + oSpec.request_ID + ")?$expand=wordTemplate($select=name,version),requestGuidelines($orderby=sequenceNo;$expand=guideline($select=name,version))"),
                    this.get(this.SPEC, "downloadTechSpec(generatedSpecId=" + sSpecId + ",format='HTML')"),
                    this.loadAis()
                ]);
                const named = function (o) {
                    return o ? o.name + (o.version ? " (v" + o.version + ")" : "") : "deleted";
                };
                oModel.setProperty("/spec", oSpec);
                // the note about what changed is at the top
                this.byId("resultPage").scrollTo(0);
                oModel.setProperty("/request", oRequest);
                oModel.setProperty("/templateText", named(oRequest.wordTemplate));
                oModel.setProperty("/guidelinesText", oRequest.requestGuidelines.map(function (o) {
                    return named(o.guideline);
                }).join(", "));
                oModel.setProperty("/ais", aAis);
                const oAi = aAis.find(function (o) {
                    return o.id === oRequest.aiProvider;
                }) || aAis[0];
                oModel.setProperty("/selectedAi", oAi ? oAi.id : "");
                this._show(new TextDecoder().decode(Uint8Array.from(atob(oFile.contentBase64), function (c) {
                    return c.charCodeAt(0);
                })));
            });
        },

        /** The document is shown in a frame without any rights: nothing in it can run or load. */
        _show: function (sPage) {
            const sAttribute = sPage.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
            this.byId("htmlViewer").setContent(
                '<iframe class="techSpecFrame" sandbox="" title="Technical specification" srcdoc="' + sAttribute + '"></iframe>'
            );
        },

        onFinalizePress: function () {
            const sSpecId = this.getView().getModel("view").getProperty("/spec/ID");
            return this.busy("The specification was not finalized.", async () => {
                await this.post(this.SPEC, "finalizeTechSpec", { generatedSpecId: sSpecId });
                this.getView().getModel("view").setProperty("/spec/status", "Final");
                this.showToast("Version marked as final.");
            });
        },

        /** Changes only what the instruction asks for. */
        onRegeneratePress: function () {
            return this._regenerate("Changing your specification", CHANGE, this.getView().getModel("view").getProperty("/refinementInstruction"));
        },

        onRewritePress: function () {
            MessageBox.confirm("Write the whole specification again from the functional specification? Changes you made with Regenerate are not in the new version. The versions you have stay in History.", {
                title: "Rewrite everything",
                actions: ["Rewrite", MessageBox.Action.CANCEL],
                emphasizedAction: "Rewrite",
                onClose: (sAction) => {
                    if (sAction === "Rewrite") {
                        this._regenerate("Writing your technical specification", REWRITE, "");
                    }
                }
            });
        },

        _regenerate: async function (sTitle, aSteps, sInstruction) {
            const oModel = this.getView().getModel("view");
            const oData = oModel.getData();
            const sPid = this.getOwnerComponent().pid;
            const oAi = oData.ais.find(function (o) {
                return o.id === oData.selectedAi;
            });

            oModel.setProperty("/working", true);
            await this.openProgress(sTitle, oAi ? oAi.text : "", aSteps);
            try {
                await this.post(this.SPEC, "regenerateTechSpec", {
                    requestId: oData.spec.request_ID,
                    generatedSpecId: oData.spec.ID,
                    refinementInstruction: sInstruction,
                    provider: oData.selectedAi
                });
                const sSpecId = await this.waitForSpec(oData.spec.request_ID);
                await this.closeProgress(true);
                oModel.setProperty("/refinementInstruction", "");
                this.showToast("A new version is ready.");
                this.nav("result", { pid: sPid, generatedSpecId: sSpecId }, true);
            } catch (oError) {
                this.closeProgress();
                this.showError("No new version was written. This version is unchanged.\n\n" + oError.message);
            } finally {
                oModel.setProperty("/working", false);
            }
        },

        onDownloadHtmlPress: function () {
            return this._download("HTML");
        },

        onDownloadDocxPress: function () {
            return this._download("DOCX");
        },

        _download: function (sFormat) {
            const sSpecId = this.getView().getModel("view").getProperty("/spec/ID");
            return this.busy("The download failed.", async () => {
                this.saveFile(await this.get(this.SPEC, "downloadTechSpec(generatedSpecId=" + sSpecId + ",format='" + sFormat + "')"));
            });
        }
    });
});
