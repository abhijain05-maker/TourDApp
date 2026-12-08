sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/core/UIComponent",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "sap/ui/core/Fragment",
    "sap/ui/model/json/JSONModel"
], function (Controller, UIComponent, MessageToast, MessageBox, Fragment, JSONModel) {
    "use strict";

    const TOKENS = {};

    return Controller.extend("techgen.controller.BaseController", {
        SPEC: "/odata/v4/techgen",
        ADMIN: "/odata/v4/techgen-admin",

        getRouter: function () {
            return UIComponent.getRouterFor(this);
        },

        /** Inside QuickDev every page has a link of its own below the project (the routes "qd_..."). */
        _route: function (sName) {
            if (!this.getOwnerComponent().shell) {
                return sName;
            }
            return "qd_" + (sName === "history" ? "specs" : sName);
        },

        /** Calls fnMatched with the parameters of the link whenever the page is opened. */
        matched: function (sName, fnMatched) {
            const oRoute = this.getRouter().getRoute(this._route(sName));
            if (oRoute) {
                oRoute.attachPatternMatched(function (oEvent) {
                    fnMatched.call(this, oEvent.getParameter("arguments"));
                }, this);
            }
        },

        nav: function (sName, mParameters, bReplace) {
            this.getRouter().navTo(this._route(sName), Object.assign({ pid: this.getOwnerComponent().pid }, mParameters), undefined, !!bReplace);
        },

        showToast: function (sMessage) {
            MessageToast.show(sMessage);
        },

        showError: function (sMessage) {
            MessageBox.error(sMessage);
        },

        confirm: function (sMessage, sTitle) {
            return new Promise(function (resolve) {
                MessageBox.confirm(sMessage, {
                    title: sTitle,
                    actions: [MessageBox.Action.DELETE, MessageBox.Action.CANCEL],
                    emphasizedAction: MessageBox.Action.DELETE,
                    onClose: function (sAction) {
                        resolve(sAction === MessageBox.Action.DELETE);
                    }
                });
            });
        },

        sleep: function (iMs) {
            return new Promise(function (resolve) {
                setTimeout(resolve, iMs);
            });
        },

        /** One OData call; an error carries the message of the server. */
        request: async function (sMethod, sRoot, sPath, oBody, bAgain) {
            const mHeaders = { Accept: "application/json" };

            if (sMethod !== "GET") {
                if (!TOKENS[sRoot]) {
                    const oHead = await fetch(sRoot + "/", { method: "HEAD", headers: { "X-CSRF-Token": "Fetch" } });
                    TOKENS[sRoot] = oHead.headers.get("x-csrf-token") || "none";
                }
                mHeaders["X-CSRF-Token"] = TOKENS[sRoot];
                mHeaders["Content-Type"] = "application/json";
            }

            const oResponse = await fetch(sRoot + "/" + sPath, {
                method: sMethod,
                headers: mHeaders,
                body: oBody ? JSON.stringify(oBody) : undefined
            });

            if (oResponse.status === 403 && /required/i.test(oResponse.headers.get("x-csrf-token") || "") && !bAgain) {
                delete TOKENS[sRoot];
                return this.request(sMethod, sRoot, sPath, oBody, true);
            }

            const sText = await oResponse.text();
            let oData = {};
            try {
                oData = sText ? JSON.parse(sText) : {};
            } catch (e) {
                // not JSON, for example a login page
            }

            if (!oResponse.ok) {
                throw new Error(
                    (oData.error && oData.error.message) ||
                    (oResponse.status === 413 ? "The file is too large." : "The server answered with status " + oResponse.status + ".")
                );
            }
            if (sMethod !== "GET") {
                this.getOwnerComponent().tellOthers();
            }
            return oData;
        },

        get: function (sRoot, sPath) {
            return this.request("GET", sRoot, sPath);
        },

        post: function (sRoot, sPath, oBody) {
            return this.request("POST", sRoot, sPath, oBody);
        },

        remove: function (sRoot, sPath) {
            return this.request("DELETE", sRoot, sPath);
        },

        /**
         * Reads the open page again from the server; what the user typed or chose stays.
         * bQuiet: not asked for by the user, so no busy page and no error message. Resolves with false when it failed.
         */
        refreshPage: function (bQuiet) {
            return this._load(bQuiet);
        },

        /** Runs an action with the page busy and shows an error in plain words. bQuiet: neither of them. */
        busy: async function (sFailed, fnAction, bQuiet) {
            if (bQuiet) {
                return fnAction().catch(function () {});
            }
            const oView = this.getView();
            oView.setBusy(true);
            try {
                return await fnAction();
            } catch (oError) {
                this.showError(sFailed + "\n\n" + oError.message);
                return false;
            } finally {
                oView.setBusy(false);
            }
        },

        // ---------------------------------------------------------------- progress

        /** The popup of a running generation. aSteps: [title, description, step of the server] */
        openProgress: async function (sTitle, sAiText, aSteps) {
            if (!this._oProgress) {
                this._oProgress = new JSONModel();
                this.getView().setModel(this._oProgress, "progress");
                this._oDialog = await Fragment.load({
                    id: this.getView().getId(),
                    name: "techgen.view.fragments.GenerationProgress",
                    controller: this
                });
                // it stays open until the generation has ended
                this._oDialog.setEscapeHandler(function (oPromise) {
                    oPromise.reject();
                });
                this.getView().addDependent(this._oDialog);
            }
            this._oProgress.setData({
                title: sTitle,
                aiText: sAiText,
                time: "0:00",
                finished: false,
                steps: aSteps.map(function (aStep) {
                    return { title: aStep[0], description: aStep[1], server: aStep[2], state: "waiting" };
                })
            });
            this.setProgress(0);

            const iStart = Date.now();
            clearInterval(this._iTimer);
            this._iTimer = setInterval(() => {
                const iSeconds = Math.round((Date.now() - iStart) / 1000);
                this._oProgress.setProperty("/time", Math.floor(iSeconds / 60) + ":" + String(iSeconds % 60).padStart(2, "0"));
            }, 1000);
            this._oDialog.open();
        },

        /** Everything before the current step gets its tick mark. */
        setProgress: function (iCurrent) {
            this._oProgress.getProperty("/steps").forEach((oStep, i) => {
                this._oProgress.setProperty("/steps/" + i + "/state", i < iCurrent ? "done" : i === iCurrent ? "running" : "waiting");
            });
        },

        /** bDone: all tick marks are shown for a moment before the popup closes. */
        closeProgress: async function (bDone) {
            clearInterval(this._iTimer);
            if (bDone) {
                this._oProgress.setProperty("/finished", true);
                this.setProgress(this._oProgress.getProperty("/steps").length);
                await this.sleep(900);
            }
            this._oDialog.close();
        },

        onExit: function () {
            clearInterval(this._iTimer);
        },

        /** Waits until the generation of a request has ended; throws when it failed. Resolves with the newest version. */
        waitForSpec: async function (sRequestId) {
            // a long specification takes many calls of the AI
            const iEnd = Date.now() + 30 * 60 * 1000;
            let iLost = 0;

            while (Date.now() < iEnd) {
                await this.sleep(1200);
                let oRequest;
                try {
                    oRequest = await this.get(this.SPEC, "GenerationRequests(" + sRequestId + ")?$select=status,step,errorMessage");
                    iLost = 0;
                } catch (oError) {
                    // the server may be restarting
                    iLost += 1;
                    if (iLost > 10) {
                        throw oError;
                    }
                    continue;
                }
                // "writing", or "writing 5/14" for a long specification
                const [sStep, sCount] = String(oRequest.step || "").split(" ");
                const iStep = this._oProgress.getProperty("/steps").findIndex(function (oStep) {
                    return oStep.server === sStep;
                });
                if (iStep >= 0) {
                    this.setProgress(iStep);
                    if (sCount) {
                        const [sDone, sAll] = sCount.split("/");
                        this._oProgress.setProperty("/steps/" + iStep + "/description", sStep === "reading"
                            ? "A long specification: " + sDone + " of " + sAll + " parts read"
                            : sDone + " of " + sAll + " sections written");
                    }
                }
                if (oRequest.status === "Failed") {
                    const oFailed = new Error(oRequest.errorMessage || "The generation failed.");
                    oFailed.failed = true;
                    throw oFailed;
                }
                if (oRequest.status === "Completed") {
                    const oData = await this.get(this.SPEC, "GeneratedSpecs?$select=ID&$filter=request_ID eq " + sRequestId + "&$orderby=version desc&$top=1");
                    return oData.value[0].ID;
                }
            }
            throw new Error("The generation is still running. Look in History later.");
        },

        loadAis: async function () {
            const aAis = (await this.get(this.SPEC, "aiProviders()")).value;
            const bModel = !this.getOwnerComponent().shell;
            return aAis.map(function (oAi) {
                return Object.assign({ text: oAi.label + (bModel && oAi.model ? " (" + oAi.model + ")" : "") }, oAi);
            });
        },

        fileToBase64: function (oFile) {
            return new Promise(function (resolve, reject) {
                const oReader = new FileReader();
                oReader.onload = function () {
                    resolve(String(oReader.result).split(",")[1] || "");
                };
                oReader.onerror = function () {
                    reject(new Error(oFile.name + " cannot be read."));
                };
                oReader.readAsDataURL(oFile);
            });
        },

        saveFile: function (oFile) {
            const aBytes = Uint8Array.from(atob(oFile.contentBase64), function (c) {
                return c.charCodeAt(0);
            });
            const sUrl = URL.createObjectURL(new Blob([aBytes], { type: oFile.mimeType }));
            const oLink = document.createElement("a");
            oLink.href = sUrl;
            oLink.download = oFile.fileName;
            document.body.appendChild(oLink);
            oLink.click();
            oLink.remove();
            URL.revokeObjectURL(sUrl);
        },

        formatDateTime: function (vDate) {
            return vDate ? new Date(vDate).toLocaleString() : "-";
        }
    });
});
