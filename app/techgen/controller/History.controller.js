sap.ui.define([
    "techgen/controller/BaseController",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageToast",
    "sap/m/MessageBox"
], function (BaseController, JSONModel, MessageToast, MessageBox) {
    "use strict";

    return BaseController.extend("techgen.controller.History", {
        onInit: function () {
            var oViewModel = new JSONModel({
                busy: false,
                search: "",
                totalCount: 0,
                filteredCount: 0,
                withVersionsCount: 0,
                finalLatestCount: 0,
                projectsText: "Projects: 0 / 0",
                withVersionsText: "With Versions: 0",
                finalLatestText: "Final Latest: 0",
                projects: [],
                filteredProjects: []
            });

            this.getView().setModel(oViewModel, "history");

            var oRouter = this.getOwnerComponent().getRouter();
            oRouter.getRoute("history").attachPatternMatched(this._onHistoryMatched, this);
        },

        _onHistoryMatched: function () {
            this._loadProjects();
        },

        onRefreshPress: function () {
            this._loadProjects(true);
        },

        refreshPage: function (bQuiet) {
            return this._loadProjects(false, bQuiet);
        },

        _loadProjects: async function (bShowToast, bQuiet) {
            var oHistoryModel = this.getView().getModel("history");
            oHistoryModel.setProperty("/busy", !bQuiet);

            try {
                var oData = await this.get(
                    this.SPEC,
                    "GenerationRequests?$select=ID,title,projectName,moduleName,applicationType,status,createdAt,modifiedAt" +
                    "&$expand=generatedSpecs($select=ID,version,status,isLatest,modelName,modifiedAt)&$orderby=modifiedAt desc&$top=500"
                );
                var aProjects = oData.value.map(this._mapProject, this);

                oHistoryModel.setProperty("/projects", aProjects);
                this._applySearch();

                if (bShowToast) {
                    MessageToast.show("History refreshed");
                }
                return true;
            } catch (oError) {
                if (!bQuiet) {
                    MessageBox.error("The history could not be loaded.\n\n" + oError.message);
                }
                return false;
            } finally {
                oHistoryModel.setProperty("/busy", false);
            }
        },

        _mapProject: function (oRequest) {
            oRequest = oRequest || {};

            var aSpecs = Array.isArray(oRequest.generatedSpecs) ? oRequest.generatedSpecs.slice() : [];

            aSpecs.sort(function (a, b) {
                var nVersionA = a && a.version ? a.version : 0;
                var nVersionB = b && b.version ? b.version : 0;
                return nVersionB - nVersionA;
            });

            var oLatestSpec = aSpecs.find(function (oItem) {
                return !!oItem.isLatest;
            }) || aSpecs[0] || null;

            var sProjectName = oRequest.projectName || "";
            var sTitle = oRequest.title || "";
            var sModule = oRequest.moduleName || "-";
            var sAppType = oRequest.applicationType || "-";

            var sDisplayTitle = sProjectName || sTitle || "Untitled Project";

            var sSubtitle = "";
            if (sTitle && sProjectName && sTitle !== sProjectName) {
                sSubtitle = sTitle;
            } else if (sModule || sAppType) {
                sSubtitle = [sModule, sAppType].filter(Boolean).join(" • ");
            } else {
                sSubtitle = "Technical Specification Request";
            }

            var sLatestStatus = oLatestSpec ? (oLatestSpec.status || "Draft") : (oRequest.status === "InProgress" ? "Running" : oRequest.status === "Failed" ? "Failed" : "No Versions");
            var iLatestVersion = oLatestSpec ? (oLatestSpec.version || 1) : 0;
            var sLatestModel = oLatestSpec ? (oLatestSpec.modelName || "-") : "-";

            var sLatestStatusState = { Final: "Success", Draft: "Information", Failed: "Error", Running: "Warning" }[sLatestStatus] || "None";

            var vUpdatedAt =
                (oLatestSpec && (oLatestSpec.modifiedAt || oLatestSpec.createdAt)) ||
                oRequest.modifiedAt ||
                oRequest.createdAt;

            var sUpdatedAtText = this.formatDateTime(vUpdatedAt);

            return {
                ID: oRequest.ID,
                title: sTitle,
                projectName: sProjectName,
                displayTitle: sDisplayTitle,
                subtitle: sSubtitle,

                moduleName: sModule,
                applicationType: sAppType,

                versionCount: aSpecs.length,
                versionsText: aSpecs.length + " version" + (aSpecs.length === 1 ? "" : "s"),

                latestVersion: iLatestVersion,
                latestVersionText: iLatestVersion ? "Latest v" + iLatestVersion : "No Version",

                latestStatus: sLatestStatus,
                latestStatusState: sLatestStatusState,

                latestModel: sLatestModel,
                modelText: "Model: " + sLatestModel,

                requestTitle: sTitle || "Title not available",
                moduleText: "Module: " + sModule,
                applicationTypeText: "App Type: " + sAppType,

                updatedAt: vUpdatedAt,
                updatedAtText: sUpdatedAtText,
                updatedLine: "Updated: " + sUpdatedAtText,

                searchText: [
                    sDisplayTitle,
                    sTitle,
                    sProjectName,
                    sModule,
                    sAppType,
                    sLatestStatus,
                    sLatestModel
                ].join(" ").toLowerCase()
            };
        },

        _applySearch: function () {
            var oHistoryModel = this.getView().getModel("history");
            var aProjects = oHistoryModel.getProperty("/projects") || [];
            var sSearch = (oHistoryModel.getProperty("/search") || "").trim().toLowerCase();

            var aFiltered = aProjects.filter(function (oProject) {
                if (!sSearch) {
                    return true;
                }
                return oProject.searchText.indexOf(sSearch) !== -1;
            });

            var iWithVersionsCount = aFiltered.filter(function (oProject) {
                return oProject.versionCount > 0;
            }).length;

            var iFinalLatestCount = aFiltered.filter(function (oProject) {
                return oProject.latestStatus === "Final";
            }).length;

            oHistoryModel.setProperty("/filteredProjects", aFiltered);
            oHistoryModel.setProperty("/totalCount", aProjects.length);
            oHistoryModel.setProperty("/filteredCount", aFiltered.length);
            oHistoryModel.setProperty("/withVersionsCount", iWithVersionsCount);
            oHistoryModel.setProperty("/finalLatestCount", iFinalLatestCount);

            oHistoryModel.setProperty("/projectsText", "Projects: " + aFiltered.length + " / " + aProjects.length);
            oHistoryModel.setProperty("/withVersionsText", "With Versions: " + iWithVersionsCount);
            oHistoryModel.setProperty("/finalLatestText", "Final Latest: " + iFinalLatestCount);
        },

        onSearchLiveChange: function (oEvent) {
            var sValue = oEvent.getParameter("newValue") || "";
            this.getView().getModel("history").setProperty("/search", sValue);
            this._applySearch();
        },

        onSearch: function (oEvent) {
            var sValue = oEvent.getParameter("query") || oEvent.getSource().getValue() || "";
            this.getView().getModel("history").setProperty("/search", sValue);
            this._applySearch();
        },

        onClearSearch: function () {
            this.getView().getModel("history").setProperty("/search", "");
            this._applySearch();
        },

        onProjectPress: function (oEvent) {
            var oContext = oEvent.getSource().getBindingContext("history");
            var oProject = oContext && oContext.getObject();

            if (!oProject || !oProject.ID) {
                MessageToast.show("Unable to open selected project");
                return;
            }

            this.getOwnerComponent().getRouter().navTo("historyDetail", {
                requestId: oProject.ID
            });
        }
    });
});
