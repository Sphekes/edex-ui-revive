const fs = require("fs");
const path = require("path");
const stdout = process.stdout;
const UglifyJS = require("terser");
const CleanCSS = require("clean-css");
JSON.minify = require("node-json-minify");

const ROOT_DIR = path.join(__dirname, "prebuild-src");

function writeMinified(targetPath, data) {
    return new Promise((res, rej) => {
        fs.writeFile(targetPath, data, (err) => {
            if (err) {
                stdout.write(" -  ❌\n\n\n", () => {
                    rej(err);
                });
                return;
            }
            stdout.write(" -  ✓\n", () => {
                res();
            });
        });
    });
}

async function recursiveMinify(dirPath) {
    let entries;
    try {
        entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch (e) {
        return;
    }

    for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const filePath = path.join(dirPath, entry.name);

        if (entry.isDirectory()) {
            if (entry.name === "node_modules") continue;
            await recursiveMinify(filePath);
            continue;
        }
        if (!entry.isFile()) continue;

        // Do not process grid.json because it's heavy and pre-minified, and themes and keyboard files to leave them in a human-readable state
        if (filePath.endsWith(".json") && !filePath.endsWith("icons.json")) continue;
        // See #446
        if (filePath.endsWith("file-icons-match.js")) continue;

        stdout.write(path.relative(ROOT_DIR, filePath) + "...");

        switch (path.extname(filePath).slice(1)) {
            case "js": {
                const minified = await UglifyJS.minify(fs.readFileSync(filePath, { encoding: "utf-8" }), {
                    ecma: 2022,
                    compress: {
                        dead_code: false,
                        unused: false
                    },
                    format: {
                        beautify: false,
                        ecma: 2022
                    }
                });
                if (!minified.error) {
                    await writeMinified(filePath, minified.code);
                } else {
                    stdout.write(" -  ❌\n\n\n");
                    throw minified.error;
                }
                break;
            }
            case "css": {
                const output = new CleanCSS({ level: 2 }).minify(fs.readFileSync(filePath, { encoding: "utf-8" }));
                if (output.errors.length >= 1) {
                    stdout.write(" -  ❌\n\n\n");
                    throw output.errors;
                } else {
                    await writeMinified(filePath, output.styles);
                }
                break;
            }
            case "json": {
                let out;
                try {
                    out = JSON.minify(fs.readFileSync(filePath, { encoding: "utf-8" }));
                } catch (err) {
                    stdout.write(" -  ❌\n\n\n");
                    throw err;
                }
                await writeMinified(filePath, out);
                break;
            }
            default:
                stdout.write("\n");
        }
    }
}

recursiveMinify(ROOT_DIR).catch(err => {
    console.error(err);
    process.exit(1);
});
