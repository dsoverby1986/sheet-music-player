/* global loadPyodide */
"use strict";

const say = (kind, data) => postMessage({ kind, ...data });
const step = (text) => say("status", { text });

let py;

async function init() {
  const config = await (await fetch("/ungrave/config.json")).json();
  const abs = (url) => new URL(url, self.location.origin).href;
  const wheels = config.wheels.map(abs);
  const pymupdf = abs(config.pymupdf);

  step("Loading engraved-PDF converter");
  importScripts(abs(config.pyodide) + "pyodide.js");
  py = await loadPyodide({ indexURL: abs(config.pyodide) });
  step("Loading PDF reader");
  await py.loadPackage("micropip");
  await py.loadPackage(pymupdf);
  step("Loading notation reader");
  py.globals.set("wheels", py.toPy(wheels));
  await py.runPythonAsync(
    "import micropip\nawait micropip.install(list(wheels), deps=False)",
  );
  await py.loadPackage("numpy");
  py.FS.mkdirTree("/home/pyodide/web");
  const app = await (await fetch("/ungrave/app.py")).text();
  py.FS.writeFile("/home/pyodide/web/app.py", app);
  py.runPython(
    'import sys; sys.path.insert(0, "/home/pyodide/web"); import app',
  );
  say("ready", {});
}

async function convert(message) {
  step("Reading engraved notation");
  const pdf =
    "/tmp/" + ((message.name || "score.pdf").replace(/[^\w.-]/g, "_") || "score.pdf");
  py.FS.writeFile(pdf, new Uint8Array(message.bytes));
  py.globals.set("pdf_path", pdf);
  const result = JSON.parse(
    py.runPython("import json; json.dumps(app.convert(pdf_path))"),
  );
  py.FS.unlink(pdf);
  if (!result.ok) {
    say("error", result);
    return;
  }
  say("result", {
    musicxml: result.musicxml,
    warnings: result.warnings,
  });
}

const ready = init().catch((error) =>
  say("fatal", { error: String((error && error.stack) || error) }),
);

onmessage = async (event) => {
  await ready;
  try {
    if (event.data.kind === "convert") {
      await convert(event.data);
    }
  } catch (error) {
    say("error", {
      ok: false,
      unsupported: false,
      error: String((error && error.stack) || error),
    });
  }
};
