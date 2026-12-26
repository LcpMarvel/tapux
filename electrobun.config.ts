import type { ElectrobunConfig } from "electrobun";

const config: ElectrobunConfig = {
  app: {
    name: "TapUX",
    identifier: "dev.tapux.app",
    version: "0.1.0",
    description: "Low-fidelity interactive prototyping workbench for Coding Agents and developers",
    urlSchemes: ["tapux"],
    fileAssociations: [
      {
        ext: ["excalidraw", "tapux"],
        name: "TapUX Flow Document",
        role: "Viewer",
      },
    ],
  },
  build: {
    bun: {
      entrypoint: "src/bun/index.ts",
    },
    copy: {
      "dist/web": "views/main",
      "dist/bin/tapux-mcp": "bin/tapux-mcp",
    },
    buildFolder: "build",
    artifactFolder: "artifacts",
    mac: {
      icons: "assets/icon.iconset",
      bundleCEF: false,
      bundleWGPU: false,
      defaultRenderer: "native",
      codesign: process.env.TAPUX_CODESIGN === "1",
      notarize: process.env.TAPUX_NOTARIZE === "1",
      createDmg: process.env.TAPUX_CREATE_DMG === "1",
    },
  },
  runtime: {
    exitOnLastWindowClosed: true,
  },
  release: {
    baseUrl: process.env.TAPUX_RELEASE_URL || "",
    generatePatch: false,
  },
};

export default config;
