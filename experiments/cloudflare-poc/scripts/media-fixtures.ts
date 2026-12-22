import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export function files(dir: string) {
  const data = new Map<string, Buffer>();
  for (const ext of ["jpg", "png", "webp", "avif", "webm"]) {
    const path = `${dir}/sample.${ext}`;
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=160x90:duration=1",
      ...(ext === "webm" ? ["-c:v", "libvpx-vp9"] : ["-frames:v", "1"]), path]);
    data.set(ext, readFileSync(path));
  }
  data.set("usdz", execFileSync("python3", ["-c", `
from zipfile import ZipFile, ZipInfo
import io, sys
buf = io.BytesIO()
item = ZipInfo("scene.usda")
item.extra = b"\\xff\\xff\\x14\\x00" + bytes(20)
with ZipFile(buf, "w") as z:
    z.writestr(item, '#usda 1.0\\n\\ndef Cube "Box" {}\\n')
sys.stdout.buffer.write(buf.getvalue())
`]));
  data.set("glb", readFileSync("../../tests/fixtures/baseline/lit.glb"));
  data.set("mp4", readFileSync("../../tests/fixtures/baseline/test.mp4"));
  return data;
}

// Caja ISO BMFF "free" de relleno tras el vídeo sintético de Fase 0.
export function video(original: Buffer, mb: number) {
  const bytes = Buffer.alloc(mb * 1_000_000);
  original.copy(bytes);
  bytes.writeUInt32BE(bytes.length - original.length, original.length);
  bytes.write("free", original.length + 4);
  return bytes;
}
