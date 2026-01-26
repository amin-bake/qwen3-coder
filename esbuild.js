const esbuild = require("esbuild");
const fs = require("fs");
const path = require("path");

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");

/**
 * Copy webview files to dist directory
 */
function copyWebviewFiles() {
  const srcDir = path.join(__dirname, "src", "webview");
  const destDir = path.join(__dirname, "dist", "webview");

  // Create dist/webview directory if it doesn't exist
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  // Copy individual files
  const files = ["index.html", "styles.css"];
  files.forEach((file) => {
    const srcPath = path.join(srcDir, file);
    const destPath = path.join(destDir, file);
    if (fs.existsSync(srcPath)) {
      fs.copyFileSync(srcPath, destPath);
      console.log(`Copied ${file} to dist/webview/`);
    } else {
      console.warn(`Warning: ${file} not found in src/webview/`);
    }
  });

  // Copy main.js
  const mainJsSrc = path.join(srcDir, "main.js");
  const mainJsDest = path.join(destDir, "main.js");
  if (fs.existsSync(mainJsSrc)) {
    fs.copyFileSync(mainJsSrc, mainJsDest);
    console.log(`Copied main.js to dist/webview/`);
  }

  // Copy components directory
  const componentsSrcDir = path.join(srcDir, "components");
  const componentsDestDir = path.join(destDir, "components");

  if (fs.existsSync(componentsSrcDir)) {
    // Create components directory in dist
    if (!fs.existsSync(componentsDestDir)) {
      fs.mkdirSync(componentsDestDir, { recursive: true });
    }

    // Copy all component files
    const componentFiles = fs.readdirSync(componentsSrcDir);
    componentFiles.forEach((file) => {
      const srcPath = path.join(componentsSrcDir, file);
      const destPath = path.join(componentsDestDir, file);
      if (fs.statSync(srcPath).isFile()) {
        fs.copyFileSync(srcPath, destPath);
        console.log(`Copied components/${file} to dist/webview/components/`);
      }
    });
  } else {
    console.warn(`Warning: components directory not found in src/webview/`);
  }
}

/**
 * @type {import('esbuild').Plugin}
 */
const esbuildProblemMatcherPlugin = {
  name: "esbuild-problem-matcher",

  setup(build) {
    build.onStart(() => {
      console.log("[watch] build started");
    });
    build.onEnd((result) => {
      result.errors.forEach(({ text, location }) => {
        console.error(`✘ [ERROR] ${text}`);
        console.error(
          `    ${location.file}:${location.line}:${location.column}:`
        );
      });
      console.log("[watch] build finished");
    });
  },
};

async function main() {
  const ctx = await esbuild.context({
    entryPoints: ["src/extension.ts"],
    bundle: true,
    format: "cjs",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: "node",
    outfile: "dist/extension.js",
    external: ["vscode"],
    logLevel: "info",
    define: {
      "process.env.NODE_ENV": JSON.stringify(
        production ? "production" : "development"
      ),
    },
    treeShaking: true,
    plugins: [
      /* add to the end of plugins array */
      esbuildProblemMatcherPlugin,
    ],
  });
  if (watch) {
    copyWebviewFiles(); // Copy files initially for watch mode
    await ctx.watch();
  } else {
    await ctx.rebuild();
    copyWebviewFiles();
    await ctx.dispose();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
