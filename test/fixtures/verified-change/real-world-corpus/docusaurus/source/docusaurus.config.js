module.exports = {
  title: "Docusaurus",
  tagline: "Build optimized websites quickly",
  presets: [
    [
      "classic",
      {
        docs: {
          path: "docs",
          routeBasePath: "docs",
          sidebarPath: require.resolve("./sidebars.js"),
        },
        blog: false,
      },
    ],
  ],
  staticDirectories: ["static"],
};
