/**
 * Raster helpers for the avatar designer.
 *
 * DiceBear produces SVG. Croppr crops a raster image, and agent avatars are
 * stored as PNG, so the designer renders the SVG into a canvas once and then
 * crops inside that canvas. Everything happens locally in the Electron
 * renderer: no network requests and no external image hosts.
 */

import type { AvatarCrop } from "./recipe";

/** Load an image element from a data URI. */
function loadImage(src: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const image = new Image();
		image.decoding = "sync";
		image.onload = () => resolve(image);
		image.onerror = () =>
			reject(new Error("Could not render the avatar image"));
		image.src = src;
	});
}

/** Encode an SVG string as a data URI that survives non-ASCII characters. */
export function svgToDataUri(svg: string): string {
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Draw an SVG string into a square canvas of `size` pixels.
 *
 * The canvas keeps transparency, so avatars designed without a background
 * stay transparent in the exported PNG.
 */
export async function rasterizeSvg(
	svg: string,
	size: number,
): Promise<HTMLCanvasElement> {
	const image = await loadImage(svgToDataUri(svg));
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Canvas 2D context unavailable");
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = "high";
	ctx.drawImage(image, 0, 0, size, size);
	return canvas;
}

export interface PngOutput {
	dataUrl: string;
	bytes: ArrayBuffer;
	size: number;
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
	return new Promise((resolve, reject) => {
		canvas.toBlob((blob) => {
			if (blob) resolve(blob);
			else reject(new Error("Could not encode the avatar as PNG"));
		}, "image/png");
	});
}

/**
 * Crop a rasterized avatar and encode it as PNG.
 *
 * `crop` is expressed in fractions of the source canvas, so the same recipe
 * can be re-rendered at any output size. A null crop exports the full square.
 */
export async function exportCroppedPng(
	source: HTMLCanvasElement,
	crop: AvatarCrop | null,
	outputSize: number,
): Promise<PngOutput> {
	const sx = crop ? crop.x * source.width : 0;
	const sy = crop ? crop.y * source.height : 0;
	const sw = crop ? crop.width * source.width : source.width;
	const sh = crop ? crop.height * source.height : source.height;

	const canvas = document.createElement("canvas");
	canvas.width = outputSize;
	canvas.height = outputSize;
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Canvas 2D context unavailable");
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = "high";
	ctx.drawImage(
		source,
		Math.max(0, sx),
		Math.max(0, sy),
		Math.max(1, sw),
		Math.max(1, sh),
		0,
		0,
		outputSize,
		outputSize,
	);

	const blob = await canvasToBlob(canvas);
	const bytes = await blob.arrayBuffer();
	return {
		dataUrl: canvas.toDataURL("image/png"),
		bytes,
		size: bytes.byteLength,
	};
}

/** Human-readable byte size, used in the designer's save summary. */
export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
