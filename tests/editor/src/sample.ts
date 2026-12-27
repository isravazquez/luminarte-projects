import model from "../../fixtures/baseline/lit.glb?url&no-inline";
import video from "../../fixtures/baseline/test.mp4?url&no-inline";
import facade from "../../panel/public/examples/0.webp?url&no-inline";
import detail from "../../panel/public/examples/2.webp?url&no-inline";
import night from "../../panel/public/examples/3.webp?url&no-inline";
import type { Draft } from "@components/admin/editor/preview";

export const sample: Draft = {
  name: "Letras luminosas LU",
  description: [
    { bullet: false, runs: [
      { text: "Letras de ", bold: false, italic: false },
      { text: "acrílico rojo", bold: true, italic: false },
      { text: " con iluminación LED.", bold: false, italic: false },
    ] },
    { bullet: false, runs: [{ text: "Montaje sobre panel de aluminio negro.", bold: false, italic: false }] },
  ],
  bloom: true,
  media: [
    { id: "lu", kind: "model", name: "Letras LU.glb", url: model, emissive: true },
    { id: "front", kind: "image", name: "Fachada.webp", url: facade },
    { id: "detail", kind: "image", name: "Detalle.webp", url: detail },
    { id: "night", kind: "image", name: "Iluminación.webp", url: night },
    { id: "video", kind: "video", name: "Recorrido.mp4", url: video },
  ],
};
