import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import {
  copyFile,
  mkdir,
  open,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createInflateRaw } from "node:zlib";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(root, "public");
const modelsDir = path.join(publicDir, "models");
const ortDir = path.join(publicDir, "ort");
const pdfjsWasmDir = path.join(publicDir, "pdfjs", "wasm");

const HOMR_RELEASE =
  "https://github.com/liebharc/homr/releases/download/onnx_checkpoints";
const RAPIDOCR =
  "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.9.2/onnx";
const HOMR_WEB_RELEASE =
  "https://github.com/jymen/homr-web/releases/download/models-homr0.7.0";

const MODELS = [
  {
    sha256: "3e10fd5ae52d0b86792721922fcd954c283a7ed365de7446425bdabe38f3e57d",
    filename: "decoder_pytorch_model_396-f6feedb42ff90087d898b0941a55d040fa6b2903.onnx",
    kind: "zip",
    url: `${HOMR_RELEASE}/decoder_pytorch_model_396-f6feedb42ff90087d898b0941a55d040fa6b2903.zip`,
  },
  {
    sha256: "9db62d5a6a13c8df2df321af3bcf72c7f81a95d4f876d4f0c202b28f8658087e",
    filename:
      "encoder_pytorch_model_396-f6feedb42ff90087d898b0941a55d040fa6b2903_fp16.onnx",
    kind: "zip",
    url: `${HOMR_RELEASE}/encoder_pytorch_model_396-f6feedb42ff90087d898b0941a55d040fa6b2903_fp16.zip`,
  },
  {
    sha256: "4c16df852b3789f2676b0d49f0545dab0740e4005f7b472c5252add642f5d5eb",
    filename: "encoder_pytorch_model_396-f6feedb42ff90087d898b0941a55d040fa6b2903.onnx",
    kind: "zip",
    url: `${HOMR_RELEASE}/encoder_pytorch_model_396-f6feedb42ff90087d898b0941a55d040fa6b2903.zip`,
  },
  {
    sha256: "60f495496cb41473c0521d0811d8f44b9d5cff892d287974a8aebb3eaee2fa83",
    filename: "segnet_308-3296ccd40960f90ca6ab9c035cca945675d30a0f_fp16.onnx",
    kind: "zip",
    url: `${HOMR_RELEASE}/segnet_308-3296ccd40960f90ca6ab9c035cca945675d30a0f_fp16.zip`,
  },
  {
    sha256: "6ed36640db4ef5d223098b6d5efe4eda97c66b24a2c72faab8a018c749003a8d",
    filename: "segnet_308-3296ccd40960f90ca6ab9c035cca945675d30a0f.onnx",
    kind: "zip",
    url: `${HOMR_RELEASE}/segnet_308-3296ccd40960f90ca6ab9c035cca945675d30a0f.zip`,
  },
  {
    sha256: "090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f",
    filename: "PP-OCRv6_det_small.onnx",
    kind: "plain",
    url: `${RAPIDOCR}/PP-OCRv6/det/PP-OCRv6_det_small.onnx`,
  },
  {
    sha256: "e47acedf663230f8863ff1ab0e64dd2d82b838fceb5957146dab185a89d6215c",
    filename: "ch_ppocr_mobile_v2.0_cls_mobile.onnx",
    kind: "plain",
    url: `${RAPIDOCR}/PP-OCRv4/cls/ch_ppocr_mobile_v2.0_cls_mobile.onnx`,
  },
  {
    sha256: "6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884",
    filename: "PP-OCRv6_rec_small.onnx",
    kind: "plain",
    url: `${RAPIDOCR}/PP-OCRv6/rec/PP-OCRv6_rec_small.onnx`,
  },
  {
    sha256: "037fac028e121b4d133e5f6bcd1099a1914e692e68ed90f7d3e1bb94d5bdcda3",
    filename: "tab-digits-037fac028e12.onnx",
    kind: "plain",
    url: `${HOMR_WEB_RELEASE}/tab-digits-037fac028e12.onnx`,
  },
];

async function sha256File(filePath) {
  const hash = createHash("sha256");
  hash.update(await readFile(filePath));
  return hash.digest("hex");
}

async function exists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

async function download(url, dest) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || !response.body) {
    throw new Error(`Download failed (${response.status}) for ${url}`);
  }
  await pipeline(response.body, createWriteStream(dest));
}

async function readExact(handle, buffer, position) {
  let read = 0;
  while (read < buffer.length) {
    const { bytesRead } = await handle.read(
      buffer,
      read,
      buffer.length - read,
      position + read,
    );
    if (bytesRead === 0) {
      throw new Error("Unexpected end of zip");
    }
    read += bytesRead;
  }
}

function inflateRawBuffer(compressed) {
  return new Promise((resolve, reject) => {
    const inflate = createInflateRaw();
    const chunks = [];
    const output = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(chunk);
        callback();
      },
    });
    inflate.on("error", reject);
    output.on("error", reject);
    inflate.on("end", () => {
      resolve({
        data: Buffer.concat(chunks),
        consumed: inflate.bytesWritten,
      });
    });
    inflate.pipe(output);
    inflate.end(compressed);
  });
}

async function unzipOnnx(zipPath, filename, destDir) {
  await mkdir(destDir, { recursive: true });
  const handle = await open(zipPath, "r");
  let extracted = null;
  try {
    const { size } = await handle.stat();
    let offset = 0;
    while (offset + 30 <= size) {
      const header = Buffer.alloc(30);
      await readExact(handle, header, offset);
      if (header.readUInt32LE(0) !== 0x04034b50) {
        break;
      }
      const flags = header.readUInt16LE(6);
      const method = header.readUInt16LE(8);
      const compressedSize = header.readUInt32LE(18);
      const nameLength = header.readUInt16LE(26);
      const extraLength = header.readUInt16LE(28);
      const nameBuffer = Buffer.alloc(nameLength);
      await readExact(handle, nameBuffer, offset + 30);
      const name = nameBuffer.toString("utf8").replaceAll("\\", "/");
      const dataOffset = offset + 30 + nameLength + extraLength;
      if (!name || name.endsWith("/")) {
        offset = dataOffset;
        continue;
      }

      const descriptor = (flags & 0x08) !== 0 && compressedSize === 0;
      let payload;
      let consumed;
      if (method === 0) {
        if (descriptor) {
          throw new Error(`Stored zip entry ${name} is missing its size`);
        }
        payload = Buffer.alloc(compressedSize);
        await readExact(handle, payload, dataOffset);
        consumed = compressedSize;
      } else if (method === 8) {
        const available = descriptor ? size - dataOffset : compressedSize;
        const compressed = Buffer.alloc(available);
        await readExact(handle, compressed, dataOffset);
        const inflated = await inflateRawBuffer(compressed);
        payload = inflated.data;
        consumed = descriptor ? inflated.consumed : compressedSize;
      } else {
        throw new Error(`Unsupported zip method ${method} for ${name}`);
      }

      const entryName = path.basename(name);
      if (entryName === filename) {
        const outPath = path.join(destDir, entryName);
        await writeFile(outPath, payload);
        extracted = outPath;
      }

      let next = dataOffset + consumed;
      if ((flags & 0x08) !== 0) {
        const marker = Buffer.alloc(4);
        await readExact(handle, marker, next);
        next += marker.readUInt32LE(0) === 0x08074b50 ? 16 : 12;
      }
      offset = next;
    }
  } finally {
    await handle.close();
  }

  if (!extracted) {
    throw new Error(`Could not find ${filename} inside ${zipPath}`);
  }
  return extracted;
}

async function copyDirFiles(from, to, predicate) {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (!entry.isFile() || (predicate && !predicate(entry.name))) {
      continue;
    }
    await copyFile(path.join(from, entry.name), path.join(to, entry.name));
  }
}

async function copyRuntimeAssets() {
  await copyFile(
    path.join(root, "node_modules", "pdfjs-dist", "build", "pdf.worker.min.mjs"),
    path.join(publicDir, "pdf.worker.min.mjs"),
  );
  await copyDirFiles(
    path.join(root, "node_modules", "pdfjs-dist", "wasm"),
    pdfjsWasmDir,
  );
  await copyDirFiles(
    path.join(root, "node_modules", "onnxruntime-web", "dist"),
    ortDir,
    (name) => name.startsWith("ort-wasm-simd-threaded"),
  );
}

async function ensureModel(model, scratch) {
  const targetDir = path.join(modelsDir, model.sha256);
  const target = path.join(targetDir, model.filename);
  if ((await exists(target)) && (await sha256File(target)) === model.sha256) {
    console.log(`ready ${model.filename}`);
    return;
  }

  console.log(`fetching ${model.filename}`);
  await mkdir(targetDir, { recursive: true });
  const downloaded = path.join(scratch, `${model.sha256}.download`);
  await download(model.url, downloaded);

  let source = downloaded;
  if (model.kind === "zip") {
    source = await unzipOnnx(
      downloaded,
      model.filename,
      path.join(scratch, model.sha256),
    );
  }

  const actual = await sha256File(source);
  if (actual !== model.sha256) {
    throw new Error(
      `${model.filename} hashed to ${actual}, expected ${model.sha256}`,
    );
  }
  await copyFile(source, target);
  console.log(`saved ${model.filename}`);
}

async function main() {
  await copyRuntimeAssets();
  await mkdir(modelsDir, { recursive: true });
  const scratch = path.join(tmpdir(), "sheet-music-player-omr");
  await rm(scratch, { recursive: true, force: true });
  await mkdir(scratch, { recursive: true });
  try {
    for (const model of MODELS) {
      await ensureModel(model, scratch);
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  await writeFile(
    path.join(modelsDir, "README.txt"),
    "OMR models for in-browser PDF conversion. Generated by npm run prepare-omr.\n",
  );
  console.log("OMR assets are ready.");
}

await main();
