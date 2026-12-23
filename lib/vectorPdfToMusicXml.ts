import type { PdfConvertProgress } from "./pdfToMusicXml";

type WorkerMessage = {
  kind: string;
  text?: string;
  musicxml?: string;
  warnings?: string[];
  error?: string;
  unsupported?: boolean;
};

export class UnsupportedEngravedPdfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedEngravedPdfError";
  }
}

let worker: Worker | null = null;
let ready: Promise<Worker> | null = null;

function resetWorker() {
  worker?.terminate();
  worker = null;
  ready = null;
}

async function assetsAvailable(): Promise<boolean> {
  try {
    const response = await fetch("/ungrave/config.json", { method: "HEAD" });
    if (!response.ok) {
      return false;
    }
    const wasm = await fetch("/ungrave/pyodide/pyodide.asm.wasm", {
      method: "HEAD",
    });
    return wasm.ok;
  } catch {
    return false;
  }
}

function getWorker(
  onProgress?: (progress: PdfConvertProgress) => void,
): Promise<Worker> {
  if (!ready) {
    ready = new Promise<Worker>((resolve, reject) => {
      const next = new Worker("/ungrave/worker.js");
      worker = next;
      const onMessage = (event: MessageEvent<WorkerMessage>) => {
        if (event.data.kind === "status" && event.data.text) {
          onProgress?.({
            page: 0,
            pageCount: 0,
            message: event.data.text,
          });
        }
        if (event.data.kind === "ready") {
          next.removeEventListener("message", onMessage);
          resolve(next);
        }
        if (event.data.kind === "fatal") {
          next.removeEventListener("message", onMessage);
          resetWorker();
          reject(
            new Error(
              event.data.error ||
                "Could not load the engraved-PDF converter. Run npm run prepare-omr, then reload.",
            ),
          );
        }
      };
      next.addEventListener("message", onMessage);
      next.addEventListener("error", () => {
        resetWorker();
        reject(
          new Error(
            "Could not load the engraved-PDF converter. Run npm run prepare-omr, then reload.",
          ),
        );
      });
    });
  }
  return ready;
}

export async function vectorPdfToMusicXml(
  file: File,
  onProgress?: (progress: PdfConvertProgress) => void,
): Promise<string> {
  if (!(await assetsAvailable())) {
    throw new UnsupportedEngravedPdfError(
      "Engraved-PDF conversion assets are missing.",
    );
  }

  onProgress?.({
    page: 0,
    pageCount: 0,
    message: "Checking for engraved notation",
  });

  const converter = await getWorker(onProgress);
  const bytes = await file.arrayBuffer();

  return new Promise<string>((resolve, reject) => {
    const onMessage = (event: MessageEvent<WorkerMessage>) => {
      if (event.data.kind === "status" && event.data.text) {
        onProgress?.({
          page: 0,
          pageCount: 0,
          message: event.data.text,
        });
        return;
      }
      if (event.data.kind === "result" && event.data.musicxml) {
        converter.removeEventListener("message", onMessage);
        resolve(event.data.musicxml);
        return;
      }
      if (event.data.kind === "error") {
        converter.removeEventListener("message", onMessage);
        const message =
          event.data.error || "Could not read this engraved PDF.";
        reject(
          event.data.unsupported
            ? new UnsupportedEngravedPdfError(message)
            : new Error(message),
        );
      }
    };
    converter.addEventListener("message", onMessage);
    converter.postMessage(
      {
        kind: "convert",
        name: file.name,
        bytes,
      },
      [bytes],
    );
  });
}
