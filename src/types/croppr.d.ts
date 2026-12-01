/**
 * Local typings for Croppr.js (MIT, https://github.com/jamesssooi/Croppr.js).
 *
 * The published package types use `export =`, which cannot be default-imported
 * without `esModuleInterop`. This ambient declaration exposes the same class as
 * a default export; esbuild's CommonJS interop makes the default import resolve
 * to `module.exports` at runtime.
 */
declare module "croppr" {
	export interface CropValue {
		x: number;
		y: number;
		width: number;
		height: number;
	}

	export type SizeValue = [number, number, ("px" | "%")?];

	export interface CropprOptions {
		aspectRatio?: number;
		maxSize?: SizeValue;
		minSize?: SizeValue;
		startSize?: SizeValue;
		returnMode?: "real" | "ratio" | "raw";
		onCropStart?(data: CropValue): void;
		onCropMove?(data: CropValue): void;
		onCropEnd?(data: CropValue): void;
		onInitialize?(instance: Croppr): void;
	}

	export default class Croppr {
		constructor(
			element: string | HTMLElement,
			options?: CropprOptions,
			deferred?: boolean,
		);
		getValue(mode?: "real" | "ratio" | "raw"): CropValue;
		setImage(src: string): Croppr;
		destroy(): void;
		moveTo(x: number, y: number): Croppr;
		resizeTo(width: number, height: number, origin?: number[]): Croppr;
		scaleBy(factor: number, origin?: number[]): Croppr;
		reset(): Croppr;
	}
}
