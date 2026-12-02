import { defineConfig } from "tsdown";

export default defineConfig([
	{
		entry: { index: "src/index.ts" },
		format: ["esm"],
		fixedExtension: false,
		dts: true,
		// A Workers library. Dependencies (the @atproto spaces packages
		// included) stay external and are resolved by the host's bundler.
		platform: "browser",
		external: [/^cloudflare:/],
	},
]);
