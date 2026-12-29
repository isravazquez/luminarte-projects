import { readFileSync } from "node:fs";
import { crc32 } from "node:zlib";

// 16×16 rojas (ImageMagick) y cinco fotogramas rojos AVC 32×32 (ffmpeg).
const load = name => readFileSync(new URL(name, import.meta.url));
export const jpeg = load("red.jpg"), png = load("red.png"), webp = load("red.webp"), video = load("clip.mp4");

export function triangle(change = () => {}, size = 0) {
  const model = {
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: 36 }], bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [{ bufferView: 0, componentType: 5126, type: "VEC3", count: 3, min: [0, 0, 0], max: [1, 1, 0] }],
  };
  change(model);
  const json = Buffer.from(JSON.stringify(model));
  const length = Math.ceil(json.length / 4) * 4;
  const b = Buffer.alloc(28 + length + 36);
  b.write("glTF");
  b.writeUInt32LE(2, 4);
  b.writeUInt32LE(size || b.length, 8);
  b.writeUInt32LE(length, 12);
  b.write("JSON", 16);
  b.fill(32, 20, 20 + length);
  json.copy(b, 20);
  b.writeUInt32LE(size ? size - 28 - length : 36, 20 + length);
  b.write("BIN", 24 + length);
  b.writeFloatLE(1, 28 + length + 12);
  b.writeFloatLE(1, 28 + length + 28);
  return b;
}

export const animation = `#usda 1.0
(
    defaultPrim = "Box"
    startTimeCode = 0
    endTimeCode = 24
    timeCodesPerSecond = 24
    metersPerUnit = 1
    upAxis = "Y"
)
def Cube "Box"
{
    double size = 1
    double3 xformOp:translate.timeSamples = {
        0: (0, 0, 0),
        24: (0, 1, 0),
    }
    uniform token[] xformOpOrder = ["xformOp:translate"]
}
`;

export function archive(text = animation, name = "scene.usda") {
  const layer = Buffer.from(text);
  const local = Buffer.alloc(64), directory = Buffer.alloc(46 + name.length), tail = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(crc32(layer), 14);
  local.writeUInt32LE(layer.length, 18);
  local.writeUInt32LE(layer.length, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(34 - name.length, 28);
  local.write(name, 30);
  local.writeUInt16LE(0x1986, 30 + name.length);
  local.writeUInt16LE(30 - name.length, 32 + name.length);
  directory.writeUInt32LE(0x02014b50);
  directory.writeUInt16LE(20, 4);
  local.copy(directory, 6, 4, 28);
  directory.write(name, 46);
  tail.writeUInt32LE(0x06054b50);
  tail.writeUInt16LE(1, 8);
  tail.writeUInt16LE(1, 10);
  tail.writeUInt32LE(directory.length, 12);
  tail.writeUInt32LE(64 + layer.length, 16);
  return Buffer.concat([local, layer, directory, tail]);
}
