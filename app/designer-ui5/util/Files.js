sap.ui.define([], function () {
	"use strict";

	// Choosing a file from the computer and reading it (the same helper as in the QuickTest app).
	return {
		/** Opens the file chooser. Resolves to the File, or null when the person cancels. */
		pick(accept) {
			return new Promise((resolve) => {
				const input = document.createElement("input");
				input.type = "file";
				if (accept) input.accept = accept;
				input.onchange = () => resolve(input.files[0] || null);
				input.addEventListener("cancel", () => resolve(null));
				input.click();
			});
		},

		/** The bytes of a file as base64 (a workbook is binary and travels in JSON). */
		async base64(file) {
			const bytes = new Uint8Array(await file.arrayBuffer());
			let binary = "";
			for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
			return btoa(binary);
		},

		/** Text from a file; a UTF-8 byte order mark is dropped. */
		async text(file) {
			return (await file.text()).replace(/^﻿/, "");
		}
	};
});
