sap.ui.define([], function () {
	"use strict";

	// The one map of QuickDev: the areas of a project, their sections, their links and the component that shows them.
	// The side navigation, the command palette, the dashboard cards and the QuickDev Agent all use it.
	//
	// Every component listens to the same hash with its own patterns (see PLAN-SUITE.md "Links"):
	//   shell        ""  p/{id}
	//   designer     p/{id}/design…  p/{id}/golive…  p/{id}/files  p/{id}/test/scripts…
	//   quicktest    p/{id}/test…
	//   quickreview  p/{id}/review…  p/{id}/settings…

	const COMPONENTS = {
		designer: { name: "tourd.designer" },
		quicktest: { name: "quicktest" },
		quickreview: { name: "quickreview" }
	};

	const q = (tab) => (tab ? "?tab=" + encodeURIComponent(tab) : "");

	// key, icon, text (i18n key), the component, and each section: key, text, link
	const AREAS = [
		{ key: "overview", icon: "sap-icon://business-objects-experience", text: "areaOverview", link: (id) => `p/${id}` },
		{
			key: "design",
			icon: "sap-icon://learning-assistant",
			text: "areaDesign",
			hint: "areaDesignHint",
			comp: "designer",
			sections: [
				{ key: "recordings", text: "secRecordings", icon: "sap-icon://record", link: (id) => `p/${id}/design${q("recordings")}` },
				{ key: "tours", text: "secTours", icon: "sap-icon://journey-arrive", link: (id) => `p/${id}/design${q("tours")}` },
				{ key: "help", text: "secHelp", icon: "sap-icon://sys-help", link: (id) => `p/${id}/design${q("help")}` }
			]
		},
		{
			key: "testing",
			icon: "sap-icon://lab",
			text: "areaTesting",
			hint: "areaTestingHint",
			comp: "quicktest",
			sections: [
				{ key: "dashboard", text: "secTestOverview", icon: "sap-icon://business-objects-experience", link: (id) => `p/${id}/test` },
				{ key: "requirements", text: "secRequirements", icon: "sap-icon://request", link: (id) => `p/${id}/test${q("requirements")}` },
				{ key: "cases", text: "secCases", icon: "sap-icon://task", link: (id) => `p/${id}/test${q("cases")}` },
				{ key: "matrix", text: "secCoverage", icon: "sap-icon://org-chart", link: (id) => `p/${id}/test${q("matrix")}` },
				{ key: "runs", text: "secRuns", icon: "sap-icon://play", link: (id) => `p/${id}/test${q("runs")}` },
				{ key: "automation", text: "secAutomation", icon: "sap-icon://source-code", link: (id) => `p/${id}/test${q("automation")}` },
				{ key: "scripts", text: "secScripts", icon: "sap-icon://syntax", comp: "designer", link: (id) => `p/${id}/test/scripts` },
				{ key: "setup", text: "secTestSetup", icon: "sap-icon://action-settings", link: (id) => `p/${id}/test${q("setup")}` }
			]
		},
		{
			key: "review",
			icon: "sap-icon://inspection",
			text: "areaReview",
			hint: "areaReviewHint",
			comp: "quickreview",
			sections: [{ key: "reviews", text: "secReviews", icon: "sap-icon://inspection", link: (id) => `p/${id}/review` }]
		},
		{
			key: "golive",
			icon: "sap-icon://flight",
			text: "areaGoLive",
			hint: "areaGoLiveHint",
			comp: "designer",
			sections: [
				{ key: "readiness", text: "secReadiness", icon: "sap-icon://task", link: (id) => `p/${id}/golive${q("readiness")}` },
				{ key: "checklist", text: "secChecklist", icon: "sap-icon://checklist-item", link: (id) => `p/${id}/golive${q("checklist")}` },
				{ key: "cutover", text: "secCutover", icon: "sap-icon://calendar", link: (id) => `p/${id}/golive${q("cutover")}` },
				{ key: "runbook", text: "secRunbook", icon: "sap-icon://list", link: (id) => `p/${id}/golive${q("runbook")}` }
			]
		},
		{ key: "files", icon: "sap-icon://folder-blank", text: "areaFiles", hint: "areaFilesHint", comp: "designer", link: (id) => `p/${id}/files` },
		{
			key: "settings",
			icon: "sap-icon://action-settings",
			text: "areaSettings",
			comp: "quickreview",
			sections: [
				{ key: "project", text: "secProjectSettings", icon: "sap-icon://action-settings", link: (id) => `p/${id}/settings` },
				{ key: "guidelines", text: "secGuidelines", icon: "sap-icon://course-book", link: (id) => `p/${id}/settings/guidelines` }
			]
		}
	];

	const byKey = Object.fromEntries(AREAS.map((a) => [a.key, a]));

	const queryOf = (qs) => {
		const out = {};
		for (const part of String(qs || "").split("&")) {
			if (!part) continue;
			const [k, v = ""] = part.split("=");
			out[decodeURIComponent(k)] = decodeURIComponent(v);
		}
		return out;
	};

	// the section a detail page belongs to (p/{id}/test/case/… is a test case: Testing › Test cases)
	const TEST_DETAIL = { req: "requirements", case: "cases", run: "runs" };

	/**
	 * Where a hash points: { page: "home" | "overview" | "area", pid, area, section, comp }.
	 * page "area" is shown by the component comp; the others by the shell.
	 */
	function parse(hash) {
		const [path, qs] = String(hash || "").replace(/^#?\/?/, "").split("?");
		const seg = path.split("/").filter(Boolean);
		const query = queryOf(qs);
		if (seg[0] !== "p" || !seg[1]) return { page: "home", pid: null, area: "home", section: "", query };
		const pid = seg[1];
		const a = seg[2];
		const loc = (area, section, comp) => ({ page: comp ? "area" : "overview", pid, area, section: section || "", comp: comp || null, query });
		switch (a) {
			case undefined:
				return loc("overview", "");
			case "design":
				return loc("design", seg[3] === "tour" ? "tours" : query.tab || "recordings", "designer");
			case "golive":
				return loc("golive", query.tab || "readiness", "designer");
			case "files":
				return loc("files", "", "designer");
			case "test":
				if (seg[3] === "scripts") return loc("testing", "scripts", "designer");
				return loc("testing", TEST_DETAIL[seg[3]] || query.tab || "dashboard", "quicktest");
			case "review":
				// the rules moved to the project's settings (old links keep working)
				if (seg[3] === "rules") return loc("settings", "guidelines", "quickreview");
				return loc("review", "reviews", "quickreview");
			case "settings":
				return loc("settings", seg[3] === "guidelines" ? "guidelines" : "project", "quickreview");
			default:
				return loc("overview", "");
		}
	}

	/** The link of an area (its first section) or of one of its sections. */
	function link(pid, area, section) {
		const a = byKey[area];
		if (!a) return "";
		if (section && a.sections) {
			const s = a.sections.find((x) => x.key === section);
			if (s) return s.link(pid);
		}
		return a.link ? a.link(pid) : a.sections[0].link(pid);
	}

	/** The key the side navigation selects for a location. */
	function navKey(loc) {
		if (loc.page === "home") return "home";
		const a = byKey[loc.area];
		return a && a.sections && loc.section ? `${loc.area}.${loc.section}` : loc.area;
	}

	return { AREAS, COMPONENTS, byKey, parse, link, navKey, queryOf };
});
