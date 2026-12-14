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
        ["Check and save", "Making sure that no section and nothing of your files is missing", "checking"]
    ];

    return BaseController.extend("techgen.controller.Result", {
        onInit: function () {
            this._aAttach = [];
            // a screenshot pasted into the instruction becomes an attached picture; pasted text stays text
            this.byId("refinementInstructionArea").addEventDelegate({
                onpaste: (oEvent) => {
                    const oData = oEvent.originalEvent && oEvent.originalEvent.clipboardData;
                    const aImages = Array.from((oData && oData.items) || []).filter(function (oItem) {
                        return oItem.kind === "file" && /^image\/(png|jpeg|webp)$/.test(oItem.type);
                    });
                    if (!aImages.length || this.getView().getModel("view").getProperty("/working")) {
                        return;
                    }
                    oEvent.preventDefault();
                    const sTime = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
                    const aFiles = aImages.map(function (oItem, i) {
                        const oBlob = oItem.getAsFile();
                        const sExt = oItem.type === "image/jpeg" ? "jpg" : oItem.type.split("/")[1];
                        return new File([oBlob], "screenshot-" + sTime + (aImages.length > 1 ? "-" + (i + 1) : "") + "." + sExt, { type: oItem.type, lastModified: Date.now() });
                    });
                    const sLeftOut = this.addFiles(this._aAttach, aFiles);
                    this._setAttachments(this._aAttach);
                    if (sLeftOut) {
                        MessageBox.warning(sLeftOut);
                    } else {
                        this.showToast(aFiles.length === 1 ? "Screenshot attached." : aFiles.length + " screenshots attached.");
                    }
                }
            });
            this.getView().setModel(new JSONModel({
                spec: {},
                request: {},
                templateText: "",
                guidelinesText: "",
                ais: [],
                selectedAi: "",
                refinementInstruction: "",
                attachments: [],
                filesText: "",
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
                if (!oSpec.ID || !oSpec.request_ID) {
                    throw new Error("This version does not exist any more.");
                }
                const [oRequest, oFile, aAis] = await Promise.all([
                    this.get(this.SPEC, "GenerationRequests(" + oSpec.request_ID + ")?$expand=wordTemplate($select=name,version),requestGuidelines($orderby=sequenceNo;$expand=guideline($select=name,version)),inputDocuments($select=fileName,sequenceNo;$orderby=sequenceNo)"),
                    this.get(this.SPEC, "downloadTechSpec(generatedSpecId=" + sSpecId + ",format='HTML')"),
                    this.loadAis()
                ]);
                const named = function (o) {
                    return o ? o.name + (o.version ? " (v" + o.version + ")" : "") : "deleted";
                };
                // files attached for another specification do not belong to this one
                if (this._sRequestId && this._sRequestId !== oSpec.request_ID) {
                    this._setAttachments([]);
                }
                this._sRequestId = oSpec.request_ID;
                oModel.setProperty("/spec", oSpec);
                // the note about what changed is at the top
                this.byId("resultPage").scrollTo(0);
                oModel.setProperty("/request", oRequest);
                oModel.setProperty("/templateText", named(oRequest.wordTemplate));
                oModel.setProperty("/guidelinesText", (oRequest.requestGuidelines || []).map(function (o) {
                    return named(o.guideline);
                }).join(", "));
                this._iLastNo = (oRequest.inputDocuments || []).reduce(function (n, o) {
                    return Math.max(n, o.sequenceNo || 0);
                }, 0);
                oModel.setProperty("/filesText", (oRequest.inputDocuments || []).map(function (o) {
                    return o.fileName;
                }).join(", ") || "-");
                oModel.setProperty("/ais", aAis);
                const oAi = aAis.find(function (o) {
                    return o.id === oRequest.aiProvider;
                }) || aAis[0];
                oModel.setProperty("/selectedAi", oAi ? oAi.id : "");
                this._show(new TextDecoder().decode(Uint8Array.from(atob(oFile.contentBase64 || ""), function (c) {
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

        // ---------------------------------------------------------------- files for a change

        onAttachFiles: function (oEvent) {
            const sLeftOut = this.addFiles(this._aAttach, oEvent.getParameter("files"));
            this.byId("changeUploader").clear();
            this._setAttachments(this._aAttach);
            if (sLeftOut) {
                MessageBox.warning(sLeftOut);
            }
        },

        onRemoveAttachment: function (oEvent) {
            const iIndex = oEvent.getSource().getBindingContext("view").getProperty("index");
            this._aAttach.splice(iIndex, 1);
            this._setAttachments(this._aAttach);
        },

        _setAttachments: function (aFiles) {
            this._aAttach = aFiles;
            this.getView().getModel("view").setProperty("/attachments", aFiles.map((oFile, index) => {
                return { index: index, name: oFile.name, sizeText: this.sizeText(oFile.size), image: /^image\//.test(oFile.type) || /\.(png|jpe?g|webp)$/i.test(oFile.name) };
            }));
        },

        /** Changes only what the instruction asks for; attached files are the source of the change. */
        onRegeneratePress: function () {
            const sInstruction = this.getView().getModel("view").getProperty("/refinementInstruction").trim() ||
                "Work the attached files and screenshots into the specification: update the sections they concern and add what is new in them.";
            return this._regenerate("Changing your specification", CHANGE, sInstruction);
        },

        onRewritePress: function () {
            const sFiles = this._aAttach.length ? " The attached files are used together with the files of the specification." : "";
            MessageBox.confirm("Write the whole specification again from the functional specification? Changes you made with Regenerate are not in the new version. The versions you have stay in History." + sFiles, {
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
            const aNew = [];
            let bStarted = false;
            try {
                await this.uploadFiles(oData.spec.request_ID, this._aAttach, (this._iLastNo || 0) + 1, (oFile) => {
                    this._oProgress.setProperty("/steps/0/description", "Reading " + oFile.name);
                }, aNew);
                await this.post(this.SPEC, "regenerateTechSpec", {
                    requestId: oData.spec.request_ID,
                    generatedSpecId: oData.spec.ID,
                    refinementInstruction: sInstruction,
                    provider: oData.selectedAi,
                    newDocuments: aNew
                });
                bStarted = true;
                const sSpecId = await this.waitForSpec(oData.spec.request_ID);
                await this.closeProgress(true);
                oModel.setProperty("/refinementInstruction", "");
                this._setAttachments([]);
                this.showToast("A new version is ready.");
                this.nav("result", { pid: sPid, generatedSpecId: sSpecId }, true);
            } catch (oError) {
                this.closeProgress();
                // the server removes them when the run fails; files of a run that never started are removed here
                if (!bStarted) {
                    aNew.forEach((sId) => {
                        this.remove(this.SPEC, "InputDocuments(" + sId + ")").catch(function () {});
                    });
                }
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
