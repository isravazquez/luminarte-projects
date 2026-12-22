import type { APIRoute } from "astro";

export const prerender = true;
export const getStaticPaths = () => Array.from({ length: 30 }, (_, i) => ({
  params: { number: String(i + 1) },
}));

export const GET: APIRoute = ({ params }) => new Response(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400">
    <rect width="640" height="400" fill="${Number(params.number) % 2 ? "#19233a" : "#393a4d"}"/>
    <path d="M160 110v180h125m55-180v180h135V110" stroke="#ff4550" stroke-width="28" fill="none"/>
    <text x="35" y="365" font-size="24" fill="white">Vista ${Number(params.number)}</text>
  </svg>`, { headers: { "Content-Type": "image/svg+xml" } },
);
